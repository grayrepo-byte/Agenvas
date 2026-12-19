import { act, fireEvent, render, screen } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { afterEach, describe, expect, it, vi } from "vitest";
import { server } from "../test/server";
import { setLocale } from "../shared/i18n";
import { useImageStudioDraftStore } from "../features/image-studio/imageStudioDraft";
import { App } from "./App";

// Lazy route imports also transform the icon package on a cold test worker.
const ROUTE_LOAD_TIMEOUT_MS = 5_000;

/** Allow cold transforms and subsequent API assertions their own time within each route test. */
describe("App routes", { timeout: ROUTE_LOAD_TIMEOUT_MS * 3 }, () => {
  afterEach(() => window.history.replaceState({}, "", "/"));

  it("loads the login screen without requesting project data", async () => {
    const projectReads = vi.fn();
    server.use(
      http.get("/api/v1/projects", () => {
        projectReads();
        return HttpResponse.json({ items: [], nextCursor: null });
      }),
    );
    useImageStudioDraftStore.getState().update("studio-owner", { prompt: "previous session draft" });
    window.history.replaceState({}, "", "/login");
    render(<App />);
    expect(await screen.findByRole("button", { name: "登录" }, { timeout: ROUTE_LOAD_TIMEOUT_MS })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "媒体创作画布" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "返回初始化" })).toHaveAttribute("href", "/setup");
    expect(projectReads).not.toHaveBeenCalled();
    expect(useImageStudioDraftStore.getState().owners).toEqual({});
  });

  it("preserves an unsaved form when only the query or locale changes", async () => {
    window.history.replaceState({}, "", "/login");
    render(<App />);
    const password = await screen.findByLabelText("密码", {}, { timeout: ROUTE_LOAD_TIMEOUT_MS });
    fireEvent.change(password, { target: { value: "synthetic-unsaved-draft" } });
    await act(async () => {
      window.history.pushState({}, "", "/login?from=synthetic");
      window.dispatchEvent(new PopStateEvent("popstate"));
      setLocale("en");
    });
    expect(screen.getByLabelText("Password")).toBe(password);
    expect(password).toHaveValue("synthetic-unsaved-draft");
  });

  it("loads the project list and provider settings navigation", async () => {
    window.history.replaceState({}, "", "/projects");
    server.use(
      http.get("/api/v1/auth/me", () => HttpResponse.json({ id: "admin", loginName: "admin", role: "ADMIN" })),
      http.get("/api/v1/projects", () => HttpResponse.json({ items: [], nextCursor: null })),
    );
    render(<App />);
    expect(await screen.findByRole("heading", { name: "项目" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Provider 配置" })).toHaveAttribute("href", "/settings/providers");
  });

  it("loads the call audit route and marks its navigation active", async () => {
    window.history.replaceState({}, "", "/settings/calls");
    server.use(
      http.get("/api/v1/auth/me", () => HttpResponse.json({ id: "admin", loginName: "admin", role: "ADMIN" })),
      http.get("/api/v1/call-logs", () =>
        HttpResponse.json({ items: [], page: 0, size: 20, totalElements: 0, totalPages: 0 }),
      ),
    );
    render(<App />);
    expect(
      await screen.findByRole("heading", { name: "调用日志" }, { timeout: ROUTE_LOAD_TIMEOUT_MS }),
    ).toBeInTheDocument();
    expect(await screen.findByText("没有匹配的调用记录")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "调用日志" })).toHaveAttribute("aria-current", "page");
  });

  it("loads the director settings route and its persisted defaults", async () => {
    window.history.replaceState({}, "", "/settings/director");
    server.use(
      http.get("/api/v1/auth/me", () => HttpResponse.json({ id: "admin", loginName: "admin", role: "ADMIN" })),
      http.get("/api/v1/settings/director", () =>
        HttpResponse.json({
          contextWindowTokens: 1_000_000,
          compactionThresholdPercent: 50,
          responseReserveTokens: 8192,
          recoveryWindowMinutes: 1440,
          maxModelRetries: 288,
          retryMaxDelaySeconds: 300,
          maxRepairAttempts: 4,
          version: 1,
        }),
      ),
    );
    render(<App />);
    expect(
      await screen.findByRole("heading", { name: "导演设置" }, { timeout: ROUTE_LOAD_TIMEOUT_MS }),
    ).toBeInTheDocument();
    expect(await screen.findByLabelText("上下文窗口（Token）")).toHaveValue(1_000_000);
    expect(screen.getByRole("link", { name: "导演设置" })).toHaveAttribute("aria-current", "page");
  });

  it("loads the system logs route and marks its navigation active", async () => {
    window.history.replaceState({}, "", "/settings/logs");
    server.use(
      http.get("/api/v1/auth/me", () => HttpResponse.json({ id: "admin", loginName: "admin", role: "ADMIN" })),
      http.get("/api/v1/settings/system-logs", () =>
        HttpResponse.json({
          processId: "fixture-process",
          startedAt: "2026-09-30T00:00:00Z",
          checkedAt: "2026-09-30T00:00:00Z",
          capacity: 2000,
          retainedCount: 0,
          droppedCount: 0,
          matchedCount: 0,
          entries: [],
        }),
      ),
    );
    render(<App />);
    expect(
      await screen.findByRole("heading", { name: "系统日志" }, { timeout: ROUTE_LOAD_TIMEOUT_MS }),
    ).toBeInTheDocument();
    expect(await screen.findByText("暂无控制台输出")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "系统日志" })).toHaveAttribute("aria-current", "page");
  });
});
