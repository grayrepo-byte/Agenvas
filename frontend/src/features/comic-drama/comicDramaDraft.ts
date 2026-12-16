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
export type DramaDraft = Draft & { slot: string; manual?: boolean };

/** Shared settings, chapter ranges and episode ordering can affect multiple cuts. Only combine
 * edits to disjoint existing episodes, with all shared data and the sequence unchanged. */
export function compareEpisodeDraft(draft: Draft, latest: ComicDramaWorkspace) {
  if (draft.base.version >= latest.version) return;
  const { document: base } = draft.base;
  const scope = (document: ComicDramaDocument) =>
    JSON.stringify({ ...document, episodes: document.episodes.map(episode => episode.id) });
  const originalScope = scope(base);
  if (scope(draft.document) !== originalScope || scope(latest.document) !== originalScope) return;

  const local: string[] = [];
  const remote: string[] = [];
  const overlaps: string[] = [];
  const episodes = latest.document.episodes.map((saved, index) => {
    const edited = draft.document.episodes[index]!;
    const before = JSON.stringify(base.episodes[index]);
    const localChange = JSON.stringify(edited) !== before;
    const serverChange = JSON.stringify(saved) !== before;
    const name = (episode: ComicDramaEpisode) => `${index + 1}. ${episode.title || t("comicDrama.untitledEpisode")}`;
    if (localChange) local.push(name(edited));
    if (serverChange) remote.push(name(saved));
    if (localChange && serverChange) overlaps.push(name(saved));
    return localChange ? edited : saved;
  });
  const merged = local.length && !overlaps.length ? { ...latest.document, episodes } : undefined;
  return { local, remote, overlaps, merged };
}

type DraftStore = {
  drafts: Record<string, DramaDraft | undefined>;
  acknowledge: (id: string, sent: DramaDraft, result: ComicDramaWorkspace) => void;
  recover: (id: string, value: DramaDraft) => void;
  change: (id: string, base: ComicDramaWorkspace, update: DramaUpdate, manual?: boolean) => void;
  rebase: (id: string, compared: Draft, latest: ComicDramaWorkspace) => void;
  discard: (id: string) => void;
};

