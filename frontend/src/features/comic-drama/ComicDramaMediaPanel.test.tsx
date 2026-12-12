import { QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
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
import {
  mediaSubmissionKey,
  readMediaSubmissions,
  writeMediaSubmissions,
  type MediaSubmission,
} from "./comicDramaMediaRecovery";
import { ComicDramaReadOnly } from "./comicDramaReadOnly";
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
  function open(initial: Overrides = {}, readOnly = false) {
    const client = createQueryClient();
    const view = (props: Overrides) => (
      <QueryClientProvider client={client}>
        <ComicDramaReadOnly value={readOnly}>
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
        </ComicDramaReadOnly>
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
    expect(await screen.findByRole("checkbox", { name: /第二场的雨声/, checked: true })).toBeChecked();
    expect(screen.getAllByRole("checkbox", { checked: true })).toHaveLength(1);
    expect(screen.getByRole("checkbox", { name: /已有声音/ })).not.toBeChecked();
    const manual = screen.getByRole("checkbox", { name: /保留原声/ });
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

  function pendingRequest(
    episodeId: string,
    targetId: string,
    kind: ComicDramaMediaRequest["kind"] = "KEYFRAME",
  ): MediaSubmission {
    return {
      key: createClientId(),
      request: {
        episodeId,
        targetId,
        kind,
        quoteToken: TOKEN,
        capabilityId: CAPABILITY,
        expectedVersion: 2,
        expectedCapabilityVersion: 3,
        acknowledgeUnknown: true,
      },
    };
  }

  it("finds the original command after a split and removes only its exact source record, preserving concurrent writes", async () => {
    const { user, open, episode, workspace, interrupted, requests } = setup(true);
    const moved = { ...newEpisode("后半集"), shots: [interrupted] };
    const remaining = { ...episode, shots: episode.shots.filter(shot => shot.id !== interrupted.id) };
    const document = { ...workspace.document, episodes: [remaining, moved] };
    const saved = { document, version: 3 };
    const key = mediaSubmissionKey("owner", "project", episode.id);
    const request = pendingRequest(episode.id, interrupted.id);
    const retained = pendingRequest(episode.id, remaining.shots[0]!.id);
    const newer = pendingRequest(episode.id, remaining.shots[1]!.id);
    writeMediaSubmissions(key, [request, retained]);
    const { delayed, release } = delayedResponse();
    const lookup = vi.fn();
    server.use(
      http.get(`${PROJECT}/operations/:key`, async ({ params }) => {
        lookup(params.key);
        await delayed;
        return HttpResponse.json({ ...operation(episode, interrupted.id, "SUCCEEDED"), id: request.key });
      }),
    );
    const refresh = open({ episode: remaining, workspace: saved, document });
    expect(screen.getAllByRole("button", { name: "核对原请求" })).toHaveLength(1);
    expect(screen.getByRole("button", { name: "核对原请求" }).parentElement).toHaveTextContent("已受理镜头");
    refresh({ episode: moved, workspace: saved, document });
    expect(screen.getByText("拆集前的请求 · v2")).toBeVisible();
    expect(screen.getByRole("checkbox", { name: "断线镜头" })).toBeDisabled();
    expect(readMediaSubmissions(key, episode.id)).toEqual([request, retained]);
    await user.click(screen.getByRole("button", { name: "核对原请求" }));
    await waitFor(() => expect(lookup).toHaveBeenCalledWith(request.key));
    writeMediaSubmissions(key, [request, retained, newer]);
    release();
    await waitFor(() => expect(screen.queryByText("生成提交待核对")).toBeNull());
    expect(screen.getByRole("checkbox", { name: "断线镜头" })).toBeEnabled();
    expect(readMediaSubmissions(key, episode.id)).toEqual([retained, newer]);
    expect(sessionStorage.getItem(mediaSubmissionKey("owner", "project", moved.id))).toBeNull();
    expect(requests).toHaveLength(0);
  });

  it("requires a new exact 404 at the saved split revision before dismissing an expired notice and never replays it", async () => {
    const { user, open, episode, workspace, interrupted, requests, receiptReads } = setup(false);
    const moved = { ...newEpisode("后半集"), shots: [interrupted] };
    const document = { ...workspace.document, episodes: [moved] };
    const key = mediaSubmissionKey("owner", "project", episode.id);
    const request = pendingRequest(episode.id, interrupted.id);
    writeMediaSubmissions(key, [request]);
    const refresh = open({ episode: moved, workspace, document, disabled: true });
    await user.click(screen.getByRole("button", { name: "核对原请求" }));
    expect(await screen.findByRole("button", { name: "清除过期提示" })).toBeDisabled();
    expect(screen.queryByRole("button", { name: "按原请求重试" })).toBeNull();
    refresh({ episode: moved, workspace: { version: 3, document }, document });
    expect(screen.queryByRole("button", { name: "清除过期提示" })).toBeNull();
    expect(readMediaSubmissions(key, episode.id)).toEqual([request]);
    await user.click(screen.getByRole("button", { name: "核对原请求" }));
    await user.click(await screen.findByRole("button", { name: "清除过期提示" }));
    expect(screen.queryByText("生成提交待核对")).toBeNull();
    expect(sessionStorage.getItem(key)).toBeNull();
    expect(receiptReads).toEqual([request.key, request.key]);
    expect(requests).toHaveLength(0);
  });

  it("routes only unique matching lines, isolates accounts and projects and retains a mismatched receipt", async () => {
    const { user, open, episode, workspace, interrupted, requests, records } = setup(true);
    const line = { ...newLine(), id: interrupted.id, speaker: "阿宁", text: "回家。" };
    const moved = { ...newEpisode("后半集"), scenes: [{ ...newScene("车站"), lines: [line] }] };
    const duplicate = { ...moved, id: createClientId() };
    const document = { ...workspace.document, episodes: [episode, moved] };
    const key = mediaSubmissionKey("owner", "project", episode.id);
    const request = pendingRequest(episode.id, line.id, "DUBBING");
    writeMediaSubmissions(key, [request]);
    writeMediaSubmissions(mediaSubmissionKey("owner2", "project", episode.id), [
      pendingRequest(episode.id, line.id, "DUBBING"),
    ]);
    writeMediaSubmissions(mediaSubmissionKey("owner", "project2", episode.id), [
      pendingRequest(episode.id, line.id, "DUBBING"),
    ]);
    records.set(request.key, { ...operation(episode, line.id, "SUCCEEDED"), id: request.key });
    const refresh = open({ document, episode });
    expect(screen.queryByText("生成提交待核对")).toBeNull();
    refresh({ document: { ...document, episodes: [episode, moved, duplicate] }, episode: moved });
    expect(screen.queryByText("生成提交待核对")).toBeNull();
    refresh({ document, episode: moved });
    const verify = screen.getByRole("button", { name: "核对原请求" });
    expect(verify.parentElement).toHaveTextContent(/车站.*阿宁.*回家/);
    await user.click(verify);
    expect(await screen.findByText("剧本或素材已更新，请关闭后重新预览。")).toBeVisible();
    expect(readMediaSubmissions(key, episode.id)).toEqual([request]);
    refresh({ document, episode: moved, ownerId: "unrelated-owner" });
    expect(screen.queryByText("生成提交待核对")).toBeNull();
    expect(requests).toHaveLength(0);
    expect(sessionStorage.length).toBe(3);
  });

  it("removes an old panel's late confirmation from the newly mounted split episode", async () => {
    const { user, open, episode, workspace, interrupted, receiptReads } = setup(true);
    const moved = { ...newEpisode("后半集"), shots: [interrupted] };
    const document = { ...workspace.document, episodes: [moved] };
    const { delayed, release } = delayedResponse();
    const posted = vi.fn();
    server.use(
      http.post(`${PROJECT}/media`, async ({ request }) => {
        const key = request.headers.get("Idempotency-Key");
        posted(key);
        await delayed;
        return HttpResponse.json({ ...operation(episode, interrupted.id, "SUCCEEDED"), id: key });
      }),
    );
    const refresh = open({ shotId: interrupted.id });
    const quote = screen.getByRole("button", { name: "检查输入与费用" });
    await waitFor(() => expect(quote).toBeEnabled());
    await user.click(quote);
    await user.click(await screen.findByRole("button", { name: "确认生成 1 项" }));
    await waitFor(() => expect(posted).toHaveBeenCalledOnce());
    refresh({ episode: moved, document, workspace: { version: 3, document } });
    expect(screen.getByText("拆集前的请求 · v2")).toBeVisible();
    release();
    await waitFor(() => expect(screen.queryByText("生成提交待核对")).toBeNull());
    expect(posted).toHaveBeenCalledOnce();
    expect(receiptReads).toHaveLength(0);
    expect(sessionStorage.length).toBe(0);
  });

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
    const running = await screen.findByText("已受理镜头 · 关键帧 · 生成中");
    expect(running).toBeVisible();
    expect(running.parentElement?.querySelector('[data-task-phase="generating"]')).toBeVisible();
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

describe("episode screening", () => {
  beforeEach(() => sessionStorage.clear());

  async function enter(user: ReturnType<typeof userEvent.setup>) {
    await user.click(await screen.findByRole("button", { name: "批量审片" }));
    return within(await screen.findByRole("dialog", { name: /批量审片/ }));
  }

  it("shows all shots, compares earlier and late results and commits one exact choice per shot in one draft change", async () => {
    const { user, episode, workspace, open, requests } = setup(true);
    const newest = operation(episode, episode.shots[0]!.id, "SUCCEEDED");
    const late = { versionId: createClientId(), assetId: createClientId(), late: true };
    newest.results = [{ versionId: newest.resultVersionId!, assetId: newest.resultAssetId!, late: false }, late];
    const earlier = { ...operation(episode, episode.shots[1]!.id, "SUCCEEDED"), basisVersion: 1 };
    const firstPage = [
      newest,
      ...Array.from({ length: 59 }, () => ({ ...operation(episode, episode.shots[1]!.id, "FAILED"), kind: "VIDEO" })),
    ];
    let cursors = 0;
    server.use(
      http.get(`${PROJECT}/operations`, ({ request }) => {
        const cursor = new URL(request.url).searchParams.get("beforeOperationId");
        if (!cursor) return HttpResponse.json(firstPage);
        expect(cursor).toBe(firstPage.at(-1)!.id);
        cursors++;
        return HttpResponse.json([earlier]);
      }),
      http.get(`${PROJECT}/revisions/1`, () => HttpResponse.json({ ...workspace, version: 1 })),
    );
    const onAdopt = vi.fn<(update: DramaUpdate) => void>();
    const refresh = open({ onAdopt });
    const dialog = await enter(user);
    const wall = within(dialog.getByRole("list", { name: "本集镜头缩略图" }));
    expect(wall.getAllByRole("checkbox")).toHaveLength(3);
    await waitFor(() => expect(dialog.getByRole("button", { name: "候选 2" })).toBeEnabled());
    expect(cursors).toBe(1);
    expect(dialog.getByText("晚到结果")).toBeVisible();
    expect(dialog.getByRole("img", { name: "候选 2" })).toHaveAttribute(
      "src",
      `/api/v1/projects/project/assets/${late.assetId}/content`,
    );
    await user.click(dialog.getByRole("button", { name: "候选 1" }));
    await user.click(dialog.getByRole("button", { name: "候选 2" }));
    expect(dialog.getByRole("button", { name: "候选 1" })).toHaveAttribute("aria-pressed", "false");
    await user.click(wall.getByRole("checkbox", { name: "2. 断线镜头" }));
    await user.type(dialog.getByRole("textbox", { name: /审片意见/ }), "统一色温");
    await user.click(dialog.getByRole("button", { name: "批量采用" }));
    await waitFor(() => expect(onAdopt).toHaveBeenCalledOnce());
    const doc = onAdopt.mock.calls[0]![0](workspace.document);
    const edited = doc.episodes[0]!;
    expect(edited.shots.map(shot => shot.imageVersionId)).toEqual([late.versionId, earlier.resultVersionId, null]);
    expect(edited.reviews).toMatchObject([
      { decision: "ADOPTED", versionId: late.versionId, reason: "统一色温" },
      { decision: "ADOPTED", versionId: earlier.resultVersionId, reason: "统一色温" },
    ]);
    refresh({ document: doc, episode: edited, onAdopt, disabled: true });
    await user.click(dialog.getByText("审片记录 · 1"));
    expect(dialog.getByText("统一色温")).toBeVisible();
    await user.click(wall.getByRole("checkbox", { name: "1. 已受理镜头" }));
    await user.click(wall.getByRole("checkbox", { name: "2. 断线镜头" }));
    const reject = dialog.getByRole("button", { name: "批量驳回" });
    expect(reject).toBeDisabled();
    await user.type(dialog.getByRole("textbox", { name: /审片意见/ }), "人物走位不对");
    await user.click(reject);
    await waitFor(() => expect(onAdopt).toHaveBeenCalledTimes(2));
    const revised = onAdopt.mock.calls[1]![0](doc).episodes[0]!;
    expect(revised.shots.map(shot => shot.imageVersionId)).toEqual([null, null, null]);
    expect(revised.reviews).toHaveLength(4);
    expect(revised.reviews?.at(-1)).toMatchObject({ decision: "REJECTED", reason: "人物走位不对" });
    expect(edited.shots[0]!.imageVersionId).toBe(late.versionId);
    expect(requests).toHaveLength(0);
  });

  it("requires a reason and sends only checked rework shots to normal preflight after saving", async () => {
    const { user, episode, workspace, open, requests } = setup(true);
    const onAdopt = vi.fn<(update: DramaUpdate) => void>();
    const refresh = open({ onAdopt });
    const dialog = await enter(user);
    const first = dialog.getByRole("checkbox", { name: "1. 已受理镜头" });
    await waitFor(() => expect(first).toBeEnabled());
    await user.click(first);
    const prepare = dialog.getByRole("button", { name: "选择返工镜头去预检" });
    expect(prepare).toBeDisabled();
    expect(dialog.getByRole("button", { name: "批量采用" })).toBeDisabled();
    const mark = dialog.getByRole("button", { name: "标记返工" });
    expect(mark).toBeDisabled();
    await user.type(dialog.getByRole("textbox", { name: /审片意见/ }), "重做环境光");
    await user.click(mark);
    await waitFor(() => expect(onAdopt).toHaveBeenCalledOnce());
    const doc = onAdopt.mock.calls[0]![0](workspace.document);
    const edited = doc.episodes[0]!;
    expect(edited.reviews).toMatchObject([
      { decision: "REWORK", shotId: episode.shots[0]!.id, versionId: null, kind: "KEYFRAME", reason: "重做环境光" },
    ]);
    refresh({ document: doc, episode: edited, onAdopt, disabled: true });
    await user.click(dialog.getByRole("radio", { name: /待返工.*1/ }));
    expect(dialog.getAllByRole("checkbox")).toHaveLength(1);
    await user.click(first);
    await user.click(prepare);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByRole("checkbox", { name: "已受理镜头" })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: "断线镜头" })).toBeDisabled();
    const preflight = screen.getByRole("button", { name: "检查输入与费用" });
    expect(preflight).toBeDisabled();
    refresh({ workspace: { version: 3, document: doc }, document: doc, episode: edited, onAdopt, disabled: false });
    await user.click(preflight);
    const confirm = await screen.findByRole("button", { name: "确认生成 1 项" });
    expect(requests).toHaveLength(0);
    await user.click(confirm);
    await waitFor(() => expect(requests).toHaveLength(1));
    expect(requests[0]!.body).toMatchObject({ targetId: episode.shots[0]!.id, expectedVersion: 3, kind: "KEYFRAME" });
  });

  it("does not truncate oversized rework selections or resubmit running and unconfirmed attempts", async () => {
    const { user, episode, open, records, requests } = setup(true);
    const shots = Array.from({ length: 9 }, (_, index) => ({ ...newShot(null), title: `第 ${index + 1} 镜` }));
    episode.shots = shots;
    episode.reviews = shots.map(shot => ({
      id: createClientId(),
      shotId: shot.id,
      kind: "KEYFRAME",
      versionId: null,
      decision: "REWORK",
      createdAt: "2026-12-12T00:00:00Z",
      reason: "重做环境光",
    }));
    const running = operation(episode, shots[7]!.id, "RUNNING");
    records.set(running.id, running);
    writeMediaSubmissions(mediaSubmissionKey("owner", "project", episode.id), [
      {
        key: createClientId(),
        request: {
          episodeId: episode.id,
          targetId: shots[8]!.id,
          kind: "KEYFRAME",
          quoteToken: TOKEN,
          capabilityId: CAPABILITY,
          expectedCapabilityVersion: 3,
          expectedVersion: 2,
          acknowledgeUnknown: false,
        },
      },
    ]);
    open();
    const dialog = await enter(user);
    const checks = dialog.getAllByRole("checkbox");
    await waitFor(() => expect(checks[0]).toBeEnabled());
    for (const check of checks.slice(0, 7)) await user.click(check);
    const prepare = dialog.getByRole("button", { name: "选择返工镜头去预检" });
    expect(prepare).toBeDisabled();
    expect(dialog.getByText("每次最多预检六项。")).toBeVisible();
    await user.click(checks[6]!);
    await user.click(checks[5]!);
    expect(prepare).toBeEnabled();
    for (const check of checks.slice(7)) {
      await user.click(check);
      expect(prepare).toBeDisabled();
      expect(dialog.getByText(/请先核对原请求/)).toBeVisible();
      await user.click(check);
      expect(prepare).toBeEnabled();
    }
    await user.click(prepare);
    expect(screen.getAllByRole("checkbox", { checked: true })).toHaveLength(5);
    expect(requests).toHaveLength(0);
  });

  it("keeps screening read-only until the failed next page can be read in full", async () => {
    const { user, episode, open, requests } = setup(true);
    const page = Array.from({ length: 60 }, () => operation(episode, episode.shots[0]!.id, "FAILED"));
    const result = operation(episode, episode.shots[0]!.id, "SUCCEEDED");
    let reads = 0;
    server.use(
      http.get(`${PROJECT}/operations`, ({ request }) => {
        if (!new URL(request.url).searchParams.has("beforeOperationId")) return HttpResponse.json(page);
        return ++reads === 1 ? HttpResponse.error() : HttpResponse.json([result]);
      }),
    );
    open();
    const dialog = await enter(user);
    const retry = await dialog.findByRole("button", { name: "重试读取" });
    expect(dialog.getAllByRole("checkbox")[0]).toBeDisabled();
    await user.click(retry);
    expect(await dialog.findByRole("button", { name: "候选 1" })).toBeEnabled();
    expect(reads).toBe(2);
    expect(requests).toHaveLength(0);
  });

  it("refuses mixed stale input atomically, keeping the batch checked for review", async () => {
    const { user, episode, workspace, open, records, requests } = setup(true);
    for (const shot of episode.shots) {
      const result = operation(episode, shot.id, "SUCCEEDED");
      records.set(result.id, result);
    }
    const edited = {
      ...episode,
      shots: episode.shots.map((shot, index) => (index === 1 ? { ...shot, description: "改稿" } : shot)),
    };
    const onAdopt = vi.fn();
    open({ document: { ...workspace.document, episodes: [edited] }, episode: edited, onAdopt, disabled: true });
    const dialog = await enter(user);
    await dialog.findByRole("button", { name: "候选 1" });
    for (const check of dialog.getAllByRole("checkbox").slice(0, 2)) await user.click(check);
    await user.click(dialog.getByRole("button", { name: "批量采用" }));
    expect(await dialog.findByText(/断线镜头.*候选对应旧输入/)).toBeVisible();
    expect(dialog.getAllByRole("checkbox", { checked: true })).toHaveLength(2);
    expect(onAdopt).not.toHaveBeenCalled();
    expect(requests).toHaveLength(0);
  });

  it("does not apply a late revision lookup after closing the wall", async () => {
    const { user, episode, workspace, open, records } = setup(true);
    const result = { ...operation(episode, episode.shots[0]!.id, "SUCCEEDED"), basisVersion: 1 };
    records.set(result.id, result);
    const { delayed, release } = delayedResponse();
    const read = vi.fn();
    server.use(
      http.get(`${PROJECT}/revisions/1`, async () => {
        read();
        await delayed;
        return HttpResponse.json({ ...workspace, version: 1 });
      }),
    );
    const onAdopt = vi.fn();
    open({ onAdopt });
    const dialog = await enter(user);
    await user.click(await dialog.findByRole("button", { name: "候选 1" }));
    await user.click(dialog.getByRole("button", { name: "批量采用" }));
    await waitFor(() => expect(read).toHaveBeenCalledOnce());
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    release();
    await enter(user);
    await user.keyboard("{Escape}");
    expect(onAdopt).not.toHaveBeenCalled();
  });

  it("allows comparing video candidates in archived projects without review controls", async () => {
    const { user, episode, open, records } = setup(true);
    const result = { ...operation(episode, episode.shots[0]!.id, "SUCCEEDED"), kind: "VIDEO" as const };
    records.set(result.id, result);
    open({ disabled: true }, true);
    const dialog = await enter(user);
    await user.click(dialog.getByRole("radio", { name: "视频" }));
    expect(await dialog.findByLabelText("候选 1")).toHaveAttribute(
      "src",
      `/api/v1/projects/project/assets/${result.resultAssetId}/content`,
    );
    expect(dialog.queryByRole("checkbox")).toBeNull();
    expect(dialog.queryByRole("button", { name: "批量采用" })).toBeNull();
  });

  it("distinguishes duplicate lines by speaker, scene, line and all linked shots across selection, quote and history", async () => {
    const { user, episode, open, records } = setup(true);
    const one = { ...newLine(), text: "等我。", speaker: "小梅" };
    const two = { ...newLine(), text: "等我。", speaker: "周舟" };
    episode.scenes = [
      { ...newScene("车站"), lines: [one] },
      { ...newScene("车内"), lines: [two] },
    ];
    episode.shots[0]!.lineIds = [one.id];
    episode.shots[1]!.lineIds = [one.id];
    episode.shots[2]!.lineIds = [two.id];
    const result = { ...operation(episode, one.id, "SUCCEEDED"), kind: "DUBBING" as const };
    records.set(result.id, result);
    server.use(
      http.get("/api/v1/settings/media-connections", () =>
        HttpResponse.json({
          connections: [
            {
              enabled: true,
              platform: "RUNNINGHUB",
              capabilities: [
                { enabled: true, name: "配音模型", kind: "AUDIO_GENERATION", id: CAPABILITY, capabilityVersion: 3 },
              ],
            },
          ],
          defaults: [],
        }),
      ),
    );
    open();
    await user.click(await screen.findByRole("combobox", { name: "生成类型" }));
    await user.click(await screen.findByRole("option", { name: "配音" }));
    const labels = [
      "第 1 场 · 第 1 句 · 车站 · 小梅 · 镜头 1, 2 · 等我。",
      "第 2 场 · 第 1 句 · 车内 · 周舟 · 镜头 3 · 等我。",
    ];
    for (const name of labels) await user.click(screen.getByRole("checkbox", { name }));
    await user.click(screen.getByRole("button", { name: "检查输入与费用" }));
    await screen.findByRole("button", { name: "确认生成 2 项" });
    expect(Array.from(document.querySelectorAll("summary")).map(item => item.textContent)).toEqual(
      labels.map(name => expect.stringContaining(name)),
    );
    expect(screen.getByText(/车站.*小梅.*镜头 1, 2.*等我。 · 配音/)).toBeVisible();
  });
});
