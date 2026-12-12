import type {
  VideoCompositionCapabilities,
  VideoCompositionPreview,
  VideoCompositionRequest,
} from "@/shared/api/client";
import type { ComicDramaEpisode } from "@/shared/api/comicDrama";
import { t } from "@/shared/i18n";
import { COMPOSITION_FPS, frameTimeMs } from "../canvas/compositionTimeline";
import { moveItem, type DramaClip, type DramaEdit, type DramaLine } from "./comicDramaDraft";
import { audioBasis } from "./ComicDramaScript";
import { videoDialogueBasis, visualNeedsReview } from "./ComicDramaShots";

export const EMPTY_EDIT: DramaEdit = { clips: [], musicVersionId: null, musicVolume: 0.2, captions: [] };
export type DramaResolution = VideoCompositionCapabilities["resolutions"][number];
export const DEFAULT_DRAMA_RESOLUTION: DramaResolution = "720P";

export function clipForShot(
  shot: ComicDramaEpisode["shots"][number],
  kind: DramaClip["kind"],
  existing?: DramaClip,
): DramaClip | undefined {
  const versionId = kind === "IMAGE" ? shot.imageVersionId : shot.videoVersionId;
  if (!versionId) return undefined;
  if (existing?.versionId === versionId) return existing;
  return {
    shotId: shot.id,
    kind,
    versionId,
    startMs: 0,
    durationMs: existing?.durationMs ?? shot.durationMs,
    keepAudio: kind === "VIDEO" && (existing?.keepAudio ?? false),
  };
}

export function assembleDramaClips(episode: ComicDramaEpisode): DramaClip[] {
  const current = new Map(episode.edit?.clips.map(clip => [clip.shotId, clip]));
  return episode.shots.flatMap(shot => {
    const existing = current.get(shot.id);
    const clip =
      (existing && clipForShot(shot, existing.kind, existing)) ||
      clipForShot(shot, shot.videoVersionId ? "VIDEO" : "IMAGE", existing);
    return clip ? [clip] : [];
  });
}

/** Compare the positions of assembled shots. Missing shots and orphaned clips have their own controls. */
export function clipOrderChanges(episode: ComicDramaEpisode): Map<string, { from: number; to: number }> {
  const shotIds = new Set(episode.shots.map(shot => shot.id));
  const positions = new Map<string, number>();
  episode.edit?.clips.forEach((clip, index) => {
    if (shotIds.has(clip.shotId)) positions.set(clip.shotId, index);
  });
  const slots = [...positions.values()];
  const placedShots = episode.shots.filter(shot => positions.has(shot.id));
  const changes = new Map<string, { from: number; to: number }>();
  placedShots.forEach((shot, index) => {
    const from = positions.get(shot.id);
    const to = slots[index];
    if (from !== undefined && to !== undefined && from !== to) changes.set(shot.id, { from, to });
  });
  return changes;
}

export function moveClipToShotOrder(episode: ComicDramaEpisode, shotId: string): ComicDramaEpisode {
  const change = clipOrderChanges(episode).get(shotId);
  if (!episode.edit || !change) return episode;
  const clips = moveItem(episode.edit.clips, change.from, change.to - change.from);
  return { ...episode, edit: { ...episode.edit, clips } };
}

export function episodeLineMap(episode: ComicDramaEpisode): Map<string, DramaLine> {
  return new Map(episode.scenes.flatMap(scene => scene.lines.map(line => [line.id, line])));
}

export function analyzeDramaComposition(
  episode: ComicDramaEpisode,
  narrationVoice: string,
  style: string,
  resolution: DramaResolution = DEFAULT_DRAMA_RESOLUTION,
) {
  const edit = episode.edit ?? EMPTY_EDIT;
  const shotLookup = new Map(episode.shots.map(shot => [shot.id, shot]));
  const clipLookup = new Map(edit.clips.map(clip => [clip.shotId, clip]));
  const lineLookup = episodeLineMap(episode);
  const seenLines = new Set<string>();
  const missingPictures = episode.shots.filter(shot => !clipLookup.has(shot.id));
  const stalePictures = episode.shots.filter(shot => {
    const clip = clipLookup.get(shot.id);
    return clip && visualNeedsReview(shot, episode, style, clip.kind);
  });
  const staleClips = edit.clips.filter(clip => {
    const shot = shotLookup.get(clip.shotId);
    return !shot || (clip.kind === "IMAGE" ? shot.imageVersionId : shot.videoVersionId) !== clip.versionId;
  });
  const staleNativeVoices = edit.clips.flatMap(clip => {
    const shot = shotLookup.get(clip.shotId);
    return shot &&
      clip.kind === "VIDEO" &&
      clip.keepAudio &&
      shot.videoDialogueBasis !== videoDialogueBasis(shot, episode)
      ? [shot]
      : [];
  });
  const missingLines: DramaLine[] = [];
  const originalAudioByLine = new Map<string, string>();
  const orderedLines: DramaLine[][] = [];
  const shots = edit.clips.map(clip => {
    const shot = shotLookup.get(clip.shotId);
    let requireOriginalAudio = false;
    const lines = (shot?.lineIds ?? []).flatMap(lineId => {
      if (seenLines.has(lineId)) return [];
      seenLines.add(lineId);
      const line = lineLookup.get(lineId);
      if (!line?.text.trim()) return [];
      if (!line.audioVersionId || line.audioBasis !== audioBasis(line, narrationVoice)) {
        if (clip.kind === "VIDEO" && clip.keepAudio) {
          requireOriginalAudio = true;
          originalAudioByLine.set(line.id, clip.shotId);
        } else missingLines.push(line);
        return [];
      }
      return [line];
    });
    orderedLines.push(lines);
    return {
      ...(clip.kind === "IMAGE" ? { imageVersionId: clip.versionId } : { videoVersionId: clip.versionId }),
      keepAudio: clip.keepAudio,
      ...(requireOriginalAudio ? { requireOriginalAudio } : {}),
      allowDialogueCarry: true,
      sourceStartMs: clip.startMs,
      durationMs: clip.durationMs,
      speed: 1,
      fadeMs: 0,
      lines: lines.flatMap(line => (line.audioVersionId ? [{ audioVersionId: line.audioVersionId }] : [])),
    };
  });
  for (const line of lineLookup.values()) {
    if (line.text.trim() && !seenLines.has(line.id)) missingLines.push(line);
  }
  const request: VideoCompositionRequest = {
    title:
      episode.title
        .trim()
        .slice(0, 160)
        .replace(/[\uD800-\uDBFF]$/u, "") || t("comicDrama.untitledEpisode"),
    originalAudioMode: "MUTE",
    output: { resolution, aspectRatio: "9:16" },
    shots,
    ...(edit.musicVersionId
      ? { music: { audioVersionId: edit.musicVersionId, sourceStartMs: 0, volume: edit.musicVolume } }
      : {}),
  };
  return {
    request,
    orderedLines,
    missingPictures,
    stalePictures,
    staleClips,
    missingLines,
    staleNativeVoices,
    originalAudioByLine,
  };
}

