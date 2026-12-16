import { QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { MemoryRouter, Route, Routes } from "react-router";
import { describe, expect, it } from "vitest";
import { createQueryClient } from "@/app/queryClient";
import { t } from "@/shared/i18n";
import type { CharacterProfile, VideoCompositionCapabilities } from "@/shared/api/client";
import type {
  DramaControl,
  ComicDramaOperation,
  ComicDramaProposalRequest,
  ComicDramaWorkspace,
  SaveComicDramaRequest,
} from "@/shared/api/comicDrama";
import { server } from "@/test/server";
import { selectValue } from "@/test/controls";
import { DEFAULT_SETTINGS } from "./dramaStudio";
import { ComicDramaPage } from "./ComicDramaPage";
import { appearanceBasis } from "./ComicDramaShots";
import { newChapter, newEpisode, newLine, newScene, newShot, useComicDramaDrafts } from "./comicDramaDraft";

const PROJECT = "test-project";
const ADDRESS = `/api/v1/drama-studio/${PROJECT}`;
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

function setup(simulateConflict = false, initial?: ComicDramaWorkspace) {
  useComicDramaDrafts.getState().discard(`admin/${PROJECT}`);
  localStorage.removeItem(`agenvas.drama-studio.location.v1/admin/${PROJECT}`);
  let stored: ComicDramaWorkspace = initial ?? {
    version: 0,
    document: { style: "", narrationVoice: "", chapters: [], episodes: [], references: [] },
  };
  const saves: SaveComicDramaRequest[] = [];
  server.use(
    http.get("/api/v1/auth/me", () => HttpResponse.json({ id: "admin", loginName: "admin", role: "ADMIN" })),
    http.get("/api/v1/drama-studio/video-models", () => HttpResponse.json([])),
    http.get("/api/v1/auth/csrf", () => HttpResponse.json({ headerName: "X-XSRF-TOKEN", token: "test" })),
    http.get(`${ADDRESS}/info`, () =>
      HttpResponse.json({ id: PROJECT, name: "样例项目", status: "ACTIVE", aspectRatio: "PORTRAIT_9_16" }),
    ),
    http.get(`${ADDRESS}/production`, () =>
      HttpResponse.json({
        version: 1,
        stage: "STORY",
        status: "IDLE",
        settings: DEFAULT_SETTINGS,
        basisVersion: 0,
        completed: 0,
        total: 0,
        episodeId: null,
        operationId: null,
        mediaProgress: [],
        mock: false,
        problem: null,
      }),
    ),
    http.get(`/api/v1/projects/${PROJECT}/characters`, () => HttpResponse.json({ characters: [], bindings: [] })),
    http.get(`/api/v1/projects/${PROJECT}/video-compositions/capabilities`, () => HttpResponse.json(LIMITS)),
    http.get(ADDRESS, () => HttpResponse.json(stored)),
    http.post(`${ADDRESS}/sample`, async ({ request }) => {
      const initial = (await request.json()) as SaveComicDramaRequest;
      saves.push(initial);
      stored = { version: 1, document: initial.document };
      return HttpResponse.json(stored);
    }),
    http.put(ADDRESS, async ({ request }) => {
      const latest = (await request.json()) as SaveComicDramaRequest;
      saves.push(latest);
      if (simulateConflict) {
        stored = { version: stored.version + 1, document: { ...stored.document, style: "服务器修改" } };
        return HttpResponse.json(
          { code: "CONFLICT", title: "冲突", detail: "集已修改", retryable: false },
          {
            status: 409,
            headers: { "Content-Type": "application/problem+json" },
          },
        );
      }
      stored = { version: stored.version + 1, document: latest.document };
      return HttpResponse.json(stored);
    }),
    http.get(`${ADDRESS}/operations`, () => HttpResponse.json([])),
    http.get(`/api/v1/projects/${PROJECT}/usage`, () => HttpResponse.json([])),
    http.get(`${ADDRESS}/analysis-progress`, () => HttpResponse.json([])),
    http.get(`/api/v1/projects/${PROJECT}/resources`, () => HttpResponse.json({ items: [], nextCursor: null })),
  );
  function open(url = `/drama-studio/${PROJECT}`, detailed = true) {
    if (detailed) {
      const route = new URL(url, "http://localhost");
      route.searchParams.set("advanced", "1");
      if (!route.searchParams.has("view")) route.searchParams.set("view", "story");
      url = route.pathname + route.search;
    }
    render(
      <QueryClientProvider client={createQueryClient()}>
        <MemoryRouter initialEntries={[url]}>
          <Routes>
            <Route path="/drama-studio/:projectId" element={<ComicDramaPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
  }
  return { user: userEvent.setup(), open, saves };
}

describe("Guided comic production", () => {
  const route = `/drama-studio/${PROJECT}`;
  const base = {
    style: "墨色",
    narrationVoice: "",
    chapters: [newChapter("码头", "旧稿")],
    episodes: [],
    references: [],
  };
  const flow = {
    version: 7,
    stage: "STORY",
    status: "IDLE",
    basisVersion: 4,
    settings: DEFAULT_SETTINGS,
    completed: 0,
    total: 0,
    episodeId: null,
    operationId: null,
    mediaProgress: [],
    mock: false,
    problem: null,
  };

  it("waits for autosave and flushes edits made during that save before starting the next stage", async () => {
    const { user, open } = setup(false, { version: 4, document: base });
    let stored: ComicDramaWorkspace = { version: 4, document: base };
    const writes: SaveComicDramaRequest[] = [];
    const controls: DramaControl[] = [];
    let release: () => void = () => undefined;
    const barrier = new Promise<void>(resolve => {
      release = resolve;
    });
    server.use(
      http.get(ADDRESS, () => HttpResponse.json(stored)),
      http.get(`${ADDRESS}/production`, () => HttpResponse.json(flow)),
      http.put(ADDRESS, async ({ request }) => {
        const body = (await request.json()) as SaveComicDramaRequest;
        writes.push(body);
        if (writes.length === 1) await barrier;
        stored = { version: stored.version + 1, document: body.document };
        return HttpResponse.json(stored);
      }),
      http.post(`${ADDRESS}/production`, async ({ request }) => {
        controls.push((await request.json()) as DramaControl);
        return HttpResponse.json({ ...flow, version: 8, basisVersion: 6, status: "RUNNING", stage: "OUTLINE" });
      }),
    );
    open(route, false);
    const text = await screen.findByRole("textbox", { name: "故事正文" });
    fireEvent.change(text, { target: { value: "第一稿" } });
    await waitFor(() => expect(writes).toHaveLength(1), { timeout: 7500 });
    fireEvent.change(text, { target: { value: "第二稿" } });
    await user.click(screen.getByRole("button", { name: "下一步" }));
    expect(text).toHaveAttribute("readonly");
    expect(controls).toHaveLength(0);
    release();
    await waitFor(() => expect(controls).toHaveLength(1));
    expect(writes.map(body => [body.expectedVersion, body.document.chapters[0]?.text])).toEqual([
      [4, "第一稿"],
      [5, "第二稿"],
    ]);
    expect(controls[0]).toMatchObject({
      expectedProductionVersion: 7,
      expectedVersion: 6,
      stage: "OUTLINE",
      action: "NEXT",
      settings: DEFAULT_SETTINGS,
    });
  }, 12000);

  it("keeps the writer's version visible and never advances after a save conflict", async () => {
    const { user, open, saves } = setup(true, { version: 4, document: base });
    const controls: DramaControl[] = [];
    server.use(
      http.post(`${ADDRESS}/production`, async ({ request }) => {
        controls.push((await request.json()) as DramaControl);
        return HttpResponse.json(flow);
      }),
    );
    open(route, false);
    const input = await screen.findByRole("textbox", { name: "故事正文" });
    fireEvent.change(input, { target: { value: "保留这一份" } });
    await user.click(screen.getByRole("button", { name: "下一步" }));
    await waitFor(() => expect(saves).toHaveLength(1));
    await waitFor(() => expect(screen.getByRole("button", { name: "下一步" })).toBeDisabled());
    expect(input).toHaveValue("保留这一份");
    expect(controls).toHaveLength(0);
  });

  it("applies one actor choice across episodes without flattening other actors' individual takes", async () => {
    const episodes = ["渡口", "离开"].map((title, index) => {
      const lines = [
        { ...newLine(), speaker: "阿岚", text: "开船了。", voice: "old" },
        { ...newLine(), speaker: "老王", text: "等等！", voice: `take${index}` },
      ];
      return { ...newEpisode(title), scenes: [{ ...newScene(), action: "港口", lines }] };
    });
    const { user, open, saves } = setup(false, { version: 4, document: { ...base, episodes } });
    open(route + "?view=script", false);
    await user.click(await screen.findByRole("button", { name: "角色配音" }));
    const choice = await screen.findByRole("combobox", { name: /阿岚/ });
    await selectValue(choice, "voice-zh_male_m191_uranus_bigtts");
    await user.click(screen.getByRole("button", { name: "应用到全剧" }));
    await user.click(screen.getByRole("button", { name: "保存短剧" }));
    await waitFor(() => expect(saves).toHaveLength(1));
    expect(saves[0]?.document.episodes.map(ep => ep.scenes[0]?.lines.map(line => line.voice))).toEqual([
      ["zh_male_m191_uranus_bigtts", "take0"],
      ["zh_male_m191_uranus_bigtts", "take1"],
    ]);
  });

  it("previews a per-role voice and reprices when automatic casting is disabled", async () => {
    const line = { ...newLine(), speaker: "小北", text: "下雪了。" };
    const scene = { ...newScene(), lines: [line] };
    const episode = { ...newEpisode(), scenes: [scene], shots: [{ ...newShot(scene.id), lineIds: [line.id] }] };
    const { open, user, saves } = setup(false, { version: 4, document: { ...base, episodes: [episode] } });
    const requests: boolean[] = [];
    const controls: DramaControl[] = [];
    const waiting = { ...flow, status: "AWAITING_APPROVAL", stage: "MEDIA" };
    server.use(
      http.get(`${ADDRESS}/production`, () => HttpResponse.json(waiting)),
      http.get("/api/v1/settings/media-connections", () =>
        HttpResponse.json({
          connections: [
            {
              id: "mock",
              platform: "MOCK",
              enabled: true,
              capabilities: [
                { id: "voice", adapterId: "MOCK_AUDIO", enabled: true, name: "Seed", kind: "AUDIO_GENERATION" },
              ],
            },
          ],
          defaults: [],
        }),
      ),
      http.post(`${ADDRESS}/production/quote`, async ({ request }) => {
        const { autoCast } = (await request.json()) as { autoCast: boolean };
        requests.push(autoCast);
        return HttpResponse.json({
          token: autoCast ? "suggested" : "plain",
          remaining: 0,
          deferredVideos: 0,
          mock: true,
          items: [
            {
              episodeId: episode.id,
              targetId: line.id,
              kind: "DUBBING",
              mayDuplicate: false,
              mock: true,
              details: { title: "片头", prompt: line.text, priceUnknown: true },
              assignedVoice: autoCast ? "zh_female_xiaohe_uranus_bigtts" : undefined,
            },
          ],
        });
      }),
      http.post(`${ADDRESS}/production`, async ({ request }) => {
        controls.push((await request.json()) as DramaControl);
        return HttpResponse.json({ ...waiting, version: 8, status: "RUNNING" });
      }),
    );
    open(route, false);
    expect(await screen.findByText("小何 2.0")).toBeVisible();
    expect(screen.getByRole("checkbox", { name: "自动分配角色音色" })).toBeChecked();
    await user.click(screen.getByRole("button", { name: "角色配音" }));
    expect(await screen.findByRole("combobox", { name: /小北/ })).toHaveTextContent("小何 2.0");
    await user.click(screen.getByRole("button", { name: "取消" }));
    await user.click(screen.getByRole("checkbox", { name: "自动分配角色音色" }));
    expect(await screen.findByText("未分配的对白将使用模型默认音色。")).toBeVisible();
    expect(requests).toEqual([true, false]);
    expect(saves).toHaveLength(0);
    expect(controls).toHaveLength(0);
    await user.click(screen.getByRole("button", { name: "确认并生成" }));
    await waitFor(() =>
      expect(controls[0]).toMatchObject({
        action: "APPROVE",
        quoteToken: "plain",
        audioCapabilityId: "voice",
        autoCast: false,
      }),
    );
  });

  it("submits no approvals after a failed music import and lets the creator continue in silence", async () => {
    const shot = { ...newShot(null), title: "码头" };
    const episode = { ...newEpisode(), shots: [shot] };
    const { open, user } = setup(false, {
      version: 4,
      document: { ...base, style: t("drama.styleInk"), episodes: [episode] },
    });
    const controls: DramaControl[] = [];
    let reads = 0;
    const waiting = { ...flow, status: "AWAITING_APPROVAL", stage: "MEDIA" };
    server.use(
      http.get(`${ADDRESS}/production`, () => HttpResponse.json(waiting)),
      http.get("/api/v1/settings/media-connections", () => HttpResponse.json({ connections: [], defaults: [] })),
      http.post(`${ADDRESS}/production/quote`, () =>
        HttpResponse.json({
          token: "price",
          remaining: 0,
          deferredVideos: 0,
          mock: true,
          items: [
            {
              episodeId: episode.id,
              targetId: shot.id,
              kind: "KEYFRAME",
              mock: true,
              mayDuplicate: false,
              details: { title: "码头", prompt: "下雨", priceUnknown: true },
            },
          ],
        }),
      ),
      http.get(/silk.*\.mp3/, () => {
        reads++;
        return new HttpResponse(null, { status: 503 });
      }),
      http.post(`${ADDRESS}/production`, async ({ request }) => {
        controls.push((await request.json()) as DramaControl);
        return HttpResponse.json({ ...waiting, version: 8, status: "RUNNING" });
      }),
    );
    open(route, false);
    expect(await screen.findByRole("combobox", { name: "全剧配乐" })).toHaveTextContent("江上清风");
    expect(reads).toBe(0);
    await user.click(screen.getByRole("button", { name: "确认并生成" }));
    expect(await screen.findByText(t("drama.initialMusicError"))).toBeVisible();
    expect(reads).toBe(1);
    expect(controls).toHaveLength(0);
    await selectValue(await screen.findByRole("combobox", { name: "全剧配乐" }), "");
    await user.click(screen.getByRole("button", { name: "确认并生成" }));
    await waitFor(() => expect(controls).toHaveLength(1));
    expect(reads).toBe(1);
    expect(controls[0]).toMatchObject({ action: "APPROVE", quoteToken: "price" });
    expect(controls[0]?.initialMusicVersionId).toBeUndefined();
  });

  it("links the exact over-limit episode to a split preview without submitting any work", async () => {
    const first = { ...newEpisode("抵达"), shots: [newShot(null)] };
    const second = { ...newEpisode("过河"), shots: [newShot(null), newShot(null), newShot(null)] };
    const { open, user, saves } = setup(false, { version: 4, document: { ...base, episodes: [first, second] } });
    server.use(
      http.get(`${ADDRESS}/production`, () =>
        HttpResponse.json({
          ...flow,
          stage: "MEDIA",
          status: "BLOCKED",
          episodeId: second.id,
          problem: "COMIC_DRAMA_SHOT_LIMIT",
        }),
      ),
      http.get(`/api/v1/projects/${PROJECT}/video-compositions/capabilities`, () =>
        HttpResponse.json({ ...LIMITS, maxShots: 2 }),
      ),
      http.get("/api/v1/settings/media-connections", () => HttpResponse.json({ connections: [], defaults: [] })),
    );
    open(route, false);
    expect(await screen.findByText(/第 2 集超过了单集上限.*2 个镜头/)).toBeVisible();
    await user.click(screen.getByRole("button", { name: "调整第 2 集" }));
    await user.click(await screen.findByRole("button", { name: "智能拆集" }));
    const preview = within(await screen.findByRole("dialog", { name: "智能拆集" }));
    expect(preview.getByRole("button", { name: "拆分为草稿" })).toBeEnabled();
    expect(saves).toHaveLength(0);
  });

  it("keeps an uncertain request out of batch approval and shows real charges separately from demos", async () => {
    const first = { ...newShot(null), title: "海岸" };
    const episode = { ...newEpisode(), shots: [first] };
    const { open } = setup(false, { version: 4, document: { ...base, episodes: [episode] } });
    const item = {
      episodeId: episode.id,
      targetId: first.id,
      kind: "KEYFRAME",
      details: { title: "海岸", prompt: "雨落下", priceUnknown: true },
    };
    server.use(
      http.get(`${ADDRESS}/production`, () =>
        HttpResponse.json({ ...flow, status: "AWAITING_APPROVAL", stage: "MEDIA" }),
      ),
      http.get("/api/v1/settings/media-connections", () => HttpResponse.json({ connections: [], defaults: [] })),
      http.post(`${ADDRESS}/production/quote`, () =>
        HttpResponse.json({
          token: "price",
          remaining: 0,
          deferredVideos: 0,
          mock: true,
          items: [
            { ...item, mayDuplicate: false, mock: true },
            {
              ...item,
              targetId: "second",
              mayDuplicate: true,
              mock: false,
              details: {
                title: "灯塔",
                prompt: "灯塔",
                estimatedCost: "1.250000",
                currency: "CNY",
                priceUnknown: false,
              },
            },
          ],
        }),
      ),
    );
    open(route, false);
    expect(await screen.findByText("1.25 CNY")).toBeVisible();
    expect(screen.getByText("演示 · 免费")).toBeVisible();
    expect(screen.queryByText(/项价格未知/)).toBeNull();
    expect(screen.getByRole("button", { name: "确认本批 2 项" })).toBeDisabled();
    expect(screen.queryByRole("button", { name: "先试拍一镜" })).toBeNull();
  });
});

describe("ComicDramaPage", () => {
  it("continues a voice selection opened during autosave from the acknowledged revision", async () => {
    const line = { ...newLine(), text: "原对白" };
    const episode = { ...newEpisode(), scenes: [{ ...newScene(), lines: [line] }] };
    const { open, user } = setup(false, {
      version: 4,
      document: { style: "", narrationVoice: "", chapters: [], episodes: [episode], references: [] },
    });
    const sent: SaveComicDramaRequest[] = [];
    let finish!: () => void;
    const pending = new Promise<void>(resolve => {
      finish = resolve;
    });
    server.use(
      http.get(`/api/v1/projects/${PROJECT}/resources`, () =>
        HttpResponse.json({
          items: [
            {
              versionId: "voice-take",
              versionNo: 1,
              title: "录音片段",
              kind: "AUDIO",
              content: { sourceType: "UPLOAD", assetId: "asset" },
            },
          ],
          nextCursor: null,
        }),
      ),
      http.put(ADDRESS, async ({ request }) => {
        const input = (await request.json()) as SaveComicDramaRequest;
        sent.push(input);
        await pending;
        return HttpResponse.json({ version: input.expectedVersion + 1, document: input.document });
      }),
    );
    open(`/drama-studio/${PROJECT}?view=script`);
    fireEvent.change(await screen.findByDisplayValue("原对白"), { target: { value: "新对白" } });
    await waitFor(() => expect(sent).toHaveLength(1), { timeout: 7500 });
    await user.click(screen.getByRole("button", { name: "选择配音" }));
    const take = await screen.findByRole("button", { name: /录音片段/ });
    finish();
    await waitFor(() => expect(useComicDramaDrafts.getState().drafts[`admin/${PROJECT}`]).toBeUndefined());
    await user.click(take);
    expect(screen.getByDisplayValue("新对白")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "保存短剧" }));
    await waitFor(() => expect(sent).toHaveLength(2));
    expect(sent[1]?.expectedVersion).toBe(5);
    expect(sent[1]?.document.episodes[0]?.scenes[0]?.lines[0]).toMatchObject({
      text: "新对白",
      audioVersionId: "voice-take",
    });
  }, 12000);

  it("reviews the unsaved series and jumps to a precise line, shot or binding without triggering production", async () => {
    const line = { ...newLine(), text: "列车已经开走了。" };
    const scene = { ...newScene("月台"), lines: [{ ...newLine(), text: "门关了。" }, line] };
    const first = newEpisode("序章");
    const second = {
      ...newEpisode("离站"),
      scenes: [newScene("候车室"), scene],
      shots: [
        { ...newShot(null), title: "列车" },
        { ...newShot(scene.id), title: "红色背影" },
      ],
    };
    const { user, open, saves } = setup(false, {
      version: 1,
      document: { style: "", narrationVoice: "", chapters: [], episodes: [first, second], references: [] },
    });
    server.use(
      http.get("/api/v1/settings/media-connections", () => HttpResponse.json({ connections: [], defaults: [] })),
      http.get(`/api/v1/projects/${PROJECT}/video-compositions/capabilities`, () =>
        HttpResponse.json({ ...LIMITS, maxShots: 1 }),
      ),
    );
    open();
    const content = await screen.findByRole("textbox", { name: "分集大纲" });
    fireEvent.change(content, { target: { value: "未保存的序章" } });
    const review = async () => {
      await user.click(screen.getByRole("button", { name: "制作总览" }));
      return within(await screen.findByRole("dialog", { name: "制作总览" }));
    };
    let dialog = await review();
    expect(dialog.getByText(/共 2 集，2 集有待办.*含未保存改动/)).toBeVisible();
    await user.click(await dialog.findByRole("button", { name: /离站.*超出合成限制/ }));
    expect(dialog.getByText(/预计 10 秒/)).toBeVisible();
    await user.click(dialog.getByRole("button", { name: /缺少配音.*列车已经/ }));
    const dialogue = await screen.findByDisplayValue(line.text);
    await waitFor(() => expect(dialogue).toHaveFocus());
    expect(screen.getByRole("button", { name: "2. 月台" })).toHaveAttribute("aria-pressed", "true");
    dialog = await review();
    await user.click(dialog.getByRole("button", { name: /台词未关联镜头.*列车已经/ }));
    await waitFor(() => expect(document.getElementById(`comic-line-${line.id}`)).toHaveFocus());
    expect(await screen.findByText(/镜头 2 \/ 1.*镜头超出 1 个/)).toBeVisible();
    expect(screen.getByRole("textbox", { name: "标题" })).toHaveValue("红色背影");
    await selectValue(screen.getByRole("combobox", { name: "筛选镜头" }), "READY");
    dialog = await review();
    await user.click(dialog.getByRole("button", { name: /缺少视频.*红色背影/ }));
    expect(await screen.findByRole("textbox", { name: "标题" })).toHaveValue("红色背影");
    expect(useComicDramaDrafts.getState().drafts[`admin/${PROJECT}`]?.document.episodes[0]?.outline).toBe(
      "未保存的序章",
    );
    expect(saves).toHaveLength(0);
  });

  it("shows a newly adopted result in the shot before saving without rescanning on text edits", async () => {
    const shot = { ...newShot(null), title: "到站" };
    const episode = { ...newEpisode("第一集"), shots: [shot] };
    const { user, open, saves } = setup(false, {
      version: 4,
      document: { style: "", narrationVoice: "", chapters: [], episodes: [episode], references: [] },
    });
    let reads = 0;
    server.use(
      http.get("/api/v1/settings/media-connections", () => HttpResponse.json({ connections: [], defaults: [] })),
      http.get(`${ADDRESS}/operations`, ({ request }) => {
        const params = new URL(request.url).searchParams;
        if (params.has("kind") || !params.has("episodeId")) return HttpResponse.json([]);
        return HttpResponse.json([
          {
            id: "operation",
            kind: "KEYFRAME",
            episodeId: episode.id,
            targetId: shot.id,
            basisVersion: 4,
            taskId: "generated",
            status: "SUCCEEDED",
            errorCode: null,
            resultVersionId: "image-v1",
            resultAssetId: "asset-1",
            createdAt: "2026-12-12T00:00:00Z",
          },
        ]);
      }),
      http.get(`/api/v1/projects/${PROJECT}/resources`, () => {
        reads++;
        return HttpResponse.json({
          items: [
            {
              versionId: "image-v1",
              versionNo: 1,
              kind: "IMAGE",
              title: "列车进站",
              content: { assetId: "asset-1" },
            },
          ],
          nextCursor: null,
        });
      }),
    );
    open(`/drama-studio/${PROJECT}?view=shots`);
    await user.click(await screen.findByRole("button", { name: "采用结果" }));
    expect(await screen.findByRole("img", { name: "列车进站" })).toBeVisible();
    await user.type(screen.getByRole("textbox", { name: "标题" }), "画面");
    expect(reads).toBe(1);
    expect(saves).toHaveLength(0);
  });

  it("lets archived projects inspect, preview and download saved work while disabling authoring and task mutations", async () => {
    const chapter = newChapter("已保存章节", "已经保存的故事。");
    const scene = newScene("站台");
    const shot = { ...newShot(scene.id), title: "原镜头", videoVersionId: "picture-version" };
    const basis = { ...newEpisode("已归档的第一集"), scenes: [scene] };
    const episode: ComicDramaWorkspace["document"]["episodes"][number] = {
      ...basis,
      sources: [{ chapterId: chapter.id, chapterVersion: chapter.version, start: 0, end: chapter.text.length }],
      shots: [{ ...shot, videoAppearanceBasis: appearanceBasis(shot, basis, "") }],
      edit: {
        clips: [
          {
            shotId: shot.id,
            kind: "VIDEO",
            versionId: shot.videoVersionId,
            startMs: 0,
            durationMs: 5000,
            keepAudio: false,
          },
        ],
        musicVersionId: null,
        musicVolume: 0.2,
        captions: [{ id: "caption", text: "已保存字幕", startMs: 300, endMs: 1200 }],
      },
    };
    const snapshot: ComicDramaWorkspace = {
      version: 4,
      document: { style: "", narrationVoice: "", chapters: [chapter], episodes: [episode], references: [] },
    };
    const { user, open, saves } = setup(false, snapshot);
    useComicDramaDrafts.getState().change(`admin/${PROJECT}`, snapshot, document => ({
      ...document,
      chapters: [{ ...chapter, text: "未保存的草稿" }],
    }));
    const exported: ComicDramaOperation = {
      id: "export-op",
      taskId: "export-task",
      kind: "EXPORT",
      episodeId: episode.id,
      targetId: null,
      basisVersion: snapshot.version,
      status: "SUCCEEDED",
      errorCode: null,
      resultVersionId: "video-version",
      resultAssetId: "archived-mp4",
      createdAt: "2026-12-12T00:00:00Z",
    };
    const blocked: ComicDramaOperation = {
      ...exported,
      id: "blocked",
      taskId: "blocked-task",
      kind: "KEYFRAME",
      targetId: shot.id,
      status: "BLOCKED",
      errorCode: "TASK_POLL_BLOCKED",
      resultVersionId: null,
      resultAssetId: null,
      pollRecoveryVersion: 3,
    };
    let previews = 0;
    server.use(
      http.get(`${ADDRESS}/info`, () =>
        HttpResponse.json({ id: PROJECT, name: "归档项目", status: "ARCHIVED", aspectRatio: "PORTRAIT_9_16" }),
      ),
      http.get("/api/v1/settings/media-connections", () => HttpResponse.json({ connections: [], defaults: [] })),
      http.get(`/api/v1/projects/${PROJECT}/resources`, () =>
        HttpResponse.json({
          items: [
            {
              kind: "VIDEO",
              title: shot.title,
              versionId: shot.videoVersionId,
              versionNo: 1,
              content: { sourceType: "UPLOAD", assetId: "picture-asset" },
            },
          ],
          nextCursor: null,
        }),
      ),
      http.get(`${ADDRESS}/operations`, ({ request }) => {
        const params = new URL(request.url).searchParams;
        if (params.get("kind") === "EXPORT") return HttpResponse.json([exported]);
        if (params.has("kind") || params.has("activeOnly") || !params.has("episodeId")) return HttpResponse.json([]);
        return HttpResponse.json([
          blocked,
          { ...blocked, id: "queued", taskId: "queued-task", status: "READY", pollRecoveryVersion: null },
          {
            ...blocked,
            id: "candidate",
            taskId: "candidate-task",
            status: "SUCCEEDED",
            pollRecoveryVersion: null,
            resultVersionId: shot.videoVersionId,
            resultAssetId: "picture-asset",
          },
        ]);
      }),
      http.get(`${ADDRESS}/revisions`, () =>
        HttpResponse.json([{ version: snapshot.version, createdAt: exported.createdAt }]),
      ),
      http.get(`${ADDRESS}/revisions/${snapshot.version}`, () => HttpResponse.json(snapshot)),
      http.post(`/api/v1/projects/${PROJECT}/video-compositions/preview`, () => {
        previews += 1;
        return HttpResponse.json({
          durationMs: 5000,
          frames: 150,
          fontFamily: "Sans",
          shots: [{ videoVersionId: shot.videoVersionId, timelineStartMs: 0, durationMs: 5000, lines: [] }],
        });
      }),
      http.get(`/api/v1/projects/${PROJECT}/tasks/${exported.taskId}`, () =>
        HttpResponse.json({
          status: "SUCCEEDED",
          output: { artifactId: "archive", artifactVersionId: exported.resultVersionId },
        }),
      ),
      http.get(`/api/v1/projects/${PROJECT}/artifacts/archive/versions`, () =>
        HttpResponse.json({
          items: [
            {
              id: exported.resultVersionId,
              content: {
                sourceTaskId: exported.taskId,
                assetId: exported.resultAssetId,
                parameters: { videoComposition: { durationMs: 5000, subtitles: episode.edit!.captions } },
              },
            },
          ],
        }),
      ),
    );
    open(`/drama-studio/${PROJECT}?view=story`);
    const chapterEditor = within(await screen.findByRole("region", { name: "章节" }));
    const story = chapterEditor.getByRole("textbox", { name: "故事正文" });
    expect(story).toHaveAttribute("readonly");
    expect(story).toHaveValue(chapter.text);
    expect(screen.queryByRole("button", { name: "保存短剧" })).toBeNull();
    expect(screen.getByRole("button", { name: "生成候选" })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "保存历史" }));
    let dialog = await screen.findByRole("dialog", { name: "保存历史" });
    await user.click(await within(dialog).findByRole("button", { name: /^v4 ·/ }));
    dialog = await screen.findByRole("dialog", { name: /比较保存版本/ });
    expect(within(dialog).getAllByText(/已经保存的故事/)).toHaveLength(2);
    await user.click(within(dialog).getByRole("button", { name: "取消" }));

    await user.click(screen.getByRole("button", { name: "进入单集剧本" }));
    expect(await screen.findByRole("button", { name: "导入已有剧本" })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "原文引用" }));
    dialog = await screen.findByRole("dialog", { name: "原文引用" });
    expect(within(dialog).getByText(chapter.text)).toBeVisible();
    await user.click(within(dialog).getByRole("button", { name: "关闭" }));
    await user.click(screen.getByRole("button", { name: "进入分镜" }));
    expect(screen.queryByRole("button", { name: "从项目分镜导入" })).toBeNull();
    expect(await screen.findByRole("button", { name: "继续核对原任务" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "取消" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "采用结果" })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "预览候选" }));
    const media = within(screen.getByRole("region", { name: "镜头生产" }));
    expect(media.getByRole("img")).toBeVisible();

    await user.click(screen.getByRole("button", { name: "进入成片" }));
    await user.click(await screen.findByRole("button", { name: "播放完整成片" }));
    await user.click(screen.getByRole("button", { name: "暂停成片预览" }));
    await waitFor(() => expect(previews).toBeGreaterThan(0));
    expect(screen.getByRole("textbox", { name: "字幕文本" })).toHaveAttribute("readonly");
    expect(screen.getByRole("button", { name: "导出 MP4" })).toBeDisabled();
    expect(await screen.findByRole("link", { name: "下载原视频" })).toHaveAttribute("download", "EP01_v04.mp4");
    await user.click(screen.getByRole("button", { name: "读取成片字幕" }));
    expect(await screen.findByRole("button", { name: "下载成片 SRT" })).toBeEnabled();
    expect(saves).toHaveLength(0);
  });

  it("pins a replacement character look only in the selected shots and saves the series preferences", async () => {
    const previous = { characterId: "traveler", characterVersion: 1, lookId: "coat" };
    const first = { ...newEpisode("抵达"), shots: [{ ...newShot(null), title: "站台", characterLooks: [previous] }] };
    const second = { ...newEpisode("重逢"), shots: [{ ...newShot(null), title: "车厢", characterLooks: [previous] }] };
    const profile: CharacterProfile = {
      id: previous.characterId,
      projectId: PROJECT,
      version: 2,
      archived: false,
      createdAt: "2026-12-12T00:00:00Z",
      updatedAt: "2026-12-12T00:00:00Z",
      content: {
        name: "旅人",
        description: "",
        voice: null,
        looks: [
          {
            id: "raincoat",
            name: "雨衣",
            clothing: "",
            description: "",
            expression: "",
            views: [{ versionId: "raincoat-ref", purpose: "正面", description: "" }],
          },
        ],
      },
    };
    const { user, open, saves } = setup(false, {
      version: 5,
      document: { style: "线稿", narrationVoice: "", chapters: [], episodes: [first, second], references: [] },
    });
    server.use(
      http.get(`/api/v1/projects/${PROJECT}/characters`, () =>
        HttpResponse.json({ characters: [profile], bindings: [] }),
      ),
      http.get(`/api/v1/projects/${PROJECT}/characters/traveler/revisions/1`, () =>
        HttpResponse.json({
          ...profile,
          version: 1,
          content: { ...profile.content, looks: [{ ...profile.content.looks[0], id: "coat", name: "大衣" }] },
        }),
      ),
      http.get(`/api/v1/projects/${PROJECT}/artifacts`, () => HttpResponse.json({ items: [] })),
      http.get(`/api/v1/projects/${PROJECT}/canvas`, () => HttpResponse.json({ items: [] })),
    );
    open(`/drama-studio/${PROJECT}?view=references`);
    await user.type(await screen.findByRole("textbox", { name: "全剧叙事偏好" }), "最后一镜再揭晓身份");
    await user.click(await screen.findByRole("button", { name: "更换镜头造型" }));
    const dialog = await screen.findByRole("dialog", { name: "更换镜头造型 · 旅人" });
    await user.click(within(dialog).getByRole("combobox", { name: "选择造型" }));
    await user.click(await screen.findByRole("option", { name: "雨衣" }));
    const keepOld = within(dialog).getByRole("checkbox", { name: /重逢 · 车厢/ });
    expect(keepOld).not.toBeChecked();
    await user.click(within(dialog).getByRole("checkbox", { name: /抵达 · 站台/ }));
    await user.click(within(dialog).getByRole("button", { name: "更换参考并更新所选镜头" }));
    expect(saves).toHaveLength(0);
    await user.click(screen.getByRole("button", { name: "保存短剧" }));
    await waitFor(() => expect(saves).toHaveLength(1));
    expect(saves[0]?.document.narrativePreference).toBe("最后一镜再揭晓身份");
    expect(saves[0]?.document.episodes[0]?.shots[0]?.characterLooks).toEqual([
      { characterId: "traveler", characterVersion: 2, lookId: "raincoat" },
    ]);
    expect(saves[0]?.document.episodes[1]).toEqual(second);
  });

  it("saves two episodes, restores the first script after reload, and changes one line", async () => {
    const { user, open, saves } = setup();
    open();
    await user.click(await screen.findByRole("button", { name: /打开示例/ }));
    await screen.findByRole("button", { name: "进入单集剧本" });
    const saved = saves[0];
    expect(saved?.document.chapters).toHaveLength(2);
    expect(saved?.document.episodes.map(episode => episode.shots.length)).toEqual([6, 6]);
    expect(saved?.document.episodes[0]?.sources[0]?.chapterId).toBe(saved?.document.chapters[0]?.id);
    const episodeId = saved?.document.episodes[0]?.id;
    cleanup();
    open(`/drama-studio/${PROJECT}?view=script&episode=${episodeId}`);
    const twoLines = await screen.findAllByRole("textbox", { name: "台词文字" });
    expect(twoLines[1]).toHaveValue("十三号，收到请回答。");
    if (!twoLines[1]) throw new Error("Second line unavailable");
    await user.clear(twoLines[1]);
    await user.type(twoLines[1], "十三号，你能听见我吗？");
    await user.click(screen.getByRole("button", { name: "保存短剧" }));
    await screen.findByText("已保存", { selector: ".comic-drama-save-state > span" });
    expect(saves[1]?.expectedVersion).toBe(1);
    expect(saves[1]?.document.episodes[0]?.scenes[0]?.lines[1]?.text).toBe("十三号，你能听见我吗？");
    expect(saves[1]?.document.episodes[1]).toEqual(saved?.document.episodes[1]);
  });

  it("merges independent episode edits into a draft, then saves against the reviewed server version", async () => {
    const first = newEpisode("来信");
    const second = newEpisode("归来");
    const document = { style: "", narrationVoice: "", chapters: [], episodes: [first, second], references: [] };
    const { user, open } = setup(false, { version: 7, document });
    const saves: SaveComicDramaRequest[] = [];
    const secondCut = { ...second, scenes: [newScene("新的另一集场次")] };
    let latest = { version: 7, document };
    server.use(
      http.get(ADDRESS, () => HttpResponse.json(latest)),
      http.put(ADDRESS, async ({ request }) => {
        const save = (await request.json()) as SaveComicDramaRequest;
        saves.push(save);
        if (saves.length === 1) {
          latest = { version: 8, document: { ...document, episodes: [first, secondCut] } };
          return HttpResponse.json(
            { code: "CONFLICT", title: "冲突", detail: "集已修改", retryable: false },
            {
              status: 409,
              headers: { "Content-Type": "application/problem+json" },
            },
          );
        }
        return HttpResponse.json({ version: 9, document: save.document });
      }),
    );
    open();
    fireEvent.change(await screen.findByRole("textbox", { name: "分集大纲" }), { target: { value: "新线索" } });
    await user.click(screen.getByRole("button", { name: "保存短剧" }));
    await user.click(await screen.findByRole("button", { name: "比较保存版本" }));
    const dialog = within(await screen.findByRole("dialog", { name: "比较保存版本 · v8" }));
    expect(dialog.getByText(/保留本地修改的剧集.*来信/)).toBeVisible();
    expect(dialog.getByText(/保留服务器修改的剧集.*归来/)).toBeVisible();
    await user.click(dialog.getByRole("button", { name: "合并到草稿" }));
    expect(saves).toHaveLength(1);
    expect(screen.getByRole("textbox", { name: "分集大纲" })).toHaveValue("新线索");
    await user.click(screen.getByRole("button", { name: "保存短剧" }));
    await screen.findByText("已保存", { selector: ".comic-drama-save-state > span" });
    expect(saves[1]).toEqual({
      expectedVersion: 8,
      document: { ...document, episodes: [{ ...first, outline: "新线索" }, secondCut] },
    });
  });

  it("retains the proposed draft after a conflict and opens an explicit comparison", async () => {
    const { user, open } = setup(true);
    open();
    await user.click(await screen.findByRole("button", { name: /打开示例/ }));
    await screen.findByRole("button", { name: "进入单集剧本" });
    await user.type(screen.getByRole("textbox", { name: "分集大纲" }), "我调整了这集");
    await user.click(screen.getByRole("button", { name: "保存短剧" }));
    await user.click(await screen.findByRole("button", { name: "比较保存版本" }));
    const comparison = await screen.findByRole("dialog", { name: "比较保存版本 · v2" });
    expect(within(comparison).getByText(/服务器修改/)).toBeInTheDocument();
    expect(within(comparison).getByText(/我调整了这集/)).toBeInTheDocument();
    expect(within(comparison).queryByRole("button", { name: "合并到草稿" })).toBeNull();
    await user.click(within(comparison).getByRole("button", { name: "取消" }));
    expect(screen.getByRole("button", { name: "保存短剧" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "进入单集剧本" })).toBeEnabled();
  });

  it("only appends a pasted script after preview and confirmation", async () => {
    const { user, open, saves } = setup();
    open();
    await user.click(await screen.findByRole("button", { name: /打开示例/ }));
    await user.click(await screen.findByRole("button", { name: "进入单集剧本" }));
    await user.click(await screen.findByRole("button", { name: "导入已有剧本" }));
    const dialog = await screen.findByRole("dialog", { name: "导入已有剧本" });
    await user.type(within(dialog).getByRole("textbox", { name: "剧本" }), "第二场：路口{Enter}旁白：路灯亮了。");
    expect(within(dialog).getByRole("button", { name: "确认并追加场次" })).toBeDisabled();
    await user.click(within(dialog).getByRole("button", { name: "校验并预览" }));
    expect(saves).toHaveLength(1);
    await user.click(within(dialog).getByRole("button", { name: "确认并追加场次" }));
    await user.click(screen.getByRole("button", { name: "保存短剧" }));
    await screen.findByText("已保存", { selector: ".comic-drama-save-state > span" });
    expect(saves[1]?.document.episodes[0]?.scenes[0]).toEqual(saves[0]?.document.episodes[0]?.scenes[0]);
    expect(saves[1]?.document.episodes[0]?.scenes[1]).toMatchObject({
      title: "第二场：路口",
      lines: [{ kind: "NARRATION", text: "路灯亮了。" }],
    });
  });

  it("shares chapter progress between the directory and a single-chapter outline, with retry and draft state", async () => {
    const chapter = { ...newChapter("唯一章节", "一二三四五六"), version: 2 };
    const { user, open } = setup(false, {
      version: 3,
      document: { style: "", narrationVoice: "", chapters: [chapter], episodes: [newEpisode()], references: [] },
    });
    let reads = 0;
    server.use(
      http.get(`${ADDRESS}/analysis-progress`, () => {
        reads += 1;
        if (reads === 1) return new HttpResponse(null, { status: 503 });
        return HttpResponse.json([
          { chapterId: chapter.id, chapterVersion: 2, status: "PARTIAL", coveredUnits: 2, totalUnits: 6 },
        ]);
      }),
    );
    open(`/drama-studio/${PROJECT}?view=story`);
    expect(await screen.findByText("无法读取章节分析进度")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "重试读取" }));
    const outline = within(screen.getByRole("region", { name: "AI 创作候选" }));
    const directory = within(screen.getByRole("region", { name: "原文章节" }));
    expect(outline.getByText(chapter.title)).toBeVisible();
    expect(await outline.findByText("已分析 2 / 6")).toBeVisible();
    expect(directory.getByText("已分析 2 / 6")).toBeVisible();
    expect(reads).toBe(2);

    const editor = within(screen.getByRole("region", { name: "章节" }));
    await user.type(editor.getByRole("textbox", { name: "故事正文" }), "改");
    expect(outline.getByText("未保存")).toBeVisible();
    expect(directory.getByText("未保存")).toBeVisible();
    expect(outline.queryByText("已分析 2 / 6")).toBeNull();
    expect(directory.queryByText("已分析 2 / 6")).toBeNull();
    expect(reads).toBe(2);
  });

  it("shows progress only for the matching saved chapter version", async () => {
    const updated = { ...newChapter("新版章节", "正文"), version: 2 };
    const untouched = newChapter("未分析章节", "新的正文");
    const { open } = setup(false, {
      version: 3,
      document: { style: "", narrationVoice: "", chapters: [updated, untouched], episodes: [], references: [] },
    });
    server.use(
      http.get(`${ADDRESS}/analysis-progress`, () =>
        HttpResponse.json([
          { chapterId: updated.id, chapterVersion: 1, status: "COMPLETE", coveredUnits: 2, totalUnits: 2 },
          { chapterId: untouched.id, chapterVersion: 1, status: "UNANALYZED", coveredUnits: 0, totalUnits: 4 },
        ]),
      ),
    );
    open(`/drama-studio/${PROJECT}?view=story`);
    const outline = within(await screen.findByRole("region", { name: "AI 创作候选" }));
    expect(await outline.findByText("未分析")).toBeVisible();
    expect(outline.queryByText("分析完成")).toBeNull();
    const directory = within(screen.getByRole("region", { name: "原文章节" }));
    expect(directory.getByText("未分析")).toBeVisible();
    expect(directory.queryByText("分析完成")).toBeNull();
  });

  it("shows the exact episode citations from the active scene and shot while the chapter has local edits", async () => {
    const historical = newChapter("历史章节", "序言🙂原文台词其余");
    const latest = { ...historical, version: 2, title: "最新章节", text: "本集保存正文。下一集另用" };
    const scene = newScene("公园");
    const shot = { ...newShot(scene.id), title: "转身镜头" };
    const episode = {
      ...newEpisode("第一集"),
      sources: [
        { chapterId: historical.id, chapterVersion: 1, start: 4, end: 8 },
        { chapterId: historical.id, chapterVersion: 2, start: 0, end: 6 },
      ],
      scenes: [scene],
      shots: [shot],
    };
    const second = {
      ...newEpisode("第二集"),
      sources: [{ chapterId: historical.id, chapterVersion: 2, start: 7, end: latest.text.length }],
    };
    const { user, open, saves } = setup(false, {
      version: 5,
      document: { style: "", narrationVoice: "", chapters: [latest], episodes: [episode, second], references: [] },
    });
    server.use(
      http.get(`${ADDRESS}/chapters/${historical.id}/revisions/1`, () => HttpResponse.json(historical)),
      http.get("/api/v1/settings/media-connections", () => HttpResponse.json({ connections: [], defaults: [] })),
    );
    open(`/drama-studio/${PROJECT}?view=story&episode=${episode.id}&scene=${scene.id}&shot=${shot.id}`);
    const chapterEditor = await screen.findByRole("region", { name: "章节" });
    const text = within(chapterEditor).getByRole("textbox", { name: "故事正文" });
    await user.clear(text);
    await user.type(text, "这是尚未保存的新章内容");

    for (const [tab, panel, title] of [
      ["剧本", "场次", scene.title],
      ["分镜", "镜头", shot.title],
    ] as const) {
      await user.click(screen.getByRole("tab", { name: tab }));
      const editor = await screen.findByRole("region", { name: panel });
      expect(within(editor).getByRole("textbox", { name: "标题" })).toHaveValue(title);
      await user.click(within(editor).getByRole("button", { name: "原文引用" }));
      const sourceView = await screen.findByRole("dialog", { name: "原文引用" });
      expect(within(sourceView).getByText(episode.title)).toBeVisible();
      expect(await within(sourceView).findByText("原文台词", { selector: "blockquote" })).toBeVisible();
      expect(within(sourceView).getByText("历史章节 · v1 · 5–8")).toBeVisible();
      expect(within(sourceView).getByText("本集保存正文", { selector: "blockquote" })).toBeVisible();
      expect(sourceView.querySelectorAll("blockquote")).toHaveLength(2);
      await user.click(within(sourceView).getByRole("button", { name: "关闭" }));
    }
    expect(saves).toHaveLength(0);
  });

  it("uses the filtered shot for generation defaults and opens its exact edit placeholder", async () => {
    const firstScene = newScene("白天");
    const secondScene = newScene("深夜");
    const placed = { ...newShot(firstScene.id), title: "白天近镜", videoVersionId: "placed-version" };
    const missing = { ...newShot(secondScene.id), title: "深夜远镜" };
    const episode = {
      ...newEpisode("第一集"),
      scenes: [firstScene, secondScene],
      shots: [placed, missing],
      edit: {
        clips: [
          {
            shotId: placed.id,
            kind: "VIDEO" as const,
            versionId: placed.videoVersionId,
            startMs: 0,
            durationMs: 5000,
            keepAudio: false,
          },
        ],
        musicVersionId: null,
        musicVolume: 0.2,
        captions: [],
      },
    };
    const { user, open } = setup(false, {
      version: 4,
      document: { style: "", narrationVoice: "", chapters: [], episodes: [episode], references: [] },
    });
    server.use(
      http.get("/api/v1/settings/media-connections", () => HttpResponse.json({ connections: [], defaults: [] })),
      http.post(`/api/v1/projects/${PROJECT}/video-compositions/preview`, () =>
        HttpResponse.json({ durationMs: 5000, frames: 150, fontFamily: "Sans", shots: [] }),
      ),
    );
    open(`/drama-studio/${PROJECT}?view=shots&episode=${episode.id}&scene=${firstScene.id}&shot=${placed.id}`);
    const board = within(await screen.findByRole("region", { name: "分镜" }));
    const media = within(screen.getByRole("region", { name: "镜头生产" }));
    const firstTarget = media.getByRole("checkbox", { name: placed.title });
    const secondTarget = media.getByRole("checkbox", { name: missing.title });
    expect(firstTarget).toBeChecked();
    async function filter(scene: string) {
      await user.click(board.getByRole("combobox", { name: "场次" }));
      await user.click(await screen.findByRole("option", { name: scene }));
    }
    await filter(secondScene.title);
    expect(secondTarget).toBeChecked();
    expect(firstTarget).not.toBeChecked();
    await user.click(firstTarget);
    await filter(firstScene.title);
    expect(firstTarget).toBeChecked();
    expect(secondTarget).toBeChecked();
    await filter(secondScene.title);

    await user.click(screen.getByRole("button", { name: "进入成片" }));
    const preview = within(await screen.findByRole("region", { name: "完整成片预览" }));
    expect(preview.getByRole("slider", { name: "成片预览进度" })).toHaveValue("5000");
    expect(preview.getByRole("button", { name: new RegExp(`^${missing.title} ·`) })).toBeVisible();
    expect(
      within(screen.getByRole("region", { name: "片段设置" })).getByRole("button", { name: placed.title }),
    ).toHaveAttribute("aria-pressed", "false");

    await user.click(screen.getByRole("tab", { name: "剧本" }));
    const script = within(await screen.findByRole("region", { name: "场次" }));
    expect(script.getByRole("textbox", { name: "标题" })).toHaveValue(firstScene.title);
  });

  it("compares the pinned historical chapter excerpt and upgrades only the chosen citation", async () => {
    const historical = newChapter("原章", "旧版甲乙丙");
    const latest = { ...historical, version: 2, text: "新稿🙂保留场次后文" };
    const firstCitation = { chapterId: historical.id, chapterVersion: 1, start: 2, end: 4 };
    const secondCitation = { ...firstCitation, start: 4, end: 5 };
    const first = { ...newEpisode("受影响的第一集"), sources: [firstCitation, secondCitation] };
    const second = { ...newEpisode("受影响的第二集"), sources: [firstCitation] };
    const { user, open, saves } = setup(false, {
      version: 3,
      document: { style: "", narrationVoice: "", chapters: [latest], episodes: [first, second], references: [] },
    });
    server.use(http.get(`${ADDRESS}/chapters/${historical.id}/revisions/1`, () => HttpResponse.json(historical)));
    open(`/drama-studio/${PROJECT}?view=story&episode=${first.id}`);
    const affected = await screen.findByText("以下剧集仍引用旧版原文（当前 v2）");
    const notice = affected.closest("[data-slot=alert]");
    if (!(notice instanceof HTMLElement)) throw new Error("Affected episode notice unavailable");
    expect(within(notice).getByRole("button", { name: first.title })).toBeInTheDocument();
    expect(within(notice).getByRole("button", { name: second.title })).toBeInTheDocument();
    let upgrade = screen.getAllByRole("button", { name: "对比并更新原文引用" })[0];
    if (!upgrade) throw new Error("Upgrade action unavailable");
    await user.click(upgrade);
    let dialog = await screen.findByRole("dialog", { name: "对比并更新原文引用" });
    expect(await within(dialog).findByText("甲乙", { selector: "pre" })).toBeInTheDocument();
    expect(within(dialog).getByRole("textbox", { name: "新版原文 v2" })).toHaveValue(latest.text);
    expect(within(dialog).getByRole("button", { name: "更新此引用" })).toBeDisabled();
    await user.click(within(dialog).getByRole("button", { name: "选用整章" }));
    await user.click(within(dialog).getByRole("button", { name: "取消" }));
    expect(screen.queryByRole("button", { name: "保存短剧" })).toBeNull();
    expect(saves).toHaveLength(0);

    upgrade = screen.getAllByRole("button", { name: "对比并更新原文引用" })[0];
    if (!upgrade) throw new Error("Upgrade action unavailable after cancel");
    await user.click(upgrade);
    dialog = await screen.findByRole("dialog", { name: "对比并更新原文引用" });
    const body = within(dialog).getByRole<HTMLTextAreaElement>("textbox", { name: "新版原文 v2" });
    await user.click(body);
    body.setSelectionRange(2, 3);
    fireEvent.select(body);
    expect(within(dialog).getByRole("button", { name: "更新此引用" })).toBeDisabled();
    body.setSelectionRange(4, 8);
    fireEvent.select(body);
    expect(within(dialog).getByText("保留场次", { selector: "pre" })).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "更新此引用" }));
    expect(saves).toHaveLength(0);
    await user.click(screen.getByRole("button", { name: "保存短剧" }));
    await screen.findByText("已保存", { selector: ".comic-drama-save-state > span" });
    expect(saves[0]?.expectedVersion).toBe(3);
    expect(saves[0]?.document.episodes[0]?.sources).toEqual([
      { ...firstCitation, chapterVersion: 2, start: 4, end: 8 },
      secondCitation,
    ]);
    expect(saves[0]?.document.episodes[1]).toEqual(second);
  });

  it("resumes only the selected excerpt from a removed chapter revision after explicit analysis", async () => {
    const historical = newChapter("已移除的章节", "序言🙂目标片段AＢ其余");
    const source = { chapterId: historical.id, chapterVersion: historical.version, start: 4, end: 10 };
    const episode = { ...newEpisode("保留历史引用的剧集"), sources: [source] };
    const { user, open, saves } = setup(false, {
      version: 5,
      document: { style: "", narrationVoice: "", chapters: [], episodes: [episode], references: [] },
    });
    const readScopes: URLSearchParams[] = [];
    const proposals: ComicDramaProposalRequest[] = [];
    const partial: ComicDramaOperation = {
      id: "old-fragment",
      kind: "ANALYSIS",
      episodeId: null,
      targetId: historical.id,
      basisVersion: 2,
      taskId: "old-task",
      status: "SUCCEEDED",
      errorCode: null,
      resultVersionId: "old-result",
      resultAssetId: null,
      createdAt: "2026-12-12T00:00:00Z",
      chapterVersion: 1,
      rangeStart: 4,
      rangeEnd: 7,
      analysisUsable: true,
    };
    server.use(
      http.get(`${ADDRESS}/chapters/${historical.id}/revisions/1`, () => HttpResponse.json(historical)),
      http.get(`${ADDRESS}/operations`, ({ request }) => {
        const query = new URL(request.url).searchParams;
        if (query.get("kind") !== "ANALYSIS") return HttpResponse.json([]);
        readScopes.push(query);
        return HttpResponse.json([partial, { ...partial, id: "unrelated-revision", chapterVersion: 2, rangeEnd: 10 }]);
      }),
      http.post(`${ADDRESS}/proposals`, async ({ request }) => {
        proposals.push((await request.json()) as ComicDramaProposalRequest);
        return HttpResponse.json({
          ...partial,
          id: "continued-fragment",
          rangeStart: 7,
          rangeEnd: 10,
          status: "READY",
          analysisUsable: false,
        });
      }),
    );
    open(`/drama-studio/${PROJECT}?view=story&episode=${episode.id}`);
    await user.click(await screen.findByRole("button", { name: "分析此引用范围" }));
    const run = await screen.findByRole("button", { name: "接着分析" });
    expect(screen.getByText("目标片段AＢ", { selector: "blockquote.comic-drama-source-preview" })).toBeInTheDocument();
    expect(proposals).toHaveLength(0);
    expect(
      readScopes.some(
        params =>
          params.get("targetId") === historical.id &&
          params.get("chapterVersion") === "1" &&
          params.get("rangeStart") === "4" &&
          params.get("rangeEnd") === "10",
      ),
    ).toBe(true);
    await waitFor(() => expect(run).toBeEnabled());
    await user.click(run);
    await waitFor(() =>
      expect(proposals[0]).toEqual({
        expectedVersion: 5,
        kind: "ANALYSIS",
        targetId: historical.id,
        chapterVersion: 1,
        offset: 7,
        rangeEnd: 10,
      }),
    );
    expect(saves).toHaveLength(0);
    expect(screen.queryByRole("button", { name: "保存短剧" })).toBeNull();
  });

  it("locates a running analysis of a removed chapter after refresh and from another tab", async () => {
    const chapter = newChapter("已移除的原章节", "序言🙂目标片段AＢ其余");
    const current = newChapter("当前章节", "不同的内容");
    const episode = newEpisode("其他剧集");
    const { user, open } = setup(false, {
      version: 5,
      document: { style: "", narrationVoice: "", chapters: [current], episodes: [episode], references: [] },
    });
    const active: ComicDramaOperation = {
      id: "in-progress",
      kind: "ANALYSIS",
      episodeId: null,
      targetId: chapter.id,
      basisVersion: 2,
      taskId: "running-task",
      status: "RUNNING",
      errorCode: null,
      resultVersionId: null,
      resultAssetId: null,
      createdAt: "2026-12-12T00:00:00Z",
      chapterVersion: 1,
      rangeStart: 4,
      rangeEnd: 10,
    };
    let submitted = 0;
    let exactReads = 0;
    server.use(
      http.get(`${ADDRESS}/chapters/${chapter.id}/revisions/1`, () => HttpResponse.json(chapter)),
      http.get(`${ADDRESS}/operations`, ({ request }) => {
        const query = new URL(request.url).searchParams;
        if (query.get("activeOnly") === "true") return HttpResponse.json([active]);
        if (
          query.get("kind") === "ANALYSIS" &&
          query.get("targetId") === chapter.id &&
          query.get("chapterVersion") === "1" &&
          query.get("rangeStart") === "4" &&
          query.get("rangeEnd") === "10"
        ) {
          exactReads += 1;
          return HttpResponse.json([active]);
        }
        return HttpResponse.json([]);
      }),
      http.post(`${ADDRESS}/proposals`, () => {
        submitted += 1;
        return HttpResponse.json(active);
      }),
    );
    open(`/drama-studio/${PROJECT}?view=story&episode=${episode.id}`);
    const activity = { name: "原文分析 · v1 · 5–10" };
    expect(await screen.findByRole("link", activity)).toBeVisible();
    await user.click(screen.getByRole("button", { name: "共用素材" }));
    const job = await screen.findByRole("link", activity);
    const href = job.getAttribute("href");
    if (!href) throw new Error("Historical analysis route unavailable");
    await user.click(job);
    await waitFor(() =>
      expect(screen.getByText("目标片段AＢ", { selector: "blockquote.comic-drama-source-preview" })).toBeVisible(),
    );
    await user.click(screen.getByText("章节分析", { selector: "summary" }));
    expect(screen.getByText("目标片段AＢ", { selector: "blockquote.comic-drama-source-preview" })).not.toBeVisible();
    await user.click(screen.getByRole("link", activity));
    await waitFor(() =>
      expect(screen.getByText("目标片段AＢ", { selector: "blockquote.comic-drama-source-preview" })).toBeVisible(),
    );
    expect(await screen.findByRole("button", { name: "接着分析" })).toBeDisabled();
    await waitFor(() => expect(exactReads).toBeGreaterThan(0));
    const readsBeforeReload = exactReads;

    cleanup();
    open(href);
    await waitFor(() =>
      expect(screen.getByText("目标片段AＢ", { selector: "blockquote.comic-drama-source-preview" })).toBeVisible(),
    );
    await waitFor(() => expect(exactReads).toBeGreaterThan(readsBeforeReload));
    expect(submitted).toBe(0);
  });
});

