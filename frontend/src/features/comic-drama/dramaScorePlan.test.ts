import { describe, expect, it } from "vitest";
import { type ComicDramaDocument } from "@/shared/api/comicDrama";
import { ApiError, type VideoCompositionRequest } from "@/shared/api/client";
import { newEpisode } from "./comicDramaDraft";
import { dramaPreviewOptions } from "./dramaPreviewOptions";
import { scoreLevels, scorePosition } from "./dramaScoreTiming";
import { musicTargets, scoreEpisodes, scoreSignature } from "./dramaScorePlan";

function story(): ComicDramaDocument {
  const first = {
    ...newEpisode("序曲"),
    id: "first",
    edit: {
      clips: [
        { shotId: "one", kind: "VIDEO" as const, versionId: "picture", durationMs: 2000, startMs: 0, keepAudio: false },
      ],
      captions: [{ id: "cue", text: "开场", startMs: 250, endMs: 1500 }],
      musicVersionId: "original",
      musicVolume: 0,
    },
  };
  return {
    style: "",
    narrationVoice: "",
    references: [],
    chapters: [],
    episodes: [first, { ...newEpisode("转折"), id: "second" }, { ...newEpisode("回声"), id: "third" }],
  };
}

describe("series soundtrack", () => {
  it("uses exact audio windows for both original voices and narration across the cut", () => {
    const levels = scoreLevels(5000, {
      durationMs: 5000,
      frames: 150,
      fontFamily: "Sans",
      shots: [
        {
          videoVersionId: "first",
          timelineStartMs: 0,
          durationMs: 2000,
          lines: [{ audioVersionId: "voice", startMs: 1000, endMs: 2300, trimStartMs: 0, trimEndMs: 1300, speed: 1 }],
        },
        {
          videoVersionId: "last",
          timelineStartMs: 2000,
          durationMs: 3000,
          lines: [],
          originalDialogue: [{ startMs: 150, endMs: 400 }],
        },
      ],
    });
    expect(levels[910]).toBeCloseTo(0.725);
    expect(levels[2200]).toBeCloseTo(0.45);
    expect(levels[2350]).toBeCloseTo(0.45);
    expect(levels[2615]).toBeCloseTo(0.725);
    expect(levels[2830]).toBe(1);
    expect(scorePosition(2.25, 1, levels)).toMatchObject({ loop: true, time: 0.25 });
    expect(scorePosition(2.25, 1, levels).gain).toBeCloseTo(0.45);
    expect(scorePosition(3, 1, levels).gain).toBe(0);
    expect(scorePosition(4.55, 1, levels).gain).toBeCloseTo(0.5);
    expect(scorePosition(5, 1, levels).gain).toBe(0);
    expect(scorePosition(4, 0.1, levels).loop).toBe(false);
    expect(scorePosition(4, 1)).toEqual({ loop: false, time: 1, gain: 1 });
  });

  it("changes only mixing when the score, volume and scope stay the same", () => {
    const input = story();
    const mixed = scoreEpisodes(input, "episode", "first", "original", 0, true);
    expect(mixed.episodes[0]?.edit).toMatchObject({ musicVersionId: "original", musicVolume: 0, smartMix: true });
    expect(mixed.episodes[1]).toBe(input.episodes[1]);
    expect(scoreSignature(input)).not.toEqual(scoreSignature(mixed));
    const removed = scoreEpisodes(mixed, "episode", "first", null, 0, true);
    expect(removed.episodes[0]?.edit?.smartMix).toBe(false);
  });
  it("fills only the episodes that lack music, even before their clips have been cut", () => {
    const script = story();
    expect(musicTargets(script, "empty", "first").map(item => item.id)).toEqual(["second", "third"]);
    const next = scoreEpisodes(script, "empty", "first", "music-version", 0.45);
    expect(next.episodes[0]).toBe(script.episodes[0]);
    expect(next.episodes.map(episode => episode.edit?.musicVolume)).toEqual([0, 0.45, 0.45]);
    expect(next.episodes.map(episode => episode.edit?.musicVersionId)).toEqual([
      "original",
      "music-version",
      "music-version",
    ]);
    expect(script.episodes[2]?.edit).toBeNull();
    expect(musicTargets(next, "empty", "first")).toHaveLength(0);
  });
  it("preserves editorial choices when changing or removing the score for one episode or the entire series", () => {
    const script = story();
    const shared = scoreEpisodes(script, "series", "second", "v2", 0.4);
    expect(shared.episodes[0]?.edit?.captions).toBe(script.episodes[0]?.edit?.captions);
    expect(shared.episodes[0]?.edit?.clips).toBe(script.episodes[0]?.edit?.clips);
    expect(shared.episodes.every(episode => episode.edit?.musicVersionId === "v2")).toBe(true);
    const silent = scoreEpisodes(shared, "episode", "third", null, 0.2);
    expect(silent.episodes[0]).toBe(shared.episodes[0]);
    expect(silent.episodes[2]?.edit).toMatchObject({ musicVersionId: null, musicVolume: 0.4 });
    expect(scoreSignature(silent)).not.toBe(scoreSignature(shared));
    const cleared = scoreEpisodes(silent, "series", "third", null, 0.2);
    expect(cleared.episodes.every(episode => !episode.edit?.musicVersionId)).toBe(true);
    expect(cleared.episodes[2]).toBe(silent.episodes[2]);
    expect(scoreSignature({ ...cleared, episodes: [...cleared.episodes].reverse() })).not.toEqual(
      scoreSignature(cleared),
    );
  });
});

describe("read-only timing", () => {
  const request: VideoCompositionRequest = {
    title: "ep",
    originalAudioMode: "MUTE",
    shots: [{ imageVersionId: "frame", sourceStartMs: 0, durationMs: 1200, speed: 1, fadeMs: 0, lines: [] }],
    music: { audioVersionId: "track", sourceStartMs: 0, volume: 0.2 },
  };
  it("keeps the schedule through volume changes, and invalidates it when the track, cut or project changes", () => {
    const key = dramaPreviewOptions("project", request, true).queryKey;
    const mix = (volume: number, audioVersionId = "track") =>
      dramaPreviewOptions("project", { ...request, music: { audioVersionId, sourceStartMs: 0, volume } }, true);
    expect(mix(0).queryKey).toEqual(key);
    expect(mix(0.91).queryKey).toEqual(key);
    expect(mix(0.91, "new").queryKey).not.toEqual(key);
    expect(dramaPreviewOptions("project", { ...request, shots: [] }, true).queryKey).not.toEqual(key);
    expect(dramaPreviewOptions("other", request, true).queryKey).not.toEqual(key);
  });
  it("only retries a temporarily occupied preview slot, at most twice", () => {
    const { retry } = dramaPreviewOptions("project", request, true);
    if (typeof retry !== "function") throw new Error("Missing preview retry policy");
    const occupied = new ApiError(429, "VIDEO_PREVIEW_BUSY", "busy", false);
    expect([0, 1, 2].map(n => retry(n, occupied))).toEqual([true, true, false]);
    expect(retry(0, new ApiError(422, "VIDEO_COMPOSITION_AUDIO_OVERFLOW", "short", false))).toBe(false);
    expect(retry(0, new ApiError(401, "ACCESS_DENIED", "denied", false))).toBe(false);
    expect(retry(0, new Error())).toBe(false);
  });
});
