import { createClientId } from "../src/shared/lib/clientId";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot } from "react-dom/client";
import { useEffect } from "react";
import { ReactFlowProvider, useReactFlow } from "@xyflow/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { ProjectWorkspacePage } from "../src/features/canvas/ProjectWorkspacePage";
import { useCanvasStore } from "../src/features/canvas/canvasStore";
import type {
  Agent,
  Artifact,
  CanvasCommand,
  CreateArtifactRequest,
  CanvasEditReceipt,
  CanvasEditReplayRequest,
  CanvasEditRequest,
  CanvasEditResponse,
  CanvasEditorState,
  CanvasGroup,
  CanvasItem,
  CreateCanvasConnectionRequest,
  MediaCapability,
  MediaDraft,
  MediaSettings,
  ProjectSnapshot,
  ReviseArtifactRequest,
  SaveMediaDraftRequest,
  Task,
} from "../src/shared/api/client";
import { resolveLocale, setLocale } from "../src/shared/i18n";
import "../src/styles.css";

// All identities, content, accounts and HTTP writes are synthetic and remain in memory.
// This fixture never opens an application database, external provider or real SSE stream.
const options = new URL(location.href).searchParams;
setLocale(resolveLocale(options.get("locale")) ?? "zh");
const projectId = "synthetic-canvas-editing";
const now = "2026-10-23T00:00:00Z";
const project: ProjectSnapshot["project"] = {
  id: projectId,
  name:
    options.has("overlap") || options.has("studio")
      ? "雨夜车站 · 分镜练习"
      : "Synthetic 100-node canvas · Большой творческий холст",
  status: "ACTIVE",
  aspectRatio: "LANDSCAPE_16_9",
  version: 0,
  createdAt: now,
  updatedAt: now,
};
const withDirector = options.has("editor-close") || options.has("studio");
const syntheticDirector: Agent = {
  id: "synthetic-director",
  projectId,
  name: "Synthetic director",
  instruction: "Synthetic layout only",
  profileKey: "creator",
  profileVersion: 1,
  version: 0,
  createdAt: now,
  updatedAt: now,
};
type SyntheticArtifactItem = CanvasItem & { artifact: Artifact };
function textItem(index: number): SyntheticArtifactItem {
  const id = `synthetic-card-${index}`;
  const version: NonNullable<Artifact["resourceDefaultVersion"]> = {
    id: `${id}-v1`,
    versionNo: 1,
    schemaVersion: 1,
    content: { format: "PLAIN_TEXT", text: `Synthetic independent text ${index}. 合成镜头笔记，支持独立编辑。` },
    inputReferences: [],
    createdByKind: "USER",
    runId: null,
    createdAt: now,
  };
  const artifact: Artifact = {
    id: `${id}-artifact`,
    projectId,
    kind: "TEXT",
    title: `CARD ${String(index).padStart(3, "0")}`,
    resourceDefaultVersionId: version.id,
    resourceDefaultVersion: version,
    version: 0,
    createdAt: now,
    updatedAt: now,
  };
  // The first three cards form a useful close-up while the other 97 retain a real large canvas.
  const x = index < 3 ? index * 380 : (((index - 3) % 10) - 5) * 430;
  const y = index < 3 ? 0 : (Math.floor((index - 3) / 10) + 1) * 310;
  return {
    id,
    subjectType: "ARTIFACT",
    subjectId: artifact.id,
    title: artifact.title,
    x,
    y,
    width: 330,
    height: 240,
    zIndex: index,
    groupId: null,
    locked: false,
    selectedVersionId: version.id,
    selectedVersion: version,
    artifact,
    version: 0,
  };
}
let items: SyntheticArtifactItem[] = Array.from({ length: 100 }, (_, index) => textItem(index));
if (options.has("dense")) items = items.map(item => ({ ...item, x: 0, y: 0, title: "План на платформе", zIndex: 0 }));
if (options.has("group-entry")) items = items.slice(0, 3);
if (options.has("empty-creation")) items = [];
if (options.has("initial-group"))
  items = [
    { ...textItem(0), groupId: "synthetic-initial-group" },
    { ...textItem(1), x: 6000, y: 2000, groupId: "synthetic-initial-group" },
    { ...textItem(2), x: 400, y: 200 },
  ];
