import { QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import type { ComponentProps } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createQueryClient } from "@/app/queryClient";
import type {
  ComicDramaEpisode,
  ComicDramaMediaRequest,
  ComicDramaOperation,
  ComicDramaWorkspace,
} from "@/shared/api/comicDrama";
import { createClientId } from "@/shared/lib/clientId";
import { server } from "@/test/server";
import { newEpisode, newLine, newScene, newShot, type DramaUpdate } from "./comicDramaDraft";
import { mediaSubmissionKey, writeMediaSubmissions } from "./comicDramaMediaRecovery";
import { ComicDramaMediaPanel } from "./ComicDramaMediaPanel";
import { assembleDramaClips, EMPTY_EDIT } from "./comicDramaTimeline";
import { appearanceBasis, videoDialogueBasis, visualNeedsReview } from "./ComicDramaShots";

const PROJECT = "/api/v1/projects/project/comic-drama";
const CAPABILITY = "2d73cfa3-ce86-40a7-9a05-de0c1339448d";
const PRIVATE_PROMPT = "合成样稿中的提示词只用于预检展示";
const TOKEN = "a".repeat(64);

function setup(acceptInterrupted: boolean) {
  const first = { ...newShot(null), title: "已受理镜头" };
  const interrupted = { ...newShot(null), title: "断线镜头" };
  const rejected = { ...newShot(null), title: "输入变化的镜头" };
  const episode: ComicDramaEpisode = { ...newEpisode("第一集"), shots: [first, interrupted, rejected] };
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
  type Overrides = Partial<ComponentProps<typeof ComicDramaMediaPanel>>;
  function open(initial: Overrides = {}) {
    const client = createQueryClient();
    const view = (props: Overrides) => (
      <QueryClientProvider client={client}>
        <ComicDramaMediaPanel
          projectId="project"
          ownerId="owner"
          workspace={workspace}
          document={workspace.document}
          episode={episode}
          disabled={false}
          onAdopt={vi.fn()}
          {...props}
        />
      </QueryClientProvider>
    );
    const { rerender } = render(view(initial));
    return (props: Overrides) => rerender(view(props));
  }
  return { user: userEvent.setup(), open, requests, receiptReads, episode, interrupted, records, workspace };
}

function operation(
  episode: ComicDramaEpisode,
  targetId: string,
  status: ComicDramaOperation["status"],
): ComicDramaOperation {
  return {
    id: createClientId(),
    taskId: createClientId(),
    kind: "KEYFRAME",
    episodeId: episode.id,
    targetId,
    basisVersion: 2,
    status,
    errorCode: null,
    resultVersionId: status === "SUCCEEDED" ? createClientId() : null,
    resultAssetId: status === "SUCCEEDED" ? createClientId() : null,
    createdAt: "2026-12-12T00:00:00Z",
  };
}

function delayedResponse() {
  let release = () => {};
  const delayed = new Promise<void>(resolve => {
    release = resolve;
  });
  return { delayed, release };
}