function storyboardFixture(lookNames: string[]) {
  const line = { ...newLine(), speaker: "阿棠", text: "你听见了吗？" };
  const arrival = { ...newScene("到站"), action: "车门打开。", location: "南站", lines: [line] };
  const intro = {
    ...newScene("序幕"),
    action: "云层压低。",
    lines: [{ ...newLine(), text: "还有一刻钟。", speaker: "司机" }],
  };
  const basis = { ...newEpisode("雨夜"), scenes: [intro, arrival] };
  const original = {
    ...newShot(intro.id),
    title: "手绘开场",
    description: "一枚旧铃在晃动。",
    lineIds: intro.lines.map(item => item.id),
    imageVersionId: "selected-frame",
    referenceVersionIds: ["manual-image"],
  };
  const manual = { ...original, appearanceBasis: appearanceBasis(original, basis, "") };
  const episode = { ...basis, shots: [manual] };
  const other = { ...newEpisode("后记"), shots: [{ ...newShot(null), description: "一枚旧铃。" }] };
  const workspace: ComicDramaWorkspace = {
    version: 5,
    document: {
      style: "",
      narrationVoice: "",
      chapters: [],
      episodes: [episode, other],
      references: [
        { id: "station", kind: "SCENE", title: "城南站台", aliases: ["南站"], versionId: "station-v3" },
        { id: "bell", kind: "PROP", title: "青铜铃", aliases: ["旧铃"], versionId: "bell-v2" },
      ],
    },
  };
  const profile: CharacterProfile = {
    id: "tang",
    projectId: PROJECT,
    version: 4,
    archived: false,
    createdAt: "2026-12-12T00:00:00Z",
    updatedAt: "2026-12-12T00:00:00Z",
    content: {
      name: line.speaker,
      description: "",
      voice: null,
      looks: lookNames.map((name, index) => ({
        id: `look-${index}`,
        name,
        clothing: "",
        expression: "",
        description: "",
        views: [{ versionId: `view-${index}`, purpose: "正面", description: "" }],
      })),
    },
  };
  const page = setup(false, workspace);
  server.use(
    http.get(`/api/v1/projects/${PROJECT}/characters`, () =>
      HttpResponse.json({ characters: [profile], bindings: [] }),
    ),
    // Reopening the shot can resolve its pinned look before the project catalog arrives.
    http.get(`/api/v1/projects/${PROJECT}/characters/${profile.id}/revisions/${profile.version}`, () =>
      HttpResponse.json(profile),
    ),
    http.get("/api/v1/settings/media-connections", () => HttpResponse.json({ connections: [], defaults: [] })),
    http.get(`${ADDRESS}/revisions/${workspace.version}`, () => HttpResponse.json(workspace)),
  );
  return { ...page, episode, other, line, arrival, manual, workspace };
}

