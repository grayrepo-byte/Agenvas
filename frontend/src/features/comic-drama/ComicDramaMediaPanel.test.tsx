import { QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createQueryClient } from "@/app/queryClient";
import type { ComicDramaMediaRequest, ComicDramaOperation, ComicDramaWorkspace } from "@/shared/api/comicDrama";
import { createClientId } from "@/shared/lib/clientId";
import { server } from "@/test/server";
import { newEpisode, newLine, newScene, newShot, type DramaUpdate } from "./comicDramaDraft";
import { ComicDramaMediaPanel } from "./ComicDramaMediaPanel";
import { appearanceBasis, videoDialogueBasis, visualNeedsReview } from "./ComicDramaShots";

const PROJECT = "/api/v1/projects/project/comic-drama";
const CAPABILITY = "2d73cfa3-ce86-40a7-9a05-de0c1339448d";
const PRIVATE_PROMPT = "合成样稿中的提示词只用于预检展示";
const TOKEN = "a".repeat(64);

function setup(acceptInterrupted: boolean) {
  const first = { ...newShot(null), title: "已受理镜头" };
  const interrupted = { ...newShot(null), title: "断线镜头" };
  const rejected = { ...newShot(null), title: "输入变化的镜头" };
  const episode = { ...newEpisode("第一集"), shots: [first, interrupted, rejected] };
  const workspace: ComicDramaWorkspace = {
    version: 2,
    document: { style: "", narrationVoice: "", chapters: [], episodes: [episode], references: [] },
  };
  const records = new Map<string, ComicDramaOperation>();
  const requests: { key: string; body: ComicDramaMediaRequest }[] = [];
  const receiptReads: string[] = [];
  const problem = (status: number, code: string, detail: string) =>
    HttpResponse.json({ code, detail }, { status, headers: { "Content-Type": "application/problem+json" } });
  server.use(
    http.get("/api/v1/auth/csrf", () => HttpResponse.json({ headerName: "X-XSRF-TOKEN", token: "test" })),
    http.get("/api/v1/settings/media-connections", () =>
      HttpResponse.json({
        connections: [
          {
            enabled: true,
            platform: "RUNNINGHUB",
            capabilities: [
              { enabled: true, name: "图片试产", kind: "IMAGE_GENERATION", id: CAPABILITY, capabilityVersion: 3 },
            ],
          },
        ],
        defaults: [],
      }),
    ),
    http.get(`${PROJECT}/operations`, () => HttpResponse.json([...records.values()])),
    http.get(`${PROJECT}/operations/:key`, ({ params }) => {
      const key = String(params.key);
      receiptReads.push(key);
      const record = records.get(key);
      return record ? HttpResponse.json(record) : problem(404, "RESOURCE_NOT_FOUND", "找不到任务");
    }),
    http.post(`${PROJECT}/media/quote`, () =>
      HttpResponse.json({
        token: TOKEN,
        mayDuplicate: false,
        details: { title: "关键帧", prompt: PRIVATE_PROMPT, priceUnknown: true, inputVersionIds: [] },
      }),
    ),
    http.post(`${PROJECT}/media`, async ({ request }) => {
      const key = request.headers.get("Idempotency-Key") ?? "";
      const body = (await request.json()) as ComicDramaMediaRequest;
      const replay = requests.some(item => item.key === key);
      requests.push({ key, body });
      if (body.targetId === rejected.id) return problem(409, "COMIC_DRAMA_QUOTE_CHANGED", "请重新预检");
      if (body.targetId === interrupted.id && !replay && !acceptInterrupted) return HttpResponse.error();
      const record: ComicDramaOperation = records.get(key) ?? {
        id: key,
        kind: "KEYFRAME",
        episodeId: episode.id,
        targetId: body.targetId,
        basisVersion: 2,
        taskId: createClientId(),
        status: "SUCCEEDED",
        errorCode: null,
        resultVersionId: null,
        resultAssetId: null,
        createdAt: "2026-12-12T00:00:00Z",
      };
      records.set(key, record);
      if (body.targetId === interrupted.id && !replay) return HttpResponse.error();
      return HttpResponse.json(record);
    }),
  );
  function open() {
    render(
      <QueryClientProvider client={createQueryClient()}>
        <ComicDramaMediaPanel
          projectId="project"
          ownerId="owner"
          workspace={workspace}
          document={workspace.document}
          episode={episode}
          disabled={false}
          onAdopt={vi.fn()}
        />
      </QueryClientProvider>,
    );
  }
  return { user: userEvent.setup(), open, requests, receiptReads, episode, interrupted, records };
}

