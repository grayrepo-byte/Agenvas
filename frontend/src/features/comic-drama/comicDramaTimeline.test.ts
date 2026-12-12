import { describe, expect, it } from "vitest";
import { audioBasis } from "./ComicDramaScript";
import { appearanceBasis, videoDialogueBasis, visualNeedsReview } from "./ComicDramaShots";
import { newEpisode, newLine, newScene, newShot } from "./comicDramaDraft";
import {
  analyzeDramaComposition,
  assembleDramaClips,
  captionTiming,
  clipOrderChanges,
  dramaTimeline,
  moveClipToShotOrder,
} from "./comicDramaTimeline";

function example() {
  const episode = newEpisode("Example");
  const scene = newScene("Scene");
  const line = { ...newLine(), kind: "NARRATION" as const, text: "A light appeared", audioVersionId: "voice-v1" };
  const photograph = { ...newShot(scene.id), imageVersionId: "image-v1", lineIds: [line.id] };
  const moving = { ...newShot(scene.id), videoVersionId: "video-v1", lineIds: [line.id] };
  const basis = {
    ...episode,
    scenes: [{ ...scene, lines: [{ ...line, audioBasis: audioBasis(line, "reader") }] }],
  };
  const planned = {
    ...basis,
    shots: [
      { ...photograph, appearanceBasis: appearanceBasis(photograph, basis, "ink") },
      { ...moving, videoAppearanceBasis: appearanceBasis(moving, basis, "ink") },
    ],
  };
  return {
    ...planned,
    edit: { clips: assembleDramaClips(planned), musicVersionId: null, musicVolume: 0.2, captions: [] },
  };
}

