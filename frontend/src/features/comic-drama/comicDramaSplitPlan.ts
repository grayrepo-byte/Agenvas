import type { VideoCompositionCapabilities } from "@/shared/api/client";
import type { ComicDramaEpisode } from "@/shared/api/comicDrama";
import { createClientId } from "@/shared/lib/clientId";
import { t } from "@/shared/i18n";
import { frameTimeMs } from "@/shared/media/compositionTimeline";
import { analyzeDramaComposition, clipFrames, dramaTimeline } from "./comicDramaTimeline";

type Limits = Pick<VideoCompositionCapabilities, "maxShots" | "maxFrames" | "maxLines" | "maxSubtitles">;
type Segment = { start: number; end: number; durationMs: number; episode: ComicDramaEpisode };
const MAX_EPISODES = 100;
const MAX_TITLE = 240;

/** Plan in playback order. Preview is pure, identities for the new episodes are allocated on confirmation. */
export function planSplit(
  episode: ComicDramaEpisode,
  limits: Limits,
  episodeCount: number,
  maximum = limits.maxShots,
  narrationVoice = "",
): { error: string; parts?: never } | { parts: Segment[]; error?: never } {
  if (!Number.isInteger(maximum) || maximum < 1 || maximum > limits.maxShots)
    return { error: t("comicDrama.splitLimit", { 0: limits.maxShots }) };
  const timeline = dramaTimeline(episode);
  const count = timeline.length;
  const { edit } = episode;
  if ((edit?.clips.length ?? 0) !== timeline.filter(item => item.clip).length)
    return { error: t("comicDrama.splitOrphan") };

  const firstScene = new Map<string, number>();
  const lineIndex = new Map<string, number>();
  const blocked = new Set<number>();
  const frames = [0];
  const assembled = [0];
  timeline.forEach(({ shot, clip }, index) => {
    if (shot.sceneId && !firstScene.has(shot.sceneId)) firstScene.set(shot.sceneId, index);
    for (const id of shot.lineIds) {
      const first = lineIndex.get(id);
      if (first === undefined) lineIndex.set(id, index);
      // One performance may span multiple shots. Never duplicate the line or its billing identity.
      else for (let cut = first + 1; cut <= index; cut++) blocked.add(cut);
    }
    frames.push(frames[index]! + clipFrames(clip?.durationMs ?? shot.durationMs, clip?.speed));
    assembled.push(assembled[index]! + (clip ? clipFrames(clip.durationMs, clip.speed) : 0));
  });

  const voices = Array<number>(count).fill(0);
  const subtitles = Array<number>(count).fill(0);
  const plan = analyzeDramaComposition(episode, narrationVoice, "");
  const autoSubtitles = new Set(plan.orderedLines.flatMap(lines => lines.map(line => line.id)));
  for (const scene of episode.scenes)
    for (const line of scene.lines) {
      const index = lineIndex.get(line.id) ?? firstScene.get(scene.id) ?? 0;
      lineIndex.set(line.id, index);
      if (line.text.trim() && !plan.originalAudioByLine.has(line.id)) {
        voices[index]!++;
        subtitles[index]!++;
      }
    }
  // Standalone subtitles use the assembled timeline, which excludes unfilled storyboard slots.
  const times = assembled.map(frame => Math.floor(frameTimeMs(frame)));
  const lastManualEnd = Array<number>(count).fill(0);
  const cueIndex = new Map<string, number>();
  for (const cue of edit?.captions ?? []) {
    const line = lineIndex.get(cue.id);
    if (line !== undefined && autoSubtitles.has(cue.id)) {
      cueIndex.set(cue.id, line);
      continue;
    }
    const end = times.findIndex(time => time >= cue.endMs);
    if (end < 1 || cue.startMs < 0) return { error: t("comicDrama.splitTiming") };
    for (let i = 1; i < end; i++) if (times[i]! > cue.startMs) blocked.add(i);
    lastManualEnd[end - 1] = Math.max(lastManualEnd[end - 1]!, cue.endMs);
    cueIndex.set(cue.id, end - 1);
    subtitles[end - 1]!++;
  }

  // Prefer fewer episodes and then scene boundaries. For equal part counts and total
  // duration, minimizing the sum of squared durations minimizes variance in episode lengths.
  const best = new Map<number, { end: number; parts: number; interruptions: number; squaredFrames: number }>();
  best.set(count, { end: count, parts: 0, interruptions: 0, squaredFrames: 0 });
  for (let start = count - 1; start >= 0; start--) {
    if (blocked.has(start)) continue;
    let lines = 0;
    let cues = 0;
    let latestEnd = 0;
    for (let end = start + 1; end <= Math.min(start + maximum, count); end++) {
      lines += voices[end - 1]!;
      cues += subtitles[end - 1]!;
      if (frames[end]! - frames[start]! > limits.maxFrames || lines > limits.maxLines || cues > limits.maxSubtitles)
        break;
      latestEnd = Math.max(latestEnd, lastManualEnd[end - 1]!);
      // Rounding two absolute frame times can give one millisecond more than the standalone cut.
      if (latestEnd - times[start]! > Math.floor(frameTimeMs(assembled[end]! - assembled[start]!))) continue;
      const tail = best.get(end);
      if (!tail) continue;
      const parts = 1 + tail.parts;
      const interruptions =
        tail.interruptions + Number(end < count && timeline[end - 1]!.shot.sceneId === timeline[end]!.shot.sceneId);
      const squaredFrames = tail.squaredFrames + (frames[end]! - frames[start]!) ** 2;
      const prior = best.get(start);
      if (
        !prior ||
        parts < prior.parts ||
        (parts === prior.parts &&
          (interruptions < prior.interruptions ||
            (interruptions === prior.interruptions && squaredFrames <= prior.squaredFrames)))
      )
        best.set(start, { end, parts, interruptions, squaredFrames });
    }
  }
  const first = best.get(0);
  if (!first) return { error: t("comicDrama.splitBlocked") };
  if (first.parts + episodeCount - 1 > MAX_EPISODES)
    return { error: t("comicDrama.splitTooMany", { 0: MAX_EPISODES }) };
  const parts: Segment[] = [];
  const shotIndex = new Map(timeline.map(({ shot }, index) => [shot.id, index]));
  for (let start = 0; start < count;) {
    const end = best.get(start)!.end;
    const included = (index: number) => index >= start && index < end;
    const slice = timeline.slice(start, end);
    const scenes = new Set(slice.map(({ shot }) => shot.sceneId));
    const duration = frames[end]! - frames[start]!;
    const suffix = ` (${parts.length + 1}/${first.parts})`;
    const title = episode.title.slice(0, MAX_TITLE - suffix.length).replace(/[\uD800-\uDBFF]$/u, "") + suffix;
    const segment: ComicDramaEpisode = {
      ...episode,
      title,
      targetSeconds: Math.max(1, Math.round((episode.targetSeconds * duration) / Math.max(1, frames[count]!))),
      handoff: end === count ? episode.handoff : "",
      shots: slice.map(({ shot }) => shot),
      reviews: episode.reviews?.filter(review => included(shotIndex.get(review.shotId) ?? 0)),
      scenes: episode.scenes.flatMap(scene => {
        const keep = scene.lines.map(line => included(lineIndex.get(line.id)!));
        if (!scenes.has(scene.id) && !keep.includes(true) && !included(firstScene.get(scene.id) ?? 0)) return [];
        return [
          {
            ...scene,
            lines: scene.lines.filter((_, i) => keep[i]),
            actionRowsBeforeLines: scene.actionRowsBeforeLines?.filter((_, i) => keep[i]),
          },
        ];
      }),
      edit: edit && {
        ...edit,
        clips: slice.flatMap(({ clip }) => (clip ? [clip] : [])),
        captions: edit.captions.flatMap(cue => {
          if (!included(cueIndex.get(cue.id)!)) return [];
          // Text corrections follow their line. The render preview recomputes exact voice timing.
          const startMs = Math.max(0, cue.startMs - times[start]!);
          return [{ ...cue, startMs, endMs: Math.max(startMs + 1, cue.endMs - times[start]!) }];
        }),
      },
    };
    parts.push({ start, end, durationMs: Math.floor(frameTimeMs(duration)), episode: segment });
    start = end;
  }
  return { parts };
}

export function applySplit(parts: Segment[]) {
  return parts.map(({ episode }, index) => (index ? { ...episode, id: createClientId() } : episode));
}
