import { QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createQueryClient } from "../../app/queryClient";
import { selectValue } from "../../test/controls";
import { server } from "../../test/server";
import { SystemSettingsPage } from "./SystemSettingsPage";
import type { LocalAsrSettings } from "./localAsrApi";

describe("SystemSettingsPage", () => {
  beforeEach(() => {
    // The initial General tab reads the local model status before navigation.
    server.use(
      http.get("/api/v1/settings/local-asr", () =>
        HttpResponse.json({
          mode: "MANUAL",
          enabled: false,
          version: 0,
          state: "MISSING",
          operationId: null,
          downloadedBytes: 0,
          totalBytes: 0,
          errorCode: null,
          readiness: "DISABLED",
          modelId: "synthetic-model",
          engineVersion: "0.0.0",
          source: "synthetic-source",
          sha256: "0".repeat(64),
          license: "MIT",
          memory: { admitted: false, usedBytes: null, limitBytes: null },
        } satisfies LocalAsrSettings),
      ),
    );
  });
  it("loads default prompts only in its tab and retains its edits across tab changes", async () => {
    const reads = vi.fn();
    server.use(
      http.get("/api/v1/auth/me", () => HttpResponse.json({ id: "admin", loginName: "admin", role: "ADMIN" })),
      http.get("/api/v1/settings/prompts", () => {
        reads();
        return HttpResponse.json({
          items: [
            {
              id: "director",
              key: "agent.director",
              kind: "AGENT",
              builtIn: true,
              name: "导演 Agent",
              description: "",
              content: "Synthetic workflow",
              version: 1,
              updatedAt: "2026-10-03T00:00:00Z",
            },
          ],
        });
      }),
    );
    render(
      <QueryClientProvider client={createQueryClient()}>
        <MemoryRouter>
          <SystemSettingsPage />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    const user = userEvent.setup();
    await screen.findByRole("tab", { name: "常规" });
    expect(reads).not.toHaveBeenCalled();
    await user.click(screen.getByRole("tab", { name: "提示词管理" }));
    await screen.findByDisplayValue("Synthetic workflow");
    fireEvent.change(screen.getByLabelText("提示词正文"), { target: { value: "My workflow draft" } });
    await user.click(screen.getByRole("tab", { name: "常规" }));
    await user.click(screen.getByRole("tab", { name: "提示词管理" }));
    expect(screen.getByLabelText("提示词正文")).toHaveValue("My workflow draft");
    expect(reads).toHaveBeenCalledOnce();
  });
  it("loads system templates only in its tab and creates a typed administrator template", async () => {
    const reads = vi.fn();
    const writes: unknown[] = [];
    server.use(
      http.get("/api/v1/auth/me", () => HttpResponse.json({ id: "admin", loginName: "admin", role: "ADMIN" })),
      http.get("/api/v1/reference-catalog/sources", () => HttpResponse.json({ items: [] })),
      http.get("/api/v1/settings/reference-catalog/cache", () =>
        HttpResponse.json({
          quotaBytes: 1000,
          usedBytes: 0,
          availableBytes: 1000,
          fileCount: 0,
          protectedBytes: 0,
          protectedFileCount: 0,
        }),
      ),
      http.get("/api/v1/settings/reference-catalog/cache/jobs", () => HttpResponse.json({ items: [] })),
      http.get("/api/v1/auth/csrf", () => HttpResponse.json({ token: "synthetic", headerName: "X-CSRF-TOKEN" })),
      http.get("/api/v1/media-templates", ({ request }) => {
        reads();
        expect(new URL(request.url).searchParams.get("scope")).toBe("SYSTEM");
        return HttpResponse.json({ items: [] });
      }),
      http.post("/api/v1/settings/media-templates", async ({ request }) => {
        const input = await request.json();
        writes.push(input);
        return HttpResponse.json({
          ...(input as object),
          id: "system-template",
          images: [],
          scope: "SYSTEM",
          version: 0,
          createdAt: "2026-10-02T00:00:00Z",
          updatedAt: "2026-10-02T00:00:00Z",
        });
      }),
    );
    render(
      <QueryClientProvider client={createQueryClient()}>
        <MemoryRouter>
          <SystemSettingsPage />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    const user = userEvent.setup();
    expect(reads).not.toHaveBeenCalled();
    await user.click(await screen.findByRole("tab", { name: "系统模板" }));
    expect(await screen.findByText("还没有模板")).toBeVisible();
    const search = screen.getByRole("searchbox", { name: "搜索模板" });
    await user.type(search, "unmatched");
    expect(await screen.findByText("暂无匹配的模板")).toBeVisible();
    await user.clear(search);
    expect(await screen.findByText("还没有模板")).toBeVisible();
    expect(reads).toHaveBeenCalledOnce();
    await user.click(screen.getByRole("button", { name: "创建系统模板" }));
    await user.type(screen.getByLabelText("模板名称"), "Synthetic video");
    await selectValue(screen.getByRole("combobox", { name: "模板类型", hidden: false }), "VIDEO");
    await user.type(screen.getByLabelText("模板提示词"), "Slow camera movement");
    await user.click(screen.getByRole("button", { name: "保存模板" }));
    await waitFor(() =>
      expect(writes).toEqual([
        { name: "Synthetic video", targetKind: "VIDEO", prompt: "Slow camera movement", imageIds: [] },
      ]),
    );
  });
  it("keeps password inputs when a delayed diagnostic snapshot arrives", async () => {
    let finishRead: (() => void) | undefined;
    const pending = new Promise<void>(resolve => {
      finishRead = resolve;
    });
    server.use(
      http.get("/api/v1/auth/me", () => HttpResponse.json({ id: "admin", loginName: "admin", role: "ADMIN" })),
      http.get("/api/v1/settings/diagnostics", async () => {
        await pending;
        return HttpResponse.json({
          checkedAt: "2026-09-24T00:00:00Z",
          database: "AVAILABLE",
          storage: "AVAILABLE",
          llmMode: "MOCK",
          llmConfigured: true,
          llmToolCallingVerified: false,
          mediaMode: "MOCK",
          imageConfigured: true,
          videoConfigured: true,
          recentErrors: [],
        });
      }),
    );
    render(
      <QueryClientProvider client={createQueryClient()}>
        <MemoryRouter initialEntries={["/settings/general?tab=diagnostics"]}>
          <SystemSettingsPage />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    await userEvent.setup().click(await screen.findByRole("tab", { name: "账户安全" }));
    const currentPassword = await screen.findByLabelText("当前密码");
    await userEvent.setup().type(currentPassword, "temporary-input");
    await userEvent.setup().click(screen.getByRole("tab", { name: "系统诊断" }));
    finishRead?.();
    await screen.findByText("路径检查正常");
    await userEvent.setup().click(await screen.findByRole("tab", { name: "账户安全" }));
    expect(screen.getByLabelText("当前密码")).toBe(currentPassword);
    expect(currentPassword).toHaveValue("temporary-input");
  });

  it("renders configured media states and refreshes with GET only", async () => {
    const requests = vi.fn();
    server.use(
      http.get("/api/v1/auth/me", () => HttpResponse.json({ id: "admin", loginName: "admin", role: "ADMIN" })),
      http.get("/api/v1/settings/diagnostics", () => {
        requests();
        return HttpResponse.json({
          checkedAt: "2026-09-24T00:00:00Z",
          database: "AVAILABLE",
          storage: "UNAVAILABLE",
          llmMode: "CONFIGURED",
          llmConfigured: true,
          llmToolCallingVerified: false,
          mediaMode: "CONFIGURED",
          imageConfigured: true,
          videoConfigured: false,
          recentErrors: [{ status: "UNKNOWN", count: 2, lastAt: "2026-09-24T00:00:00Z" }],
        });
      }),
    );

    render(
      <QueryClientProvider client={createQueryClient()}>
        <MemoryRouter initialEntries={["/settings/general?tab=diagnostics"]}>
          <SystemSettingsPage />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(await screen.findByText("路径检查异常")).toBeInTheDocument();
    expect(screen.getByText(/工具协议未验证/)).toBeInTheDocument();
    expect(screen.getByText(/未知：2 项/)).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent("Mock");
    expect(document.body).not.toHaveTextContent("apiKey");
    await userEvent.setup().click(screen.getByRole("button", { name: "刷新状态" }));
    expect(requests).toHaveBeenCalledTimes(2);
  });

  it("shows an actionable read failure without triggering Provider diagnostics", async () => {
    server.use(
      http.get("/api/v1/auth/me", () => HttpResponse.json({ id: "admin", loginName: "admin", role: "ADMIN" })),
      http.get("/api/v1/settings/diagnostics", () =>
        HttpResponse.json(
          {
            title: "Unavailable",
            status: 503,
            code: "DATABASE_UNAVAILABLE",
          },
          { status: 503 },
        ),
      ),
    );
    render(
      <QueryClientProvider client={createQueryClient()}>
        <MemoryRouter initialEntries={["/settings/general?tab=diagnostics"]}>
          <SystemSettingsPage />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(await screen.findByRole("alert")).toHaveTextContent("数据库或会话可能不可用");
  });

  it("retains the last local snapshot when a refresh fails", async () => {
    let fail = false;
    server.use(
      http.get("/api/v1/auth/me", () => HttpResponse.json({ id: "admin", loginName: "admin", role: "ADMIN" })),
      http.get("/api/v1/settings/diagnostics", () =>
        fail
          ? HttpResponse.json({ title: "Unavailable", status: 503 }, { status: 503 })
          : HttpResponse.json({
              checkedAt: "2026-09-24T00:00:00Z",
              database: "AVAILABLE",
              storage: "AVAILABLE",
              llmMode: "MOCK",
              llmConfigured: true,
              llmToolCallingVerified: false,
              mediaMode: "MOCK",
              imageConfigured: true,
              videoConfigured: true,
              recentErrors: [],
            }),
      ),
    );
    render(
      <QueryClientProvider client={createQueryClient()}>
        <MemoryRouter initialEntries={["/settings/general?tab=diagnostics"]}>
          <SystemSettingsPage />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(await screen.findByText("路径检查正常")).toBeInTheDocument();
    expect(screen.getByText("暂无异常任务记录。")).toBeInTheDocument();
    fail = true;
    await userEvent.setup().click(screen.getByRole("button", { name: "刷新状态" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("保留上一次读取的状态");
    expect(screen.getByText("路径检查正常")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("button", { name: "刷新状态" })).toBeEnabled());
  });

  it("defaults to general, reads by category and preserves drafts across tab changes", async () => {
    const diagnostics = vi.fn();
    const retention = vi.fn();
    server.use(
      http.get("/api/v1/auth/me", () => HttpResponse.json({ id: "admin", loginName: "admin", role: "ADMIN" })),
      http.get("/api/v1/settings/call-log-retention", () => {
        retention();
        return HttpResponse.json({ retentionDays: null, version: 1 });
      }),
      http.get("/api/v1/settings/diagnostics", () => {
        diagnostics();
        return HttpResponse.json({
          checkedAt: "2026-10-01T00:00:00Z",
          database: "AVAILABLE",
          storage: "AVAILABLE",
          llmMode: "MOCK",
          llmConfigured: true,
          llmToolCallingVerified: false,
          mediaMode: "MOCK",
          imageConfigured: true,
          videoConfigured: true,
          recentErrors: [],
        });
      }),
    );
    render(
      <QueryClientProvider client={createQueryClient()}>
        <MemoryRouter>
          <SystemSettingsPage />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    const user = userEvent.setup();
    expect(await screen.findByRole("tab", { name: "常规" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("link", { name: "系统设置" })).toHaveAttribute("href", "/settings/general");
    expect(diagnostics).not.toHaveBeenCalled();
    expect(retention).not.toHaveBeenCalled();
    await user.click(screen.getByRole("tab", { name: "调用日志" }));
    const select = screen.getByRole("combobox", { name: "保留时长" });
    await waitFor(() => expect(select).toBeEnabled());
    await selectValue(select, "custom");
    const input = screen.getByRole("spinbutton");
    await user.clear(input);
    await user.type(input, "77");
    await user.click(screen.getByRole("tab", { name: "常规" }));
    await user.click(screen.getByRole("tab", { name: "调用日志" }));
    expect(screen.getByRole("spinbutton")).toHaveValue(77);
    expect(diagnostics).not.toHaveBeenCalled();
    const logTab = screen.getByRole("tab", { name: "调用日志" });
    logTab.focus();
    await user.keyboard("{ArrowDown}");
    expect(screen.getByRole("tab", { name: "系统诊断" })).toHaveFocus();
    await waitFor(() => expect(screen.getByRole("tab", { name: "系统诊断" })).toHaveAttribute("aria-selected", "true"));
    await waitFor(() => expect(diagnostics).toHaveBeenCalledTimes(1));
  });
});
it("keeps cache maintenance in system settings and opens a simple source chooser", async () => {
  server.use(
    http.get("/api/v1/auth/me", () => HttpResponse.json({ id: "admin", role: "ADMIN" })),
    http.get("/api/v1/media-templates", () => HttpResponse.json({ items: [] })),
    http.get("/api/v1/reference-catalog/sources", () => HttpResponse.json({ items: [] })),
    http.get("/api/v1/settings/reference-catalog/cache", () =>
      HttpResponse.json({
        quotaBytes: 1000,
        usedBytes: 0,
        availableBytes: 1000,
        fileCount: 0,
        protectedBytes: 0,
        protectedFileCount: 0,
      }),
    ),
    http.get("/api/v1/settings/reference-catalog/cache/jobs", () => HttpResponse.json({ items: [] })),
  );
  render(
    <QueryClientProvider client={createQueryClient()}>
      <MemoryRouter initialEntries={["/settings/system?tab=templates"]}>
        <SystemSettingsPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  expect(await screen.findByRole("heading", { name: "本地图片缓存" })).toBeInTheDocument();
  const user = userEvent.setup();
  await user.click(await screen.findByRole("button", { name: "管理来源" }));
  expect(screen.getByRole("dialog", { name: "参考素材来源" })).toBeInTheDocument();
  expect(screen.getAllByRole("combobox")).toHaveLength(1);
  expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
});