if (options.has("connection-drop")) {
  const source = textItem(0);
  const version: NonNullable<CanvasItem["selectedVersion"]> = {
    ...source.selectedVersion!,
    content: { sourceType: "UPLOAD", assetId: "synthetic-image" },
  };
  source.title = "SYNTHETIC IMAGE SOURCE";
  source.selectedVersion = version;
  source.artifact = { ...source.artifact, kind: "IMAGE", title: source.title, resourceDefaultVersion: version };
  items = [source, textItem(1)];
}
if (options.has("prompt-links")) {
  const taskMotionGeometry = {
    IMAGE: { width: 225, height: 300, y: 0 },
    VIDEO: { width: 420, height: 236, y: 0 },
    AUDIO: { width: 340, height: 120, y: 340 },
  };
  items = [
    textItem(0),
    { ...textItem(1), x: 0, y: 310 },
    ...(["IMAGE", "VIDEO", "AUDIO"] as const).map((kind, index) => {
      const item = textItem(index + 2);
      item.title = `SYNTHETIC ${kind}`;
      item.x = index === 1 ? 810 : 430;
      item.y = index === 2 ? 310 : 0;
      if (options.has("task-motion")) Object.assign(item, taskMotionGeometry[kind]);
      item.selectedVersionId = null;
      item.selectedVersion = null;
      item.artifact = {
        ...item.artifact,
        kind,
        title: item.title,
        resourceDefaultVersionId: null,
        resourceDefaultVersion: null,
      };
      return item;
    }),
  ];
  items[0]!.artifact.resourceDefaultVersion!.content = { format: "PLAIN_TEXT", text: "Common lighting" };
  items[1]!.artifact.resourceDefaultVersion!.content = { format: "PLAIN_TEXT", text: "Secondary tone" };
}
if (options.has("hand-drag") || options.has("overlap") || options.has("studio")) {
  const empty = textItem(1);
  empty.artifact.resourceDefaultVersion!.content = { format: "PLAIN_TEXT", text: "" };
  empty.title = "EMPTY TEXT";
  const media = (["IMAGE", "VIDEO"] as const).map((kind, index): SyntheticArtifactItem => {
    const item = textItem(index + 2);
    item.title = `SYNTHETIC ${kind}`;
    item.x = index * 380;
    item.y = 310;
    item.selectedVersion = null;
    item.selectedVersionId = null;
    item.artifact = {
      ...item.artifact,
      kind,
      title: item.title,
      resourceDefaultVersion: null,
      resourceDefaultVersionId: null,
    };
    return item;
  });
  items = [
    textItem(0),
    empty,
    ...media,
    ...(options.has("motion-large") ? items.slice(4).map(item => ({ ...item, y: item.y + 310 })) : []),
  ];
}
if (options.has("studio")) {
  const [notes, draft, image, video] = items;
  notes!.artifact.resourceDefaultVersion!.content = {
    format: "PLAIN_TEXT",
    text: "雨停了，末班车还没来。\n\n01　水洼里的站牌晃了一下。\n02　女孩合上伞，望向隧道。\n03　列车进站，车窗映出白色的伞。\n\n声音从远处的铁轨开始，最后只留下一声关门铃。",
  };
  items = [
    { ...notes!, title: "第一幕 · 末班车" },
    { ...draft!, title: "旁白草稿" },
    { ...image!, title: "站台 · 灯光参考" },
    { ...video!, title: "进站 · 推镜头" },
  ];
}
if (options.has("overlap")) {
  // Equal titles and extreme layers make DOM order and accidental selection boosts observable.
  const [text, empty, image, video] = items;
  text!.artifact.resourceDefaultVersion!.content = {
    format: "PLAIN_TEXT",
    text: "镜头缓缓推进，雨水从站台的玻璃上滑落。暂时只听见雨声。",
  };
  empty!.artifact.resourceDefaultVersion!.content = {
    format: "PLAIN_TEXT",
    text: "远处的列车驶入站台，灯光依次掠过长椅。",
  };
  items = [
    { ...text!, title: "分镜笔记", x: 0, y: 0, zIndex: 1000 },
    { ...empty!, title: "分镜笔记", locked: true, x: 0, y: 0, zIndex: 1000 },
    { ...image!, title: "场景参考", x: 40, y: 72, zIndex: 1000 },
    { ...video!, title: "片段预演", x: 460, y: 72, zIndex: -1000 },
  ];
}
if (options.has("editor-close"))
  items = (["IMAGE", "VIDEO", "AUDIO", "TEXT"] as const).map((kind, index) => {
    const item = textItem(index);
    const media = kind !== "TEXT";
    return {
      ...item,
      x: index * 700,
      y: 0,
      width: 420,
      height: options.has("editor-focus") && kind === "IMAGE" ? 640 : 180,
      title: `SYNTHETIC ${kind}`,
      selectedVersion: media ? null : item.selectedVersion,
      selectedVersionId: media ? null : item.selectedVersionId,
      artifact: {
        ...item.artifact,
        kind,
        resourceDefaultVersion: media ? null : item.artifact.resourceDefaultVersion,
        resourceDefaultVersionId: media ? null : item.artifact.resourceDefaultVersionId,
      },
    };
  });
let groups: CanvasGroup[] = options.has("initial-group")
  ? [{ id: "synthetic-initial-group", projectId, name: "Synthetic collapsed group", collapsed: true, version: 0 }]
  : [];
let connections: ProjectSnapshot["connections"] =
  options.has("prompt-links") ||
  options.has("studio") ||
  options.has("hand-drag") ||
  options.has("overlap") ||
  options.has("dense") ||
  options.has("connection-drop") ||
  options.has("empty-creation") ||
  options.has("initial-group") ||
  options.has("editor-close")
    ? []
    : [
        {
          id: "synthetic-internal-connection",
          projectId,
          sourceCanvasItemId: items[0]!.id,
          targetCanvasItemId: items[1]!.id,
          sourceArtifactVersionId: items[0]!.selectedVersionId!,
          relationType: "MEDIA_DERIVATION",
          version: 0,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: "synthetic-external-connection",
          projectId,
          sourceCanvasItemId: items[1]!.id,
          targetCanvasItemId: items[2]!.id,
          sourceArtifactVersionId: items[1]!.selectedVersionId!,
          relationType: "MEDIA_DERIVATION",
          version: 0,
          createdAt: now,
          updatedAt: now,
        },
      ];
