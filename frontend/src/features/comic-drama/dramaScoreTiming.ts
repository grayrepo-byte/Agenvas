import type { VideoCompositionPreview } from "@/shared/api/client";

/** Same attack, release and gain as the renderer, using its placed lines and native sound windows. */
export function scoreLevels(duration: number, plan?: VideoCompositionPreview) {
  const levels = new Float32Array(Math.max(0, Math.round(duration))).fill(1);
  for (const shot of plan?.shots ?? []) {
    for (const line of [...shot.lines, ...(shot.originalDialogue ?? [])]) {
      const start = line.startMs + shot.timelineStartMs;
      const end = line.endMs + shot.timelineStartMs;
      const limit = Math.min(levels.length, end + 430);
      for (let ms = Math.max(0, start - 180); ms < limit; ms++) {
        const distance = ms < start ? (start - ms) / 180 : Math.max(0, ms - end) / 430;
        levels[ms] = Math.min(levels[ms] ?? 1, 0.45 + 0.55 * distance);
      }
    }
  }
  return levels;
}

/** The preview uses the decoded HTML audio duration, which can differ from file metadata. */
export function scorePosition(seconds: number, duration: number, levels?: Float32Array) {
  const known = Number.isFinite(duration) && duration > 0;
  const loop = !!levels && known && duration >= 0.5 && duration * 1000 < levels.length;
  const time = loop ? seconds % duration : known ? Math.min(seconds, duration) : seconds;
  if (!levels) return { loop, time, gain: 1 };
  const ms = Math.floor(seconds * 1000);
  const episode = Math.min(1, ms / 100, (levels.length - ms) / 900);
  const edge = known ? Math.min(1, Math.min(time, duration - time) / 0.07) : 1;
  return { loop, time, gain: Math.max(0, (levels[ms] ?? 0) * episode * edge) };
}