describe("Comic drama media batches", () => {
  beforeEach(() => sessionStorage.clear());

  it("checks older pages and skips all prior attempts, pending receipts and selections before picking up to six", async () => {
    const { user, episode, open, requests } = setup(true);
    const shots = Array.from({ length: 14 }, (_, i) => ({ ...newShot(null), title: `镜头 ${i + 1}` }));
    episode.shots = shots;
    shots[0]!.imageVersionId = createClientId();
    const page = Array.from({ length: 60 }, () => operation(episode, shots[1]!.id, "SUCCEEDED"));
    const previous = [
      operation(episode, shots[2]!.id, "UNKNOWN"),
      operation(episode, shots[3]!.id, "RUNNING"),
      operation(episode, shots[4]!.id, "BLOCKED"),
      operation(episode, shots[5]!.id, "FAILED"),
      { ...operation(episode, shots[7]!.id, "UNKNOWN"), kind: "VIDEO" },
    ];
    writeMediaSubmissions(mediaSubmissionKey("owner", "project", episode.id), [
      {
        key: createClientId(),
        request: {
          episodeId: episode.id,
          targetId: shots[6]!.id,
          kind: "KEYFRAME",
          quoteToken: TOKEN,
          capabilityId: CAPABILITY,
          expectedCapabilityVersion: 3,
          expectedVersion: 2,
          acknowledgeUnknown: false,
        },
      },
    ]);
    const cursors: string[] = [];
    server.use(
      http.get(`${PROJECT}/operations`, ({ request }) => {
        const cursor = new URL(request.url).searchParams.get("beforeOperationId");
        if (cursor) cursors.push(cursor);
        return HttpResponse.json(cursor ? previous : page);
      }),
    );
    open();
    await user.click(await screen.findByRole("button", { name: "选本集未尝试项" }));
    expect(await screen.findByText("已选 6 项，单批最多 6 项")).toBeVisible();
    expect(cursors).toEqual([page.at(-1)!.id]);
    expect(screen.getAllByRole("checkbox", { checked: true }).map(item => item.parentElement?.textContent)).toEqual(
      shots.slice(7, 13).map(item => item.title),
    );
    await user.click(screen.getByRole("button", { name: "清空选择" }));
    expect(screen.queryAllByRole("checkbox", { checked: true })).toHaveLength(0);
    expect(requests).toHaveLength(0);
  });

  it("keeps manual choices when an older history page arrives after canceling quick selection", async () => {
    const { user, episode, open, requests } = setup(true);
    const page = Array.from({ length: 60 }, () => operation(episode, episode.shots[1]!.id, "FAILED"));
    const { delayed, release } = delayedResponse();
    const requested = vi.fn();
    server.use(
      http.get(`${PROJECT}/operations`, async ({ request }) => {
        if (!new URL(request.url).searchParams.has("beforeOperationId")) return HttpResponse.json(page);
        requested();
        await delayed;
        return HttpResponse.json([operation(episode, episode.shots[1]!.id, "RUNNING")]);
      }),
    );
    open();
    const manual = await screen.findByRole("checkbox", { name: "已受理镜头" });
    await user.click(manual);
    await user.click(screen.getByRole("button", { name: "选本集未尝试项" }));
    await waitFor(() => expect(requested).toHaveBeenCalledOnce());
    await user.click(screen.getByRole("button", { name: "取消" }));
    expect(manual).toBeEnabled();
    release();
    await waitFor(() => expect(screen.getByRole("checkbox", { name: "断线镜头" })).toBeDisabled());
    expect(manual).toBeChecked();
    expect(screen.getByRole("checkbox", { name: "输入变化的镜头" })).not.toBeChecked();
    expect(requests).toHaveLength(0);
  });

  it("preserves manual targets on a history failure and lets the user check again", async () => {
    const { user, episode, open, requests } = setup(true);
    const page = Array.from({ length: 60 }, () => operation(episode, episode.shots[1]!.id, "FAILED"));
    let fail = true;
    server.use(
      http.get(`${PROJECT}/operations`, ({ request }) => {
        if (!new URL(request.url).searchParams.has("beforeOperationId")) return HttpResponse.json(page);
        if (fail)
          return HttpResponse.json(
            { detail: "读取失败", code: "READ_FAILED" },
            { status: 500, headers: { "Content-Type": "application/problem+json" } },
          );
        return HttpResponse.json([operation(episode, episode.shots[0]!.id, "UNKNOWN")]);
      }),
    );
    open();
    await user.click(await screen.findByRole("checkbox", { name: "已受理镜头" }));
    const select = screen.getByRole("button", { name: "选本集未尝试项" });
    await user.click(select);
    await screen.findByText("读取失败");
    expect(screen.getByRole("checkbox", { name: "已受理镜头" })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: "输入变化的镜头" })).not.toBeChecked();
    fail = false;
    await user.click(select);
    await waitFor(() => expect(screen.getByRole("checkbox", { name: "输入变化的镜头" })).toBeChecked());
    expect(screen.getByRole("checkbox", { name: "已受理镜头" })).not.toBeChecked();
    expect(requests).toHaveLength(0);
  });

  it("skips blank lines, selected dubs and retained video dialogue when filling a dubbing batch", async () => {
    const { user, episode, open } = setup(true);
    const retained = { ...newLine(), text: "保留原声" };
    episode.scenes = [
      {
        ...newScene(),
        lines: [
          { ...newLine(), text: "  " },
          { ...newLine(), text: "已有声音", audioVersionId: createClientId() },
          retained,
          { ...newLine(), text: "第二场的雨声" },
        ],
      },
    ];
    const video = { ...newShot(null), videoVersionId: createClientId(), lineIds: [retained.id] };
    episode.shots = [{ ...video, videoDialogueBasis: videoDialogueBasis(video, episode) }];
    episode.edit = { ...EMPTY_EDIT, clips: assembleDramaClips(episode).map(clip => ({ ...clip, keepAudio: true })) };
    open();
    await user.click(await screen.findByRole("combobox", { name: "生成类型" }));
    await user.click(await screen.findByRole("option", { name: "配音" }));
    await user.click(screen.getByRole("button", { name: "选本集未尝试项" }));
    expect(await screen.findByRole("checkbox", { name: "第二场的雨声", checked: true })).toBeChecked();
    expect(screen.getAllByRole("checkbox", { checked: true })).toHaveLength(1);
    expect(screen.getByRole("checkbox", { name: "已有声音" })).not.toBeChecked();
    const manual = screen.getByRole("checkbox", { name: "保留原声" });
    expect(manual).not.toBeChecked();
    await user.click(manual);
    expect(manual).toBeChecked();
  });

  it("groups successful quotes by currency, counts unknown costs and submits only after duplicate-charge confirmation", async () => {
    const { user, episode, open, requests } = setup(true);
    episode.shots = Array.from({ length: 6 }, (_, index) => ({ ...newShot(null), title: `第 ${index} 镜` }));
    server.use(
      http.post(`${PROJECT}/media/quote`, async ({ request }) => {
        const { targetId } = (await request.json()) as ComicDramaMediaRequest;
        const index = episode.shots.findIndex(shot => shot.id === targetId);
        if (index === 5)
          return HttpResponse.json(
            { detail: "该镜头不能生成", code: "BAD_INPUT" },
            { status: 400, headers: { "Content-Type": "application/problem+json" } },
          );
        return HttpResponse.json({
          token: TOKEN,
          mayDuplicate: index === 0,
          details: {
            inputVersionIds: [],
            prompt: PRIVATE_PROMPT,
            capabilityVersion: 3,
            connectionVersion: 7,
            durationSeconds: index === 0 ? 5 : null,
            priceUnknown: index === 3,
            estimatedCost: [0.1, 0.2, 0, 20, 0.000001][index],
            currency: index === 2 ? "USD" : "CNY",
          },
        });
      }),
    );
    open();
    await user.click(await screen.findByRole("button", { name: "选本集未尝试项" }));
    await screen.findByText("已选 6 项，单批最多 6 项");
    await user.click(screen.getByRole("button", { name: "检查输入与费用" }));
    expect(await screen.findByText("已知费用小计 0.300001 CNY + 0 USD")).toBeVisible();
    expect(screen.getByText("1 项费用未知")).toBeVisible();
    expect(screen.getByText("可能重复计费").closest("summary")).toHaveTextContent("第 0 镜");
    await user.click(screen.getByText("可能重复计费"));
    expect(screen.getByText("能力 v3 · 连接 v7 · 5 秒")).toBeVisible();
    expect(screen.getByText("第 5 镜 · 该镜头不能生成")).toBeVisible();
    expect(requests).toHaveLength(0);
    await user.dblClick(screen.getByRole("button", { name: "确认新尝试，共 5 项" }));
    await waitFor(() => expect(requests).toHaveLength(5));
    expect(new Set(requests.map(item => item.body.targetId))).toEqual(
      new Set(episode.shots.slice(0, 5).map(item => item.id)),
    );
    expect(requests.filter(item => item.body.acknowledgeUnknown).map(item => item.body.targetId)).toEqual([
      episode.shots[0]!.id,
    ]);
  });

  it("abandons late quotes when the active target changes and invalidates confirmation on edits and new revisions", async () => {
    const { user, episode, open, requests, workspace } = setup(true);
    const { delayed, release } = delayedResponse();
    let called = 0;
    server.use(
      http.post(`${PROJECT}/media/quote`, async () => {
        called++;
        if (called === 1) await delayed;
        return HttpResponse.json({
          token: TOKEN,
          mayDuplicate: false,
          details: { title: "关键帧", prompt: PRIVATE_PROMPT, priceUnknown: true, inputVersionIds: [] },
        });
      }),
    );
    const shotId = episode.shots[0]!.id;
    const other = episode.shots[1]!.id;
    const refresh = open({ shotId });
    const quote = screen.getByRole("button", { name: "检查输入与费用" });
    await waitFor(() => expect(quote).toBeEnabled());
    await user.click(quote);
    await waitFor(() => expect(called).toBe(1));
    expect(screen.getByRole("checkbox", { name: "断线镜头" })).toBeDisabled();
    refresh({ shotId: other });
    await screen.findByText("预检条件已变化，请重新检查输入与费用。");
    release();
    refresh({ shotId });
    await user.click(quote);
    const confirm = await screen.findByRole("button", { name: "确认生成 1 项" });
    expect(called).toBe(2);
    refresh({ shotId, disabled: true });
    expect(confirm).not.toBeInTheDocument();
    expect(screen.getByText("请先保存漫剧，再检查输入与费用。")).toBeVisible();
    expect(quote).toBeDisabled();
    refresh({ shotId });
    expect(screen.queryByRole("button", { name: "确认生成 1 项" })).not.toBeInTheDocument();
    await user.click(quote);
    await screen.findByRole("button", { name: "确认生成 1 项" });
    refresh({ shotId, workspace: { ...workspace, version: 3 } });
    expect(screen.queryByRole("button", { name: "确认生成 1 项" })).not.toBeInTheDocument();
    expect(requests).toHaveLength(0);
  });
});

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
    expect(await screen.findByText("已受理镜头 · 关键帧 · 生成中")).toBeVisible();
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