/** Server snapshots remain in Query. This store retains edits while visiting another project view. */
export const useComicDramaDrafts = create<DraftStore>(set => ({
  drafts: {},
  change: (id, base, update, manual) =>
    set(state => {
      const draft = state.drafts[id];
      return {
        drafts: {
          ...state.drafts,
          [id]: {
            base: draft?.base ?? base,
            document: update(draft?.document ?? base.document),
            slot: draft?.slot ?? createClientId(),
            manual: manual || draft?.manual,
          },
        },
      };
    }),
  rebase: (id, compared, latest) =>
    set(state => {
      if (state.drafts[id] !== compared) return state;
      const document = compareEpisodeDraft(compared, latest)?.merged;
      if (!document) return state;
      return { drafts: { ...state.drafts, [id]: { ...state.drafts[id]!, base: latest, document, manual: true } } };
    }),
  recover: (id, value) => set(state => (state.drafts[id] ? state : { drafts: { ...state.drafts, [id]: value } })),
  acknowledge: (id, sent, result) =>
    set(state => {
      const active = state.drafts[id];
      if (!active || active.slot !== sent.slot || active.base !== sent.base) return state;
      if (active === sent) return { drafts: { ...state.drafts, [id]: undefined } };
      // Typing may continue during a background save. Keep newer edits and only advance the
      // pinned chapter versions and source ranges that the server normalized in the sent snapshot.
      const chapters = new Map(result.document.chapters.map(chapter => [chapter.id, chapter]));
      const previous = new Map(sent.base.document.chapters.map(chapter => [chapter.id, chapter]));
      const edited = new Map(active.document.chapters.map(chapter => [chapter.id, chapter]));
      const sources = new Set(sent.document.episodes.flatMap(episode => episode.sources));
      const document = {
        ...active.document,
        chapters: active.document.chapters.map(chapter => {
          const saved = chapters.get(chapter.id);
          return saved ? { ...chapter, version: saved.version } : chapter;
        }),
        episodes: active.document.episodes.map(episode => ({
          ...episode,
          sources: episode.sources.map(source => {
            const saved = chapters.get(source.chapterId);
            if (!saved) return source;
            if (sources.has(source))
              return source.chapterVersion === 0 ? { ...source, chapterVersion: saved.version } : source;
            // A newly picked draft range may have predicted the very revision this save
            // just consumed. Recalculate it against the new base without moving older pins.
            const before = previous.get(source.chapterId);
            const chapter = edited.get(source.chapterId);
            if (
              !chapter ||
              source.chapterVersion <= (before?.version ?? 0) ||
              source.chapterVersion !== chapterDraftVersion(chapter, before)
            )
              return source;
            return { ...source, chapterVersion: chapterDraftVersion(chapter, saved) };
          }),
        })),
      };
      return { drafts: { ...state.drafts, [id]: { ...active, base: result, document } } };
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

/** A role change should release hidden per-line casting. Keep the old take and its
 * basis so it remains reviewable and is never mistaken for the new speaker. */
export function withLineKind(line: DramaLine, kind: DramaLine["kind"]): DramaLine {
  return kind === line.kind ? line : { ...line, kind, speaker: "", voice: "", voiceTone: undefined };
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

export const MAX_CHAPTER_LENGTH = 100_000;
export const MAX_CHAPTER_COUNT = 500;
export const MAX_MANUSCRIPT_LENGTH = 1_048_576;
export const MAX_IMPORT_BYTES = 4 * 1024 * 1024;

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
    if (hasHeading || body.some(line => line.trim())) {
      const text = body.join("\n");
      // Keep paragraph endings with the preceding part and never bisect a surrogate pair.
      let offset = 0;
      let part = 1;
      do {
        let end = Math.min(offset + MAX_CHAPTER_LENGTH, text.length);
        if (end < text.length) {
          const newline = text.lastIndexOf("\n", end - 1);
          if (newline > offset + MAX_CHAPTER_LENGTH / 2) end = newline + 1;
          else if (/[\uD800-\uDBFF]/u.test(text.charAt(end - 1))) end -= 1;
        }
        const name = part === 1 ? title : `${title.slice(0, 230).replace(/[\uD800-\uDBFF]$/u, "")} · ${part}`;
        chapters.push(newChapter(name, text.slice(offset, end), sourceVersionId));
        offset = end;
        part += 1;
      } while (offset < text.length);
    }
    body.length = 0;
  }
  for (const line of lines) {
    const clean = line.trim();
    if (clean.length <= 240 && CHAPTER_HEADING.test(clean)) {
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
  return {
    ...next,
    id: scene.id,
    weather: next.weather ?? scene.weather,
    actionRowsBeforeLines: sameSlots ? scene.actionRowsBeforeLines : undefined,
  };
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
  // A correction shares the line's ID. Keeping it after deletion would turn it into a standalone subtitle.
  let edit = episode.edit;
  if (edit?.captions.length) {
    const previousLines = new Map(
      episode.scenes.flatMap(scene => scene.lines.map(line => [line.id, line.text] as const)),
    );
    const nextLines = new Map(scenes.flatMap(scene => scene.lines.map(line => [line.id, line.text] as const)));
    const captions = edit.captions.flatMap(cue => {
      if (!previousLines.has(cue.id)) return [cue];
      const text = nextLines.get(cue.id);
      if (text === undefined) return [];
      // Keep authored translations intact. A verbatim cue follows its corrected dialogue.
      if (cue.text !== previousLines.get(cue.id) || cue.text === text) return [cue];
      return text.trim() ? [{ ...cue, text }] : [];
    });
    const existing = edit.captions;
    if (captions.length !== existing.length || captions.some((cue, index) => cue !== existing[index]))
      edit = { ...edit, captions };
  }
  return {
    ...episode,
    edit,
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