if (options.has("subgraph-copy")) {
  for (const index of [1, 2]) {
    const item = items[index]!;
    item.artifact = { ...item.artifact, kind: "IMAGE", resourceDefaultVersionId: null, resourceDefaultVersion: null };
    item.selectedVersion = null;
    item.selectedVersionId = null;
  }
  connections = [
    { ...connections[0]!, relationType: "PROMPT_INPUT" },
    {
      ...connections[1]!,
      relationType: "PROMPT_INPUT",
      sourceCanvasItemId: items[0]!.id,
      sourceArtifactVersionId: items[0]!.artifact.resourceDefaultVersionId!,
    },
  ];
}
const requests: Array<{ method: string; path: string }> = [];
const edits: CanvasEditRequest[] = [];
const replays: CanvasEditReplayRequest[] = [];
const textSaves: Array<{ artifactId: string; request: ReviseArtifactRequest }> = [];
const placements: CanvasCommand[] = [];
const removals: CanvasCommand[] = [];
const createdArtifacts = new Map<string, Artifact>();
const mediaDrafts = new Map<string, MediaDraft>();
const draftSaves: SaveMediaDraftRequest[] = [];
const generationRequests: Array<{ artifactId: string; body: unknown }> = [];
const taskStatuses = new Map<string, Task["status"]>([
  ["synthetic-card-0", "RUNNING"],
  ["synthetic-card-2", "READY"],
  ["synthetic-card-3", "WAITING_PROVIDER"],
  ["synthetic-card-4", "RUNNING"],
]);
if (options.has("prompt-links")) {
  const saved = sessionStorage.getItem("synthetic-prompt-links");
  if (saved) {
    const state = JSON.parse(saved) as {
      items: SyntheticArtifactItem[];
      connections: ProjectSnapshot["connections"];
      drafts: MediaDraft[];
    };
    items = state.items;
    connections.push(...state.connections);
    for (const draft of state.drafts) mediaDrafts.set(draft.canvasItemId, draft);
  }
}
function mediaModel(kind: "IMAGE" | "VIDEO" | "AUDIO", acceptsImage = true): MediaCapability {
  return {
    id: `synthetic-${kind.toLowerCase()}-${acceptsImage ? "input" : "text-only"}`,
    name: `Synthetic ${kind} model`,
    enabled: true,
    version: 0,
    capabilityVersion: 1,
    adapterId: `MOCK_${kind}`,
    kind: `${kind}_GENERATION`,
    minimumSeconds: 0,
    maximumSeconds: 30,
    maxReferenceImages: acceptsImage ? 1 : 0,
    maxReferenceVideos: 0,
    maxReferenceAudios: 0,
    supportedVideoInputModes: kind === "VIDEO" ? ["TEXT", "GENERAL_REFERENCE"] : [],
    defaultVideoInputMode: kind === "VIDEO" ? "TEXT" : null,
    supportsEndFrame: false,
    supportedImageAspectRatios: ["AUTO"],
    supportedImageResolutions: ["1K"],
    supportedImageQualities: [],
    supportsTransparentBackground: false,
    supportsImageMask: false,
    mappingSha256: "0".repeat(64),
    settings: {},
  };
}
const referenceTitles = [
  "雨棚逆光",
  "末班车窗",
  "站台地面",
  "雨夜的蓝色调",
  "远处的信号灯",
  "白色长伞",
  "站名牌",
  "列车进站",
  "水面倒影",
  "隧道",
  "旧售票机",
  "车票特写",
  "雨衣",
  "车站全景",
];
const referenceAssets = options.has("references")
  ? referenceTitles.map((title, index) => {
      const image = textItem(index + 100).artifact;
      image.kind = "IMAGE";
      image.title = title;
      image.resourceDefaultVersion!.content = { sourceType: "UPLOAD", assetId: "synthetic-board-" + index };
      return image;
    })
  : [];