export function clipFrames(durationMs: number) {
  return Math.floor((durationMs * COMPOSITION_FPS) / 1000);
}

/** Export requires every shot. Missing clips reserve their storyboard time, but only assembled
 * clips consume the read-only preview budget. Each voiced line also contributes one subtitle. */
export function dramaDeliveryBudget(
  episode: ComicDramaEpisode,
  planInput: ReturnType<typeof analyzeDramaComposition>,
  limits: Pick<VideoCompositionCapabilities, "maxFrames" | "maxShots" | "maxLines" | "maxSubtitles">,
) {
  const edit = episode.edit ?? EMPTY_EDIT;
  const shots = episode.shots.length;
  const shotIds = new Set(episode.shots.map(shot => shot.id));
  const previewFrames = edit.clips.reduce(
    (sum, clip) => sum + (shotIds.has(clip.shotId) ? clipFrames(clip.durationMs) : 0),
    0,
  );
  const frames = planInput.missingPictures.reduce((sum, shot) => sum + clipFrames(shot.durationMs), previewFrames);
  const durationMs = Math.floor(frameTimeMs(frames));
  const voiceIds = new Set(planInput.orderedLines.flatMap(lines => lines.map(line => line.id)));
  const lines = voiceIds.size;
  // A correction to a timed caption replaces its text, not its identity or time slot.
  const subtitles = lines + edit.captions.filter(caption => !voiceIds.has(caption.id)).length;
  const overShots = shots > limits.maxShots;
  const overLines = lines > limits.maxLines;
  const overDuration = frames > limits.maxFrames;
  const overSubtitles = subtitles > limits.maxSubtitles;
  return {
    shots,
    lines,
    subtitles,
    frames,
    durationMs,
    overShots,
    overLines,
    overSubtitles,
    overDuration,
    exceeded: overShots || overLines || overSubtitles || overDuration,
    previewExceeded: edit.clips.length > limits.maxShots || overLines || previewFrames > limits.maxFrames,
  };
}

export function captionTiming(
  plan: VideoCompositionPreview | undefined,
  orderedLines: DramaLine[][],
  edits: DramaEdit["captions"],
) {
  const overrides = new Map(edits.map(caption => [caption.id, caption]));
  const automatic: DramaEdit["captions"] = [];
  plan?.shots.forEach((shot, shotIndex) => {
    const lines = orderedLines[shotIndex] ?? [];
    shot.lines.forEach((voice, lineIndex) => {
      const line = lines[lineIndex];
      if (!line) return;
      const existing = overrides.get(line.id);
      automatic.push({
        id: line.id,
        text: existing?.text || line.text,
        startMs: Math.round(shot.timelineStartMs + voice.startMs),
        endMs: Math.round(shot.timelineStartMs + voice.endMs),
      });
      overrides.delete(line.id);
    });
  });
  return [...automatic, ...overrides.values()].sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs);
}

export function dramaTimeline(episode: ComicDramaEpisode) {
  const clips = episode.edit?.clips ?? [];
  const clipsByShot = new Map(clips.map(clip => [clip.shotId, clip]));
  const shotsById = new Map(episode.shots.map(shot => [shot.id, shot]));
  // Insert missing shots before their next placed neighbour in the script while keeping clip order.
  const before = new Map<string, string[]>();
  let unplaced: string[] = [];
  for (const shot of episode.shots) {
    if (clipsByShot.has(shot.id)) {
      before.set(shot.id, unplaced);
      unplaced = [];
    } else {
      unplaced.push(shot.id);
    }
  }
  const ids = [...clips.flatMap(clip => [...(before.get(clip.shotId) ?? []), clip.shotId]), ...unplaced];
  let frame = 0;
  return ids.flatMap(id => {
    const shot = shotsById.get(id);
    if (!shot) return [];
    const clip = clipsByShot.get(id);
    const frames = clipFrames(clip?.durationMs ?? shot.durationMs);
    const start = frameTimeMs(frame);
    frame += frames;
    return [{ shot, clip, start, end: frameTimeMs(frame) }];
  });
}
