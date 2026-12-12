import { describe, expect, it } from "vitest";
import { newEpisode, newLine, newScene, newShot } from "./comicDramaDraft";
import { applySplit, planSplit } from "./comicDramaSplitPlan";
import { assembleDramaClips } from "./comicDramaTimeline";
import { appearanceBasis } from "./ComicDramaShots";

const limits = { maxFrames: 18000, maxShots: 60, maxLines: 300, maxSubtitles: 2000 };

function fixture(count: number) {
  const scene = { ...newScene("桥上"), time: "凌晨", weather: "雨", action: "红伞\n脚步" };
  const shots = Array.from({ length: count }, (_, i) => ({
    ...newShot(scene.id),
    title: String(i + 1),
    imageVersionId: "image-" + i,
  }));
  const episode = { ...newEpisode("过桥"), handoff: "门开了", scenes: [scene], shots };
  return {
    ...episode,
    edit: { musicVersionId: "music", musicVolume: 0.15, clips: assembleDramaClips(episode), captions: [] },
  };
}

describe("splitting an existing edit", () => {
  it("fits the deployed shot limit, preserving identities, sources and selected footage", () => {
    const origin = fixture(61);
    const ep = { ...origin, sources: [{ chapterId: "first", chapterVersion: 3, start: 2, end: 50 }] };
    const plan = planSplit(ep, limits, 1);
    const parts = applySplit(plan.parts!);
    expect(parts.map(p => p.shots.length)).toEqual([31, 30]);
    expect(parts[0]?.id).toBe(ep.id);
    expect(parts[1]?.id).not.toBe(ep.id);
    expect(parts.map(p => p.handoff)).toEqual(["", ep.handoff]);
    expect(parts[1]?.sources).toEqual(ep.sources);
    expect(parts.flatMap(p => p.shots)).toEqual(ep.shots);
    expect(parts.flatMap(p => p.edit?.clips)).toEqual(ep.edit.clips);
    expect(parts[1]?.edit?.musicVolume).toBe(0.15);
    expect(appearanceBasis(ep.shots[60]!, parts[1]!, "ink")).toEqual(appearanceBasis(ep.shots[60]!, ep, "ink"));
    expect(planSplit(ep, limits, 100).error).toBeTruthy();
  });
  it("balances duration at equally safe boundaries and handles a full two hundred shot episode", () => {
    const ep = fixture(5);
    ep.edit.clips[0]!.durationMs = 20000;
    expect(planSplit(ep, limits, 1, 4).parts?.map(part => part.end)).toEqual([1, 5]);
    expect(planSplit(fixture(200), limits, 1).parts?.map(part => part.end)).toEqual([50, 100, 150, 200]);
  });
  it("prefers scene boundaries and honors exact frame limits even for missing clips", () => {
    const ep = fixture(6);
    const next = newScene("走廊");
    ep.scenes.push({ ...next, weather: "晴" });
    ep.shots.slice(2).forEach(shot => {
      shot.sceneId = next.id;
    });
    expect(planSplit(ep, limits, 1, 4).parts?.map(p => p.end)).toEqual([2, 6]);
    expect(planSplit({ ...ep, edit: null }, { ...limits, maxFrames: 300 }, 1).parts?.map(p => p.end)).toEqual([
      2, 4, 6,
    ]);
    expect(planSplit(ep, { ...limits, maxFrames: 149 }, 1).error).toBeTruthy();
  });
  it("follows manual clip order, moves review and voice overrides, retains unlinked lines and action rows", () => {
    const ep = fixture(3);
    const [a, b, c] = ep.shots;
    const line = { ...newLine(), text: "有人吗？", audioVersionId: "voice" };
    const unlinked = { ...newLine(), text: "脚步" };
    b!.lineIds = [line.id];
    c!.lineIds = [line.id];
    const [one, two, three] = ep.edit.clips;
    const review = {
      id: "review",
      shotId: b!.id,
      kind: "KEYFRAME" as const,
      decision: "REWORK" as const,
      versionId: null,
      reason: "重画",
      createdAt: "2026-01-01T00:00:00Z",
    };
    const edit = {
      ...ep.edit,
      clips: [one!, { ...three!, startMs: 900 }, two!],
      captions: [
        { id: line.id, text: "有人吗！", startMs: 5100, endMs: 5900 },
        { id: "cue", text: "第二天", startMs: 10500, endMs: 12000 },
      ],
    };
    const data = {
      ...ep,
      reviews: [review],
      scenes: [{ ...ep.scenes[0]!, lines: [unlinked, line], actionRowsBeforeLines: [1, 2] }],
      edit,
    };
    expect(planSplit(data, limits, 1, 1).error).toBeTruthy();
    const parts = applySplit(planSplit(data, limits, 1, 2).parts!);
    expect(parts.map(p => p.shots)).toEqual([[a], [c, b]]);
    expect(parts[1]?.edit?.clips[0]?.startMs).toBe(900);
    expect(parts[1]?.edit?.captions.map(c => [c.startMs, c.endMs])).toEqual([
      [100, 900],
      [5500, 7000],
    ]);
    expect(parts.map(p => p.scenes[0]?.lines)).toEqual([[unlinked], [line]]);
    expect(parts.map(p => p.scenes[0]?.actionRowsBeforeLines)).toEqual([[1], [2]]);
    expect(parts.map(p => p.reviews)).toEqual([[], [review]]);
  });
  it("keeps standalone and native audio captions within the actual floored duration of each cut", () => {
    const ep = fixture(2);
    const line = { ...newLine(), text: "慢一点" };
    ep.shots[0]!.lineIds = [line.id];
    const clips = ep.edit.clips.map(clip => ({ ...clip, durationMs: 167, kind: "VIDEO" as const, keepAudio: true }));
    for (const [startMs, endMs] of [
      [0, 167],
      [166, 333],
    ] as const) {
      const edit = { ...ep.edit, clips, captions: [{ id: line.id, text: "慢一点", startMs, endMs }] };
      expect(
        planSplit({ ...ep, scenes: [{ ...ep.scenes[0]!, lines: [line] }], edit }, limits, 1, 1).error,
      ).toBeTruthy();
    }
  });
  it("respects line and subtitle limits, rejects invalid and unsafe cuts", () => {
    const ep = fixture(3);
    const lines = ep.shots.map(shot => {
      const line = { ...newLine(), text: "回家" };
      shot.lineIds = [line.id];
      return line;
    });
    const data = { ...ep, scenes: [{ ...ep.scenes[0]!, lines }] };
    for (const change of [{ maxLines: 1 }, { maxSubtitles: 1 }])
      expect(planSplit(data, { ...limits, ...change }, 1).parts).toHaveLength(3);
    const caption = { id: "sign", text: "午夜", startMs: 4000, endMs: 11000 };
    const edit = { ...data.edit, captions: [caption] };
    expect(planSplit({ ...data, edit }, limits, 1, 2).error).toBeTruthy();
    expect(planSplit({ ...data, shots: data.shots.slice(1) }, limits, 1).error).toBeTruthy();
    expect(planSplit(data, limits, 1, 0).error).toBeTruthy();
    expect(planSplit(data, limits, 1, 5.5).error).toBeTruthy();
    expect(planSplit(data, limits, 1, 61).error).toBeTruthy();
  });
});
