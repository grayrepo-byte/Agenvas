import { create } from "zustand";
import type {
  ComicDramaChapter,
  ComicDramaDocument,
  ComicDramaEpisode,
  ComicDramaWorkspace,
} from "@/shared/api/comicDrama";
import { t } from "@/shared/i18n";
import { createClientId } from "@/shared/lib/clientId";

export type DramaScene = ComicDramaEpisode["scenes"][number];
export type DramaLine = DramaScene["lines"][number];
export type DramaShot = ComicDramaEpisode["shots"][number];
export type DramaEdit = NonNullable<ComicDramaEpisode["edit"]>;
export type DramaClip = DramaEdit["clips"][number];
export type DramaSource = ComicDramaEpisode["sources"][number];
export type DramaUpdate = (document: ComicDramaDocument) => ComicDramaDocument;

export function sourceScopeKey(source: DramaSource) {
  return `${source.chapterId}:${source.chapterVersion}:${source.start}:${source.end}`;
}

/** A link identifies an immutable source range and never carries chapter text. */
export function parseAnalysisScope(value: string | null): DramaSource | undefined {
  const match = value?.match(/^([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}):(\d+):(\d+):(\d+)$/i);
  if (!match?.[1]) return undefined;
  const chapterId = match[1];
  const chapterVersion = Number(match[2]);
  const start = Number(match[3]);
  const end = Number(match[4]);
  if (![chapterVersion, start, end].every(Number.isSafeInteger) || chapterVersion < 1 || start >= end) return undefined;
  return { chapterId, chapterVersion, start, end };
}

type Draft = { base: ComicDramaWorkspace; document: ComicDramaDocument };
type DraftStore = {
  drafts: Record<string, Draft | undefined>;
  change: (id: string, base: ComicDramaWorkspace, update: DramaUpdate) => void;
  discard: (id: string) => void;
};

/** Server snapshots remain in Query. This store retains edits while visiting another project view. */
export const useComicDramaDrafts = create<DraftStore>(set => ({
  drafts: {},
  change: (id, base, update) =>
    set(state => {
      const draft = state.drafts[id];
      return {
        drafts: {
          ...state.drafts,
          [id]: { base: draft?.base ?? base, document: update(draft?.document ?? base.document) },
        },
      };
    }),
  discard: id => set(state => ({ drafts: { ...state.drafts, [id]: undefined } })),
}));

export function replaceById<T extends { id: string }>(items: T[], id: string, update: (item: T) => T) {
  return items.map(item => (item.id === id ? update(item) : item));
}

export function moveItem<T>(items: T[], index: number, offset: number): T[] {
  const nextIndex = index + offset;
  if (index < 0 || index >= items.length || nextIndex < 0 || nextIndex >= items.length) return items;
  const next = [...items];
  next.splice(nextIndex, 0, ...next.splice(index, 1));
  return next;
}

export function newChapter(
  title = t("comicDrama.newChapter"),
  text = "",
  sourceVersionId: string | null = null,
): ComicDramaChapter {
  return { id: createClientId(), title, text, sourceVersionId, version: 1 };
}

export function newEpisode(title = t("comicDrama.newEpisode")): ComicDramaEpisode {
  return {
    id: createClientId(),
    title,
    outline: "",
    handoff: "",
    targetSeconds: 45,
    sources: [],
    scenes: [],
    shots: [],
    edit: null,
  };
}

export function newScene(title = t("comicDrama.newScene")): DramaScene {
  return { id: createClientId(), title, location: "", time: "", action: "", lines: [] };
}

export function newLine(): DramaLine {
  return {
    id: createClientId(),
    kind: "DIALOGUE",
    speaker: "",
    text: "",
    voice: "",
    audioVersionId: null,
    audioBasis: null,
  };
}

export function newShot(sceneId: string | null): DramaShot {
  return {
    id: createClientId(),
    sceneId,
    title: t("comicDrama.newShot"),
    description: "",
    framing: "",
    durationMs: 5000,
    lineIds: [],
    imageVersionId: null,
    videoVersionId: null,
    referenceVersionIds: [],
  };
}

