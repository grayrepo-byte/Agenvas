import { QueryClientProvider } from "@tanstack/react-query";
import { useState } from "react";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createQueryClient } from "@/app/queryClient";
import type { VideoCompositionCapabilities, VideoCompositionRequest } from "@/shared/api/client";
import type { ComicDramaEpisode, ComicDramaExportRequest, ComicDramaOperation } from "@/shared/api/comicDrama";
import { selectValue } from "@/test/controls";
import { server } from "@/test/server";
import { ComicDramaEdit } from "./ComicDramaEdit";
import { audioBasis } from "./ComicDramaScript";
import { appearanceBasis } from "./ComicDramaShots";
import { newEpisode, newLine, newScene, newShot } from "./comicDramaDraft";
import { ComicDramaReadOnly } from "./comicDramaReadOnly";
import { assembleDramaClips } from "./comicDramaTimeline";

const { download } = vi.hoisted(() => ({ download: vi.fn() }));
vi.mock("@/shared/media/subtitleExchange", async original => ({
  ...(await original<typeof import("@/shared/media/subtitleExchange")>()),
  downloadSubtitleFile: download,
}));

const PROJECT = "/api/v1/projects/project";
const TASK = "export-task";
const VERSION = "archived-export";
const ASSET = "archive-mp4";
const ARTIFACT = "export-artifact";
const ARCHIVED_CUE = { text: "成片拍摄时的字幕", startMs: 743, endMs: 1619 };
const CURRENT_CUE = { text: "后来改过的字幕", startMs: 1900, endMs: 2300 };
const LIMITS: VideoCompositionCapabilities = {
  maxDurationMs: 600_000,
  maxFrames: 18_000,
  maxShots: 60,
  maxLines: 300,
  maxSubtitles: 2000,
  maxSourceDurationMs: 600_000,
  maxSourceBytes: 2_147_483_648,
  maxOutputBytes: 524_288_000,
  frameRate: 30,
  timeoutSeconds: 900,
  resolutions: ["720P", "1080P", "2160P"],
};
const CAPABILITIES = `${PROJECT}/video-compositions/capabilities`;

beforeEach(() => {
  server.use(http.get(CAPABILITIES, () => HttpResponse.json(LIMITS)));
});

function openDelivery({ readOnly = false, captionEnd = 0, withVoice = false } = {}) {
  const line = { ...newLine(), text: "到了", audioVersionId: "voice-v1" };
  const scene = { ...newScene("车站"), lines: [{ ...line, audioBasis: audioBasis(line, "") }] };
  const base = { ...newEpisode("测试集"), scenes: withVoice ? [scene] : [] };
  const still = { ...newShot(null), durationMs: 166, videoVersionId: "still-v1", lineIds: withVoice ? [line.id] : [] };
  const opening = { ...newShot(null), durationMs: 167, videoVersionId: "opening" };
  const episode = {
    ...base,
    shots: (withVoice ? [opening, still] : [still]).map(shot => ({
      ...shot,
      videoAppearanceBasis: appearanceBasis(shot, base, ""),
    })),
  };
  const previews: VideoCompositionRequest[] = [];
  const requests: { key: string | null; input: ComicDramaExportRequest }[] = [];
  server.use(
    http.get("/api/v1/drama-studio/project/operations", () => HttpResponse.json([])),
    http.get("/api/v1/auth/csrf", () => HttpResponse.json({ headerName: "X-XSRF-TOKEN", token: "test" })),
    http.post(`${PROJECT}/video-compositions/preview`, async ({ request }) => {
      previews.push((await request.json()) as VideoCompositionRequest);
      if (withVoice) {
        return HttpResponse.json({
          durationMs: 300,
          frames: 9,
          fontFamily: "Sans",
          shots: [
            { videoVersionId: opening.videoVersionId, timelineStartMs: 0, durationMs: 166, lines: [] },
            {
              videoVersionId: still.videoVersionId,
              timelineStartMs: 166,
              durationMs: 133,
              lines: [
                {
                  audioVersionId: line.audioVersionId,
                  startMs: 0,
                  endMs: 100,
                  trimStartMs: 0,
                  trimEndMs: 100,
                  speed: 1,
                },
              ],
            },
          ],
        });
      }
      return HttpResponse.json({
        durationMs: 133,
        frames: 4,
        fontFamily: "Sans",
        shots: [{ videoVersionId: still.videoVersionId, timelineStartMs: 0, durationMs: 133, lines: [] }],
      });
    }),
    http.post("/api/v1/drama-studio/project/exports", async ({ request }) => {
      requests.push({
        key: request.headers.get("Idempotency-Key"),
        input: (await request.json()) as ComicDramaExportRequest,
      });
      return requests.length === 1
        ? new HttpResponse(null, { status: 503 })
        : HttpResponse.json({
            id: "accepted",
            kind: "EXPORT",
            episodeId: episode.id,
            basisVersion: 3,
            taskId: TASK,
            status: "SUCCEEDED",
            createdAt: "2026-12-12T00:00:00Z",
          });
    }),
  );
  const queryClient = createQueryClient();
  const editor = (version: number) => (
    <QueryClientProvider client={queryClient}>
      <ComicDramaReadOnly.Provider value={readOnly}>
        <ComicDramaEdit
          aspectRatio="9:16"
          projectId="project"
          ownerId="owner"
          episode={{
            ...episode,
            title: `第 ${version} 版`,
            edit: {
              clips: assembleDramaClips(episode),
              musicVersionId: null,
              musicVolume: 0.2,
              captions: captionEnd ? [{ id: "manual", text: "站台", startMs: 0, endMs: captionEnd }] : [],
            },
          }}
          style=""
          narrationVoice=""
          savedVersion={version}
          unsaved={false}
          onUpdate={vi.fn()}
          onPick={vi.fn()}
          resolve={() => undefined}
          onShot={vi.fn()}
        />
      </ComicDramaReadOnly.Provider>
    </QueryClientProvider>
  );
  const { rerender } = render(editor(3));
  return { user: userEvent.setup(), previews, requests, revise: () => rerender(editor(4)) };
}