describe("Comic drama timelines", () => {
  it("places shared narration once across a still-to-video cut and tracks native dialogue independently", () => {
    const episode = example();
    const [still, video] = episode.shots;
    const [firstClip, secondClip] = episode.edit.clips;
    const [scene] = episode.scenes;
    if (!still || !video || !firstClip || !secondClip || !scene) throw new Error("Invalid fixture");
    const native = {
      ...episode,
      shots: [still, { ...video, videoDialogueBasis: videoDialogueBasis(video, episode) }],
      edit: { ...episode.edit, clips: [firstClip, { ...secondClip, keepAudio: true }] },
    };
    const initial = analyzeDramaComposition(native, "reader", "ink");
    expect(initial.request.shots[0]).toMatchObject({
      imageVersionId: "image-v1",
      lines: [{ audioVersionId: "voice-v1" }],
    });
    expect(initial.request.shots[1]).toMatchObject({ videoVersionId: "video-v1", lines: [], keepAudio: true });
    expect(initial.staleNativeVoices).toEqual([]);
    const revised = {
      ...native,
      scenes: [{ ...scene, lines: scene.lines.map(line => ({ ...line, text: "A bright light appeared" })) }],
    };
    const after = analyzeDramaComposition(revised, "reader", "ink");
    expect(after.missingLines.map(line => line.text)).toEqual(["A bright light appeared"]);
    expect(after.stalePictures).toEqual([]);
    expect(after.staleNativeVoices.map(shot => shot.id)).toEqual([video.id]);
  });

  it("reviews the still and video independently after the style changes", () => {
    const episode = example();
    const [still, video] = episode.shots;
    const clip = episode.edit.clips[0];
    if (!still || !video || !clip) throw new Error("Invalid fixture");
    const updated = { ...still, videoVersionId: video.videoVersionId };
    const reviewed = { ...updated, appearanceBasis: appearanceBasis(updated, episode, "watercolor") };
    expect(visualNeedsReview(still, episode, "watercolor", "IMAGE")).toBe(true);
    expect(visualNeedsReview(reviewed, episode, "watercolor", "IMAGE")).toBe(false);
    expect(visualNeedsReview(reviewed, episode, "watercolor", "VIDEO")).toBe(true);
    const withStillOnly = { ...episode, shots: [reviewed], edit: { ...episode.edit, clips: [clip] } };
    expect(analyzeDramaComposition(withStillOnly, "reader", "watercolor").stalePictures).toEqual([]);
  });

  it("preserves trims when assembling the same version and retains an unplaced shot as a timed placeholder", () => {
    const episode = example();
    const [first, second] = episode.edit.clips;
    if (!first || !second) throw new Error("Invalid fixture");
    const shortened = {
      ...episode,
      edit: { ...episode.edit, clips: [first, { ...second, startMs: 1000, durationMs: 3333 }] },
    };
    expect(assembleDramaClips(shortened)).toEqual(shortened.edit.clips);
    const partial = { ...shortened, edit: { ...shortened.edit, clips: [first] } };
    expect(dramaTimeline(partial).map(item => [item.clip?.versionId, item.start, item.end])).toEqual([
      ["image-v1", 0, 5000],
      [undefined, 5000, 10000],
    ]);
    const missing = newShot(null);
    const reordered = {
      ...shortened,
      shots: [shortened.shots[0]!, missing, shortened.shots[1]!],
      edit: { ...shortened.edit, clips: [second, first] },
    };
    expect(dramaTimeline(reordered).map(item => [item.shot.id, item.start])).toEqual([
      [missing.id, 0],
      [second.shotId, 5000],
      [first.shotId, 10_000],
    ]);
  });

  it("moves only the selected clip to the storyboard position and keeps the edit data", () => {
    const episode = example();
    const [firstShot, secondShot] = episode.shots;
    const [firstClip, secondClip] = episode.edit.clips;
    if (!firstShot || !secondShot || !firstClip || !secondClip) throw new Error("Invalid fixture");
    const missing = newShot(null);
    const lastShot = { ...newShot(null), videoVersionId: "video-v2" };
    const selected = {
      ...secondClip,
      shotId: lastShot.id,
      versionId: "video-v2",
      startMs: 1200,
      durationMs: 3200,
      keepAudio: true,
    };
    const orphan = { ...firstClip, shotId: "removed-shot" };
    const first = { ...firstClip, durationMs: 4200 };
    const music = { musicVersionId: "music-v1", musicVolume: 0.4 };
    const captions = [{ id: "caption", text: "Manual", startMs: 400, endMs: 800 }];
    const revised = {
      ...episode,
      shots: [firstShot, missing, secondShot, lastShot],
      edit: { clips: [selected, orphan, secondClip, first], ...music, captions },
    };

    expect([...clipOrderChanges(revised)]).toEqual([
      [firstShot.id, { from: 3, to: 0 }],
      [lastShot.id, { from: 0, to: 3 }],
    ]);
    const moved = moveClipToShotOrder(revised, lastShot.id);
    expect(moved.edit?.clips).toEqual([orphan, secondClip, first, selected]);
    expect(moved.edit?.clips[3]).toBe(selected);
    expect(moved.edit).toMatchObject(music);
    expect(moved.edit?.captions).toBe(captions);
    expect(moved.shots).toBe(revised.shots);
    expect(revised.edit.clips[0]).toBe(selected);
    expect([...clipOrderChanges(moved).keys()]).toEqual([firstShot.id, secondShot.id]);
    expect(moveClipToShotOrder(moved, lastShot.id)).toBe(moved);
  });

  it("uses actual re-timed voice positions and retains corrections of the caption text", () => {
    const episode = example();
    const { orderedLines } = analyzeDramaComposition(episode, "reader", "ink");
    const line = orderedLines[0]?.[0];
    if (!line) throw new Error("Invalid fixture");
    const captions = captionTiming(
      {
        durationMs: 10_000,
        frames: 300,
        fontFamily: "Sans",
        shots: [
          {
            imageVersionId: "image-v1",
            timelineStartMs: 0,
            durationMs: 5000,
            lines: [
              { audioVersionId: "voice-v1", startMs: 2200, endMs: 6200, trimStartMs: 0, trimEndMs: 4000, speed: 1 },
            ],
          },
        ],
      },
      orderedLines,
      [{ id: line.id, text: "A LIGHT APPEARED", startMs: 0, endMs: 3000 }],
    );
    expect(captions).toEqual([{ id: line.id, text: "A LIGHT APPEARED", startMs: 2200, endMs: 6200 }]);
  });
});