describe("comic drama storyboarding", () => {
  function rememberedLocation() {
    return new URLSearchParams(localStorage.getItem(`agenvas.drama-studio.location.v1/admin/${PROJECT}`) ?? "");
  }

  it("opens the scene of a linked shot and respects an explicit unassigned scene when adding another shot", async () => {
    const first = newScene("日景");
    const second = newScene("夜景");
    const prior = { ...newShot(first.id), title: "开场" };
    const target = { ...newShot(second.id), title: "雨中", referenceVersionIds: ["umbrella-v1"] };
    const episode = { ...newEpisode("小雨"), scenes: [first, second], shots: [prior, target] };
    const { user, open, saves } = setup(false, {
      version: 2,
      document: {
        style: "",
        narrationVoice: "",
        chapters: [],
        episodes: [episode],
        references: [
          { id: "umbrella", title: "雨伞", kind: "PROP", versionId: "umbrella-v1" },
          { id: "platform", title: "街角站台", kind: "SCENE", versionId: "umbrella-v1" },
        ],
      },
    });
    server.use(
      http.get("/api/v1/settings/media-connections", () => HttpResponse.json({ connections: [], defaults: [] })),
      http.get(`/api/v1/projects/${PROJECT}/canvas`, () => HttpResponse.json({ items: [] })),
      http.get(`/api/v1/projects/${PROJECT}/character-library/links`, () => HttpResponse.json({ items: [] })),
    );
    open(`/drama-studio/${PROJECT}?view=references&episode=${episode.id}&scene=${first.id}&shot=${prior.id}`);
    await user.click(await screen.findByRole("radio", { name: /道具 1/ }));
    await user.click(screen.getByRole("button", { name: "1 个镜头" }));
    expect(await screen.findByRole("dialog", { name: /雨伞 \/ 街角站台/ })).toBeVisible();
    await user.click(await screen.findByRole("button", { name: "小雨 · 雨中" }));
    const editor = within(await screen.findByRole("region", { name: "镜头" }));
    expect(editor.getByRole("textbox", { name: "标题" })).toHaveValue(target.title);
    const references = within(screen.getByRole("region", { name: "共用素材" }));
    expect(references.getByText("雨伞 / 街角站台")).toBeVisible();
    expect(references.getAllByRole("button", { name: "移除" })).toHaveLength(1);
    expect(rememberedLocation().get("scene")).toBe(second.id);
    expect(rememberedLocation().get("shot")).toBe(target.id);
    const board = within(screen.getByRole("region", { name: "分镜" }));
    await selectValue(board.getByRole("combobox", { name: "场次" }), second.id);
    await selectValue(editor.getByRole("combobox", { name: "场次" }), "");
    expect(rememberedLocation().has("scene")).toBe(false);
    expect(editor.getByRole("textbox", { name: "标题" })).toHaveValue(target.title);
    await user.click(board.getByRole("button", { name: "新增镜头" }));
    await user.click(screen.getByRole("button", { name: "保存短剧" }));
    await waitFor(() => expect(saves).toHaveLength(1));
    expect(saves[0]?.document.episodes[0]?.shots.map(shot => shot.sceneId)).toEqual([first.id, null, null]);
  });

  it("focuses an adopted shot outside both filters and keeps production and new shots in its scene", async () => {
    const { user, open, episode, arrival, manual } = storyboardFixture(["风衣"]);
    const shots = () => useComicDramaDrafts.getState().drafts[`admin/${PROJECT}`]?.document.episodes[0]?.shots;
    open(`/drama-studio/${PROJECT}?view=shots&episode=${episode.id}&scene=${manual.sceneId}&shot=${manual.id}`);
    const board = within(await screen.findByRole("region", { name: "分镜" }));
    await selectValue(board.getByRole("combobox", { name: "场次" }), manual.sceneId ?? "");
    await selectValue(board.getByRole("combobox", { name: "筛选镜头" }), "READY");
    await user.click(screen.getByRole("button", { name: "自动分镜" }));
    const plan = within(await screen.findByRole("dialog", { name: "自动分镜 · 雨夜" }));
    await selectValue(plan.getByRole("combobox", { name: "选择场次" }), arrival.id);
    await user.click(plan.getByRole("button", { name: "添加 2 个镜头" }));

    const adopted = shots()?.find(shot => shot.description === arrival.action);
    expect(adopted).toBeDefined();
    expect(rememberedLocation().get("shot")).toBe(adopted?.id);
    expect(rememberedLocation().get("scene")).toBe(arrival.id);
    expect(screen.getByRole("textbox", { name: "标题" })).toHaveValue(adopted?.title);
    expect(board.getByRole("combobox", { name: "场次" })).toHaveTextContent("所有场次");
    expect(board.getByRole("combobox", { name: "筛选镜头" })).toHaveTextContent("全部镜头");
    const media = within(screen.getByRole("region", { name: "镜头生产" }));
    expect(media.getByRole("checkbox", { name: adopted?.title })).toBeChecked();
    expect(media.getByRole("checkbox", { name: manual.title })).not.toBeChecked();

    await user.click(board.getByRole("button", { name: "新增镜头" }));
    const added = shots()?.at(-1);
    expect(added).toMatchObject({ title: "新增镜头", sceneId: arrival.id });
    expect(rememberedLocation().get("shot")).toBe(added?.id);
    expect(media.getByRole("checkbox", { name: "新增镜头" })).toBeChecked();
  });

  it("reviews a scoped AI proposal against the project catalog, ignores invented pins and cannot adopt twice", async () => {
    const { user, open, saves, episode, arrival, line, workspace, manual } = storyboardFixture(["风衣"]);
    const operation: ComicDramaOperation = {
      id: "11111111-1111-4111-8111-000000000017",
      kind: "STORYBOARD",
      episodeId: episode.id,
      targetId: arrival.id,
      basisVersion: workspace.version,
      taskId: "board-task",
      status: "SUCCEEDED",
      errorCode: null,
      resultVersionId: "candidate-text",
      resultAssetId: null,
      createdAt: "2026-12-12T00:00:00Z",
    };
    const candidate = {
      sceneId: arrival.id,
      title: "铃声",
      description: "她藏起旧铃。",
      framing: "近景",
      durationMs: 3200,
      lineIds: [line.id],
      id: "foreign-shot",
      imageVersionId: "foreign-image",
      videoVersionId: "foreign-video",
      referenceVersionIds: ["foreign-reference"],
      characterLooks: [{ characterId: "foreign-character", characterVersion: 9, lookId: "foreign-look" }],
    };
    const submissions: ComicDramaProposalRequest[] = [];
    server.use(
      http.post(`${ADDRESS}/proposals`, async ({ request }) => {
        submissions.push((await request.json()) as ComicDramaProposalRequest);
        return HttpResponse.json(operation);
      }),
      http.get(`${ADDRESS}/operations`, ({ request }) => {
        const showCandidate = new URL(request.url).searchParams.get("kind") === "STORYBOARD" && submissions.length;
        return HttpResponse.json(showCandidate ? [operation] : []);
      }),
      http.get(`${ADDRESS}/proposals/${operation.id}`, () =>
        HttpResponse.json({
          operation,
          mock: true,
          text: JSON.stringify({ shots: [candidate] }),
        }),
      ),
    );
    const url = `/drama-studio/${PROJECT}?view=shots`;
    open(url);
    await selectValue(await screen.findByRole("combobox", { name: "AI 分镜范围" }), arrival.id);
    await user.click(screen.getByRole("button", { name: "AI 生成分镜" }));
    await user.click(await screen.findByRole("button", { name: "预览分镜与素材 · 1" }));
    expect(submissions).toEqual([
      expect.objectContaining({ kind: "STORYBOARD", episodeId: episode.id, targetId: arrival.id, expectedVersion: 5 }),
    ]);
    const review = within(await screen.findByRole("dialog", { name: "预览分镜与素材 · 雨夜" }));
    for (const name of [/阿棠 · 风衣/, /城南站台/, /青铜铃/])
      expect(await review.findByRole("checkbox", { name })).toBeChecked();
    expect(review.queryByText(/foreign-/)).toBeNull();
    expect(saves).toHaveLength(0);
    await user.click(review.getByRole("button", { name: "添加 1 个镜头" }));
    expect(screen.getByRole("textbox", { name: "标题" })).toHaveValue(candidate.title);
    expect(saves).toHaveLength(0);
    await user.click(screen.getByRole("button", { name: "保存短剧" }));
    await waitFor(() => expect(saves).toHaveLength(1));
    await waitFor(() => expect(screen.queryByRole("button", { name: "保存短剧" })).toBeNull());
    const saved = saves[0]?.document.episodes[0];
    expect(saved?.shots).toHaveLength(2);
    expect(saved?.shots[0]).toEqual(manual);
    expect(saved?.shots[1]).toMatchObject({
      sceneId: arrival.id,
      lineIds: [line.id],
      title: candidate.title,
      imageVersionId: null,
      videoVersionId: null,
      referenceVersionIds: ["station-v3", "bell-v2"],
      characterLooks: [{ characterId: "tang", characterVersion: 4, lookId: "look-0" }],
    });
    expect(JSON.stringify(saved)).not.toContain("foreign-");
    cleanup();
    open(url);
    await user.click(await screen.findByRole("button", { name: /^基于版本 5/ }));
    expect(await screen.findByText("候选依据已变化，请对照原文或重新生成。")).toBeVisible();
    expect(screen.queryByRole("button", { name: /预览分镜与素材/ })).toBeNull();
    expect(submissions).toHaveLength(1);
    expect(saves).toHaveLength(1);
  });

  it("cancels without edits, splits only the selected scene, then adds references without replacing manual work", async () => {
    const { user, open, saves, episode, other, line, arrival, manual } = storyboardFixture(["风衣", "雨衣"]);
    open(`/drama-studio/${PROJECT}?view=script`);
    const auto = await screen.findByRole("button", { name: "自动分镜" });
    await user.click(auto);
    const first = within(await screen.findByRole("dialog", { name: "自动分镜 · 雨夜" }));
    expect(await first.findByRole("checkbox", { name: /云层压低/ })).toBeChecked();
    await user.click(first.getByRole("button", { name: "取消" }));
    expect(screen.queryByRole("button", { name: "保存短剧" })).toBeNull();
    await user.click(auto);
    const plan = within(await screen.findByRole("dialog", { name: "自动分镜 · 雨夜" }));
    await selectValue(plan.getByRole("combobox", { name: "选择场次" }), arrival.id);
    expect(plan.queryByRole("checkbox", { name: /云层压低/ })).toBeNull();
    expect(plan.getByText("阿棠 · 你听见了吗？")).toBeVisible();
    const coat = plan.getByRole("checkbox", { name: /阿棠 · 风衣/ });
    const raincoat = plan.getByRole("checkbox", { name: /阿棠 · 雨衣/ });
    expect(coat).not.toBeChecked();
    expect(raincoat).not.toBeChecked();
    await user.click(coat);
    await user.click(raincoat);
    expect(coat).not.toBeChecked();
    expect(raincoat).toBeChecked();
    await user.click(plan.getByRole("button", { name: "添加 2 个镜头" }));
    await user.click(await screen.findByRole("button", { name: "匹配素材" }));
    const matches = within(await screen.findByRole("dialog", { name: "匹配素材 · 雨夜" }));
    expect(await matches.findByRole("checkbox", { name: /手绘开场/ })).toBeChecked();
    expect(matches.getByRole("checkbox", { name: /青铜铃/ })).toBeChecked();
    expect(matches.queryByRole("checkbox", { name: /阿棠/ })).toBeNull();
    await user.click(matches.getByRole("button", { name: "应用到 1 个镜头" }));
    expect(within(screen.getByRole("region", { name: "镜头" })).getByText("待复核")).toBeVisible();
    expect(saves).toHaveLength(0);
    await user.click(screen.getByRole("button", { name: "保存短剧" }));
    await waitFor(() => expect(saves).toHaveLength(1));
    const saved = saves[0]?.document.episodes[0];
    expect(saved?.scenes).toEqual(episode.scenes);
    expect(saved?.shots).toHaveLength(3);
    expect(saved?.shots[0]).toMatchObject({ ...manual, referenceVersionIds: ["manual-image", "bell-v2"] });
    expect(saved?.shots[1]).toMatchObject({
      sceneId: arrival.id,
      description: arrival.action,
      referenceVersionIds: ["station-v3"],
      lineIds: [],
    });
    expect(saved?.shots[2]).toMatchObject({
      sceneId: arrival.id,
      referenceVersionIds: ["station-v3"],
      lineIds: [line.id],
      characterLooks: [{ characterId: "tang", characterVersion: 4, lookId: "look-1" }],
    });
    expect(saves[0]?.document.episodes[1]).toEqual(other);
  });
});
