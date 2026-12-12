import { QueryClientProvider } from "@tanstack/react-query";
import { useState } from "react";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createQueryClient } from "@/app/queryClient";
import type { ComicDramaEpisode, ComicDramaOperation } from "@/shared/api/comicDrama";
import { server } from "@/test/server";
import { ComicDramaEdit } from "./ComicDramaEdit";
import { newEpisode, newShot } from "./comicDramaDraft";

const { download } = vi.hoisted(() => ({ download: vi.fn() }));
vi.mock("../canvas/subtitles/subtitleExchange", async original => ({
  ...(await original<typeof import("../canvas/subtitles/subtitleExchange")>()),
  downloadSubtitleFile: download,
}));

const PROJECT = "/api/v1/projects/project";
const TASK = "export-task";
const VERSION = "archived-export";
const ASSET = "archive-mp4";
const ARTIFACT = "export-artifact";
const ARCHIVED_CUE = { text: "成片拍摄时的字幕", startMs: 743, endMs: 1619 };
const CURRENT_CUE = { text: "后来改过的字幕", startMs: 1900, endMs: 2300 };

it("shows the storyboard order change and moves the chosen clip on demand", async () => {
  const early = { ...newShot(null), title: "近景", imageVersionId: "still-v1" };
  const moved = { ...newShot(null), title: "远景", videoVersionId: "video-v1" };
  const initial: ComicDramaEpisode = {
    ...newEpisode("第一集"),
    shots: [moved, early],
    edit: {
      clips: [
        { shotId: early.id, kind: "IMAGE", versionId: "still-v1", startMs: 0, durationMs: 4000, keepAudio: false },
        { shotId: moved.id, kind: "VIDEO", versionId: "video-v1", startMs: 750, durationMs: 3000, keepAudio: false },
      ],
      musicVersionId: null,
      musicVolume: 0.2,
      captions: [],
    },
  };
  server.use(
    http.get(`${PROJECT}/comic-drama/operations`, () => HttpResponse.json([])),
    http.get("/api/v1/auth/csrf", () => HttpResponse.json({ headerName: "X-XSRF-TOKEN", token: "test" })),
    http.post(`${PROJECT}/video-compositions/preview`, () =>
      HttpResponse.json({ durationMs: 7000, frames: 210, fontFamily: "Sans", shots: [] }),
    ),
  );
  function Editor() {
    const [episode, setEpisode] = useState(initial);
    return (
      <ComicDramaEdit
        projectId="project"
        ownerId="owner"
        episode={episode}
        style=""
        narrationVoice=""
        savedVersion={3}
        unsaved
        onUpdate={setEpisode}
        onPick={vi.fn()}
        resolve={() => undefined}
        onShot={vi.fn()}
      />
    );
  }
  const user = userEvent.setup();
  render(
    <QueryClientProvider client={createQueryClient()}>
      <Editor />
    </QueryClientProvider>,
  );
  const clips = within(screen.getByRole("region", { name: "片段设置" }));
  const warning = "剪辑中的片段顺序与分镜不同。";
  expect(clips.getByText(warning)).toBeVisible();
  expect(clips.getAllByRole("listitem")[0]).toHaveTextContent(early.title);
  await user.click(clips.getByRole("button", { name: "移至分镜对应的第 1 段", description: moved.title }));
  expect(clips.queryByText(warning)).toBeNull();
  const [first, second] = clips.getAllByRole("listitem");
  if (!first || !second) throw new Error("Both timeline clips should remain visible");
  expect(first).toHaveTextContent(moved.title);
  expect(second).toHaveTextContent(early.title);
  expect(within(first).getByRole("spinbutton", { name: "起点（毫秒）" })).toHaveValue(750);
  expect(within(first).getByRole("spinbutton", { name: "时长（毫秒）" })).toHaveValue(3000);
});

function makeVersion(id: string, subtitles: (typeof ARCHIVED_CUE)[]) {
  return {
    id,
    content: { sourceTaskId: TASK, assetId: ASSET, parameters: { videoComposition: { durationMs: 3000, subtitles } } },
  };
}

