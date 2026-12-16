import { QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createQueryClient } from "../../app/queryClient";
import { clickControl } from "../../test/controls";
import { AudioPlayer } from "@/shared/ui/AudioPlayer";

function showPlayer(description?: string) {
  return render(
    <QueryClientProvider client={createQueryClient()}>
      <AudioPlayer src="/test-audio.wav" title="秋日旁白" description={description} selected={false} />
    </QueryClientProvider>,
  );
}

describe("AudioPlayer", () => {
  beforeEach(() => {
    vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
  });

  it("keeps the time and seek target in place while reading the selected waveform", async () => {
    const client = createQueryClient();
    const src = "/test-audio.wav";
    const request = vi.spyOn(globalThis, "fetch").mockReturnValueOnce(new Promise<Response>(() => {}));
    const { container } = render(
      <QueryClientProvider client={client}>
        <AudioPlayer src={src} title="秋日旁白" />
      </QueryClientProvider>,
    );
    const reading = screen.getByRole("status", { name: "正在读取波形…" });
    expect(reading.querySelectorAll(".ui-activity--loading")).toHaveLength(1);
    expect(screen.getByText("00:00 / 00:00")).toBeVisible();
    const seek = screen.getByRole("slider", { name: "音频播放进度" });
    expect(container.querySelector(".audio-player-waveform-placeholder")).toBeVisible();
    // Cached amplitudes take priority even while the original read remains in flight.
    client.setQueryData(["audio-waveform", src], [0.1, 0.7, 0.4]);
    await waitFor(() => expect(reading).not.toBeInTheDocument());
    expect(container.querySelectorAll(".audio-player-waveform > span")).toHaveLength(3);
    expect(screen.getByRole("slider", { name: "音频播放进度" })).toBe(seek);
    expect(request).toHaveBeenCalledOnce();
  });

  it("keeps the waveform seek control synchronized with audio metadata and playback", () => {
    showPlayer("把时间，留在这一刻");
    const audio = screen.getByLabelText("秋日旁白 的音频");
    const seek = screen.getByRole("slider", { name: "音频播放进度" });
    expect(seek).toBeDisabled();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(screen.getByText("把时间，留在这一刻")).toBeVisible();
    Object.defineProperty(audio, "duration", { configurable: true, value: 12 });
    fireEvent.loadedMetadata(audio);
    expect(seek).toBeEnabled();
    fireEvent.timeUpdate(audio, { target: { currentTime: 4 } });
    expect(screen.getByText("00:04 / 00:12")).toBeVisible();
    fireEvent.change(seek, { target: { value: "6" } });
    expect(audio).toHaveProperty("currentTime", 6);
    expect(screen.getByText("00:06 / 00:12")).toBeVisible();
  });

  it("falls back to the title and keeps playback failures retryable", async () => {
    vi.spyOn(HTMLMediaElement.prototype, "play").mockRejectedValue(new Error("Playback unavailable"));
    const load = vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(() => {});
    showPlayer();
    expect(screen.getByText("秋日旁白")).toBeVisible();
    await clickControl(screen.getByRole("button", { name: "播放音频" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("音频播放失败，请重试。");
    await clickControl(screen.getByRole("button", { name: "重试播放" }));
    expect(load).toHaveBeenCalledOnce();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("pauses a late play result after unmount", async () => {
    let resolve!: () => void;
    vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(
      () =>
        new Promise<void>(done => {
          resolve = done;
        }),
    );
    const view = showPlayer();
    await clickControl(screen.getByRole("button", { name: "播放音频" }));
    view.unmount();
    vi.mocked(HTMLMediaElement.prototype.pause).mockClear();
    await act(async () => resolve());
    expect(HTMLMediaElement.prototype.pause).toHaveBeenCalledOnce();
  });

  it("does not pause a newer playback when an older play promise resolves", async () => {
    showPlayer();
    const audio = screen.getByLabelText("秋日旁白 的音频") as HTMLAudioElement;
    let paused = true;
    Object.defineProperty(audio, "paused", { get: () => paused });
    let resolveFirst!: () => void;
    const firstPlay = new Promise<void>(resolve => {
      resolveFirst = resolve;
    });
    let attempts = 0;
    audio.play = vi.fn(() => {
      paused = false;
      audio.dispatchEvent(new Event("play"));
      return attempts++ === 0 ? firstPlay : Promise.resolve();
    });
    audio.pause = vi.fn(() => {
      paused = true;
    });
    const toggle = screen.getByRole("button", { name: "播放音频" });
    fireEvent.click(toggle);
    fireEvent.click(toggle);
    await act(async () => {
      fireEvent.click(toggle);
    });
    // The browser queues pause events; the old event may arrive after playback has restarted.
    fireEvent.pause(audio);
    await act(async () => resolveFirst());
    expect(audio.paused).toBe(false);
    expect(screen.getByRole("button", { name: "暂停音频" })).toBeEnabled();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});