describe("ComicDramaEdit delivery settings", () => {
  it("previews the chosen portrait resolution and rechecks only the frozen command after an interruption", async () => {
    const { user, previews, requests, revise } = openDelivery();
    const exportButton = screen.getByRole("button", { name: "导出 MP4" });
    const resolution = await screen.findByRole("combobox", { name: "输出分辨率" });
    await waitFor(() => expect(exportButton).toBeEnabled());
    expect(previews[0]?.output).toEqual({ resolution: "720P", aspectRatio: "9:16" });
    await selectValue(resolution, "2160P");
    await waitFor(() => expect(exportButton).toBeEnabled());
    expect(previews.at(-1)?.output).toEqual({ resolution: "2160P", aspectRatio: "9:16" });
    await selectValue(resolution, "1080P");
    await waitFor(() => expect(exportButton).toBeEnabled());
    expect(previews.at(-1)?.output).toEqual({ resolution: "1080P", aspectRatio: "9:16" });
    await user.click(exportButton);
    expect(await screen.findByText(/原导出请求（v3 · 1080p）/)).toBeVisible();
    expect(resolution).toBeDisabled();
    expect(requests[0]?.input.composition).toEqual(previews.at(-1));
    expect(requests[0]?.key).toBeTruthy();
    revise();
    await user.click(screen.getByRole("button", { name: "核对导出受理" }));
    await screen.findByText(/^v3 ·/);
    expect(requests).toEqual([requests[0], requests[0]]);
    expect(requests[1]?.input.expectedVersion).toBe(3);
    expect(resolution).toBeEnabled();
  });

  it("retries the limits read and blocks a plan that exceeds the server's frame budget", async () => {
    server.use(
      http.get(CAPABILITIES, () => new HttpResponse(null, { status: 503 }), { once: true }),
      http.get(CAPABILITIES, () => HttpResponse.json({ ...LIMITS, maxDurationMs: 100, maxFrames: 3 })),
    );
    const { user, previews, requests } = openDelivery();
    const exportButton = screen.getByRole("button", { name: "导出 MP4" });
    await user.click(await screen.findByRole("button", { name: "重试读取" }));
    expect(await screen.findByText("请将总时长至少缩短 1 帧（30 帧/秒）。")).toBeVisible();
    expect(exportButton).toBeDisabled();
    expect(previews).toHaveLength(0);
    expect(requests).toHaveLength(0);
  });

  it("keeps the preview accessible for archived projects while locking export controls", async () => {
    const { previews } = openDelivery({ readOnly: true });
    await waitFor(() => expect(previews).toHaveLength(1));
    expect(screen.getByRole("combobox", { name: "输出分辨率" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "导出 MP4" })).toBeDisabled();
    expect(screen.getByRole("checkbox", { name: "将字幕烧录到视频" })).toBeDisabled();
    expect(screen.getByText("时长 0.133 / 600 秒")).toBeVisible();
  });

  it("refuses a caption one millisecond beyond the four-frame export", async () => {
    const { previews } = openDelivery({ captionEnd: 134 });
    await waitFor(() => expect(previews).toHaveLength(1));
    expect(screen.getByRole("button", { name: "导出 MP4" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "导出预览 SRT" })).toBeDisabled();
    expect(screen.getByRole("spinbutton", { name: "字幕结束（毫秒）" })).toHaveAttribute("max", "133");
  });

  it("waits for voice timings before downloading SRT and preserves the server's five-frame offset", async () => {
    server.use(http.get(CAPABILITIES, () => new HttpResponse(null, { status: 503 }), { once: true }));
    const { user } = openDelivery({ withVoice: true, captionEnd: 133 });
    const srt = screen.getByRole("button", { name: "导出预览 SRT" });
    const retry = await screen.findByRole("button", { name: "重试读取" });
    expect(srt).toBeDisabled();
    await user.click(retry);
    expect(await screen.findByText("166–266 ms")).toBeVisible();
    await user.click(srt);
    expect(download).toHaveBeenLastCalledWith(
      "1\n00:00:00,000 --> 00:00:00,133\n站台\n\n2\n00:00:00,166 --> 00:00:00,266\n到了\n\n",
      "SRT",
      "EP01_preview_720P",
    );
  });

  it("keeps subtitle editing available over the limit and includes unburned subtitles in the export budget", async () => {
    server.use(http.get(CAPABILITIES, () => HttpResponse.json({ ...LIMITS, maxSubtitles: 0 })));
    const { user, previews } = openDelivery({ captionEnd: 133 });
    await waitFor(() => expect(previews).toHaveLength(1));
    await user.click(screen.getByRole("checkbox", { name: "将字幕烧录到视频" }));
    expect(screen.getByText("字幕 1 / 0 条")).toBeVisible();
    expect(screen.getByRole("button", { name: "导出 MP4" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "导出预览 SRT" })).toBeEnabled();
  });
});

