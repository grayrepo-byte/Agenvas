import { act, fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { ComicDramaPreview } from "./ComicDramaPreview";
import type { ChosenResource } from "./ComicDramaResourcePicker";
import { newEpisode, newShot, type DramaEdit } from "./comicDramaDraft";
import { dramaTimeline } from "./comicDramaTimeline";

it("seeks the current clip after metadata loads during paused scrubbing", () => {
  const still = { ...newShot(null), videoVersionId: "still" };
  const first = { ...newShot(null), videoVersionId: "first" };
  const second = { ...newShot(null), videoVersionId: "second" };
  const edit: DramaEdit = {
    clips: [
      { shotId: still.id, kind: "VIDEO", versionId: "still", startMs: 0, durationMs: 4000, keepAudio: false },
      { shotId: first.id, kind: "VIDEO", versionId: "first", startMs: 1500, durationMs: 3000, keepAudio: false },
      { shotId: second.id, kind: "VIDEO", versionId: "second", startMs: 900, durationMs: 4000, keepAudio: false },
    ],
    musicVolume: 0.2,
    musicVersionId: null,
    captions: [],
  };
  const resources = new Map<string, ChosenResource>(
    edit.clips.map(clip => [
      clip.versionId,
      {
        versionId: clip.versionId,
        title: clip.versionId,
        versionNo: 1,
        kind: clip.kind,
        content: { sourceType: "UPLOAD", assetId: `asset-${clip.versionId}` },
      },
    ]),
  );
  const display = vi.fn();
  const { container } = render(
    <ComicDramaPreview
      projectId="project"
      timeline={dramaTimeline({ ...newEpisode(), shots: [still, first, second], edit })}
      edit={edit}
      captions={[]}
      resolve={id => (id ? resources.get(id) : undefined)}
      onShot={vi.fn()}
      onCurrentShot={display}
    />,
  );
  const video = container.querySelector("video");
  if (!video) throw new Error("Preview video unavailable");
  let currentSrc = "";
  let readyState = 0;
  Object.defineProperties(video, {
    currentSrc: { get: () => currentSrc },
    readyState: { get: () => readyState },
    duration: { value: 20 },
  });
  const slider = screen.getByRole("slider", { name: "成片预览进度" });
  fireEvent.change(slider, { target: { value: "4500" } });
  const firstSource = video.src;
  expect(firstSource).toContain("asset-first");
  expect(video.currentTime).toBe(0);

  fireEvent.change(slider, { target: { value: "7200" } });
  expect(video.src).toContain("asset-second");
  readyState = 1;
  currentSrc = firstSource;
  fireEvent.loadedMetadata(video);
  expect(video.currentTime).toBe(0);

  currentSrc = video.src;
  fireEvent.loadedMetadata(video);
  expect(video.currentTime).toBeCloseTo(1.1);
  fireEvent.change(slider, { target: { value: "7250" } });
  expect(video.currentTime).toBeCloseTo(1.15);
  expect(video.paused).toBe(true);
  expect(display.mock.calls).toEqual([[still.id], [first.id], [second.id]]);
});

it("keeps the playhead when an edit changes the duration and stops at the new end", () => {
  let now = 0;
  let nextFrame = 0;
  const frames = new Map<number, FrameRequestCallback>();
  const clock = vi.spyOn(performance, "now").mockImplementation(() => now);
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    frames.set(++nextFrame, callback);
    return nextFrame;
  });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => {
    frames.delete(id);
  });
  const advance = (durationMs: number) => {
    now += durationMs;
    const pending = [...frames.values()];
    frames.clear();
    act(() => pending.forEach(tick => tick(now)));
  };
  const shot = { ...newShot(null), videoVersionId: "still" };
  const episode = { ...newEpisode(), shots: [shot] };
  const preview = (durationMs: number) => {
    const edit: DramaEdit = {
      clips: [{ shotId: shot.id, kind: "VIDEO", versionId: "still", startMs: 0, durationMs, keepAudio: false }],
      musicVolume: 0.2,
      musicVersionId: null,
      captions: [],
    };
    return (
      <ComicDramaPreview
        projectId="project"
        timeline={dramaTimeline({ ...episode, edit })}
        edit={edit}
        captions={[]}
        resolve={() => undefined}
        onShot={vi.fn()}
      />
    );
  };

  try {
    const { rerender } = render(preview(4000));
    const slider = screen.getByRole<HTMLInputElement>("slider", { name: "成片预览进度" });
    const play = () => fireEvent.click(screen.getByRole("button", { name: "播放完整成片" }));
    play();
    advance(2000);
    expect(slider.value).toBe("2000");

    rerender(preview(6500));
    advance(100);
    expect(slider.value).toBe("2100");

    rerender(preview(1500));
    advance(100);
    expect(slider.value).toBe("1500");
    expect(frames.size).toBe(0);
    play();
    advance(100);
    expect(slider.value).toBe("100");

    fireEvent.change(slider, { target: { value: "900" } });
    advance(100);
    expect(slider.value).toBe("900");
    play();
    advance(100);
    expect(slider.value).toBe("1000");
  } finally {
    clock.mockRestore();
    vi.unstubAllGlobals();
  }
});

