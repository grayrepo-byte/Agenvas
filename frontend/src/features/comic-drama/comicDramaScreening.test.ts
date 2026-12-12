import { describe, expect, it } from "vitest";
import type { ComicDramaDocument, ComicDramaEpisode, ComicDramaOperation } from "@/shared/api/comicDrama";
import { createClientId } from "@/shared/lib/clientId";
import { newEpisode, newLine, newScene, newShot } from "./comicDramaDraft";
import { adoptResult, applyReview, pendingReviewShots, reviewRows } from "./comicDramaScreening";
import { assembleDramaClips, EMPTY_EDIT } from "./comicDramaTimeline";

function sample() {
  const line = { ...newLine(), text: "别忘了伞。", speaker: "阿宁" };
  const scene = { ...newScene(), lines: [line] };
  const shot = { ...newShot(scene.id), lineIds: [line.id] };
  const episode: ComicDramaEpisode = { ...newEpisode(), shots: [shot], scenes: [scene] };
  const document: ComicDramaDocument = {
    style: "水彩",
    narrationVoice: "",
    chapters: [],
    episodes: [episode],
    references: [],
  };
  function result(kind: "KEYFRAME" | "VIDEO" | "DUBBING"): ComicDramaOperation {
    return {
      id: createClientId(),
      taskId: createClientId(),
      kind,
      episodeId: episode.id,
      targetId: kind === "DUBBING" ? line.id : shot.id,
      basisVersion: 1,
      status: "SUCCEEDED",
      errorCode: null,
      resultVersionId: createClientId(),
      resultAssetId: createClientId(),
      createdAt: "2026-12-12T00:00:00Z",
    };
  }
  return { episode, document, shot, scene, line, result };
}

describe("comic drama screening decisions", () => {
  it("reads the original receipt after a split but writes only the moved shot or line", () => {
    const { episode, document, shot, scene, line, result } = sample();
    const remaining = { ...episode, shots: [], scenes: [] };
    const moved = { ...newEpisode(), shots: [shot], scenes: [scene] };
    const split = { ...document, episodes: [remaining, moved] };
    const image = result("KEYFRAME");
    const dubbed = result("DUBBING");
    const reviewed = adoptResult(split, document, moved.id, image);
    const next = adoptResult(reviewed, document, moved.id, dubbed);
    expect(next.episodes[0]).toBe(remaining);
    expect(next.episodes[1]?.shots[0]?.imageVersionId).toBe(image.resultVersionId);
    expect(next.episodes[1]?.reviews).toMatchObject([{ shotId: shot.id, decision: "ADOPTED" }]);
    expect(next.episodes[1]?.scenes[0]?.lines[0]?.audioVersionId).toBe(dubbed.resultVersionId);
    expect(() => adoptResult(split, document, remaining.id, image)).toThrow();
    expect(() => adoptResult(split, document, moved.id, { ...image, episodeId: moved.id })).toThrow();
    const changed = { ...moved, scenes: [{ ...scene, lines: [{ ...line, speaker: "阿舟" }] }] };
    const revised = { ...split, episodes: [remaining, changed] };
    expect(() => adoptResult(revised, document, moved.id, dubbed)).toThrow();
    expect(() => adoptResult(revised, document, moved.id, result("VIDEO"))).toThrow();
  });

  it("deduplicates versions, leaves an approved shot intact when rejecting an alternative, and retains edit clips", () => {
    const { episode, document, shot, result } = sample();
    const approved = result("KEYFRAME");
    const alternative = result("KEYFRAME");
    alternative.results = [];
    const selected = adoptResult(document, document, episode.id, approved);
    const current = selected.episodes[0]!;
    current.edit = { ...EMPTY_EDIT, clips: assembleDramaClips(current) };
    const [row] = reviewRows(current, "KEYFRAME", [alternative, approved, approved, result("VIDEO")]);
    expect(row?.choices.map(choice => choice.versionId)).toEqual([
      alternative.resultVersionId,
      approved.resultVersionId,
    ]);
    const unchanged = applyReview(
      selected,
      episode.id,
      "KEYFRAME",
      [row!.choices[0]!],
      "REJECTED",
      "色调不同",
      new Map(),
    );
    expect(pendingReviewShots(unchanged.episodes[0]!)).toEqual(new Set());
    expect(unchanged.episodes[0]?.shots[0]?.imageVersionId).toBe(approved.resultVersionId);
    const rejected = applyReview(
      unchanged,
      episode.id,
      "KEYFRAME",
      [row!.choices[1]!],
      "REJECTED",
      "视线错位",
      new Map(),
    );
    expect(pendingReviewShots(rejected.episodes[0]!)).toEqual(new Set([shot.id]));
    expect(rejected.episodes[0]?.shots[0]?.imageVersionId).toBeNull();
    expect(rejected.episodes[0]?.edit?.clips[0]?.versionId).toBe(approved.resultVersionId);
    expect(rejected.episodes[0]?.reviews?.map(review => review.reason)).toEqual(["", "色调不同", "视线错位"]);
  });

  it("resolves rework independently for still images and video, even when the shot has no prior result", () => {
    const { episode, document, shot, result } = sample();
    const missing = [{ shotId: shot.id, versionId: null }];
    const still = applyReview(document, episode.id, "KEYFRAME", missing, "REWORK", "换装", new Map());
    const both = applyReview(still, episode.id, "VIDEO", missing, "REWORK", "走位", new Map());
    const withVideo = adoptResult(both, document, episode.id, result("VIDEO"));
    expect(pendingReviewShots(withVideo.episodes[0]!, "VIDEO")).toEqual(new Set());
    expect(pendingReviewShots(withVideo.episodes[0]!)).toEqual(new Set([shot.id]));
    const ready = adoptResult(withVideo, document, episode.id, result("KEYFRAME"));
    expect(pendingReviewShots(ready.episodes[0]!)).toEqual(new Set());
    expect(ready.episodes[0]?.reviews).toHaveLength(4);
  });

  it("rejects duplicate picks, changed targets, stale inputs and incomplete decisions without mutating the draft", () => {
    const { episode, document, shot, result } = sample();
    const [row] = reviewRows(episode, "KEYFRAME", [result("KEYFRAME")]);
    const choice = row!.choices[0]!;
    const bases = new Map([[1, document]]);
    expect(() => applyReview(document, episode.id, "KEYFRAME", [choice, choice], "ADOPTED", "", bases)).toThrow();
    expect(() => applyReview(document, episode.id, "VIDEO", [choice], "REJECTED", "错误", bases)).toThrow();
    expect(() => applyReview(document, episode.id, "KEYFRAME", [choice], "REWORK", "  ", bases)).toThrow();
    expect(() => applyReview(document, episode.id, "KEYFRAME", [choice], "ADOPTED", "", new Map())).toThrow();
    expect(() =>
      applyReview(document, episode.id, "KEYFRAME", [{ ...choice, shotId: createClientId() }], "ADOPTED", "", bases),
    ).toThrow();
    expect(shot.imageVersionId).toBeNull();
    expect(episode.reviews).toBeUndefined();
  });
});
