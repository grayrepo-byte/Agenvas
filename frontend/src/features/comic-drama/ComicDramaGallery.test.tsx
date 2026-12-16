import { QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { Link, MemoryRouter, Route, Routes, useLocation } from "react-router";
import { assert, beforeEach, describe, expect, it } from "vitest";
import { createQueryClient } from "@/app/queryClient";
import type { DramaSeries, CreateDramaSeries, SaveComicDramaRequest } from "@/shared/api/comicDrama";
import { server } from "@/test/server";
import { useDramaComposerStore } from "./dramaComposerDraft";
import { ComicDramaGallery } from "./ComicDramaGallery";
import { DEFAULT_SETTINGS, newSeries } from "./dramaStudio";

const url = "/api/v1/drama-studio";
const timestamp = "2026-05-06T07:00:00Z";
const series: DramaSeries = {
  id: "new",
  name: "月亮邮差",
  status: "ACTIVE",
  version: 4,
  eventSeq: 0,
  createdAt: timestamp,
  updatedAt: timestamp,
  episodeCount: 2,
  shotCount: 4,
  coverAssetId: null,
  sample: false,
  production: {
    version: 1,
    stage: "STORY",
    status: "IDLE",
    settings: DEFAULT_SETTINGS,
    basisVersion: 0,
    completed: 0,
    total: 0,
    episodeId: null,
    operationId: null,
    problem: null,
    mediaProgress: [],
    mock: false,
    updatedAt: timestamp,
  },
};
function Editor() {
  const location = useLocation();
  return (
    <>
      <p>{location.pathname + location.search}</p>
      <Link to="/drama-studio">返回</Link>
    </>
  );
}
async function open() {
  render(
    <QueryClientProvider client={createQueryClient()}>
      <MemoryRouter initialEntries={["/drama-studio"]}>
        <Routes>
          <Route path="/drama-studio" element={<ComicDramaGallery />} />
          <Route path="/drama-studio/:projectId" element={<Editor />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  await screen.findByRole("button", { name: "开始制作" });
  return userEvent.setup();
}
beforeEach(() => {
  useDramaComposerStore.getState().clear();
  server.use(
    http.get("/api/v1/auth/me", () => HttpResponse.json({ id: "owner", loginName: "writer", role: "ADMIN" })),
    http.get("/api/v1/auth/csrf", () => HttpResponse.json({ headerName: "X-XSRF-TOKEN", token: "test" })),
    http.get(`${url}/video-models`, () =>
      HttpResponse.json([
        {
          id: "director",
          name: "Studio Video",
          connection: "Local",
          version: 1,
          adapterId: "RUNNINGHUB_VIDEO",
          preferred: true,
          mock: false,
          minimumSeconds: 2,
          maximumSeconds: 10,
          timed: true,
          textToVideo: true,
          requiredImages: 0,
          requiredAudio: 0,
          referenceImages: 1,
          limitation: null,
        },
      ]),
    ),
    http.get(url, () => HttpResponse.json({ items: [], nextCursor: null })),
  );
});

describe("ComicDramaGallery", () => {
  it("splits oversized prose on paragraph boundaries and keeps every Unicode point intact", () => {
    const text = "山".repeat(60000) + "\n" + "海".repeat(99999) + "🌧" + "风".repeat(4000);
    const story = newSeries({ kind: "STORY", text, title: "长篇", settings: DEFAULT_SETTINGS, style: "anime" });
    const chapters = story.document?.chapters ?? [];
    expect(chapters.map(chapter => chapter.text).join("")).toBe(text);
    expect(chapters).toHaveLength(3);
    expect(chapters[0]?.text.endsWith("\n")).toBe(true);
    expect(chapters[2]?.text.startsWith("🌧")).toBe(true);
    expect(new Set(chapters.map(chapter => chapter.id)).size).toBe(3);
    expect(chapters.every(chapter => chapter.text.length <= 100_000)).toBe(true);
    expect(() =>
      newSeries({ kind: "STORY", text: "x".repeat(1_048_577), title: "", settings: DEFAULT_SETTINGS, style: "anime" }),
    ).toThrow(RangeError);
  });

  it("retries a lost creation response with the same story, chapter ids and command key", async () => {
    const requests: { body: CreateDramaSeries; key: string | null }[] = [];
    server.use(
      http.post(url, async ({ request }) => {
        requests.push({
          body: (await request.json()) as CreateDramaSeries,
          key: request.headers.get("Idempotency-Key"),
        });
        if (requests.length === 1)
          return HttpResponse.json(
            { code: "TEMPORARY", detail: "请再试一次", retryable: true },
            { status: 503, headers: { "Content-Type": "application/problem+json" } },
          );
        return HttpResponse.json(series, { status: 201 });
      }),
    );
    const user = await open();
    const create = screen.getByRole("button", { name: "开始制作" });
    expect(create).toBeDisabled();
    const text = "车站失物招领处。雨伞在空无一人的站台上独自等车。";
    const draft = screen.getByRole("textbox", { name: "故事灵感" });
    fireEvent.change(draft, { target: { value: text } });
    await user.click(create);
    await waitFor(() => expect(requests).toHaveLength(1));
    await waitFor(() => expect(create).toBeEnabled());
    expect(draft).toHaveValue(text);
    await user.click(create);
    expect(await screen.findByText("/drama-studio/new")).toBeVisible();
    expect(requests).toHaveLength(2);
    assert.isDefined(requests[0]);
    assert.isDefined(requests[1]);
    expect(requests[0].key).toBeTruthy();
    expect(requests[0]).toEqual(requests[1]);
    expect(requests[1].body).toMatchObject({
      name: "车站失物招领处",
      settings: DEFAULT_SETTINGS,
      start: true,
      document: { chapters: [{ text }], episodes: [] },
    });
  });

  it("keeps both inputs across navigation and clears only the submitted draft", async () => {
    server.use(http.post(url, () => HttpResponse.json(series, { status: 201 })));
    const user = await open();
    fireEvent.change(screen.getByRole("textbox", { name: "故事灵感" }), { target: { value: "我的故事" } });
    await user.click(screen.getByRole("tab", { name: "已有剧本" }));
    const script = "第一场 灯塔\n守灯人：今天没有船。";
    fireEvent.change(screen.getByRole("textbox", { name: "已有剧本" }), { target: { value: script } });
    await user.click(screen.getByRole("button", { name: "新建空白短剧" }));
    await user.click(await screen.findByRole("link", { name: "返回" }));
    expect(await screen.findByRole("textbox", { name: "已有剧本" })).toHaveValue(script);
    await user.click(screen.getByRole("button", { name: "开始制作" }));
    await user.click(await screen.findByRole("link", { name: "返回" }));
    expect(await screen.findByRole("textbox", { name: "故事灵感" })).toHaveValue("我的故事");
    await user.click(screen.getByRole("tab", { name: "已有剧本" }));
    expect(await screen.findByRole("textbox", { name: "已有剧本" })).toHaveValue("");
  });

  it("never resurrects a delayed file read after sign out, even for the same account", () => {
    const store = useDramaComposerStore.getState();
    store.change("owner", store.session, draft => ({ ...draft, kind: "SCRIPT" }));
    expect(useDramaComposerStore.getState().owners["other"]).toBeUndefined();
    store.clear();
    store.change("owner", store.session, draft => ({ ...draft, kind: "SCRIPT" }));
    expect(useDramaComposerStore.getState().owners).toEqual({});
  });

  it("recognizes and starts all supplied episodes together without generating a fresh outline", async () => {
    const input: CreateDramaSeries[] = [];
    server.use(
      http.post(url, async ({ request }) => {
        input.push((await request.json()) as CreateDramaSeries);
        return HttpResponse.json(series, { status: 201 });
      }),
    );
    const user = await open();
    await user.click(screen.getByRole("tab", { name: "已有剧本" }));
    const script =
      "整部剧从清晨到黄昏。\n第1集 雨\n第一场 灯塔\n小雨：你回来了。\n第2集 晴\n第一场 码头\n小雨：明天见！";
    const area = screen.getByRole("textbox", { name: "已有剧本" });
    const start = screen.getByRole("button", { name: "开始制作" });
    fireEvent.change(area, { target: { value: script + "\n第3集" } });
    await user.click(start);
    expect(await screen.findByText("第 3 集只有标题，请补上剧本内容。")).toBeVisible();
    expect(input).toHaveLength(0);
    fireEvent.change(area, { target: { value: script } });
    expect(screen.getByText("已识别 2 集。")).toBeVisible();
    await user.click(start);
    await screen.findByText("/drama-studio/new");
    expect(input[0]).toMatchObject({
      start: true,
      settings: { episodeCount: 2 },
      document: {
        chapters: [],
        continuity: "整部剧从清晨到黄昏。",
        episodes: [
          { title: "雨", scenes: [{ lines: [{ speaker: "小雨", text: "你回来了。" }] }] },
          { title: "晴", scenes: [{ lines: [{ speaker: "小雨", text: "明天见！" }] }] },
        ],
      },
    });
  });

  it("keeps the script separate, confirms replacement of prose and preserves dialogue order", async () => {
    const input: CreateDramaSeries[] = [];
    server.use(
      http.post(url, async ({ request }) => {
        input.push((await request.json()) as CreateDramaSeries);
        return HttpResponse.json(series, { status: 201 });
      }),
    );
    const user = await open();
    const story = "我的原创故事";
    const script = "第一场：灯塔\n守灯人：今天没有船。\n他推开窗。\n旁白：天亮了。";
    fireEvent.change(screen.getByRole("textbox", { name: "故事灵感" }), { target: { value: story } });
    await user.click(screen.getByRole("tab", { name: "已有剧本" }));
    fireEvent.change(screen.getByRole("textbox", { name: "已有剧本" }), { target: { value: script } });
    const prompt = screen.getByRole("button", { name: /使用这个故事.*西风驿/ });
    await user.click(prompt);
    const dialog = within(await screen.findByRole("dialog", { name: "替换当前输入？" }));
    await user.click(dialog.getByRole("button", { name: "取消" }));
    expect(screen.getByRole("textbox", { name: "已有剧本" })).toHaveValue(script);
    await user.click(screen.getByRole("tab", { name: "故事灵感" }));
    expect(screen.getByRole("textbox", { name: "故事灵感" })).toHaveValue(story);
    await user.click(prompt);
    await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "替换" }));
    expect(screen.getByDisplayValue(/秋日边城/)).toBeInTheDocument();
    expect(input).toHaveLength(0);
    await user.click(screen.getByRole("tab", { name: "已有剧本" }));
    await user.click(screen.getByRole("button", { name: "开始制作" }));
    await screen.findByText("/drama-studio/new");
    expect(input[0]).toMatchObject({
      start: true,
      settings: { episodeCount: 1 },
      document: {
        chapters: [],
        episodes: [
          {
            scenes: [
              {
                action: "他推开窗。",
                actionRowsBeforeLines: [0, 1],
                lines: [
                  { speaker: "守灯人", text: "今天没有船。" },
                  { kind: "NARRATION", text: "天亮了。" },
                ],
              },
            ],
          },
        ],
      },
    });
  });

  it("opens the example independently and retries loading its assets without creating another series", async () => {
    const creations: string[] = [];
    const loads: { key: string | null; body: SaveComicDramaRequest }[] = [];
    server.use(
      http.post(url, async ({ request }) => {
        const body = (await request.json()) as CreateDramaSeries;
        creations.push(request.headers.get("Idempotency-Key") ?? "");
        return body.start ? HttpResponse.error() : HttpResponse.json(series, { status: 201 });
      }),
      http.post(`${url}/new/sample`, async ({ request }) => {
        const body = (await request.json()) as SaveComicDramaRequest;
        loads.push({ key: request.headers.get("Idempotency-Key"), body });
        return loads.length === 1 ? HttpResponse.error() : HttpResponse.json({ version: 1, document: body.document });
      }),
    );
    const user = await open();
    const button = screen.getByRole("button", { name: "打开示例" });
    await user.click(button);
    await waitFor(() => expect(loads).toHaveLength(1));
    await waitFor(() => expect(button).toBeEnabled());
    await user.click(button);
    expect(await screen.findByText("/drama-studio/new?view=shots")).toBeVisible();
    expect(creations[0]).toBeTruthy();
    expect(creations[0]).toBe(creations[1]);
    expect(loads[0]).toEqual(loads[1]);
    assert.isDefined(loads[0]);
    expect(loads[0].key).not.toBe(creations[0]);
    const doc = loads[0].body.document;
    expect(doc.episodes.map(ep => ep.shots.length)).toEqual([6, 6]);
    for (const episode of doc.episodes) {
      expect(episode.shots.reduce((duration, shot) => duration + shot.durationMs, 0)).toBe(30_000);
      expect(episode.shots.flatMap(shot => shot.lineIds)).toEqual(episode.scenes[0]?.lines.map(line => line.id));
    }
    expect(doc.episodes[1]?.scenes[0]?.lines[1]?.speaker).toBe("信标机 13");
    expect(doc.episodes.map(ep => ep.sources.map(s => s.chapterId))).toEqual(doc.chapters.map(ch => [ch.id]));
  });

  it("looks past the loaded page, drops the old cursor and keeps search available on no results", async () => {
    const queries: URLSearchParams[] = [];
    server.use(
      http.get(url, ({ request }) => {
        const params = new URL(request.url).searchParams;
        queries.push(params);
        const name = params.get("name");
        if (!name) return HttpResponse.json({ items: [series], nextCursor: "more" });
        return HttpResponse.json({
          items: name === "南岸" ? [{ ...series, id: "older", name: "南岸旧事" }] : [],
          nextCursor: null,
        });
      }),
    );
    await open();
    const search = await screen.findByRole("searchbox");
    fireEvent.change(search, { target: { value: " 南岸 " } });
    expect(await screen.findByRole("link", { name: /南岸旧事/ })).toHaveAttribute("href", "/drama-studio/older");
    expect(queries.at(-1)?.get("name")).toBe("南岸");
    expect(queries.at(-1)?.has("cursor")).toBe(false);
    fireEvent.change(search, { target: { value: "没有这部剧" } });
    expect(await screen.findByText("没有匹配的短剧")).toBeVisible();
    expect(screen.getByRole("searchbox")).toBe(search);
    fireEvent.change(search, { target: { value: "" } });
    expect(await screen.findByRole("link", { name: /月亮邮差/ })).toBeVisible();
  });

  it("combines status, name and archive filters on the server and resets after an empty result", async () => {
    const queries: URLSearchParams[] = [];
    const active: DramaSeries = {
      ...series,
      production: { ...series.production, stage: "MEDIA", status: "RUNNING", completed: 9, total: 22 },
    };
    server.use(
      http.get(url, ({ request }) => {
        const params = new URL(request.url).searchParams;
        queries.push(params);
        return HttpResponse.json({ items: params.has("productionStatus") ? [] : [active], nextCursor: "more" });
      }),
    );
    const user = await open();
    expect(await screen.findByText(/制作中 9\/22/)).toBeVisible();
    await user.click(screen.getByRole("checkbox", { name: "包含已归档" }));
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "邮差" } });
    await waitFor(() => expect(queries.at(-1)?.get("name")).toBe("邮差"));
    await user.click(screen.getByRole("combobox", { name: "制作状态" }));
    await user.click(await screen.findByRole("option", { name: "待确认费用" }));
    expect(await screen.findByText("没有匹配的短剧")).toBeVisible();
    expect(queries.at(-1)?.get("productionStatus")).toBe("AWAITING_APPROVAL");
    expect(queries.at(-1)?.get("includeArchived")).toBe("true");
    expect(queries.at(-1)?.get("name")).toBe("邮差");
    expect(queries.at(-1)?.has("cursor")).toBe(false);
    await user.click(screen.getByRole("button", { name: "重置筛选" }));
    expect(await screen.findByRole("link", { name: /月亮邮差/ })).toBeVisible();
    expect(screen.getByRole("searchbox")).toHaveValue("");
    expect(screen.getByRole("checkbox", { name: "包含已归档" })).not.toBeChecked();
    expect(screen.getByRole("combobox", { name: "制作状态" })).toHaveTextContent("全部状态");
  });

  it("discovers an archived-only library while hiding all modification controls", async () => {
    server.use(
      http.get(url, ({ request }) =>
        HttpResponse.json({
          items:
            new URL(request.url).searchParams.get("includeArchived") === "true" &&
            !new URL(request.url).searchParams.has("name")
              ? [{ ...series, status: "ARCHIVED" }]
              : [],
          nextCursor: null,
        }),
      ),
    );
    const user = await open();
    await user.click(await screen.findByRole("button", { name: "查看已归档短剧" }));
    expect(await screen.findByRole("link", { name: /月亮邮差/ })).toHaveAttribute("href", "/drama-studio/new");
    expect(document.querySelector(".drama-card-menu")).toBeNull();
    expect(screen.getByRole("checkbox", { name: "包含已归档" })).toBeChecked();
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "雨伞" } });
    expect(screen.queryByText("月亮邮差")).toBeNull();
  });
});
