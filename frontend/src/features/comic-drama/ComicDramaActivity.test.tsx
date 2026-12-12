import { QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { MemoryRouter } from "react-router";
import { describe, expect, it } from "vitest";
import { createQueryClient } from "@/app/queryClient";
import { COMIC_DRAMA_OPERATION_PAGE_SIZE, type ComicDramaOperation } from "@/shared/api/comicDrama";
import { createClientId } from "@/shared/lib/clientId";
import { server } from "@/test/server";
import { ComicDramaActivity } from "./ComicDramaActivity";
import { newEpisode, newLine, newScene, newShot } from "./comicDramaDraft";

const ADDRESS = "/api/v1/projects/active/comic-drama/operations";
const current = newEpisode("前集");
const line = { ...newLine(), speaker: "安然", text: "到了。" };
const scene = { ...newScene("车站"), lines: [line] };
const shot = { ...newShot(scene.id), title: "走出车站", lineIds: [line.id] };
const other = { ...newEpisode("新城"), scenes: [scene], shots: [shot] };
const document = { style: "", narrationVoice: "", chapters: [], references: [], episodes: [current, other] };

function job(kind: ComicDramaOperation["kind"], targetId: string | null, episodeId = other.id): ComicDramaOperation {
  return {
    id: createClientId(),
    kind,
    targetId,
    episodeId,
    taskId: createClientId(),
    basisVersion: 1,
    status: "RUNNING",
    errorCode: null,
    resultVersionId: null,
    resultAssetId: null,
    createdAt: "2026-12-12T00:00:00Z",
  };
}

function open() {
  render(
    <QueryClientProvider client={createQueryClient()}>
      <MemoryRouter>
        <ComicDramaActivity projectId="active" document={document} episodeId={current.id} view="shots" />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return userEvent.setup();
}

describe("Comic drama activity", () => {
  it("distinguishes media jobs and pages through visible work without requesting more results", async () => {
    const jobs = [
      job("KEYFRAME", shot.id),
      job("VIDEO", shot.id),
      job("DUBBING", line.id),
      job("SCRIPT", scene.id),
      job("STORYBOARD", scene.id),
      job("EXPORT", null),
      job("KEYFRAME", "hidden", current.id),
      { ...job("VIDEO", shot.id), status: "SUCCEEDED" },
    ];
    let reads = 0;
    server.use(
      http.get(ADDRESS, () => {
        reads++;
        return HttpResponse.json(jobs);
      }),
    );
    const user = open();
    await screen.findByText("正在运行的任务（6）");
    expect(screen.getAllByRole("link")).toHaveLength(5);
    for (const name of ["新城 · 关键帧 · 1. 走出车站", "新城 · 视频 · 1. 走出车站", "新城 · 配音 · 安然 · 到了。"]) {
      const link = screen.getByRole("link", { name });
      expect(link.querySelector('[data-task-phase="generating"]')).toBeVisible();
      expect(link).toHaveAttribute("href", `/?view=shots&episode=${other.id}&shot=${shot.id}`);
    }
    await user.click(screen.getByRole("button", { name: "下一页" }));
    const exportLink = screen.getByRole("link", { name: "新城 · 成片" });
    expect(exportLink).toBeVisible();
    expect(exportLink.querySelector('[data-task-phase="generating"]')).toBeNull();
    expect(screen.getAllByRole("link")).toHaveLength(1);
    await user.click(screen.getByRole("button", { name: "上一页" }));
    expect(screen.getAllByRole("link")).toHaveLength(5);
    expect(reads).toBe(1);
  });

  it("can reach a different episode behind a full page of local tasks, retrying only the failed cursor", async () => {
    const local = Array.from({ length: COMIC_DRAMA_OPERATION_PAGE_SIZE }, () =>
      job("VIDEO", createClientId(), current.id),
    );
    const reads: (string | null)[] = [];
    server.use(
      http.get(ADDRESS, ({ request }) => {
        const params = new URL(request.url).searchParams;
        if (params.get("activeOnly") !== "true") return HttpResponse.json([]);
        const cursor = params.get("beforeOperationId");
        reads.push(cursor);
        if (!cursor) return HttpResponse.json(local);
        return reads.length === 2 ? HttpResponse.error() : HttpResponse.json([job("VIDEO", shot.id)]);
      }),
    );
    const user = open();
    const more = await screen.findByRole("button", { name: "查看更早记录" });
    expect(reads).toEqual([null]);
    await user.click(more);
    await user.click(await screen.findByRole("button", { name: "重试读取" }));
    expect(await screen.findByRole("link", { name: "新城 · 视频 · 1. 走出车站" })).toBeVisible();
    expect(reads).toEqual([null, local.at(-1)?.id, local.at(-1)?.id]);
    expect(screen.queryByRole("button", { name: "下一页" })).toBeNull();
  });
});
