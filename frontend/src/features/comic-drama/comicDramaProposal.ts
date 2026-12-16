import type {
  ComicDramaDocument,
  ComicDramaEpisode,
  ComicDramaOperation,
  ComicDramaScene,
  ComicDramaShot,
} from "@/shared/api/comicDrama";
import { insertPlannedShots } from "./comicDramaAutoShots";
import { replaceSceneScript, withScriptScenes } from "./comicDramaDraft";

type Update = (document: ComicDramaDocument) => ComicDramaDocument;
type Proposal = { shot?: ComicDramaShot; label: string; detail: string; previous?: string; apply: Update };
const MAX_PROPOSED_SHOTS = 60;

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error();
  return value as Record<string, unknown>;
}

function items(value: unknown, maximum: number): unknown[] {
  if (!Array.isArray(value) || value.length > maximum) throw new Error();
  return value;
}

function text(value: unknown, maximum: number, required = false): string {
  if (typeof value !== "string" || value.length > maximum || (required && !value.trim())) throw new Error();
  return value;
}

function integer(value: unknown, minimum: number, maximum: number): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < minimum || value > maximum) throw new Error();
  return value;
}

function episodeUpdate(episodeId: string, update: (episode: ComicDramaEpisode) => ComicDramaEpisode): Update {
  return document => ({
    ...document,
    episodes: document.episodes.map(episode => (episode.id === episodeId ? update(episode) : episode)),
  });
}

// The operation UUID is stable across reloads. Reserve a disjoint suffix for each item in its result.
function proposalId(operationId: string, index: number) {
  const suffix = Number.parseInt(operationId.slice(-8), 16);
  return `${operationId.slice(0, -8)}${((suffix ^ index) >>> 0).toString(16).padStart(8, "0")}`;
}

/** Stable positions include previously adopted shots omitted from the current review. */
export function storyboardProposalIds(operationId: string): string[] {
  return Array.from({ length: MAX_PROPOSED_SHOTS }, (_, index) => proposalId(operationId, index + 1));
}

function sceneFrom(value: unknown, operationId: string, index: number): ComicDramaScene {
  const scene = object(value);
  return {
    id: proposalId(operationId, index * 128),
    title: text(scene.title, 160, true),
    location: text(scene.location, 160),
    time: text(scene.time, 120),
    ...(scene.weather ? { weather: text(scene.weather, 120) } : {}),
    action: text(scene.action, 4_000),
    lines: items(scene.lines, 60).map((value, lineIndex) => {
      const line = object(value);
      if (line.kind !== "DIALOGUE" && line.kind !== "NARRATION") throw new Error();
      return {
        id: proposalId(operationId, index * 128 + lineIndex + 1),
        speaker: text(line.speaker, 120),
        text: text(line.text, 2_000, true),
        kind: line.kind,
        voice: "",
        audioVersionId: null,
        audioBasis: null,
      };
    }),
  };
}

