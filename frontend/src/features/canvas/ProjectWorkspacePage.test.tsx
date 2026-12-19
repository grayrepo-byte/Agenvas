import { createClientId } from "../../shared/lib/clientId";
import type { ArtifactCanvasItem } from "./versionedArtifact";
import { QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactFlowInstance, ReactFlowProps } from "@xyflow/react";
import { http, HttpResponse } from "msw";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createQueryClient } from "../../app/queryClient";
import type {
  Agent,
  CanvasCommand,
  CanvasEditRequest,
  CanvasItem,
  CreateRunRequest,
  ProjectSnapshot,
} from "../../shared/api/client";
import { setLocale, t } from "../../shared/i18n";
import { changeControl } from "../../test/controls";
import { imageFunctionSettings } from "../../test/imageFunctionsFixture";
import { server } from "../../test/server";
import { ProjectWorkspacePage } from "./ProjectWorkspacePage";
import { CANVAS_SELECTION_MODE, useCanvasStore } from "./canvasStore";

vi.mock("./DirectorWorkbench", () => ({
  DirectorWorkbench: ({
    canvasItemId,
    sourceVersionId,
    onClose,
  }: {
    canvasItemId: string;
    sourceVersionId: string | null;
    onClose: () => void;
  }) => (
    <div role="dialog" aria-label="3D 导演台" data-item={canvasItemId} data-source={sourceVersionId ?? ""}>
      <button onClick={onClose}>Close director</button>
    </div>
  ),
}));

const viewportProbe = vi.hoisted(() => ({
  center: vi.fn<ReactFlowInstance["setCenter"]>(),
  instance: null as ReactFlowInstance | null,
}));

// Keep React Flow's real layout and viewport behavior while observing application centering.
vi.mock("@xyflow/react", async importOriginal => {
  const real = await importOriginal<typeof import("@xyflow/react")>();
  return {
    ...real,
    ReactFlow: (props: ReactFlowProps) => (
      <real.ReactFlow
        {...props}
        onInit={instance => {
          viewportProbe.instance = instance;
          props.onInit?.({
            ...instance,
            setCenter: (...args) => {
              viewportProbe.center(...args);
              return instance.setCenter(...args);
            },
          });
        }}
      />
    ),
  };
});

async function openLocalUpload(user: ReturnType<typeof userEvent.setup>) {
  await screen.findByText("Reference project");
  const pane = screen.getByLabelText("项目画布").querySelector(".react-flow__pane")!;
  fireEvent.contextMenu(pane, { clientX: 235, clientY: 165 });
  const input = screen.getByLabelText("上传") as HTMLInputElement;
  const picker = vi.spyOn(input, "click");
  await user.click(screen.getByRole("menuitem", { name: "上传" }));
  expect(picker).toHaveBeenCalledOnce();
  picker.mockRestore();
  expect(document.querySelector(".workspace-drawer")).toBeNull();
  return input;
}

const imageVersionId = "11111111-1111-4111-8111-111111111111";

let projectName = "Workspace snapshot";
let readCanvasItems: () => CanvasItem[] = () => [];
let readConnections: () => ProjectSnapshot["connections"] = () => [];
const fixtureProject = (id: string): ProjectSnapshot["project"] => ({
  id,
  name: projectName,
  status: "ACTIVE",
  aspectRatio: "LANDSCAPE_16_9",
  version: 0,
  createdAt: "2026-09-23T00:00:00Z",
  updatedAt: "2026-09-23T00:00:00Z",
});

/** The initial snapshot and subsequent GETs describe the same synthetic server state. */
function projectProjection(name: string) {
  projectName = name;
  return http.get("/api/v1/projects/:projectId", ({ params }) =>
    HttpResponse.json(fixtureProject(String(params.projectId))),
  );
}
function canvasProjection(readItems: () => CanvasItem[]) {
  readCanvasItems = readItems;
  return http.get("/api/v1/projects/:projectId/canvas/items", () => HttpResponse.json({ items: readItems() }));
}
function connectionsProjection(readItems: () => ProjectSnapshot["connections"]) {
  readConnections = readItems;
  return http.get("/api/v1/projects/:projectId/canvas/connections", () => HttpResponse.json({ items: readItems() }));
}

/** One persisted image artifact with an archived UPLOAD version. */
function imageCard(): ArtifactCanvasItem {
  const now = "2026-09-24T00:00:00Z";
  return {
    id: "image-card",
    subjectType: "ARTIFACT",
    subjectId: "image-id",
    title: "Hero",
    x: 20,
    y: 20,
    width: 320,
    height: 240,
    zIndex: 0,
    groupId: null,
    locked: false,
    selectedVersionId: imageVersionId,
    version: 0,
    artifact: {
      id: "image-id",
      projectId: "project-1",
      kind: "IMAGE",
      title: "Hero",
      resourceDefaultVersionId: imageVersionId,
      version: 3,
      createdAt: now,
      updatedAt: now,
      resourceDefaultVersion: {
        id: imageVersionId,
        versionNo: 1,
        schemaVersion: 1,
        content: { sourceType: "UPLOAD", assetId: "asset-id" },
        inputReferences: [],
        createdByKind: "USER",
        runId: null,
        createdAt: now,
      },
    },
    selectedVersion: {
      id: imageVersionId,
      versionNo: 1,
      schemaVersion: 1,
      content: { sourceType: "UPLOAD", assetId: "asset-id" },
      inputReferences: [],
      createdByKind: "USER",
      runId: null,
      createdAt: now,
    },
  };
}

function textCard(): ArtifactCanvasItem {
  const item = imageCard();
  return {
    ...item,
    id: "text-card",
    subjectId: "text-id",
    title: "Notes",
    width: 280,
    height: 180,
    artifact: {
      ...item.artifact,
      id: "text-id",
      kind: "TEXT",
      title: "Notes",
      resourceDefaultVersionId: "text-v2",
      resourceDefaultVersion: {
        ...item.artifact.resourceDefaultVersion!,
        id: "text-v2",
        content: { format: "PLAIN_TEXT", text: "直接在节点里写" },
        inputReferences: [],
      },
    },
  };
}

function measureCreationCanvas() {
  const canvas = screen.getByLabelText("项目画布");
  const bounds = new DOMRect(100, 60, 1000, 700);
  // Per-element overrides must not change the shared renderer measurement spy.
  canvas.getBoundingClientRect = () => bounds;
  const flow = canvas.querySelector(".react-flow");
  if (!(flow instanceof HTMLElement)) throw new Error("Missing canvas viewport");
  flow.getBoundingClientRect = () => bounds;
}

afterEach(() => vi.unstubAllGlobals());

