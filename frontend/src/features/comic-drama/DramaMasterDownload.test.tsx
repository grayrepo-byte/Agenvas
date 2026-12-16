import { QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createQueryClient } from "@/app/queryClient";
import type { DramaMaster, DramaProduction } from "@/shared/api/comicDrama";
import { server } from "@/test/server";
import { DramaMasterDownload } from "./DramaMasterDownload";
import { DEFAULT_SETTINGS } from "./dramaStudio";

const production: DramaProduction = {
  version: 127,
  basisVersion: 81,
  stage: "EXPORT",
  status: "COMPLETED",
  completed: 60,
  total: 60,
  episodeId: null,
  operationId: null,
  mediaProgress: [],
  problem: null,
  mock: false,
  updatedAt: "2026-12-15T00:00:00Z",
  settings: { ...DEFAULT_SETTINGS, episodeCount: 60, targetSeconds: 120 },
};
const manifest: DramaMaster = {
  movieStatus: "READY",
  sourceBytes: 13 * 1024 ** 3,
  durationMs: 7_200_000,
  captionCount: 1200,
  chapters: Array.from({ length: 60 }, (_, i) => ({
    episodeId: String(i),
    title: "星河 " + (i + 1),
    startMs: i * 120_000,
    durationMs: 120_000,
    captionCount: 20,
  })),
};
const url = "/api/v1/drama-studio/series/master";
function mount(onReview?: (id: string) => void) {
  const client = createQueryClient();
  const element = (disabled: boolean) => (
    <QueryClientProvider client={client}>
      <DramaMasterDownload projectId="series" production={production} disabled={disabled} onReview={onReview} />
    </QueryClientProvider>
  );
  const { rerender } = render(element(false));
  return { disabled: (next: boolean) => rerender(element(next)), user: userEvent.setup() };
}

describe("version-pinned series download", () => {
  const checked: string[] = [];
  beforeEach(() => {
    checked.length = 0;
    server.use(
      http.get(url, ({ request }) => {
        checked.push(new URL(request.url).search);
        return HttpResponse.json(manifest);
      }),
    );
  });
  it("opens just the flagged chapter for review without blocking the movie link", async () => {
    const review = vi.fn();
    server.use(
      http.get(url, () =>
        HttpResponse.json({
          ...manifest,
          chapters: manifest.chapters.map((part, i) => ({ ...part, pictureAlerts: i === 52 ? 2 : 0 })),
        }),
      ),
    );
    const { user } = mount(review);
    await user.click(screen.getByRole("button", { name: "下载整剧" }));
    const warning = await screen.findByRole("button", { name: "建议复看 2 个镜头" });
    expect(document.querySelector('.drama-master a[href*=".mp4"]')).toBeVisible();
    await user.click(warning);
    expect(review).toHaveBeenCalledWith("52");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("looks up the whole series on demand, links to the original file streams, and hides links as soon as editing resumes", async () => {
    const { user, disabled } = mount();
    expect(checked).toEqual([]);
    await user.click(screen.getByRole("button", { name: "下载整剧" }));
    const modal = within(await screen.findByRole("dialog", { name: "下载整剧" }));
    expect(await modal.findByText("02:00:00")).toBeVisible();
    expect(modal.getAllByRole("listitem")).toHaveLength(60);
    expect(modal.getByText("01:58:00")).toBeVisible();
    expect(modal.getByText(/13 GiB/)).toBeVisible();
    const params = "?expectedVersion=81&expectedProductionVersion=127";
    expect(checked).toEqual([params]);
    for (const [name, ext] of [
      ["下载 MP4", "mp4"],
      ["整剧字幕 SRT", "srt"],
    ] as const) {
      const link = modal.getByRole("link", { name });
      expect(link).toHaveAttribute("download");
      expect(link).toHaveAttribute("href", url + "." + ext + params);
    }
    disabled(true);
    expect(modal.queryAllByRole("link")).toEqual([]);
  });
  it("keeps captions available when the workspace cannot fit the movie, then checks space again", async () => {
    let reads = 0;
    server.use(
      http.get(url, () =>
        HttpResponse.json(++reads === 1 ? { ...manifest, movieStatus: "INSUFFICIENT_SPACE" } : manifest),
      ),
    );
    const { user } = mount();
    await user.click(screen.getByRole("button", { name: "下载整剧" }));
    expect(await screen.findByText(/临时磁盘空间不足/)).toBeVisible();
    expect(screen.getByRole("link", { name: "整剧字幕 SRT" })).toHaveAttribute("download");
    expect(screen.queryByRole("link", { name: "下载 MP4" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "重试" }));
    expect(await screen.findByRole("link", { name: "下载 MP4" })).toBeVisible();
    expect(reads).toBe(2);
  });
  it("blocks stale receipts and retries a read without creating a new render, omitting empty subtitles", async () => {
    let reads = 0;
    server.use(
      http.get(url, () =>
        ++reads === 1
          ? HttpResponse.json({ message: "版本已变更", code: "CONFLICT" }, { status: 409 })
          : HttpResponse.json({ ...manifest, captionCount: 0 }),
      ),
    );
    const { user } = mount();
    await user.click(screen.getByRole("button", { name: "下载整剧" }));
    const retry = await screen.findByRole("button", { name: "重试" });
    expect(screen.queryAllByRole("link")).toEqual([]);
    await user.click(retry);
    expect(await screen.findByRole("link", { name: "下载 MP4" })).toBeVisible();
    expect(screen.queryByRole("link", { name: "整剧字幕 SRT" })).toBeNull();
    expect(reads).toBe(2);
  });
});