/** Each entry is adopted deliberately. Proposed text never edits a saved or locally changed scene silently. */
export function comicDramaProposals(
  raw: string,
  operation: ComicDramaOperation,
  basis: ComicDramaDocument,
  current: ComicDramaDocument,
): Proposal[] {
  const response = object(
    JSON.parse(
      raw
        .trim()
        .replace(/^```(?:json)?\s*\n/i, "")
        .replace(/\n```$/, ""),
    ) as unknown,
  );
  if (operation.kind === "OUTLINE") {
    return items(response.episodes, 24).flatMap((value, index) => {
      const item = object(value);
      const title = text(item.title, 160, true);
      const sourceRanges = item.sources === undefined ? [] : items(item.sources, 50);
      const chapterIds = item.chapterIds === undefined ? [] : items(item.chapterIds, 50);
      const ranges = sourceRanges.map(object);
      const sources = [
        ...ranges,
        ...chapterIds
          .filter(id => !ranges.some(range => range.chapterId === id))
          .map(chapterId => ({ chapterId, start: 0, end: undefined })),
      ].map(range => {
        const chapter = basis.chapters.find(chapter => chapter.id === range.chapterId);
        if (!chapter || !chapter.text.length) throw new Error();
        const start = integer(range.start, 0, chapter.text.length - 1);
        const end = range.end === undefined ? chapter.text.length : integer(range.end, start + 1, chapter.text.length);
        const insidePair = (index: number) =>
          index < chapter.text.length && /[\uDC00-\uDFFF]/u.test(chapter.text[index] ?? "");
        if (insidePair(start) || insidePair(end)) throw new Error();
        return { chapterId: chapter.id, chapterVersion: chapter.version, start, end };
      });
      if (
        !sources.length ||
        new Set(sources.map(source => `${source.chapterId}/${source.start}/${source.end}`)).size !== sources.length
      )
        throw new Error();
      const episode = {
        id: proposalId(operation.id, index + 1),
        title,
        outline: text(item.outline, 4_000, true),
        handoff: text(item.handoff, 4_000),
        targetSeconds: integer(item.targetSeconds, 1, 600),
        sources,
        scenes: [],
        shots: [],
        edit: null,
      } satisfies ComicDramaEpisode;
      if (current.episodes.some(item => item.id === episode.id)) return [];
      return [
        {
          label: title,
          detail: episode.outline,
          apply: (document: ComicDramaDocument) =>
            document.episodes.some(item => item.id === episode.id)
              ? document
              : { ...document, episodes: [...document.episodes, episode] },
        },
      ];
    });
  }
  const episode = basis.episodes.find(episode => episode.id === operation.episodeId);
  const active = current.episodes.find(episode => episode.id === operation.episodeId);
  if (!episode || !active) return [];
  const { id } = episode;
  if (operation.kind === "SCRIPT") {
    const priorLine = episode.scenes.flatMap(scene => scene.lines).find(line => line.id === operation.targetId);
    if (priorLine) {
      const now = active.scenes.flatMap(scene => scene.lines).find(line => line.id === priorLine.id);
      if (!now || JSON.stringify(priorLine) !== JSON.stringify(now)) return [];
      const next = text(object(response.line).text, 2_000, true);
      return [
        {
          label: priorLine.speaker || priorLine.text,
          previous: priorLine.text,
          detail: next,
          apply: episodeUpdate(id, current => ({
            ...current,
            scenes: current.scenes.map(scene => ({
              ...scene,
              lines: scene.lines.map(line => (line.id === priorLine.id ? { ...line, text: next } : line)),
            })),
          })),
        },
      ];
    }
    const proposed = items(response.scenes, 50).map((value, index) => sceneFrom(value, operation.id, index + 1));
    if (!operation.targetId) {
      return proposed
        .filter(scene => !active.scenes.some(item => item.id === scene.id))
        .map(scene => ({
          label: scene.title,
          detail: scene.action,
          apply: episodeUpdate(id, current =>
            current.scenes.some(item => item.id === scene.id)
              ? current
              : { ...current, scenes: [...current.scenes, scene] },
          ),
        }));
    }
    const prior = episode.scenes.find(scene => scene.id === operation.targetId);
    const now = active.scenes.find(scene => scene.id === operation.targetId);
    if (!prior || JSON.stringify(prior) !== JSON.stringify(now) || proposed.length !== 1) return [];
    const [draft] = proposed;
    if (!draft) return [];
    const used = new Set<string>();
    const lines = draft.lines.map(line => {
      const match = prior.lines.find(
        previous =>
          !used.has(previous.id) &&
          previous.text === line.text &&
          previous.speaker === line.speaker &&
          previous.kind === line.kind,
      );
      if (!match) return line;
      used.add(match.id);
      return match;
    });
    return [
      {
        label: draft.title,
        previous: prior.action,
        detail: draft.action,
        apply: episodeUpdate(id, current =>
          withScriptScenes(
            current,
            current.scenes.map(scene =>
              scene.id === prior.id ? replaceSceneScript(scene, { ...draft, lines }) : scene,
            ),
          ),
        ),
      },
    ];
  }
  if (operation.kind !== "STORYBOARD") return [];
  return items(response.shots, MAX_PROPOSED_SHOTS)
    .map((value, index) => {
      const item = object(value);
      const scene = episode.scenes.find(scene => scene.id === item.sceneId);
      const currentScene = active.scenes.find(scene => scene.id === item.sceneId);
      if (!scene || (operation.targetId && operation.targetId !== scene.id)) throw new Error();
      const ids = items(item.lineIds, 60).map(id => {
        const line = scene.lines.find(line => line.id === id);
        if (!line) throw new Error();
        return line.id;
      });
      if (JSON.stringify(scene) !== JSON.stringify(currentScene)) return null;
      const shot = {
        id: proposalId(operation.id, index + 1),
        sceneId: scene.id,
        title: text(item.title, 160, true),
        description: text(item.description, 4_000, true),
        framing: text(item.framing, 120),
        durationMs: integer(item.durationMs, 100, 600_000),
        lineIds: [...new Set(ids)],
        imageVersionId: null,
        videoVersionId: null,
        referenceVersionIds: [],
        appearanceBasis: null,
      } satisfies ComicDramaShot;
      if (active.shots.some(item => item.id === shot.id)) return null;
      return {
        shot,
        label: shot.title,
        detail: shot.description,
        apply: episodeUpdate(id, current =>
          current.shots.some(item => item.id === shot.id)
            ? current
            : { ...current, shots: insertPlannedShots(current, [shot], storyboardProposalIds(operation.id)) },
        ),
      };
    })
    .filter(proposal => proposal !== null);
}
