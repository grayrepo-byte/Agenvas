import { QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { Link, MemoryRouter, Route, Routes, useParams } from "react-router";
import { beforeEach, describe, expect, it } from "vitest";
import { createQueryClient } from "../../app/queryClient";
import type { Project } from "../../shared/api/client";
import { useNavigationStore } from "../../shared/ui/navigationStore";
import { server } from "../../test/server";
import { ProjectsPage } from "./ProjectsPage";

const project: Project = {
  id: "project-a",
  name: "森林漫游",
  aspectRatio: "LANDSCAPE_16_9",
  status: "ACTIVE",
  version: 2,
  createdAt: "2026-09-24T00:00:00Z",
  updatedAt: "2026-09-26T00:00:00Z",
};
function showPage() {
  const client = createQueryClient();
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={["/projects"]}>
        <Routes>
          <Route path="/projects" element={<ProjectsPage />} />
          <Route path="/projects/:projectId" element={<WorkspaceStub />} />
          <Route path="/projects/:projectId/comic-drama" element={<WorkspaceStub comicDrama />} />
          <Route path="/login" element={<p>登录页</p>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return client;
}
function WorkspaceStub({ comicDrama = false }: { comicDrama?: boolean }) {
  return (
    <>
      <p>
        {comicDrama ? "漫剧工作台" : "画布页"}：{useParams().projectId}
      </p>
      <Link to="/projects">返回项目</Link>
    </>
  );
}
function coverScene(card: HTMLElement) {
  const art = card.querySelector<HTMLElement>(".project-cover-art");
  expect(art?.dataset.collection).toBeTruthy();
  expect(art?.style.backgroundPosition).toBeTruthy();
  return `${art?.dataset.collection}/${art?.style.backgroundPosition}`;
}
async function openCreation(user: ReturnType<typeof userEvent.setup>, name: "新建项目" | "新建漫剧") {
  const trigger = await screen.findByRole("button", { name });
  await user.click(trigger);
  const dialog = within(await screen.findByRole("dialog", { name }));
  const input = dialog.getByRole("textbox", { name: "项目名称" });
  await waitFor(() => expect(input).toHaveFocus());
  return { trigger, dialog, input };
}
function problem(detail: string, status = 409) {
  return HttpResponse.json(
    { code: "CONFLICT", title: "保存失败", detail, retryable: false },
    { status, headers: { "Content-Type": "application/problem+json" } },
  );
}

beforeEach(() => {
  useNavigationStore.setState({ projectView: "GRID" });
  server.use(
    http.get("/api/v1/auth/me", () => HttpResponse.json({ id: "admin", loginName: "admin", role: "ADMIN" })),
    http.get("/api/v1/auth/csrf", () => HttpResponse.json({ headerName: "X-XSRF-TOKEN", token: "test" })),
    http.get("/api/v1/projects", () => HttpResponse.json({ items: [project], nextCursor: null })),
  );
});

describe("ProjectsPage", () => {
  it("reserves the first grid without fake rows and leaves the real projects readable on refresh", async () => {
    const releases: (() => void)[] = [];
    server.use(
      http.get("/api/v1/projects", async () => {
        await new Promise<void>(resolve => {
          releases.push(resolve);
        });
        return HttpResponse.json({ items: [project], nextCursor: null });
      }),
    );
    showPage();
    const user = userEvent.setup();
    const status = await screen.findByRole("status", { name: "正在读取项目…" });
    expect(status.querySelector(".ui-activity")).toBeInTheDocument();
    expect(screen.queryByRole("article")).toBeNull();
    expect(screen.queryByText("0 个已加载")).toBeNull();
    expect(document.querySelector(".project-placeholder")).toHaveAttribute("aria-hidden", "true");
    await waitFor(() => expect(releases).toHaveLength(1));
    releases.shift()?.();
    const card = await screen.findByRole("article", { name: "森林漫游" });
    const refresh = screen.getByRole("button", { name: "刷新项目" });
    await user.click(refresh);
    await waitFor(() => expect(releases).toHaveLength(1));
    try {
      expect(refresh).toHaveAttribute("aria-busy", "true");
      expect(document.querySelector(".project-placeholder")).toBeNull();
      expect(card).toBeVisible();
    } finally {
      releases.shift()?.();
    }
    await waitFor(() => expect(refresh).toBeEnabled());
  });

  it("keeps nearby covers distinct and stable across filtering, view changes and pagination", async () => {
    const cards = Array.from({ length: 22 }, (_, index) => ({
      ...project,
      id: "project-" + index,
      name: "片场 · " + index,
    }));
    server.use(
      http.get("/api/v1/projects", ({ request }) =>
        HttpResponse.json(
          new URL(request.url).searchParams.get("cursor")
            ? { items: cards.slice(7), nextCursor: null }
            : { items: cards.slice(0, 7), nextCursor: "page-2" },
        ),
      ),
    );
    showPage();
    const user = userEvent.setup();
    const first = (await screen.findAllByRole("article")).map(coverScene);
    expect(new Set(first).size).toBe(7);
    await user.type(screen.getByRole("searchbox"), "片场 · 6");
    await user.click(screen.getByRole("radio", { name: "列表视图" }));
    expect(coverScene(screen.getByRole("article"))).toBe(first[6]);
    await user.click(screen.getByRole("button", { name: "清除搜索" }));
    await user.click(screen.getByRole("button", { name: "加载更多项目" }));
    await screen.findByRole("article", { name: "片场 · 21" });
    const all = screen.getAllByRole("article").map(coverScene);
    expect(all.slice(0, 7)).toEqual(first);
    for (let i = 7; i < cards.length; i++) expect(all.slice(i - 6, i)).not.toContain(all[i]);
  });

  it("retains rename drafts while filtering and returns focus on clear and cancellation", async () => {
    showPage();
    const user = userEvent.setup();
    const rename = { name: "重命名 森林漫游" };
    await user.click(await screen.findByRole("button", rename));
    await user.keyboard("未提交的名称");
    const search = screen.getByRole("searchbox");
    await user.type(search, "城市");
    expect(screen.getByText("没有匹配的项目")).toBeVisible();
    fireEvent.keyDown(search, { key: "Escape", isComposing: true });
    expect(search).toHaveValue("城市");
    await user.click(screen.getByRole("button", { name: "清除搜索" }));
    expect(search).toHaveFocus();
    expect(search).toHaveValue("");
    await user.keyboard("森林{Escape}");
    expect(search).toHaveValue("");
    expect(search).toHaveFocus();
    const input = screen.getByRole("textbox", { name: "项目新名称" });
    expect(input).toHaveValue("未提交的名称");
    await user.click(input);
    fireEvent.keyDown(input, { key: "Escape", isComposing: true });
    expect(input).toHaveFocus();
    await user.keyboard("{Escape}");
    expect(screen.getByRole("button", rename)).toHaveFocus();
  });

  it("searches loaded projects and loads the next server cursor", async () => {
    const cursors: (string | null)[] = [];
    server.use(
      http.get("/api/v1/projects", ({ request }) => {
        const cursor = new URL(request.url).searchParams.get("cursor");
        cursors.push(cursor);
        return HttpResponse.json(
          cursor
            ? { items: [{ ...project, id: "project-b", name: "城市光影" }], nextCursor: null }
            : { items: [project], nextCursor: "next-page" },
        );
      }),
    );
    showPage();
    const user = userEvent.setup();
    expect(await screen.findByRole("article", { name: "森林漫游" })).toBeInTheDocument();
    await user.type(screen.getByRole("searchbox", { name: "搜索已加载项目" }), "城市");
    expect(screen.getByText("已加载项目中没有匹配项")).toBeInTheDocument();
    expect(screen.getByRole("searchbox")).toHaveAccessibleDescription("搜索仅涵盖已加载的 1 个项目，仍有项目未加载。");
    await user.click(screen.getByRole("button", { name: "加载更多项目" }));
    expect(await screen.findByRole("article", { name: "城市光影" })).toBeInTheDocument();
    expect(screen.queryByRole("article", { name: "森林漫游" })).not.toBeInTheDocument();
    expect(screen.getByText("2 个已加载")).toBeInTheDocument();
    expect(screen.getByRole("searchbox")).toHaveAccessibleDescription("当前列表的 2 个项目已全部加载。");
    expect(screen.queryByText("搜索仅涵盖已加载的 1 个项目，仍有项目未加载。")).not.toBeInTheDocument();
    expect(cursors).toEqual([null, "next-page"]);
  });

  it("keeps the search and rename draft across view changes and opens the active project from the list", async () => {
    server.use(
      http.get("/api/v1/projects", () =>
        HttpResponse.json({ items: [project, { ...project, id: "project-b", name: "城市光影" }] }),
      ),
    );
    showPage();
    const user = userEvent.setup();
    await screen.findByRole("article", { name: "城市光影" });
    const grid = screen.getByRole("radio", { name: "网格视图" });
    const list = screen.getByRole("radio", { name: "列表视图" });
    expect(grid).toBeChecked();
    await user.type(screen.getByRole("searchbox"), "森林");
    await user.click(screen.getByRole("button", { name: "重命名 森林漫游" }));
    const input = screen.getByRole("textbox", { name: "项目新名称" });
    await user.clear(input);
    await user.type(input, "未提交的修改");
    await user.click(list);
    expect(list).toBeChecked();
    expect(grid).not.toBeChecked();
    expect(screen.getByRole("searchbox")).toHaveValue("森林");
    expect(screen.queryByRole("article", { name: "城市光影" })).not.toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "项目新名称" })).toHaveValue("未提交的修改");
    await user.click(screen.getByRole("button", { name: "取消" }));
    const card = screen.getByRole("article", { name: "森林漫游" });
    await user.click(within(card).getByRole("link"));
    expect(await screen.findByText("画布页：project-a")).toBeVisible();
    await user.click(screen.getByRole("link", { name: "返回项目" }));
    expect(await screen.findByRole("radio", { name: "列表视图" })).toBeChecked();
    expect(screen.getByRole("searchbox")).toHaveValue("");
  });

  it("restores focus and keeps the unsent name and aspect after Escape and cancellation", async () => {
    showPage();
    const user = userEvent.setup();
    await screen.findByRole("article", { name: "森林漫游" });
    expect(screen.queryByRole("textbox", { name: "项目名称" })).not.toBeInTheDocument();
    const { trigger, dialog, input } = await openCreation(user, "新建项目");
    expect(dialog.getByRole("button", { name: "创建项目" })).toBeDisabled();
    expect(dialog.getByRole("radio", { name: "横屏 16:9" })).toBeChecked();
    await user.type(input, "海上日记");
    await user.click(dialog.getByRole("radio", { name: "方形 1:1" }));
    await user.keyboard("{Escape}");
    await waitFor(() => expect(trigger).toHaveFocus());
    const reopened = await openCreation(user, "新建项目");
    expect(reopened.input).toHaveValue("海上日记");
    expect(reopened.dialog.getByRole("radio", { name: "方形 1:1" })).toBeChecked();
    await user.click(reopened.dialog.getByRole("button", { name: "取消" }));
    await waitFor(() => expect(trigger).toHaveFocus());
    const restored = await openCreation(user, "新建项目");
    expect(restored.input).toHaveValue("海上日记");
    expect(restored.dialog.getByRole("radio", { name: "方形 1:1" })).toBeChecked();
  });

  it("keeps the project and comic drama drafts independent when switching between their dialogs", async () => {
    showPage();
    const user = userEvent.setup();
    const canvas = await openCreation(user, "新建项目");
    await user.type(canvas.input, "横屏短片");
    await user.keyboard("{Escape}");
    const comic = await openCreation(user, "新建漫剧");
    expect(comic.input).toHaveValue("");
    await user.type(comic.input, "竖屏连载");
    await user.click(comic.dialog.getByRole("button", { name: "关闭窗口" }));
    await waitFor(() => expect(comic.trigger).toHaveFocus());
    const reopened = await openCreation(user, "新建项目");
    expect(reopened.input).toHaveValue("横屏短片");
    expect(reopened.dialog.getByRole("radio", { name: "横屏 16:9" })).toBeChecked();
    await user.keyboard("{Escape}");
    expect((await openCreation(user, "新建漫剧")).input).toHaveValue("竖屏连载");
  });

  it("preserves the create draft after failure and uses its chosen aspect on retry", async () => {
    const submitted: unknown[] = [];
    server.use(
      http.post("/api/v1/projects", async ({ request }) => {
        submitted.push(await request.json());
        return submitted.length === 1 ? problem("暂时无法创建", 503) : HttpResponse.json(project, { status: 201 });
      }),
    );
    const client = showPage();
    const user = userEvent.setup();
    const { dialog, input } = await openCreation(user, "新建项目");
    await user.type(input, "新世界");
    await user.click(dialog.getByRole("radio", { name: "竖屏 9:16" }));
    await user.click(dialog.getByRole("button", { name: "创建项目" }));
    expect(await dialog.findByRole("alert")).toHaveTextContent("暂时无法创建");
    expect(input).toHaveValue("新世界");
    expect(dialog.getByRole("radio", { name: "竖屏 9:16" })).toBeChecked();
    await user.click(dialog.getByRole("button", { name: "创建项目" }));
    expect(await screen.findByText("画布页：project-a")).toBeInTheDocument();
    expect(client.getQueryData(["projects", project.id])).toEqual(project);
    expect(submitted).toEqual([
      { name: "新世界", aspectRatio: "PORTRAIT_9_16" },
      { name: "新世界", aspectRatio: "PORTRAIT_9_16" },
    ]);
  });

  it("keeps loaded cards when the next page fails and retries the same cursor", async () => {
    let nextPageCalls = 0;
    server.use(
      http.get("/api/v1/projects", ({ request }) => {
        const cursor = new URL(request.url).searchParams.get("cursor");
        if (!cursor) return HttpResponse.json({ items: [project], nextCursor: "next-page" });
        expect(cursor).toBe("next-page");
        nextPageCalls += 1;
        return nextPageCalls === 1
          ? problem("下一页读取失败", 503)
          : HttpResponse.json({ items: [{ ...project, id: "project-b", name: "城市光影" }], nextCursor: null });
      }),
    );
    showPage();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "加载更多项目" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("下一页读取失败");
    expect(screen.getByRole("article", { name: "森林漫游" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "重试读取" }));
    expect(await screen.findByRole("article", { name: "城市光影" })).toBeInTheDocument();
    expect(screen.getByRole("article", { name: "森林漫游" })).toBeInTheDocument();
    expect(nextPageCalls).toBe(2);
  });

  it("keeps a failed rename open and closes it only after a successful CAS save", async () => {
    let saved = project;
    const submitted: unknown[] = [];
    server.use(
      http.get("/api/v1/projects", () => HttpResponse.json({ items: [saved] })),
      http.patch("/api/v1/projects/project-a", async ({ request }) => {
        submitted.push(await request.json());
        if (submitted.length === 1) return problem("保存暂不可用", 503);
        saved = { ...project, name: "森林新章", version: 3 };
        return HttpResponse.json(saved);
      }),
    );
    showPage();
    const user = userEvent.setup();
    const card = await screen.findByRole("article", { name: "森林漫游" });
    expect(card.querySelector(".project-card-cover")).toHaveAttribute("aria-hidden", "true");
    const original = coverScene(card);
    await user.click(await screen.findByRole("button", { name: "重命名 森林漫游" }));
    const input = screen.getByRole("textbox", { name: "项目新名称" });
    await user.clear(input);
    await user.type(input, "森林新章");
    await user.click(screen.getByRole("button", { name: "保存名称" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("保存暂不可用");
    expect(input).toHaveValue("森林新章");
    await user.click(screen.getByRole("button", { name: "保存名称" }));
    expect(await screen.findByRole("heading", { name: "森林新章" })).toBeInTheDocument();
    expect(coverScene(screen.getByRole("article", { name: "森林新章" }))).toBe(original);
    expect(screen.queryByRole("textbox", { name: "项目新名称" })).not.toBeInTheDocument();
    expect(submitted).toEqual([
      { expectedVersion: 2, name: "森林新章" },
      { expectedVersion: 2, name: "森林新章" },
    ]);
  });

  it("preserves the rename draft and its version when a refreshed project has changed", async () => {
    let saved = project;
    server.use(http.get("/api/v1/projects", () => HttpResponse.json({ items: [saved] })));
    showPage();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "重命名 森林漫游" }));
    const input = screen.getByRole("textbox", { name: "项目新名称" });
    await user.clear(input);
    await user.type(input, "我的修改");
    saved = { ...project, name: "另一处修改", version: 3 };
    await user.click(screen.getByRole("button", { name: "刷新项目" }));
    expect(await screen.findByText("最新名称：另一处修改")).toBeInTheDocument();
    expect(input).toHaveValue("我的修改");
    expect(screen.getByRole("button", { name: "保存名称" })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "取消" }));
    await user.click(screen.getByRole("button", { name: "重命名 另一处修改" }));
    expect(screen.getByRole("textbox", { name: "项目新名称" })).toHaveValue("另一处修改");
  });

  it("refreshes a rename conflict without losing input and only saves the new baseline explicitly", async () => {
    let saved = project;
    const submitted: unknown[] = [];
    server.use(
      http.get("/api/v1/projects", () => HttpResponse.json({ items: [saved], nextCursor: null })),
      http.patch("/api/v1/projects/project-a", async ({ request }) => {
        submitted.push(await request.json());
        if (submitted.length === 1) {
          saved = { ...project, name: "另一处修改", version: 3 };
          return problem("项目版本冲突");
        }
        saved = { ...saved, name: "我的修改", version: 4 };
        return HttpResponse.json(saved);
      }),
    );
    showPage();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "重命名 森林漫游" }));
    const input = screen.getByRole("textbox", { name: "项目新名称" });
    await user.clear(input);
    await user.type(input, "我的修改");
    await user.click(screen.getByRole("button", { name: "保存名称" }));
    expect(await screen.findByText("最新名称：另一处修改")).toBeVisible();
    expect(input).toHaveValue("我的修改");
    expect(screen.getByRole("button", { name: "保存名称" })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "保留输入，继续编辑" }));
    await user.keyboard("中");
    expect(input).toHaveValue("我的修改中");
    await user.keyboard("{Backspace}");
    expect(input).toHaveFocus();
    expect(input).toHaveValue("我的修改");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(submitted).toHaveLength(1);
    await user.click(screen.getByRole("button", { name: "保存名称" }));
    expect(await screen.findByRole("heading", { name: "我的修改" })).toBeVisible();
    expect(submitted).toEqual([
      { expectedVersion: 2, name: "我的修改" },
      { expectedVersion: 3, name: "我的修改" },
    ]);
  });

  it("opens the created project despite filters and a failed list refresh, without duplicate creation", async () => {
    let finish: (() => void) | undefined;
    const submitted: unknown[] = [];
    let created = false;
    const pending = new Promise<void>(resolve => {
      finish = resolve;
    });
    server.use(
      http.get("/api/v1/projects", () =>
        created ? problem("刷新列表失败", 503) : HttpResponse.json({ items: [project], nextCursor: null }),
      ),
      http.post("/api/v1/projects", async ({ request }) => {
        submitted.push(await request.json());
        await pending;
        created = true;
        return HttpResponse.json({ ...project, id: "created-id", name: "新创作" }, { status: 201 });
      }),
    );
    showPage();
    const user = userEvent.setup();
    await screen.findByRole("article", { name: "森林漫游" });
    await user.type(screen.getByRole("searchbox"), "不匹配");
    await user.click(screen.getByRole("checkbox", { name: "显示已归档" }));
    const { dialog, input } = await openCreation(user, "新建项目");
    await user.type(input, "新创作");
    const create = dialog.getByRole("button", { name: "创建项目" });
    await user.dblClick(create);
    try {
      expect(create).toBeDisabled();
      expect(create).toHaveAccessibleName("正在创建…");
      expect(input).toBeDisabled();
      expect(dialog.getByRole("radio", { name: "方形 1:1" })).toBeDisabled();
      expect(dialog.getByRole("button", { name: "取消" })).toBeDisabled();
      expect(dialog.getByRole("button", { name: "关闭窗口" })).toBeDisabled();
      await user.keyboard("{Escape}");
      expect(screen.getByRole("dialog", { name: "新建项目" })).toBeVisible();
      await waitFor(() => expect(submitted).toHaveLength(1));
    } finally {
      finish?.();
    }
    expect(await screen.findByText("画布页：created-id")).toBeVisible();
    expect(submitted).toEqual([{ name: "新创作", aspectRatio: "LANDSCAPE_16_9" }]);
  });

  it("keeps comic drama creation portrait-only and enters its workbench after retry", async () => {
    let finish: (() => void) | undefined;
    const pending = new Promise<void>(resolve => {
      finish = resolve;
    });
    const submitted: unknown[] = [];
    server.use(
      http.post("/api/v1/projects", async ({ request }) => {
        submitted.push(await request.json());
        await pending;
        return submitted.length === 1
          ? problem("暂时无法创建", 503)
          : HttpResponse.json(
              { ...project, id: "comic-id", name: "山海手记", aspectRatio: "PORTRAIT_9_16" },
              { status: 201 },
            );
      }),
    );
    showPage();
    const user = userEvent.setup();
    const { dialog, input } = await openCreation(user, "新建漫剧");
    expect(dialog.getByText("竖屏 9:16")).toBeVisible();
    expect(dialog.queryByRole("radio")).not.toBeInTheDocument();
    await user.type(input, "山海手记");
    const comic = dialog.getByRole("button", { name: "新建漫剧" });
    await user.keyboard("{Enter}");
    try {
      expect(comic).toHaveAccessibleName("正在创建…");
      expect(comic).toBeDisabled();
      expect(dialog.getByRole("button", { name: "取消" })).toBeDisabled();
      await user.keyboard("{Escape}");
      expect(screen.getByRole("dialog", { name: "新建漫剧" })).toBeVisible();
    } finally {
      finish?.();
    }
    expect(await dialog.findByRole("alert")).toHaveTextContent("暂时无法创建");
    expect(submitted).toEqual([{ name: "山海手记", aspectRatio: "PORTRAIT_9_16" }]);
    expect(input).toHaveValue("山海手记");
    expect(comic).toHaveAccessibleName("新建漫剧");
    expect(comic).toBeEnabled();
    await user.click(comic);
    expect(await screen.findByText("漫剧工作台：comic-id")).toBeVisible();
    expect(submitted).toEqual([
      { name: "山海手记", aspectRatio: "PORTRAIT_9_16" },
      { name: "山海手记", aspectRatio: "PORTRAIT_9_16" },
    ]);
  });

  it("disables duplicate archive commands and keeps the card on failure", async () => {
    let finish: (() => void) | undefined;
    let calls = 0;
    const pending = new Promise<void>(resolve => {
      finish = resolve;
    });
    server.use(
      http.post("/api/v1/projects/project-a/archive", async ({ request }) => {
        calls += 1;
        expect(await request.json()).toEqual({ expectedVersion: 2 });
        await pending;
        return problem("归档失败");
      }),
    );
    showPage();
    const user = userEvent.setup();
    const archive = await screen.findByRole("button", { name: "归档 森林漫游" });
    await user.click(archive);
    expect(archive).toBeDisabled();
    expect(screen.getByRole("button", { name: "重命名 森林漫游" })).toBeDisabled();
    await user.click(archive);
    finish?.();
    expect(await screen.findByRole("alert")).toHaveTextContent("归档失败");
    expect(calls).toBe(1);
    expect(screen.getByRole("article", { name: "森林漫游" })).toBeInTheDocument();
  });

  it("retries list errors and offers deletion only on archived cards", async () => {
    let calls = 0;
    server.use(
      http.get("/api/v1/projects", ({ request }) => {
        calls += 1;
        if (calls === 1) return problem("读取失败", 503);
        const archived = new URL(request.url).searchParams.get("includeArchived") === "true";
        return HttpResponse.json({ items: archived ? [{ ...project, status: "ARCHIVED" }] : [] });
      }),
    );
    showPage();
    const user = userEvent.setup();
    expect(await screen.findByRole("alert")).toHaveTextContent("读取失败");
    await user.click(screen.getByRole("button", { name: "重试读取" }));
    expect(await screen.findByText("你的第一个项目，从这里开始")).toBeInTheDocument();
    await user.click(screen.getByRole("checkbox", { name: "显示已归档" }));
    const card = await screen.findByRole("article", { name: "森林漫游" });
    expect(within(card).getByText("已归档")).toBeInTheDocument();
    expect(within(card).queryByRole("link")).not.toBeInTheDocument();
    expect(within(card).getByRole("button", { name: "删除 森林漫游" })).toBeEnabled();
    expect(within(card).queryByRole("button", { name: "重命名 森林漫游" })).not.toBeInTheDocument();
    expect(within(card).queryByRole("button", { name: "归档 森林漫游" })).not.toBeInTheDocument();
  });

  it("confirms deletion, supports cancellation and clears project data after success", async () => {
    let deleted = false;
    let calls = 0;
    server.use(
      http.get("/api/v1/projects", () =>
        HttpResponse.json({ items: deleted ? [] : [{ ...project, status: "ARCHIVED" }] }),
      ),
      http.delete("/api/v1/projects/project-a", ({ request }) => {
        expect(new URL(request.url).searchParams.get("expectedVersion")).toBe("2");
        calls += 1;
        deleted = true;
        return new HttpResponse(null, { status: 204 });
      }),
    );
    const client = showPage();
    const user = userEvent.setup();
    client.setQueryData(["project", project.id], project);
    client.setQueryData(["resources", {}], { items: [] });
    const trigger = await screen.findByRole("button", { name: "删除 森林漫游" });
    await user.click(trigger);
    const dialog = screen.getByRole("dialog", { name: "删除项目「森林漫游」？" });
    expect(within(dialog).getByText(/已收藏的个人资产不受影响/)).toBeInTheDocument();
    expect(calls).toBe(0);
    await user.click(within(dialog).getByRole("button", { name: "取消" }));
    expect(trigger).toHaveFocus();
    await user.click(trigger);
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(calls).toBe(0);
    await user.click(trigger);
    await user.click(screen.getByRole("button", { name: "确认删除" }));
    await waitFor(() => expect(screen.queryByRole("article", { name: "森林漫游" })).not.toBeInTheDocument());
    expect(calls).toBe(1);
    expect(client.getQueryData(["project", project.id])).toBeUndefined();
    expect(client.getQueryState(["resources", {}])?.isInvalidated).toBe(true);
  });

  it("keeps a failed deletion open, prevents duplicates while pending and retries the confirmed version", async () => {
    let finish: (() => void) | undefined;
    let calls = 0;
    let deleted = false;
    const pending = new Promise<void>(resolve => {
      finish = resolve;
    });
    server.use(
      http.get("/api/v1/projects", () =>
        HttpResponse.json({ items: deleted ? [] : [{ ...project, status: "ARCHIVED" }] }),
      ),
      http.delete("/api/v1/projects/project-a", async ({ request }) => {
        expect(new URL(request.url).searchParams.get("expectedVersion")).toBe("2");
        calls += 1;
        if (calls === 1) {
          await pending;
          return problem("删除失败，请重试", 503);
        }
        deleted = true;
        return new HttpResponse(null, { status: 204 });
      }),
    );
    showPage();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "删除 森林漫游" }));
    await user.click(screen.getByRole("button", { name: "确认删除" }));
    expect(screen.getByRole("button", { name: "正在删除…" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "取消" })).toBeDisabled();
    await user.keyboard("{Escape}");
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "正在删除…" }));
    finish?.();
    expect(await screen.findByRole("alert")).toHaveTextContent("删除失败，请重试");
    expect(calls).toBe(1);
    await user.click(screen.getByRole("button", { name: "确认删除" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(calls).toBe(2);
  });

  it("does not silently delete a newer project version when the list refreshes during confirmation", async () => {
    let saved: Project = { ...project, status: "ARCHIVED" };
    server.use(http.get("/api/v1/projects", () => HttpResponse.json({ items: [saved] })));
    const client = showPage();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "删除 森林漫游" }));
    saved = { ...saved, version: 3 };
    await client.invalidateQueries({ queryKey: ["projects"] });
    expect(await screen.findByText("项目已更新，请取消后重新打开确认窗口。")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "确认删除" })).toBeDisabled();
  });

  it("does not redirect a temporary session failure to login", async () => {
    server.use(http.get("/api/v1/auth/me", () => problem("服务暂不可用", 503)));
    showPage();
    expect(await screen.findByRole("button", { name: "重试连接" })).toBeInTheDocument();
    expect(screen.queryByText("登录页")).not.toBeInTheDocument();
  });

  it("redirects an expired session to login", async () => {
    server.use(http.get("/api/v1/auth/me", () => problem("登录已失效", 401)));
    showPage();
    await waitFor(() => expect(screen.getByText("登录页")).toBeInTheDocument());
  });
});
