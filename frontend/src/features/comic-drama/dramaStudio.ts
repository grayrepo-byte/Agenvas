import { t, type MessageKey } from "@/shared/i18n";
import type {
  ComicDramaDocument,
  CreateDramaSeries,
  DramaProduction,
  DramaSettings,
  DramaStage,
} from "@/shared/api/comicDrama";
import {
  MAX_CHAPTER_COUNT,
  MAX_MANUSCRIPT_LENGTH,
  newChapter,
  newEpisode,
  newLine,
  newScene,
  newShot,
  splitImportedStory,
} from "./comicDramaDraft";
import { createScriptScene } from "./comicDramaScriptImport";
import { planScreenplay } from "./dramaScriptTiming";

export const DEFAULT_SETTINGS: DramaSettings = {
  mode: "CONTINUOUS",
  episodeCount: 1,
  targetSeconds: 60,
  aspectRatio: "16:9",
  shotSeconds: 5,
  originalAudio: false,
  resolution: "720P",
  burnCaptions: false,
};

export const STAGE_LABELS = {
  STORY: "drama.stageStory",
  OUTLINE: "drama.stageOutline",
  SCRIPT: "drama.stageScript",
  STORYBOARD: "drama.stageBoard",
  MEDIA: "drama.stageMedia",
  EDIT: "drama.stageEdit",
  EXPORT: "drama.stageExport",
} as const satisfies Record<DramaStage, MessageKey>;

export const STAGES = Object.keys(STAGE_LABELS) as DramaStage[];

export const STATUS_LABELS = {
  IDLE: "drama.idle",
  RUNNING: "drama.running",
  REVIEW: "drama.review",
  AWAITING_APPROVAL: "drama.approval",
  PAUSED: "drama.paused",
  BLOCKED: "drama.blocked",
  COMPLETED: "drama.complete",
} as const satisfies Record<DramaProduction["status"], MessageKey>;

export const ART_STYLES = [
  { id: "cinema", label: "drama.cinema", direction: "drama.styleCinema" },
  { id: "period", label: "drama.period", direction: "drama.stylePeriod" },
  { id: "romance", label: "drama.romance", direction: "drama.styleRomance" },
  { id: "anime", label: "drama.anime", direction: "drama.styleAnime" },
  { id: "ink", label: "drama.ink", direction: "drama.styleInk" },
  { id: "scifi", label: "drama.scifi", direction: "drama.styleScifi" },
  { id: "warm", label: "drama.warm", direction: "drama.styleWarm" },
  { id: "noir", label: "drama.noir", direction: "drama.styleNoir" },
] as const;
export type ArtStyle = (typeof ART_STYLES)[number]["id"];

export type StoryInput = {
  kind: "STORY" | "SCRIPT";
  fixedScriptTiming?: boolean;
  title: string;
  text: string;
  style: ArtStyle;
  settings: DramaSettings;
};

export class DramaInputError extends RangeError {}