function openHistory(
  readVersions: () => ReturnType<typeof makeVersion>[],
  readOperations: (params: URLSearchParams, operation: ComicDramaOperation) => Response = (_, operation) =>
    HttpResponse.json([operation]),
) {
  const episode = {
    ...newEpisode("第一集"),
    shots: [newShot(null)],
    edit: { clips: [], musicVersionId: null, musicVolume: 0, captions: [{ id: "caption", ...CURRENT_CUE }] },
  };
  const operation: ComicDramaOperation = {
    id: "receipt",
    kind: "EXPORT",
    episodeId: episode.id,
    targetId: null,
    basisVersion: 2,
    taskId: TASK,
    status: "SUCCEEDED",
    errorCode: null,
    resultVersionId: VERSION,
    resultAssetId: ASSET,
    createdAt: "2026-12-12T00:00:00Z",
  };
  const taskRead = vi.fn();
  server.use(
    http.get(`${PROJECT}/comic-drama/operations`, ({ request }) =>
      readOperations(new URL(request.url).searchParams, operation),
    ),
    http.get(`${PROJECT}/tasks/${TASK}`, () => {
      taskRead();
      return HttpResponse.json({ status: "SUCCEEDED", output: { artifactId: ARTIFACT, artifactVersionId: VERSION } });
    }),
    http.get(`${PROJECT}/artifacts/${ARTIFACT}/versions`, () => HttpResponse.json({ items: readVersions() })),
  );
  render(
    <QueryClientProvider client={createQueryClient()}>
      <ComicDramaEdit
        projectId="project"
        ownerId="owner"
        episode={episode}
        style=""
        narrationVoice=""
        savedVersion={3}
        unsaved
        onUpdate={vi.fn()}
        onPick={vi.fn()}
        resolve={() => undefined}
        onShot={vi.fn()}
      />
    </QueryClientProvider>,
  );
  return { user: userEvent.setup(), taskRead };
}

describe("ComicDramaEdit export history", () => {
  beforeEach(() => download.mockReset());

  it("downloads the precise archived timings even after the edit and artifact have newer versions", async () => {
    const { user, taskRead } = openHistory(() => [
      makeVersion("newer-version", [CURRENT_CUE]),
      makeVersion(VERSION, [ARCHIVED_CUE]),
    ]);
    const load = await screen.findByRole("button", { name: "读取成片字幕" });
    expect(taskRead).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "导出预览 SRT" }));
    expect(download).toHaveBeenLastCalledWith("1\n00:00:01,900 --> 00:00:02,300\n后来改过的字幕\n\n", "SRT");

    await user.click(load);
    await user.click(await screen.findByRole("button", { name: "下载成片 SRT" }));
    expect(download).toHaveBeenLastCalledWith("1\n00:00:00,743 --> 00:00:01,619\n成片拍摄时的字幕\n\n", "SRT");
  });

  it("retries an unavailable result version and shows when the recovered version has no archived cues", async () => {
    let versions = [makeVersion("newer-version", [CURRENT_CUE])];
    const { user } = openHistory(() => versions);
    const load = await screen.findByRole("button", { name: "读取成片字幕" });
    const row = within(load.closest("li")!);
    await user.click(load);
    expect(await row.findByRole("alert")).toHaveTextContent("无法读取该成片的字幕。");
    expect(row.queryByRole("button", { name: "下载成片 SRT" })).toBeNull();

    versions = [...versions, makeVersion(VERSION, [])];
    await user.click(row.getByRole("button", { name: "重试读取" }));
    expect(await row.findByRole("status")).toHaveTextContent("该成片没有已归档的字幕。");
    expect(row.queryByRole("button", { name: "下载成片 SRT" })).toBeNull();
    expect(download).not.toHaveBeenCalled();
  });

  it("preserves recent records when loading an older export page needs a retry", async () => {
    const requests: URLSearchParams[] = [];
    let olderReads = 0;
    const { user } = openHistory(
      () => [makeVersion(VERSION, [ARCHIVED_CUE])],
      (params, operation) => {
        requests.push(params);
        if (!params.has("beforeOperationId")) {
          return HttpResponse.json(
            Array.from({ length: 60 }, (_, index) => ({
              ...operation,
              id: `recent-${index}`,
              basisVersion: 90 - index,
              status: "FAILED",
              resultVersionId: null,
              resultAssetId: null,
            })),
          );
        }
        olderReads += 1;
        return olderReads === 1 ? new HttpResponse(null, { status: 503 }) : HttpResponse.json([operation]);
      },
    );
    const history = within(await screen.findByRole("region", { name: "成片记录" }));
    await user.click(await history.findByRole("button", { name: "查看更早记录" }));
    const retry = await history.findByRole("button", { name: "重试读取" });
    expect(history.getAllByRole("listitem")).toHaveLength(60);
    expect(history.getByText(/^v90 ·/)).toBeVisible();
    await user.click(retry);
    await history.findByText(/^v2 ·/);
    expect(history.getAllByRole("listitem")).toHaveLength(61);
    expect(history.queryByRole("button", { name: "查看更早记录" })).toBeNull();
    expect(requests.map(params => params.get("beforeOperationId"))).toEqual([null, "recent-59", "recent-59"]);
    expect(requests.every(params => params.get("kind") === "EXPORT" && params.get("episodeId"))).toBe(true);
    await user.click(history.getByRole("button", { name: "读取成片字幕" }));
    await user.click(await history.findByRole("button", { name: "下载成片 SRT" }));
    expect(download).toHaveBeenLastCalledWith("1\n00:00:00,743 --> 00:00:01,619\n成片拍摄时的字幕\n\n", "SRT");
  });
});
