import type { VideoCompositionCapabilities } from "@/shared/api/client";
import type { ComicDramaDocument, ComicDramaEpisode } from "@/shared/api/comicDrama";
import { t } from "@/shared/i18n";
import { pendingReviewShots } from "./comicDramaScreening";
import { audioBasis } from "./ComicDramaScript";
import { visualNeedsReview } from "./ComicDramaShots";
import { analyzeDramaComposition, clipOrderChanges, dramaDeliveryBudget } from "./comicDramaTimeline";

export type ProductionTarget = {
  view: "script" | "shots" | "edit";
  scene?: string | null;
  shot?: string;
  line?: string;
};
type ProductionIssue = { reason: string; label: string; target: ProductionTarget };

/** Inspect the draft without submitting preview or generation requests for every episode. */
export function episodeProduction(
  episode: ComicDramaEpisode,
  document: Pick<ComicDramaDocument, "style" | "narrationVoice">,
  limits?: VideoCompositionCapabilities,
) {
  const { style, narrationVoice } = document;
  const plan = analyzeDramaComposition(episode, narrationVoice, style);
  const budget = limits && dramaDeliveryBudget(episode, plan, limits);
  const issues: ProductionIssue[] = [];
  const rework = pendingReviewShots(episode);
  const clips = new Map(episode.edit?.clips.map(clip => [clip.shotId, clip]));
  const stale = new Set(plan.staleClips.map(clip => clip.shotId));
  const reviewNative = new Set(plan.staleNativeVoices.map(shot => shot.id));
  const linked = new Set(episode.shots.flatMap(shot => shot.lineIds));
  const shotIds = new Set(episode.shots.map(shot => shot.id));
  const reviewPictures = new Set(plan.stalePictures.map(shot => shot.id));
  let pictures = 0;
  let synced = 0;
  if (!episode.shots.length) {
    const hasScript = episode.scenes.length > 0;
    issues.push({
      reason: t(hasScript ? "comicDrama.noShots" : "comicDrama.noScenes"),
      label: t(hasScript ? "comicDrama.openShots" : "comicDrama.openScript"),
      target: { view: hasScript ? "shots" : "script" },
    });
  }
  episode.shots.forEach((shot, index) => {
    const label = `${index + 1}. ${shot.title || t("comicDrama.shot")}`;
    const clip = clips.get(shot.id);
    const kind = clip?.kind === "IMAGE" && shot.imageVersionId ? "IMAGE" : shot.videoVersionId ? "VIDEO" : "IMAGE";
    const target = { view: "shots", shot: shot.id, scene: shot.sceneId } as const;
    if (rework.has(shot.id)) issues.push({ reason: t("comicDrama.screenRework"), label, target });
    if (!shot.imageVersionId && !shot.videoVersionId) {
      issues.push({ reason: t("comicDrama.missingVisual"), label, target });
      return;
    }
    const needsReview =
      clip?.kind === kind ? reviewPictures.has(shot.id) : visualNeedsReview(shot, episode, style, kind);
    if (needsReview) {
      issues.push({ reason: t("comicDrama.reviewShots"), label, target });
    } else pictures++;
    const editTarget = { view: "edit", shot: shot.id } as const;
    if (!clip || stale.has(shot.id)) {
      issues.push({ reason: t("comicDrama.progressSync"), label, target: editTarget });
    } else {
      synced++;
      if (reviewNative.has(shot.id)) {
        issues.push({ reason: t("comicDrama.reviewNativeAudio"), label, target: editTarget });
      }
    }
  });

  episode.edit?.clips.forEach((clip, index) => {
    if (!shotIds.has(clip.shotId)) {
      issues.push({
        reason: t("comicDrama.progressOrphan"),
        label: t("comicDrama.progressClip", { 0: index + 1 }),
        target: { view: "edit", shot: clip.shotId },
      });
    }
  });
  let lines = 0;
  let voiced = 0;
  for (const scene of episode.scenes) {
    scene.lines.forEach((line, index) => {
      if (!line.text.trim()) return;
      lines++;
      const label = `${scene.title} · ${index + 1}. ${line.speaker ? line.speaker + " · " : ""}${line.text}`;
      const native = plan.originalAudioByLine.get(line.id);
      if (native && !stale.has(native)) {
        if (!reviewNative.has(native)) voiced++;
      } else if (line.audioVersionId && line.audioBasis === audioBasis(line, narrationVoice)) voiced++;
      else {
        issues.push({
          reason: t(line.audioVersionId ? "comicDrama.voiceNeedsReview" : "comicDrama.progressNoVoice"),
          label,
          target: { view: "script", scene: scene.id, line: line.id },
        });
      }
      if (episode.shots.length && !linked.has(line.id)) {
        const shot = episode.shots.find(item => item.sceneId === scene.id) ?? episode.shots[0];
        issues.push({
          reason: t("comicDrama.progressUnlinked"),
          label,
          target: { view: "shots", scene: scene.id, shot: shot?.id, line: line.id },
        });
      }
    });
  }
  return {
    episode,
    pictures,
    rework,
    synced,
    voiced,
    lines,
    issues,
    budget,
    orderChanged: clipOrderChanges(episode).size > 0,
  };
}
