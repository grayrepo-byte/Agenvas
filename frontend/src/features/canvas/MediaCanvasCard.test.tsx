import userEvent from "@testing-library/user-event";
import { QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router";
import { createQueryClient } from "../../app/queryClient";
import type { Artifact, CanvasItem, Task } from "../../shared/api/client";
import { changeControl, clickControl, selectValue } from "../../test/controls";
import { server } from "../../test/server";
import { MediaCanvasCard } from "./MediaCanvasCard";
import {
  imageFunctionSettings,
  imageFunctionsFixture,
  imageWorkflowCapability,
} from "../../test/imageFunctionsFixture";
import { videoFunctionsFixture } from "../../test/videoFunctionsFixture";

vi.mock("./DirectorWorkbench", () => ({
  DirectorWorkbench: ({
    canvasItemId,
    sourceVersionId,
    initialScene,
    onClose,
  }: {
    canvasItemId: string;
    sourceVersionId: string | null;
    initialScene?: unknown;
    onClose: () => void;
  }) => (
    <div role="dialog" aria-label="3D 导演台" data-item={canvasItemId} data-source={sourceVersionId ?? ""}>
      <output aria-label="saved-director-scene">{JSON.stringify(initialScene)}</output>
      <button onClick={onClose}>Close director</button>
    </div>
  ),
}));

// React Flow positions the toolbar; this component test exercises its actual controls and media state.
vi.mock("@xyflow/react", () => ({
  Position: { Top: "top" },
  useStore: () => 1,
  NodeToolbar: ({
    children,
    isVisible,
    className,
  }: {
    children: ReactNode;
    isVisible?: boolean;
    className?: string;
  }) => (isVisible !== false ? <div className={`react-flow__node-toolbar ${className ?? ""}`}>{children}</div> : null),
}));

const artifact: Artifact = {
  id: "image-1",
  projectId: "project-1",
  kind: "IMAGE",
  title: "湖边",
  resourceDefaultVersionId: null,
  resourceDefaultVersion: null,
  version: 0,
  createdAt: "2026-09-26T00:00:00Z",
  updatedAt: "2026-09-26T00:00:00Z",
};

function itemFor(shownArtifact: Artifact): CanvasItem {
  return {
    id: "item-1",
    subjectType: "ARTIFACT",
    subjectId: shownArtifact.id,
    title: shownArtifact.title,
    x: 20,
    y: 40,
    width: 280,
    height: 180,
    zIndex: 1,
    groupId: null,
    locked: false,
    selectedVersionId: shownArtifact.resourceDefaultVersionId,
    selectedVersion: shownArtifact.resourceDefaultVersion,
    version: 0,
    artifact: shownArtifact,
  };
}

function showCard(shownArtifact: Artifact = artifact, onCardClick = vi.fn()) {
  let shownItem = itemFor(shownArtifact);
  const onEdit = vi.fn();
  const client = createQueryClient();
  client.setDefaultOptions({ queries: { retry: false } });
  const card = (selected: boolean, toolbarVisible = true) => (
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <div onClick={onCardClick}>
          <MediaCanvasCard
            artifact={shownArtifact}
            item={shownItem}
            selected={selected}
            toolbarVisible={toolbarVisible}
            locked={false}
            onEdit={onEdit}
          >
            {null}
          </MediaCanvasCard>
        </div>
      </MemoryRouter>
    </QueryClientProvider>
  );
  const view = render(card(true));
  return {
    container: view.container,
    onEdit,
    onCardClick,
    client,
    setItem: (item: CanvasItem) => {
      shownItem = item;
      view.rerender(card(true));
    },
    setToolbarState: (selected: boolean, toolbarVisible = true) => view.rerender(card(selected, toolbarVisible)),
  };
}

describe("MediaCanvasCard", () => {
  beforeEach(() => {
    server.use(
      http.get("/api/v1/auth/me", () =>
        HttpResponse.json({ id: "synthetic-admin", username: "synthetic-admin", role: "ADMIN" }),
      ),
    );
  });

  it("opens outfit extraction with a pinned source and preserves guidance on conflict", async () => {
    let request: unknown;
    const extractionSettings = imageFunctionsFixture();
    extractionSettings.connections[1]!.capabilities[0]!.supportedImageAspectRatios = ["2:3"];
    server.use(
      http.get("/api/v1/projects/project-1/canvas-items/item-1/media-draft", () =>
        HttpResponse.json({ displayMode: "RESULT", version: 0 }),
      ),
      http.get("/api/v1/projects/project-1/assets/:assetId", ({ params }) =>
        HttpResponse.json({ id: params.assetId, width: 1000, height: 1500 }),
      ),
      http.get("/api/v1/settings/media-connections", () => HttpResponse.json(extractionSettings)),
      http.get("/api/v1/settings/media-functions", () => HttpResponse.json(imageFunctionSettings())),
      http.get("/api/v1/auth/csrf", () => HttpResponse.json({ headerName: "X-XSRF-TOKEN", token: "synthetic" })),
      http.post("/api/v1/projects/project-1/artifacts/image-1/image-operations", async ({ request: incoming }) => {
        request = await incoming.json();
        return HttpResponse.json(
          { title: "Conflict", detail: "synthetic source changed", code: "VERSION_CONFLICT", retryable: false },
          { status: 409, headers: { "Content-Type": "application/problem+json" } },
        );
      }),
    );
    const shown: Artifact = {
      ...artifact,
      resourceDefaultVersionId: "image-version",
      resourceDefaultVersion: {
        id: "image-version",
        versionNo: 1,
        schemaVersion: 1,
        content: { sourceType: "UPLOAD", assetId: "image-asset" },
        inputReferences: [],
        createdByKind: "USER",
        runId: null,
        createdAt: artifact.createdAt,
      },
    };
    const view = showCard(shown);
    expect(await screen.findByRole("button", { name: "保存为服装参考" })).toBeVisible();
    await clickControl(await screen.findByRole("button", { name: "服装提取" }));
    const guidance = await screen.findByRole("textbox", { name: "提取说明（可选）" });
    fireEvent.change(guidance, { target: { value: "左侧人物" } });
    view.setItem({
      ...itemFor(shown),
      version: 1,
      selectedVersionId: "new-version",
      selectedVersion: {
        ...shown.resourceDefaultVersion!,
        id: "new-version",
        content: { sourceType: "UPLOAD", assetId: "new-asset" },
      },
    });
    await clickControl(screen.getByRole("button", { name: "开始处理" }));
    await waitFor(() =>
      expect(request).toEqual(
        expect.objectContaining({
          operation: "COSTUME_EXTRACT",
          sourceVersionId: "image-version",
          expectedCanvasItemVersion: 0,
          instruction: "左侧人物",
          expectedFunctionVersion: 3,
          expectedCapabilityVersion: 1,
        }),
      ),
    );
    expect(await screen.findByText("synthetic source changed")).toBeVisible();
    expect(guidance).toHaveValue("左侧人物");
  });
  it.each([
    ["IMAGE", "RESULT"],
    ["VIDEO", "RESULT"],
    ["AUDIO", "RESULT"],
    ["IMAGE", "DRAFT"],
    ["VIDEO", "DRAFT"],
    ["AUDIO", "DRAFT"],
  ] as const)(
    "reads %s history on toolbar demand while displaying %s and refreshes after invalidation",
    async (kind, displayMode) => {
      if (kind === "AUDIO") {
        vi.spyOn(HTMLAudioElement.prototype, "pause").mockImplementation(() => {});
        // Keep version navigation available even when the selected audio's waveform cannot be fetched.
        server.use(http.get("/api/v1/projects/project-1/assets/saved-asset/content", () => HttpResponse.error()));
      }
      const result: NonNullable<Artifact["resourceDefaultVersion"]> = {
        id: "saved-version",
        versionNo: 8,
        schemaVersion: 1,
        content: { sourceType: "UPLOAD", assetId: "saved-asset" },
        inputReferences: [],
        createdByKind: "USER" as const,
        runId: null,
        createdAt: artifact.createdAt,
      };
      const shown = { ...artifact, kind, resourceDefaultVersionId: result.id, resourceDefaultVersion: result };
      let versions = [result];
      const readHistory = vi.fn(() => HttpResponse.json({ items: versions }));
      server.use(
        http.get("/api/v1/projects/project-1/canvas-items/item-1/media-draft", () =>
          HttpResponse.json({ displayMode, version: 0 }),
        ),
        http.get("/api/v1/projects/project-1/artifacts/image-1/run", () => HttpResponse.json([])),
        http.get("/api/v1/projects/project-1/canvas/items/item-1/media-versions", readHistory),
      );
      const client = createQueryClient();
      const card = (selected: boolean, toolbarVisible = true) => (
        <QueryClientProvider client={client}>
          <MemoryRouter>
            <MediaCanvasCard
              artifact={shown}
              item={itemFor(shown)}
              selected={selected}
              toolbarVisible={toolbarVisible}
              locked={false}
              onEdit={vi.fn()}
            >
              {null}
            </MediaCanvasCard>
          </MemoryRouter>
        </QueryClientProvider>
      );
      const view = render(card(false));
      await waitFor(() => expect(client.isFetching()).toBe(0));
      expect(readHistory).not.toHaveBeenCalled();
      view.rerender(card(true, false));
      await waitFor(() => expect(client.isFetching()).toBe(0));
      expect(readHistory).not.toHaveBeenCalled();
      view.rerender(card(true));
      expect(await screen.findByRole("button", { name: "版本 v1" })).toBeVisible();
      expect(readHistory).toHaveBeenCalledTimes(1);
      if (displayMode === "RESULT") {
        if (kind === "AUDIO") expect(await screen.findByRole("button", { name: "重试波形" })).toBeVisible();
        const label = { IMAGE: "下载图片", VIDEO: "下载视频", AUDIO: "下载音频" }[kind];
        const download = screen.getByRole("link", { name: label });
        expect(download).toHaveAttribute("title", label);
        expect(download).toHaveAttribute("download");
        expect(download).toHaveAttribute("href", "/api/v1/projects/project-1/assets/saved-asset/content");
        download.focus();
        await userEvent.keyboard("{ArrowRight}");
        expect(screen.getByRole("button", { name: "版本 v1" })).toHaveFocus();
      }
      view.rerender(card(false));
      versions = [...versions, { ...result, id: "later-version", versionNo: 12 }];
      await act(async () => {
        await client.invalidateQueries({ queryKey: ["canvas-media-versions", "project-1"] });
      });
      expect(readHistory).toHaveBeenCalledTimes(1);
      view.rerender(card(true));
      await waitFor(() => expect(readHistory).toHaveBeenCalledTimes(2));
      await waitFor(() => expect(client.isFetching()).toBe(0));
      await clickControl(screen.getByRole("button", { name: "版本 v1" }));
      expect(await screen.findByRole("menuitem", { name: "v2 选用此版本" })).toBeVisible();
      expect(screen.getByRole("menuitem", { name: "v1 当前选用" })).toBeVisible();
    },
  );

  it.each(["IMAGE", "VIDEO", "AUDIO"] as const)(
    "discovers unselected %s results before its toolbar is shown",
    async kind => {
      const result: NonNullable<Artifact["resourceDefaultVersion"]> = {
        id: "saved-version",
        versionNo: 8,
        schemaVersion: 1,
        content: { sourceType: "UPLOAD", assetId: "saved-asset" },
        inputReferences: [],
        createdByKind: "USER" as const,
        runId: null,
        createdAt: artifact.createdAt,
      };
      const shown = { ...artifact, kind };
      const readHistory = vi.fn(() => HttpResponse.json({ items: [result] }));
      server.use(
        http.get("/api/v1/projects/project-1/artifacts/image-1/run", () => HttpResponse.json([])),
        http.get("/api/v1/projects/project-1/canvas/items/item-1/media-versions", readHistory),
      );
      const client = createQueryClient();
      const card = (selected: boolean) => (
        <QueryClientProvider client={client}>
          <MemoryRouter>
            <MediaCanvasCard artifact={shown} item={itemFor(shown)} selected={selected} locked={false} onEdit={vi.fn()}>
              {null}
            </MediaCanvasCard>
          </MemoryRouter>
        </QueryClientProvider>
      );
      const view = render(card(false));
      await waitFor(() => expect(readHistory).toHaveBeenCalledTimes(1));
      await waitFor(() => expect(client.isFetching()).toBe(0));
      expect(screen.queryByRole("button", { name: /^上传/ })).not.toBeInTheDocument();
      view.rerender(card(true));
      await clickControl(await screen.findByRole("button", { name: "版本" }));
      expect(await screen.findByRole("menuitem", { name: "v1 选用此版本" })).toBeVisible();
      expect(readHistory).toHaveBeenCalledTimes(1);
    },
  );

  describe("audio trimming", () => {
    beforeEach(() => {
      vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
      server.use(
        http.get("/api/v1/projects/project-1/canvas-items/item-1/media-draft", () =>
          HttpResponse.json({ displayMode: "RESULT", version: 0 }),
        ),
        http.get("/api/v1/projects/project-1/assets/:assetId", ({ params }) =>
          HttpResponse.json({ id: params.assetId, durationMs: 23_456 }),
        ),
        http.get("/api/v1/projects/project-1/assets/:assetId/content", () => HttpResponse.error()),
        http.get("/api/v1/auth/csrf", () => HttpResponse.json({ headerName: "X-XSRF-TOKEN", token: "synthetic" })),
      );
    });
    function audioArtifact(): Artifact {
      return {
        ...artifact,
        kind: "AUDIO",
        resourceDefaultVersionId: "audio-version",
        resourceDefaultVersion: {
          id: "audio-version",
          versionNo: 1,
          schemaVersion: 1,
          content: { sourceType: "UPLOAD", assetId: "audio-asset" },
          inputReferences: [],
          createdByKind: "USER",
          runId: null,
          createdAt: artifact.createdAt,
        },
      };
    }

    it("pins the opened source, item version and asset when the card selection changes", async () => {
      let request: unknown;
      server.use(
        http.post("/api/v1/projects/project-1/artifacts/image-1/audio-trims", async ({ request: incoming }) => {
          request = await incoming.json();
          return HttpResponse.json({ id: "trim-task", status: "READY" });
        }),
      );
      const shown = audioArtifact();
      const view = showCard(shown);
      await waitFor(() => expect(screen.getByRole("button", { name: "裁剪音频" })).toBeEnabled());
      vi.mocked(HTMLMediaElement.prototype.pause).mockClear();
      await clickControl(screen.getByRole("button", { name: "裁剪音频" }));
      expect(HTMLMediaElement.prototype.pause).toHaveBeenCalled();
      const dialog = screen.getByRole("dialog", { name: "裁剪音频" });
      fireEvent.change(within(dialog).getByRole("spinbutton", { name: "入点（秒）" }), { target: { value: "1.234" } });
      act(() =>
        view.setItem({
          ...itemFor(shown),
          selectedVersionId: "new-version",
          version: 9,
          selectedVersion: {
            ...shown.resourceDefaultVersion!,
            id: "new-version",
            content: { sourceType: "UPLOAD", assetId: "new-audio-asset" },
          },
        }),
      );
      expect(within(dialog).getByLabelText("湖边 的音频")).toHaveAttribute(
        "src",
        "/api/v1/projects/project-1/assets/audio-asset/content",
      );
      act(() => view.setToolbarState(false));
      expect(dialog).toBeVisible();
      await clickControl(within(dialog).getByRole("button", { name: "创建音频片段" }));
      await waitFor(() =>
        expect(request).toEqual({
          canvasItemId: "item-1",
          sourceVersionId: "audio-version",
          expectedCanvasItemVersion: 0,
          startMs: 1234,
          endMs: 15000,
          format: "WAV",
        }),
      );
      await waitFor(() => expect(screen.queryByRole("dialog", { name: "裁剪音频" })).not.toBeInTheDocument());
    });

    it("requires a selected audio result and valid duration before opening", async () => {
      const shown = audioArtifact();
      server.use(
        http.get("/api/v1/projects/project-1/assets/audio-asset", () =>
          HttpResponse.json({ id: "audio-asset", durationMs: null }),
        ),
      );
      const view = showCard(shown);
      expect(screen.getByRole("button", { name: "裁剪音频" })).toBeDisabled();
      act(() => view.setItem({ ...itemFor(shown), selectedVersionId: null, selectedVersion: null }));
      expect(screen.queryByRole("button", { name: "裁剪音频" })).not.toBeInTheDocument();
    });
  });

  it("keeps draft actions available without presenting result tools on an empty video", () => {
    const video: Artifact = {
      ...artifact,
      kind: "VIDEO",
      resourceDefaultVersion: null,
      resourceDefaultVersionId: null,
    };
    showCard(video);
    expect(screen.getByRole("button", { name: "编辑草稿" })).toBeEnabled();
    for (const name of ["视频高清", "深度提取", "编辑"]) {
      expect(screen.queryByRole("button", { name })).not.toBeInTheDocument();
    }
  });

  describe("video tools", () => {
    beforeEach(() => {
      server.use(
        http.get("/api/v1/settings/media-functions", () =>
          HttpResponse.json([
            { operation: "VIDEO_UPSCALE", capabilityId: null, version: 0 },
            { operation: "VIDEO_DEPTH_MAP", capabilityId: "depth-cap", version: 2 },
            { operation: "VIDEO_EXTRACT_AUDIO", capabilityId: "audio-cap", version: 1 },
          ]),
        ),
        http.get("/api/v1/settings/media-connections", () => HttpResponse.json(videoFunctionsFixture())),
        http.get("/api/v1/projects/project-1/canvas-items/item-1/media-draft", () =>
          HttpResponse.json({ displayMode: "RESULT", version: 0 }),
        ),
        http.get("/api/v1/auth/csrf", () => HttpResponse.json({ headerName: "X-XSRF-TOKEN", token: "synthetic" })),
      );
    });
    function showVideo() {
      return showCard({
        ...artifact,
        kind: "VIDEO",
        resourceDefaultVersionId: "video-version",
        resourceDefaultVersion: {
          id: "video-version",
          versionNo: 1,
          schemaVersion: 1,
          content: { sourceType: "UPLOAD", assetId: "video-asset" },
          inputReferences: [],
          createdByKind: "USER",
          runId: null,
          createdAt: artifact.createdAt,
        },
      });
    }

    it("explains unconfigured AI upscale without a settings shortcut", async () => {
      showVideo();
      await clickControl(screen.getByRole("button", { name: "视频高清" }));
      const panel = await screen.findByRole("dialog", { name: "视频高清" });
      expect(await within(panel).findByText("尚未配置处理能力，请先前往功能设置。")).toBeVisible();
      expect(within(panel).queryByRole("link", { name: "功能设置" })).not.toBeInTheDocument();
      expect(within(panel).queryByRole("button", { name: "开始处理" })).not.toBeInTheDocument();
    });

    it("pins the video and configured function version when extracting depth", async () => {
      let request: unknown;
      server.use(
        http.post("/api/v1/projects/project-1/artifacts/image-1/video-operations", async ({ request: incoming }) => {
          request = await incoming.json();
          return HttpResponse.json({ id: "depth", status: "READY" });
        }),
      );
      showVideo();
      await clickControl(screen.getByRole("button", { name: "深度提取" }));
      await clickControl(await screen.findByRole("button", { name: "开始处理" }));
      await waitFor(() =>
        expect(request).toEqual({
          operation: "DEPTH_MAP",
          canvasItemId: "item-1",
          sourceVersionId: "video-version",
          expectedCanvasItemVersion: 0,
          expectedFunctionVersion: 2,
          expectedCapabilityVersion: 1,
          prompt: "",
          parameters: {},
        }),
      );
      await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    });

    it("uses the configured AI upscale contract and submits its visible scale", async () => {
      let request: unknown;
      server.use(
        http.get("/api/v1/settings/media-functions", () =>
          HttpResponse.json([{ operation: "VIDEO_UPSCALE", capabilityId: "upscale-cap", version: 5 }]),
        ),
        http.post("/api/v1/projects/project-1/artifacts/image-1/video-operations", async ({ request: incoming }) => {
          request = await incoming.json();
          return HttpResponse.json({ id: "upscale", status: "READY" });
        }),
      );
      showVideo();
      await clickControl(screen.getByRole("button", { name: "视频高清" }));
      const panel = await screen.findByRole("dialog", { name: "视频高清" });
      await selectValue(await within(panel).findByRole("combobox", { name: /放大倍数/ }), "1");
      await clickControl(within(panel).getByRole("button", { name: "开始处理" }));
      await waitFor(() =>
        expect(request).toEqual({
          operation: "UPSCALE",
          canvasItemId: "item-1",
          sourceVersionId: "video-version",
          expectedCanvasItemVersion: 0,
          expectedFunctionVersion: 5,
          expectedCapabilityVersion: 1,
          prompt: "",
          parameters: { dynamicValues: { video: "video-version", scale: 4 } },
        }),
      );
    });

    it("places audio extraction in Edit and reuses the command key after an uncertain HTTP response", async () => {
      const keys: (string | null)[] = [];
      const requests: unknown[] = [];
      server.use(
        http.post("/api/v1/projects/project-1/artifacts/image-1/video-operations", async ({ request }) => {
          keys.push(request.headers.get("Idempotency-Key"));
          requests.push(await request.json());
          return keys.length === 1
            ? HttpResponse.json(
                { title: "暂时无法读取响应", code: "TEMPORARY_FAILURE", detail: "暂时无法读取响应" },
                { status: 503, headers: { "Content-Type": "application/problem+json" } },
              )
            : HttpResponse.json({ id: "audio", status: "READY" });
        }),
      );
      const view = showVideo();
      expect(screen.queryByRole("button", { name: "音频分离" })).not.toBeInTheDocument();
      await clickControl(screen.getByRole("button", { name: "编辑" }));
      await clickControl(screen.getByRole("menuitem", { name: "音频分离" }));
      await clickControl(await screen.findByRole("button", { name: "开始处理" }));
      expect(await screen.findByRole("alert")).toHaveTextContent("暂时无法读取响应");
      act(() => view.setItem({ ...itemFor(artifact), selectedVersionId: "video-version", version: 1 }));
      await clickControl(screen.getByRole("button", { name: "开始处理" }));
      await waitFor(() => expect(keys).toHaveLength(2));
      expect(keys[0]).toBeTruthy();
      expect(keys[1]).toBe(keys[0]);
      expect(requests[1]).toEqual(requests[0]);
    });
  });
  it.each(["IMAGE", "VIDEO", "AUDIO"] as const)(
    "offers the saved %s result instead of another generation on an empty node",
    async kind => {
      server.use(
        http.get("/api/v1/projects/project-1/artifacts/image-1/run", () =>
          HttpResponse.json([
            { id: "completed-task", status: "SUCCEEDED", output: { selected: false }, createdAt: artifact.createdAt },
          ]),
        ),
        http.get("/api/v1/projects/project-1/canvas/items/item-1/media-versions", () =>
          HttpResponse.json({
            items: [
              {
                id: "completed-version",
                versionNo: 1,
                schemaVersion: 1,
                content: { assetId: "completed-asset" },
                inputReferences: [],
                createdByKind: "TASK",
                runId: "agent-run",
                createdAt: artifact.createdAt,
              },
            ],
          }),
        ),
      );
      const { container } = showCard({ ...artifact, kind });
      expect(await screen.findByText("生成完成，尚未选用")).toBeVisible();
      expect(container.querySelector(".task-status-icon")).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: "版本", hidden: false })).toBeVisible();
      expect(screen.queryByRole("button", { name: "生成视频" })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "上传图片" })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "上传音频" })).not.toBeInTheDocument();
    },
  );

  it("selects the only saved video through CAS and displays its poster without submitting generation", async () => {
    const video = { ...artifact, kind: "VIDEO" as const };
    const result = {
      id: "completed-version",
      versionNo: 1,
      schemaVersion: 1 as const,
      content: {
        assetId: "completed-asset",
        prompt: "Synthetic video",
        workflowVersion: "mock-video-v1",
        sourceTaskId: "completed-task",
        parameters: { mock: true },
      },
      inputReferences: [],
      createdByKind: "TASK" as const,
      runId: "agent-run",
      createdAt: artifact.createdAt,
    };
    const selectedItem = { ...itemFor(video), selectedVersionId: result.id, selectedVersion: result, version: 1 };
    let selection: unknown;
    const generate = vi.fn();
    server.use(
      http.get("/api/v1/auth/csrf", () => HttpResponse.json({ headerName: "X-XSRF-TOKEN", token: "test" })),
      http.get("/api/v1/projects/project-1/artifacts/image-1/run", () =>
        HttpResponse.json([
          { id: "completed-task", status: "SUCCEEDED", output: { selected: false }, createdAt: artifact.createdAt },
        ]),
      ),
      http.get("/api/v1/projects/project-1/canvas/items/item-1/media-versions", () =>
        HttpResponse.json({ items: [result] }),
      ),
      http.post("/api/v1/projects/project-1/canvas/items/item-1/select-media-version", async ({ request }) => {
        selection = await request.json();
        return HttpResponse.json(selectedItem);
      }),
      http.post("/api/v1/projects/project-1/artifacts/image-1/run", generate),
    );
    const { container, setItem, client } = showCard(video);
    await clickControl(await screen.findByRole("button", { name: "版本" }));
    await clickControl(await screen.findByRole("menuitem", { name: "v1 选用此版本" }));
    await waitFor(() => expect(selection).toEqual({ versionId: result.id, expectedVersion: 0 }));
    await act(async () => {
      // The workspace supplies the server's selected node; the resource default stays empty.
      client.setQueryData(["media-draft", "project-1", "item-1"], { displayMode: "RESULT", version: 7 });
      setItem(selectedItem);
    });
    expect(await screen.findByRole("img", { name: "湖边 的视频封面" })).toHaveAttribute(
      "src",
      "/api/v1/projects/project-1/assets/completed-asset/thumbnail",
    );
    expect(container.querySelector(".media-card-empty > svg.ui-placeholder-icon")).not.toBeInTheDocument();
    expect(container.querySelector(".ui-frame-corners")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "播放视频" })).not.toBeInTheDocument();
    expect(screen.queryByLabelText("湖边 的视频")).not.toBeInTheDocument();
    expect(generate).not.toHaveBeenCalled();
  });

  it("keeps UNKNOWN task controls available alongside an older saved result", async () => {
    server.use(
      http.get("/api/v1/projects/project-1/artifacts/image-1/run", () =>
        HttpResponse.json([{ id: "unknown-task", status: "UNKNOWN", errorCode: "SUBMISSION_UNKNOWN" }]),
      ),
      http.get("/api/v1/projects/project-1/canvas/items/item-1/media-versions", () =>
        HttpResponse.json({
          items: [
            {
              id: "older-result",
              versionNo: 1,
              schemaVersion: 1,
              content: { assetId: "older-asset" },
              inputReferences: [],
              createdByKind: "TASK",
              runId: null,
              createdAt: artifact.createdAt,
            },
          ],
        }),
      ),
    );
    const { onEdit } = showCard({ ...artifact, kind: "VIDEO" });
    expect(await screen.findByRole("button", { name: "版本" })).toBeVisible();
    await clickControl(await screen.findByRole("button", { name: "查看任务" }));
    expect(onEdit).toHaveBeenCalledOnce();
    expect(screen.queryByRole("button", { name: "生成视频" })).not.toBeInTheDocument();
  });

  it("offers a read retry instead of generation when completed results fail to load", async () => {
    server.use(
      http.get("/api/v1/projects/project-1/artifacts/image-1/run", () =>
        HttpResponse.json([
          { id: "completed-task", status: "SUCCEEDED", output: { selected: false }, createdAt: artifact.createdAt },
        ]),
      ),
      http.get("/api/v1/projects/project-1/canvas/items/item-1/media-versions", () =>
        HttpResponse.json({}, { status: 503, headers: { "Content-Type": "application/problem+json" } }),
      ),
    );
    showCard({ ...artifact, kind: "VIDEO" });
    expect(await screen.findByRole("button", { name: "重试读取" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "生成视频" })).not.toBeInTheDocument();
  });

  it.each(["IMAGE", "VIDEO", "AUDIO"] as const)("removes card details from %s toolbars", kind => {
    showCard({ ...artifact, kind });
    expect(screen.getByLabelText("媒体卡片操作")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "卡片详情" })).not.toBeInTheDocument();
  });

  beforeEach(() => {
    server.use(
      http.get("/api/v1/projects/project-1/assets/:assetId", ({ params }) =>
        HttpResponse.json({ id: params.assetId, width: 1920, height: 1080 }),
      ),
      http.get("/api/v1/settings/media-functions", () => HttpResponse.json(imageFunctionSettings())),
      http.get("/api/v1/settings/media-connections", () => HttpResponse.json(imageFunctionsFixture())),
      http.get("/api/v1/projects/project-1/canvas-items/item-1/media-draft", () =>
        HttpResponse.json({
          projectId: artifact.projectId,
          canvasItemId: "item-1",
          prompt: "",
          displayMode: "DRAFT",
          parameters: {},
          videoInputMode: null,
          mediaInputs: [],
          mentions: [],
          durationSeconds: null,
          capabilityId: null,
          version: 0,
          createdAt: artifact.createdAt,
          updatedAt: artifact.updatedAt,
        }),
      ),
      http.get("/api/v1/projects/project-1/artifacts/image-1/run", () => HttpResponse.json([])),
    );
  });

  describe.each(["deselect", "hide toolbar"] as const)("when closing via %s", closeMode => {
    beforeEach(() => {
      server.use(
        http.get("/api/v1/projects/project-1/canvas-items/item-1/media-draft", () =>
          HttpResponse.json({
            projectId: artifact.projectId,
            canvasItemId: "item-1",
            displayMode: "RESULT",
            version: 0,
          }),
        ),
        http.get("/api/v1/projects/project-1/assets/image-asset", () =>
          HttpResponse.json({
            id: "image-asset",
            width: 1200,
            height: 800,
          }),
        ),
        http.get("/api/v1/settings/media-functions", () => HttpResponse.json(imageFunctionSettings())),
        http.get("/api/v1/settings/media-connections", () => HttpResponse.json(imageFunctionsFixture())),
      );
    });

    function showResultCard() {
      const card = showCard({
        ...artifact,
        resourceDefaultVersionId: "image-version",
        resourceDefaultVersion: {
          id: "image-version",
          versionNo: 1,
          schemaVersion: 1,
          content: { sourceType: "UPLOAD", assetId: "image-asset" },
          inputReferences: [],
          createdByKind: "USER",
          runId: null,
          createdAt: artifact.createdAt,
        },
      });
      return {
        closeToolbar: () => card.setToolbarState(closeMode !== "deselect", closeMode !== "hide toolbar"),
        reopenToolbar: () => card.setToolbarState(true),
      };
    }

    it("keeps the director session mounted until it explicitly closes, including its saved scene", async () => {
      const { closeToolbar, reopenToolbar } = showResultCard();
      await clickControl(screen.getByRole("button", { name: "3D 导演台" }));
      expect(screen.getByRole("dialog", { name: "3D 导演台" })).toHaveAttribute("data-source", "image-version");
      closeToolbar();
      expect(screen.getByRole("dialog", { name: "3D 导演台" })).toBeInTheDocument();
      reopenToolbar();
      await clickControl(screen.getByRole("button", { name: "Close director" }));
      expect(screen.queryByRole("dialog", { name: "3D 导演台" })).not.toBeInTheDocument();
    });

    it.each([
      ["表情调整", "表情调整"],
      ["图层分离", "图层分离"],
      ["画笔标注", "画笔标注"],
      ["移除背景", "移除背景"],
      ["局部擦除", "局部擦除"],
      ["视角调整", "视角调整"],
      ["AI 扩图", "AI 扩图"],
      ["高清放大", "高清放大"],
      ["裁剪", "裁剪图片"],
      ["重新打光", "打光"],
      ["智能编辑", "智能编辑图片"],
      ["脸部三视图", "脸部三视图"],
    ])("resets the %s panel before selecting the node again", async (label, dialogName) => {
      const { closeToolbar, reopenToolbar } = showResultCard();
      await screen.findByRole("img", { name: "湖边 的预览" });
      if (label !== "智能编辑") {
        await clickControl(screen.getByRole("button", { name: "扩展" }));
        if (label === "脸部三视图") {
          await clickControl(screen.getByRole("menuitem", { name: "三视图" }));
          await clickControl(screen.getByRole("menuitem", { name: /脸部三视图/ }));
        } else await clickControl(screen.getByRole("menuitem", { name: new RegExp(`${label}.*(?:AI|本地)`) }));
      } else await clickControl(screen.getByRole("button", { name: "智能编辑" }));
      const dialog = screen.getByRole("dialog", { name: dialogName });
      expect(dialog).toBeInTheDocument();
      expect(within(dialog).queryByRole("link", { name: "功能设置" })).not.toBeInTheDocument();
      closeToolbar();
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      reopenToolbar();
      expect(screen.getByLabelText("媒体卡片操作")).toBeInTheDocument();
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: "扩展" })).toHaveAttribute("aria-expanded", "false");
      expect(screen.getByLabelText("媒体卡片操作").closest(".react-flow__node-toolbar")).not.toHaveClass(
        "artifact-card-toolbar-raised",
      );
    });

    it("resets the extension menu and its three-view submenu", async () => {
      const { closeToolbar, reopenToolbar } = showResultCard();
      await clickControl(await screen.findByRole("button", { name: "扩展" }));
      await clickControl(screen.getByRole("menuitem", { name: "三视图" }));
      expect(screen.getByRole("menu", { name: "三视图类型" })).toBeInTheDocument();
      closeToolbar();
      reopenToolbar();
      expect(screen.queryByLabelText("图片扩展功能")).not.toBeInTheDocument();
      expect(screen.queryByRole("menu", { name: "三视图类型" })).not.toBeInTheDocument();
      await clickControl(screen.getByRole("button", { name: "扩展" }));
      expect(screen.queryByRole("menu", { name: "三视图类型" })).not.toBeInTheDocument();
    });

    it("keeps the version menu closed after selecting the node again", async () => {
      server.use(
        http.get("/api/v1/projects/project-1/canvas/items/item-1/media-versions", () =>
          HttpResponse.json({
            items: [1, 2].map(versionNo => ({
              id: versionNo === 1 ? "image-version" : "image-version-2",
              versionNo,
              schemaVersion: 1,
              content: { sourceType: "UPLOAD", assetId: "image-asset" },
              inputReferences: [],
              createdByKind: "USER",
              runId: null,
              createdAt: artifact.createdAt,
            })),
          }),
        ),
      );
      const { closeToolbar, reopenToolbar } = showResultCard();
      await clickControl(await screen.findByRole("button", { name: "版本 v1" }));
      expect(await screen.findByText("2 个版本")).toBeInTheDocument();
      closeToolbar();
      reopenToolbar();
      expect(screen.queryByRole("menu", { name: "媒体版本" })).not.toBeInTheDocument();
    });

    it("clears a failed operation and its form when the toolbar closes", async () => {
      server.use(
        http.get("/api/v1/auth/csrf", () =>
          HttpResponse.json({
            headerName: "X-XSRF-TOKEN",
            token: "test",
          }),
        ),
        http.post("/api/v1/projects/project-1/artifacts/image-1/image-operations", () =>
          HttpResponse.json(
            { status: 502, code: "PROVIDER_ERROR", detail: "模拟处理失败" },
            { status: 502, headers: { "Content-Type": "application/problem+json" } },
          ),
        ),
      );
      const { closeToolbar, reopenToolbar } = showResultCard();
      await screen.findByRole("img", { name: "湖边 的预览" });
      await clickControl(screen.getByRole("button", { name: "扩展" }));
      await clickControl(screen.getByRole("menuitem", { name: /高清放大.*本地/ }));
      await clickControl(screen.getByRole("radio", { name: /4×/ }));
      await clickControl(screen.getByRole("button", { name: "开始处理" }));
      expect(await screen.findByRole("alert")).toHaveTextContent("模拟处理失败");
      closeToolbar();
      reopenToolbar();
      await clickControl(screen.getByRole("button", { name: "扩展" }));
      await clickControl(screen.getByRole("menuitem", { name: /高清放大.*本地/ }));
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
      expect(screen.getByRole("radio", { name: /2×/ })).toBeChecked();
    });

    it("dismisses the panel without losing or resubmitting an in-flight operation", async () => {
      let submissions = 0;
      let finishSubmission = () => {};
      const submitted = new Promise<void>(resolve => {
        finishSubmission = resolve;
      });
      server.use(
        http.get("/api/v1/settings/media-functions", () => HttpResponse.json(imageFunctionSettings("ai-capability"))),
        http.get("/api/v1/settings/media-connections", () =>
          HttpResponse.json({
            connections: [
              {
                id: "openai",
                enabled: true,
                platform: "OPENAI",
                capabilities: [
                  {
                    id: "ai-capability",
                    name: "GPT Image",
                    enabled: true,
                    adapterId: "OPENAI_GPT_IMAGE_2",
                    capabilityVersion: 1,
                    settings: {},
                    kind: "IMAGE_GENERATION",
                    maxReferenceImages: 1,
                  },
                ],
              },
            ],
            defaults: [],
          }),
        ),
        http.get("/api/v1/auth/csrf", () =>
          HttpResponse.json({
            headerName: "X-XSRF-TOKEN",
            token: "test",
          }),
        ),
        http.post("/api/v1/projects/project-1/artifacts/image-1/image-operations", async () => {
          submissions += 1;
          await submitted;
          return HttpResponse.json({ id: "expression-task", status: "READY", errorCode: null });
        }),
      );
      const { closeToolbar, reopenToolbar } = showResultCard();
      await screen.findByRole("img", { name: "湖边 的预览" });
      await clickControl(screen.getByRole("button", { name: "扩展" }));
      await clickControl(screen.getByRole("menuitem", { name: /表情调整.*AI/ }));
      expect(await screen.findByText("GPT Image", { selector: "p" })).toBeVisible();
      expect(screen.queryByRole("combobox", { name: "图片能力" })).not.toBeInTheDocument();
      await changeControl(screen.getByRole("textbox", { name: "目标表情" }), { target: { value: "微笑" } });
      await clickControl(screen.getByRole("button", { name: "开始处理" }));
      await waitFor(() => expect(submissions).toBe(1));
      try {
        closeToolbar();
        reopenToolbar();
        expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
        expect(screen.getByRole("button", { name: "智能编辑" })).toBeDisabled();
      } finally {
        finishSubmission();
      }
      await waitFor(() => expect(screen.getByRole("button", { name: "智能编辑" })).toBeEnabled());
      expect(submissions).toBe(1);
    });
  });

  it("shows a decorative icon and keeps upload and editing available for an empty card", async () => {
    const { container, onCardClick, onEdit } = showCard();
    await waitFor(() =>
      expect(container.querySelector(".media-card-empty > svg.ui-placeholder-icon")).toHaveAttribute(
        "aria-hidden",
        "true",
      ),
    );
    expect(container.querySelector(".media-card-empty img")).not.toBeInTheDocument();
    expect(container.querySelector(".media-card-empty > .ui-frame-corners")).toHaveAttribute("aria-hidden", "true");
    const pickerClick = vi.spyOn(HTMLInputElement.prototype, "click").mockImplementation(() => undefined);
    await clickControl(await screen.findByRole("button", { name: "上传图片" }));
    expect(pickerClick).toHaveBeenCalledOnce();
    expect(onCardClick).not.toHaveBeenCalled();
    pickerClick.mockRestore();
    expect(screen.getByText("草稿", { exact: true })).toBeVisible();
    for (const name of ["保存为资产", "智能编辑", "深度提取", "缩放", "扩展", "提示词反推"]) {
      expect(screen.queryByRole("button", { name })).not.toBeInTheDocument();
    }
    await clickControl(screen.getByRole("button", { name: "编辑草稿" }));
    expect(onEdit).toHaveBeenCalledOnce();
    expect(screen.queryByRole("button", { name: "卡片详情" })).not.toBeInTheDocument();
  });

  it("starts reverse prompt directly without a dialog and pins an uncertain request across selection changes", async () => {
    const requests: unknown[] = [],
      keys: (string | null)[] = [];
    server.use(
      http.get("/api/v1/auth/csrf", () => HttpResponse.json({ headerName: "X-XSRF-TOKEN", token: "synthetic" })),
      http.get("/api/v1/projects/project-1/canvas-items/item-1/media-draft", () =>
        HttpResponse.json({ displayMode: "RESULT", version: 0 }),
      ),
      http.get("/api/v1/projects/project-1/artifacts/image-1/image-prompts", () => HttpResponse.json([])),
      http.post("/api/v1/projects/project-1/artifacts/image-1/image-prompts", async ({ request }) => {
        requests.push(await request.json());
        keys.push(request.headers.get("Idempotency-Key"));
        return keys.length === 1
          ? new HttpResponse(null, { status: 502 })
          : HttpResponse.json({
              id: "reverse-task",
              projectId: "project-1",
              runId: null,
              stepKey: "reverse",
              kind: "TEXT_GENERATION",
              status: "READY",
              cancelRequested: false,
              input: { sourceVersionId: "image-version", purpose: "IMAGE_REVERSE_PROMPT" },
              output: null,
              attemptNo: 1,
              nextActionAt: artifact.createdAt,
              version: 1,
              createdAt: artifact.createdAt,
              updatedAt: artifact.createdAt,
            } satisfies Task);
      }),
    );
    const image = {
      ...artifact,
      resourceDefaultVersionId: "image-version",
      resourceDefaultVersion: {
        id: "image-version",
        versionNo: 1,
        schemaVersion: 1,
        content: { assetId: "image-asset", sourceType: "UPLOAD" },
        inputReferences: [],
        createdByKind: "USER" as const,
        runId: null,
        createdAt: artifact.createdAt,
      },
    } satisfies Artifact;
    const view = showCard(image);
    const reverse = await screen.findByRole("button", { name: "提示词反推" });
    await waitFor(() => expect(reverse).toBeEnabled());
    await clickControl(reverse);
    await screen.findByText("尚未确认是否受理。重试会查询或重放同一请求。");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    view.setItem({
      ...itemFor(image),
      version: 1,
      selectedVersionId: "new-version",
      selectedVersion: {
        ...image.resourceDefaultVersion,
        id: "new-version",
        content: { assetId: "new-asset", sourceType: "UPLOAD" },
      },
    });
    await clickControl(screen.getByRole("button", { name: "重试" }));
    await waitFor(() => expect(requests).toHaveLength(2));
    expect(requests).toEqual(
      Array(2).fill({ canvasItemId: "item-1", sourceVersionId: "image-version", expectedCanvasItemVersion: 0 }),
    );
    expect(keys[0]).toBeTruthy();
    expect(keys[1]).toBe(keys[0]);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "取消" })).toBeEnabled();
  });

  it("submits depth extraction against the exact visible image version", async () => {
    let request: unknown;
    server.use(
      http.get("/api/v1/projects/project-1/canvas-items/item-1/media-draft", () =>
        HttpResponse.json({
          projectId: artifact.projectId,
          canvasItemId: "item-1",
          displayMode: "RESULT",
          version: 0,
        }),
      ),
      http.get("/api/v1/projects/project-1/assets/image-asset", () =>
        HttpResponse.json({
          id: "image-asset",
          width: 1200,
          height: 800,
        }),
      ),
      http.get("/api/v1/settings/media-functions", () => HttpResponse.json(imageFunctionSettings())),
      http.get("/api/v1/settings/media-connections", () => HttpResponse.json(imageFunctionsFixture())),
      http.get("/api/v1/auth/csrf", () =>
        HttpResponse.json({
          headerName: "X-XSRF-TOKEN",
          token: "test",
        }),
      ),
      http.post("/api/v1/projects/project-1/artifacts/image-1/image-operations", async ({ request: incoming }) => {
        request = await incoming.json();
        return HttpResponse.json({ id: "depth-task", status: "READY", errorCode: null });
      }),
    );
    showCard({
      ...artifact,
      resourceDefaultVersionId: "image-version",
      resourceDefaultVersion: {
        id: "image-version",
        versionNo: 1,
        schemaVersion: 1,
        content: { sourceType: "UPLOAD", assetId: "image-asset" },
        inputReferences: [],
        createdByKind: "USER",
        runId: null,
        createdAt: artifact.createdAt,
      },
    });

    await clickControl(await screen.findByRole("button", { name: "深度提取" }));
    await waitFor(() =>
      expect(request).toEqual(
        expect.objectContaining({
          canvasItemId: "item-1",
          sourceVersionId: "image-version",
          expectedCanvasItemVersion: 0,
          operation: "DEPTH_MAP",
          parameters: {},
        }),
      ),
    );
  });

  it("opens direct-manipulation cropping and submits the selected rectangle", async () => {
    let request: unknown;
    server.use(
      http.get("/api/v1/projects/project-1/canvas-items/item-1/media-draft", () =>
        HttpResponse.json({
          projectId: artifact.projectId,
          canvasItemId: "item-1",
          displayMode: "RESULT",
          version: 0,
        }),
      ),
      http.get("/api/v1/projects/project-1/assets/image-asset", () =>
        HttpResponse.json({
          id: "image-asset",
          width: 1200,
          height: 800,
        }),
      ),
      http.get("/api/v1/auth/csrf", () =>
        HttpResponse.json({
          headerName: "X-XSRF-TOKEN",
          token: "test",
        }),
      ),
      http.post("/api/v1/projects/project-1/artifacts/image-1/image-operations", async ({ request: incoming }) => {
        request = await incoming.json();
        return HttpResponse.json({ id: "crop-task", status: "READY", errorCode: null });
      }),
    );
    showCard({
      ...artifact,
      resourceDefaultVersionId: "image-version",
      resourceDefaultVersion: {
        id: "image-version",
        versionNo: 1,
        schemaVersion: 1,
        content: { sourceType: "UPLOAD", assetId: "image-asset" },
        inputReferences: [],
        createdByKind: "USER",
        runId: null,
        createdAt: artifact.createdAt,
      },
    });

    await clickControl(await screen.findByRole("button", { name: "扩展" }));
    await clickControl(screen.getByRole("menuitem", { name: /裁剪.*本地/ }));
    expect(screen.getByRole("dialog", { name: "裁剪图片" })).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "当前图片裁剪预览" })).toHaveAttribute(
      "src",
      "/api/v1/projects/project-1/assets/image-asset/content",
    );
    await changeControl(screen.getByRole("combobox", { name: "裁剪比例" }), {
      target: { value: "1:1" },
    });
    await clickControl(screen.getByRole("button", { name: "确定" }));

    await waitFor(() =>
      expect(request).toEqual(
        expect.objectContaining({
          canvasItemId: "item-1",
          sourceVersionId: "image-version",
          operation: "CROP",
          parameters: { x: 0.22, y: 0.08, width: 0.56, height: 0.84 },
        }),
      ),
    );
  });

  it("crops at the selected ratio when asset dimensions arrive after opening", async () => {
    let release = () => {};
    const metadata = new Promise<void>(resolve => {
      release = resolve;
    });
    let request: unknown;
    server.use(
      http.get("/api/v1/projects/project-1/canvas-items/item-1/media-draft", () =>
        HttpResponse.json({ displayMode: "RESULT", version: 0 }),
      ),
      http.get("/api/v1/projects/project-1/assets/image-asset", async () => {
        await metadata;
        return HttpResponse.json({ id: "image-asset", width: 1600, height: 800 });
      }),
      http.get("/api/v1/settings/media-functions", () => HttpResponse.json(imageFunctionSettings())),
      http.get("/api/v1/settings/media-connections", () => HttpResponse.json(imageFunctionsFixture())),
      http.get("/api/v1/auth/csrf", () => HttpResponse.json({ headerName: "X-XSRF-TOKEN", token: "test" })),
      http.post("/api/v1/projects/project-1/artifacts/image-1/image-operations", async ({ request: incoming }) => {
        request = await incoming.json();
        return HttpResponse.json({ id: "crop-task", status: "READY" });
      }),
    );
    const view = showCard({
      ...artifact,
      resourceDefaultVersionId: "image-version",
      resourceDefaultVersion: {
        id: "image-version",
        versionNo: 1,
        schemaVersion: 1,
        content: { sourceType: "UPLOAD", assetId: "image-asset" },
        inputReferences: [],
        createdByKind: "USER",
        runId: null,
        createdAt: artifact.createdAt,
      },
    });
    await clickControl(screen.getByRole("button", { name: "扩展" }));
    await clickControl(screen.getByRole("menuitem", { name: /裁剪.*本地/ }));
    const dialog = await screen.findByRole("dialog", { name: "裁剪图片" });
    await act(async () => release());
    await waitFor(() =>
      expect(view.client.getQueryData(["asset-metadata", "project-1", "image-asset"])).toEqual(
        expect.objectContaining({ width: 1600, height: 800 }),
      ),
    );
    const image = within(dialog).getByRole("img");
    Object.defineProperties(image, { naturalWidth: { value: 1600 }, naturalHeight: { value: 800 } });
    fireEvent.load(image);
    await changeControl(within(dialog).getByRole("combobox", { name: "裁剪比例" }), { target: { value: "1:1" } });
    await clickControl(within(dialog).getByRole("button", { name: "确定" }));
    await waitFor(() =>
      expect(request).toEqual(
        expect.objectContaining({
          canvasItemId: "item-1",
          sourceVersionId: "image-version",
          expectedCanvasItemVersion: 0,
          operation: "CROP",
          parameters: { x: 0.29, y: 0.08, width: 0.42, height: 0.84 },
        }),
      ),
    );
  });

  it("opens the dedicated relight design and submits its AI lighting controls", async () => {
    let request: unknown;
    server.use(
      http.get("/api/v1/projects/project-1/canvas-items/item-1/media-draft", () =>
        HttpResponse.json({
          projectId: artifact.projectId,
          canvasItemId: "item-1",
          displayMode: "RESULT",
          version: 0,
        }),
      ),
      http.get("/api/v1/projects/project-1/assets/image-asset", () =>
        HttpResponse.json({
          id: "image-asset",
          width: 1200,
          height: 800,
        }),
      ),
      http.get("/api/v1/settings/media-functions", () =>
        HttpResponse.json(imageFunctionSettings("relight-capability")),
      ),
      http.get("/api/v1/settings/media-connections", () =>
        HttpResponse.json({
          connections: [
            {
              id: "openai",
              enabled: true,
              platform: "OPENAI",
              capabilities: [
                {
                  id: "relight-capability",
                  name: "GPT Image",
                  enabled: true,
                  adapterId: "OPENAI_GPT_IMAGE_2",
                  capabilityVersion: 1,
                  settings: {},
                  kind: "IMAGE_GENERATION",
                  maxReferenceImages: 1,
                },
              ],
            },
          ],
          defaults: [],
        }),
      ),
      http.get("/api/v1/auth/csrf", () =>
        HttpResponse.json({
          headerName: "X-XSRF-TOKEN",
          token: "test",
        }),
      ),
      http.post("/api/v1/projects/project-1/artifacts/image-1/image-operations", async ({ request: incoming }) => {
        request = await incoming.json();
        return HttpResponse.json({ id: "relight-task", status: "READY", errorCode: null });
      }),
    );
    showCard({
      ...artifact,
      resourceDefaultVersionId: "image-version",
      resourceDefaultVersion: {
        id: "image-version",
        versionNo: 1,
        schemaVersion: 1,
        content: { sourceType: "UPLOAD", assetId: "image-asset" },
        inputReferences: [],
        createdByKind: "USER",
        runId: null,
        createdAt: artifact.createdAt,
      },
    });

    await clickControl(await screen.findByRole("button", { name: "扩展" }));
    await clickControl(screen.getByRole("menuitem", { name: /重新打光.*AI/ }));
    expect(screen.getByRole("dialog", { name: "打光" })).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "当前图片打光预览" })).toHaveAttribute(
      "src",
      "/api/v1/projects/project-1/assets/image-asset/content",
    );
    await clickControl(screen.getByRole("button", { name: "月光" }));
    await changeControl(screen.getByRole("textbox", { name: "补充打光描述" }), {
      target: { value: "让人物轮廓更清晰" },
    });
    await clickControl(screen.getByRole("button", { name: "开始打光" }));

    await waitFor(() =>
      expect(request).toEqual(
        expect.objectContaining({
          canvasItemId: "item-1",
          sourceVersionId: "image-version",
          operation: "RELIGHT",
          expectedFunctionVersion: 3,
          expectedCapabilityVersion: 1,
          instruction: "让人物轮廓更清晰",
          parameters: {
            lightingPreset: "MOONLIGHT",
            brightness: -24,
            colorTemperature: 8200,
            lightX: 0.15,
            lightY: 0.75,
          },
        }),
      ),
    );
  });

  it("exposes model operations and the local brush editor", async () => {
    server.use(
      http.get("/api/v1/projects/project-1/canvas-items/item-1/media-draft", () =>
        HttpResponse.json({
          projectId: artifact.projectId,
          canvasItemId: "item-1",
          displayMode: "RESULT",
          version: 0,
        }),
      ),
      http.get("/api/v1/projects/project-1/assets/image-asset", () =>
        HttpResponse.json({
          id: "image-asset",
          width: 1200,
          height: 800,
        }),
      ),
      http.get("/api/v1/settings/media-functions", () => HttpResponse.json(imageFunctionSettings("ai-capability"))),
      http.get("/api/v1/settings/media-connections", () =>
        HttpResponse.json({
          connections: [
            {
              id: "openai",
              enabled: true,
              platform: "OPENAI",
              capabilities: [
                {
                  id: "ai-capability",
                  name: "GPT Image",
                  enabled: true,
                  adapterId: "OPENAI_GPT_IMAGE_2",
                  capabilityVersion: 1,
                  settings: {},
                  kind: "IMAGE_GENERATION",
                  maxReferenceImages: 1,
                  supportsTransparentBackground: true,
                  supportsImageMask: true,
                },
              ],
            },
          ],
          defaults: [],
        }),
      ),
    );
    showCard({
      ...artifact,
      resourceDefaultVersionId: "image-version",
      resourceDefaultVersion: {
        id: "image-version",
        versionNo: 1,
        schemaVersion: 1,
        content: { sourceType: "UPLOAD", assetId: "image-asset" },
        inputReferences: [],
        createdByKind: "USER",
        runId: null,
        createdAt: artifact.createdAt,
      },
    });

    await clickControl(await screen.findByRole("button", { name: "扩展" }));
    expect(screen.getByRole("menuitem", { name: "三视图" })).toBeEnabled();
    expect(screen.getByRole("menuitem", { name: /画笔标注.*本地/ })).toBeEnabled();
    for (const label of ["图层分离", "表情调整", "移除背景", "局部擦除", "视角调整"]) {
      expect(screen.getByRole("menuitem", { name: new RegExp(`${label}.*AI`) })).toBeEnabled();
    }
    expect(screen.queryByText("后续")).not.toBeInTheDocument();
  });

  it("opens the full smart editor and submits ordered project references with its prompt", async () => {
    let request: unknown;
    server.use(
      http.get("/api/v1/projects/project-1/canvas-items/item-1/media-draft", () =>
        HttpResponse.json({
          projectId: artifact.projectId,
          canvasItemId: "item-1",
          displayMode: "RESULT",
          version: 0,
        }),
      ),
      http.get("/api/v1/projects/project-1/assets/image-asset", () =>
        HttpResponse.json({
          id: "image-asset",
          width: 1200,
          height: 800,
        }),
      ),
      http.get("/api/v1/settings/media-functions", () => HttpResponse.json(imageFunctionSettings("smart-capability"))),
      http.get("/api/v1/settings/media-connections", () =>
        HttpResponse.json({
          connections: [
            {
              id: "openai",
              enabled: true,
              platform: "OPENAI",
              capabilities: [
                {
                  id: "smart-capability",
                  name: "GPT Image",
                  enabled: true,
                  adapterId: "OPENAI_GPT_IMAGE_2",
                  capabilityVersion: 1,
                  settings: { pricing: { amount: "0.03", currency: "CNY", unit: "IMAGE" } },
                  kind: "IMAGE_GENERATION",
                  maxReferenceImages: 4,
                  supportsTransparentBackground: true,
                  supportsImageMask: true,
                },
              ],
            },
          ],
          defaults: [],
        }),
      ),
      http.get("/api/v1/projects/project-1/artifacts", () =>
        HttpResponse.json({
          items: [
            {
              id: "reference-artifact",
              projectId: "project-1",
              kind: "IMAGE",
              title: "海边参考",
              resourceDefaultVersionId: "reference-version",
              resourceDefaultVersion: {
                id: "reference-version",
                versionNo: 1,
                schemaVersion: 1,
                content: { sourceType: "UPLOAD", assetId: "reference-asset" },
                inputReferences: [],
                createdByKind: "USER",
                runId: null,
                createdAt: artifact.createdAt,
              },
              version: 0,
              createdAt: artifact.createdAt,
              updatedAt: artifact.updatedAt,
            },
          ],
        }),
      ),
      http.get("/api/v1/projects/project-1/canvas/items", () =>
        HttpResponse.json({
          items: [
            {
              id: "reference-item",
              subjectType: "ARTIFACT",
              subjectId: "reference-artifact",
              title: "海边参考",
              x: 0,
              y: 0,
              width: 400,
              height: 300,
              zIndex: 0,
              groupId: null,
              locked: false,
              selectedVersionId: "reference-version",
              selectedVersion: {
                id: "reference-version",
                versionNo: 1,
                schemaVersion: 1,
                content: { sourceType: "UPLOAD", assetId: "reference-asset" },
                inputReferences: [],
                createdByKind: "USER",
                runId: null,
                createdAt: artifact.createdAt,
              },
              version: 0,
              artifact: {
                id: "reference-artifact",
                projectId: "project-1",
                kind: "IMAGE",
                title: "海边参考",
                resourceDefaultVersionId: "reference-version",
                resourceDefaultVersion: null,
                version: 0,
                createdAt: artifact.createdAt,
                updatedAt: artifact.updatedAt,
              },
            },
          ],
        }),
      ),
      http.get("/api/v1/auth/csrf", () =>
        HttpResponse.json({
          headerName: "X-XSRF-TOKEN",
          token: "test",
        }),
      ),
      http.post("/api/v1/projects/project-1/artifacts/image-1/image-operations", async ({ request: incoming }) => {
        request = await incoming.json();
        return HttpResponse.json({ id: "smart-task", status: "READY", errorCode: null });
      }),
    );
    const shownArtifact: Artifact = {
      ...artifact,
      resourceDefaultVersionId: "image-version",
      resourceDefaultVersion: {
        id: "image-version",
        versionNo: 1,
        schemaVersion: 1,
        content: { sourceType: "UPLOAD", assetId: "image-asset" },
        inputReferences: [],
        createdByKind: "USER",
        runId: null,
        createdAt: artifact.createdAt,
      },
    };
    const card = showCard(shownArtifact);

    await clickControl(await screen.findByRole("button", { name: "智能编辑" }));
    const smartDialog = screen.getByRole("dialog", { name: "智能编辑图片" });
    expect(smartDialog).toBeInTheDocument();
    expect(within(smartDialog).getAllByText("预计 CNY 0.03")).toHaveLength(1);
    expect(within(smartDialog).getByRole("combobox", { name: "图片能力" })).toBeDisabled();
    expect(within(smartDialog).queryByText(/OPENAI ·/)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "涂抹" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "框选" })).toBeEnabled();
    await clickControl(screen.getByRole("button", { name: "引用" }));
    await clickControl(await screen.findByRole("button", { name: "海边参考" }));
    await changeControl(screen.getByRole("textbox", { name: "智能编辑提示词" }), {
      target: { value: "把背景替换成参考图中的海边，人物保持不变" },
    });
    const newer: CanvasItem = {
      ...itemFor(shownArtifact),
      version: 1,
      selectedVersionId: "new-version",
      selectedVersion: {
        ...shownArtifact.resourceDefaultVersion!,
        id: "new-version",
        content: { sourceType: "UPLOAD", assetId: "new-asset" },
      },
    };
    card.setItem(newer);
    expect(within(smartDialog).getByAltText("湖边 的智能编辑预览")).toHaveAttribute(
      "src",
      "/api/v1/projects/project-1/assets/image-asset/content",
    );
    await clickControl(screen.getByRole("button", { name: "开始智能编辑" }));

    await waitFor(() =>
      expect(request).toEqual(
        expect.objectContaining({
          sourceVersionId: "image-version",
          expectedCanvasItemVersion: 0,
          operation: "SMART_EDIT",
          instruction: "把背景替换成参考图中的海边，人物保持不变",
          expectedFunctionVersion: 3,
          expectedCapabilityVersion: 1,
          referenceVersionIds: ["reference-version"],
          maskAssetId: null,
          parameters: {},
        }),
      ),
    );
  });

  it.each(["OPENAI", "GOOGLE"] as const)("submits %s three-view output settings", async platform => {
    const openAi = platform === "OPENAI";
    let request: unknown;
    server.use(
      http.get("/api/v1/projects/project-1/canvas-items/item-1/media-draft", () =>
        HttpResponse.json({
          projectId: artifact.projectId,
          canvasItemId: "item-1",
          displayMode: "RESULT",
          version: 0,
        }),
      ),
      http.get("/api/v1/projects/project-1/assets/image-asset", () =>
        HttpResponse.json({
          id: "image-asset",
          width: 1200,
          height: 800,
        }),
      ),
      http.get("/api/v1/settings/media-functions", () =>
        HttpResponse.json(imageFunctionSettings("three-view-capability")),
      ),
      http.get("/api/v1/settings/media-connections", () =>
        HttpResponse.json({
          connections: [
            {
              id: "image-provider",
              enabled: true,
              platform,
              capabilities: [
                {
                  id: "three-view-capability",
                  name: "Image editor",
                  enabled: true,
                  adapterId: openAi ? "OPENAI_GPT_IMAGE_2" : "GOOGLE_NANO_BANANA_2",
                  capabilityVersion: 1,
                  settings: { defaultParameters: { resolution: "4K", ...(openAi && { quality: "low" }) } },
                  kind: "IMAGE_GENERATION",
                  maxReferenceImages: 1,
                  supportedImageResolutions: ["1K", "2K", "4K"],
                  supportedImageQualities: openAi ? ["low", "medium", "high"] : [],
                  supportsTransparentBackground: openAi,
                  supportsImageMask: openAi,
                },
              ],
            },
          ],
          defaults: [],
        }),
      ),
      http.get("/api/v1/auth/csrf", () =>
        HttpResponse.json({
          headerName: "X-XSRF-TOKEN",
          token: "test",
        }),
      ),
      http.post("/api/v1/projects/project-1/artifacts/image-1/image-operations", async ({ request: incoming }) => {
        request = await incoming.json();
        return HttpResponse.json({ id: "three-view-task", status: "READY", errorCode: null });
      }),
    );
    showCard({
      ...artifact,
      resourceDefaultVersionId: "image-version",
      resourceDefaultVersion: {
        id: "image-version",
        versionNo: 1,
        schemaVersion: 1,
        content: { sourceType: "UPLOAD", assetId: "image-asset" },
        inputReferences: [],
        createdByKind: "USER",
        runId: null,
        createdAt: artifact.createdAt,
      },
    });

    await clickControl(await screen.findByRole("button", { name: "扩展" }));
    const threeViewEntry = screen.getByRole("menuitem", { name: "三视图" });
    fireEvent.pointerEnter(threeViewEntry);
    await clickControl(threeViewEntry);
    expect(screen.getByRole("menu", { name: "三视图类型" })).toBeInTheDocument();
    for (const label of ["角色三视图", "脸部三视图", "道具三视图", "场景宫格图"]) {
      expect(screen.getByRole("menuitem", { name: new RegExp(label) })).toBeEnabled();
    }
    await clickControl(screen.getByRole("menuitem", { name: /脸部三视图/ }));
    expect(screen.getByRole("dialog", { name: "脸部三视图" })).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: /脸部三视图/ })).toBeChecked();
    const resolution = screen.getByRole("combobox", { name: "分辨率" });
    expect(resolution).toHaveTextContent("4K");
    await selectValue(resolution, "2K");
    if (openAi) {
      const quality = screen.getByRole("combobox", { name: "画质" });
      expect(quality).toHaveTextContent("低");
      await selectValue(quality, "high");
    } else {
      expect(screen.queryByRole("combobox", { name: "画质" })).not.toBeInTheDocument();
      await selectValue(resolution, "");
    }
    await changeControl(screen.getByRole("textbox", { name: "主体说明（可选）" }), {
      target: { value: "保留发饰和妆容" },
    });
    await clickControl(screen.getByRole("button", { name: "开始处理" }));

    await waitFor(() =>
      expect(request).toEqual(
        expect.objectContaining({
          canvasItemId: "item-1",
          sourceVersionId: "image-version",
          operation: "THREE_VIEW",
          expectedFunctionVersion: 3,
          expectedCapabilityVersion: 1,
          instruction: "保留发饰和妆容",
          parameters: {
            aspectRatio: "16:9",
            threeViewType: "FACE",
            ...(openAi && { resolution: "2K", quality: "high" }),
          },
        }),
      ),
    );
  });

  it("submits expression editing through the selected AI image capability", async () => {
    let request: unknown;
    server.use(
      http.get("/api/v1/projects/project-1/canvas-items/item-1/media-draft", () =>
        HttpResponse.json({
          projectId: artifact.projectId,
          canvasItemId: "item-1",
          displayMode: "RESULT",
          version: 0,
        }),
      ),
      http.get("/api/v1/projects/project-1/assets/image-asset", () =>
        HttpResponse.json({
          id: "image-asset",
          width: 1200,
          height: 800,
        }),
      ),
      http.get("/api/v1/settings/media-functions", () =>
        HttpResponse.json(imageFunctionSettings("expression-capability")),
      ),
      http.get("/api/v1/settings/media-connections", () =>
        HttpResponse.json({
          connections: [
            {
              id: "openai",
              enabled: true,
              platform: "OPENAI",
              capabilities: [
                {
                  id: "expression-capability",
                  name: "GPT Image",
                  enabled: true,
                  adapterId: "OPENAI_GPT_IMAGE_2",
                  capabilityVersion: 1,
                  settings: {},
                  kind: "IMAGE_GENERATION",
                  maxReferenceImages: 1,
                  supportsTransparentBackground: true,
                  supportsImageMask: true,
                },
              ],
            },
          ],
          defaults: [],
        }),
      ),
      http.get("/api/v1/auth/csrf", () =>
        HttpResponse.json({
          headerName: "X-XSRF-TOKEN",
          token: "test",
        }),
      ),
      http.post("/api/v1/projects/project-1/artifacts/image-1/image-operations", async ({ request: incoming }) => {
        request = await incoming.json();
        return HttpResponse.json({ id: "expression-task", status: "READY", errorCode: null });
      }),
    );
    showCard({
      ...artifact,
      resourceDefaultVersionId: "image-version",
      resourceDefaultVersion: {
        id: "image-version",
        versionNo: 1,
        schemaVersion: 1,
        content: { sourceType: "UPLOAD", assetId: "image-asset" },
        inputReferences: [],
        createdByKind: "USER",
        runId: null,
        createdAt: artifact.createdAt,
      },
    });

    await clickControl(await screen.findByRole("button", { name: "扩展" }));
    await clickControl(screen.getByRole("menuitem", { name: /表情调整.*AI/ }));
    const submit = screen.getByRole("button", { name: "开始处理" });
    expect(submit).toBeDisabled();
    await changeControl(screen.getByRole("textbox", { name: "目标表情" }), {
      target: { value: "自然微笑，嘴唇闭合" },
    });
    await clickControl(submit);

    await waitFor(() =>
      expect(request).toEqual(
        expect.objectContaining({
          canvasItemId: "item-1",
          sourceVersionId: "image-version",
          operation: "EXPRESSION_EDIT",
          expectedFunctionVersion: 3,
          expectedCapabilityVersion: 1,
          instruction: "自然微笑，嘴唇闭合",
          parameters: {},
        }),
      ),
    );
  });

  it("keeps the configured transparent model for both layer outputs", async () => {
    server.use(
      http.get("/api/v1/projects/project-1/canvas-items/item-1/media-draft", () =>
        HttpResponse.json({
          projectId: artifact.projectId,
          canvasItemId: "item-1",
          displayMode: "RESULT",
          version: 0,
        }),
      ),
      http.get("/api/v1/projects/project-1/assets/image-asset", () =>
        HttpResponse.json({
          id: "image-asset",
          width: 1200,
          height: 800,
        }),
      ),
      http.get("/api/v1/settings/media-functions", () =>
        HttpResponse.json(imageFunctionSettings("transparent-capability")),
      ),
      http.get("/api/v1/settings/media-connections", () =>
        HttpResponse.json({
          connections: [
            {
              id: "providers",
              enabled: true,
              platform: "OPENAI",
              capabilities: [
                {
                  id: "opaque-capability",
                  name: "Opaque model",
                  enabled: true,
                  adapterId: "OPENAI_GPT_IMAGE_2",
                  capabilityVersion: 1,
                  settings: {},
                  kind: "IMAGE_GENERATION",
                  maxReferenceImages: 1,
                  supportsTransparentBackground: false,
                  supportsImageMask: false,
                },
                {
                  id: "transparent-capability",
                  name: "Transparent model",
                  enabled: true,
                  adapterId: "OPENAI_GPT_IMAGE_2",
                  capabilityVersion: 1,
                  settings: {},
                  kind: "IMAGE_GENERATION",
                  maxReferenceImages: 1,
                  supportsTransparentBackground: true,
                  supportsImageMask: true,
                },
              ],
            },
          ],
          defaults: [],
        }),
      ),
    );
    showCard({
      ...artifact,
      resourceDefaultVersionId: "image-version",
      resourceDefaultVersion: {
        id: "image-version",
        versionNo: 1,
        schemaVersion: 1,
        content: { sourceType: "UPLOAD", assetId: "image-asset" },
        inputReferences: [],
        createdByKind: "USER",
        runId: null,
        createdAt: artifact.createdAt,
      },
    });

    await clickControl(await screen.findByRole("button", { name: "扩展" }));
    await clickControl(screen.getByRole("menuitem", { name: /图层分离.*AI/ }));
    expect(await screen.findByText("Transparent model", { selector: "p" })).toBeVisible();
    expect(screen.queryByRole("combobox", { name: "图片能力" })).not.toBeInTheDocument();
    expect(screen.queryByRole("option", { name: "Opaque model" })).not.toBeInTheDocument();
    await clickControl(screen.getByRole("radio", { name: /背景层/ }));
    expect(screen.getByText("Transparent model", { selector: "p" })).toBeVisible();
    expect(screen.queryByRole("combobox", { name: "图片能力" })).not.toBeInTheDocument();
  });

  describe("resize tool", () => {
    beforeEach(() =>
      server.use(
        http.get("/api/v1/projects/project-1/canvas-items/item-1/media-draft", () =>
          HttpResponse.json({ displayMode: "RESULT", version: 0 }),
        ),
        http.get("/api/v1/projects/project-1/assets/image-asset", () =>
          HttpResponse.json({ id: "image-asset", width: 1200, height: 800 }),
        ),
        http.get("/api/v1/settings/media-functions", () => HttpResponse.json(imageFunctionSettings())),
        http.get("/api/v1/settings/media-connections", () => HttpResponse.json(imageFunctionsFixture())),
        http.get("/api/v1/auth/csrf", () => HttpResponse.json({ headerName: "X-XSRF-TOKEN", token: "synthetic" })),
      ),
    );
    function showImage() {
      return showCard({
        ...artifact,
        resourceDefaultVersionId: "image-version",
        resourceDefaultVersion: {
          id: "image-version",
          versionNo: 1,
          schemaVersion: 1,
          content: { assetId: "image-asset", sourceType: "UPLOAD" },
          inputReferences: [],
          createdByKind: "USER",
          runId: null,
          createdAt: artifact.createdAt,
        },
      });
    }
    it.each(["PERCENTAGE", "LONGEST_EDGE"] as const)(
      "submits %s with the exact source and configured versions",
      async mode => {
        let request: unknown;
        server.use(
          http.post("/api/v1/projects/project-1/artifacts/image-1/image-operations", async ({ request: incoming }) => {
            request = await incoming.json();
            return HttpResponse.json({ id: "resize-task", status: "READY" });
          }),
        );
        showImage();
        await clickControl(screen.getByRole("button", { name: "缩放" }));
        const panel = await screen.findByRole("dialog", { name: "缩放" });
        await within(panel).findByText("原图：1200 × 800 px");
        if (mode === "LONGEST_EDGE") await clickControl(within(panel).getByRole("radio", { name: "最长边像素" }));
        await clickControl(within(panel).getByRole("button", { name: "开始缩放" }));
        await waitFor(() =>
          expect(request).toEqual({
            canvasItemId: "item-1",
            sourceVersionId: "image-version",
            expectedCanvasItemVersion: 0,
            expectedFunctionVersion: 3,
            expectedCapabilityVersion: 1,
            operation: "RESIZE",
            instruction: null,
            parameters:
              mode === "PERCENTAGE" ? { resizeMode: mode, percentage: 50 } : { resizeMode: mode, longestEdge: 1024 },
          }),
        );
        await waitFor(() => expect(screen.queryByRole("dialog", { name: "缩放" })).not.toBeInTheDocument());
      },
    );
    it("retains input and replays the original command after an uncertain response and layout change", async () => {
      const requests: unknown[] = [];
      const keys: (string | null)[] = [];
      server.use(
        http.post("/api/v1/projects/project-1/artifacts/image-1/image-operations", async ({ request }) => {
          requests.push(await request.json());
          keys.push(request.headers.get("Idempotency-Key"));
          return requests.length === 1
            ? HttpResponse.error()
            : HttpResponse.json({ id: "resize-task", status: "READY" });
        }),
      );
      const card = showImage();
      await clickControl(screen.getByRole("button", { name: "缩放" }));
      await screen.findByText("目标：600 × 400 px");
      await changeControl(screen.getByRole("spinbutton"), { target: { value: "25" } });
      await clickControl(screen.getByRole("button", { name: "开始缩放" }));
      await screen.findByRole("alert");
      expect(screen.getByRole("spinbutton")).toHaveValue(25);
      const selected = {
        ...artifact,
        resourceDefaultVersionId: "image-version",
        resourceDefaultVersion: {
          id: "image-version",
          versionNo: 1,
          schemaVersion: 1 as const,
          content: { assetId: "image-asset", sourceType: "UPLOAD" as const },
          inputReferences: [],
          createdByKind: "USER" as const,
          runId: null,
          createdAt: artifact.createdAt,
        },
      };
      card.setItem({ ...itemFor(selected), version: 5 });
      await clickControl(screen.getByRole("button", { name: "开始缩放" }));
      await waitFor(() => expect(requests).toHaveLength(2));
      expect(requests[1]).toEqual(requests[0]);
      expect(keys[0]).toBeTruthy();
      expect(keys[1]).toBe(keys[0]);
    });
  });

  describe("configured image tools", () => {
    function image(): Artifact {
      return {
        ...artifact,
        resourceDefaultVersionId: "image-version",
        resourceDefaultVersion: {
          id: "image-version",
          versionNo: 1,
          schemaVersion: 1,
          content: { sourceType: "UPLOAD", assetId: "image-asset" },
          inputReferences: [],
          createdByKind: "USER" as const,
          runId: null,
          createdAt: artifact.createdAt,
        },
      };
    }
    beforeEach(() =>
      server.use(
        http.get("/api/v1/settings/media-functions", () => HttpResponse.json(imageFunctionSettings())),
        http.get("/api/v1/settings/media-connections", () => HttpResponse.json(imageFunctionsFixture())),
        http.get("/api/v1/projects/project-1/canvas-items/item-1/media-draft", () =>
          HttpResponse.json({ displayMode: "RESULT", version: 0 }),
        ),
        http.get("/api/v1/auth/csrf", () => HttpResponse.json({ headerName: "X-XSRF-TOKEN", token: "synthetic" })),
      ),
    );
    it("explains a disabled image function without choosing a model or showing a settings shortcut", async () => {
      let submissions = 0;
      server.use(
        http.get("/api/v1/settings/media-functions", () =>
          HttpResponse.json(
            imageFunctionSettings().map(entry =>
              entry.operation === "IMAGE_SMART_EDIT" ? { ...entry, capabilityId: null } : entry,
            ),
          ),
        ),
        http.post("/api/v1/projects/project-1/artifacts/image-1/image-operations", () => {
          submissions++;
          return HttpResponse.json({});
        }),
      );
      showCard(image());
      await clickControl(screen.getByRole("button", { name: "智能编辑" }));
      expect(await screen.findByText("请先在功能设置中为此图片工具选择处理方式。")).toBeVisible();
      expect(screen.queryByRole("link", { name: "功能设置" })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "开始智能编辑" })).not.toBeInTheDocument();
      expect(submissions).toBe(0);
    });
    it("uses the configured image workflow, pins the source and submits the chosen workflow parameter", async () => {
      const settings = imageFunctionsFixture();
      const capability = imageWorkflowCapability();
      capability.settings.runningHub!.fields[1] = {
        ...capability.settings.runningHub!.fields[1]!,
        label: "PrimitiveInt",
        description: "模型放大倍数",
      };
      settings.connections.push({ ...videoFunctionsFixture().connections[1]!, capabilities: [capability] });
      let request: unknown;
      server.use(
        http.get("/api/v1/settings/media-connections", () => HttpResponse.json(settings)),
        http.get("/api/v1/settings/media-functions", () =>
          HttpResponse.json(
            imageFunctionSettings().map(entry =>
              entry.operation === "IMAGE_UPSCALE" ? { ...entry, capabilityId: "image-upscale", version: 7 } : entry,
            ),
          ),
        ),
        http.post("/api/v1/projects/project-1/artifacts/image-1/image-operations", async ({ request: incoming }) => {
          request = await incoming.json();
          return HttpResponse.json({ id: "synthetic-upscale", status: "READY" });
        }),
      );
      showCard(image());
      await clickControl(screen.getByRole("button", { name: "扩展" }));
      await clickControl(screen.getByRole("menuitem", { name: /高清放大/ }));
      const scale = await screen.findByRole("combobox", { name: "模型放大倍数 *" });
      expect(screen.queryByText("PrimitiveInt")).not.toBeInTheDocument();
      expect(screen.getByText("模型放大倍数 *")).toHaveAttribute("title", "PrimitiveInt · 2.scale");
      expect(screen.getByText("合成图片超分", { selector: "p" })).toHaveAttribute(
        "title",
        expect.stringContaining("RUNNINGHUB"),
      );
      expect(screen.queryByRole("combobox", { name: "来源图片" })).not.toBeInTheDocument();
      await selectValue(scale, "1");
      await clickControl(screen.getByRole("button", { name: "开始处理" }));
      await waitFor(() =>
        expect(request).toEqual(
          expect.objectContaining({
            operation: "UPSCALE",
            sourceVersionId: "image-version",
            expectedFunctionVersion: 7,
            expectedCapabilityVersion: 1,
            parameters: { dynamicValues: { image: "image-version", scale: 4 } },
          }),
        ),
      );
      expect(request).not.toHaveProperty("capabilityId");
    });
    it("replays the original image command after an uncertain response and a layout save", async () => {
      const requests: Array<{ key: string | null; body: unknown }> = [];
      server.use(
        http.post("/api/v1/projects/project-1/artifacts/image-1/image-operations", async ({ request: incoming }) => {
          requests.push({ key: incoming.headers.get("Idempotency-Key"), body: await incoming.json() });
          return requests.length === 1
            ? HttpResponse.json(
                { title: "稍后重试", detail: "稍后重试" },
                { status: 503, headers: { "Content-Type": "application/problem+json" } },
              )
            : HttpResponse.json({ id: "original-command", status: "READY" });
        }),
      );
      const shown = image();
      const view = showCard(shown);
      await clickControl(screen.getByRole("button", { name: "扩展" }));
      await clickControl(screen.getByRole("menuitem", { name: /高清放大/ }));
      await clickControl(await screen.findByRole("button", { name: "开始处理" }));
      expect(await screen.findByRole("alert")).toHaveTextContent("稍后重试");
      view.setItem({ ...itemFor(shown), x: 200, version: 1 });
      await clickControl(screen.getByRole("button", { name: "开始处理" }));
      await waitFor(() => expect(requests).toHaveLength(2));
      expect(requests[1]).toEqual(requests[0]);
    });
  });

  describe("image enlargement", () => {
    beforeEach(() => {
      server.use(
        http.get("/api/v1/projects/project-1/canvas-items/item-1/media-draft", () =>
          HttpResponse.json({
            projectId: artifact.projectId,
            canvasItemId: "item-1",
            displayMode: "RESULT",
            version: 0,
          }),
        ),
        http.get("/api/v1/projects/project-1/assets/image-asset", () =>
          HttpResponse.json({
            id: "image-asset",
            width: 1200,
            height: 800,
          }),
        ),
      );
    });

    function showImage() {
      return showCard({
        ...artifact,
        resourceDefaultVersionId: "image-version",
        resourceDefaultVersion: {
          id: "image-version",
          versionNo: 1,
          schemaVersion: 1,
          content: { sourceType: "UPLOAD", assetId: "image-asset" },
          inputReferences: [],
          createdByKind: "USER",
          runId: null,
          createdAt: artifact.createdAt,
        },
      });
    }

    it.each(["button", "escape", "backdrop"] as const)(
      "opens a modal and closes via %s with focus restored",
      async method => {
        const { onCardClick } = showImage();
        const expand = await screen.findByRole("button", { name: "放大图片" });
        expand.focus();
        await clickControl(expand);
        const dialog = await screen.findByRole("dialog", { name: "湖边 的图片预览" });
        expect(dialog).toHaveAttribute("aria-modal", "true");
        expect(screen.queryByRole("link", { name: "打开原图" })).not.toBeInTheDocument();
        expect(within(dialog).getByRole("img")).toHaveAttribute(
          "src",
          "/api/v1/projects/project-1/assets/image-asset/content",
        );
        const close = within(dialog).getByRole("button", { name: "关闭预览" });
        await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));
        expect(within(dialog).getByRole("button", { name: "放大" })).toBeInTheDocument();
        await clickControl(within(dialog).getByRole("img"));
        expect(dialog).toBeInTheDocument();
        if (method === "button") await clickControl(close);
        else if (method === "escape") fireEvent.keyDown(close, { key: "Escape" });
        else await clickControl(dialog.querySelector<HTMLElement>(".yarl__slide")!);
        await waitFor(() => expect(screen.queryByRole("dialog", { name: "湖边 的图片预览" })).not.toBeInTheDocument());
        await waitFor(() => expect(expand).toHaveFocus());
        expect(onCardClick).not.toHaveBeenCalled();
      },
    );

    it("handles image loading failure and retry without passing canvas shortcuts through", async () => {
      showImage();
      await clickControl(await screen.findByRole("button", { name: "放大图片" }));
      const dialog = await screen.findByRole("dialog", { name: "湖边 的图片预览" });
      expect(within(dialog).getByRole("status", { name: "正在加载预览" })).toBeInTheDocument();
      fireEvent.error(within(dialog).getByRole("img"));
      expect(within(dialog).getByRole("alert")).toHaveTextContent("媒体加载失败");
      const retry = within(dialog).getByRole("button", { name: "重试加载" });
      retry.focus();
      const canvasShortcut = vi.fn();
      document.addEventListener("keydown", canvasShortcut);
      try {
        fireEvent.keyDown(retry, { key: "Delete" });
        expect(canvasShortcut).not.toHaveBeenCalled();
      } finally {
        document.removeEventListener("keydown", canvasShortcut);
      }
      await clickControl(retry);
      const retriedDialog = screen.getByRole("dialog", { name: "湖边 的图片预览" });
      expect(within(retriedDialog).queryByRole("alert")).not.toBeInTheDocument();
      fireEvent.load(within(retriedDialog).getByRole("img"));
      await waitFor(() => expect(within(retriedDialog).queryByRole("status")).not.toBeInTheDocument());
    });
  });

  it.each(["IMAGE", "VIDEO"] as const)(
    "keeps the full %s preview available when original dimensions fail and allows retry",
    async kind => {
      let metadataFailed = true;
      server.use(
        http.get("/api/v1/projects/project-1/canvas-items/item-1/media-draft", () =>
          HttpResponse.json({
            projectId: artifact.projectId,
            canvasItemId: "item-1",
            displayMode: "RESULT",
            version: 0,
          }),
        ),
        http.get("/api/v1/projects/project-1/assets/image-asset", () =>
          metadataFailed
            ? HttpResponse.json(
                { detail: "Unavailable" },
                { status: 503, headers: { "Content-Type": "application/problem+json" } },
              )
            : HttpResponse.json({ id: "image-asset", width: 2400, height: 1600 }),
        ),
      );
      showCard({
        ...artifact,
        kind,
        resourceDefaultVersionId: "image-version",
        resourceDefaultVersion: {
          id: "image-version",
          versionNo: 1,
          schemaVersion: 1,
          content: { sourceType: "UPLOAD", assetId: "image-asset" },
          inputReferences: [],
          createdByKind: "USER",
          runId: null,
          createdAt: artifact.createdAt,
        },
      });
      expect(await screen.findByRole("alert")).toHaveTextContent(
        kind === "IMAGE" ? "图片尺寸读取失败" : "视频尺寸读取失败",
      );
      const previewName = kind === "IMAGE" ? "湖边 的预览" : "湖边 的视频封面";
      expect(screen.getByRole("img", { name: previewName })).toHaveAttribute(
        "src",
        `/api/v1/projects/project-1/assets/image-asset/${kind === "IMAGE" ? "content" : "thumbnail"}`,
      );
      metadataFailed = false;
      await clickControl(screen.getByRole("button", { name: "重试尺寸" }));
      await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument());
      expect(screen.getByRole("img", { name: previewName })).toBeInTheDocument();
    },
  );

  it.each(["RUNNING", "SUBMITTING", "WAITING_PROVIDER"] as const)(
    "shows %s as generation activity without a fabricated percentage",
    async status => {
      server.use(
        http.get("/api/v1/projects/project-1/artifacts/image-1/run", () =>
          HttpResponse.json([{ id: "task-1", status, errorCode: null }]),
        ),
      );
      showCard();
      expect(await screen.findByText("正在生成")).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "上传图片" })).not.toBeInTheDocument();
      expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
    },
  );

  describe.each(["IMAGE", "VIDEO", "AUDIO"] as const)("approved Agent %s cards", kind => {
    it.each(["READY", "RUNNING", "SUBMITTING", "WAITING_PROVIDER"] as const)(
      "shows the task feedback and status label for %s",
      async status => {
        server.use(
          http.get("/api/v1/projects/project-1/artifacts/image-1/run", ({ request }) => {
            expect(new URL(request.url).searchParams.get("canvasItemId")).toBe("item-1");
            return HttpResponse.json([{ id: "agent-media-task", runId: "agent-run", status, errorCode: null }]);
          }),
        );
        const { container } = showCard({ ...artifact, kind });
        const queued = status === "READY";
        const label = queued ? "排队中" : "正在生成";
        const feedback = await screen.findByRole("status", { name: label });
        expect(feedback).toHaveTextContent(label);
        expect(feedback.children).toHaveLength(1);
        const icon = feedback.querySelector(".task-status-icon");
        expect(icon).toHaveAttribute("aria-hidden", "true");
        expect(icon).toHaveAttribute("data-task-phase", queued ? "queued" : "generating");
        expect(feedback.querySelectorAll('[data-animated="true"]')).toHaveLength(queued ? 0 : 1);
        expect(feedback.querySelector(".ui-activity--loading")).not.toBeInTheDocument();
        expect(
          container.querySelector(".media-card-empty :is(.canvas-loading-state, .ui-frame-corners, img)"),
        ).not.toBeInTheDocument();
        expect(screen.queryByRole("button", { name: /上传图片|上传音频|上传视频|生成视频/ })).not.toBeInTheDocument();
      },
    );
  });

  it("replaces the generation status when the generated image is selected", async () => {
    server.use(
      http.get("/api/v1/projects/project-1/artifacts/image-1/run", () =>
        HttpResponse.json([{ id: "image-task", status: "WAITING_PROVIDER" }]),
      ),
      http.get("/api/v1/projects/project-1/canvas-items/item-1/media-draft", () =>
        HttpResponse.json({ displayMode: "DRAFT", version: 0 }),
      ),
      http.get("/api/v1/projects/project-1/assets/generated-image", () =>
        HttpResponse.json({ id: "generated-image", width: 1200, height: 1600 }),
      ),
      http.get("/api/v1/settings/media-connections", () => HttpResponse.json(imageFunctionsFixture())),
      http.get("/api/v1/settings/media-functions", () => HttpResponse.json([])),
    );
    const { client, setItem } = showCard();
    expect(await screen.findByRole("status", { name: "正在生成" })).toHaveClass("media-card-task-activity");

    const version: NonNullable<CanvasItem["selectedVersion"]> = {
      id: "generated-version",
      schemaVersion: 1,
      versionNo: 1,
      content: {
        assetId: "generated-image",
        prompt: "湖边晨光",
        workflowVersion: "mock-image-v1",
        parameters: {},
        sourceTaskId: "image-task",
      },
      inputReferences: [],
      createdByKind: "TASK",
      runId: null,
      createdAt: artifact.createdAt,
    };
    await act(async () => {
      client.setQueryData(["media-draft", "project-1", "item-1"], { displayMode: "RESULT", version: 1 });
      setItem({ ...itemFor(artifact), selectedVersion: version, selectedVersionId: version.id, version: 1 });
    });
    expect(await screen.findByRole("img", { name: "湖边 的预览" })).toHaveAttribute(
      "src",
      "/api/v1/projects/project-1/assets/generated-image/content",
    );
    expect(screen.queryByRole("status", { name: "正在生成" })).not.toBeInTheDocument();
  });

  it("shows an Agent UNKNOWN result without promising a direct retry in the editor", async () => {
    server.use(
      http.get("/api/v1/projects/project-1/artifacts/image-1/run", () =>
        HttpResponse.json([
          { id: "agent-media-task", runId: "agent-run", status: "UNKNOWN", errorCode: "SUBMISSION_UNKNOWN" },
        ]),
      ),
    );
    const { container } = showCard();
    expect(await screen.findByText("结果未知")).toBeInTheDocument();
    expect(screen.queryByText("可在编辑区重新生成")).not.toBeInTheDocument();
    expect(screen.queryByText("正在生成")).not.toBeInTheDocument();
    expect(container.querySelector(".task-status-icon")).not.toBeInTheDocument();
  });

  it("updates the generation status and actions when a mounted Agent card's task query refreshes", async () => {
    let status: "WAITING_PROVIDER" | "FAILED" | null = null;
    server.use(
      http.get("/api/v1/projects/project-1/artifacts/image-1/run", () =>
        HttpResponse.json(status ? [{ id: "agent-media-task", runId: "agent-run", status, errorCode: null }] : []),
      ),
    );
    const { container, client } = showCard({ ...artifact, kind: "VIDEO" });
    await waitFor(() => expect(client.getQueryData(["direct-media-tasks", "project-1", "item-1"])).toEqual([]));
    expect(screen.getByRole("button", { name: "上传视频" })).toBeInTheDocument();
    status = "WAITING_PROVIDER";
    await client.invalidateQueries({ queryKey: ["direct-media-tasks", "project-1"] });
    expect(await screen.findByRole("status", { name: "正在生成" })).toHaveClass("media-card-task-activity");
    expect(screen.queryByRole("button", { name: "上传视频" })).not.toBeInTheDocument();
    status = "FAILED";
    await client.invalidateQueries({ queryKey: ["direct-media-tasks", "project-1"] });
    expect(await screen.findByText("生成失败")).toBeInTheDocument();
    expect(screen.queryByRole("status", { name: "正在生成" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "上传视频" })).toBeInTheDocument();
    const icon = container.querySelector("svg.task-status-icon");
    expect(icon).toHaveAttribute("data-task-phase", "failed");
    expect(icon).toHaveAttribute("aria-hidden", "true");
  });

  it("shows UNKNOWN as an explicit retry state instead of a running animation", async () => {
    server.use(
      http.get("/api/v1/projects/project-1/artifacts/image-1/run", () =>
        HttpResponse.json([{ id: "task-1", status: "UNKNOWN", errorCode: "SUBMISSION_UNKNOWN" }]),
      ),
    );
    showCard();
    expect(await screen.findByText("结果未知")).toBeInTheDocument();
    expect(screen.getByText("可在编辑区重新生成")).toBeInTheDocument();
    expect(screen.queryByText("正在生成")).not.toBeInTheDocument();
  });

  it("explains why the result is unknown instead of showing only a machine code", async () => {
    server.use(
      http.get("/api/v1/projects/project-1/artifacts/image-1/run", () =>
        HttpResponse.json([{ id: "task-1", status: "UNKNOWN", errorCode: "PROVIDER_CALL_TIMEOUT" }]),
      ),
    );
    showCard();
    expect(await screen.findByText("结果未知")).toBeInTheDocument();
    expect(screen.getByText("调用超时，结果未知")).toBeInTheDocument();
    expect(screen.queryByText("PROVIDER_CALL_TIMEOUT")).not.toBeInTheDocument();
  });

  it("still shows an unregistered code rather than hiding the only clue", async () => {
    server.use(
      http.get("/api/v1/projects/project-1/artifacts/image-1/run", () =>
        HttpResponse.json([{ id: "task-1", status: "UNKNOWN", errorCode: "SOME_UNREGISTERED_CODE" }]),
      ),
    );
    showCard();
    expect(await screen.findByText("SOME_UNREGISTERED_CODE")).toBeInTheDocument();
  });

  it("shows the safe image moderation diagnosis on the failed media card", async () => {
    server.use(
      http.get("/api/v1/projects/project-1/artifacts/image-1/run", () =>
        HttpResponse.json([
          {
            id: "synthetic-moderated-task",
            status: "FAILED",
            errorCode: "OPENAI_IMAGE_MODERATION_BLOCKED",
            output: {
              providerFailure: {
                stage: "SUBMIT",
                category: "MODERATION",
                httpStatus: 400,
                upstreamCode: null,
                nodeId: null,
                fieldName: null,
                moderation: {
                  code: "moderation_blocked",
                  stage: "output",
                  categories: ["sexual"],
                  message: "PRIVATE_UPSTREAM_MESSAGE",
                },
              },
            },
          },
        ]),
      ),
    );
    showCard();
    const detail = await screen.findByText(/moderation_blocked/);
    expect(detail).toHaveTextContent("安全检查");
    expect(detail).toHaveTextContent("生成结果安全检查");
    expect(detail).toHaveTextContent("性内容（sexual）");
    expect(detail).toHaveTextContent("sexual");
    expect(detail).not.toHaveTextContent("RunningHub");
    expect(document.body).not.toHaveTextContent("PRIVATE_UPSTREAM_MESSAGE");
  });

  it("keeps the canceled task visible on the draft card", async () => {
    server.use(
      http.get("/api/v1/projects/project-1/artifacts/image-1/run", () =>
        HttpResponse.json([{ id: "task-1", status: "CANCELED", errorCode: null }]),
      ),
    );
    const { container } = showCard();
    expect(await screen.findByText("已取消")).toBeInTheDocument();
    expect(screen.queryByText("正在生成")).not.toBeInTheDocument();
    const icon = container.querySelector("svg.task-status-icon");
    expect(icon).toHaveAttribute("data-task-phase", "canceled");
    expect(icon).toHaveAttribute("aria-hidden", "true");
  });

  it("keeps image references off the video card in both draft and result mode", async () => {
    const reference = { artifactId: "image-reference", versionId: "reference-version", role: "START_FRAME", order: 0 };
    const videoArtifact: Artifact = {
      ...artifact,
      kind: "VIDEO",
      resourceDefaultVersionId: "video-version",
      resourceDefaultVersion: {
        id: "video-version",
        versionNo: 1,
        schemaVersion: 1,
        content: { sourceType: "UPLOAD", assetId: "video-asset" },
        frozenInput: { images: [reference] },
        inputReferences: [],
        createdByKind: "AGENT",
        runId: "run",
        createdAt: artifact.createdAt,
      },
    };
    server.use(
      http.get("/api/v1/projects/project-1/canvas-items/item-1/media-draft", () =>
        HttpResponse.json({
          projectId: artifact.projectId,
          canvasItemId: "item-1",
          prompt: "Animate reference",
          displayMode: "DRAFT",
          parameters: {},
          videoInputMode: "START_END",
          mediaInputs: [{ ...reference, color: "#7C3AED", sources: [] }],
          mentions: [],
          durationSeconds: 5,
          capabilityId: null,
          version: 1,
        }),
      ),
    );
    const { client } = showCard(videoArtifact);
    await waitFor(() => expect(client.getQueryState(["media-draft", "project-1", "item-1"])?.status).toBe("success"));
    expect(screen.queryByRole("region", { name: "图片引用" })).not.toBeInTheDocument();
    expect(document.querySelector(".video-card-with-references")).toBeNull();
    act(() =>
      client.setQueryData(["media-draft", "project-1", "item-1"], {
        projectId: artifact.projectId,
        canvasItemId: "item-1",
        displayMode: "RESULT",
        version: 2,
      }),
    );
    await screen.findByRole("img", { name: "湖边 的视频封面" });
    expect(screen.queryByRole("region", { name: "图片引用" })).not.toBeInTheDocument();
    expect(document.querySelector(".video-card-with-references")).toBeNull();
  });

  it("opens the MP4 picker from an empty video surface and leaves canceled selection empty", async () => {
    const { onEdit, onCardClick } = showCard({ ...artifact, kind: "VIDEO" });
    const pickerClick = vi.spyOn(HTMLInputElement.prototype, "click").mockImplementation(() => undefined);
    await clickControl(await screen.findByRole("button", { name: "上传视频" }));
    expect(pickerClick).toHaveBeenCalledOnce();
    const input = screen.getByLabelText("选择要上传的视频");
    expect(input).toHaveAttribute("accept", "video/mp4,video/webm");
    fireEvent.change(input, { target: { files: [] } });
    expect(screen.getByRole("button", { name: "上传视频" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "生成视频" })).not.toBeInTheDocument();
    expect(onEdit).not.toHaveBeenCalled();
    expect(onCardClick).not.toHaveBeenCalled();
    pickerClick.mockRestore();
  });

  it("uploads a selected MP4 into the current empty video node", async () => {
    const videoArtifact: Artifact = { ...artifact, kind: "VIDEO" };
    const requests: unknown[] = [];
    server.use(
      http.get("/api/v1/auth/csrf", () => HttpResponse.json({ headerName: "X-XSRF-TOKEN", token: "test" })),
      http.post("/api/v1/projects/project-1/canvas-items/item-1/upload-version", async ({ request }) => {
        requests.push(await request.json());
        return HttpResponse.json({
          ...itemFor(videoArtifact),
          selectedVersionId: "uploaded-video-version",
          version: 1,
        });
      }),
    );
    const interceptedFetch = globalThis.fetch;
    const uploadRequest = vi.fn();
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      if (input === "/api/v1/projects/project-1/assets/video") {
        expect(init?.body).toBeInstanceOf(FormData);
        expect((init?.body as FormData).get("file")).toHaveProperty("name", "clip.mp4");
        uploadRequest();
        return HttpResponse.json({ id: "uploaded-video", mediaKind: "VIDEO" }, { status: 201 });
      }
      return interceptedFetch(input, init);
    });
    const { onEdit, onCardClick } = showCard(videoArtifact);
    await userEvent
      .setup()
      .upload(
        screen.getByLabelText("选择要上传的视频"),
        new File(["synthetic video bytes"], "clip.mp4", { type: "video/mp4" }),
      );
    await waitFor(() =>
      expect(requests).toEqual([
        { targetItemId: "item-1", expectedVersion: 0, content: { sourceType: "UPLOAD", assetId: "uploaded-video" } },
      ]),
    );
    await waitFor(() => expect(screen.queryByText("正在上传视频…")).not.toBeInTheDocument());
    expect(uploadRequest).toHaveBeenCalledOnce();
    expect(onEdit).not.toHaveBeenCalled();
    expect(onCardClick).not.toHaveBeenCalled();
  });

  it.each(["UNKNOWN", "BLOCKED"] as const)("keeps the task action instead of video upload for %s", async status => {
    server.use(
      http.get("/api/v1/projects/project-1/artifacts/image-1/run", () =>
        HttpResponse.json([{ id: "video-task", status, errorCode: null }]),
      ),
    );
    const { container, onEdit } = showCard({ ...artifact, kind: "VIDEO" });
    await clickControl(await screen.findByRole("button", { name: "查看任务" }));
    expect(onEdit).toHaveBeenCalledOnce();
    expect(container.querySelector(".task-status-icon")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "上传视频" })).not.toBeInTheDocument();
  });

  it("recovers the video poster and only loads the player on hover", async () => {
    const play = vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();
    const pause = vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
    const videoArtifact: Artifact = {
      ...artifact,
      kind: "VIDEO",
      resourceDefaultVersionId: "video-version",
      resourceDefaultVersion: {
        id: "video-version",
        versionNo: 1,
        schemaVersion: 1,
        content: {
          assetId: "video-asset",
          prompt: "A camera movement",
          workflowVersion: "mock-video-v1",
          sourceTaskId: "video-task",
          parameters: { mock: true },
        },
        inputReferences: [],
        createdByKind: "TASK",
        runId: null,
        createdAt: artifact.createdAt,
      },
    };
    server.use(
      http.get("/api/v1/projects/project-1/canvas-items/item-1/media-draft", () =>
        HttpResponse.json({
          projectId: artifact.projectId,
          canvasItemId: "item-1",
          prompt: "湖面慢慢推进",
          displayMode: "RESULT",
          parameters: {},
          videoInputMode: "START_END",
          mediaInputs: [],
          mentions: [],
          durationSeconds: 5,
          capabilityId: null,
          version: 1,
          createdAt: artifact.createdAt,
          updatedAt: artifact.updatedAt,
        }),
      ),
    );
    const { container } = showCard(videoArtifact);
    const poster = await screen.findByRole("img", { name: "湖边 的视频封面" });
    const posterUrl = "/api/v1/projects/project-1/assets/video-asset/thumbnail";
    expect(poster).toHaveAttribute("src", posterUrl);
    fireEvent.error(poster);
    expect(screen.getByText("视频封面暂不可用")).toBeVisible();
    expect(container.querySelector(".media-card-preview-unavailable > svg.ui-placeholder-icon")).toHaveAttribute(
      "aria-hidden",
      "true",
    );
    expect(screen.queryByRole("img", { name: "湖边 的视频封面" })).not.toBeInTheDocument();
    screen.getByRole("button", { name: "重试预览" }).focus();
    await userEvent.setup().keyboard("{Enter}");
    const restoredPoster = screen.getByRole("img", { name: "湖边 的视频封面" });
    expect(restoredPoster).toHaveAttribute("src", posterUrl);
    expect(screen.queryByText("视频封面暂不可用")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("湖边 的视频")).not.toBeInTheDocument();
    expect(screen.getByText("演示视频")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "放大视频" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "放大视频" })).not.toBeInTheDocument();

    expect(screen.queryByRole("button", { name: "播放视频" })).not.toBeInTheDocument();
    const preview = restoredPoster.parentElement!;
    fireEvent.mouseEnter(preview);
    expect(screen.queryByLabelText("湖边 的视频")).not.toBeInTheDocument();
    expect(play).not.toHaveBeenCalled();
    const video = await screen.findByLabelText("湖边 的视频", {}, { timeout: 2000 });
    expect(video).not.toHaveAttribute("controls");
    expect(video).toHaveProperty("muted", true);
    // React can commit the video element before the playback effect runs.
    await waitFor(() => expect(play).toHaveBeenCalledOnce());
    expect(video.getAttribute("src")).toContain("/content");
    expect(screen.getByRole("status", { name: "正在加载视频" })).toBeInTheDocument();
    fireEvent.canPlay(video);
    expect(screen.queryByRole("status", { name: "正在加载视频" })).not.toBeInTheDocument();
    fireEvent.waiting(video);
    expect(screen.getByRole("status", { name: "正在加载视频" })).toBeInTheDocument();
    fireEvent.error(video);
    expect(screen.getByRole("alert")).toHaveTextContent("视频播放失败");
    expect(screen.queryByRole("status", { name: "正在加载视频" })).not.toBeInTheDocument();
    await clickControl(screen.getByRole("button", { name: "重试播放" }));
    expect(screen.getByLabelText("湖边 的视频")).not.toBe(video);
    pause.mockClear();
    fireEvent.mouseLeave(preview);
    expect(pause).toHaveBeenCalled();
    expect(screen.queryByRole("status", { name: "正在加载视频" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "关闭视频预览" })).not.toBeInTheDocument();
  });

  it("routes an unresolved video task to the editor without resubmitting it", async () => {
    server.use(
      http.get("/api/v1/projects/project-1/artifacts/image-1/run", () =>
        HttpResponse.json([{ id: "video-task", status: "UNKNOWN", errorCode: "SUBMISSION_UNKNOWN" }]),
      ),
    );
    const { onEdit } = showCard({ ...artifact, kind: "VIDEO" });
    await clickControl(await screen.findByRole("button", { name: "查看任务" }));
    expect(onEdit).toHaveBeenCalledOnce();
    expect(screen.queryByRole("button", { name: "生成视频" })).not.toBeInTheDocument();
  });
});