const CHAPTER_HEADING =
  /^(?:#{1,6}\s+.+|(?:第[\d零〇一二三四五六七八九十百千两]+[章节卷回部集])(?:[\s：:、.].*|\s*\p{Script=Han}.*)?|(?:chapter|глава)\s+\S.*)$/iu;

/** Keep prefaces and unmarked content intact, including Unicode lines and original paragraphs. */
export function splitImportedStory(text: string, fallbackTitle: string, sourceVersionId: string | null = null) {
  const chapters: ComicDramaChapter[] = [];
  const lines = text.replace(/^\uFEFF/, "").split(/\r\n|\n|\r/);
  const body: string[] = [];
  let title = fallbackTitle;
  let hasHeading = false;
  function append() {
    if (hasHeading || body.some(line => line.trim()))
      chapters.push(newChapter(title, body.join("\n"), sourceVersionId));
    body.length = 0;
  }
  for (const line of lines) {
    const clean = line.trim();
    if (CHAPTER_HEADING.test(clean)) {
      append();
      title = clean.replace(/^#{1,6}\s+/, "");
      hasHeading = true;
    } else {
      body.push(line);
    }
  }
  append();
  return chapters;
}

/** The API increments only changed chapters. A newly picked range targets that exact next version. */
export function chapterDraftVersion(chapter: ComicDramaChapter, saved?: ComicDramaChapter): number {
  if (!saved) return chapter.version;
  return (
    saved.version +
    Number(
      chapter.text !== saved.text || chapter.title !== saved.title || chapter.sourceVersionId !== saved.sourceVersionId,
    )
  );
}

/** Imported positions belong to dialogue slots. They survive edits and swaps within the same row structure. */
export function replaceSceneScript(scene: DramaScene, next: DramaScene): DramaScene {
  const sameSlots =
    scene.lines.length === next.lines.length && scene.action.split("\n").length === next.action.split("\n").length;
  return { ...next, id: scene.id, actionRowsBeforeLines: sameSlots ? scene.actionRowsBeforeLines : undefined };
}

export function appendSceneLine(scene: DramaScene): DramaScene {
  const positions = scene.actionRowsBeforeLines;
  // An empty action string can mean either no action rows or a single blank one.
  const rowCount = scene.action ? scene.action.split("\n").length : (positions?.at(-1) ?? 0);
  return {
    ...scene,
    lines: [...scene.lines, newLine()],
    actionRowsBeforeLines: positions?.length ? [...positions, rowCount] : positions,
  };
}

/** Shots can speak lines from other scenes, even when the shot itself is unassigned. */
export function withScriptScenes(episode: ComicDramaEpisode, scenes: DramaScene[]): ComicDramaEpisode {
  const sceneIds = new Set(scenes.map(scene => scene.id));
  const validLines = new Set(scenes.flatMap(scene => scene.lines.map(line => line.id)));
  return {
    ...episode,
    scenes,
    shots: episode.shots.map(shot => {
      const sceneId = shot.sceneId && sceneIds.has(shot.sceneId) ? shot.sceneId : null;
      const lineIds = shot.lineIds.filter(id => validLines.has(id));
      return sceneId === shot.sceneId && lineIds.length === shot.lineIds.length ? shot : { ...shot, sceneId, lineIds };
    }),
  };
}

export function removeLine(episode: ComicDramaEpisode, sceneId: string, lineId: string): ComicDramaEpisode {
  return withScriptScenes(
    episode,
    replaceById(episode.scenes, sceneId, scene => ({
      ...scene,
      lines: scene.lines.filter(line => line.id !== lineId),
      actionRowsBeforeLines: scene.actionRowsBeforeLines?.filter((_, index) => scene.lines[index]?.id !== lineId),
    })),
  );
}

export function removeScene(episode: ComicDramaEpisode, scene: DramaScene): ComicDramaEpisode {
  return withScriptScenes(
    episode,
    episode.scenes.filter(candidate => candidate.id !== scene.id),
  );
}