describe("ProjectWorkspacePage", () => {
  beforeEach(() => {
    // Exercise node creation, layout saves and media commands as served over LAN HTTP.
    vi.stubGlobal("crypto", { getRandomValues: crypto.getRandomValues.bind(crypto) });
    // AudioPlayer pauses its element on unmount. jsdom has no media playback implementation.
    vi.spyOn(HTMLAudioElement.prototype, "pause").mockImplementation(() => {});
    // React Flow caches this extent on mount. A zero-sized jsdom renderer makes d3-zoom divide by zero.
    const measure = HTMLElement.prototype.getBoundingClientRect;
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      return this.classList.contains("react-flow__renderer") ? new DOMRect(0, 0, 500, 500) : measure.call(this);
    });
    projectName = "Workspace snapshot";
    readCanvasItems = () => [];
    readConnections = () => [];
    viewportProbe.center.mockClear();
    viewportProbe.instance = null;
    useCanvasStore.setState({
      selectedIds: [],
      selectionMode: CANVAS_SELECTION_MODE.SINGLE,
      drafts: {},
      saveState: "saved",
    });
    server.use(
      http.get("/api/v1/projects/:projectId/assets/:assetId", ({ params }) =>
        HttpResponse.json({
          id: params.assetId,
          width: 1024,
          height: 1024,
        }),
      ),
      http.get("/api/v1/projects/:projectId/agents/:agentId/conversations", ({ params }) =>
        HttpResponse.json({
          items: [
            {
              id: `conversation-${params.agentId}`,
              projectId: params.projectId,
              agentInstanceId: params.agentId,
              title: "之前的创作",
              version: 0,
              turnCount: 0,
              createdAt: "2026-09-23T00:00:00Z",
              updatedAt: "2026-09-23T00:00:00Z",
            },
          ],
          currentConversationId: `conversation-${params.agentId}`,
          nextCursor: null,
        }),
      ),
      http.get("/api/v1/projects/:projectId/agents/:agentId/conversations/:conversationId/runs", () =>
        HttpResponse.json({ items: [], nextCursor: null }),
      ),
      http.get("/api/v1/projects/:projectId/runs", () => HttpResponse.json({ items: [] })),
      http.get("/api/v1/projects/:projectId/runs/:runId/tasks", () => HttpResponse.json([])),
      http.get("/api/v1/projects/:projectId/runs/:runId/actions", () => HttpResponse.json([])),
      http.get("/api/v1/projects/:projectId/runs/:runId/plans", () => HttpResponse.json([])),
      // The mock generation model below has no image post-processing bindings.
      http.get("/api/v1/settings/media-functions", () => HttpResponse.json([])),
      http.get("/api/v1/settings/media-connections", () =>
        HttpResponse.json({
          connections: [
            {
              id: "mock",
              name: "Mock",
              platform: "MOCK",
              enabled: true,
              version: 0,
              connectionVersion: 1,
              origin: null,
              keyMask: null,
              connectivityStatus: "NOT_CHECKED",
              realGenerationTested: false,
              capabilities: [
                {
                  id: "mock-image",
                  name: "Mock 图片",
                  enabled: true,
                  version: 0,
                  capabilityVersion: 1,
                  adapterId: "MOCK_IMAGE",
                  kind: "IMAGE_GENERATION",
                  minimumSeconds: 0,
                  maximumSeconds: 0,
                  mappingSha256: "a".repeat(64),
                  settings: {},
                },
              ],
            },
          ],
          defaults: [{ kind: "IMAGE_GENERATION", capabilityId: "mock-image", version: 0 }],
        }),
      ),
      http.get("/api/v1/projects/:projectId/artifacts", () => HttpResponse.json({ items: [], nextCursor: null })),
      http.get("/api/v1/projects/:projectId/resources", () => HttpResponse.json({ items: [], nextCursor: null })),
      http.get("/api/v1/settings/llm", () => HttpResponse.json({ configured: false, version: 0 })),
      http.get("/api/v1/settings/diagnostics", () => HttpResponse.json({ llmMode: "MOCK" })),
      http.get("/api/v1/projects/:projectId/artifacts/:artifactId/text-generations", () => HttpResponse.json([])),
      http.get("/api/v1/projects/:projectId/artifacts/:artifactId/run", () => HttpResponse.json([])),
      http.get("/api/v1/projects/:projectId/canvas-items/:canvasItemId/media-draft", ({ params }) =>
        HttpResponse.json({
          projectId: params.projectId,
          canvasItemId: params.canvasItemId,
          prompt: "",
          parameters: {},
          videoInputMode: null,
          mediaInputs: [],
          mentions: [],
          durationSeconds: null,
          capabilityId: null,
          displayMode: "RESULT",
          version: 0,
          createdAt: "2026-09-23T00:00:00Z",
          updatedAt: "2026-09-23T00:00:00Z",
        }),
      ),
      http.get("/api/v1/projects/:projectId/exports", () => HttpResponse.json([])),
      http.get("/api/v1/projects/:projectId/export-proposals", () => HttpResponse.json([])),
      http.get("/api/v1/projects/:projectId/usage", () => HttpResponse.json([])),
      http.get("/api/v1/projects/:projectId/snapshot", ({ params }) =>
        HttpResponse.json({
          project: fixtureProject(String(params.projectId)),
          canvas: { items: readCanvasItems() },
          connections: readConnections(),
          director: null,
          activeRun: null,
          activeTasks: [],
          unknownTasks: [],
          snapshotSeq: 0,
        }),
      ),
    );
  });

  it("anchors the dock menu beside its button and creates at the visible canvas center", async () => {
    const creates = vi.fn();
    const placements = vi.fn();
    server.use(
      http.get("/api/v1/auth/me", () => HttpResponse.json({ id: "admin", loginName: "admin", role: "ADMIN" })),
      http.get("/api/v1/auth/csrf", () => HttpResponse.json({ headerName: "X-XSRF-TOKEN", token: "test-token" })),
      projectProjection("Creation project"),
      canvasProjection(() => []),
      http.post("/api/v1/projects/:projectId/artifacts", async ({ request }) => {
        creates(await request.json());
        return HttpResponse.json({ id: "created-artifact" }, { status: 201 });
      }),
      http.post("/api/v1/projects/:projectId/canvas/commands", async ({ request }) => {
        placements(await request.json());
        return HttpResponse.json({ items: [] });
      }),
    );
    const user = userEvent.setup();
    render(
      <QueryClientProvider client={createQueryClient()}>
        <MemoryRouter initialEntries={["/projects/project-1"]}>
          <Routes>
            <Route path="/projects/:projectId" element={<ProjectWorkspacePage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    await screen.findByRole("group", { name: "添加卡片" });
    expect(screen.getByRole("button", { name: "项目角色" })).toBeVisible();
    expect(screen.getByRole("button", { name: "分镜制作台" })).toBeEnabled();
    measureCreationCanvas();
    const add = screen.getByRole("button", { name: "添加卡片" });
    add.getBoundingClientRect = () => new DOMRect(124, 300, 36, 36);
    await waitFor(() => expect(viewportProbe.instance).not.toBeNull());
    await act(async () => {
      await viewportProbe.instance?.setViewport({ x: 40, y: 20, zoom: 2 });
    });
    fireEvent.click(add);
    await user.keyboard("{Escape}");
    expect(add).toHaveFocus();
    await user.click(add);
    const menu = screen.getByRole("listbox", { name: "添加卡片" }).closest(".workspace-create-menu");
    expect(menu).toHaveStyle({ left: "72px", top: "240px" });
    expect(add).toHaveAttribute("aria-expanded", "true");
    await user.click(add);
    expect(add).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("listbox", { name: "添加卡片" })).not.toBeInTheDocument();
    await user.click(add);
    expect(creates).not.toHaveBeenCalled();
    expect(placements).not.toHaveBeenCalled();
    await user.click(screen.getByRole("option", { name: "文字" }));
    await waitFor(() => expect(placements).toHaveBeenCalledOnce());
    expect(creates).toHaveBeenCalledExactlyOnceWith({
      kind: "TEXT",
      title: "新文字",
      content: { format: "PLAIN_TEXT", text: "" },
    });
    expect(placements).toHaveBeenCalledWith({
      commands: [
        expect.objectContaining({
          type: "PLACE_ARTIFACT",
          artifactId: "created-artifact",
          x: 20,
          y: 30,
        }),
      ],
    });
    expect(screen.queryByRole("listbox", { name: "添加卡片" })).not.toBeInTheDocument();
  });

  it("opens the director from the canvas rail after creating and placing its blank image", async () => {
    let placed: CanvasItem | null = null;
    server.use(
      http.get("/api/v1/auth/me", () => HttpResponse.json({ id: "admin", loginName: "admin", role: "ADMIN" })),
      http.get("/api/v1/auth/csrf", () => HttpResponse.json({ headerName: "X-XSRF-TOKEN", token: "synthetic" })),
      projectProjection("Director project"),
      canvasProjection(() => (placed ? [placed] : [])),
      http.post("/api/v1/projects/:projectId/artifacts", async ({ request }) => {
        expect(await request.json()).toEqual({ kind: "IMAGE", title: "3D 导演台", content: null });
        return HttpResponse.json({ id: "director-artifact" }, { status: 201 });
      }),
      http.post("/api/v1/projects/:projectId/canvas/commands", async ({ request }) => {
        const body = (await request.json()) as { commands: CanvasCommand[] };
        const command = body.commands[0];
        if (!command || command.type !== "PLACE_ARTIFACT") throw new Error("Missing placement");
        placed = {
          ...imageCard(),
          id: command.itemId,
          subjectId: "director-artifact",
          title: "3D 导演台",
          selectedVersionId: null,
          selectedVersion: null,
          x: command.x,
          y: command.y,
          width: command.width,
          height: command.height,
          artifact: {
            ...imageCard().artifact,
            id: "director-artifact",
            title: "3D 导演台",
            resourceDefaultVersion: null,
            resourceDefaultVersionId: null,
          },
        };
        return HttpResponse.json({ items: [placed] });
      }),
    );
    const user = userEvent.setup();
    render(
      <QueryClientProvider client={createQueryClient()}>
        <MemoryRouter initialEntries={["/projects/project-1"]}>
          <Routes>
            <Route path="/projects/:projectId" element={<ProjectWorkspacePage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    await screen.findByText("Director project");
    await user.click(screen.getByRole("button", { name: "3D 导演台" }));
    const dialog = await screen.findByRole("dialog", { name: "3D 导演台" });
    expect(dialog.getAttribute("data-item")).toBeTruthy();
    expect(dialog).toHaveAttribute("data-source", "");
    expect(placed).not.toBeNull();
    await user.click(within(dialog).getByRole("button", { name: "Close director" }));
    expect(screen.queryByRole("dialog", { name: "3D 导演台" })).not.toBeInTheDocument();
  });

  it.each([
    {
      kind: "TEXT",
      label: "文字",
      content: { format: "PLAIN_TEXT", text: "" },
      x: 290,
      y: 215,
      width: 420,
      height: 270,
    },
    { kind: "IMAGE", label: "图片", content: null, x: 320, y: 30, width: 360, height: 640 },
    { kind: "VIDEO", label: "视频", content: null, x: 180, y: 30, width: 640, height: 640 },
    { kind: "AUDIO", label: "音频", content: null, x: 220, y: 200, width: 560, height: 300 },
  ])("creates $kind directly from the empty canvas at its center", async ({ kind, label, content, ...layout }) => {
    const creates = vi.fn();
    const placements = vi.fn();
    server.use(
      http.get("/api/v1/auth/me", () => HttpResponse.json({ id: "admin", loginName: "admin", role: "ADMIN" })),
      http.get("/api/v1/auth/csrf", () => HttpResponse.json({ headerName: "X-XSRF-TOKEN", token: "test-token" })),
      projectProjection("Creation project"),
      canvasProjection(() => []),
      http.get("/api/v1/settings/media-connections", () =>
        HttpResponse.json({
          connections: [
            {
              platform: "MOCK",
              enabled: true,
              capabilities: [
                { id: "first", enabled: true, kind: "IMAGE_GENERATION", settings: {} },
                {
                  id: "portrait",
                  enabled: true,
                  kind: "IMAGE_GENERATION",
                  supportedImageAspectRatios: ["AUTO", "9:16"],
                  settings: { defaultParameters: { aspectRatio: "9:16" } },
                },
                {
                  id: "square",
                  enabled: true,
                  kind: "VIDEO_GENERATION",
                  settings: { defaultParameters: { aspectRatio: "1:1" } },
                },
              ],
            },
          ],
          defaults: [
            { kind: "IMAGE_GENERATION", capabilityId: "portrait" },
            { kind: "VIDEO_GENERATION", capabilityId: "square" },
          ],
        }),
      ),
      http.post("/api/v1/projects/:projectId/artifacts", async ({ request }) => {
        creates(await request.json());
        return HttpResponse.json({ id: "created-artifact" }, { status: 201 });
      }),
      http.post("/api/v1/projects/:projectId/canvas/commands", async ({ request }) => {
        placements(await request.json());
        return HttpResponse.json({ items: [] });
      }),
    );
    const user = userEvent.setup();
    render(
      <QueryClientProvider client={createQueryClient()}>
        <MemoryRouter initialEntries={["/projects/project-1"]}>
          <Routes>
            <Route path="/projects/:projectId" element={<ProjectWorkspacePage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    const types = await screen.findByRole("group", { name: "添加卡片" });
    expect(within(types).getAllByRole("button")).toHaveLength(4);
    measureCreationCanvas();
    expect(creates).not.toHaveBeenCalled();
    expect(placements).not.toHaveBeenCalled();
    await user.click(within(types).getByRole("button", { name: label }));
    await waitFor(() => expect(placements).toHaveBeenCalledOnce());
    expect(creates).toHaveBeenCalledExactlyOnceWith({ kind, title: `新${label}`, content });
    expect(placements).toHaveBeenCalledWith({
      commands: [
        expect.objectContaining({
          type: "PLACE_ARTIFACT",
          artifactId: "created-artifact",
          ...layout,
        }),
      ],
    });
    expect(screen.queryByRole("listbox", { name: "添加卡片" })).not.toBeInTheDocument();
  });

  it("opens a centered empty-canvas menu and waits for a type before creating a centered node", async () => {
    const writes = vi.fn();
    server.use(
      http.get("/api/v1/auth/me", () => HttpResponse.json({ id: "admin", loginName: "admin", role: "ADMIN" })),
      http.get("/api/v1/auth/csrf", () => HttpResponse.json({ headerName: "X-XSRF-TOKEN", token: "test-token" })),
      projectProjection("Creation project"),
      canvasProjection(() => []),
      http.post("/api/v1/projects/:projectId/artifacts", async ({ request }) => {
        writes(await request.json());
        return HttpResponse.json({ id: "created-artifact" }, { status: 201 });
      }),
      http.post("/api/v1/projects/:projectId/canvas/commands", async ({ request }) => {
        writes(await request.json());
        return HttpResponse.json({ items: [] });
      }),
    );
    const user = userEvent.setup();
    render(
      <QueryClientProvider client={createQueryClient()}>
        <MemoryRouter initialEntries={["/projects/project-1"]}>
          <Routes>
            <Route path="/projects/:projectId" element={<ProjectWorkspacePage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    const add = await screen.findByRole("button", { name: "创建第一个节点" });
    measureCreationCanvas();
    // Pointer activation need not focus a button first (notably in Safari).
    fireEvent.click(add);
    const menu = screen.getByRole("listbox", { name: "添加卡片" });
    expect(menu.closest(".workspace-create-menu")).toHaveAttribute("data-centered", "true");
    expect(within(menu).getAllByRole("option")).toHaveLength(4);
    expect(writes).not.toHaveBeenCalled();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("listbox", { name: "添加卡片" })).not.toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("button", { name: "创建第一个节点" })).toHaveFocus());
    expect(writes).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "创建第一个节点" }));
    await user.click(screen.getByRole("option", { name: "音频" }));
    await waitFor(() => expect(writes).toHaveBeenCalledTimes(2));
    expect(writes).toHaveBeenNthCalledWith(1, { kind: "AUDIO", title: "新音频", content: null });
    expect(writes).toHaveBeenNthCalledWith(2, {
      commands: [
        expect.objectContaining({
          type: "PLACE_ARTIFACT",
          artifactId: "created-artifact",
          x: 220,
          y: 200,
        }),
      ],
    });
  });

  it("dismisses a failed media creation notice and shows a later failure again", async () => {
    let attempts = 0;
    server.use(
      http.get("/api/v1/auth/me", () => HttpResponse.json({ id: "admin", loginName: "admin", role: "ADMIN" })),
      http.get("/api/v1/auth/csrf", () => HttpResponse.json({ headerName: "X-XSRF-TOKEN", token: "test-token" })),
      projectProjection("Feedback project"),
      canvasProjection(() => []),
      http.post("/api/v1/projects/:projectId/artifacts", () => {
        attempts++;
        return HttpResponse.json(
          { code: "ARTIFACT_CREATE_FAILED", title: "合成创建错误", detail: "合成创建错误", retryable: false },
          { status: 422, headers: { "Content-Type": "application/problem+json" } },
        );
      }),
    );
    const user = userEvent.setup();
    render(
      <QueryClientProvider client={createQueryClient()}>
        <MemoryRouter initialEntries={["/projects/project-1"]}>
          <Routes>
            <Route path="/projects/:projectId" element={<ProjectWorkspacePage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    await screen.findByText("Feedback project");
    for (let attempt = 1; attempt <= 2; attempt++) {
      await user.click(screen.getByRole("button", { name: "添加卡片" }));
      await user.click(screen.getByRole("option", { name: "图片" }));
      const notice = (await screen.findByText("合成创建错误")).closest('[role="alert"]') as HTMLElement;
      expect(within(notice).getByText("创建卡片 · 图片")).toBeVisible();
      await user.click(within(notice).getByRole("button", { name: "关闭提示" }));
      expect(screen.queryByText("合成创建错误")).not.toBeInTheDocument();
      expect(attempts).toBe(attempt);
    }
  });

  it("names and locates the audio node responsible for a failed Agent conversation", async () => {
    const source = imageCard();
    const audio: CanvasItem = {
      ...source,
      id: "audio-card",
      title: "Voice",
      artifact: { ...source.artifact!, kind: "AUDIO", title: "Voice" },
    };
    server.use(
      http.get("/api/v1/auth/me", () => HttpResponse.json({ id: "admin", loginName: "admin", role: "ADMIN" })),
      http.get("/api/v1/auth/csrf", () => HttpResponse.json({ headerName: "X-XSRF-TOKEN", token: "test-token" })),
      projectProjection("Feedback project"),
      canvasProjection(() => [audio]),
      http.get("/api/v1/projects/project-1/assets/asset-id/content", () => HttpResponse.error()),
      http.put("/api/v1/projects/:projectId/director", () =>
        HttpResponse.json(
          { code: "AGENT_CREATE_FAILED", title: "合成对话错误", detail: "合成对话错误", retryable: false },
          { status: 422, headers: { "Content-Type": "application/problem+json" } },
        ),
      ),
    );
    const user = userEvent.setup();
    render(
      <QueryClientProvider client={createQueryClient()}>
        <MemoryRouter initialEntries={["/projects/project-1"]}>
          <Routes>
            <Route path="/projects/:projectId" element={<ProjectWorkspacePage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    fireEvent.click(await screen.findByRole("article", { name: "Voice · 音频" }));
    await user.click(await screen.findByRole("button", { name: "Agent 对话" }));
    const notice = (await screen.findByText("合成对话错误")).closest('[role="alert"]') as HTMLElement;
    expect(within(notice).getByText("Agent 对话 · Voice")).toBeVisible();
    fireEvent.click(screen.getByLabelText("项目画布").querySelector(".react-flow__pane")!);
    await user.click(within(notice).getByRole("button", { name: "定位节点" }));
    expect(useCanvasStore.getState().selectedIds).toEqual([audio.id]);
    expect(viewportProbe.instance?.getZoom()).toBeGreaterThan(0);
    await user.click(within(notice).getByRole("button", { name: "关闭提示" }));
    expect(screen.queryByText("合成对话错误")).not.toBeInTheDocument();
  });

  it.each([false, true])(
    "starts smart composition through the director without manual mapping (single video: %s)",
    async singleVideo => {
      const video: CanvasItem = {
        ...imageCard(),
        id: "video-card",
        title: "Shot",
        artifact: { ...imageCard().artifact, kind: "VIDEO", title: "Shot" },
      };
      const script = textCard();
      const items = [video, script];
      const now = "2026-10-20T00:00:00Z";
      const agent: Agent = {
        id: "director",
        projectId: "project-1",
        name: "导演 Agent",
        instruction: "Project director",
        profileKey: "creator",
        profileVersion: 1,
        version: 0,
        createdAt: now,
        updatedAt: now,
      };
      const creates = vi.fn();
      const requests: CreateRunRequest[] = [];
      const policy = {
        schemaVersion: 7,
        toolPolicyVersion: 6,
        systemPromptVersion: 14,
        allowedTools: ["compose_video"],
        modelConfigSource: "mock",
        modelConfigVersion: 1,
        maxModelTurns: null,
        maxToolExecutions: null,
      };
      const selectedItemIds = singleVideo ? [video.id] : [script.id, video.id];
      useCanvasStore.setState({
        selectedIds: selectedItemIds,
        selectionMode: singleVideo ? CANVAS_SELECTION_MODE.SINGLE : CANVAS_SELECTION_MODE.MULTIPLE,
      });
      server.use(
        http.get("/api/v1/auth/me", () => HttpResponse.json({ id: "admin", loginName: "admin", role: "ADMIN" })),
        http.get("/api/v1/auth/csrf", () => HttpResponse.json({ headerName: "X-XSRF-TOKEN", token: "synthetic" })),
        projectProjection("Composition project"),
        http.get("/api/v1/projects/:projectId/snapshot", () =>
          HttpResponse.json({
            project: { id: "project-1", name: "Composition project", status: "ACTIVE" },
            canvas: { items },
            connections: [],
            director: null,
            activeRun: null,
            activeTasks: [],
            unknownTasks: [],
            snapshotSeq: 0,
          }),
        ),
        canvasProjection(() => items),
        http.put("/api/v1/projects/:projectId/director", () => {
          creates();
          return HttpResponse.json(agent);
        }),
        http.post("/api/v1/projects/:projectId/runs/preflight", () =>
          HttpResponse.json({
            agentId: agent.id,
            agentVersion: agent.version,
            agentName: agent.name,
            agentInstruction: agent.instruction,
            conversationId: "conversation-director",
            conversationVersion: 0,
            conversationTurnCount: 0,
            modelAvailable: true,
            toolCalling: true,
            creativeSkills: [],
            memoryTruncated: false,
            policySnapshot: policy,
          }),
        ),
        http.post("/api/v1/projects/:projectId/runs", async ({ request }) => {
          const input = (await request.json()) as CreateRunRequest;
          requests.push(input);
          return HttpResponse.json({
            id: "composition-run",
            projectId: "project-1",
            agentInstanceId: agent.id,
            conversationId: input.conversationId,
            conversationTurn: 1,
            instruction: input.instruction,
            status: "QUEUED",
            contextSnapshot: {},
            policySnapshot: policy,
            profileVersion: 1,
            nextStepIndex: 0,
            version: 1,
            createdAt: now,
            updatedAt: now,
          });
        }),
      );
      render(
        <QueryClientProvider client={createQueryClient()}>
          <MemoryRouter initialEntries={["/projects/project-1"]}>
            <Routes>
              <Route path="/projects/:projectId" element={<ProjectWorkspacePage />} />
            </Routes>
          </MemoryRouter>
        </QueryClientProvider>,
      );
      await userEvent.setup().click(await screen.findByRole("button", { name: "智能配音合成" }));
      await waitFor(() => expect(requests).toHaveLength(1));
      expect(creates).toHaveBeenCalledOnce();
      expect(new Set(requests[0]?.selectedItemIds)).toEqual(new Set(selectedItemIds));
      expect(requests[0]?.instruction).toContain("分镜、台词");
      expect(requests[0]?.instruction).toContain("不要把选中数组顺序");
      expect(requests[0]?.instruction).toContain("compose_video");
      expect(requests[0]?.instruction).toContain("波形活动窗口");
      expect(screen.getByRole("dialog", { name: "创作导演" })).toBeVisible();
    },
  );

  it.each([
    { state: "no-video", hint: "请至少选择一个视频，可同时选择分镜文字和配音。" },
    { state: "no-result", hint: "所选素材中有尚未选用结果的节点，请先选用结果。" },
    { state: "busy", hint: "导演正在执行任务，请等待当前任务结束后再发送。" },
  ])("disables composition for $state with a reason", async ({ state, hint }) => {
    const video: CanvasItem = {
      ...imageCard(),
      id: "video-card",
      title: "Shot",
      selectedVersionId: state === "no-result" ? null : imageVersionId,
      artifact: { ...imageCard().artifact, kind: state === "no-video" ? "IMAGE" : "VIDEO", title: "Shot" },
    };
    const items = [video, textCard()];
    useCanvasStore.setState({ selectedIds: items.map(item => item.id), selectionMode: CANVAS_SELECTION_MODE.MULTIPLE });
    server.use(
      http.get("/api/v1/auth/me", () => HttpResponse.json({ id: "admin", loginName: "admin", role: "ADMIN" })),
      projectProjection("Composition project"),
      http.get("/api/v1/projects/:projectId/snapshot", () =>
        HttpResponse.json({
          project: { id: "project-1", name: "Composition project", status: "ACTIVE" },
          canvas: { items },
          connections: [],
          director: null,
          activeRun: state === "busy" ? { id: "busy-run", status: "RUNNING" } : null,
          activeTasks: [],
          unknownTasks: [],
          snapshotSeq: 0,
        }),
      ),
      canvasProjection(() => items),
    );
    render(
      <QueryClientProvider client={createQueryClient()}>
        <MemoryRouter initialEntries={["/projects/project-1"]}>
          <Routes>
            <Route path="/projects/:projectId" element={<ProjectWorkspacePage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    const button = await screen.findByRole("button", { name: "智能配音合成" });
    await waitFor(() => expect(button).toBeDisabled());
    expect(button).toHaveAttribute("title", hint);
  });

  it("opens the project Agent for the selected audio without creating a canvas node or Run", async () => {
    const audio: CanvasItem = {
      ...imageCard(),
      id: "audio-card",
      title: "Voice",
      artifact: { ...imageCard().artifact!, kind: "AUDIO", title: "Voice" },
    };
    const now = "2026-10-20T00:00:00Z";
    const agent: Agent = {
      id: "director",
      projectId: "project-1",
      name: "导演 Agent",
      instruction: "Project director",
      profileKey: "creator",
      profileVersion: 1,
      version: 0,
      createdAt: now,
      updatedAt: now,
    };
    const creates = vi.fn();
    const commands = vi.fn();
    const runs = vi.fn();
    server.use(
      http.get("/api/v1/auth/me", () => HttpResponse.json({ id: "admin", loginName: "admin", role: "ADMIN" })),
      projectProjection("Audio project"),
      http.get("/api/v1/projects/:projectId/snapshot", () =>
        HttpResponse.json({
          project: { id: "project-1", name: "Audio project", status: "ACTIVE" },
          canvas: { items: [audio] },
          connections: [],
          director: agent,
          activeRun: null,
          activeTasks: [],
          unknownTasks: [],
          snapshotSeq: 0,
        }),
      ),
      canvasProjection(() => [audio]),
      http.get("/api/v1/projects/project-1/assets/asset-id/content", () => HttpResponse.error()),
      http.put("/api/v1/projects/:projectId/director", () => {
        creates();
        return HttpResponse.json(agent);
      }),
      http.post("/api/v1/projects/:projectId/canvas/commands", () => {
        commands();
        return HttpResponse.json({ items: [audio] });
      }),
      http.post("/api/v1/projects/:projectId/runs", () => {
        runs();
        return HttpResponse.json({});
      }),
    );
    const user = userEvent.setup();
    render(
      <QueryClientProvider client={createQueryClient()}>
        <MemoryRouter initialEntries={["/projects/project-1"]}>
          <Routes>
            <Route path="/projects/:projectId" element={<ProjectWorkspacePage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    fireEvent.click(await screen.findByRole("article", { name: "Voice · 音频" }));
    await user.click(await screen.findByRole("button", { name: "Agent 对话" }));
    expect(await screen.findByRole("heading", { name: "创作导演" })).toBeVisible();
    expect(useCanvasStore.getState().selectedIds).toEqual([audio.id]);
    await waitFor(() => expect(document.querySelectorAll(".react-flow__node")).toHaveLength(1));
    expect(creates).not.toHaveBeenCalled();
    expect(commands).not.toHaveBeenCalled();
    expect(runs).not.toHaveBeenCalled();
  });

  it("ensures the project director only when opened and reuses its identity across retries and remounts", async () => {
    const now = "2026-10-20T00:00:00Z";
    const agent: Agent = {
      id: "director",
      projectId: "project-1",
      name: "导演 Agent",
      instruction: "Project director",
      profileKey: "creator",
      profileVersion: 1,
      version: 0,
      createdAt: now,
      updatedAt: now,
    };
    const requests: string[] = [];
    const commands = vi.fn();
    const runs = vi.fn();
    server.use(
      http.get("/api/v1/auth/me", () => HttpResponse.json({ id: "admin", loginName: "admin", role: "ADMIN" })),
      http.get("/api/v1/auth/csrf", () => HttpResponse.json({ headerName: "X-XSRF-TOKEN", token: "synthetic" })),
      projectProjection("Director project"),
      canvasProjection(() => []),
      http.put("/api/v1/projects/:projectId/director", async ({ request }) => {
        requests.push(await request.text());
        if (requests.length === 1) return HttpResponse.error();
        return HttpResponse.json(agent);
      }),
      http.post("/api/v1/projects/:projectId/canvas/commands", () => {
        commands();
        return HttpResponse.json({ items: [] });
      }),
      http.post("/api/v1/projects/:projectId/runs", () => {
        runs();
        return HttpResponse.json({});
      }),
    );
    const user = userEvent.setup();
    const mountWorkspace = () =>
      render(
        <QueryClientProvider client={createQueryClient()}>
          <MemoryRouter initialEntries={["/projects/project-1"]}>
            <Routes>
              <Route path="/projects/:projectId" element={<ProjectWorkspacePage />} />
            </Routes>
          </MemoryRouter>
        </QueryClientProvider>,
      );
    const workspace = mountWorkspace();
    await screen.findByText("Director project");
    expect(requests).toHaveLength(0);
    await user.click(screen.getByRole("button", { name: "打开创作导演" }));
    await user.click(await screen.findByRole("button", { name: "重试" }));
    expect(await screen.findByRole("heading", { name: "创作导演" })).toBeVisible();
    expect(requests).toEqual(["", ""]);
    workspace.unmount();
    mountWorkspace();
    await screen.findByText("Director project");
    await user.click(screen.getByRole("button", { name: "打开创作导演" }));
    expect(await screen.findByRole("heading", { name: "创作导演" })).toBeVisible();
    expect(requests).toEqual(["", "", ""]);
    expect(document.querySelector(".react-flow__node")).toBeNull();
    expect(commands).not.toHaveBeenCalled();
    expect(runs).not.toHaveBeenCalled();
  });

  it.each([true, false])(
    "opens the project director for a Skill try URL without changing canvas selection or layout (director exists: %s)",
    async directorExists => {
      const now = "2026-10-20T00:00:00Z";
      const agent: Agent = {
        id: "director",
        projectId: "project-1",
        name: "导演 Agent",
        instruction: "Project director",
        profileKey: "creator",
        profileVersion: 1,
        version: 0,
        createdAt: now,
        updatedAt: now,
      };
      const image = imageCard();
      const ensures = vi.fn();
      useCanvasStore.setState({ selectedIds: [image.id] });
      server.use(
        http.get("/api/v1/auth/me", () => HttpResponse.json({ id: "admin", loginName: "admin", role: "ADMIN" })),
        projectProjection("Legacy project"),
        http.get("/api/v1/projects/:projectId/snapshot", () =>
          HttpResponse.json({
            project: { id: "project-1", name: "Legacy project", status: "ACTIVE" },
            canvas: { items: [image] },
            connections: [],
            director: directorExists ? agent : null,
            activeRun: null,
            activeTasks: [],
            unknownTasks: [],
            snapshotSeq: 0,
          }),
        ),
        http.put("/api/v1/projects/:projectId/director", () => {
          ensures();
          return HttpResponse.json(agent);
        }),
        canvasProjection(() => [image]),
        http.get("/api/v1/settings/media-functions", () => HttpResponse.json(imageFunctionSettings("image-model"))),
      );
      render(
        <QueryClientProvider client={createQueryClient()}>
          <MemoryRouter initialEntries={["/projects/project-1?skillId=skill-1&skillVersionId=version-1"]}>
            <Routes>
              <Route path="/projects/:projectId" element={<ProjectWorkspacePage />} />
            </Routes>
          </MemoryRouter>
        </QueryClientProvider>,
      );
      await screen.findByRole("textbox", { name: "本次任务" });
      expect(screen.getByRole("heading", { name: "创作导演" })).toBeVisible();
      expect(ensures).toHaveBeenCalledTimes(directorExists ? 0 : 1);
      await waitFor(() => expect(document.querySelectorAll(".react-flow__node")).toHaveLength(1));
      expect(document.querySelector(".react-flow__edge")).toBeNull();
      expect(useCanvasStore.getState().selectedIds).toEqual([image.id]);
      expect(viewportProbe.center).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole("article", { name: "Hero · 图片" }));
      await screen.findByLabelText("所选卡片编辑区");
      fireEvent.keyDown(screen.getByLabelText("项目画布"), { key: "Escape" });
      expect(useCanvasStore.getState().selectedIds).toEqual([]);
      expect(screen.getByRole("dialog", { name: "创作导演" })).toBeVisible();
    },
  );

  it("opens the built-in director directly and creates sessions without creating a new director", async () => {
    const now = "2026-10-20T00:00:00Z";
    const director: Agent = {
      id: "director",
      projectId: "project-1",
      name: "导演 Agent",
      instruction: "Project director",
      profileKey: "creator",
      profileVersion: 1,
      version: 0,
      createdAt: now,
      updatedAt: now,
    };
    const creates = vi.fn();
    const sessionCreates = vi.fn();
    const commands = vi.fn();
    const sessionReads = vi.fn();
    server.use(
      http.get("/api/v1/auth/me", () => HttpResponse.json({ id: "admin", loginName: "admin", role: "ADMIN" })),
      http.get("/api/v1/auth/csrf", () => HttpResponse.json({ headerName: "X-XSRF-TOKEN", token: "synthetic" })),
      projectProjection("Director history project"),
      http.get("/api/v1/projects/:projectId/snapshot", () =>
        HttpResponse.json({
          project: { id: "project-1", name: "Director history project", status: "ACTIVE" },
          canvas: { items: [] },
          director,
          activeRun: null,
          activeTasks: [],
          unknownTasks: [],
          snapshotSeq: 0,
        }),
      ),
      canvasProjection(() => []),
      http.put("/api/v1/projects/:projectId/director", () => {
        creates();
        return HttpResponse.json(director);
      }),
      http.get("/api/v1/projects/:projectId/agents/:agentId/conversations", ({ params }) => {
        sessionReads(params.agentId);
        return HttpResponse.json({
          items: [
            {
              id: `conversation-${params.agentId}`,
              projectId: params.projectId,
              agentInstanceId: params.agentId,
              title: `${params.agentId} 的历史会话`,
              version: 0,
              turnCount: 0,
              createdAt: now,
              updatedAt: now,
            },
          ],
          currentConversationId: `conversation-${params.agentId}`,
          nextCursor: null,
        });
      }),
      http.post("/api/v1/projects/:projectId/agents/:agentId/conversations", ({ params, request }) => {
        sessionCreates(params.agentId);
        expect(request.headers.get("Idempotency-Key")).toBeTruthy();
        return HttpResponse.json(
          {
            id: "new-session",
            projectId: params.projectId,
            agentInstanceId: params.agentId,
            title: "新会话",
            version: 0,
            turnCount: 0,
            createdAt: now,
            updatedAt: now,
          },
          { status: 201 },
        );
      }),
      http.post("/api/v1/projects/:projectId/canvas/commands", () => {
        commands();
        return HttpResponse.json({ items: [] });
      }),
    );
    const user = userEvent.setup();
    render(
      <QueryClientProvider client={createQueryClient()}>
        <MemoryRouter initialEntries={["/projects/project-1"]}>
          <Routes>
            <Route path="/projects/:projectId" element={<ProjectWorkspacePage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    await screen.findByText("Director history project");
    await user.click(screen.getByRole("button", { name: "打开创作导演" }));
    expect(await screen.findByRole("heading", { name: "创作导演" })).toBeVisible();
    await waitFor(() => expect(sessionReads).toHaveBeenCalledWith(director.id));
    expect(screen.queryByRole("combobox", { name: "切换 Agent" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "从预设新建 Agent" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "新建会话" }));
    await waitFor(() => expect(sessionCreates).toHaveBeenCalledWith(director.id));
    expect(creates).not.toHaveBeenCalled();
    expect(commands).not.toHaveBeenCalled();
    expect(document.querySelector(".react-flow__node")).toBeNull();
  });

  it("opens whole-canvas management without an output attribution request or viewing action", async () => {
    const now = "2026-10-20T00:00:00Z";
    const director: Agent = {
      id: "director",
      projectId: "project-1",
      name: "导演 Agent",
      instruction: "Manage the canvas",
      profileKey: "creator",
      profileVersion: 1,
      version: 0,
      createdAt: now,
      updatedAt: now,
    };
    server.use(
      http.get("/api/v1/auth/me", () => HttpResponse.json({ id: "admin", loginName: "admin", role: "ADMIN" })),
      projectProjection("Managed canvas"),
      http.get("/api/v1/projects/:projectId/snapshot", () =>
        HttpResponse.json({
          project: { id: "project-1", name: "Managed canvas", status: "ACTIVE" },
          canvas: { items: [] },
          connections: [],
          director,
          activeRun: null,
          activeTasks: [],
          unknownTasks: [],
          snapshotSeq: 0,
        }),
      ),
      canvasProjection(() => []),
    );
    const requests = vi.spyOn(globalThis, "fetch");
    try {
      render(
        <QueryClientProvider client={createQueryClient()}>
          <MemoryRouter initialEntries={["/projects/project-1"]}>
            <Routes>
              <Route path="/projects/:projectId" element={<ProjectWorkspacePage />} />
            </Routes>
          </MemoryRouter>
        </QueryClientProvider>,
      );
      await userEvent.setup().click(await screen.findByRole("button", { name: "打开创作导演" }));
      await screen.findByRole("textbox", { name: "本次任务" });
      expect(screen.queryByRole("button", { name: /查看产物|绑定到 Agent|清空 Agent 输入/ })).not.toBeInTheDocument();
      expect(
        requests.mock.calls.some(([input]) =>
          (input instanceof Request ? input.url : String(input)).includes("/outputs"),
        ),
      ).toBe(false);
    } finally {
      requests.mockRestore();
    }
  });

  it.each(["doubleClick", "contextMenu"] as const)(
    "creates and selects empty text at the %s menu's canvas position without a drawer",
    async gesture => {
      const original = textCard();
      const blank: CanvasItem = {
        ...original,
        title: "新文字",
        selectedVersionId: null,
        selectedVersion: null,
        artifact: {
          ...original.artifact!,
          title: "新文字",
          version: 0,
          resourceDefaultVersion: {
            ...original.artifact!.resourceDefaultVersion!,
            versionNo: 1,
            content: { format: "PLAIN_TEXT", text: "" },
          },
        },
      };
      let items: CanvasItem[] = [];
      const creates: unknown[] = [];
      server.use(
        http.get("/api/v1/auth/me", () =>
          HttpResponse.json({
            id: createClientId(),
            loginName: "admin",
            role: "ADMIN",
          }),
        ),
        projectProjection("Text project"),
        canvasProjection(() => items),
        http.get("/api/v1/auth/csrf", () => HttpResponse.json({ headerName: "X-XSRF-TOKEN", token: "test-token" })),
        http.post("/api/v1/projects/:projectId/artifacts", async ({ request }) => {
          creates.push(await request.json());
          return HttpResponse.json(blank.artifact, { status: 201 });
        }),
        http.post("/api/v1/projects/:projectId/canvas/commands", async ({ request }) => {
          const body = (await request.json()) as { commands: CanvasCommand[] };
          const command = body.commands[0];
          expect(command).toMatchObject({
            type: "PLACE_ARTIFACT",
            artifactId: "text-id",
            x: 235,
            y: 165,
            width: 420,
            height: 270,
          });
          if (!command || command.type !== "PLACE_ARTIFACT") throw new Error("Missing placement");
          items = [
            { ...blank, id: command.itemId, x: command.x, y: command.y, width: command.width, height: command.height },
          ];
          return HttpResponse.json({ items });
        }),
      );
      const user = userEvent.setup();
      render(
        <QueryClientProvider client={createQueryClient()}>
          <MemoryRouter initialEntries={["/projects/project-1"]}>
            <Routes>
              <Route path="/projects/:projectId" element={<ProjectWorkspacePage />} />
            </Routes>
          </MemoryRouter>
        </QueryClientProvider>,
      );
      await screen.findByText("Text project");
      const pane = screen.getByLabelText("项目画布").querySelector(".react-flow__pane")!;
      if (gesture === "doubleClick") {
        fireEvent.doubleClick(pane, { clientX: 235, clientY: 165 });
        const list = screen.getByRole("listbox", { name: "添加卡片" });
        await user.hover(screen.getByRole("option", { name: "图片" }));
        // cmdk transfers focus to its list when pointer selection changes.
        await waitFor(() => expect(list).toHaveFocus());
        expect(screen.getByRole("option", { name: "图片" })).toHaveAttribute("aria-selected", "true");
        await user.keyboard("{ArrowUp}");
        expect(screen.getByRole("option", { name: "文字" })).toHaveAttribute("aria-selected", "true");
        await user.keyboard("{Enter}");
      } else {
        fireEvent.contextMenu(pane, { clientX: 235, clientY: 165 });
        await user.click(screen.getByRole("menuitem", { name: "添加" }));
        expect(screen.getByRole("menuitem", { name: "图片" })).toBeVisible();
        expect(screen.getByRole("menuitem", { name: "视频" })).toBeVisible();
        expect(screen.getByRole("menuitem", { name: "音频" })).toBeVisible();
        expect(screen.queryByRole("menuitem", { name: "导演 Agent" })).not.toBeInTheDocument();
        // jsdom has no Popper geometry for the pointer corridor between parent and submenu.
        await user.keyboard("{ArrowRight}{ArrowDown}{ArrowDown}{Enter}");
      }
      expect(await screen.findByRole("article", { name: "新文字 · 文字" })).toHaveClass("is-selected");
      expect(creates).toEqual([{ kind: "TEXT", title: "新文字", content: { format: "PLAIN_TEXT", text: "" } }]);
      expect(screen.queryByRole("complementary", { name: "创建与工具" })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "添加到画布" })).not.toBeInTheDocument();
      const prompt = screen.getByRole("textbox", { name: "文字生成提示词" });
      await user.type(prompt, "写一段开场白");
      await waitFor(() => expect(screen.getByRole("button", { name: "生成文字" })).toBeEnabled());
      await user.click(screen.getByRole("button", { name: "编辑内容" }));
      const content = screen.getByRole("textbox", { name: "内容" });
      expect(content).toHaveValue("");
      await user.type(content, "直接在节点里填写");
      expect(screen.getByRole("button", { name: "保存新版本" })).toBeEnabled();
    },
  );

  it("creates an empty image card from the canvas menu and autosaves its bottom draft", async () => {
    const artifactId = createClientId();
    const itemId = createClientId();
    let prompt = "";
    let draftVersion = 0;
    let created = 0;
    let submittedDraftVersion: number | null = null;
    const now = "2026-09-25T00:00:00Z";
    server.use(
      http.get("/api/v1/auth/me", () =>
        HttpResponse.json({
          id: createClientId(),
          loginName: "admin",
          role: "ADMIN",
        }),
      ),
      projectProjection("Draft project"),
      canvasProjection(() => []),
      http.get("/api/v1/auth/csrf", () =>
        HttpResponse.json({
          headerName: "X-XSRF-TOKEN",
          token: "test-token",
        }),
      ),
      http.post("/api/v1/projects/:projectId/artifacts", async ({ request }) => {
        expect(await request.json()).toEqual({
          kind: "IMAGE",
          title: "新图片",
          content: null,
        });
        created++;
        return HttpResponse.json({ id: artifactId }, { status: 201 });
      }),
      http.post("/api/v1/projects/:projectId/canvas/commands", async ({ request }) => {
        const body = (await request.json()) as { commands: CanvasCommand[] };
        const command = body.commands[0];
        expect(command).toMatchObject({ type: "PLACE_ARTIFACT", width: 640, height: 360 });
        if (!command || command.type !== "PLACE_ARTIFACT") throw new Error("Missing image placement");
        expect(body.commands[0]?.itemId).toBeTruthy();
        return HttpResponse.json({
          items: [
            {
              id: itemId,
              subjectType: "ARTIFACT",
              subjectId: artifactId,
              title: "新图片",
              x: command.x,
              y: command.y,
              width: command.width,
              height: command.height,
              zIndex: 0,
              groupId: null,
              locked: false,
              selectedVersionId: null,
              selectedVersion: null,
              version: 0,
              artifact: {
                id: artifactId,
                projectId: "project-1",
                kind: "IMAGE",
                title: "新图片",
                resourceDefaultVersionId: null,
                resourceDefaultVersion: null,
                version: 0,
                createdAt: now,
                updatedAt: now,
              },
            },
          ],
        });
      }),
      http.get("/api/v1/projects/:projectId/canvas-items/:canvasItemId/media-draft", ({ params }) =>
        HttpResponse.json({
          projectId: "project-1",
          canvasItemId: params.canvasItemId,
          prompt,
          parameters: {},
          videoInputMode: null,
          mediaInputs: [],
          mentions: [],
          durationSeconds: null,
          capabilityId: null,
          version: draftVersion,
          createdAt: now,
          updatedAt: now,
        }),
      ),
      http.put("/api/v1/projects/:projectId/canvas-items/:canvasItemId/media-draft", async ({ request, params }) => {
        const body = (await request.json()) as { expectedVersion: number; prompt: string };
        expect(body.expectedVersion).toBe(draftVersion);
        prompt = body.prompt;
        draftVersion++;
        return HttpResponse.json({
          projectId: "project-1",
          canvasItemId: params.canvasItemId,
          prompt,
          parameters: {},
          videoInputMode: null,
          mediaInputs: [],
          mentions: [],
          durationSeconds: null,
          capabilityId: null,
          version: draftVersion,
          createdAt: now,
          updatedAt: now,
        });
      }),
      http.post("/api/v1/projects/:projectId/artifacts/:artifactId/run", async ({ request }) => {
        const body = (await request.json()) as { expectedDraftVersion: number };
        submittedDraftVersion = body.expectedDraftVersion;
        expect(request.headers.get("Idempotency-Key")).toBeTruthy();
        return HttpResponse.json({ id: "direct-task", status: "READY" });
      }),
    );
    const user = userEvent.setup();
    render(
      <QueryClientProvider client={createQueryClient()}>
        <MemoryRouter initialEntries={["/projects/project-1"]}>
          <Routes>
            <Route path="/projects/:projectId" element={<ProjectWorkspacePage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    await user.click(screen.getByRole("button", { name: "添加卡片" }));
    expect(screen.getAllByRole("option")).toHaveLength(4);
    expect(screen.getByRole("option", { name: "文字" })).toHaveAttribute("aria-selected", "true");
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("option")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "添加卡片" }));
    await user.click(screen.getByRole("option", { name: "图片" }));
    await waitFor(() => expect(created).toBe(1));
    fireEvent.click(await screen.findByText("新图片"));
    const editor = await screen.findByLabelText("图片提示词");
    await user.type(editor, "A red kite over a lake");
    await waitFor(() => expect(prompt).toBe("A red kite over a lake"), { timeout: 3000 });
    expect(screen.getAllByText("已保存").length).toBeGreaterThan(0);
    await user.click(screen.getByRole("button", { name: "运行" }));
    await waitFor(() => expect(submittedDraftVersion).toBe(1));
  });

  it.each([
    { count: 6, failBatch: 0, reverseResponse: false, editPendingBatch: false },
    { count: 6, failBatch: 0, reverseResponse: true, editPendingBatch: false },
    { count: 101, failBatch: 0, reverseResponse: false, editPendingBatch: false },
    { count: 6, failBatch: 1, reverseResponse: false, editPendingBatch: false },
    { count: 101, failBatch: 2, reverseResponse: false, editPendingBatch: false },
    { count: 101, failBatch: 0, reverseResponse: false, editPendingBatch: true },
  ])(
    "arranges $count connected cards and retains unsaved drafts on batch $failBatch failure (reversed: $reverseResponse, edited: $editPendingBatch)",
    async ({ count, failBatch, reverseResponse, editPendingBatch }) => {
      let items = Array.from({ length: count }, (_, index): CanvasItem => ({
        ...textCard(),
        id: `card-${index}`,
        title: `Note ${index}`,
        x: count - index,
        y: count - index,
        version: 7,
        locked: false,
      }));
      const batches: NonNullable<CanvasEditRequest["itemChanges"]>[] = [];
      const requestIds: string[] = [];
      let finishFirstBatch: (() => void) | undefined;
      const firstBatch = new Promise<void>(resolve => {
        finishFirstBatch = resolve;
      });
      server.use(
        http.get("/api/v1/auth/me", () => HttpResponse.json({ id: "admin", loginName: "admin", role: "ADMIN" })),
        http.get("/api/v1/auth/csrf", () => HttpResponse.json({ headerName: "X-XSRF-TOKEN", token: "test-token" })),
        projectProjection("Arrange project"),
        canvasProjection(() => (reverseResponse ? [...items].reverse() : items)),
        connectionsProjection(() =>
          items.slice(1).map((item, index) => ({
            id: `edge-${index}`,
            sourceCanvasItemId: `card-${index}`,
            targetCanvasItemId: item.id,
            sourceArtifactVersionId: "text-v2",
            relationType: "MEDIA_DERIVATION",
            projectId: "project-1",
            version: 0,
            createdAt: "2026-09-23T00:00:00Z",
            updatedAt: "2026-09-23T00:00:00Z",
          })),
        ),
        http.post("/api/v1/projects/:projectId/canvas/edits", async ({ request }) => {
          const input = (await request.json()) as CanvasEditRequest;
          expect(input).toMatchObject({ operation: "DISPLAY", commandId: expect.any(String) });
          const commands = input.itemChanges ?? [];
          batches.push(commands);
          requestIds.push(input.commandId);
          if (editPendingBatch && batches.length === 1) await firstBatch;
          if (batches.length === failBatch)
            return HttpResponse.json(
              { code: "CANVAS_VERSION_CONFLICT", title: "合成布局冲突", detail: "合成布局冲突" },
              { status: 409, headers: { "Content-Type": "application/problem+json" } },
            );
          items = items.map(item => {
            const command = commands.find(candidate => candidate.itemId === item.id);
            return command ? { ...item, ...command, version: item.version + 1 } : item;
          });
          return HttpResponse.json({
            items,
            groups: [],
            receipt: { id: input.commandId, operation: input.operation, revision: 0, state: "APPLIED" },
          });
        }),
      );
      const user = userEvent.setup();
      const client = createQueryClient();
      render(
        <QueryClientProvider client={client}>
          <MemoryRouter initialEntries={["/projects/project-1"]}>
            <Routes>
              <Route path="/projects/:projectId" element={<ProjectWorkspacePage />} />
            </Routes>
          </MemoryRouter>
        </QueryClientProvider>,
      );
      await screen.findByText("Arrange project");
      const pane = screen.getByLabelText("项目画布").querySelector(".react-flow__pane")!;
      fireEvent.contextMenu(pane, { clientX: 300, clientY: 200 });
      await waitFor(() =>
        expect(screen.getByRole("menuitem", { name: "一键整理" })).not.toHaveAttribute("aria-disabled"),
      );
      await waitFor(() => expect(viewportProbe.instance).not.toBeNull());
      const initialZoom = viewportProbe.instance?.getZoom();
      await user.click(screen.getByRole("menuitem", { name: "一键整理" }));
      if (editPendingBatch) {
        try {
          await waitFor(() => expect(batches).toHaveLength(1));
          const arrangedDraft = useCanvasStore.getState().drafts["card-100"];
          expect(arrangedDraft).toBeDefined();
          // A later edit is distinct even when it chooses the same coordinates and dimensions.
          act(() => useCanvasStore.getState().updateDraft("card-100", { ...arrangedDraft }));
          const laterDraft = useCanvasStore.getState().drafts["card-100"];
          expect(laterDraft).not.toBe(arrangedDraft);
          finishFirstBatch?.();
          await waitFor(() => expect(client.isMutating()).toBe(0));
          expect(batches).toHaveLength(2);
          expect(useCanvasStore.getState().drafts).toEqual({ "card-100": laterDraft });
          expect(useCanvasStore.getState().drafts["card-100"]).toBe(laterDraft);
          expect(useCanvasStore.getState().saveState).not.toBe("saved");
          expect(
            client
              .getQueryData<{ items: CanvasItem[] }>(["canvas", "project-1"])
              ?.items.find(item => item.id === "card-100")?.version,
          ).toBe(8);
        } finally {
          finishFirstBatch?.();
          await waitFor(() => expect(client.isMutating()).toBe(0));
        }
        return;
      }
      await waitFor(() => expect(useCanvasStore.getState().saveState).toBe(failBatch ? "conflict" : "saved"));
      await waitFor(() => expect(batches.length).toBe(Math.ceil(count / 100)));
      const commands = batches.flat();
      const first = commands.find(command => command.itemId === "card-0");
      const fifth = commands.find(command => command.itemId === "card-4");
      const sixth = commands.find(command => command.itemId === "card-5");
      expect(first).toMatchObject({ expectedVersion: 7, x: 1, y: 1, width: 280, height: 180 });
      if (!first || !fifth || !sixth) throw new Error("Missing layout commands");
      expect(fifth.y).toBe(first.y);
      expect(fifth.x).toBeGreaterThan(first.x);
      expect(sixth.x).toBe(first.x);
      expect(sixth.y).toBeGreaterThan(first.y + first.height);
      if (failBatch) {
        expect(viewportProbe.center).not.toHaveBeenCalled();
        expect(Object.keys(useCanvasStore.getState().drafts)).toHaveLength(failBatch === 2 ? 1 : count);
        expect((await screen.findAllByText("合成布局冲突"))[0]).toBeVisible();
        if (failBatch === 2) {
          expect(
            client
              .getQueryData<{ items: CanvasItem[] }>(["canvas", "project-1"])
              ?.items.find(item => item.id === "card-0")?.version,
          ).toBe(8);
          expect(useCanvasStore.getState().drafts["card-100"]).toBeDefined();
          // Retry the rejected batch as the same durable intent. The accepted first
          // batch stays acknowledged and must never be resubmitted or overwritten.
          await user.click(screen.getByRole("button", { name: "重试本次操作" }));
          await waitFor(() => expect(batches).toHaveLength(3));
          await waitFor(() => expect(useCanvasStore.getState().saveState).toBe("saved"));
          expect(requestIds[2]).toBe(requestIds[1]);
          expect(batches[2]).toEqual(batches[1]);
          expect(batches[2]?.[0]).toMatchObject({ itemId: "card-100", expectedVersion: 7 });
          expect(
            client
              .getQueryData<{ items: CanvasItem[] }>(["canvas", "project-1"])
              ?.items.find(item => item.id === "card-0")?.version,
          ).toBe(8);
          expect(useCanvasStore.getState().drafts).toEqual({});
        }
      } else {
        await waitFor(() =>
          expect(viewportProbe.center).toHaveBeenCalledExactlyOnceWith(
            first.x + first.width / 2,
            first.y + first.height / 2,
            expect.objectContaining({
              zoom: initialZoom,
              duration: expect.any(Number),
              ease: expect.any(Function),
              interpolate: "linear",
            }),
          ),
        );
        expect(useCanvasStore.getState().selectedIds).toEqual([]);
        expect(useCanvasStore.getState().drafts).toEqual({});
        expect(client.getQueryData<{ items: CanvasItem[] }>(["canvas", "project-1"])?.items[0]?.version).toBe(8);
      }
    },
    15000,
  );

  it("closes the creation menu on an outside click and on Escape without focus inside it", async () => {
    server.use(
      http.get("/api/v1/auth/me", () =>
        HttpResponse.json({
          id: createClientId(),
          loginName: "admin",
          role: "ADMIN",
        }),
      ),
      projectProjection("Menu project"),
      canvasProjection(() => []),
    );
    const user = userEvent.setup();
    render(
      <QueryClientProvider client={createQueryClient()}>
        <MemoryRouter initialEntries={["/projects/project-1"]}>
          <Routes>
            <Route path="/projects/:projectId" element={<ProjectWorkspacePage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    await user.click(screen.getByRole("button", { name: "添加卡片" }));
    expect(screen.getAllByRole("option")).toHaveLength(4);
    await user.click(screen.getByLabelText("项目画布"));
    expect(screen.queryAllByRole("option")).toHaveLength(0);

    await user.click(screen.getByRole("button", { name: "添加卡片" }));
    expect(screen.getAllByRole("option")).toHaveLength(4);
    screen.getByRole("option", { name: "文字" }).blur();
    await user.keyboard("{Escape}");
    expect(screen.queryAllByRole("option")).toHaveLength(0);
  });

  it("keeps the selected image when Escape closes its model menu and protects smart edit input", async () => {
    server.use(
      http.get("/api/v1/settings/media-functions", () => HttpResponse.json(imageFunctionSettings("image-model"))),
      http.get("/api/v1/auth/me", () => HttpResponse.json({ id: "admin", loginName: "admin", role: "ADMIN" })),
      projectProjection("Smart edit project"),
      canvasProjection(() => [imageCard()]),
      http.get("/api/v1/settings/media-connections", () =>
        HttpResponse.json({
          connections: [
            {
              id: "image-provider",
              name: "Image provider",
              platform: "OPENAI",
              enabled: true,
              version: 0,
              capabilities: [
                {
                  id: "image-model",
                  name: "Image model",
                  enabled: true,
                  version: 0,
                  capabilityVersion: 1,
                  adapterId: "OPENAI_GPT_IMAGE_2",
                  kind: "IMAGE_GENERATION",
                  minimumSeconds: 0,
                  maximumSeconds: 0,
                  maxReferenceImages: 4,
                  supportsImageMask: true,
                  supportedImageAspectRatios: ["AUTO"],
                  supportedImageResolutions: ["1K"],
                  supportedImageQualities: ["high"],
                  settings: {},
                },
              ],
            },
          ],
          defaults: [],
        }),
      ),
    );
    const user = userEvent.setup();
    render(
      <QueryClientProvider client={createQueryClient()}>
        <MemoryRouter initialEntries={["/projects/project-1"]}>
          <Routes>
            <Route path="/projects/:projectId" element={<ProjectWorkspacePage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    fireEvent.click(await screen.findByRole("article", { name: "Hero · 图片" }));
    await user.click(await screen.findByRole("button", { name: "选择生成模型" }));
    expect(screen.getByRole("menu", { name: "生成模型" })).toBeVisible();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(useCanvasStore.getState().selectedIds).toEqual(["image-card"]);
    expect(screen.queryByRole("menu", { name: "生成模型" })).not.toBeInTheDocument();
    await user.click(await screen.findByRole("button", { name: "智能编辑" }));
    await user.type(await screen.findByRole("textbox", { name: "智能编辑提示词" }), "保留这段要求");
    expect(screen.getByRole("combobox", { name: "图片能力" })).toBeDisabled();
    await user.keyboard("{Escape}");
    const confirmation = await screen.findByRole("dialog", { name: "有未保存的修改" });
    await user.click(within(confirmation).getByRole("button", { name: "继续编辑" }));
    expect(screen.getByRole("textbox", { name: "智能编辑提示词" })).toHaveValue("保留这段要求");
    expect(useCanvasStore.getState().selectedIds).toEqual(["image-card"]);
  });

  it("closes the bottom editor from its close button and from Escape", async () => {
    server.use(
      http.get("/api/v1/auth/me", () =>
        HttpResponse.json({
          id: createClientId(),
          loginName: "admin",
          role: "ADMIN",
        }),
      ),
      projectProjection("Close project"),
      canvasProjection(() => [textCard()]),
      http.get("/api/v1/projects/:projectId/artifacts/:artifactId/text-generations", () => HttpResponse.json([])),
    );
    render(
      <QueryClientProvider client={createQueryClient()}>
        <MemoryRouter initialEntries={["/projects/project-1"]}>
          <Routes>
            <Route path="/projects/:projectId" element={<ProjectWorkspacePage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    const user = userEvent.setup();
    fireEvent.doubleClick(await screen.findByRole("article", { name: "Notes · 文字" }));
    expect(await screen.findByLabelText("所选卡片编辑区")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByLabelText("文字生成提示词")).toHaveFocus());
    await user.click(screen.getByRole("button", { name: "画布快捷键" }));
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog", { name: "画布快捷键" })).not.toBeInTheDocument();
    expect(screen.getByLabelText("所选卡片编辑区")).toBeVisible();
    await user.keyboard("{Escape}");
    expect(screen.queryByLabelText("所选卡片编辑区")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("article", { name: "Notes · 文字" }));
    expect(await screen.findByLabelText("所选卡片编辑区")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "关闭编辑区" }));
    expect(screen.queryByLabelText("所选卡片编辑区")).not.toBeInTheDocument();
  });

  it("uses the lower prompt for model generation and the toolbar for direct output editing", async () => {
    server.use(
      http.get("/api/v1/auth/me", () =>
        HttpResponse.json({
          id: createClientId(),
          loginName: "admin",
          role: "ADMIN",
        }),
      ),
      projectProjection("Text project"),
      canvasProjection(() => [textCard()]),
      http.get("/api/v1/settings/llm", () =>
        HttpResponse.json({
          configured: true,
          version: 2,
          endpoint: "https://model.example/v1",
          modelId: "text-model",
          keyMask: "****",
          toolCallingVerified: false,
          updatedAt: "2026-09-27T00:00:00Z",
        }),
      ),
      http.get("/api/v1/settings/diagnostics", () =>
        HttpResponse.json({
          checkedAt: "2026-09-27T00:00:00Z",
          database: "AVAILABLE",
          storage: "AVAILABLE",
          llmMode: "CONFIGURED",
          llmConfigured: true,
          llmToolCallingVerified: false,
          mediaMode: "MOCK",
          imageConfigured: true,
          videoConfigured: true,
          recentErrors: [],
        }),
      ),
      http.get("/api/v1/projects/:projectId/artifacts/:artifactId/text-generations", () => HttpResponse.json([])),
    );
    render(
      <QueryClientProvider client={createQueryClient()}>
        <MemoryRouter initialEntries={["/projects/project-1"]}>
          <Routes>
            <Route path="/projects/:projectId" element={<ProjectWorkspacePage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    fireEvent.click(await screen.findByRole("article", { name: "Notes · 文字" }));
    expect(screen.getByRole("region", { name: "文字正文" })).toHaveTextContent("直接在节点里写");
    expect(screen.getByLabelText("所选卡片编辑区")).toBeInTheDocument();
    expect(screen.getByLabelText("文字生成提示词")).toBeInTheDocument();
    expect(await screen.findByText("text-model")).toBeInTheDocument();
    const prompt = screen.getByLabelText("文字生成提示词");
    if (prompt instanceof HTMLTextAreaElement) fireEvent.change(prompt, { target: { value: "保留运镜描述" } });
    else {
      prompt.textContent = "保留运镜描述";
      fireEvent.input(prompt);
    }
    fireEvent.click(screen.getByRole("button", { name: "编辑内容" }));
    const editor = screen.getByRole("textbox", { name: "内容" });
    expect(editor).toHaveValue("直接在节点里写");
    expect(screen.queryByLabelText("所选卡片编辑区")).not.toBeInTheDocument();
    fireEvent.keyDown(editor, { key: "Escape" });
    const restored = await screen.findByLabelText("文字生成提示词");
    if (restored instanceof HTMLTextAreaElement) expect(restored).toHaveValue("保留运镜描述");
    else expect(restored).toHaveTextContent("保留运镜描述");
  });

  it("keeps one SSE connection across snapshots and invalidates auxiliary views after a gap", async () => {
    const sources: TrackingEventSource[] = [];
    let snapshotReads = 0;
    class TrackingEventSource extends EventTarget {
      onopen: (() => void) | null = null;
      onerror: (() => void) | null = null;
      closed = false;

      constructor(url: string) {
        super();
        expect(url).toContain("/events?after=");
        sources.push(this);
      }

      close() {
        this.closed = true;
      }
    }
    vi.stubGlobal("EventSource", TrackingEventSource);
    try {
      server.use(
        http.get("/api/v1/auth/me", () =>
          HttpResponse.json({ id: createClientId(), loginName: "admin", role: "ADMIN" }),
        ),
        projectProjection("SSE project"),
        canvasProjection(() => []),
        http.get("/api/v1/projects/:projectId/snapshot", ({ params }) => {
          snapshotReads++;
          return HttpResponse.json({
            project: { id: params.projectId, name: "SSE project", status: "ACTIVE" },
            canvas: { items: [] },
            director: null,
            activeRun: null,
            activeTasks: [],
            unknownTasks: [],
            snapshotSeq: 0,
          });
        }),
      );
      const queryClient = createQueryClient();
      const { unmount } = render(
        <QueryClientProvider client={queryClient}>
          <MemoryRouter initialEntries={["/projects/project-1"]}>
            <Routes>
              <Route path="/projects/:projectId" element={<ProjectWorkspacePage />} />
            </Routes>
          </MemoryRouter>
        </QueryClientProvider>,
      );
      await waitFor(() => expect(sources).toHaveLength(1));
      const header = screen.getByRole("banner");
      expect(within(header).queryByText("创作画布")).not.toBeInTheDocument();
      expect(within(header).queryByRole("button", { name: "导入素材" })).not.toBeInTheDocument();
      expect(screen.queryByRole("complementary", { name: "创作工具" })).not.toBeInTheDocument();
      expect(within(header).getByRole("link", { name: "项目" })).toHaveAttribute("href", "/projects");
      expect(within(header).getByRole("button", { name: "资源" })).toBeInTheDocument();
      sources[0]?.onopen?.();
      await waitFor(() => expect(within(header).queryByRole("status")).not.toBeInTheDocument());
      // 导出清单是普通下载链接：画布不再读取导出或导出提案接口。
      expect(screen.getByRole("link", { name: "导出清单" })).toHaveAttribute(
        "href",
        "/api/v1/projects/project-1/export-manifest",
      );
      const current = queryClient.getQueryData<ProjectSnapshot>(["snapshot", "project-1"]);
      expect(current).toBeDefined();
      queryClient.setQueryData(["snapshot", "project-1"], { ...current, snapshotSeq: 5 });
      await screen.findByText("SSE project");
      expect(sources).toHaveLength(1);
      expect(sources[0]?.closed).toBe(false);
      const auxiliaryKeys = [
        ["agent-conversations", "project-1", "agent-1"],
        ["conversation-runs", "project-1", "agent-1", "conversation-1"],
        ["run-history", "project-1", "agent-1"],
        ["run-history-tasks", "project-1", "run-1"],
        ["run-actions", "project-1", "run-1"],
        ["run-tasks", "project-1", "run-1"],
        ["direct-media-tasks", "project-1"],
        ["media-draft", "project-1"],
        ["project-usage", "project-1"],
      ];
      for (const key of auxiliaryKeys) queryClient.setQueryData(key, { staleView: true });
      sources[0]?.dispatchEvent(
        new MessageEvent("agent.conversation.changed", {
          data: JSON.stringify({
            projectId: "project-1",
            seq: 1,
            eventId: createClientId(),
            type: "agent.conversation.changed",
            schemaVersion: 1,
            aggregateId: "conversation-1",
            aggregateVersion: 0,
            payload: { agentId: "agent-1", conversationId: "conversation-1", currentConversationId: "conversation-1" },
            occurredAt: "2026-09-24T00:00:00Z",
          }),
          lastEventId: "1",
        }),
      );
      for (const key of auxiliaryKeys.slice(0, 2)) {
        await waitFor(() => expect(queryClient.getQueryState(key)?.isInvalidated).toBe(true));
        queryClient.setQueryData(key, { staleView: true });
      }
      const selectedCardDraftKey = ["media-draft", "project-1", "card-1"];
      const selectedArtifactVersionsKey = ["artifact-versions", "project-1", "artifact-1"];
      queryClient.setQueryData(selectedCardDraftKey, { staleView: true });
      queryClient.setQueryData(selectedArtifactVersionsKey, { staleView: true });
      sources[0]?.dispatchEvent(
        new MessageEvent("canvas.item.selected_version.changed", {
          data: JSON.stringify({
            projectId: "project-1",
            seq: 2,
            eventId: createClientId(),
            type: "canvas.item.selected_version.changed",
            schemaVersion: 1,
            aggregateId: "card-1",
            aggregateVersion: 4,
            payload: { canvasItemId: "card-1", artifactId: "artifact-1", selectedVersionId: "version-2" },
            occurredAt: "2026-09-24T00:00:00Z",
          }),
          lastEventId: "2",
        }),
      );
      await waitFor(() => expect(queryClient.getQueryState(selectedCardDraftKey)?.isInvalidated).toBe(true));
      expect(queryClient.getQueryState(selectedArtifactVersionsKey)?.isInvalidated).toBe(true);
      expect(sources).toHaveLength(1);
      const readsBeforeGap = snapshotReads;
      sources[0]?.dispatchEvent(
        new MessageEvent("task.status.changed", {
          data: JSON.stringify({
            projectId: "project-1",
            seq: 7,
            eventId: createClientId(),
            type: "task.status.changed",
            schemaVersion: 1,
            aggregateId: createClientId(),
            aggregateVersion: 1,
            payload: { status: "SUCCEEDED" },
            occurredAt: "2026-09-24T00:00:00Z",
          }),
          lastEventId: "7",
        }),
      );
      await waitFor(() => expect(sources).toHaveLength(2));
      // 序号缺口必须重新取回一致性快照，而不是只重连。
      await waitFor(() => expect(snapshotReads).toBeGreaterThan(readsBeforeGap));
      expect(sources[0]?.closed).toBe(true);
      for (const key of auxiliaryKeys) {
        expect(queryClient.getQueryState(key)?.isInvalidated).toBe(true);
      }
      unmount();
      expect(sources[1]?.closed).toBe(true);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it.each([
    { kind: "IMAGE", endpoint: "assets", filename: "Product reference.webp", mime: "image/webp" },
    { kind: "AUDIO", endpoint: "assets/audio", filename: "Product reference.mp3", mime: "audio/mpeg" },
  ] as const)("uploads $kind directly and places an exact-version card", async ({ kind, endpoint, filename, mime }) => {
    const assetId = createClientId();
    const artifactId = createClientId();
    const versionId = createClientId();
    let uploaded = false;
    let created = false;
    server.use(
      http.get("/api/v1/auth/me", () => HttpResponse.json({ id: createClientId(), loginName: "admin", role: "ADMIN" })),
      projectProjection("Reference project"),
      canvasProjection(() => []),
      http.get("/api/v1/auth/csrf", () => HttpResponse.json({ headerName: "X-XSRF-TOKEN", token: "test-token" })),
      http.post("/api/v1/projects/:projectId/artifacts", async ({ request }) => {
        const body = (await request.json()) as { kind: string; title: string; content: unknown };
        expect(body).toMatchObject({ kind, title: "Product reference", content: { sourceType: "UPLOAD", assetId } });
        created = true;
        return HttpResponse.json({ id: artifactId }, { status: 201 });
      }),
      http.post("/api/v1/projects/:projectId/canvas/commands", async ({ request }) => {
        const body = (await request.json()) as { commands: Array<{ artifactId: string }> };
        expect(body.commands[0]?.artifactId).toBe(artifactId);
        const selectedVersion = {
          id: versionId,
          versionNo: 1,
          schemaVersion: 1 as const,
          content: { sourceType: "UPLOAD" as const, assetId },
          inputReferences: [],
          createdByKind: "USER" as const,
          runId: null,
          createdAt: "2026-09-23T00:00:00Z",
        };
        return HttpResponse.json({
          items: [
            {
              id: createClientId(),
              subjectType: "ARTIFACT",
              subjectId: artifactId,
              title: "Product reference",
              x: 80,
              y: 80,
              width: 280,
              height: 240,
              zIndex: 0,
              groupId: null,
              locked: false,
              selectedVersionId: versionId,
              selectedVersion,
              version: 0,
              artifact: {
                id: artifactId,
                projectId: "project-1",
                kind,
                title: "Product reference",
                resourceDefaultVersionId: versionId,
                version: 0,
                createdAt: "2026-09-23T00:00:00Z",
                updatedAt: "2026-09-23T00:00:00Z",
                resourceDefaultVersion: selectedVersion,
              },
            },
          ],
        });
      }),
    );
    const interceptedFetch = globalThis.fetch;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      if (input === `/api/v1/projects/project-1/${endpoint}`) {
        expect(new Headers(init?.headers).get("X-XSRF-TOKEN")).toBe("test-token");
        expect(new Headers(init?.headers).has("Content-Type")).toBe(false);
        expect(init?.body).toBeInstanceOf(FormData);
        expect((init?.body as FormData).get("file")).toHaveProperty("name", filename);
        uploaded = true;
        return HttpResponse.json({ id: assetId, mediaKind: kind }, { status: 201 });
      }
      return interceptedFetch(input, init);
    });
    const user = userEvent.setup();
    render(
      <QueryClientProvider client={createQueryClient()}>
        <MemoryRouter initialEntries={["/projects/project-1"]}>
          <Routes>
            <Route path="/projects/:projectId" element={<ProjectWorkspacePage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    const input = await openLocalUpload(user);
    fireEvent.change(input, { target: { files: [] } });
    expect(uploaded).toBe(false);
    expect(created).toBe(false);
    await user.upload(
      screen.getByLabelText("上传"),
      new File(["real bytes checked by backend"], filename, { type: mime }),
    );
    const preview =
      kind === "IMAGE"
        ? await screen.findByAltText("Product reference 的预览")
        : await screen.findByLabelText("Product reference 的音频");
    expect(preview).toHaveAttribute("src", `/api/v1/projects/project-1/assets/${assetId}/content`);
    expect(preview.closest(".react-flow__node")).toHaveStyle({ visibility: "visible" });
    expect(uploaded).toBe(true);
    expect(created).toBe(true);
    expect(screen.getByLabelText("上传")).toHaveValue("");
  });

  it("uploads MP4 directly from the local picker and places a VIDEO card at the menu point", async () => {
    const assetId = createClientId();
    const artifactId = createClientId();
    const versionId = createClientId();
    let uploaded = false;
    let created = false;
    server.use(
      http.get("/api/v1/auth/me", () => HttpResponse.json({ id: createClientId(), loginName: "admin", role: "ADMIN" })),
      projectProjection("Reference project"),
      canvasProjection(() => []),
      http.get("/api/v1/auth/csrf", () => HttpResponse.json({ headerName: "X-XSRF-TOKEN", token: "test-token" })),
      http.post("/api/v1/projects/:projectId/artifacts", async ({ request }) => {
        const body = (await request.json()) as { kind: string; title: string; content: unknown };
        expect(body).toMatchObject({
          kind: "VIDEO",
          title: "Uploaded video",
          content: { sourceType: "UPLOAD", assetId },
        });
        created = true;
        return HttpResponse.json({ id: artifactId }, { status: 201 });
      }),
      http.post("/api/v1/projects/:projectId/canvas/commands", async ({ request }) => {
        const body = (await request.json()) as { commands: Array<{ artifactId: string; x: number; y: number }> };
        expect(body.commands[0]?.artifactId).toBe(artifactId);
        expect(body.commands[0]).toMatchObject({ x: 235, y: 165 });
        const selectedVersion = {
          id: versionId,
          versionNo: 1,
          schemaVersion: 1 as const,
          content: { sourceType: "UPLOAD" as const, assetId },
          inputReferences: [],
          createdByKind: "USER" as const,
          runId: null,
          createdAt: "2026-09-23T00:00:00Z",
        };
        return HttpResponse.json({
          items: [
            {
              id: createClientId(),
              subjectType: "ARTIFACT",
              subjectId: artifactId,
              title: "Uploaded video",
              x: 80,
              y: 80,
              width: 280,
              height: 240,
              zIndex: 0,
              groupId: null,
              locked: false,
              selectedVersionId: versionId,
              selectedVersion,
              version: 0,
              artifact: {
                id: artifactId,
                projectId: "project-1",
                kind: "VIDEO",
                title: "Uploaded video",
                resourceDefaultVersionId: versionId,
                version: 0,
                createdAt: "2026-09-23T00:00:00Z",
                updatedAt: "2026-09-23T00:00:00Z",
                resourceDefaultVersion: selectedVersion,
              },
            },
          ],
        });
      }),
    );
    const interceptedFetch = globalThis.fetch;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      if (input === "/api/v1/projects/project-1/assets/video") {
        expect(new Headers(init?.headers).get("X-XSRF-TOKEN")).toBe("test-token");
        expect(new Headers(init?.headers).has("Content-Type")).toBe(false);
        expect(init?.body).toBeInstanceOf(FormData);
        expect((init?.body as FormData).get("file")).toHaveProperty("name", "Uploaded video.mp4");
        uploaded = true;
        return HttpResponse.json({ id: assetId, mediaKind: "VIDEO" }, { status: 201 });
      }
      return interceptedFetch(input, init);
    });
    const user = userEvent.setup();
    render(
      <QueryClientProvider client={createQueryClient()}>
        <MemoryRouter initialEntries={["/projects/project-1"]}>
          <Routes>
            <Route path="/projects/:projectId" element={<ProjectWorkspacePage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    await openLocalUpload(user);
    await user.upload(
      screen.getByLabelText("上传"),
      new File(["real bytes checked by backend"], "Uploaded video.mp4", { type: "video/mp4" }),
    );
    const poster = await screen.findByRole("img", { name: "Uploaded video 的视频封面" });
    expect(poster).toHaveAttribute("src", `/api/v1/projects/project-1/assets/${assetId}/thumbnail`);
    expect(document.querySelector("video")).toBeNull();
    expect(uploaded).toBe(true);
    expect(created).toBe(true);
    expect(screen.getByLabelText("上传")).toHaveValue("");
  });

  it("offers explicit retry after a rejected local upload", async () => {
    let creates = 0;
    server.use(
      http.get("/api/v1/auth/me", () => HttpResponse.json({ id: createClientId(), loginName: "admin", role: "ADMIN" })),
      projectProjection("Reference project"),
      canvasProjection(() => []),
      http.get("/api/v1/auth/csrf", () => HttpResponse.json({ headerName: "X-XSRF-TOKEN", token: "test-token" })),
      http.post("/api/v1/projects/:projectId/artifacts", () => {
        creates++;
        return HttpResponse.json({}, { status: 201 });
      }),
    );
    const interceptedFetch = globalThis.fetch;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      if (input === "/api/v1/projects/project-1/assets") {
        return HttpResponse.json(
          { title: "素材无效", detail: "图片解码失败。", code: "ASSET_INVALID_IMAGE", retryable: false },
          { status: 422, headers: { "Content-Type": "application/problem+json" } },
        );
      }
      return interceptedFetch(input, init);
    });
    const user = userEvent.setup();
    render(
      <QueryClientProvider client={createQueryClient()}>
        <MemoryRouter initialEntries={["/projects/project-1"]}>
          <Routes>
            <Route path="/projects/:projectId" element={<ProjectWorkspacePage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    await openLocalUpload(user);
    await user.upload(screen.getByLabelText("上传"), new File(["bad image"], "broken.webp", { type: "image/webp" }));
    expect(await screen.findByText("图片解码失败。")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "重试" })).toBeEnabled();
    expect(creates).toBe(0);
  });

  it.each(["placementConflict", "artifactUncertain", "placementUncertain"])(
    "reuses confirmed stages and identities after %s",
    async stage => {
      const assetId = createClientId();
      const artifactId = createClientId();
      let uploads = 0;
      let artifacts = 0;
      let placements = 0;
      let placedItemId: string | undefined;
      let createKey: string | null = null;
      server.use(
        http.get("/api/v1/auth/me", () =>
          HttpResponse.json({ id: createClientId(), loginName: "admin", role: "ADMIN" }),
        ),
        projectProjection("Reference project"),
        canvasProjection(() => []),
        http.get("/api/v1/auth/csrf", () => HttpResponse.json({ headerName: "X-XSRF-TOKEN", token: "test-token" })),
        http.post("/api/v1/projects/:projectId/artifacts", ({ request }) => {
          const key = request.headers.get("Idempotency-Key");
          expect(key).toBeTruthy();
          if (createKey) expect(key).toBe(createKey);
          createKey = key;
          artifacts++;
          if (stage === "artifactUncertain" && artifacts === 1)
            return HttpResponse.json(
              {
                title: "保存失败",
                detail: "请求响应不确定。",
                code: "UPSTREAM_UNAVAILABLE",
                retryable: true,
              },
              { status: 503, headers: { "Content-Type": "application/problem+json" } },
            );
          return HttpResponse.json({ id: artifactId }, { status: 201 });
        }),
        http.post("/api/v1/projects/:projectId/canvas/commands", async ({ request }) => {
          placements++;
          const body = (await request.json()) as { commands: Array<{ itemId: string }> };
          expect(body.commands[0]).toMatchObject({ x: 235, y: 165 });
          if (placements === 1) placedItemId = body.commands[0]?.itemId;
          else expect(body.commands[0]?.itemId).toBe(placedItemId);
          if (stage !== "artifactUncertain" && placements === 1)
            return HttpResponse.json(
              { title: "冲突", detail: "画布版本冲突。", code: "CANVAS_CONFLICT", retryable: true },
              {
                status: stage === "placementUncertain" ? 503 : 409,
                headers: { "Content-Type": "application/problem+json" },
              },
            );
          return HttpResponse.json({ items: [] });
        }),
      );
      const interceptedFetch = globalThis.fetch;
      vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
        if (input === "/api/v1/projects/project-1/assets") {
          uploads++;
          return HttpResponse.json({ id: assetId, mediaKind: "IMAGE" }, { status: 201 });
        }
        return interceptedFetch(input, init);
      });
      const user = userEvent.setup();
      render(
        <QueryClientProvider client={createQueryClient()}>
          <MemoryRouter initialEntries={["/projects/project-1"]}>
            <Routes>
              <Route path="/projects/:projectId" element={<ProjectWorkspacePage />} />
            </Routes>
          </MemoryRouter>
        </QueryClientProvider>,
      );
      await openLocalUpload(user);
      await user.upload(screen.getByLabelText("上传"), new File(["bytes"], "retry.webp", { type: "image/webp" }));

      expect(
        await screen.findByText(stage === "artifactUncertain" ? "请求响应不确定。" : "画布版本冲突。"),
      ).toBeInTheDocument();
      const pane = screen.getByLabelText("项目画布").querySelector(".react-flow__pane")!;
      fireEvent.contextMenu(pane, { clientX: 600, clientY: 400 });
      await user.keyboard("{Escape}");
      await user.click(screen.getByRole("button", { name: "重试" }));
      await waitFor(() => expect(placements).toBe(stage === "artifactUncertain" ? 1 : 2));
      expect(uploads).toBe(1);
      expect(artifacts).toBe(stage === "artifactUncertain" ? 2 : 1);
      expect(screen.getByLabelText("上传")).toHaveValue("");
    },
  );

  it.each(["artifact", "placement"])("reuses the text creation intent after an uncertain %s response", async stage => {
    const artifactId = createClientId();
    const keys: string[] = [];
    const requests: unknown[] = [];
    const placements: unknown[] = [];
    let placedItemId: string | undefined;
    server.use(
      http.get("/api/v1/auth/me", () => HttpResponse.json({ id: createClientId(), loginName: "admin", role: "ADMIN" })),
      projectProjection("Text project"),
      canvasProjection(() => []),
      http.get("/api/v1/auth/csrf", () => HttpResponse.json({ headerName: "X-XSRF-TOKEN", token: "test-token" })),
      http.post("/api/v1/projects/:projectId/artifacts", async ({ request }) => {
        keys.push(request.headers.get("Idempotency-Key") ?? "");
        requests.push(await request.json());
        if (stage === "artifact" && keys.length === 1) return HttpResponse.error();
        return HttpResponse.json({ id: artifactId }, { status: 201 });
      }),
      http.post("/api/v1/projects/:projectId/canvas/commands", async ({ request }) => {
        const body = (await request.json()) as { commands: Array<{ itemId: string; artifactId: string }> };
        placements.push(body);
        if (stage === "placement" && placements.length === 1) return HttpResponse.error();
        placedItemId = body.commands[0]?.itemId;
        expect(body.commands[0]?.artifactId).toBe(artifactId);
        return HttpResponse.json({ items: [] });
      }),
    );
    const user = userEvent.setup();
    render(
      <QueryClientProvider client={createQueryClient()}>
        <MemoryRouter initialEntries={["/projects/project-1"]}>
          <Routes>
            <Route path="/projects/:projectId" element={<ProjectWorkspacePage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    await user.click(screen.getByRole("button", { name: "添加卡片" }));
    await user.click(screen.getByRole("option", { name: "文字" }));
    await screen.findByRole("alert");
    expect(screen.queryByRole("complementary", { name: "创作工具" })).not.toBeInTheDocument();
    act(() => {
      setLocale("en");
    });
    await user.click(screen.getByRole("button", { name: t("canvas.workspace.retryCreateText") }));
    await waitFor(() => expect(placedItemId).toBeTruthy());
    expect(keys).toHaveLength(stage === "artifact" ? 2 : 1);
    expect(keys[0]).toBeTruthy();
    if (stage === "artifact") {
      expect(keys[1]).toBe(keys[0]);
      expect(requests[1]).toEqual(requests[0]);
    }
    if (stage === "placement") expect(placements[1]).toEqual(placements[0]);
    expect(placedItemId).toBeTruthy();
  });

  it.each(["图片", "视频", "音频"])(
    "retries blank %s creation with its original title after changing language",
    async label => {
      const requests: { key: string | null; body: unknown }[] = [];
      let placements = 0;
      server.use(
        http.get("/api/v1/auth/me", () => HttpResponse.json({ id: "admin", loginName: "admin", role: "ADMIN" })),
        http.get("/api/v1/auth/csrf", () => HttpResponse.json({ headerName: "X-XSRF-TOKEN", token: "synthetic" })),
        projectProjection("Creation project"),
        canvasProjection(() => []),
        http.post("/api/v1/projects/:projectId/artifacts", async ({ request }) => {
          requests.push({ key: request.headers.get("Idempotency-Key"), body: await request.json() });
          return requests.length === 1
            ? HttpResponse.error()
            : HttpResponse.json({ id: "created-artifact" }, { status: 201 });
        }),
        http.post("/api/v1/projects/:projectId/canvas/commands", () => {
          placements++;
          return HttpResponse.json({ items: [] });
        }),
      );
      const user = userEvent.setup();
      render(
        <QueryClientProvider client={createQueryClient()}>
          <MemoryRouter initialEntries={["/projects/project-1"]}>
            <Routes>
              <Route path="/projects/:projectId" element={<ProjectWorkspacePage />} />
            </Routes>
          </MemoryRouter>
        </QueryClientProvider>,
      );
      const types = await screen.findByRole("group", { name: "添加卡片" });
      await user.click(within(types).getByRole("button", { name: label }));
      await screen.findByRole("alert");
      act(() => {
        setLocale("ja");
      });
      await user.click(screen.getByRole("button", { name: t("common.retry") }));
      await waitFor(() => expect(placements).toBe(1));
      expect(requests).toHaveLength(2);
      expect(requests[1]).toEqual(requests[0]);
    },
  );

  it("keeps the card while Delete edits a focused text input", async () => {
    server.use(
      http.get("/api/v1/auth/me", () => HttpResponse.json({ id: createClientId(), loginName: "admin", role: "ADMIN" })),
      projectProjection("Canvas test"),
      canvasProjection(() => [
        {
          id: createClientId(),
          subjectType: "ARTIFACT",
          subjectId: createClientId(),
          title: "Existing card",
          x: 10,
          y: 10,
          width: 280,
          height: 180,
          zIndex: 0,
          groupId: null,
          locked: false,
          selectedVersionId: null,
          selectedVersion: null,
          version: 0,
          artifact: {
            id: createClientId(),
            projectId: createClientId(),
            kind: "TEXT",
            title: "Existing card",
            resourceDefaultVersionId: createClientId(),
            version: 0,
            createdAt: "2026-09-23T00:00:00Z",
            updatedAt: "2026-09-23T00:00:00Z",
            resourceDefaultVersion: {
              id: createClientId(),
              versionNo: 1,
              schemaVersion: 1,
              content: { format: "PLAIN_TEXT", text: "Persisted" },
              inputReferences: [],
              createdByKind: "USER",
              runId: null,
              createdAt: "2026-09-23T00:00:00Z",
            },
          },
        },
      ]),
    );
    const user = userEvent.setup();
    render(
      <QueryClientProvider client={createQueryClient()}>
        <MemoryRouter initialEntries={["/projects/project-1"]}>
          <Routes>
            <Route path="/projects/:projectId" element={<ProjectWorkspacePage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    expect(await screen.findByText("Existing card")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("article", { name: "Existing card · 文字" }));
    await user.click(screen.getByRole("button", { name: "编辑内容" }));
    const content = screen.getByRole("textbox", { name: "内容" });
    await user.type(content, "draft");
    await user.keyboard("{Delete}");

    expect(screen.getByText("Existing card")).toBeInTheDocument();
    expect(content).toHaveFocus();
  });

  it.each(["planned", "direct"])(
    "keeps %s UNKNOWN records out of the canvas without a call log shortcut",
    async source => {
      let attemptReads = 0;
      let generationRequests = 0;
      server.use(
        http.get("/api/v1/auth/me", () =>
          HttpResponse.json({
            id: createClientId(),
            loginName: "admin",
            role: "ADMIN",
          }),
        ),
        http.get("/api/v1/projects/:projectId/snapshot", ({ params }) =>
          HttpResponse.json({
            project: {
              id: params.projectId,
              name: "Unknown test",
              aspectRatio: "LANDSCAPE_16_9",
              status: "ACTIVE",
              version: 0,
              createdAt: "2026-09-23T00:00:00Z",
              updatedAt: "2026-09-23T00:00:00Z",
              archivedAt: null,
            },
            canvas: { items: [] },
            director: null,
            activeRun: null,
            activeTasks: [],
            unknownTasks: [
              {
                id: "task-1",
                kind: "IMAGE_GENERATION",
                stepKey: "image-2",
                planId: source === "planned" ? "plan-1" : null,
                runId: source === "planned" ? "run-1" : null,
                attemptNo: 1,
                status: "UNKNOWN",
                cancelRequested: false,
                version: 3,
                providerRequestId: null,
                errorCode: "PROVIDER_SUBMISSION_UNKNOWN",
                updatedAt: "2026-09-23T00:00:00Z",
                input: { privatePrompt: "not for UI" },
              },
            ],
            snapshotSeq: 1,
          }),
        ),
        projectProjection("Unknown test"),
        canvasProjection(() => []),
        http.get("/api/v1/projects/:projectId/tasks/:taskId/attempts", () => {
          attemptReads += 1;
          return HttpResponse.json([]);
        }),
        http.post("/api/v1/projects/:projectId/tasks/:taskId/new-attempt", () => {
          generationRequests += 1;
          return HttpResponse.json({});
        }),
      );
      render(
        <QueryClientProvider client={createQueryClient()}>
          <MemoryRouter initialEntries={["/projects/project-1"]}>
            <Routes>
              <Route path="/projects/:projectId" element={<ProjectWorkspacePage />} />
            </Routes>
          </MemoryRouter>
        </QueryClientProvider>,
      );
      expect(await screen.findByRole("heading", { name: "Unknown test" })).toBeInTheDocument();
      expect(screen.queryByRole("link", { name: "调用日志" })).not.toBeInTheDocument();
      expect(screen.queryByText(/个任务的外部提交结果未知/)).not.toBeInTheDocument();
      expect(screen.queryByText("查看待核对任务")).not.toBeInTheDocument();
      expect(screen.queryByText(/not for UI/)).not.toBeInTheDocument();
      expect(attemptReads).toBe(0);
      expect(generationRequests).toBe(0);
    },
  );

  it.each(["WAITING_TASKS", "BLOCKED"])(
    "does not show an external %s notice when the Agent is not on the canvas",
    async status => {
      let detailReads = 0;
      server.use(
        http.get("/api/v1/auth/me", () =>
          HttpResponse.json({
            id: "admin",
            loginName: "admin",
            role: "ADMIN",
          }),
        ),
        http.get("/api/v1/projects/:projectId/snapshot", () =>
          HttpResponse.json({
            project: { id: "project-1", name: "Hidden Agent", status: "ACTIVE" },
            canvas: { items: [] },
            director: null,
            activeRun: { id: "run-1", agentInstanceId: "hidden-agent", status },
            activeTasks: [],
            unknownTasks: [],
            snapshotSeq: 1,
          }),
        ),
        projectProjection("Hidden Agent"),
        canvasProjection(() => []),
        http.get("/api/v1/projects/:projectId/runs/:runId/tasks", () => {
          detailReads++;
          return HttpResponse.json([]);
        }),
        http.get("/api/v1/projects/:projectId/runs/:runId/actions", () => {
          detailReads++;
          return HttpResponse.json([]);
        }),
      );
      render(
        <QueryClientProvider client={createQueryClient()}>
          <MemoryRouter initialEntries={["/projects/project-1"]}>
            <Routes>
              <Route path="/projects/:projectId" element={<ProjectWorkspacePage />} />
            </Routes>
          </MemoryRouter>
        </QueryClientProvider>,
      );

      await screen.findByRole("heading", { name: "Hidden Agent" });
      for (const label of ["运行已阻断", "任务对话"]) {
        expect(screen.queryByRole("region", { name: label })).not.toBeInTheDocument();
      }
      expect(screen.queryByRole("link", { name: "调用日志" })).not.toBeInTheDocument();
      expect(detailReads).toBe(0);
    },
  );

  it("opens an existing Agent and its conversation in the dock without placing it from resources", async () => {
    const now = "2026-09-26T00:00:00Z";
    const agent: Agent = {
      id: "original-agent",
      projectId: "project-1",
      profileKey: "creator",
      profileVersion: 1,
      name: "Original creator",
      instruction: "Keep the existing conversation",
      version: 0,
      createdAt: now,
      updatedAt: now,
    };
    const activeRun = {
      id: "original-run",
      agentInstanceId: agent.id,
      status: "RUNNING",
      conversationId: `conversation-${agent.id}`,
      conversationTurn: 1,
      instruction: "Create an image of the garden",
      createdAt: now,
    };
    const commands = vi.fn();
    const creates = vi.fn();
    server.use(
      http.get("/api/v1/auth/me", () => HttpResponse.json({ id: "admin", loginName: "admin", role: "ADMIN" })),
      http.get("/api/v1/projects/:projectId/snapshot", () =>
        HttpResponse.json({
          project: { id: "project-1", name: "Original project", status: "ACTIVE" },
          canvas: { items: [] },
          connections: [],
          director: agent,
          activeRun,
          activeTasks: [],
          unknownTasks: [],
          snapshotSeq: 1,
        }),
      ),
      projectProjection("Original project"),
      canvasProjection(() => []),
      http.put("/api/v1/projects/:projectId/director", () => {
        creates();
        return HttpResponse.json(agent);
      }),
      http.post("/api/v1/projects/:projectId/canvas/commands", () => {
        commands();
        return HttpResponse.json({ items: [] });
      }),
    );
    const user = userEvent.setup();
    render(
      <QueryClientProvider client={createQueryClient()}>
        <MemoryRouter initialEntries={["/projects/project-1"]}>
          <Routes>
            <Route path="/projects/:projectId" element={<ProjectWorkspacePage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    await screen.findByRole("heading", { name: "Original project" });
    await user.click(screen.getByRole("button", { name: "资源" }));
    expect(screen.queryByText("Original creator · Agent")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "关闭抽屉" }));
    await user.click(screen.getByRole("button", { name: "打开创作导演" }));
    const conversation = await screen.findByRole("region", { name: "任务对话" });
    expect(conversation).toHaveTextContent(activeRun.instruction);
    expect(screen.getByRole("button", { name: "停止" })).toBeEnabled();
    expect(document.querySelector(".react-flow__node")).toBeNull();
    expect(commands).not.toHaveBeenCalled();
    expect(creates).not.toHaveBeenCalled();
  });

  it("saves project Agent configuration and preflights the current canvas", async () => {
    const agentId = createClientId();
    let updated = false;
    let activeRun: {
      id: string;
      agentInstanceId: string;
      status: string;
      conversationId: string;
      conversationTurn: number;
      instruction: string;
      createdAt: string;
    } | null = null;
    let starts = 0;
    let modelAvailable = false;
    const idempotencyKeys: string[] = [];
    server.use(
      http.get("/api/v1/auth/me", () => HttpResponse.json({ id: createClientId(), loginName: "admin", role: "ADMIN" })),
      projectProjection("Agent canvas"),
      http.get("/api/v1/auth/csrf", () => HttpResponse.json({ headerName: "X-XSRF-TOKEN", token: "test-token" })),
      http.post("/api/v1/projects/:projectId/runs/preflight", async ({ request }) => {
        expect(await request.json()).toMatchObject({ agentId, skillSelection: { mode: "NONE", skills: [] } });
        return HttpResponse.json({
          agentId,
          agentVersion: updated ? 1 : 0,
          agentName: updated ? "Agent Beta" : "Agent Alpha",
          conversationId: `conversation-${agentId}`,
          conversationVersion: 0,
          conversationTurnCount: 0,
          memoryTruncated: false,
          creativeSkills: [],
          agentInstruction: updated ? "Updated instruction" : "Initial instruction",
          modelAvailable,
          providerAdapter: modelAvailable ? "FakeChatModel" : null,
          modelId: modelAvailable ? "fixture-model" : null,
          toolCalling: true,
          policySnapshot: {
            schemaVersion: 7,
            toolPolicyVersion: 6,
            systemPromptVersion: 14,
            allowedTools: ["read_canvas"],
            modelConfigSource: "fixture",
            modelConfigVersion: 7,
            maxModelTurns: null,
            maxToolExecutions: null,
          },
        });
      }),
      http.get("/api/v1/projects/:projectId/snapshot", ({ params }) =>
        HttpResponse.json({
          project: { id: params.projectId, name: "Agent canvas", status: "ACTIVE" },
          canvas: { items: [] },
          director: agent(updated),
          activeRun,
          activeTasks: [],
          unknownTasks: [],
          snapshotSeq: 0,
        }),
      ),
      http.post("/api/v1/projects/:projectId/runs", async ({ request }) => {
        const body = (await request.json()) as {
          agentId: string;
          instruction: string;
          expectedAgentVersion: number;
          expectedModelConfigSource: string;
          expectedModelConfigVersion: number;
          expectedSystemPromptVersion: number;
          selectedItemIds: string[];
        };
        expect(body).toMatchObject({
          agentId,
          instruction: "规划三个镜头",
          conversationId: `conversation-${agentId}`,
          expectedConversationVersion: 0,
          expectedAgentVersion: 1,
          expectedModelConfigSource: "fixture",
          expectedModelConfigVersion: 7,
          expectedSystemPromptVersion: 14,
        });
        expect(Array.isArray(body.selectedItemIds)).toBe(true);
        idempotencyKeys.push(request.headers.get("Idempotency-Key") ?? "");
        starts += 1;
        if (starts === 1) return new HttpResponse(null, { status: 503 });
        if (starts === 2)
          return HttpResponse.json(
            {
              code: "SYSTEM_PROMPT_CONFLICT",
              title: "系统提示词已变化",
              detail: "请重新检查运行范围。",
              retryable: false,
            },
            { status: 409, headers: { "Content-Type": "application/problem+json" } },
          );
        activeRun = {
          id: createClientId(),
          agentInstanceId: agentId,
          status: "RUNNING",
          conversationId: `conversation-${agentId}`,
          conversationTurn: 1,
          instruction: "规划三个镜头",
          createdAt: "2026-09-23T00:00:00Z",
        };
        return HttpResponse.json(activeRun, { status: 201 });
      }),
      http.post("/api/v1/projects/:projectId/runs/:runId/cancel", () => {
        const canceled = { ...activeRun, status: "CANCEL_REQUESTED" };
        activeRun = null;
        return HttpResponse.json(canceled);
      }),
      http.get("/api/v1/projects/:projectId/runs", ({ request }) => {
        expect(new URL(request.url).searchParams.get("agentId")).toBe(agentId);
        return HttpResponse.json({
          items: [
            {
              id: "historical-run",
              agentInstanceId: agentId,
              status: "CANCELED",
              instruction: "之前的创作",
              createdAt: "2026-09-22T10:00:00Z",
              updatedAt: "2026-09-22T10:01:00Z",
              completedAt: "2026-09-22T10:01:00Z",
            },
          ],
          nextCursor: null,
        });
      }),
      http.patch("/api/v1/projects/:projectId/agents/:agentId", async ({ request }) => {
        const body = (await request.json()) as { name: string; instruction: string };
        updated = body.name === "Agent Beta" && body.instruction === "Updated instruction";
        return HttpResponse.json(agent(updated));
      }),
      canvasProjection(() => []),
    );
    function agent(isUpdated: boolean) {
      return {
        id: agentId,
        projectId: "project-1",
        profileKey: "creator",
        profileVersion: 1,
        name: isUpdated ? "Agent Beta" : "Agent Alpha",
        instruction: isUpdated ? "Updated instruction" : "Initial instruction",
        version: isUpdated ? 1 : 0,
        createdAt: "2026-09-23T00:00:00Z",
        updatedAt: "2026-09-23T00:00:00Z",
      };
    }
    render(
      <QueryClientProvider client={createQueryClient()}>
        <MemoryRouter initialEntries={["/projects/project-1"]}>
          <Routes>
            <Route path="/projects/:projectId" element={<ProjectWorkspacePage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    await screen.findByText("Agent canvas");
    await userEvent.click(screen.getByRole("button", { name: "打开创作导演" }));
    const heading = await screen.findByRole("heading", { name: "创作导演" });
    const card = heading.closest("article");
    expect(card).not.toBeNull();
    expect(card).toHaveClass("agent-chat-surface");
    expect(document.querySelector(".react-flow__node")).toBeNull();
    fireEvent.click(within(card as HTMLElement).getByRole("button", { name: "Agent 设置" }));
    fireEvent.click(heading);
    const editorArea = heading.closest("article") as HTMLElement;
    const name = within(editorArea).getByDisplayValue("Agent Alpha");
    const instruction = within(editorArea).getByDisplayValue("Initial instruction");
    await changeControl(name, { target: { value: "Agent Beta" } });
    await changeControl(instruction, { target: { value: "Updated instruction" } });
    fireEvent.submit(name.closest("form") as HTMLFormElement);

    await waitFor(() => expect(updated).toBe(true));
    expect(await screen.findByRole("heading", { name: "创作导演" })).toBeInTheDocument();

    fireEvent.click(within(editorArea).getByRole("button", { name: "聊天" }));
    const taskInput = within(editorArea).getByLabelText("本次任务");
    await changeControl(taskInput, { target: { value: "规划三个镜头" } });
    fireEvent.click(within(editorArea).getByRole("button", { name: "发送" }));
    expect(await within(editorArea).findByRole("alert")).toHaveTextContent("未配置 ChatModel，无法启动运行");
    expect(starts).toBe(0);
    modelAvailable = true;
    await waitFor(() => expect(within(editorArea).getByRole("button", { name: "发送" })).toBeEnabled());
    fireEvent.click(within(editorArea).getByRole("button", { name: "发送" }));
    await waitFor(() => expect(starts).toBe(1));
    await waitFor(() => expect(within(editorArea).getByRole("button", { name: "发送" })).toBeEnabled());
    fireEvent.click(within(editorArea).getByRole("button", { name: "发送" }));
    await waitFor(() => expect(starts).toBe(2));
    expect(idempotencyKeys[0]).toBeTruthy();
    expect(idempotencyKeys[1]).toBe(idempotencyKeys[0]);
    await waitFor(() => expect(within(editorArea).getByRole("button", { name: "发送" })).toBeEnabled());
    fireEvent.click(within(editorArea).getByRole("button", { name: "发送" }));
    await waitFor(() => expect(starts).toBe(3));
    expect(idempotencyKeys[2]).not.toBe(idempotencyKeys[1]);
    expect(within(editorArea).queryByText("确认开始")).not.toBeInTheDocument();
    expect(await within(editorArea).findByRole("button", { name: "停止" })).toBeEnabled();
    fireEvent.click(within(editorArea).getByRole("button", { name: "停止" }));
    await waitFor(() => expect(screen.getByText("准备就绪")).toBeInTheDocument());
    fireEvent.click(within(card as HTMLElement).getByRole("button", { name: "会话列表" }));
    expect(await within(card as HTMLElement).findByRole("button", { name: /之前的创作/ })).toBeInTheDocument();
  });

  it("loads the archived original for a generated image card", async () => {
    const assetId = createClientId();
    const artifactId = createClientId();
    const versionId = createClientId();
    const selectedVersion: NonNullable<CanvasItem["selectedVersion"]> = {
      id: versionId,
      versionNo: 1,
      schemaVersion: 1,
      content: {
        assetId,
        prompt: "Ridge sunrise",
        workflowVersion: "mock-image-v1",
        sourceTaskId: createClientId(),
        parameters: { mock: true, displayLabel: "演示素材" },
      },
      inputReferences: [],
      createdByKind: "TASK",
      runId: createClientId(),
      createdAt: "2026-09-23T00:00:00Z",
    };
    server.use(
      http.get("/api/v1/auth/me", () => HttpResponse.json({ id: createClientId(), loginName: "admin", role: "ADMIN" })),
      projectProjection("Image canvas"),
      canvasProjection(() => [
        {
          id: createClientId(),
          subjectType: "ARTIFACT",
          subjectId: artifactId,
          title: "Demo still",
          x: 10,
          y: 10,
          width: 300,
          height: 300,
          zIndex: 0,
          groupId: createClientId(),
          locked: false,
          selectedVersionId: versionId,
          selectedVersion,
          version: 0,
          artifact: {
            id: artifactId,
            projectId: "project-1",
            kind: "IMAGE",
            title: "Demo still",
            resourceDefaultVersionId: versionId,
            version: 0,
            createdAt: "2026-09-23T00:00:00Z",
            updatedAt: "2026-09-23T00:00:00Z",
            resourceDefaultVersion: selectedVersion,
          },
        },
      ]),
    );
    render(
      <QueryClientProvider client={createQueryClient()}>
        <MemoryRouter initialEntries={["/projects/project-1"]}>
          <Routes>
            <Route path="/projects/:projectId" element={<ProjectWorkspacePage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    // React Flow marks unmeasured nodes visibility:hidden in jsdom; the image still exists in the DOM.
    const preview = await screen.findByAltText("Demo still 的预览");
    expect(preview).toHaveAttribute("src", `/api/v1/projects/project-1/assets/${assetId}/content`);
    expect(screen.getByLabelText("放大图片")).toBeInTheDocument();
    expect(screen.getByText("演示素材")).toBeInTheDocument();
    fireEvent.error(preview);
    expect(screen.getByText("预览暂不可用")).toBeInTheDocument();
  });

  it("keeps generated video on its poster until hover playback without selecting the node", async () => {
    const play = vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();
    const pause = vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
    const assetId = createClientId();
    const artifactId = createClientId();
    const versionId = createClientId();
    const selectedVersion: NonNullable<CanvasItem["selectedVersion"]> = {
      id: versionId,
      versionNo: 1,
      schemaVersion: 1,
      content: {
        assetId,
        prompt: "Coffee",
        workflowVersion: "mock-video-v1",
        sourceTaskId: createClientId(),
        parameters: { mock: true },
      },
      inputReferences: [],
      createdByKind: "TASK",
      runId: createClientId(),
      createdAt: "2026-09-23T00:00:00Z",
    };
    server.use(
      http.get("/api/v1/auth/me", () => HttpResponse.json({ id: createClientId(), loginName: "admin", role: "ADMIN" })),
      projectProjection("Video canvas"),
      canvasProjection(() => [
        {
          id: createClientId(),
          subjectType: "ARTIFACT",
          subjectId: artifactId,
          title: "Demo clip",
          x: 10,
          y: 10,
          width: 300,
          height: 300,
          zIndex: 0,
          groupId: null,
          locked: false,
          selectedVersionId: versionId,
          selectedVersion,
          version: 0,
          artifact: {
            id: artifactId,
            projectId: "project-1",
            kind: "VIDEO",
            title: "Demo clip",
            resourceDefaultVersionId: versionId,
            version: 0,
            createdAt: "2026-09-23T00:00:00Z",
            updatedAt: "2026-09-23T00:00:00Z",
            resourceDefaultVersion: selectedVersion,
          },
        },
      ]),
    );
    render(
      <QueryClientProvider client={createQueryClient()}>
        <MemoryRouter initialEntries={["/projects/project-1"]}>
          <Routes>
            <Route path="/projects/:projectId" element={<ProjectWorkspacePage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    const poster = await screen.findByAltText("Demo clip 的视频封面");
    expect(poster).toHaveAttribute("src", `/api/v1/projects/project-1/assets/${assetId}/thumbnail`);
    expect(screen.queryByLabelText("Demo clip 的视频")).not.toBeInTheDocument();
    fireEvent.mouseEnter(poster.parentElement!);
    expect(screen.queryByLabelText("Demo clip 的视频")).not.toBeInTheDocument();
    expect(play).not.toHaveBeenCalled();
    await screen.findByLabelText("Demo clip 的视频", {}, { timeout: 2000 });
    expect(screen.getByLabelText("Demo clip 的视频")).toHaveAttribute(
      "src",
      `/api/v1/projects/project-1/assets/${assetId}/content`,
    );
    expect(screen.getByLabelText("Demo clip 的视频")).toHaveProperty("muted", true);
    expect(screen.getByText("演示视频")).toBeInTheDocument();
    expect(play).toHaveBeenCalledOnce();
    expect(useCanvasStore.getState().selectedIds).toEqual([]);
    expect(screen.queryByLabelText("所选卡片编辑区")).not.toBeInTheDocument();
    fireEvent.mouseLeave(screen.getByLabelText("Demo clip 的视频").parentElement!);
    expect(pause).toHaveBeenCalled();
  });
});
