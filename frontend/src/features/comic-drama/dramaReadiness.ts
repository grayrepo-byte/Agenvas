import type { ComicDramaDocument, DramaStage } from "@/shared/api/comicDrama";
import { dramaTimeline } from "./comicDramaTimeline";
import { audioBasis } from "./ComicDramaScript";
import { visualDirection, videoDialogueBasis, visualNeedsReview } from "./ComicDramaShots";

/** File presence alone cannot tell us whether a take belongs to this draft.
 * This is a display projection. Only the server calculates the billable batch. */
export function stageReadiness(doc: ComicDramaDocument, originalAudio: boolean, delivered: boolean) {
  const episodes = doc.episodes;
  const ready: Record<DramaStage, boolean> = {
    STORY: !!episodes.length || doc.chapters.some(chapter => !!chapter.text.trim()),
    OUTLINE: !!episodes.length,
    SCRIPT: episodes.length > 0 && episodes.every(ep => ep.scenes.length),
    STORYBOARD: episodes.length > 0 && episodes.every(ep => ep.shots.length),
    MEDIA: false,
    EDIT: false,
    EXPORT: false,
  };
  if (!ready.STORYBOARD) return ready;
  let synced = true;
  for (const episode of episodes) {
    const pending = new Map(
      episode.scenes.flatMap(scene =>
        scene.lines.filter(line => line.text.trim()).map(line => [line.id, line] as const),
      ),
    );
    if (episode.edit?.clips.length !== episode.shots.length) synced = false;
    for (const { shot, clip } of dramaTimeline(episode)) {
      const kind = "VIDEO";
      const version = shot.videoVersionId;
      if (!version || visualNeedsReview(shot, episode, visualDirection(doc), kind)) return ready;
      if (clip?.versionId !== version || clip.kind !== kind) synced = false;
      const keepAudio = clip?.versionId === version ? clip.keepAudio : originalAudio;
      const recorded = keepAudio && shot.videoDialogueBasis === videoDialogueBasis(shot, episode);
      if (keepAudio && !recorded) synced = false;
      for (const id of shot.lineIds) {
        const line = pending.get(id);
        if (!line) continue;
        if (!recorded && (!line.audioVersionId || line.audioBasis !== audioBasis(line, doc.narrationVoice)))
          return ready;
        pending.delete(id);
      }
    }
    if (pending.size) return ready;
  }
  ready.MEDIA = true;
  ready.EDIT = synced;
  ready.EXPORT = synced && delivered;
  return ready;
}