function titleFor(text: string) {
  const opening = text
    .trim()
    .replace(/^#+\s*/, "")
    .split(/[。？！!?\n]/u)[0];
  return (
    Array.from(opening ?? "")
      .slice(0, 24)
      .join("")
      .trim() || t("comicDrama.untitledEpisode")
  );
}

/** Story prose is kept verbatim. Explicit screenplay notation skips model rewriting and preserves action order. */
export function newSeries(input: StoryInput): CreateDramaSeries {
  const name = input.title.trim() || titleFor(input.text);
  const style = ART_STYLES.find(item => item.id === input.style) ?? ART_STYLES[0];
  const base = { style: t(style.direction), narrationVoice: "", references: [] };
  const settings = input.settings;
  if (!input.text.trim() || input.text.length > MAX_MANUSCRIPT_LENGTH || input.text.includes("\0"))
    throw new DramaInputError(t("drama.badInput"));
  if (input.kind === "SCRIPT") {
    const layout = planScreenplay(input.text, name, { ...settings, auto: !input.fixedScriptTiming });
    const { intro } = layout;
    if (layout.episodes.length > 100) throw new DramaInputError(t("drama.tooManyEpisodes"));
    const episodes = layout.episodes.map(({ title, blocks, seconds }, index) => {
      if (!blocks.length) throw new DramaInputError(t("drama.emptyEpisode", { number: index + 1 }));
      const maxScenes = Math.min(60, seconds * 2);
      if (blocks.length > maxScenes)
        throw new DramaInputError(t("drama.sceneLimit", { number: index + 1, maximum: maxScenes }));
      try {
        return { ...newEpisode(title), scenes: blocks.map(createScriptScene), targetSeconds: seconds };
      } catch (error) {
        if (error instanceof RangeError) throw new DramaInputError(t("drama.scriptTooDense", { number: index + 1 }));
        throw error;
      }
    });
    return {
      name,
      document: { ...base, chapters: [], episodes, ...(intro ? { continuity: intro } : {}) },
      settings: {
        ...settings,
        episodeCount: episodes.length,
        targetSeconds: Math.max(...episodes.map(episode => episode.targetSeconds)),
      },
      start: true,
    };
  }
  const chapters = splitImportedStory(input.text, name);
  if (
    chapters.length > MAX_CHAPTER_COUNT ||
    !chapters.some(chapter => chapter.text.trim()) ||
    chapters.some(chapter => chapter.title.length > 240)
  )
    throw new DramaInputError(t("drama.badInput"));
  return { name, document: { ...base, chapters, episodes: [] }, settings, start: true };
}

export const SAMPLE_SECONDS = 30;

const sampleFrames = [
  [
    ["drama.frame1", "drama.frame1Body", "drama.angle1"],
    ["drama.frame2", "drama.frame2Body", "drama.angle2"],
    ["drama.frame3", "drama.frame3Body", "drama.angle3"],
    ["drama.frame4", "drama.frame4Body", "drama.angle4"],
    ["drama.frame5", "drama.frame5Body", "drama.angle5"],
    ["drama.frame6", "drama.frame6Body", "drama.angle6"],
  ],
  [
    ["drama.frame7", "drama.frame7Body", "drama.angle2"],
    ["drama.frame8", "drama.frame8Body", "drama.angle1"],
    ["drama.frame9", "drama.frame9Body", "drama.angle5"],
    ["drama.frame10", "drama.frame10Body", "drama.angle6"],
    ["drama.frame11", "drama.frame11Body", "drama.angle11"],
    ["drama.frame12", "drama.frame12Body", "drama.angle12"],
  ],
] as const;

export function sampleStory(): ComicDramaDocument {
  const chapters = [
    newChapter(t("comicDrama.exampleOne"), t("comicDrama.exampleOneText")),
    newChapter(t("comicDrama.exampleTwo"), t("comicDrama.exampleTwoText")),
  ];
  return {
    style: t("drama.sampleStyle"),
    continuity: t("drama.continuitySample"),
    narrationVoice: "",
    chapters,
    references: [],
    episodes: chapters.map((chapter, index) => {
      const first = index === 0;
      const scene = newScene(chapter.title);
      const narrator = {
        ...newLine(),
        kind: "NARRATION" as const,
        text: t(first ? "comicDrama.exampleNarration" : "drama.sampleNarrationTwo"),
      };
      const dialogue = {
        ...newLine(),
        speaker: t(first ? "comicDrama.exampleSpeaker" : "drama.beacon"),
        text: t(first ? "comicDrama.exampleDialogue" : "drama.sampleDialogueTwo"),
      };
      const frames = sampleFrames[first ? 0 : 1];
      const dialogueIndex = 4;
      return {
        ...newEpisode(chapter.title),
        targetSeconds: SAMPLE_SECONDS,
        outline: chapter.text,
        handoff: t(first ? "drama.frame6Body" : "drama.frame12Body"),
        sources: [{ chapterId: chapter.id, chapterVersion: chapter.version, start: 0, end: chapter.text.length }],
        scenes: [{ ...scene, action: chapter.text, lines: [narrator, dialogue] }],
        shots: frames.map(([title, description, framing], position) => ({
          ...newShot(scene.id),
          durationMs: (SAMPLE_SECONDS * 1000) / frames.length,
          title: t(title),
          description: t(description),
          framing: t(framing),
          lineIds: position === 0 ? [narrator.id] : position === dialogueIndex ? [dialogue.id] : [],
        })),
      };
    }),
  };
}
