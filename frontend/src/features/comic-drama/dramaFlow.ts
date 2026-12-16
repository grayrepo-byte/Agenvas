import type { VideoCompositionCapabilities } from "@/shared/api/client";
import type { ComicDramaDocument, DramaProduction, DramaStage } from "@/shared/api/comicDrama";
import { t } from "@/shared/i18n";
import { STAGES } from "./dramaStudio";

export const STAGE_VIEWS = {
  STORY: "story",
  OUTLINE: "outline",
  SCRIPT: "script",
  STORYBOARD: "shots",
  MEDIA: "media",
  EDIT: "edit",
  EXPORT: "export",
} as const satisfies Record<DramaStage, string>;

export type StageSection = (typeof STAGE_VIEWS)[DramaStage];
export type Section = StageSection | "references";

export function currentSection(
  requested: string | null,
  production: DramaProduction,
  doc: ComicDramaDocument,
): Section {
  if (requested === "references") return requested;
  const selected = STAGES.find(stage => STAGE_VIEWS[stage] === requested);
  if (selected) return STAGE_VIEWS[selected];
  if (production.status === "IDLE" && doc.episodes.some(ep => ep.shots.length)) return "shots";
  return STAGE_VIEWS[production.stage];
}

/** Follow the server's current episode while writing. Between two jobs the checkpoint has
 * no episode ID, so use the same first-incomplete rule as the worker. A manual choice wins. */
export function productionEpisode(
  section: Section,
  doc: ComicDramaDocument,
  production: Pick<DramaProduction, "status" | "stage" | "episodeId">,
) {
  if (section !== STAGE_VIEWS[production.stage]) return;
  const pinned = doc.episodes.find(episode => episode.id === production.episodeId);
  if (production.status === "BLOCKED" || production.status === "REVIEW") return pinned;
  if (production.status !== "RUNNING" && production.status !== "PAUSED") return;
  // Never change a playing delivery or a hand-picked preview as background tasks finish.
  if (section === "script") return pinned ?? doc.episodes.find(item => !item.scenes.length && !item.shots.length);
  if (section === "shots") return pinned ?? doc.episodes.find(item => !item.shots.length);
}

export function stageFor(section: Section): DramaStage {
  return STAGES.find(stage => STAGE_VIEWS[stage] === section) ?? "STORY";
}

/** A direct link to an empty stage must be actionable. Never assume one prepared episode completes a series. */
export function targetStage(section: Section, doc: ComicDramaDocument, production: DramaProduction): DramaStage {
  if (section === "references") return production.stage === "STORY" ? "OUTLINE" : production.stage;
  const stage = stageFor(section);
  if (production.stage === stage && ["BLOCKED", "PAUSED"].includes(production.status) && stage !== "STORY")
    return stage;
  if (section === "story" || !doc.episodes.length) return "OUTLINE";
  if (section === "outline" || doc.episodes.some(ep => !ep.scenes.length && !ep.shots.length)) return "SCRIPT";
  if (section === "script" || doc.episodes.some(ep => !ep.shots.length)) return "STORYBOARD";
  if (
    section === "shots" ||
    doc.episodes.some(ep => ep.shots.some(shot => !shot.imageVersionId && !shot.videoVersionId))
  )
    return "MEDIA";
  if (section === "media" || doc.episodes.some(ep => !ep.edit?.clips.length)) return "EDIT";
  return "EXPORT";
}

export function isDeliveryLimit(problem: string | null) {
  return (
    problem === "COMIC_DRAMA_SHOT_LIMIT" ||
    problem === "COMIC_DRAMA_DURATION_LIMIT" ||
    problem === "COMIC_DRAMA_VOICE_LIMIT" ||
    problem === "COMIC_DRAMA_CAPTION_LIMIT"
  );
}

export function deliveryLimitHint(problem: string | null, episode: number, limits?: VideoCompositionCapabilities) {
  if (!limits || !isDeliveryLimit(problem)) return undefined;
  const label =
    problem === "COMIC_DRAMA_SHOT_LIMIT"
      ? t("drama.maxShots", { count: limits.maxShots })
      : problem === "COMIC_DRAMA_VOICE_LIMIT"
        ? t("drama.maxVoices", { count: limits.maxLines })
        : problem === "COMIC_DRAMA_CAPTION_LIMIT"
          ? t("drama.maxCaptions", { count: limits.maxSubtitles })
          : t("drama.maxDuration", { seconds: limits.maxDurationMs / 1000 });
  return t("drama.limitHint", { number: episode, limit: label });
}

export function productionProblem(problem: string | null): string {
  if (isDeliveryLimit(problem)) return t("drama.deliveryOverLimit");
  switch (problem) {
    case "COMIC_DRAMA_VERSION_CONFLICT":
    case "COMIC_DRAMA_QUOTE_CHANGED":
      return t("drama.changed");
    case "VIDEO_COMPOSITION_AUDIO_OVERFLOW":
      return t("drama.voiceLong");
    case "VIDEO_COMPOSITION_AUDIO_SILENT":
    case "VIDEO_COMPOSITION_ORIGINAL_AUDIO_MISSING":
      return t("drama.voiceSilent");
    case "VIDEO_COMPOSITION_TIMEOUT":
      return t("drama.renderTimeout");
    case "INVALID_CANDIDATE":
      return t("drama.badCandidate");
    case "COMIC_DRAMA_MEDIA_ACTIVE":
      return t("drama.mediaPending");
    case "TASK_UNKNOWN":
    case "COMIC_DRAMA_UNKNOWN_NOT_CONFIRMED":
      return t("drama.unknown");
    case "STORY_REQUIRED":
      return t("drama.noDraft");
    case "OUTLINE_REQUIRED":
    case "SCRIPT_REQUIRED":
    case "EDIT_REQUIRED":
      return t("drama.fillMissing");
    default:
      return t("drama.blockedHint");
  }
}

export function hasStageContent(section: Section, document: ComicDramaDocument, episodeId?: string) {
  const episode = document.episodes.find(item => item.id === episodeId);
  switch (section) {
    case "story":
    case "references":
      return true;
    case "outline":
      return document.episodes.length > 0;
    case "script":
      return Boolean(episode?.scenes.length);
    case "shots":
    case "media":
      return Boolean(episode?.shots.length);
    case "edit":
    case "export":
      return Boolean(episode?.edit?.clips.length);
  }
}