it("shows the storyboard order change and moves the chosen clip on demand", async () => {
  const early = { ...newShot(null), title: "近景", videoVersionId: "still-v1" };
  const moved = { ...newShot(null), title: "远景", videoVersionId: "video-v1" };
  const initial: ComicDramaEpisode = {
    ...newEpisode("第一集"),
    shots: [moved, early],
    edit: {
      clips: [
        { shotId: early.id, kind: "VIDEO", versionId: "still-v1", startMs: 0, durationMs: 4000, keepAudio: false },
        { shotId: moved.id, kind: "VIDEO", versionId: "video-v1", startMs: 750, durationMs: 3000, keepAudio: false },
      ],
      musicVersionId: null,
      musicVolume: 0.2,
      captions: [],
    },
  };
  server.use(
    http.get("/api/v1/drama-studio/project/operations", () => HttpResponse.json([])),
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
    content: {
      sourceTaskId: TASK,
      assetId: ASSET,
      parameters: { videoComposition: { durationMs: 3000, output: { resolution: "1080P" }, subtitles } },
    },
  };
}

function openHistory(
  readVersions: () => ReturnType<typeof makeVersion>[],
  readOperations: (params: URLSearchParams, operation: ComicDramaOperation) => Response = (_, operation) =>
    HttpResponse.json([operation]),
  episodeNumber = 1,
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
    http.get("/api/v1/drama-studio/project/operations", ({ request }) =>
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
        episodeNumber={episodeNumber}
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

  it("names a direct video download and matching SRT from the same archived resolution and episode number", async () => {
    const { user, taskRead } = openHistory(() => [makeVersion(VERSION, [ARCHIVED_CUE])], undefined, 7);
    const filenames: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      filenames.push(this.download);
    });
    await user.click(await screen.findByRole("link", { name: "下载原视频" }));
    await waitFor(() => expect(filenames).toEqual(["EP07_v02_1080P.mp4"]));
    await user.click(await screen.findByRole("button", { name: "下载成片 SRT" }));
    expect(download).toHaveBeenCalledWith(expect.any(String), "SRT", "EP07_v02_1080P");
    expect(taskRead).toHaveBeenCalledOnce();
  });

  it("downloads the precise archived timings even after the edit and artifact have newer versions", async () => {
    const { user, taskRead } = openHistory(() => [
      makeVersion("newer-version", [CURRENT_CUE]),
      makeVersion(VERSION, [ARCHIVED_CUE]),
    ]);
    const load = await screen.findByRole("button", { name: "读取成片字幕" });
    expect(taskRead).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "导出预览 SRT" }));
    expect(download).toHaveBeenLastCalledWith(
      "1\n00:00:01,900 --> 00:00:02,300\n后来改过的字幕\n\n",
      "SRT",
      "EP01_preview_720P",
    );

    await user.click(load);
    await user.click(await screen.findByRole("button", { name: "下载成片 SRT" }));
    expect(screen.getByRole("link", { name: "下载原视频" })).toHaveAttribute("download", "EP01_v02_1080P.mp4");
    expect(download).toHaveBeenLastCalledWith(
      "1\n00:00:00,743 --> 00:00:01,619\n成片拍摄时的字幕\n\n",
      "SRT",
      "EP01_v02_1080P",
    );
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
    expect(download).toHaveBeenLastCalledWith(
      "1\n00:00:00,743 --> 00:00:01,619\n成片拍摄时的字幕\n\n",
      "SRT",
      "EP01_v02_1080P",
    );
  });
});
