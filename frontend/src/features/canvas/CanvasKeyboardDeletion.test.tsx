import { QueryClientProvider } from "@tanstack/react-query";
import { act, createEvent, fireEvent, render, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { MemoryRouter, Route, Routes } from "react-router";
import { beforeEach, describe, expect, it } from "vitest";
import { createQueryClient } from "../../app/queryClient";
import type { Artifact, CanvasItem, ProjectSnapshot } from "../../shared/api/client";
import { server } from "../../test/server";
import { useCanvasStore } from "./canvasStore";
import { ProjectWorkspacePage } from "./ProjectWorkspacePage";

const now = "2026-09-27T00:00:00Z";
const imageVersionId = "11111111-1111-4111-8111-111111111111";

function artifact(
  id: string,
  kind: Artifact["kind"],
  title: string,
  resourceDefaultVersionId: string | null,
  resourceDefaultVersion: Artifact["resourceDefaultVersion"],
): Artifact {
  return {
    id,
    projectId: "project-1",
    kind,
    title,
    resourceDefaultVersionId,
    resourceDefaultVersion,
    version: 2,
    createdAt: now,
    updatedAt: now,
  };
}

/** One image card, one Agent card bound to it, and one video holding an exact-version input. */
function items(linked: boolean): CanvasItem[] {
  const image = artifact("image-id", "IMAGE", "参考图", imageVersionId, {
    id: imageVersionId,
    versionNo: 1,
    schemaVersion: 1,
    content: { sourceType: "UPLOAD", assetId: "asset-id" },
    inputReferences: [],
    createdByKind: "USER",
    runId: null,
    createdAt: now,
  });
  const videoVersionId = "22222222-2222-4222-8222-222222222222";
  return [
    {
      id: "image-card",
      subjectType: "ARTIFACT",
      subjectId: "image-id",
      x: 0,
      y: 0,
      title: "图片",
      width: 280,
      height: 180,
      zIndex: 0,
      groupId: null,
      locked: false,
      selectedVersionId: null,
      selectedVersion: null,
      version: 3,
      artifact: image,
    },
    {
      id: "video-card",
      subjectType: "ARTIFACT",
      subjectId: "video-id",
      x: 800,
      y: 0,
      title: "视频",
      width: 280,
      height: 180,
      zIndex: 2,
      groupId: null,
      locked: false,
      selectedVersionId: null,
      selectedVersion: null,
      version: 5,
      artifact: artifact("video-id", "VIDEO", "视频", videoVersionId, {
        id: videoVersionId,
        versionNo: 1,
        schemaVersion: 1,
        content: {
          assetId: "asset-id",
          prompt: "缓慢推近",
          workflowVersion: "mock-video-v1",
          parameters: {},
          sourceTaskId: "task-id",
        },
        inputReferences: linked ? [{ versionId: imageVersionId, role: "sourceImage", order: 0, kind: "IMAGE" }] : [],
        createdByKind: "USER",
        runId: null,
        createdAt: now,
      }),
    },
  ];
}

function snapshot(getItems: () => CanvasItem[]): ProjectSnapshot {
  return {
    project: {
      id: "project-1",
      name: "删除项目",
      status: "ACTIVE",
      aspectRatio: "LANDSCAPE_16_9",
      version: 1,
      createdAt: now,
      updatedAt: now,
    },
    canvas: { items: getItems() },
    connections: [],
    director: null,
    activeRun: null,
    activeTasks: [],
    unknownTasks: [],
    snapshotSeq: 0,
  };
}

const canvasCommands: Array<Record<string, unknown>> = [];
const agentPatches: Array<Record<string, unknown>> = [];
const revisions: Array<{ artifactId: string; body: Record<string, unknown> }> = [];

function stubProject(getItems: () => CanvasItem[]) {
  server.use(
    http.get("/api/v1/auth/me", () =>
      HttpResponse.json({
        id: "owner-id",
        loginName: "admin",
        role: "ADMIN",
      }),
    ),
    http.get("/api/v1/auth/csrf", () =>
      HttpResponse.json({
        headerName: "X-XSRF-TOKEN",
        token: "test-token",
      }),
    ),
    http.get("/api/v1/projects/:projectId", () => HttpResponse.json(snapshot(getItems).project)),
    http.get("/api/v1/projects/:projectId/snapshot", () => HttpResponse.json(snapshot(getItems))),
    http.get("/api/v1/projects/:projectId/canvas/items", () => HttpResponse.json({ items: getItems() })),
    http.get("/api/v1/projects/:projectId/exports", () => HttpResponse.json([])),
    http.get("/api/v1/projects/:projectId/export-proposals", () => HttpResponse.json([])),
    http.get("/api/v1/projects/:projectId/usage", () => HttpResponse.json([])),
    http.post("/api/v1/projects/:projectId/canvas/commands", async ({ request }) => {
      const body = (await request.json()) as { commands: Array<Record<string, unknown>> };
      canvasCommands.push(...body.commands);
      return HttpResponse.json({
        items: items(false).filter(item => !body.commands.some(command => command.itemId === item.id)),
      });
    }),
    http.patch("/api/v1/projects/:projectId/agents/:agentId", async ({ request }) => {
      const body = (await request.json()) as Record<string, unknown>;
      agentPatches.push(body);
      return HttpResponse.json({});
    }),
    http.post("/api/v1/projects/:projectId/artifacts/:artifactId/revisions", async ({ request, params }) => {
      const body = (await request.json()) as Record<string, unknown>;
      revisions.push({ artifactId: String(params.artifactId), body });
      return HttpResponse.json(items(false)[1]!.artifact, { status: 201 });
    }),
  );
}

function renderWorkspace() {
  const client = createQueryClient();
  client.setDefaultOptions({ queries: { retry: false } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={["/projects/project-1"]}>
        <Routes>
          <Route path="/projects/:projectId" element={<ProjectWorkspacePage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

async function selectNode(id: string) {
  await waitFor(() => expect(document.querySelector(`.react-flow__node[data-id='${id}']`)).not.toBeNull());
  useCanvasStore.setState({ selectedIds: [id] });
  await waitFor(() => expect(document.querySelector(`.react-flow__node[data-id='${id}']`)).toHaveClass("selected"));
}

function press(key: string, options: KeyboardEventInit = {}, target: Document | HTMLElement = document) {
  const shortcut = createEvent.keyDown(target, { key, code: key, ...options });
  fireEvent(target, shortcut);
  fireEvent.keyUp(target, { key, code: key, ...options });
  return shortcut;
}

describe("canvas keyboard deletion", () => {
  beforeEach(() => {
    canvasCommands.length = 0;
    agentPatches.length = 0;
    revisions.length = 0;
    useCanvasStore.setState({ selectedIds: [], drafts: {}, saveState: "saved" });
  });

  it("removes the selected card through the canvas command API on Backspace", async () => {
    stubProject(() => items(true));
    renderWorkspace();
    await selectNode("image-card");
    press("Backspace");
    await waitFor(() => expect(canvasCommands).toHaveLength(1));
    expect(canvasCommands[0]).toEqual({ type: "REMOVE", itemId: "image-card", expectedVersion: 3 });
  });

  it.each(["button", "relation"])("keeps the previous card safe when focus moves to a %s", async kind => {
    stubProject(() => items(true));
    renderWorkspace();
    await selectNode("image-card");
    const target = document.createElement(kind === "button" ? "button" : "div");
    if (kind === "relation") {
      target.className = "react-flow__edge";
      target.dataset.id = "pending-selection";
    }
    document.querySelector(".workspace-canvas")!.append(target);
    try {
      expect(press("Backspace", {}, target).defaultPrevented).toBe(true);
      expect(press("Delete", {}, target).defaultPrevented).toBe(true);
      await act(async () => {});
      expect(canvasCommands).toHaveLength(0);
      expect(useCanvasStore.getState().selectedIds).toEqual(["image-card"]);
    } finally {
      target.remove();
    }
  });

  it("blocks the whole deletion before a paused body or its neighbours can be lost", async () => {
    const [image, video] = items(true);
    const textCard = {
      ...image!,
      id: "text-card",
      title: "分镜稿",
      artifact: artifact("text", "TEXT", "分镜稿", imageVersionId, {
        ...image!.artifact!.resourceDefaultVersion!,
        content: { format: "PLAIN_TEXT", text: "第一幕" },
      }),
    };
    stubProject(() => [textCard, video!]);
    renderWorkspace();
    await selectNode("text-card");
    fireEvent.doubleClick(document.querySelector(".content-card-text")!);
    const editor = document.querySelector<HTMLTextAreaElement>(".text-card-editor textarea")!;
    fireEvent.change(editor, { target: { value: "未保存分镜" } });
    await selectNode(video!.id);
    await waitFor(() => expect(document.querySelector(".text-card-paused")).toHaveTextContent("未保存分镜"));
    press("a", { ctrlKey: true });
    await waitFor(() => expect(useCanvasStore.getState().selectedIds).toHaveLength(2));
    press("Backspace");
    await waitFor(() => expect(document.querySelector(".canvas-error-notice")).toHaveTextContent("分镜稿"));
    expect(canvasCommands).toHaveLength(0);
    expect(revisions).toHaveLength(0);
    fireEvent.doubleClick(document.querySelector(".text-card-paused")!);
    expect(editor).toHaveValue("未保存分镜");
    fireEvent.change(editor, { target: { value: "第一幕" } });
    await waitFor(() => expect(document.querySelector(".canvas-error-notice")).toBeNull());
    press("Delete");
    await waitFor(() => expect(canvasCommands).toHaveLength(1));
  });

  it("removes the selected card on Delete as well", async () => {
    stubProject(() => items(true));
    renderWorkspace();
    await selectNode("image-card");
    press("Delete");
    await waitFor(() => expect(canvasCommands).toHaveLength(1));
    expect(canvasCommands[0]).toEqual({ type: "REMOVE", itemId: "image-card", expectedVersion: 3 });
  });

  it("removes only the card, never the bindings and references hanging off it", async () => {
    stubProject(() => items(true));
    renderWorkspace();
    await selectNode("image-card");
    press("Backspace");
    await waitFor(() => expect(canvasCommands).toHaveLength(1));
    // 移除卡片保留 Artifact，绑定与引用仍然有效：级联与被选中的关系线都不能写业务关系。
    expect(agentPatches).toHaveLength(0);
    expect(revisions).toHaveLength(0);
  });

  it("consumes held deletion keys without starting another removal", async () => {
    stubProject(() => items(true));
    renderWorkspace();
    await selectNode("image-card");
    expect(press("Backspace", { repeat: true }).defaultPrevented).toBe(true);
    await act(async () => {});
    expect(canvasCommands).toHaveLength(0);
    expect(press("Delete").defaultPrevented).toBe(true);
    await waitFor(() => expect(canvasCommands).toHaveLength(1));
  });

  it("waits for the server and ignores fresh delete gestures while removal is pending", async () => {
    stubProject(() => items(true));
    let finish: () => void = () => {};
    const pending = new Promise<void>(resolve => {
      finish = resolve;
    });
    server.use(
      http.post("/api/v1/projects/:projectId/canvas/commands", async ({ request }) => {
        const body = (await request.json()) as { commands: Array<Record<string, unknown>> };
        canvasCommands.push(...body.commands);
        await pending;
        return HttpResponse.json({ items: items(false).filter(item => item.id !== "image-card") });
      }),
    );
    renderWorkspace();
    await selectNode("image-card");
    press("Backspace");
    await waitFor(() => expect(canvasCommands).toHaveLength(1));
    expect(document.querySelector(".react-flow__node[data-id='image-card']")).toBeInTheDocument();
    expect(press("Delete").defaultPrevented).toBe(true);
    expect(press("Backspace", { repeat: true }).defaultPrevented).toBe(true);
    await act(async () => {});
    expect(canvasCommands).toHaveLength(1);
    finish();
    await waitFor(() =>
      expect(document.querySelector(".react-flow__node[data-id='image-card']")).not.toBeInTheDocument(),
    );
  });

  it("retains the selected node after failed deletion and never retries on held keys", async () => {
    stubProject(() => items(true));
    server.use(
      http.post("/api/v1/projects/:projectId/canvas/commands", async ({ request }) => {
        const body = (await request.json()) as { commands: Array<Record<string, unknown>> };
        canvasCommands.push(...body.commands);
        return HttpResponse.json(
          { code: "SYNTHETIC_FAILURE", title: "Synthetic deletion unavailable" },
          { status: 503 },
        );
      }),
    );
    renderWorkspace();
    await selectNode("image-card");
    expect(press("Delete").defaultPrevented).toBe(true);
    await waitFor(() => expect(useCanvasStore.getState().saveState).toBe("failed"));
    expect(document.querySelector(".react-flow__node[data-id='image-card']")).toHaveClass("selected");
    expect(press("Delete", { repeat: true }).defaultPrevented).toBe(true);
    await act(async () => {});
    expect(canvasCommands).toHaveLength(1);
  });

  it.each(["textarea", "contenteditable"])("preserves native text shortcuts in %s with a node selected", async kind => {
    stubProject(() => items(true));
    renderWorkspace();
    await selectNode("image-card");
    const input = document.createElement(kind === "textarea" ? "textarea" : "div");
    if (kind === "contenteditable") input.setAttribute("contenteditable", "true");
    document.querySelector(".workspace-canvas")!.append(input);
    try {
      for (const key of ["c", "v", "z", "y", "Backspace", "Delete"]) {
        expect(press(key, { ctrlKey: key.length === 1 }, input).defaultPrevented).toBe(false);
      }
      expect(press("z", { metaKey: true, shiftKey: true }, input).defaultPrevented).toBe(false);
      expect(press("Backspace", { isComposing: true }, document).defaultPrevented).toBe(false);
      await act(async () => {});
      expect(canvasCommands).toHaveLength(0);
      expect(useCanvasStore.getState().selectedIds).toEqual(["image-card"]);
    } finally {
      input.remove();
    }
  });
});