it("scrubs output frames, rotates the warmed next source and retains a single accessible playback surface", () => {
  const shots = ["ferry", "pier", "ticket"].map(key => ({ ...newShot(null), title: key, videoVersionId: key }));
  const edit: DramaEdit = {
    clips: shots.map((shot, n) => ({
      shotId: shot.id,
      kind: "VIDEO",
      versionId: shot.videoVersionId,
      startMs: n * 250,
      durationMs: 4000,
      keepAudio: true,
      speed: n === 0 ? 2 : 1,
    })),
    musicVersionId: null,
    musicVolume: 0.2,
    captions: [],
  };
  const resources = new Map<string, ChosenResource>(
    edit.clips.map(clip => [
      clip.versionId,
      {
        versionId: clip.versionId,
        title: clip.versionId,
        versionNo: 1,
        kind: "VIDEO",
        content: { sourceType: "UPLOAD", assetId: "asset-" + clip.versionId },
      },
    ]),
  );
  const display = vi.fn();
  const { container } = render(
    <ComicDramaPreview
      projectId="p"
      filmstrip
      timeline={dramaTimeline({ ...newEpisode(), shots, edit })}
      edit={edit}
      captions={[]}
      resolve={id => (id ? resources.get(id) : undefined)}
      onShot={vi.fn()}
      onCurrentShot={display}
    />,
  );
  const current = () => container.querySelector<HTMLVideoElement>("video:not([hidden])");
  const warmed = container.querySelector<HTMLVideoElement>("video[hidden]");
  expect(container.querySelectorAll("video")).toHaveLength(2);
  expect(current()?.src).toContain("asset-ferry");
  expect(current()?.playbackRate).toBe(2);
  expect(warmed?.src).toContain("asset-pier");
  expect(warmed?.volume).toBe(0);
  const slider = screen.getByRole("slider", { name: "成片预览进度" });
  expect(slider).toHaveAttribute("max", "10000");
  expect(container.querySelectorAll(".drama-rail-clips span")).toHaveLength(3);
  fireEvent.keyDown(slider, { key: "ArrowRight" });
  expect(slider).toHaveValue("33");
  fireEvent.keyDown(slider, { key: "ArrowLeft" });
  expect(slider).toHaveValue("0");
  fireEvent.keyDown(slider, { key: "ArrowRight", shiftKey: true });
  expect(slider).toHaveValue("1000");
  fireEvent.change(slider, { target: { value: "2010" } });
  expect(current()).toBe(warmed);
  expect(current()?.volume).toBe(1);
  expect(display).toHaveBeenLastCalledWith(shots[1]?.id);
  expect(container.querySelector<HTMLVideoElement>("video[hidden]")?.src).toContain("asset-ticket");
  expect(container.querySelectorAll("video:not([hidden])")).toHaveLength(1);
  expect(slider.getAttribute("aria-valuetext")).toContain("pier");
});
