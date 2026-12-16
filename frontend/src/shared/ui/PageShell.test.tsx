import { QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { Link, MemoryRouter, Route, Routes } from "react-router";
import { beforeEach, describe, expect, it } from "vitest";
import { createQueryClient } from "../../app/queryClient";
import { changeControl, clickControl } from "../../test/controls";
import { server } from "../../test/server";
import { getLocale, localeName, SUPPORTED_LOCALES } from "../i18n";
import { PageShell } from "./PageShell";
import { useNavigationStore } from "./navigationStore";
import { useCanvasStore } from "../../features/canvas/canvasStore";

function showShell(path = "/projects") {
  const client = createQueryClient();
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route
            path="/projects"
            element={
              <PageShell title="项目">
                <p>项目内容</p>
                <input aria-label="临时草稿" defaultValue="" />
              </PageShell>
            }
          />
          <Route
            path="/settings/llm"
            element={
              <PageShell title="模型设置">
                <p>模型内容</p>
              </PageShell>
            }
          />
          <Route
            path="/settings/media"
            element={
              <PageShell title="媒体配置">
                <p>媒体内容</p>
              </PageShell>
            }
          />
          <Route
            path="/settings/calls"
            element={
              <PageShell title="调用日志">
                <p>调用记录内容</p>
              </PageShell>
            }
          />
          <Route
            path="/image-studio"
            element={
              <PageShell title="生图工作台">
                <Link to="/projects">返回项目</Link>
              </PageShell>
            }
          />
          <Route path="/drama-studio" element={<PageShell title="AI 短剧工作台">短剧内容</PageShell>} />
          <Route path="/login" element={<h1>登录页</h1>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return client;
}

describe("PageShell", () => {
  beforeEach(() => {
    useNavigationStore.setState({ collapsed: false });
    server.use(
      http.get("/api/v1/auth/me", () => HttpResponse.json({ id: "admin", loginName: "创作者", role: "ADMIN" })),
    );
  });

  it.each([false, true])("isolates Studio from the collapsed navigation preference %s", async collapsed => {
    useNavigationStore.setState({ collapsed });
    showShell();
    await clickControl(await screen.findByRole("link", { name: "生图工作台" }));
    await screen.findByRole("link", { name: "返回项目" });
    expect(screen.queryByRole("navigation")).not.toBeInTheDocument();
    expect(useNavigationStore.getState().collapsed).toBe(collapsed);
    await clickControl(screen.getByRole("link", { name: "返回项目" }));
    expect(await screen.findByRole("button", { name: collapsed ? "展开导航" : "收起导航" })).toHaveAttribute(
      "aria-expanded",
      String(!collapsed),
    );
  });

  it("identifies the independent drama library and labels collapsed links on focus", async () => {
    useNavigationStore.setState({ collapsed: true });
    showShell("/drama-studio");
    const projects = await screen.findByRole("link", { name: "项目" });
    expect(projects).not.toHaveAttribute("aria-current");
    expect(screen.getByRole("link", { name: "AI 短剧" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("heading", { name: "AI 短剧工作台" })).toBeVisible();
    const user = userEvent.setup();
    await user.tab();
    await user.tab();
    await user.tab();
    await user.tab();
    expect(projects).toHaveFocus();
    expect(await screen.findByRole("tooltip")).toHaveTextContent("项目");
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("tooltip")).not.toBeInTheDocument());
    expect(projects).toHaveFocus();
  });

  it("preserves collapsed navigation across pages and identifies the active route", async () => {
    showShell("/settings/llm");
    expect(await screen.findByRole("link", { name: "Provider 配置" })).toHaveAttribute("aria-current", "page");
    await clickControl(screen.getByRole("button", { name: "收起导航" }));
    await clickControl(screen.getByRole("link", { name: "媒体配置" }));
    expect(await screen.findByText("媒体内容")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "展开导航" })).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByRole("link", { name: "媒体配置" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: "跳至页面内容" })).toHaveAttribute("href", "#page-content");
    await clickControl(screen.getByRole("link", { name: "调用日志" }));
    expect(await screen.findByText("调用记录内容")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "调用日志" })).toHaveAttribute("aria-current", "page");
  });

  it("uses a compact language button and a dialog while preserving collapsed navigation and drafts", async () => {
    const user = userEvent.setup();
    showShell();
    const draft = await screen.findByRole("textbox", { name: "临时草稿" });
    await user.type(draft, "保留这份草稿");
    await user.click(screen.getByRole("button", { name: "收起导航" }));
    const trigger = screen.getByRole("button", { name: /界面语言/ });
    expect(trigger).toHaveAttribute("aria-haspopup", "dialog");
    expect(trigger.closest(".language-select")).toHaveClass("language-select--compact");
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
    await user.click(trigger);
    const dialog = within(screen.getByRole("dialog", { name: "界面语言" }));
    for (const locale of SUPPORTED_LOCALES) {
      expect(dialog.getByRole("button", { name: localeName(locale) })).toHaveAttribute(
        "aria-pressed",
        String(locale === "zh"),
      );
    }
    await user.click(dialog.getByRole("button", { name: localeName("ru") }));
    expect(getLocale()).toBe("ru");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    await waitFor(() => expect(trigger).toHaveFocus());
    expect(trigger).toHaveAccessibleName(/Русский/);
    expect(useNavigationStore.getState().collapsed).toBe(true);
    expect(draft).toHaveValue("保留这份草稿");
    await user.click(trigger);
    // Radix restores focus after its focus scope unmounts.
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    await waitFor(() => expect(trigger).toHaveFocus());
  });

  it("keeps a failed session read recoverable without pretending the user is logged out", async () => {
    let failed = true;
    server.use(
      http.get("/api/v1/auth/me", () =>
        failed
          ? HttpResponse.json({ title: "Unavailable", status: 503 }, { status: 503 })
          : HttpResponse.json({ id: "admin", loginName: "创作者", role: "ADMIN" }),
      ),
    );
    showShell();
    expect(await screen.findByRole("alert")).toHaveTextContent("暂时无法读取会话");
    expect(screen.queryByText("项目内容")).not.toBeInTheDocument();
    expect(screen.queryByText("登录页")).not.toBeInTheDocument();
    failed = false;
    await clickControl(screen.getByRole("button", { name: "重试连接" }));
    expect(await screen.findByText("项目内容")).toBeInTheDocument();
  });

  it("redirects an unauthorized session to login", async () => {
    server.use(
      http.get("/api/v1/auth/me", () => HttpResponse.json({ title: "Unauthorized", status: 401 }, { status: 401 })),
    );
    showShell();
    expect(await screen.findByRole("heading", { name: "登录页" })).toBeInTheDocument();
    expect(screen.queryByText("项目内容")).not.toBeInTheDocument();
  });

  it("preserves page drafts when a cached session fails to refresh", async () => {
    const client = showShell();
    await changeControl(await screen.findByRole("textbox", { name: "临时草稿" }), {
      target: { value: "尚未保存的输入" },
    });
    server.use(
      http.get("/api/v1/auth/me", () => HttpResponse.json({ title: "Unavailable", status: 503 }, { status: 503 })),
    );
    await client.invalidateQueries({ queryKey: ["auth", "me"] });
    expect(await screen.findByRole("alert")).toHaveTextContent("会话暂时无法刷新");
    expect(screen.getByRole("textbox", { name: "临时草稿" })).toHaveValue("尚未保存的输入");
    server.use(
      http.get("/api/v1/auth/me", () => HttpResponse.json({ id: "admin", loginName: "创作者", role: "ADMIN" })),
    );
    await clickControl(screen.getByRole("button", { name: "重试连接" }));
    await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument());
    expect(screen.getByRole("textbox", { name: "临时草稿" })).toHaveValue("尚未保存的输入");
  });

  it("retains a failed logout and clears private cached data only after success", async () => {
    let fail = true;
    server.use(
      http.get("/api/v1/auth/csrf", () => HttpResponse.json({ headerName: "X-XSRF-TOKEN", token: "test-token" })),
      http.post("/api/v1/auth/logout", () =>
        fail
          ? HttpResponse.json({ title: "Unavailable", status: 503 }, { status: 503 })
          : new HttpResponse(null, { status: 204 }),
      ),
    );
    const client = showShell();
    client.setQueryData(["private-project"], { id: "project" });
    useCanvasStore.getState().setTextGenerationPrompt("project:canvas", "未提交提示词");
    useCanvasStore
      .getState()
      .setMediaRunIntent("project:canvas:artifact", { key: "pending-attempt", expectedDraftVersion: 1 });
    await clickControl(await screen.findByRole("button", { name: "退出登录" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("退出失败");
    expect(client.getQueryData(["private-project"])).toBeDefined();
    expect(useCanvasStore.getState().textGenerationDrafts["project:canvas"]?.prompt).toBe("未提交提示词");
    expect(useCanvasStore.getState().mediaRunIntents["project:canvas:artifact"]?.key).toBe("pending-attempt");
    fail = false;
    await clickControl(screen.getByRole("button", { name: "退出登录" }));
    expect(await screen.findByRole("heading", { name: "登录页" })).toBeInTheDocument();
    await waitFor(() => expect(client.getQueryData(["private-project"])).toBeUndefined());
    expect(useCanvasStore.getState().textGenerationDrafts).toEqual({});
    expect(useCanvasStore.getState().mediaRunIntents).toEqual({});
  });
});