const defaultImageModel = mediaModel("IMAGE", false);
if (referenceAssets.length) defaultImageModel.maxReferenceImages = referenceAssets.length;
const videoModel = mediaModel("VIDEO");
const mediaSettings: MediaSettings = {
  defaults: [{ kind: "IMAGE_GENERATION", capabilityId: defaultImageModel.id, version: 0 }],
  connections: [
    {
      id: "synthetic-provider",
      name: "Synthetic provider",
      platform: "MOCK",
      enabled: true,
      version: 0,
      connectionVersion: 1,
      origin: null,
      keyMask: null,
      connectivityStatus: "NOT_CHECKED",
      realGenerationTested: false,
      capabilities: [defaultImageModel, mediaModel("IMAGE"), videoModel, mediaModel("AUDIO")],
    },
  ],
};
if (options.has("studio")) {
  defaultImageModel.name = "分镜草图 · Mock";
  videoModel.name = "镜头预演 · Mock";
  defaultImageModel.supportedImageAspectRatios = ["AUTO", "1:1", "3:4", "4:3", "9:16", "16:9"];
  defaultImageModel.supportedImageResolutions = ["1K", "2K", "4K"];
  defaultImageModel.supportsTransparentBackground = true;
  mediaSettings.defaults.push({ kind: "VIDEO_GENERATION", capabilityId: videoModel.id, version: 0 });
}
if (options.has("empty-creation")) {
  defaultImageModel.supportedImageAspectRatios = ["AUTO", "9:16"];
  defaultImageModel.settings.defaultParameters = { aspectRatio: "9:16" };
  videoModel.settings.defaultParameters = { aspectRatio: "1:1" };
  mediaSettings.defaults.push({ kind: "VIDEO_GENERATION", capabilityId: videoModel.id, version: 0 });
}
function mediaDraft(canvasItemId: string): MediaDraft {
  return (
    mediaDrafts.get(canvasItemId) ?? {
      projectId,
      canvasItemId,
      prompt: "",
      parameters: {},
      videoInputMode: null,
      mediaInputs: [],
      mentions: [],
      durationSeconds: null,
      capabilityId: null,
      styleId: null,
      displayMode: "RESULT",
      version: 0,
      createdAt: now,
      updatedAt: now,
    }
  );
}
const unexpected: string[] = [];
type ReceiptRecord = { receipt: CanvasEditReceipt; before: CanvasEditorState; after: CanvasEditorState };
const receipts = new Map<string, ReceiptRecord>();
const editCommands = new Map<string, CanvasEditResponse>();
const replayCommands = new Map<string, CanvasEditResponse>();
let nextEditFailure: number | null = null;
let editGate: Promise<void> | null = null;
let releaseEdits: (() => void) | undefined;
let nextTextFailure: number | null = null;
let nextPlacementFailure: number | null = null;
const copy = <T,>(value: T): T => structuredClone(value);
const state = (): CanvasEditorState => copy({ items, groups, connections, characterConnections: [] });
let releaseEditorRead: () => void;
const editorReadGate = new Promise<void>(resolve => {
  releaseEditorRead = resolve;
});
const diagnostics = {
  releaseEditorRead: () => releaseEditorRead(),
  setTaskStatus: (itemId: string, status: Task["status"]) => {
    taskStatuses.set(itemId, status);
  },
  select: (itemId: string) => {
    useCanvasStore.getState().setSelectedIds([itemId]);
  },
  evidence: () =>
    copy({
      items,
      groups,
      connections,
      requests,
      edits,
      replays,
      textSaves,
      placements,
      removals,
      unexpected,
      mediaDrafts: [...mediaDrafts.values()],
      draftSaves,
      generationRequests,
      layoutDrafts: useCanvasStore.getState().drafts,
      mediaDraftRecoveryCount: Object.keys(useCanvasStore.getState().mediaDraftRecoveries).length,
      receipts: [...receipts.values()].map(({ receipt }) => receipt),
    }),
  // Long runs keep the same mounted editor. Release synthetic server snapshots between
  // independent rounds so the test harness itself does not retain hundreds of full canvases.
  clearRound: () => {
    requests.length = edits.length = replays.length = 0;
    receipts.clear();
    editCommands.clear();
    replayCommands.clear();
  },
  holdEdits: () => {
    editGate = new Promise<void>(resolve => {
      releaseEdits = resolve;
    });
  },
  releaseEdits: () => {
    releaseEdits?.();
    editGate = null;
  },
  failNextEdit: (status: number) => {
    nextEditFailure = status;
  },
  failNextTextSave: (status: number) => {
    nextTextFailure = status;
  },
  failNextPlacement: (status: number) => {
    nextPlacementFailure = status;
  },
};
Object.assign(window, { __agenvasCanvasEditingFixture: diagnostics });
// Use the same provider and native viewport API as ProjectWorkspace. The browser
// probe can open an editor at an edge without simulating a centering node click.
function ViewportDiagnostics() {
  const flow = useReactFlow();
  useEffect(() => {
    Object.assign(diagnostics, {
      setViewport: flow.setViewport,
      viewport: flow.getViewport,
    });
  }, [flow]);
  return null;
}
function problem(status: number, detail: string) {
  return Response.json(
    {
      type: "about:blank",
      title: "Synthetic canvas failure",
      detail,
      status,
      code: status === 409 ? "VERSION_CONFLICT" : "SYNTHETIC_FAILURE",
      traceId: "synthetic",
      retryable: status !== 409,
    },
    { status, headers: { "Content-Type": "application/problem+json" } },
  );
}
function persistEdit(request: CanvasEditRequest): CanvasEditResponse | Response {
  const prior = editCommands.get(request.commandId);
  if (prior) return copy(prior);
  if (nextEditFailure !== null) {
    const status = nextEditFailure;
    nextEditFailure = null;
    return problem(
      status,
      status === 409
        ? "Synthetic conflicting canvas edit; input is retained."
        : "Synthetic unavailable canvas edit; retry is safe.",
    );
  }
  for (const change of request.itemChanges ?? []) {
    const item = items.find(candidate => candidate.id === change.itemId);
    if (!item || item.version !== change.expectedVersion) return problem(409, "Synthetic item version conflict");
  }
  for (const change of request.groupChanges ?? []) {
    const group = groups.find(candidate => candidate.id === change.groupId);
    if (group ? group.version !== change.expectedVersion : change.expectedVersion !== 0)
      return problem(409, "Synthetic group version conflict");
  }
  for (const requestCopy of request.copies ?? []) {
    const item = items.find(candidate => candidate.id === requestCopy.sourceItemId);
    if (
      !item ||
      item.version !== requestCopy.expectedSourceVersion ||
      item.selectedVersionId !== (requestCopy.expectedSourceContentVersion ?? null)
    )
      return problem(409, "Synthetic source changed before copy");
  }
  const before = state();
  for (const change of request.groupChanges ?? []) {
    const existing = groups.find(candidate => candidate.id === change.groupId);
    groups = groups.filter(candidate => candidate.id !== change.groupId);
    if (change.type === "UPSERT")
      groups.push({
        id: change.groupId,
        projectId,
        name: change.name!.trim(),
        collapsed: change.collapsed!,
        version: existing ? existing.version + 1 : 0,
      });
  }
  for (const change of request.itemChanges ?? []) {
    const { itemId, expectedVersion: _expectedVersion, ...presentation } = change;
    void _expectedVersion;
    items = items.map(item => (item.id === itemId ? { ...item, ...presentation, version: item.version + 1 } : item));
  }
  for (const requestCopy of request.copies ?? []) {
    const source = items.find(candidate => candidate.id === requestCopy.sourceItemId)!;
    const artifact = copy(source.artifact);
    artifact.id = `${requestCopy.targetItemId}-artifact`;
    artifact.version = 0;
    if (artifact.resourceDefaultVersion) {
      artifact.resourceDefaultVersion.id = `${requestCopy.targetItemId}-v1`;
      artifact.resourceDefaultVersion.versionNo = 1;
      artifact.resourceDefaultVersionId = artifact.resourceDefaultVersion.id;
    }
    items.push({
      ...copy(source),
      id: requestCopy.targetItemId,
      subjectId: artifact.id,
      artifact,
      x: requestCopy.x,
      y: requestCopy.y,
      width: requestCopy.width,
      height: requestCopy.height,
      zIndex: requestCopy.zIndex,
      groupId: requestCopy.groupId ?? null,
      locked: false,
      version: 0,
      selectedVersionId: artifact.resourceDefaultVersionId,
      selectedVersion: artifact.resourceDefaultVersion,
    });
  }
  for (const edgeCopy of request.connectionCopies ?? []) {
    const source = connections.find(edge => edge.id === edgeCopy.sourceConnectionId)!;
    const sourceId = request.copies!.find(item => item.sourceItemId === source.sourceCanvasItemId)!.targetItemId;
    const targetId = request.copies!.find(item => item.sourceItemId === source.targetCanvasItemId)!.targetItemId;
    connections.push({
      ...copy(source),
      id: edgeCopy.targetConnectionId,
      sourceCanvasItemId: sourceId,
      targetCanvasItemId: targetId,
      sourceArtifactVersionId:
        source.relationType === "PROMPT_INPUT"
          ? items.find(item => item.id === sourceId)!.artifact.resourceDefaultVersionId!
          : source.sourceArtifactVersionId,
    });
  }
  const receipt: CanvasEditReceipt = {
    id: createClientId(),
    operation: request.operation,
    state: "APPLIED",
    revision: 0,
  };
  const saved = { ...state(), receipt };
  receipts.set(receipt.id, { receipt, before, after: state() });
  editCommands.set(request.commandId, copy(saved));
  return saved;
}
function restore(target: CanvasEditorState) {
  connections = copy(target.connections ?? []);
  const current = new Map(items.map(item => [item.id, item]));
  items = target.items.map(snapshot => {
    if (!snapshot.artifact) throw new Error("Synthetic canvas fixture supports Artifact items only");
    const live = current.get(snapshot.id);
    if (!live) return copy({ ...snapshot, artifact: snapshot.artifact });
    const changed =
      live.title !== snapshot.title ||
      live.x !== snapshot.x ||
      live.y !== snapshot.y ||
      live.width !== snapshot.width ||
      live.height !== snapshot.height ||
      live.zIndex !== snapshot.zIndex ||
      live.locked !== snapshot.locked ||
      live.groupId !== snapshot.groupId;
    return {
      ...live,
      title: snapshot.title,
      x: snapshot.x,
      y: snapshot.y,
      width: snapshot.width,
      height: snapshot.height,
      zIndex: snapshot.zIndex,
      locked: snapshot.locked,
      groupId: snapshot.groupId,
      version: live.version + Number(changed),
    };
  });
  const currentGroups = new Map(groups.map(group => [group.id, group]));
  groups = target.groups.map(group => ({
    ...copy(group),
    version: (currentGroups.get(group.id)?.version ?? group.version) + 1,
  }));
}
function replay(receiptId: string, request: CanvasEditReplayRequest): CanvasEditResponse | Response {
  const previous = replayCommands.get(request.commandId);
  if (previous) return copy(previous);
  const record = receipts.get(receiptId);
  if (
    !record ||
    record.receipt.revision !== request.expectedRevision ||
    record.receipt.state !== (request.direction === "UNDO" ? "APPLIED" : "UNDONE")
  )
    return problem(409, "Synthetic stale edit receipt");
  restore(request.direction === "UNDO" ? record.before : record.after);
  record.receipt = {
    ...record.receipt,
    revision: record.receipt.revision + 1,
    state: request.direction === "UNDO" ? "UNDONE" : "APPLIED",
  };
  const saved = { ...state(), receipt: record.receipt };
  replayCommands.set(request.commandId, copy(saved));
  return saved;
}
class SyntheticEventSource extends EventTarget {
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  private timer = window.setTimeout(() => this.onopen?.(), 0);
  close() {
    window.clearTimeout(this.timer);
  }
}
Object.defineProperty(window, "EventSource", { configurable: true, value: SyntheticEventSource });
const originalFetch = window.fetch.bind(window);
window.fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : String(input), location.href);
  if (!url.pathname.startsWith("/api/")) return originalFetch(input, init);
  const method = init?.method ?? (input instanceof Request ? input.method : "GET");
  const path = url.pathname;
  requests.push({ method, path });
  let value: unknown;
  if (path.endsWith("/auth/me")) value = { id: "synthetic-user", loginName: "Synthetic user", role: "ADMIN" };
  else if (path.endsWith("/auth/csrf")) value = { headerName: "X-XSRF-TOKEN", token: "synthetic-token" };
  else if (path === `/api/v1/projects/${projectId}` && method === "GET") value = project;
  else if (path.endsWith("/snapshot") && method === "GET")
    value = {
      project,
      canvas: { items },
      connections,
      director: withDirector ? syntheticDirector : null,
      activeRun: null,
      activeTasks: [],
      unknownTasks: [],
      snapshotSeq: 0,
    } satisfies ProjectSnapshot;
  else if (path.endsWith("/canvas/editor") && method === "GET") {
    if (
      options.has("group-read-failure") &&
      requests.filter(request => request.path.endsWith("/canvas/editor")).length === 1
    )
      return problem(503, "Synthetic group metadata is temporarily unavailable");
    if (options.has("hold-group-read")) await editorReadGate;
    else if (options.has("initial-group")) await new Promise(resolve => window.setTimeout(resolve, 500));
    value = state();
  } else if (path.endsWith("/canvas/items") && method === "GET") value = { items };
  else if (path.endsWith("/canvas/connections") && method === "GET") value = { items: connections };
  else if (path.endsWith("/canvas/connections") && method === "POST") {
    const request = JSON.parse(String(init?.body)) as CreateCanvasConnectionRequest;
    const before = mediaDraft(request.targetCanvasItemId);
    if (request.relationType === "PROMPT_INPUT") {
      const connection: ProjectSnapshot["connections"][number] = {
        id: createClientId(),
        projectId,
        sourceCanvasItemId: request.sourceCanvasItemId,
        targetCanvasItemId: request.targetCanvasItemId,
        sourceArtifactVersionId: request.sourceVersionId,
        relationType: "PROMPT_INPUT",
        version: 0,
        createdAt: new Date().toISOString(),
        updatedAt: now,
      };
      connections.push(connection);
      sessionStorage.setItem(
        "synthetic-prompt-links",
        JSON.stringify({ items, connections, drafts: [...mediaDrafts.values()] }),
      );
      return Response.json({ connection, draft: null }, { status: 201 });
    }
    const model = mediaSettings.connections[0]!.capabilities.find(candidate => candidate.id === before.capabilityId);
    if (!model || model.maxReferenceImages < 1) return problem(400, "Synthetic text-only model rejects image inputs");
    if (before.version !== request.expectedTargetDraftVersion) return problem(409, "Synthetic stale draft version");
    const connection: ProjectSnapshot["connections"][number] = {
      id: createClientId(),
      projectId,
      sourceCanvasItemId: request.sourceCanvasItemId,
      targetCanvasItemId: request.targetCanvasItemId,
      sourceArtifactVersionId: request.sourceVersionId,
      relationType: request.relationType,
      version: 0,
      createdAt: now,
      updatedAt: now,
    };
    const draft: MediaDraft = {
      ...before,
      version: before.version + 1,
      mediaInputs: [
        {
          versionId: request.sourceVersionId,
          artifactId: items.find(item => item.id === request.sourceCanvasItemId)!.subjectId,
          role: "REFERENCE",
          order: 0,
          color: "#67C7F3",
          sources: [{ id: createClientId(), type: "CONNECTION", connectionId: connection.id }],
        },
      ],
    };
    mediaDrafts.set(draft.canvasItemId, draft);
    connections.push(connection);
    value = { connection, draft };
  } else if (options.has("prompt-links") && path.endsWith("/disconnect") && method === "POST") {
    const id = path.split("/").at(-2)!;
    const index = connections.findIndex(edge => edge.id === id);
    const [connection] = connections.splice(index, 1);
    value = { connection, draft: null };
  } else if (options.has("task-motion") && /\/(run|text-generations)$/.test(path) && method === "GET") {
    const item = path.endsWith("/run")
      ? items.find(item => item.id === url.searchParams.get("canvasItemId"))
      : items.find(item => item.subjectId === path.split("/").at(-2));
    const status = item && taskStatuses.get(item.id);
    const kind = item?.artifact.kind;
    value =
      item && status && (kind === "TEXT" || kind === "IMAGE" || kind === "VIDEO" || kind === "AUDIO")
        ? ([
            {
              id: `${item.id}-task`,
              projectId,
              runId: null,
              stepKey: "synthetic-task-motion",
              kind: `${kind}_GENERATION`,
              status,
              cancelRequested: false,
              input: {},
              attemptNo: 1,
              nextActionAt: now,
              version: 0,
              createdAt: now,
              updatedAt: now,
            },
          ] satisfies Task[])
        : [];
  } else if (options.has("prompt-links") && path.endsWith("/run") && method === "POST") {
    const body = JSON.parse(String(init?.body)) as { canvasItemId: string };
    generationRequests.push({ artifactId: path.split("/").at(-2)!, body });
    value = {
      id: createClientId(),
      projectId,
      runId: null,
      stepKey: "synthetic-run",
      kind: "IMAGE_GENERATION",
      status: "READY",
      input: {},
      cancelRequested: false,
      providerRequestId: null,
      attemptNo: 1,
      nextActionAt: now,
      version: 0,
      createdAt: now,
      updatedAt: now,
    };
  } else if (path.endsWith("/canvas/edits") && method === "POST") {
    const request = JSON.parse(String(init?.body)) as CanvasEditRequest;
    edits.push(copy(request));
    if (editGate) await editGate;
    value = persistEdit(request);
  } else if (/\/canvas\/edits\/[^/]+\/replay$/.test(path) && method === "POST") {
    const request = JSON.parse(String(init?.body)) as CanvasEditReplayRequest;
    replays.push(copy(request));
    value = replay(path.split("/").at(-2)!, request);
  } else if (path.endsWith("/artifacts") && method === "POST") {
    const request = JSON.parse(String(init?.body)) as CreateArtifactRequest;
    const id = createClientId();
    const version: Artifact["resourceDefaultVersion"] = request.content
      ? {
          id: createClientId(),
          versionNo: 1,
          schemaVersion: 1,
          content: request.content,
          inputReferences: [],
          createdByKind: "USER",
          runId: null,
          createdAt: now,
        }
      : null;
    const artifact: Artifact = {
      id,
      projectId,
      kind: request.kind,
      title: request.title ?? "Synthetic new node",
      version: 0,
      resourceDefaultVersion: version,
      resourceDefaultVersionId: version?.id ?? null,
      createdAt: now,
      updatedAt: now,
    };
    createdArtifacts.set(id, artifact);
    value = artifact;
  } else if (path.endsWith("/canvas/commands") && method === "POST") {
    const request = JSON.parse(String(init?.body)) as { commands: CanvasCommand[] };
    for (const command of request.commands) {
      if (command.type === "REMOVE") {
        const item = items.find(candidate => candidate.id === command.itemId);
        if (!item || item.version !== command.expectedVersion) return problem(409, "Synthetic stale removal");
        removals.push(copy(command));
        items = items.filter(candidate => candidate.id !== command.itemId);
        for (let index = connections.length - 1; index >= 0; index--) {
          const connection = connections[index]!;
          if (connection.sourceCanvasItemId === command.itemId || connection.targetCanvasItemId === command.itemId)
            connections.splice(index, 1);
        }
        continue;
      }
      if (command.type !== "PLACE_ARTIFACT") return problem(400, "Unsupported synthetic placement");
      placements.push(copy(command));
      const artifact = createdArtifacts.get(command.artifactId);
      if (!artifact) return problem(404, "Missing synthetic artifact");
      if (!items.some(item => item.id === command.itemId))
        items.push({
          id: command.itemId,
          subjectType: "ARTIFACT",
          subjectId: artifact.id,
          title: artifact.title,
          artifact,
          x: command.x,
          y: command.y,
          width: command.width,
          height: command.height,
          zIndex: command.zIndex,
          groupId: command.groupId ?? null,
          locked: false,
          version: 0,
          selectedVersionId: artifact.resourceDefaultVersionId,
          selectedVersion: artifact.resourceDefaultVersion,
        });
    }
    if (nextPlacementFailure !== null) {
      const status = nextPlacementFailure;
      nextPlacementFailure = null;
      return problem(status, "Synthetic lost placement response");
    }
    value = { items };
  } else if (/\/artifacts\/[^/]+\/revisions$/.test(path) && method === "POST") {
    const artifactId = path.split("/").at(-2)!;
    const request = JSON.parse(String(init?.body)) as ReviseArtifactRequest;
    textSaves.push({ artifactId, request });
    const item = items.find(candidate => candidate.artifact.id === artifactId);
    if (nextTextFailure !== null) {
      const status = nextTextFailure;
      nextTextFailure = null;
      return problem(status, "Synthetic text save failure retains draft");
    }
    if (!item || item.artifact.version !== request.expectedVersion)
      return problem(409, "Synthetic text version conflict");
    const version: NonNullable<Artifact["resourceDefaultVersion"]> = {
      id: createClientId(),
      versionNo: (item.artifact.resourceDefaultVersion?.versionNo ?? 0) + 1,
      schemaVersion: 1,
      content: request.content,
      inputReferences: [],
      createdByKind: "USER",
      runId: null,
      createdAt: now,
    };
    item.artifact = {
      ...item.artifact,
      title: request.title ?? item.artifact.title,
      version: item.artifact.version + 1,
      resourceDefaultVersionId: version.id,
      resourceDefaultVersion: version,
    };
    item.selectedVersion = version;
    item.selectedVersionId = version.id;
    value = item.artifact;
  } else if (/\/artifacts\/[^/]+$/.test(path) && method === "GET")
    value = items.find(item => item.artifact.id === path.split("/").at(-1))?.artifact;
  else if (path.endsWith("/artifacts") && method === "GET")
    value = { items: [...items.map(item => item.artifact), ...referenceAssets] };
  else if (path.endsWith("/versions") && method === "GET")
    value = {
      items: [
        items.find(item => item.artifact.id === path.split("/").at(-2))?.artifact.resourceDefaultVersion ??
          referenceAssets.find(item => item.id === path.split("/").at(-2))?.resourceDefaultVersion,
      ].filter(Boolean),
    };
  else if (path.endsWith("/characters") && method === "GET") value = { characters: [], bindings: [] };
  else if (withDirector && path.endsWith("/conversations") && method === "GET")
    value = { items: [], currentConversationId: null, nextCursor: null };
  else if (withDirector && path.endsWith("/skill-binding") && method === "GET")
    value = { agentId: syntheticDirector.id, agentVersion: 0, skills: [] };
  else if (path.endsWith("/media-draft") && method === "GET") value = mediaDraft(path.split("/").at(-2)!);
  else if (path.endsWith("/media-draft") && method === "PUT") {
    const body = JSON.parse(String(init?.body)) as SaveMediaDraftRequest;
    const before = mediaDraft(path.split("/").at(-2)!);
    if (body.expectedVersion !== before.version) return problem(409, "Synthetic stale draft save");
    draftSaves.push(copy(body));
    const draft: MediaDraft = {
      ...before,
      ...body,
      version: before.version + 1,
      mediaInputs: body.mediaInputs.map((input, order) => ({
        ...input,
        order,
        artifactId:
          before.mediaInputs.find(existing => existing.versionId === input.versionId)?.artifactId ??
          referenceAssets.find(asset => asset.resourceDefaultVersionId === input.versionId)?.id ??
          "synthetic-source",
        sources: before.mediaInputs.find(existing => existing.versionId === input.versionId)?.sources ?? [],
      })),
    };
    mediaDrafts.set(draft.canvasItemId, draft);
    value = draft;
  } else if (path.endsWith("/media-versions") && method === "GET") value = { items: [] };
  else if (path.endsWith("/assets/synthetic-image") && method === "GET")
    value = { id: "synthetic-image", width: 330, height: 240 };
  else if (
    options.has("studio") &&
    method === "GET" &&
    [
      "/api/v1/media-styles",
      "/api/v1/media-templates",
      "/api/v1/media-templates/third-party/sources",
      "/api/v1/skills",
    ].includes(path)
  )
    value = path.endsWith("/media-styles") ? [] : { items: [], nextCursor: null, total: 0 };
  else if (options.has("studio") && method === "GET" && path.endsWith("/video-prompt-optimizations")) value = [];
  else if (path.endsWith("/settings/llm")) value = { configured: false, version: 0 };
  else if (path.endsWith("/settings/diagnostics")) value = { llmMode: "MOCK" };
  else if (path.endsWith("/settings/media-connections"))
    value =
      options.has("prompt-links") ||
      options.has("connection-drop") ||
      options.has("studio") ||
      options.has("editor-close") ||
      options.has("empty-creation")
        ? mediaSettings
        : { connections: [], defaults: [] };
  else if (path.endsWith("/settings/media-functions")) value = [];
  else if (
    method === "GET" &&
    /\/(text-generations|run|tasks|exports|export-proposals|usage|media-approvals)$/.test(path)
  )
    value = [];
  else {
    unexpected.push(`${method} ${path}`);
    throw new Error(`Unsupported synthetic canvas request: ${method} ${path}`);
  }
  if (options.has("prompt-links") && method !== "GET") {
    sessionStorage.setItem(
      "synthetic-prompt-links",
      JSON.stringify({ items, connections, drafts: [...mediaDrafts.values()] }),
    );
  }
  return value instanceof Response ? value : Response.json(value);
};
const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
const fixtureRoot = createRoot(document.getElementById("root")!);
const workspace = (
  <MemoryRouter initialEntries={[`/projects/${projectId}`]}>
    <Routes>
      <Route path="/projects/:projectId" element={<ProjectWorkspacePage />} />
    </Routes>
  </MemoryRouter>
);
fixtureRoot.render(
  <QueryClientProvider client={client}>
    {options.has("editor-close") ? (
      <ReactFlowProvider>
        <ViewportDiagnostics />
        {workspace}
      </ReactFlowProvider>
    ) : (
      workspace
    )}
  </QueryClientProvider>,
);
if (import.meta.hot)
  import.meta.hot.dispose(() => {
    fixtureRoot.unmount();
    window.fetch = originalFetch;
  });