describe("Comic drama media submission recovery", () => {
  beforeEach(() => sessionStorage.clear());

  it("checks the lost receipt after reload without submitting successful or rejected batch items again", async () => {
    const { user, open, requests, receiptReads, interrupted } = setup(true);
    open();
    for (const label of ["已受理镜头", "断线镜头", "输入变化的镜头"]) {
      await user.click(await screen.findByRole("checkbox", { name: label }));
    }
    await user.click(screen.getByRole("button", { name: "检查输入与费用" }));
    await user.click(await screen.findByRole("button", { name: "确认生成 3 项" }));
    await screen.findByText("输入变化的镜头 · 请重新预检");
    expect(requests).toHaveLength(3);
    expect(JSON.stringify(sessionStorage)).not.toContain(PRIVATE_PROMPT);

    cleanup();
    open();
    expect(await screen.findByRole("checkbox", { name: "断线镜头" })).toBeDisabled();
    expect(screen.queryByRole("button", { name: "按原请求重试" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "核对原请求" }));
    await waitFor(() => expect(screen.queryByText("生成提交待核对")).not.toBeInTheDocument());
    expect(receiptReads).toEqual([requests.find(item => item.body.targetId === interrupted.id)?.key]);
    expect(requests).toHaveLength(3);
    expect(sessionStorage.length).toBe(0);
  });

  it("replays the identical command after an exact 404 without preparing a new quote", async () => {
    const { user, open, requests, records } = setup(false);
    open();
    await user.click(await screen.findByRole("checkbox", { name: "断线镜头" }));
    await user.click(screen.getByRole("button", { name: "检查输入与费用" }));
    await user.click(await screen.findByRole("button", { name: "确认生成 1 项" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "核对原请求" })).toBeEnabled());

    cleanup();
    open();
    await user.click(await screen.findByRole("button", { name: "核对原请求" }));
    await user.click(await screen.findByRole("button", { name: "按原请求重试" }));
    await waitFor(() => expect(screen.queryByText("生成提交待核对")).not.toBeInTheDocument());
    expect(requests).toHaveLength(2);
    expect(requests[1]).toEqual(requests[0]);
    expect(records.size).toBe(1);
  });

  it("resumes polling an eligible blocked receipt without submitting a new generation", async () => {
    const { user, open, episode, records, requests, receiptReads } = setup(true);
    const accepted: ComicDramaOperation = {
      id: createClientId(),
      taskId: createClientId(),
      kind: "KEYFRAME",
      episodeId: episode.id,
      targetId: episode.shots[0]!.id,
      basisVersion: 2,
      status: "BLOCKED",
      errorCode: "TASK_POLL_BLOCKED",
      resultVersionId: null,
      resultAssetId: null,
      pollRecoveryVersion: 12,
      createdAt: "2026-12-12T00:00:00Z",
    };
    const ineligible: ComicDramaOperation = {
      ...accepted,
      id: createClientId(),
      taskId: createClientId(),
      targetId: episode.shots[1]!.id,
      pollRecoveryVersion: null,
    };
    records.set(accepted.id, accepted);
    records.set(ineligible.id, ineligible);
    const resumeRequests: unknown[] = [];
    server.use(
      http.post(`${PROJECT}/operations/${accepted.id}/resume-poll`, async ({ request }) => {
        resumeRequests.push(await request.json());
        const resumed = {
          ...accepted,
          status: "WAITING_PROVIDER" as const,
          pollRecoveryVersion: null,
          errorCode: null,
        };
        records.set(accepted.id, resumed);
        return HttpResponse.json(resumed);
      }),
    );
    open();
    await user.click(await screen.findByRole("button", { name: "继续核对原任务" }));
    expect(await screen.findByText("已受理镜头 · 生成中")).toBeVisible();
    expect(screen.queryByRole("button", { name: "继续核对原任务" })).toBeNull();
    expect(resumeRequests).toEqual([{ expectedTaskVersion: 12 }]);
    expect(records.get(accepted.id)?.taskId).toBe(accepted.taskId);
    expect(requests).toHaveLength(0);
    expect(receiptReads).toHaveLength(0);
  });

  it("retains the linked dialogue when adopting a generated video so a later rewrite only flags that video", async () => {
    const user = userEvent.setup();
    const line = { ...newLine(), text: "原台词", speaker: "阿宁" };
    const scene = { ...newScene(), lines: [line] };
    const originalShot = { ...newShot(scene.id), imageVersionId: createClientId(), lineIds: [line.id] };
    const originalEpisode = { ...newEpisode("第一集"), scenes: [scene], shots: [originalShot] };
    const shot = { ...originalShot, appearanceBasis: appearanceBasis(originalShot, originalEpisode, "水彩") };
    const episode = { ...originalEpisode, shots: [shot] };
    const workspace: ComicDramaWorkspace = {
      version: 2,
      document: { style: "水彩", narrationVoice: "", chapters: [], episodes: [episode], references: [] },
    };
    const videoVersionId = createClientId();
    const operation: ComicDramaOperation = {
      id: createClientId(),
      taskId: createClientId(),
      kind: "VIDEO",
      episodeId: episode.id,
      targetId: shot.id,
      basisVersion: workspace.version,
      status: "SUCCEEDED",
      errorCode: null,
      resultVersionId: videoVersionId,
      resultAssetId: createClientId(),
      createdAt: "2026-12-12T00:00:00Z",
    };
    server.use(
      http.get("/api/v1/settings/media-connections", () => HttpResponse.json({ connections: [], defaults: [] })),
      http.get(`${PROJECT}/operations`, () => HttpResponse.json([operation])),
    );
    const onAdopt = vi.fn<(update: DramaUpdate) => void>();
    render(
      <QueryClientProvider client={createQueryClient()}>
        <ComicDramaMediaPanel
          projectId="project"
          ownerId="owner"
          workspace={workspace}
          document={workspace.document}
          episode={episode}
          disabled={false}
          onAdopt={onAdopt}
        />
      </QueryClientProvider>,
    );
    await user.click(await screen.findByRole("button", { name: "采用结果" }));
    await waitFor(() => expect(onAdopt).toHaveBeenCalledOnce());
    const adopted = onAdopt.mock.calls[0]?.[0](workspace.document).episodes[0];
    const selected = adopted?.shots[0];
    expect(selected).toMatchObject({ videoVersionId, generatedVideoDialogueBasis: videoDialogueBasis(shot, episode) });
    const revised = { ...episode, scenes: [{ ...scene, lines: [{ ...line, text: "修改后的台词" }] }] };
    if (!selected) throw new Error("Expected a selected shot");
    expect(visualNeedsReview(selected, revised, workspace.document.style, "VIDEO")).toBe(true);
    expect(visualNeedsReview(selected, revised, workspace.document.style, "IMAGE")).toBe(false);
  });
});
