import { cn } from "cn";
import { ActivityIndicator } from "@/shared/ui/ActivityIndicator";
import { LoadingState } from "@/shared/ui/LoadingState";
import { createClientId } from "../../shared/lib/clientId";
import {
  CharacterCanvasCard,
  CharacterNodeEditor,
  CharacterNodePlacementDialog,
  CHARACTER_DRAG_TYPE,
} from "./CharacterCanvasCard";
import { useCharacterNodeRecovery } from "./characterNodeRecovery";
import { CharacterConnectionDialog } from "./CharacterConnectionDialog";
import {
  characterConnectionForEdge,
  characterConnectionForGesture,
  projectCharacterRelations,
} from "./characterCanvas";
import { disconnectCharacterNode, type CharacterConnection } from "../../shared/api/characterNodes";
import { VideoEditDialog } from "./VideoEditDialog";
import {
  AlignLeftSimple,
  ArrowClockwise,
  ArrowCounterClockwise,
  ArrowLeft,
  BoundingBox,
  CaretDown,
  CopySimple,
  CheckCircle,
  Cube,
  DownloadSimple,
  FolderSimple,
  ImageSquare,
  Info,
  MusicNotes,
  SelectionAll,
  Sparkle,
  TextT,
  UserPlus,
  Users,
  VideoCamera,
  WarningCircle,
  X,
  type Icon,
} from "@/shared/ui/icons";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  NodeResizer,
  NodeToolbar,
  Position,
  ReactFlow,
  SelectionMode,
  type Connection,
  type ConnectionLineComponentProps,
  type Edge,
  type EdgeChange,
  type Node,
  type NodeChange,
  type NodeProps,
  type ReactFlowInstance,
  type ResizeParams,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import "./WorkspaceStudio.css";
import {
  memo,
  type ReactNode,
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Link, Navigate, useParams, useLocation } from "react-router";
import {
  HTTP_STATUS,
  ApiError,
  ensureProjectDirector,
  createArtifact,
  createCanvasConnection,
  disconnectCanvasConnection,
  getCurrentUser,
  getMediaDraft,
  getProject,
  getProjectSnapshot,
  listCanvasConnections,
  listCanvasItems,
  saveMediaDraft,
  projectExportManifestUrl,
  updateAgent,
  uploadAudioAsset,
  uploadImageAsset,
  uploadVideoAsset,
  type Agent,
  type Artifact,
  type Canvas,
  type CanvasConnection,
  type CanvasItem,
  type ProjectSnapshot,
} from "../../shared/api/client";
import { isAudioFile, isVideoFile, MEDIA_FILE_ACCEPT } from "../../shared/mediaFiles";
import { t, useLocale } from "../../shared/i18n";
import { Button } from "../../shared/ui/primitives/button";
import { TooltipProvider } from "../../shared/ui/primitives/tooltip";
import { Command, CommandGroup, CommandItem, CommandList } from "../../shared/ui/primitives/command";
import { Separator } from "../../shared/ui/primitives/separator";
import { Empty, EmptyContent, EmptyHeader, EmptyMedia, EmptyTitle } from "../../shared/ui/primitives/empty";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../../shared/ui/primitives/tabs";
import { ProjectResourceBrowser } from "./ProjectResourceBrowser";
import { LibraryCanvasPicker } from "../library/LibraryCanvasPicker";
import { AgentChatDock } from "./AgentChatDock";
import type { AgentChatRunRequest } from "./AgentChatPanel";
import { CanvasErrorNotice } from "./CanvasErrorNotice";
import { CanvasDotBackground } from "./CanvasDotBackground";
import { EditorScrollContext } from "./useEditorScroll";
import { CanvasEditorOverlay } from "./CanvasEditorOverlay";
import { calculateCanvasEditorViewport, canvasFocusArea, centeredToolbarInset } from "./canvasEditorViewport";
import { CanvasHandle } from "./CanvasHandle";
import { CanvasPaneMenu } from "./CanvasPaneMenu";
import { CanvasConnectionPreview, CanvasRelationEdge } from "./CanvasRelationEdge";
import { CanvasSettingsMenu } from "./CanvasSettingsMenu";
import { CanvasSelectionCheckbox } from "./CanvasSelectionCheckbox";
import { CanvasToolMenu, ToolHint } from "./CanvasToolMenu";
import { CanvasViewportControls } from "./CanvasViewportControls";
import { CanvasNodeSearch } from "./CanvasNodeSearch";
import { useCanvasViewportMotion } from "./useCanvasViewportMotion";
import { ContentCanvasCard } from "./ContentCanvasCard";
import { MediaCanvasCard } from "./MediaCanvasCard";
import { StoryboardWorkbench } from "./StoryboardWorkbench";
import { DirectorWorkbench } from "./DirectorWorkbench";
import { MediaDraftEditor } from "./MediaDraftEditor";
import { TextGenerationEditor } from "./TextGenerationEditor";
import { displayCanvasRelations } from "./canvasEdgeDisplay";
import { CANVAS_POINTER_THRESHOLD, useCanvasDragOrigin, useCanvasInteraction } from "./canvasInteraction";
import { arrangeCanvas, CANVAS_ARRANGE_GAP } from "./arrangeCanvas";
import {
  canvasConnectionForEdge,
  isCanvasConnectionValid,
  mediaInputConnection,
  canvasInputSource,
  promptInputConnection,
  projectCanvasRelations,
} from "./canvasRelations";
import { CANVAS_SELECTION_MODE, useCanvasStore, type LayoutDraft } from "./canvasStore";
import { CANVAS_MAX_SIZE, imageDraftAspectRatio, imageNodeResizeBounds, projectImageNodeSize } from "./imageNodeLayout";
import {
  AUDIO_CARD_HEIGHT,
  AUDIO_CARD_WIDTH,
  prepareMediaNode,
  VISUAL_MEDIA_CARD_HEIGHT,
  VISUAL_MEDIA_CARD_WIDTH,
  type PreparedMediaNode,
} from "./mediaNodeActions";
import { subscribeProjectEvents, type EventSyncStatus } from "./projectEvents";
import { projectCacheCallbacks } from "./projectCache";
import { useCanvasDisplayPreferences } from "./useCanvasDisplayPreferences";
import { useMediaNodeRatios } from "./useMediaNodeRatios";
import { useCanvasLayoutSave } from "./useCanvasLayoutSave";
import { saveCanvasCommands } from "./canvasAcknowledgement";
import { CharacterManagerDialog } from "../characters/CharacterManagerDialog";
import { characterBindingStale, characterQueryOptions } from "../characters/characterQueries";
import { Badge } from "../../shared/ui/primitives/badge";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../../shared/ui/primitives/dropdown-menu";
import { canvasCardsOverlap, canvasCaptionLayers, nextCanvasZIndex, useCanvasStack } from "./canvasStack";
import { CanvasOverlapMenu } from "./CanvasOverlapMenu";
import { CanvasGroupNode, type CanvasGroupFlowNode } from "./CanvasGroupNode";
import { CanvasGroupRenameDialog } from "./CanvasGroupActions";
import {
  canvasGroupCreationPoint,
  canvasGroupDropTarget,
  canvasGroupIdFromNodeId,
  canvasGroupNodeId,
  remapCollapsedCanvasEdges,
  type CanvasGroupMemberLayout,
  type CanvasGroupProjection,
} from "./canvasGroups";
import { hasOpenCanvasEditingOverlay, resolveCanvasEditingShortcut } from "./canvasEditingShortcuts";
import { CanvasEditingContext, canvasItemPresentation } from "./useCanvasEditing";
import { CANVAS_EDIT_ITEM_LIMIT, useCanvasOrganization } from "./useCanvasOrganization";
import { connectedMediaModel, type ConnectedMediaModel } from "./connectedMediaModel";
import { initialMediaAspectRatio, mediaDraftCapabilities } from "./mediaDraftCapability";
import { mediaSettingsQueryOptions } from "./mediaDisplay";
import { fieldsFromMediaDraft } from "./useMediaDraftSession";

type LayoutPatch = Pick<ResizeParams, "x" | "y" | "width" | "height"> & { groupId?: string | null };
type CreationKind = "TEXT" | "IMAGE" | "VIDEO" | "AUDIO";
type CreationPoint = { x: number; y: number; groupId?: string };
type UploadIntent = {
  file: File;
  point: CreationPoint;
  title: string;
  createKey: string;
  itemId: string;
  zIndex: number;
  assetId?: string;
  artifactId?: string;
};
type ConnectionSource = NonNullable<ReturnType<typeof canvasInputSource>>;
type CreationMenu = {
  x: number;
  y: number;
  point: CreationPoint;
  centerAtPoint: boolean;
  fromRail: boolean;
  /** undefined is ordinary creation; null is a gesture without a usable media result. */
  connectionSource?: ConnectionSource | null;
};
/** Card under the pointer during a connection gesture; the drop lands on the card, not on an exact port. */
type ConnectionTarget = { itemId: string; targetHandle: "artifact-input"; valid: boolean };
const EDITOR_NODE_GAP = 16;
// Keep the letters under the pointer for the second press of a native double-click.
const TEXT_BODY_FOCUS_DELAY = 230;
const CANVAS_MIN_ZOOM = 0.25;
const EDITOR_VIEWPORT_MARGIN = 16;
// A fresh media editor initially measures only the loading message. Reserve
// the two-line composer footprint before the draft and model catalog arrive.
const MEDIA_EDITOR_BASE_HEIGHT = 137;
const MAX_ARTIFACT_TITLE_LENGTH = 160;
const CREATION_MENU_WIDTH = 208;
/** Match the menu's title, rows, gaps and padding in styles.css so edge clamping stays accurate. */
const CREATION_MENU_HEIGHT = 218;
const CREATION_MENU_MARGIN = 12;
const DEFAULT_ARTIFACT_CARD_SIZES: Record<Artifact["kind"], { width: number; height: number }> = {
  TEXT: { width: 420, height: 270 },
  IMAGE: { width: VISUAL_MEDIA_CARD_WIDTH, height: VISUAL_MEDIA_CARD_HEIGHT },
  VIDEO: { width: VISUAL_MEDIA_CARD_WIDTH, height: VISUAL_MEDIA_CARD_HEIGHT },
  AUDIO: { width: AUDIO_CARD_WIDTH, height: AUDIO_CARD_HEIGHT },
};
const DEFAULT_TEXT_CARD_TITLE = "canvas.text.defaultTitle";
const DEFAULT_CANVAS_ORIGIN = 80;
const AUDIO_RESULT_CARD_HEIGHT = 160;
// Existing 240px audio placeholders and the current default both become a compact player after selection.
const AUDIO_PLACEHOLDER_HEIGHTS = new Set([240, AUDIO_CARD_HEIGHT]);
const MIN_ARTIFACT_CARD_SIZE = 120;
/** Drop tolerance around a hidden target handle, in flow units: it keeps the same feel on screen at any zoom. */
const CANVAS_CONNECTION_RADIUS = 80;
const ARTIFACT_LABELS: Record<Artifact["kind"], string> = {
  get TEXT() {
    return t("common.text");
  },
  get IMAGE() {
    return t("common.image");
  },
  get VIDEO() {
    return t("common.video");
  },
  get AUDIO() {
    return t("common.audio");
  },
};

// The base projection must ignore live drafts so only the moving nodes change per sample.
function projectedCardSize(item: CanvasItem, ratio?: number, draft?: LayoutDraft, patch?: Partial<LayoutPatch>) {
  const height = patch?.height ?? draft?.height;
  const compactAudio =
    item.artifact?.kind === "AUDIO" && item.selectedVersion && AUDIO_PLACEHOLDER_HEIGHTS.has(item.height);
  return projectImageNodeSize(
    {
      width: patch?.width ?? draft?.width ?? item.width,
      height: height ?? (compactAudio ? AUDIO_RESULT_CARD_HEIGHT : item.height),
    },
    ratio,
  );
}

// Toolbar and empty-canvas actions center the final frame. Pointer and group actions anchor its top left.
function creationOrigin(point: CreationPoint, size: { width: number; height: number }, centerAtPoint: boolean) {
  return centerAtPoint ? { ...point, x: point.x - size.width / 2, y: point.y - size.height / 2 } : point;
}

function focusArtifactEditor() {
  document
    .querySelector<HTMLElement>(
      ".workspace-media-editor [data-content-editor-focus], .workspace-media-editor .media-draft-prompt",
    )
    ?.focus();
}
const CREATION_KINDS: ReadonlyArray<{ kind: CreationKind; label: string; icon: Icon }> = [
  {
    kind: "TEXT",
    get label() {
      return t("common.text");
    },
    icon: TextT,
  },
  {
    kind: "IMAGE",
    get label() {
      return t("common.image");
    },
    icon: ImageSquare,
  },
  {
    kind: "AUDIO",
    get label() {
      return t("common.audio");
    },
    icon: MusicNotes,
  },
  {
    kind: "VIDEO",
    get label() {
      return t("common.video");
    },
    icon: VideoCamera,
  },
];

type CanvasNodeData = {
  item: CanvasItem;
  projectId: string;
  onResizeEnd: (itemId: string, layout: LayoutPatch) => void;
  onRemove: (item: CanvasItem) => void;
  onToggleLocked: (item: CanvasItem) => void;
  onActiveBodyChange: (id: string | null) => void;
  onPendingBodyChange: (id: string, pending: boolean) => void;
  onDuplicate: (item: CanvasItem) => void;
  onMakeMV: (item: CanvasItem) => void;
  onComposeVideo: (item: CanvasItem) => void;
  onEditVideo: (item: CanvasItem) => void;
  compositionDisabledReason: string | null;
  mediaAspectRatio: number | undefined;
  dragging: boolean;
  toolbarVisible: boolean;
  resizable: boolean;
  overlapAction?: ReactNode;
  multiSelecting: boolean;
  onToggleSelection: (itemId: string) => void;
  /** Connection gesture feedback: this card is under the pointer and will accept, or reject, the line. */
  connectionTarget: "valid" | "invalid" | null;
  onEditCharacter: (item: CanvasItem) => void;
  onPreviewCharacterTarget: (targetId: string) => void;
  onConnectCharacterTarget: (sourceId: string, targetId: string) => void;
  characterReadOnly: boolean;
  characterLabel: string | null;
  characterNeedsReview: boolean;
};

type CanvasNode = Node<CanvasNodeData, "canvasCard">;
type WorkspaceNode = CanvasNode | CanvasGroupFlowNode;
const edgeTypes = { canvasRelation: CanvasRelationEdge };

/** Safe client-side validation message for unsupported canvas connection gestures. */
class CanvasConnectionError extends Error {}

/** React Flow workspace whose nodes are projections of query data plus transient layout drafts. */
export function ProjectWorkspacePage() {
  useLocale();
  const { projectId } = useParams();
  if (!projectId) return <Navigate to="/projects" replace />;
  return <ProjectWorkspace key={projectId} projectId={projectId} />;
}

function ProjectWorkspace({ projectId }: { projectId: string }) {
  const tryLocation = useLocation();
  const focusedTrySkill = useRef<string | null>(null);
  useLocale();
  const queryClient = useQueryClient();
  // Match the workspace's existing read-only breakpoint, including open dialogs.
  const [characterNarrow, setCharacterNarrow] = useState(
    () => window.matchMedia?.("(max-width: 1023px)").matches ?? false,
  );
  useEffect(() => {
    const media = window.matchMedia?.("(max-width: 1023px)");
    if (!media) return;
    const update = () => setCharacterNarrow(media.matches);
    media.addEventListener?.("change", update);
    return () => media.removeEventListener?.("change", update);
  }, []);
  const uploadInput = useRef<HTMLInputElement>(null);
  const uploadPoint = useRef<CreationPoint | null>(null);
  const uploadProgress = useRef<UploadIntent | null>(null);
  const textProgress = useRef<{
    fingerprint: string;
    createKey: string;
    itemId: string;
    zIndex: number;
    title: string;
    artifactId?: string;
  } | null>(null);
  const [eventStatus, setEventStatus] = useState<EventSyncStatus>("connecting");
  const flow = useRef<ReactFlowInstance<WorkspaceNode> | null>(null);
  const [flowReady, setFlowReady] = useState(false);
  const initialViewportSet = useRef(false);
  const groupDragOrigins = useRef(
    new Map<string, { x: number; y: number; members: { id: string; x: number; y: number }[] }>(),
  );
  const [editorOffsets] = useState(() => new Map<string, number>());
  const editorFocusFrame = useRef<number | null>(null);
  const bodyFocusTimer = useRef<number | null>(null);
  const boxSelectionActive = useRef(false);
  const keyboardDeletionPending = useRef(false);
  const canvasElement = useRef<HTMLElement>(null);
  const currentUser = useQuery({ queryKey: ["auth", "me"], queryFn: getCurrentUser, retry: false });
  const displaySettings = useCanvasDisplayPreferences(currentUser.data?.id, projectId);
  const preferences = displaySettings.preferences;
  const viewportMotion = useCanvasViewportMotion(flow, canvasElement, preferences.smoothNavigation);
  const cancelPendingFocus = useCallback(() => {
    if (bodyFocusTimer.current !== null) window.clearTimeout(bodyFocusTimer.current);
    bodyFocusTimer.current = null;
    if (editorFocusFrame.current !== null) window.cancelAnimationFrame(editorFocusFrame.current);
    editorFocusFrame.current = null;
  }, []);
  const cancelCameraMotion = useCallback(() => {
    cancelPendingFocus();
    viewportMotion.cancel();
  }, [cancelPendingFocus, viewportMotion]);
  useEffect(() => cancelPendingFocus, [cancelPendingFocus]);
  const focusNodeForEditing = useCallback(
    (node: CanvasNode, requestedZoom?: number) => {
      cancelPendingFocus();
      const instance = flow.current;
      if (!instance) return;
      const width = node.measured?.width ?? node.initialWidth ?? 0;
      const height = node.measured?.height ?? node.initialHeight ?? 0;
      const centerX = node.position.x + width / 2;
      const centerY = node.position.y + height / 2;
      const currentZoom = requestedZoom ?? instance.getZoom();
      // Measure the mounted toolbar before placing any node in the upper canvas.
      // Text also reserves its measured editor; media focus keeps the user's zoom.
      editorFocusFrame.current = window.requestAnimationFrame(() => {
        editorFocusFrame.current = null;
        const selection = useCanvasStore.getState();
        if (
          selection.selectionMode !== CANVAS_SELECTION_MODE.SINGLE ||
          selection.selectedIds.length !== 1 ||
          selection.selectedIds[0] !== node.id
        )
          return;
        const canvas = canvasElement.current?.querySelector(".react-flow");
        const bounds = canvas?.getBoundingClientRect();
        const textFocus = requestedZoom === undefined && node.data.item.artifact?.kind === "TEXT";
        const editor = canvas?.querySelector<HTMLElement>(".workspace-media-editor .media-draft-editor");
        const measuredHeight = editor?.scrollHeight
          ? editor.scrollHeight + editor.offsetHeight - editor.clientHeight
          : 0;
        const anchor = [...(canvas?.querySelectorAll<HTMLElement>(".react-flow__node") ?? [])].find(
          element => element.dataset.id === node.id,
        );
        const actions = [...(canvas?.querySelectorAll<HTMLElement>(".artifact-actions-toolbar") ?? [])].find(
          element => element.dataset.id === node.id,
        );
        if (!bounds?.width || !bounds.height || !anchor) {
          viewportMotion.center(centerX, centerY, currentZoom);
          return;
        }
        const toolbar = actions?.getBoundingClientRect();
        const director = canvasElement.current?.querySelector(".agent-chat-dock-panel:not([hidden])");
        const area = director
          ? canvasFocusArea(
              bounds,
              canvasElement.current?.querySelector(".workspace-tool-rail")?.getBoundingClientRect().right ??
                bounds.left,
              director.getBoundingClientRect().left,
              Math.max(
                width * currentZoom,
                toolbar?.width ?? 0,
                canvas?.querySelector(".workspace-media-editor")?.getBoundingClientRect().width ?? 0,
              ),
              EDITOR_VIEWPORT_MARGIN,
            )
          : bounds;
        const panels = canvasElement.current
          ?.closest(".workspace-shell")
          ?.querySelectorAll(".workspace-header-identity, .workspace-header-actions, .workspace-header-notices");
        const headerInset = centeredToolbarInset(
          area,
          toolbar?.width ?? 0,
          Array.from(panels ?? [], panel => panel.getBoundingClientRect()),
        );
        const target = calculateCanvasEditorViewport({
          canvas: bounds,
          nodeSize: { width, height },
          // Only ordinary text focus may reduce zoom. An explicit zoom request
          // keeps its scale, even when the top of a tall card leaves the viewport.
          currentZoom,
          minZoom: textFocus && measuredHeight ? CANVAS_MIN_ZOOM : currentZoom,
          editorHeight: textFocus ? measuredHeight : 0,
          reserveEditor: textFocus || !node.data.item.artifact ? 0 : Math.max(MEDIA_EDITOR_BASE_HEIGHT, measuredHeight),
          editorGap: EDITOR_NODE_GAP,
          topToolbarSpace: toolbar ? headerInset + Math.max(0, anchor.getBoundingClientRect().top - toolbar.top) : 0,
          margin: EDITOR_VIEWPORT_MARGIN,
        });
        const offsetX = (bounds.left + bounds.width / 2 - (area.left + area.width / 2)) / target.zoom;
        viewportMotion.center(
          centerX + offsetX,
          centerY + target.centerOffsetY,
          target.zoom,
          requestedZoom === undefined ? "focus" : "zoom",
        );
      });
    },
    [viewportMotion, cancelPendingFocus],
  );
  const { tool, setTool, spaceHeld, selecting } = useCanvasInteraction();
  const creationMenuElement = useRef<HTMLDivElement>(null);
  const creationMenuReturnFocus = useRef<HTMLElement | null>(null);
  const [creationMenu, setCreationMenu] = useState<CreationMenu | null>(null);
  const [paneMenu, setPaneMenu] = useState<Pick<CreationMenu, "x" | "y" | "point"> | null>(null);
  const [directorItem, setDirectorItem] = useState<CanvasItem | null>(null);
  const [storyboardOpen, setStoryboardOpen] = useState(false);
  const [resourcesOpen, setResourcesOpen] = useState(false);
  const [charactersOpen, setCharactersOpen] = useState(false);
  const pendingCharacterPlacement = useCharacterNodeRecovery(state => state.placements[projectId]);
  const pendingCharacterOperations = useCharacterNodeRecovery(state => state.pending);
  const projectCharacterRecoveries = Object.entries(pendingCharacterOperations).filter(([key]) =>
    key.startsWith(`${projectId}:`),
  );
  const [characterPlacement, setCharacterPlacement] = useState<{ point: CreationPoint; profileId?: string } | null>(
    null,
  );
  const [characterEditorId, setCharacterEditorId] = useState<string | null>(null);
  const [characterConnection, setCharacterConnection] = useState<{
    sourceId?: string;
    targetId: string;
    key: string;
  } | null>(null);
  const [characterNotice, setCharacterNotice] = useState(false);
  const characters = useQuery(characterQueryOptions(projectId));
  const bindingsByItem = useMemo(
    () => new Map(characters.data?.bindings.map(binding => [binding.canvasItemId, binding]) ?? []),
    [characters.data],
  );
  const [agentChatOpen, setAgentChatOpen] = useState(false);
  const [videoEditIds, setVideoEditIds] = useState<string[] | null>(null);
  const [agentRunRequest, setAgentRunRequest] = useState<AgentChatRunRequest | null>(null);
  const mediaProgress = useRef<{
    fingerprint: string;
    createKey: string;
    itemId: string;
    title: string;
    artifactId?: string;
    placement?: CreationPoint & { width: number; height: number; zIndex: number };
    initialModel?: ConnectedMediaModel;
  } | null>(null);
  const drafts = useCanvasStore(state => state.drafts);
  const [draggingIds, setDraggingIds] = useState<string[]>([]);
  const [groupDropTargetId, setGroupDropTargetId] = useState<string | null>(null);
  const dragGroupFrames = useRef<CanvasGroupProjection[]>([]);
  const saveState = useCanvasStore(state => state.saveState);
  const [activeBodyId, setActiveBodyId] = useState<string | null>(null);
  const pendingBodies = useRef(new Set<string>());
  const [blockedRemoval, setBlockedRemoval] = useState<{ id: string; error: Error } | null>(null);
  const onPendingBodyChange = useCallback((id: string, pending: boolean) => {
    if (pending) pendingBodies.current.add(id);
    else {
      pendingBodies.current.delete(id);
      setBlockedRemoval(current => (current?.id === id ? null : current));
    }
  }, []);
  const selectedIds = useCanvasStore(state => state.selectedIds);
  const selectionMode = useCanvasStore(state => state.selectionMode);
  const multiSelecting =
    selectionMode === CANVAS_SELECTION_MODE.MULTIPLE ||
    selectedIds.length > 1 ||
    selectedIds.some(id => canvasGroupIdFromNodeId(id) !== null);
  const updateDrafts = useCanvasStore(state => state.updateDrafts);
  const updateDraft = useCanvasStore(state => state.updateDraft);
  const clearDraft = useCanvasStore(state => state.clearDraft);
  const setSaveState = useCanvasStore(state => state.setSaveState);
  const setSaveError = (error: Error) =>
    setSaveState(error instanceof ApiError && error.status === HTTP_STATUS.CONFLICT ? "conflict" : "failed");
  const canvasMutationFeedback = {
    onMutate: () => setSaveState("saving"),
    onError: setSaveError,
  };
  const setSelectedIds = useCanvasStore(state => state.setSelectedIds);
  const snapshot = useQuery({
    queryKey: ["snapshot", projectId],
    queryFn: () => getProjectSnapshot(projectId),
    enabled: currentUser.isSuccess,
  });
  // Pin the SSE starting waterline once; subsequent snapshot updates must not reopen the stream.
  const initialEventSequence = useRef<number | null>(null);
  if (initialEventSequence.current === null && snapshot.data) {
    initialEventSequence.current = snapshot.data.snapshotSeq;
  }
  const project = useQuery({
    queryKey: ["projects", projectId],
    queryFn: () => getProject(projectId),
    // Seed missing projections only; preserve existing data and the snapshot's actual freshness.
    initialData: () => snapshot.data?.project,
    initialDataUpdatedAt: () => snapshot.dataUpdatedAt,
    enabled: snapshot.isSuccess,
  });
  const canvas = useQuery({
    queryKey: ["canvas", projectId],
    queryFn: () => listCanvasItems(projectId),
    initialData: () => snapshot.data?.canvas,
    initialDataUpdatedAt: () => snapshot.dataUpdatedAt,
    enabled: snapshot.isSuccess,
  });
  const canvasConnections = useQuery({
    queryKey: ["canvas-connections", projectId],
    queryFn: () => listCanvasConnections(projectId),
    initialData: () => (snapshot.data ? { items: snapshot.data.connections } : undefined),
    initialDataUpdatedAt: () => snapshot.dataUpdatedAt,
    enabled: snapshot.isSuccess,
  });
  const itemsById = useMemo(() => new Map(canvas.data?.items.map(item => [item.id, item])), [canvas.data?.items]);
  const { ranks, raise } = useCanvasStack(canvas.data?.items);
  const placementZIndex = useMemo(() => nextCanvasZIndex(canvas.data?.items), [canvas.data?.items]);
  const mediaRatios = useMediaNodeRatios(canvas.data?.items);
  const effectiveNodeSize = useCallback(
    (item: CanvasItem, patch?: Partial<LayoutPatch>) =>
      projectedCardSize(item, mediaRatios[item.id], useCanvasStore.getState().drafts[item.id], patch),
    [mediaRatios],
  );
  const organization = useCanvasOrganization({
    projectId,
    items: canvas.data?.items ?? [],
    enabled: snapshot.isSuccess,
    selectedIds,
    select: setSelectedIds,
    effectiveNodeSize,
  });
  const { editing } = organization;
  useEffect(() => {
    if (!canvas.isSuccess) return;
    const visible = new Set(canvas.data.items.map(item => item.id));
    organization.groups.forEach(group => visible.add(canvasGroupNodeId(group.id)));
    const current = useCanvasStore.getState();
    const retained = current.selectedIds.filter(id => visible.has(id));
    if (retained.length !== current.selectedIds.length) setSelectedIds(retained, current.selectionMode);
  }, [canvas.data, canvas.isSuccess, organization.groups, setSelectedIds]);

  useEffect(() => {
    if (initialEventSequence.current === null || typeof EventSource === "undefined") return;
    return subscribeProjectEvents(projectId, initialEventSequence.current, {
      ...projectCacheCallbacks(queryClient, projectId),
      onStatus: setEventStatus,
    });
  }, [projectId, queryClient, snapshot.isSuccess]);

  const saveLayout = useCanvasLayoutSave(projectId, effectiveNodeSize, editing.execute);
  const removeItem = useMutation({
    mutationFn: (item: CanvasItem) =>
      saveCanvasCommands(queryClient, projectId, [{ type: "REMOVE", itemId: item.id, expectedVersion: item.version }]),
    ...canvasMutationFeedback,
    onSuccess: (_, item) => {
      if (item.characterNode) setCharacterNotice(true);
      clearDraft(item.id);
      editing.clearHistory();
      setSaveState("saved");
    },
  });
  const duplicateMediaItem = useMutation({
    mutationFn: (item: CanvasItem) => organization.duplicateItems([item.id]),
  });
  const toggleLocked = useMutation({
    mutationFn: (item: CanvasItem) =>
      editing.execute({
        operation: "DISPLAY",
        itemChanges: [{ ...canvasItemPresentation(item), locked: !item.locked }],
      }),
  });
  const addTextCard = useMutation({
    mutationFn: async ({ point }: { point: CreationPoint }) => {
      const fingerprint = JSON.stringify({ projectId, point });
      if (textProgress.current?.fingerprint !== fingerprint) {
        textProgress.current = {
          fingerprint,
          createKey: createClientId(),
          itemId: createClientId(),
          zIndex: placementZIndex,
          title: t(DEFAULT_TEXT_CARD_TITLE),
        };
      }
      const pending = textProgress.current;
      if (!pending.artifactId) {
        const artifact = await createArtifact(
          projectId,
          {
            kind: "TEXT",
            title: pending.title,
            content: { format: "PLAIN_TEXT", text: "" },
          },
          pending.createKey,
        );
        pending.artifactId = artifact.id;
      }
      await saveCanvasCommands(queryClient, projectId, [
        {
          type: "PLACE_ARTIFACT",
          itemId: pending.itemId,
          artifactId: pending.artifactId,
          x: point.x,
          y: point.y,
          ...DEFAULT_ARTIFACT_CARD_SIZES.TEXT,
          zIndex: pending.zIndex,
          locked: false,
          groupId: point.groupId,
        },
      ]);
      return pending.itemId;
    },
    ...canvasMutationFeedback,
    onSuccess: itemId => {
      void queryClient.invalidateQueries({ queryKey: ["artifacts", projectId] });
      setSelectedIds([itemId]);
      textProgress.current = null;
      setSaveState("saved");
    },
  });
  // Freeze the file, placement and command identities before uploading. Explicit retries
  // continue from confirmed stages even if the user moves the viewport or opens another menu.
  const uploadMedia = useMutation({
    mutationFn: async (intent: UploadIntent) => {
      const audio = isAudioFile(intent.file);
      const video = isVideoFile(intent.file);
      const kind = audio ? "AUDIO" : video ? "VIDEO" : "IMAGE";
      if (!intent.assetId) {
        const asset = await (audio ? uploadAudioAsset : video ? uploadVideoAsset : uploadImageAsset)(
          projectId,
          intent.file,
        );
        intent.assetId = asset.id;
      }
      if (!intent.artifactId) {
        const artifact = await createArtifact(
          projectId,
          {
            kind,
            title: intent.title,
            content: { sourceType: "UPLOAD", assetId: intent.assetId },
          },
          intent.createKey,
        );
        intent.artifactId = artifact.id;
      }
      return saveCanvasCommands(queryClient, projectId, [
        {
          type: "PLACE_ARTIFACT",
          itemId: intent.itemId,
          artifactId: intent.artifactId,
          ...intent.point,
          ...DEFAULT_ARTIFACT_CARD_SIZES[kind],
          zIndex: intent.zIndex,
          locked: false,
        },
      ]);
    },
    ...canvasMutationFeedback,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["artifacts", projectId] });
      uploadProgress.current = null;
      setSaveState("saved");
    },
  });
  const addBlankMedia = useMutation({
    mutationFn: async ({
      kind,
      point,
      centerAtPoint = false,
      director = false,
      connectionSource,
    }: {
      kind: "IMAGE" | "VIDEO" | "AUDIO";
      point: CreationPoint;
      centerAtPoint?: boolean;
      director?: boolean;
      connectionSource?: ConnectionSource;
    }) => {
      const fingerprint = JSON.stringify({ projectId, kind, point, centerAtPoint, director, connectionSource });
      if (mediaProgress.current?.fingerprint !== fingerprint) {
        mediaProgress.current = {
          fingerprint,
          createKey: createClientId(),
          itemId: createClientId(),
          title: director ? t("director.title") : t("canvas.workspace.newMediaTitle", { "0": ARTIFACT_LABELS[kind] }),
        };
      }
      const pending = mediaProgress.current;
      if (!pending.placement) {
        let size = DEFAULT_ARTIFACT_CARD_SIZES[kind];
        if (connectionSource || (!director && kind !== "AUDIO")) {
          const settingsQuery = mediaSettingsQueryOptions();
          // Only a connected creation requires a verified compatible model.
          const settings = connectionSource
            ? await queryClient.fetchQuery(settingsQuery)
            : await queryClient
                .fetchQuery({ ...settingsQuery, retry: false })
                .catch(() => queryClient.getQueryData(settingsQuery.queryKey));
          if (connectionSource) {
            const source = queryClient
              .getQueryData<Canvas>(["canvas", projectId])
              ?.items.find(item => item.id === connectionSource.sourceCanvasItemId);
            const model = settings && source?.artifact && connectedMediaModel(settings, kind, source.artifact.kind);
            if (!model) throw new CanvasConnectionError(t("canvas.workspace.noCompatibleModel"));
            pending.initialModel = model;
          }
          const { chosenCapability } = mediaDraftCapabilities(settings, kind, pending.initialModel?.capabilityId);
          size = projectImageNodeSize(size, imageDraftAspectRatio(initialMediaAspectRatio(chosenCapability)));
        }
        // A lost placement acknowledgement must replay identical geometry even if model defaults change.
        pending.placement = {
          ...creationOrigin(point, size, centerAtPoint),
          ...size,
          zIndex: placementZIndex,
        };
      }
      if (!pending.artifactId) {
        const artifact = await createArtifact(
          projectId,
          { kind, title: pending.title, content: null },
          pending.createKey,
        );
        pending.artifactId = artifact.id;
      }
      const saved = await saveCanvasCommands(queryClient, projectId, [
        {
          type: "PLACE_ARTIFACT",
          itemId: pending.itemId,
          artifactId: pending.artifactId,
          ...pending.placement,
          locked: false,
        },
      ]);
      return { saved, itemId: pending.itemId, director, initialModel: pending.initialModel };
    },
    ...canvasMutationFeedback,
    onSuccess: ({ saved, itemId, director, initialModel }, { connectionSource }) => {
      void queryClient.invalidateQueries({ queryKey: ["artifacts", projectId] });
      if (!connectionSource) setSelectedIds([itemId]);
      if (director) setDirectorItem(saved.items.find(item => item.id === itemId) ?? null);
      mediaProgress.current = null;
      setSaveState("saved");
      // Placement is already confirmed. A failed connection retries only the relation,
      // while a failed placement keeps this frozen source in the creation variables.
      if (connectionSource)
        connectInput.mutate(
          {
            source: connectionSource.sourceCanvasItemId,
            sourceHandle: "artifact-output",
            target: itemId,
            targetHandle: "artifact-input",
            sourceVersionId: connectionSource.sourceVersionId,
            initialModel,
          },
          {
            // Open the editor after initialization so its autosave cannot race the model CAS.
            onSettled: () => setSelectedIds([itemId]),
          },
        );
    },
  });
  const mvProgress = useRef(new Map<string, PreparedMediaNode>());
  const makeMV = useMutation({
    mutationFn: async (source: CanvasItem) => {
      if (!source.selectedVersionId) throw new Error(t("canvas.workspace.audioResultRequired"));
      const progress = mvProgress.current.get(source.id) ?? {
        createKey: createClientId(),
        itemId: createClientId(),
      };
      mvProgress.current.set(source.id, progress);
      const prepared = await prepareMediaNode(
        projectId,
        source.id,
        "VIDEO",
        `${source.title} · MV`,
        {
          prompt: t("canvas.workspace.musicVideoPrompt"),
          parameters: { aspectRatio: "AUTO" },
          durationSeconds: 5,
          capabilityId: null,
          videoInputMode: "GENERAL_REFERENCE",
          mediaInputs: [{ versionId: source.selectedVersionId, role: "AUDIO_REFERENCE", color: "#67C7F3" }],
          mentions: [],
        },
        progress,
      );
      await queryClient.invalidateQueries({ queryKey: ["canvas", projectId] });
      return prepared;
    },
    onSuccess: (prepared, source) => {
      setSelectedIds([prepared.canvasItemId]);
      mvProgress.current.delete(source.id);
      setSaveState("saved");
    },
    onError: setSaveError,
  });
  // Agent identity and conversation memory belong to the project, independently of canvas placement.
  const director = snapshot.data?.director ?? null;
  function rememberDirector(agent: Agent) {
    queryClient.setQueryData<ProjectSnapshot>(["snapshot", projectId], previous =>
      previous
        ? {
            ...previous,
            director: agent,
          }
        : previous,
    );
  }
  const ensureDirector = useMutation({
    mutationFn: () => ensureProjectDirector(projectId),
    onSuccess: rememberDirector,
  });
  const ensureDirectorMutate = ensureDirector.mutate;
  const ensureDirectorPending = ensureDirector.isPending;
  const openAgentChat = useCallback(
    (open: boolean) => {
      setAgentChatOpen(open);
      if (open && !director && !snapshot.isError && !ensureDirectorPending) {
        ensureDirectorMutate();
      }
    },
    [director, snapshot.isError, ensureDirectorPending, ensureDirectorMutate],
  );
  const compositionDisabledReason =
    snapshot.data?.activeRun && !["SUCCEEDED", "FAILED", "CANCELED"].includes(snapshot.data.activeRun.status)
      ? t("canvas.workspace.compositionBusy")
      : agentRunRequest
        ? t("canvas.workspace.compositionPending")
        : null;
  const requestVideoComposition = useCallback(
    (items: readonly CanvasItem[]) => {
      if (
        compositionDisabledReason ||
        !items.some(item => item.artifact?.kind === "VIDEO") ||
        items.some(item => !item.selectedVersionId)
      )
        return;
      setAgentRunRequest({
        id: createClientId(),
        instruction: t("agent.chat.compositionInstruction"),
        selectedItemIds: items.map(item => item.id),
      });
      openAgentChat(true);
    },
    [compositionDisabledReason, openAgentChat],
  );
  const openAudioConversation = useMutation({
    mutationFn: async (source: CanvasItem) => {
      if (source.artifact?.kind !== "AUDIO" || !source.selectedVersionId)
        throw new Error(t("canvas.workspace.audioResultRequired"));
      setAgentChatOpen(true);
      if (director) return director;
      return ensureDirector.mutateAsync();
    },
    onSuccess: (agent, source) => {
      rememberDirector(agent);
      setSelectedIds([source.id]);
    },
  });
  const editAgent = useMutation({
    mutationFn: ({ agent, name, instruction }: { agent: Agent; name: string; instruction: string }) =>
      updateAgent(projectId, agent.id, { expectedVersion: agent.version, name, instruction }),
    onSuccess: async agent => {
      rememberDirector(agent);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["snapshot", projectId] }),
        queryClient.invalidateQueries({ queryKey: ["canvas", projectId] }),
      ]);
    },
  });
  const connectInput = useMutation({
    mutationFn: async (connection: Connection & { sourceVersionId?: string; initialModel?: ConnectedMediaModel }) => {
      // Creation updates the cache before React renders again; resolve its new target
      // from the confirmed projection rather than the previous render's item list.
      const items = queryClient.getQueryData<Canvas>(["canvas", projectId])?.items ?? [];
      const prompt = promptInputConnection(items, connection);
      const media = prompt ?? mediaInputConnection(items, connection);
      if (!media || (connection.sourceVersionId && media.sourceVersionId !== connection.sourceVersionId))
        throw new CanvasConnectionError(t("canvas.workspace.unsupportedConnection"));
      if (prompt && !connection.initialModel) {
        await createCanvasConnection(projectId, { ...prompt, relationType: "PROMPT_INPUT" });
        return;
      }
      let targetDraft = await getMediaDraft(projectId, media.targetCanvasItemId);
      // Initialize only the new, untouched draft. Retries keep confirmed saves and later user edits.
      if (connection.initialModel && targetDraft.version === 0 && targetDraft.mediaInputs.length === 0) {
        targetDraft = await saveMediaDraft(projectId, media.targetCanvasItemId, {
          ...fieldsFromMediaDraft(targetDraft),
          ...connection.initialModel,
          expectedVersion: targetDraft.version,
        });
        queryClient.setQueryData(["media-draft", projectId, media.targetCanvasItemId], targetDraft);
      }
      await createCanvasConnection(projectId, {
        ...media,
        relationType: prompt ? "PROMPT_INPUT" : "MEDIA_INPUT",
        ...(prompt ? {} : { expectedTargetDraftVersion: targetDraft.version }),
      });
    },
    ...canvasMutationFeedback,
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["canvas", projectId] }),
        queryClient.invalidateQueries({ queryKey: ["canvas-connections", projectId] }),
        queryClient.invalidateQueries({ queryKey: ["media-draft", projectId] }),
      ]);
      setSaveState("saved");
    },
  });
  const removeCharacterConnection = useMutation({
    mutationFn: (connection: CharacterConnection) => disconnectCharacterNode(projectId, connection),
    ...canvasMutationFeedback,
    onSuccess: async () => {
      setCharacterNotice(true);
      await queryClient.invalidateQueries({ queryKey: ["canvas", projectId] });
      setSaveState("saved");
    },
  });
  const removeMediaConnection = useMutation({
    mutationFn: async (connection: CanvasConnection) => {
      if (connection.relationType !== "MEDIA_INPUT") {
        return disconnectCanvasConnection(projectId, connection.id, { expectedVersion: connection.version });
      }
      const targetDraft = await getMediaDraft(projectId, connection.targetCanvasItemId);
      return disconnectCanvasConnection(projectId, connection.id, {
        expectedVersion: connection.version,
        expectedTargetDraftVersion: targetDraft.version,
      });
    },
    ...canvasMutationFeedback,
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["canvas-connections", projectId] }),
        queryClient.invalidateQueries({ queryKey: ["media-draft", projectId] }),
      ]);
      setSaveState("saved");
    },
  });
  const alignSelected = useMutation({
    mutationFn: async () => {
      const selected = organization.selectedItems;
      const layoutDrafts = useCanvasStore.getState().drafts;
      const layouts = selected
        .map(item => ({
          item,
          layout: {
            x: layoutDrafts[item.id]?.x ?? item.x,
            y: layoutDrafts[item.id]?.y ?? item.y,
            ...effectiveNodeSize(item),
          },
        }))
        .sort((a, b) => a.layout.y - b.layout.y || a.layout.x - b.layout.x || a.item.id.localeCompare(b.item.id));
      const targetX = Math.min(...layouts.map(({ layout }) => layout.x));
      let nextY = Math.min(...layouts.map(({ layout }) => layout.y));
      const updates = layouts.map(({ item, layout: current }) => {
        // Keep existing vertical space; push overlapping cards down in spatial order.
        // Use projected heights so portrait media and resized cards remain clear.
        const layout = { ...current, x: targetX, y: Math.max(current.y, nextY) };
        nextY = layout.y + layout.height + CANVAS_ARRANGE_GAP.y;
        return { item, patch: layout };
      });
      updateDrafts(new Map(updates.map(({ item, patch }) => [item.id, patch])));
      return saveLayout.mutateAsync(updates);
    },
  });
  function canvasCenter(): CreationPoint {
    const rect = canvasElement.current?.getBoundingClientRect();
    return rect && flow.current
      ? flow.current.screenToFlowPosition({ x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 })
      : { x: DEFAULT_CANVAS_ORIGIN, y: DEFAULT_CANVAS_ORIGIN };
  }

  const saveGesture = saveLayout.saveGesture;
  const removeItemMutate = removeItem.mutate;
  const toggleLockedMutate = toggleLocked.mutate;
  const editAgentMutate = editAgent.mutate;
  const removeItemMutateAsync = removeItem.mutateAsync;
  const removeMediaConnectionMutateAsync = removeMediaConnection.mutateAsync;
  const removeCharacterConnectionMutateAsync = removeCharacterConnection.mutateAsync;
  const connectInputMutate = useCallback(
    (connection: Connection) => {
      const items = queryClient.getQueryData<Canvas>(["canvas", projectId])?.items ?? [];
      const character = characterConnectionForGesture(items, connection);
      if (character) {
        setCharacterConnection({
          sourceId: character.source.id,
          targetId: character.target.id,
          key: createClientId(),
        });
        return;
      }
      connectInput.mutate(connection);
    },
    [connectInput, projectId, queryClient],
  );

  const handleResizeEnd = useCallback(
    (itemId: string, layout: LayoutPatch) => {
      const item = itemsById.get(itemId);
      if (!item || item.locked) return;
      const effectiveLayout = { ...layout, ...effectiveNodeSize(item, layout) };
      updateDraft(itemId, effectiveLayout);
      saveGesture({ item, patch: effectiveLayout });
    },
    [itemsById, effectiveNodeSize, saveGesture, updateDraft],
  );
  const handleRemove = useCallback((item: CanvasItem) => removeItemMutate(item), [removeItemMutate]);
  const handleDuplicate = duplicateMediaItem.mutate;
  const handleToggleLocked = useCallback((item: CanvasItem) => toggleLockedMutate(item), [toggleLockedMutate]);
  const handleUpdateAgent = useCallback(
    (agent: Agent, name: string, instruction: string) => editAgentMutate({ agent, name, instruction }),
    [editAgentMutate],
  );
  /**
   * Keyboard deletion hands every gesture to the application services and makes React Flow drop its own
   * local removal, so a card or line only disappears from the canvas once the server projection says so.
   */
  const handleBeforeDelete = useCallback(
    async ({ nodes: deletedNodes, edges: deletedEdges }: { nodes: WorkspaceNode[]; edges: Edge[] }) => {
      // Removing the card unmounts its in-memory body. Reject the whole gesture
      // before any group, card or relation is touched. Never auto-publish a draft.
      const pending = deletedNodes.find(node => pendingBodies.current.has(node.id));
      if (pending) {
        setBlockedRemoval({ id: pending.id, error: new Error(t("canvas.edit.draftsPending")) });
        return false;
      }
      // 移除卡片不动 Artifact 内容；服务端会同步清理以该卡片为端点的画布拓扑关系。
      const deletedIds = new Set(deletedNodes.map(node => node.id));
      const relations = deletedEdges.filter(edge => !deletedIds.has(edge.source) && !deletedIds.has(edge.target));
      // Group edits share one history executor, so ungroup each frame in order.
      for (const node of deletedNodes) {
        if (node.type === "canvasGroup") await organization.ungroup(node.data.groupId).catch(() => undefined);
      }
      const removals: Promise<unknown>[] = deletedNodes.flatMap(node =>
        node.type === "canvasGroup" ? [] : [removeItemMutateAsync(node.data.item)],
      );
      for (const edge of relations) {
        const character = characterConnectionForEdge(canvas.data?.items ?? [], edge);
        if (character) {
          removals.push(removeCharacterConnectionMutateAsync(character));
          continue;
        }
        const connection = canvasConnectionForEdge(canvasConnections.data?.items ?? [], edge);
        if (connection) removals.push(removeMediaConnectionMutateAsync(connection));
      }
      // Keep the keyboard gesture pending until every server request settles. Errors
      // remain on their mutation notices, and React Flow never removes entities locally.
      await Promise.allSettled(removals);
      return false;
    },
    [
      canvas.data?.items,
      canvasConnections.data?.items,
      removeItemMutateAsync,
      removeMediaConnectionMutateAsync,
      removeCharacterConnectionMutateAsync,
      organization,
    ],
  );
  /**
   * A drop lands on the card under the pointer, so a big card does not require aiming at its left port.
   * While a gesture runs the pointer is hit-tested directly (node enter/leave events miss the case where the
   * pointer already sits inside a card), and the card is handed to `onConnectEnd` when the pointer never
   * reached a port — in that case React Flow's own resolution has already committed the connection.
   */
  const [connectionTarget, setConnectionTarget] = useState<ConnectionTarget | null>(null);
  const [connectGesture, setConnectGesture] = useState(false);
  const connectionPreview = useCallback(
    (props: ConnectionLineComponentProps<WorkspaceNode>) => (
      <CanvasConnectionPreview {...props} card={connectionTarget} />
    ),
    [connectionTarget],
  );
  const nodeActionsVisible = draggingIds.length === 0 && !connectGesture;
  const connectionSource = useRef<{ nodeId: string; handleId: string | null; media: ConnectionSource | null } | null>(
    null,
  );
  const connectionTargetRef = useRef<ConnectionTarget | null>(null);
  const trackConnectionTarget = useCallback((candidate: ConnectionTarget | null) => {
    const current = connectionTargetRef.current;
    connectionTargetRef.current = candidate;
    // Only a different card or a different verdict is worth a re-render.
    if (current?.itemId === candidate?.itemId && current?.valid === candidate?.valid) return;
    setConnectionTarget(candidate);
  }, []);
  const trackPointerTarget = useCallback(
    (clientX: number, clientY: number) => {
      const source = connectionSource.current;
      if (!source) return;
      const items = canvas.data?.items ?? [];
      const nodeId = document.elementFromPoint(clientX, clientY)?.closest(".react-flow__node")?.getAttribute("data-id");
      // 源卡片自身永远不是落点：开始拖动时指针就在它身上，否则会立刻闪出一次无效反馈。
      if (!nodeId || nodeId === source.nodeId) {
        trackConnectionTarget(null);
        return;
      }
      const target = items.find(item => item.id === nodeId);
      const targetHandle = target ? "artifact-input" : null;
      trackConnectionTarget(
        target && targetHandle
          ? {
              itemId: target.id,
              targetHandle,
              valid: isWorkspaceConnectionValid(items, {
                source: source.nodeId,
                sourceHandle: source.handleId,
                target: target.id,
                targetHandle,
              }),
            }
          : null,
      );
    },
    [canvas.data?.items, trackConnectionTarget],
  );
  useEffect(() => {
    if (!connectGesture) return;
    const onPointerMove = (event: MouseEvent) => trackPointerTarget(event.clientX, event.clientY);
    document.addEventListener("mousemove", onPointerMove);
    return () => document.removeEventListener("mousemove", onPointerMove);
  }, [connectGesture, trackPointerTarget]);
  const handleConnectStart = useCallback(
    (_: unknown, params: { nodeId: string | null; handleId: string | null }) => {
      connectionSource.current = params.nodeId
        ? {
            nodeId: params.nodeId,
            handleId: params.handleId,
            media: canvasInputSource(canvas.data?.items ?? [], params.nodeId, params.handleId),
          }
        : null;
      trackConnectionTarget(null);
      setConnectGesture(true);
    },
    [canvas.data?.items, trackConnectionTarget],
  );

  const handleToggleSelection = useCallback(
    (itemId: string) => {
      const current = useCanvasStore.getState().selectedIds;
      setSelectedIds(
        current.includes(itemId) ? current.filter(id => id !== itemId) : [...current, itemId],
        CANVAS_SELECTION_MODE.MULTIPLE,
      );
    },
    [setSelectedIds],
  );
  const lockedItemIds = useMemo(
    () => new Set((canvas.data?.items ?? []).filter(item => item.locked).map(item => item.id)),
    [canvas.data?.items],
  );
  const openCreationMenu = useCallback(
    (
      clientX: number,
      clientY: number,
      placement?: CreationPoint,
      connectionSource?: ConnectionSource | null,
      fromRail = false,
    ) => {
      const canvas = canvasElement.current;
      if (!canvas) return;
      const rect = canvas.getBoundingClientRect();
      const point = placement ??
        flow.current?.screenToFlowPosition({ x: clientX, y: clientY }) ?? {
          x: clientX - rect.left,
          y: clientY - rect.top,
        };
      const x = Math.max(
        CREATION_MENU_MARGIN,
        Math.min(clientX - rect.left, rect.width - CREATION_MENU_WIDTH - CREATION_MENU_MARGIN),
      );
      const y = Math.max(
        CREATION_MENU_MARGIN,
        Math.min(clientY - rect.top, rect.height - CREATION_MENU_HEIGHT - CREATION_MENU_MARGIN),
      );
      const centerAtPoint = placement !== undefined && placement.groupId === undefined;
      // Some browsers activate a button without focusing it. Remember the actual
      // creation trigger so Escape never returns to an unrelated control.
      const trigger = centerAtPoint
        ? canvas.querySelector(fromRail ? ".workspace-add-button" : ".canvas-empty-create")
        : document.activeElement;
      creationMenuReturnFocus.current = trigger instanceof HTMLElement ? trigger : null;
      setPaneMenu(null);
      setCreationMenu({
        x,
        y,
        point,
        centerAtPoint,
        fromRail,
        connectionSource,
      });
    },
    [],
  );
  const handleConnectEnd = useCallback(
    (event: MouseEvent | TouchEvent, state: { toHandle?: unknown }) => {
      const source = connectionSource.current;
      const pointer = event && ("changedTouches" in event ? event.changedTouches[0] : event);
      // The release may land somewhere other than the last mousemove, including after auto-pan.
      if (pointer) trackPointerTarget(pointer.clientX, pointer.clientY);
      const target = connectionTargetRef.current;
      connectionSource.current = null;
      trackConnectionTarget(null);
      setConnectGesture(false);
      if (state.toHandle || !source) return;
      if (target?.valid) {
        connectInputMutate({
          source: source.nodeId,
          sourceHandle: source.handleId,
          target: target.itemId,
          targetHandle: target.targetHandle,
        });
        return;
      }
      if (!pointer) return;
      const hit = document.elementFromPoint(pointer.clientX, pointer.clientY);
      // Invalid cards, groups and floating controls are not empty canvas creation targets.
      if (hit?.closest(".react-flow__node") || !hit?.closest(".react-flow__pane")) return;
      openCreationMenu(pointer.clientX, pointer.clientY, undefined, source.media);
    },
    [connectInputMutate, openCreationMenu, trackConnectionTarget, trackPointerTarget],
  );
  const openGroupCreationMenu = useCallback(
    (groupId: string, anchor: HTMLElement) => {
      const members = (canvas.data?.items ?? [])
        .filter(item => item.groupId === groupId)
        .map(item => ({
          ...item,
          ...useCanvasStore.getState().drafts[item.id],
          ...effectiveNodeSize(item),
        }));
      const point = canvasGroupCreationPoint(members);
      if (!point) return;
      const rect = anchor.getBoundingClientRect();
      openCreationMenu(rect.left, rect.bottom, { ...point, groupId });
    },
    [canvas.data?.items, effectiveNodeSize, openCreationMenu],
  );
  const {
    remember: rememberPress,
    start: startDrag,
    position: dragPosition,
    finish: finishDrag,
  } = useCanvasDragOrigin();
  const draggedMemberLayouts = useCallback(
    (moving: readonly WorkspaceNode[]): CanvasGroupMemberLayout[] =>
      moving.flatMap(node => {
        const item = itemsById.get(node.id);
        const groupId = useCanvasStore.getState().drafts[node.id]?.groupId;
        return item && !item.locked
          ? [
              {
                id: item.id,
                groupId: groupId === undefined ? item.groupId : groupId,
                ...dragPosition(node.position),
                ...effectiveNodeSize(item),
              },
            ]
          : [];
      }),
    [itemsById, effectiveNodeSize, dragPosition],
  );
  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const movingSet = useMemo(() => new Set(draggingIds), [draggingIds]);
  // Expanded frames sit beneath the cards. Keep group headers accessible above resting
  // cards and reserve a full band each for selection and movement, even past 1,000 items.
  const layerSize = ranks.size + 1;
  // Do not tear down an active pointer gesture if its predecessor fails mid-drag.
  const canMove =
    selecting &&
    (draggingIds.length > 0 ||
      (!editing.error && (saveLayout.savingGestures || (!organization.busy && !saveLayout.isPending))));
  const makeMVMutate = makeMV.mutate;
  // Keep the server projection separate from pointer samples. Unchanged cards keep both
  // their React Flow object identity and the content callbacks while a neighbour moves.
  const baseCards = useMemo<CanvasNode[]>(
    () =>
      (canvas.data?.items ?? []).map((item): CanvasNode => {
        const { width, height } = projectedCardSize(item, mediaRatios[item.id]);
        return {
          id: item.id,
          type: "canvasCard",
          className: item.artifact ? `canvas-kind-${item.artifact.kind}` : undefined,
          position: { x: item.x, y: item.y },
          // React Flow needs node dimensions, not only CSS sizes, before it will show a card.
          initialWidth: width,
          initialHeight: height,
          // Preserve measured dimensions across controlled-node projections so React Flow
          // keeps its DOM-measured handle bounds for edges and drag-to-connect.
          measured: { width, height },
          style: { width, height },
          draggable: canMove && !item.locked,
          selectable: selecting,
          focusable: selecting,
          data: {
            item,
            projectId,
            onEditCharacter: item => setCharacterEditorId(item.id),
            onPreviewCharacterTarget: targetId => setCharacterConnection({ targetId, key: createClientId() }),
            onConnectCharacterTarget: (sourceId, targetId) =>
              setCharacterConnection({ sourceId, targetId, key: createClientId() }),
            characterReadOnly: characterNarrow || project.data?.status !== "ACTIVE",
            characterLabel:
              bindingsByItem
                .get(item.id)
                ?.snapshots.map(snapshot => `${snapshot.name} v${snapshot.characterVersion}`)
                .join(" · ") || null,
            characterNeedsReview: Boolean(
              bindingsByItem.get(item.id)?.needsReview ||
              (bindingsByItem.get(item.id) &&
                characterBindingStale(bindingsByItem.get(item.id)!, characters.data?.characters ?? [])),
            ),
            onResizeEnd: handleResizeEnd,
            onRemove: handleRemove,
            onToggleLocked: handleToggleLocked,
            onActiveBodyChange: setActiveBodyId,
            onPendingBodyChange,
            onDuplicate: handleDuplicate,
            onMakeMV: makeMVMutate,
            onComposeVideo: item => requestVideoComposition([item]),
            onEditVideo: item => setVideoEditIds([item.id]),
            compositionDisabledReason,
            mediaAspectRatio: mediaRatios[item.id],
            dragging: false,
            resizable: canMove && !item.locked,
            toolbarVisible: false,
            multiSelecting,
            onToggleSelection: handleToggleSelection,
            connectionTarget: null,
          },
        };
      }),
    [
      canvas.data?.items,
      characterNarrow,
      bindingsByItem,
      characters.data,
      canMove,
      multiSelecting,
      requestVideoComposition,
      compositionDisabledReason,
      handleToggleSelection,
      handleRemove,
      handleResizeEnd,
      handleToggleLocked,
      handleDuplicate,
      onPendingBodyChange,
      mediaRatios,
      project.data?.status,
      projectId,
      selecting,
      makeMVMutate,
    ],
  );
  // A layer change updates the wrapper, while only the active cards need new contents.
  const cards = useMemo(
    () =>
      baseCards.map((card): CanvasNode => {
        const selected = selectedSet.has(card.id);
        const dragging = movingSet.has(card.id);
        const target = connectionTarget?.itemId === card.id ? connectionTarget : null;
        const zIndex = (ranks.get(card.id) ?? 1) + (dragging ? 2 * layerSize : selected ? layerSize : 0);
        if (!selected && !dragging && !target) return { ...card, selected, zIndex };
        return {
          ...card,
          selected,
          zIndex,
          data: {
            ...card.data,
            dragging,
            toolbarVisible: selected && nodeActionsVisible && !multiSelecting,
            connectionTarget: target ? (target.valid ? "valid" : "invalid") : null,
          },
        };
      }),
    [baseCards, selectedSet, movingSet, connectionTarget, ranks, layerSize, nodeActionsVisible, multiSelecting],
  );
  const projectedNodes = useMemo<WorkspaceNode[]>(() => {
    const groups = organization.projection.groups.map((entry): CanvasGroupFlowNode => ({
      id: entry.id,
      type: "canvasGroup",
      position: entry.position,
      initialWidth: entry.width,
      initialHeight: entry.height,
      measured: { width: entry.width, height: entry.height },
      style: { width: entry.width, height: entry.height, pointerEvents: "none" },
      // The expanded frame is painted separately behind the cards.
      zIndex: layerSize,
      dragHandle: ".canvas-group-drag-handle",
      selected: selectedSet.has(entry.id),
      draggable: canMove && entry.memberIds.every(id => !lockedItemIds.has(id)),
      data: {
        groupId: entry.group.id,
        name: entry.group.name,
        collapsed: entry.group.collapsed,
        memberCount: entry.memberIds.length,
        disabled: organization.busy || saveLayout.isPending,
        dropTarget: groupDropTargetId === entry.group.id,
        creationDisabled:
          Boolean(editing.error) ||
          addTextCard.isPending ||
          addBlankMedia.isPending ||
          entry.memberIds.length >= CANVAS_EDIT_ITEM_LIMIT,
        onAdd: openGroupCreationMenu,
        onRename: organization.renameGroup,
        onToggle: id => {
          void organization.toggleGroup(id).catch(() => undefined);
        },
        onDuplicate: id => {
          void organization.duplicateGroup(id).catch(() => undefined);
        },
        onUngroup: id => {
          void organization.ungroup(id).catch(() => undefined);
        },
      },
    }));
    const positioned = cards.map((card): CanvasNode => {
      const draft = drafts[card.id];
      const member = organization.projection.members.get(card.id);
      if (!draft && !member?.collapsed) return card;
      const size = effectiveNodeSize(card.data.item, draft);
      return {
        ...card,
        position: { x: draft?.x ?? card.position.x, y: draft?.y ?? card.position.y },
        initialWidth: size.width,
        initialHeight: size.height,
        measured: size,
        style: { ...size, ...member?.style },
        ...(member?.collapsed ? { selected: false, draggable: false, selectable: false, focusable: false } : {}),
      };
    });
    const { covered, stacked } = canvasCaptionLayers(positioned.filter(node => node.style?.visibility !== "hidden"));
    return [...groups, ...positioned.map(withCaption)];
    function withCaption(node: CanvasNode) {
      if (covered.has(node.id)) return { ...node, className: cn(node.className, "canvas-caption-covered") };
      if (stacked.has(node.id)) return { ...node, className: cn(node.className, "canvas-caption-stack") };
      return node;
    }
  }, [
    cards,
    drafts,
    effectiveNodeSize,
    organization,
    lockedItemIds,
    groupDropTargetId,
    openGroupCreationMenu,
    editing.error,
    addTextCard.isPending,
    addBlankMedia.isPending,
    saveLayout.isPending,
    canMove,
    layerSize,
    selectedSet,
  ]);
  const nodes = useMemo(() => {
    if (multiSelecting || !nodeActionsVisible || !selectedIds.length) return projectedNodes;
    const active = projectedNodes.find(node => node.id === selectedIds[0]);
    if (active?.type !== "canvasCard" || !active.selected) return projectedNodes;
    const overlaps = projectedNodes
      .filter(
        (node): node is CanvasNode =>
          node.type === "canvasCard" && node.selectable !== false && canvasCardsOverlap(active, node),
      )
      .sort((a, b) => (ranks.get(b.id) ?? 0) - (ranks.get(a.id) ?? 0));
    if (overlaps.length < 2) return projectedNodes;
    const overlapAction = (
      <CanvasOverlapMenu
        activeId={active.id}
        cards={overlaps.map(({ data: { item } }) => ({
          item,
          kindLabel: item.artifact ? ARTIFACT_LABELS[item.artifact.kind] : t("character.title"),
        }))}
        onPick={id => {
          const target = overlaps.find(node => node.id === id);
          if (!target) return;
          setSelectedIds([id]);
          const element = Array.from(
            canvasElement.current?.querySelectorAll<HTMLElement>(".react-flow__node") ?? [],
          ).find(node => node.dataset.id === id);
          focusNodeForEditing(target);
          return element;
        }}
      />
    );
    return projectedNodes.map(node =>
      node === active ? { ...active, data: { ...active.data, overlapAction } } : node,
    );
  }, [projectedNodes, ranks, multiSelecting, nodeActionsVisible, selectedIds, setSelectedIds, focusNodeForEditing]);
  /**
   * Relation lines are projected from server data, but React Flow only applies selection changes itself for
   * uncontrolled edges: with a controlled `edges` prop it reports them through `onEdgesChange` and expects
   * them back on the prop. Selection is therefore the only locally owned part of a line.
   */
  const [selectedEdgeIds, setSelectedEdgeIds] = useState<string[]>([]);
  const projectedRelations = useMemo(() => {
    const items = canvas.data?.items ?? [];
    return [...projectCanvasRelations(items, canvasConnections.data?.items ?? []), ...projectCharacterRelations(items)];
  }, [canvas.data?.items, canvasConnections.data?.items]);
  const organizeCanvas = useMutation({
    mutationFn: async () => {
      const items = canvas.data?.items ?? [];
      const positions = arrangeCanvas(
        items.map(item => {
          const draft = useCanvasStore.getState().drafts[item.id];
          return {
            id: item.id,
            x: draft?.x ?? item.x,
            y: draft?.y ?? item.y,
            ...effectiveNodeSize(item, draft),
            locked: item.locked,
          };
        }),
        projectedRelations,
      );
      const updates = items.flatMap(item => {
        const position = positions.get(item.id);
        if (!position) return [];
        const patch = { ...position, ...effectiveNodeSize(item) };
        return [{ item, patch }];
      });
      updateDrafts(new Map(updates.map(({ item, patch }) => [item.id, patch])));
      await saveLayout.saveInBatches(updates);
      // Map insertion order is the arrangement order, independent of the API's item order.
      return positions.keys().next().value;
    },
    onSuccess: firstItemId => {
      const first = queryClient
        .getQueryData<Canvas>(["canvas", projectId])
        ?.items.find(item => item.id === firstItemId);
      if (!first) return;
      const { width, height } = effectiveNodeSize(first);
      const instance = flow.current;
      if (instance) viewportMotion.center(first.x + width / 2, first.y + height / 2, instance.getZoom());
    },
  });
  useEffect(() => {
    if (!canvas.isSuccess || initialViewportSet.current) return;
    // An empty loaded snapshot has its final view even before React Flow finishes
    // initializing. A subsequent creation must not trigger a delayed initial fit.
    if (canvas.data.items.length === 0 && organization.groups.length === 0) {
      initialViewportSet.current = true;
      return;
    }
    if (!flowReady || !flow.current) return;
    // Saved group definitions arrive separately. Wait so collapsed children do not
    // pull the first viewport toward distant nodes that are meant to stay hidden.
    const knownGroups = new Set(organization.groups.map(group => group.id));
    if (canvas.data.items.some(item => item.groupId && !knownGroups.has(item.groupId))) return;
    initialViewportSet.current = true;
    if (nodes.length > 0)
      void flow.current.fitView({
        padding: 0.2,
        maxZoom: 1,
        nodes: nodes.filter(node => node.style?.visibility !== "hidden").map(({ id }) => ({ id })),
      });
  }, [canvas.data, canvas.isSuccess, flowReady, nodes, organization.groups]);

  const relationEdges = useMemo(
    () =>
      remapCollapsedCanvasEdges(
        displayCanvasRelations(
          projectedRelations,
          [...selectedIds, ...organization.selectedItems.map(item => item.id)],
          selectedEdgeIds,
          {
            alwaysShowConnections: preferences.alwaysShowConnections,
            connectionFlowEnabled: preferences.connectionFlowEnabled,
          },
        ),
        organization.projection.collapsedNodeByMemberId,
      ),
    [
      projectedRelations,
      organization.projection.collapsedNodeByMemberId,
      organization.selectedItems,
      selectedIds,
      selectedEdgeIds,
      preferences.alwaysShowConnections,
      preferences.connectionFlowEnabled,
    ],
  );
  const handleEdgesChange = useCallback((changes: EdgeChange<Edge>[]) => {
    setSelectedEdgeIds(current => {
      const next = new Set(current);
      for (const change of changes) {
        if (change.type !== "select") continue;
        if (change.selected) next.add(change.id);
        else next.delete(change.id);
      }
      return [...next];
    });
  }, []);

  // React Flow moves focused selections on arrow down without emitting a drag stop.
  // Collect the final positions for a whole key repeat and keep the selection for the next nudge.
  const nudges = useRef<Map<string, LayoutDraft> | null>(null);
  const finishNudge = useEffectEvent(() => {
    const pending = nudges.current;
    nudges.current = null;
    if (!pending?.size) return;
    const batch = [...pending].flatMap(([id, patch]) => {
      const item = itemsById.get(id);
      return item && !item.locked ? [{ item, patch }] : [];
    });
    if (batch.length) {
      raise(new Set(batch.map(({ item }) => item.id)));
      saveGesture(batch);
    }
  });
  useEffect(() => {
    const release = (event: KeyboardEvent) => {
      if (event.key.startsWith("Arrow")) finishNudge();
    };
    const finish = () => finishNudge();
    window.addEventListener("keyup", release, true);
    window.addEventListener("pointerdown", finish, true);
    window.addEventListener("blur", finish);
    return () => {
      window.removeEventListener("keyup", release, true);
      window.removeEventListener("pointerdown", finish, true);
      window.removeEventListener("blur", finish);
    };
  }, []);

  /**
   * 应用状态是受控节点选中的权威源；单击、点空白、点连线、框选和追加选择通过 select 变更同步。
   * 按增量更新，避免再用 onSelectionChange 的整量结果重复写入同一状态。
   * 受控 nodes 更新后，React Flow 仍会同步内部选中标记；移除回写不代表内部标记不会更新。
   */
  const handleNodesChange = useCallback(
    (changes: NodeChange<WorkspaceNode>[]) => {
      const selectChanges = changes.filter(change => change.type === "select");
      if (selectChanges.length) {
        const { selectedIds: current, selectionMode: mode } = useCanvasStore.getState();
        const next = new Set(current);
        for (const change of selectChanges) {
          if (change.selected) {
            const groupId = canvasGroupIdFromNodeId(change.id);
            if (groupId)
              (canvas.data?.items ?? []).filter(item => item.groupId === groupId).forEach(item => next.delete(item.id));
            else {
              const member = itemsById.get(change.id);
              if (member?.groupId) next.delete(canvasGroupNodeId(member.groupId));
            }
            next.add(change.id);
          } else next.delete(change.id);
        }
        const ids = [...next];
        // A box gesture becomes multi-select only after React Flow actually selects a node.
        // Keep checkbox removals outside the gesture in their existing multi-select mode.
        const nextMode = boxSelectionActive.current
          ? ids.length > 0
            ? CANVAS_SELECTION_MODE.MULTIPLE
            : CANVAS_SELECTION_MODE.SINGLE
          : mode;
        if (nextMode !== mode || ids.length !== current.length || current.some(id => !next.has(id))) {
          setSelectedIds(ids, nextMode);
        }
      }
      const patches = new Map<string, LayoutDraft>();
      for (const change of changes) {
        if (change.type === "position" && change.position) {
          if (canvasGroupIdFromNodeId(change.id)) {
            const origin = groupDragOrigins.current.get(change.id);
            if (nudges.current) {
              const frame = organization.projection.groups.find(entry => entry.id === change.id);
              if (!frame) continue;
              for (const id of frame.memberIds) {
                const member = itemsById.get(id);
                if (!member || member.locked) continue;
                const draft = useCanvasStore.getState().drafts[id];
                patches.set(id, {
                  x: (draft?.x ?? member.x) + change.position.x - frame.position.x,
                  y: (draft?.y ?? member.y) + change.position.y - frame.position.y,
                });
              }
            } else if (origin) {
              const position = dragPosition(change.position);
              for (const member of origin.members) {
                patches.set(member.id, {
                  x: member.x + position.x - origin.x,
                  y: member.y + position.y - origin.y,
                });
              }
            }
          } else patches.set(change.id, { ...patches.get(change.id), ...dragPosition(change.position) });
        } else if (change.type === "dimensions" && change.dimensions && change.resizing) {
          // DOM measurements reflect the current projection; only a resize gesture is a draft.
          patches.set(change.id, { ...patches.get(change.id), ...change.dimensions });
        }
      }
      if (patches.size) {
        updateDrafts(patches);
        if (nudges.current) for (const [id, patch] of patches) nudges.current.set(id, patch);
      }
    },
    [setSelectedIds, updateDrafts, canvas.data?.items, itemsById, organization.projection.groups, dragPosition],
  );
  /** 移动或缩放画布即放弃当前焦点；程序化的 fitView（event 为 null）不参与，否则会上演选中后立刻被清掉。 */
  const clearSelection = useCallback(() => {
    boxSelectionActive.current = false;
    setSelectedIds([]);
    setSelectedEdgeIds([]);
  }, [setSelectedEdgeIds, setSelectedIds]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const action = resolveCanvasEditingShortcut(event, { overlayOpen: hasOpenCanvasEditingOverlay(document) });
      if (!action || creationMenu || paneMenu) return;
      // Selected document text keeps native copy, even outside an editable field.
      if (action === "copy" && window.getSelection()?.toString()) return;
      // Canvas ownership does not depend on availability. Empty history/clipboard,
      // pending saves and held keys must never fall through to browser commands.
      event.preventDefault();
      if (event.repeat && action !== "selectAll") return;
      if (action === "selectAll") {
        if (!canvas.data) return;
        window.getSelection()?.removeAllRanges();
        cancelCameraMotion();
        // Collapsed groups stand in for hidden members, so later group drags
        // process each card once. Offscreen and locked cards stay selectable.
        const ids = [
          ...new Set(
            canvas.data.items.map(item => organization.projection.collapsedNodeByMemberId.get(item.id) ?? item.id),
          ),
        ];
        setSelectedIds(ids, ids.length ? CANVAS_SELECTION_MODE.MULTIPLE : CANVAS_SELECTION_MODE.SINGLE);
        setSelectedEdgeIds([]);
        return;
      }
      if (
        organization.busy ||
        saveLayout.isPending ||
        removeItem.isPending ||
        removeMediaConnection.isPending ||
        keyboardDeletionPending.current
      )
        return;
      if (action === "delete") {
        const instance = flow.current;
        // Keyboard focus can precede React Flow's selection update. Never fall
        // through to deleting an endpoint while navigating a relation.
        const target = event.target instanceof Element ? event.target : null;
        if (target?.closest("button, a, [role='button']")) return;
        const focusedEdge = target?.closest(".react-flow__edge");
        const selectedNodes = focusedEdge ? [] : nodes.filter(node => node.selected);
        const selectedEdges = relationEdges.filter(edge => edge.selected);
        if (focusedEdge && !selectedEdges.some(edge => edge.id === focusedEdge.getAttribute("data-id"))) return;
        if (!instance || (!selectedNodes.length && !selectedEdges.length)) return;
        keyboardDeletionPending.current = true;
        void instance
          .deleteElements({ nodes: selectedNodes, edges: selectedEdges })
          .catch(() => undefined)
          .finally(() => {
            keyboardDeletionPending.current = false;
          });
        return;
      }
      const selected = organization.selectedItems.length > 0;
      if (
        (action === "undo" && !editing.canUndo) ||
        (action === "redo" && !editing.canRedo) ||
        (action === "paste" && !organization.canPaste) ||
        (["duplicate", "copy", "group", "ungroup"].includes(action) && !selected)
      )
        return;
      if (action === "group") organization.requestGroup();
      else if (action === "ungroup") void organization.ungroup().catch(() => undefined);
      else if (action === "duplicate") void organization.duplicateItems().catch(() => undefined);
      else if (action === "copy") void organization.copyItems().catch(() => undefined);
      else if (action === "paste") void organization.pasteItems().catch(() => undefined);
      else void editing.replay(action === "undo" ? "UNDO" : "REDO").catch(() => undefined);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    organization,
    editing,
    saveLayout.isPending,
    removeItem.isPending,
    removeMediaConnection.isPending,
    creationMenu,
    paneMenu,
    canvas.data,
    cancelCameraMotion,
    setSelectedIds,
    nodes,
    relationEdges,
  ]);

  useEffect(() => {
    if (creationMenu) creationMenuElement.current?.focus();
  }, [creationMenu]);

  // 关闭入口不依赖焦点：只有 div 上的 onKeyDown 时，用户一旦把焦点移出菜单就再也关不掉。
  useEffect(() => {
    if (!creationMenu) return;
    function closeOnOutsidePointer(event: PointerEvent) {
      const target = event.target;
      // 非 Node 目标（例如 Window）不可能落在菜单内，按外部点击处理。
      if (target instanceof Node && creationMenuElement.current?.contains(target)) return;
      // Let the trigger's click close its own menu instead of closing and immediately reopening it.
      if (creationMenu?.fromRail && target instanceof Element && target.closest(".workspace-add-button")) return;
      setCreationMenu(null);
    }
    document.addEventListener("pointerdown", closeOnOutsidePointer, true);
    return () => document.removeEventListener("pointerdown", closeOnOutsidePointer, true);
  }, [creationMenu]);

  const closeSelectionEditor = useCallback(() => {
    const canvas = canvasElement.current;
    const editor = canvas?.querySelector(".workspace-media-editor");
    const ownsFocus = editor?.contains(document.activeElement);
    const selection = useCanvasStore.getState().selectedIds;
    const node =
      selection.length === 1
        ? Array.from(canvas?.querySelectorAll<HTMLElement>(".react-flow__node") ?? []).find(
            element => element.dataset.id === selection[0],
          )
        : undefined;
    setSelectedIds([]);
    // Closing an editor returns keyboard context without scrolling or selecting the node.
    if (ownsFocus) node?.focus({ preventScroll: true });
  }, [setSelectedIds]);

  // Esc 先交给当前模态/弹出层，再关创建菜单，最后关底部编辑区。setSelectedIds 对相同值返回原 state，
  // 因此没有选中时按 Esc 不会引起重渲染。
  useEffect(() => {
    function closeOnEscape(event: KeyboardEvent) {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing) return;
      // Radix 的 document 监听器可能晚于画布注册；不能依赖它先 preventDefault。
      // 即使焦点落到 document，打开的模态仍拥有 Escape，避免取消选中卸载编辑草稿。
      if (
        document.querySelector(
          '[role="dialog"]:not([hidden]):not([aria-modal="false"]), [role="alertdialog"]:not([hidden])',
        )
      )
        return;
      if (creationMenu) {
        setCreationMenu(null);
        const trigger = creationMenuReturnFocus.current;
        // The centered trigger remounts with the empty state after the menu closes.
        if (trigger?.isConnected) trigger.focus({ preventScroll: true });
        else if (trigger?.matches(".canvas-empty-create")) {
          requestAnimationFrame(() =>
            canvasElement.current
              ?.querySelector<HTMLButtonElement>(".canvas-empty-create")
              ?.focus({ preventScroll: true }),
          );
        }
        return;
      }
      if (document.querySelector('[role="listbox"], [role="menu"]')) return;
      closeSelectionEditor();
    }
    document.addEventListener("keydown", closeOnEscape);
    return () => document.removeEventListener("keydown", closeOnEscape);
  }, [creationMenu, closeSelectionEditor]);

  function chooseCreationKind(
    kind: CreationKind,
    point = creationMenu?.point,
    centerAtPoint = creationMenu?.centerAtPoint ?? false,
  ) {
    if (!point) return;
    const source = creationMenu?.connectionSource;
    if (source === null || (source && kind === "TEXT")) return;
    setCreationMenu(null);
    setPaneMenu(null);
    setResourcesOpen(false);
    const create = () => {
      if (kind === "TEXT") {
        if (!addTextCard.isPending)
          addTextCard.mutate({ point: creationOrigin(point, DEFAULT_ARTIFACT_CARD_SIZES.TEXT, centerAtPoint) });
      } else if (!addBlankMedia.isPending)
        addBlankMedia.mutate({ kind, point, centerAtPoint, connectionSource: source });
    };
    // Creating inside a folded group first expands it through the ordinary edit command.
    // Failure stops creation; retries of placement keep the original group and coordinates.
    const group = organization.groups.find(candidate => candidate.id === point.groupId);
    if (group?.collapsed)
      void organization
        .toggleGroup(group.id)
        .then(create)
        .catch(() => undefined);
    else create();
  }

  const selectedItems = organization.selectedItems;
  const characterEditorItem = canvas.data?.items.find(item => item.id === characterEditorId);
  const characterConnectionTarget = canvas.data?.items.find(item => item.id === characterConnection?.targetId);
  const selectedVideos = selectedItems.filter(item => item.artifact?.kind === "VIDEO");
  const compositionUnavailable = !selectedVideos.length
    ? t("canvas.workspace.compositionVideoRequired")
    : selectedItems.some(item => !item.selectedVersionId)
      ? t("canvas.workspace.compositionResultRequired")
      : compositionDisabledReason;
  useEffect(() => {
    const params = new URLSearchParams(tryLocation.search);
    const skillId = params.get("skillId"),
      skillVersionId = params.get("skillVersionId");
    const requestedSkill = skillId && skillVersionId ? `${projectId}:${skillId}:${skillVersionId}` : null;
    if (!requestedSkill || focusedTrySkill.current === requestedSkill || !snapshot.isSuccess) return;
    focusedTrySkill.current = requestedSkill;
    setAgentChatOpen(true);
    if (!director && !ensureDirector.isPending) ensureDirector.mutate();
  }, [projectId, tryLocation.search, snapshot.isSuccess, director, ensureDirector]);

  function retryCanvasGroups() {
    void organization.editor.refetch();
  }

  function locateSearchTarget(targetId: string) {
    // 用户主动定位后，稍后返回的分组数据不应触发初次适配并覆盖视口。
    initialViewportSet.current = true;
    cancelCameraMotion();
    viewportMotion.fit({ nodes: [{ id: targetId }], padding: 0.2, maxZoom: 1 });
  }

  function locateFeedbackNodes(ids: string[]) {
    const existing = ids.filter(id => canvas.data?.items.some(item => item.id === id));
    if (!existing.length) return;
    setSelectedIds(existing);
    viewportMotion.fit({ nodes: existing.map(id => ({ id })), padding: 0.2, maxZoom: 1 });
  }
  function feedbackTitle(action: string, ids: (string | null | undefined)[]) {
    const titles = ids.flatMap(id => {
      const item = canvas.data?.items.find(candidate => candidate.id === id);
      return item ? [item.title] : [];
    });
    return titles.length ? `${action} · ${titles.join("、")}` : action;
  }
  const layoutErrorIds = (
    Array.isArray(saveLayout.variables) ? saveLayout.variables : saveLayout.variables ? [saveLayout.variables] : []
  ).map(({ item }) => item.id);
  const severalBatches = saveLayout.pausedBatches > 1;
  const locateFailedLayout = layoutErrorIds.some(id => itemsById.has(id))
    ? () => locateFeedbackNodes(layoutErrorIds)
    : undefined;
  const connectionErrorIds = [connectInput.variables?.source, connectInput.variables?.target].filter(
    (id): id is string => Boolean(id),
  );
  const editorOpen =
    !multiSelecting &&
    draggingIds.length === 0 &&
    selectedItems.length === 1 &&
    selectedItems[0]?.id !== activeBodyId &&
    Boolean(selectedItems[0]?.artifact);
  // Returning from inline editing can reveal a prompt for an off-centre node.
  // Preserve the camera when it fits. Normal selection and typing must not recenter again.
  const previousBody = useRef<string | null>(null);
  useLayoutEffect(() => {
    const last = previousBody.current;
    previousBody.current = activeBodyId;
    if (!last || activeBodyId || !editorOpen || selectedItems[0]?.id !== last) return;
    const canvas = canvasElement.current?.querySelector(".react-flow")?.getBoundingClientRect();
    const editor = canvasElement.current?.querySelector<HTMLElement>(".text-generation-editor");
    if (!canvas?.width || !editor) return;
    const box = editor.getBoundingClientRect();
    if (
      box.left >= canvas.left + EDITOR_VIEWPORT_MARGIN &&
      box.right <= canvas.right - EDITOR_VIEWPORT_MARGIN &&
      box.top + editor.scrollHeight <= canvas.bottom - EDITOR_VIEWPORT_MARGIN
    )
      return;
    const node = nodes.find(candidate => candidate.id === last);
    if (node?.type === "canvasCard") focusNodeForEditing(node);
  }, [activeBodyId, editorOpen, selectedItems, nodes, focusNodeForEditing]);

  // Only the empty-state chooser replaces the central controls. The rail and
  // pointer menus stay anchored independently of where their nodes will land.
  const centeredChooser = creationMenu?.centerAtPoint && !creationMenu.fromRail;
  const openCenteredCreationMenu = () => {
    const rect = canvasElement.current?.getBoundingClientRect();
    if (rect) openCreationMenu(rect.left + rect.width / 2, rect.top + rect.height / 2, canvasCenter());
  };
  const openDockCreationMenu = () => {
    if (creationMenu?.fromRail) {
      setCreationMenu(null);
      return;
    }
    const trigger = canvasElement.current?.querySelector(".workspace-add-button")?.getBoundingClientRect();
    // The menu follows its trigger; the new node still lands in the visible canvas center.
    if (trigger) openCreationMenu(trigger.right + 12, trigger.top, canvasCenter(), undefined, true);
    else openCenteredCreationMenu();
  };

  if (currentUser.isError) return <Navigate to="/login" replace />;

  return (
    <CanvasEditingContext.Provider value={editing.execute}>
      <main className="workspace-shell text-[var(--ink)]">
        <input
          ref={uploadInput}
          type="file"
          hidden
          aria-label={t("canvas.context.upload")}
          accept={`${MEDIA_FILE_ACCEPT.IMAGE},${MEDIA_FILE_ACCEPT.VIDEO},${MEDIA_FILE_ACCEPT.AUDIO}`}
          onChange={event => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = "";
            if (!file || !uploadPoint.current || uploadMedia.isPending) return;
            const intent: UploadIntent = {
              file,
              point: uploadPoint.current,
              title: (file.name.replace(/\.[^.]+$/, "").trim() || file.name).slice(0, MAX_ARTIFACT_TITLE_LENGTH),
              createKey: createClientId(),
              itemId: createClientId(),
              zIndex: placementZIndex,
            };
            uploadProgress.current = intent;
            uploadMedia.mutate(intent);
          }}
        />
        <header className="workspace-header" data-sync-state={eventStatus}>
          <div className="workspace-header-identity">
            <Button asChild variant="ghost" size="sm">
              <Link to="/projects">
                <ArrowLeft data-icon="inline-start" />
                {t("common.project")}
              </Link>
            </Button>
            <Separator orientation="vertical" className="data-[orientation=vertical]:h-4" />
            <h1 className="workspace-project-name" title={project.data?.name}>
              {project.data?.name ?? t("common.projectLoading")}
            </h1>
            <SaveBadge
              state={saveState}
              animated={!organization.showPendingNotice && !uploadMedia.isPending && !addTextCard.isPending}
            />
          </div>
          <div className="workspace-header-actions">
            <TooltipProvider delayDuration={350}>
              <ToolHint side="bottom" label={t("characterNode.place")}>
                <Button
                  variant="ghost"
                  size="sm"
                  type="button"
                  aria-label={t("characterNode.place")}
                  disabled={project.data?.status !== "ACTIVE" && !pendingCharacterPlacement}
                  onClick={() => setCharacterPlacement({ point: canvasCenter() })}
                >
                  <UserPlus data-icon="inline-start" aria-hidden />
                  <span>{t("characterNode.place")}</span>
                </Button>
              </ToolHint>
              <ToolHint side="bottom" label={t("character.title")}>
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label={t("character.title")}
                  onClick={() => setCharactersOpen(true)}
                  type="button"
                >
                  <Users data-icon="inline-start" aria-hidden />
                  <span>{t("character.title")}</span>
                </Button>
              </ToolHint>
              <CanvasNodeSearch
                disabled={!canvas.isSuccess || !flowReady}
                items={canvas.data?.items ?? []}
                groups={organization.groups}
                groupIdForItem={item => {
                  const draftGroupId = drafts[item.id]?.groupId;
                  return draftGroupId === undefined ? item.groupId : draftGroupId;
                }}
                groupsLoading={organization.editor.isFetching}
                onRetryGroups={retryCanvasGroups}
                onLocate={locateSearchTarget}
              />
              <ToolHint side="bottom" label={t("canvas.workspace.resources")}>
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label={t("canvas.workspace.resources")}
                  onClick={() => setResourcesOpen(true)}
                  type="button"
                >
                  <FolderSimple data-icon="inline-start" aria-hidden />
                  <span>{t("canvas.workspace.resources")}</span>
                </Button>
              </ToolHint>
              <Separator orientation="vertical" />
              <ToolHint side="bottom" label={t("storyboard.title")}>
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label={t("storyboard.title")}
                  disabled={!canvas.isSuccess}
                  onClick={() => setStoryboardOpen(true)}
                  type="button"
                >
                  <VideoCamera data-icon="inline-start" aria-hidden />
                  <span>{t("storyboard.title")}</span>
                </Button>
              </ToolHint>
              {/* The export only includes non-secret configuration, history and media metadata. */}
              <Separator orientation="vertical" />
              <ToolHint side="bottom" label={t("canvas.workspace.exportManifest")}>
                <Button asChild variant="ghost" size="icon-sm">
                  <a
                    aria-label={t("canvas.workspace.exportManifest")}
                    download={`agenvas-project-${projectId}.json`}
                    href={projectExportManifestUrl(projectId)}
                  >
                    <DownloadSimple aria-hidden />
                  </a>
                </Button>
              </ToolHint>
            </TooltipProvider>
            {projectCharacterRecoveries.length || eventStatus !== "live" ? (
              <div className="workspace-header-notices">
                {projectCharacterRecoveries.map(([key, recovery]) => {
                  const targetId = key.slice(projectId.length + 1);
                  const target = canvas.data?.items.find(item => item.id === targetId);
                  return (
                    <span key={key} className="flex items-center gap-1">
                      <Button
                        variant="ghost"
                        size="sm"
                        type="button"
                        disabled={!target}
                        title={target?.title ?? t("storyboard.missingNode")}
                        onClick={() =>
                          setCharacterConnection({
                            targetId,
                            sourceId: recovery.kind === "connection" ? recovery.request.sourceCanvasItemId : undefined,
                            key: createClientId(),
                          })
                        }
                      >
                        {t("characterNode.reconcileAction")}
                      </Button>
                      {!target ? (
                        <span className="text-xs text-muted-foreground">
                          {t("storyboard.missingNode")} <code>{targetId}</code>
                        </span>
                      ) : null}
                    </span>
                  );
                })}
                {eventStatus !== "live" ? (
                  <span className="workspace-sync-status" role="status">
                    {eventStatus === "failed"
                      ? t("canvas.workspace.syncRetrying")
                      : eventStatus === "recovering"
                        ? t("canvas.workspace.snapshotRestoring")
                        : t("canvas.workspace.streamConnecting")}
                  </span>
                ) : null}
              </div>
            ) : null}
          </div>
        </header>

        {resourcesOpen ? (
          <aside className="workspace-drawer" aria-label={t("canvas.workspace.resourceTitle")}>
            <div className="workspace-drawer-heading">
              <h2 className="font-semibold">{t("canvas.workspace.resourceTitle")}</h2>
              <Button
                variant="ghost"
                aria-label={t("canvas.workspace.closeDrawer")}
                className="node-action"
                onClick={() => {
                  setResourcesOpen(false);
                }}
                type="button"
              >
                {t("common.close")}
              </Button>
            </div>
            <Tabs defaultValue="PROJECT">
              <TabsList aria-label={t("canvas.workspace.resourceTitle")}>
                <TabsTrigger value="PROJECT">{t("canvas.workspace.resourceTitle")}</TabsTrigger>
                <TabsTrigger value="LIBRARY">{t("library.title")}</TabsTrigger>
              </TabsList>
              <TabsContent value="PROJECT">
                <ProjectResourceBrowser
                  projectId={projectId}
                  position={canvasCenter}
                  zIndex={placementZIndex}
                  onPlacing={canvasMutationFeedback.onMutate}
                  onPlaceError={setSaveError}
                  onPlaced={(_, itemId) => {
                    setSelectedIds([itemId]);
                    setResourcesOpen(false);
                    setSaveState("saved");
                  }}
                />
              </TabsContent>
              <TabsContent value="LIBRARY">
                <LibraryCanvasPicker projectId={projectId} position={canvasCenter} />
              </TabsContent>
            </Tabs>
            {editAgent.error ? <WorkspaceError error={editAgent.error} /> : null}
          </aside>
        ) : null}

        <section
          className={`workspace-canvas${selecting ? " is-select-tool" : " is-hand-tool"}${multiSelecting ? " is-multi-select" : ""}`}
          aria-label={t("canvas.workspace.canvasTitle")}
          ref={canvasElement}
          onPointerDownCapture={cancelCameraMotion}
          onMouseDownCapture={event => rememberPress(event.nativeEvent)}
          onTouchStartCapture={event => rememberPress(event.nativeEvent)}
          onWheelCapture={cancelCameraMotion}
          onKeyDownCapture={event => {
            if (
              canMove &&
              !draggingIds.length &&
              event.key.startsWith("Arrow") &&
              event.target instanceof Element &&
              event.target.matches(".react-flow__node.selected, .react-flow__nodesselection-rect")
            )
              nudges.current ??= new Map();
            if (
              ["Escape", " ", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"].includes(event.key) &&
              !(
                event.target instanceof Element &&
                event.target.closest("input, textarea, select, [contenteditable='true'], [role='textbox']")
              )
            ) {
              cancelCameraMotion();
            }
          }}
          onDoubleClickCapture={event => {
            if (selecting && (event.target as HTMLElement).classList.contains("react-flow__pane")) {
              openCreationMenu(event.clientX, event.clientY);
            }
          }}
        >
          <div className="canvas-feedback">
            {snapshot.isPending || canvas.isPending ? (
              <div className="canvas-message">
                <LoadingState compact label={t("canvas.workspace.canvasRestoring")} />
              </div>
            ) : null}
            {snapshot.error ? (
              <CanvasErrorNotice
                error={snapshot.error}
                title={t("canvas.feedback.loadSnapshot")}
                message={workspaceErrorMessage(snapshot.error)}
              >
                <Button variant="ghost" size="xs" type="button" onClick={() => void snapshot.refetch()}>
                  {t("common.retryRead")}
                </Button>
              </CanvasErrorNotice>
            ) : null}
            {organization.editor.error ? (
              <CanvasErrorNotice
                error={organization.editor.error}
                title={t("canvas.edit.loadGroups")}
                message={organization.editor.error.message}
              >
                <Button variant="ghost" size="xs" onClick={retryCanvasGroups}>
                  {t("common.retryRead")}
                </Button>
              </CanvasErrorNotice>
            ) : null}
            {editing.error ? (
              <CanvasErrorNotice
                error={editing.error}
                title={
                  severalBatches
                    ? t("canvas.edit.layoutPaused", { count: saveLayout.pausedBatches })
                    : t("canvas.edit.failed")
                }
                message={editing.error.message}
                dismissible={false}
                onLocate={saveLayout.error ? locateFailedLayout : undefined}
              >
                <Button
                  variant="ghost"
                  size="xs"
                  disabled={editing.busy}
                  onClick={() => {
                    void editing
                      .retry()
                      .then(saved => {
                        saveLayout.resumeAfterRetry(saved);
                        organization.clearActionError();
                      })
                      .catch(() => undefined);
                  }}
                >
                  {severalBatches ? t("canvas.edit.resumeLayouts") : t("canvas.edit.retry")}
                </Button>
                <Button
                  variant="ghost"
                  size="xs"
                  disabled={editing.busy}
                  onClick={() => {
                    editing.discardPending();
                    saveLayout.discardFailed();
                    organization.clearActionError();
                    void queryClient.invalidateQueries({ queryKey: ["canvas", projectId] });
                    void queryClient.invalidateQueries({ queryKey: ["canvas-editor", projectId] });
                  }}
                >
                  {severalBatches ? t("canvas.edit.discardLayouts") : t("canvas.edit.discardPending")}
                </Button>
              </CanvasErrorNotice>
            ) : organization.actionError ? (
              <CanvasErrorNotice
                error={organization.actionError}
                title={t("canvas.edit.failed")}
                message={organization.actionError.message}
              >
                <Button variant="ghost" size="xs" onClick={organization.clearActionError}>
                  {t("common.close")}
                </Button>
              </CanvasErrorNotice>
            ) : null}
            {organization.showPendingNotice ? (
              <div className="canvas-message">
                <LoadingState compact label={t("canvas.edit.pending")} />
              </div>
            ) : null}
            {canvas.error ? (
              <CanvasErrorNotice
                error={canvas.error}
                title={t("canvas.feedback.loadCanvas")}
                message={workspaceErrorMessage(canvas.error)}
              >
                <Button variant="ghost" size="xs" type="button" onClick={() => void canvas.refetch()}>
                  {t("common.retryRead")}
                </Button>
              </CanvasErrorNotice>
            ) : null}
            {displaySettings.persistenceError ? (
              <CanvasErrorNotice
                error={displaySettings.persistenceError}
                title={t("canvas.feedback.saveSettings")}
                message={displaySettings.persistenceError}
              >
                <Button variant="ghost" size="xs" type="button" onClick={displaySettings.retrySave}>
                  {t("canvas.settings.retrySave")}
                </Button>
              </CanvasErrorNotice>
            ) : null}
            {uploadMedia.isPending ? (
              <div className="canvas-message">
                <LoadingState compact label={t("media.upload.uploading")} />
              </div>
            ) : null}
            {uploadMedia.error ? (
              <CanvasErrorNotice
                error={uploadMedia.error}
                title={`${t("canvas.context.upload")} · ${uploadMedia.variables?.title ?? ""}`}
                message={workspaceErrorMessage(uploadMedia.error)}
              >
                <Button
                  variant="ghost"
                  size="xs"
                  type="button"
                  disabled={uploadMedia.isPending}
                  onClick={() => {
                    if (uploadProgress.current) uploadMedia.mutate(uploadProgress.current);
                  }}
                >
                  {t("common.retry")}
                </Button>
              </CanvasErrorNotice>
            ) : null}
            {addTextCard.isPending ? (
              <div className="canvas-message">
                <LoadingState compact label={t("canvas.workspace.creatingText")} />
              </div>
            ) : null}
            {addTextCard.error ? (
              <CanvasErrorNotice
                error={addTextCard.error}
                title={`${t("canvas.feedback.createCard")} · ${ARTIFACT_LABELS.TEXT}`}
                message={workspaceErrorMessage(addTextCard.error)}
              >
                <Button
                  variant="ghost"
                  size="xs"
                  type="button"
                  onClick={() => {
                    if (addTextCard.variables) addTextCard.mutate(addTextCard.variables);
                  }}
                >
                  {t("canvas.workspace.retryCreateText")}
                </Button>
              </CanvasErrorNotice>
            ) : null}
            {openAudioConversation.error ? (
              <CanvasErrorNotice
                error={openAudioConversation.error}
                title={feedbackTitle(t("media.editor.agentConversation"), [openAudioConversation.variables?.id])}
                message={workspaceErrorMessage(openAudioConversation.error)}
                onLocate={
                  canvas.data?.items.some(item => item.id === openAudioConversation.variables?.id)
                    ? () => locateFeedbackNodes([openAudioConversation.variables!.id])
                    : undefined
                }
              />
            ) : null}
            {addBlankMedia.error ? (
              <CanvasErrorNotice
                error={addBlankMedia.error}
                title={`${t("canvas.feedback.createCard")} · ${addBlankMedia.variables ? ARTIFACT_LABELS[addBlankMedia.variables.kind] : ""}`}
                message={workspaceErrorMessage(addBlankMedia.error)}
              >
                <Button
                  variant="ghost"
                  size="xs"
                  type="button"
                  disabled={addBlankMedia.isPending}
                  onClick={() => {
                    if (addBlankMedia.variables) addBlankMedia.mutate(addBlankMedia.variables);
                  }}
                >
                  {t("common.retry")}
                </Button>
              </CanvasErrorNotice>
            ) : null}
            {saveLayout.error && !editing.error && !editing.busy ? (
              <CanvasErrorNotice
                error={saveLayout.error}
                title={feedbackTitle(t("canvas.feedback.saveLayout"), layoutErrorIds)}
                message={workspaceErrorMessage(saveLayout.error)}
                onLocate={locateFailedLayout}
              />
            ) : null}
            {characterNotice ? (
              <div className="canvas-message" role="status">
                {t("characterNode.retained")}
                <Button variant="ghost" size="xs" onClick={() => setCharacterNotice(false)}>
                  {t("common.close")}
                </Button>
              </div>
            ) : null}
            {removeCharacterConnection.error ? (
              <CanvasErrorNotice
                error={removeCharacterConnection.error}
                title={t("characterNode.connectPreview")}
                message={removeCharacterConnection.error.message}
              >
                <Button
                  variant="ghost"
                  size="xs"
                  disabled={removeCharacterConnection.isPending}
                  onClick={() => {
                    if (removeCharacterConnection.variables)
                      removeCharacterConnection.mutate(removeCharacterConnection.variables);
                  }}
                >
                  {t("common.retry")}
                </Button>
              </CanvasErrorNotice>
            ) : null}
            {connectInput.error ? (
              <CanvasErrorNotice
                error={connectInput.error}
                title={feedbackTitle(t("canvas.feedback.connect"), connectionErrorIds)}
                message={workspaceErrorMessage(connectInput.error)}
                onLocate={
                  connectionErrorIds.some(id => canvas.data?.items.some(item => item.id === id))
                    ? () => locateFeedbackNodes(connectionErrorIds)
                    : undefined
                }
              >
                <Button
                  variant="ghost"
                  size="xs"
                  type="button"
                  disabled={connectInput.isPending}
                  onClick={() => {
                    if (connectInput.variables) connectInput.mutate(connectInput.variables);
                  }}
                >
                  {t("common.retry")}
                </Button>
              </CanvasErrorNotice>
            ) : null}
            {blockedRemoval ? (
              <CanvasErrorNotice
                error={blockedRemoval.error}
                title={feedbackTitle(t("common.unsavedChanges"), [blockedRemoval.id])}
                message={t("canvas.edit.draftsPending")}
                onLocate={() => locateFeedbackNodes([blockedRemoval.id])}
              />
            ) : null}
            {removeItem.error ? (
              <CanvasErrorNotice
                error={removeItem.error}
                title={feedbackTitle(t("canvas.feedback.remove"), [removeItem.variables?.id])}
                message={workspaceErrorMessage(removeItem.error)}
                onLocate={
                  canvas.data?.items.some(item => item.id === removeItem.variables?.id)
                    ? () => locateFeedbackNodes([removeItem.variables!.id])
                    : undefined
                }
              />
            ) : null}
            {toggleLocked.error ? (
              <CanvasErrorNotice
                error={toggleLocked.error}
                title={feedbackTitle(t("canvas.feedback.lock"), [toggleLocked.variables?.id])}
                message={workspaceErrorMessage(toggleLocked.error)}
                onLocate={
                  canvas.data?.items.some(item => item.id === toggleLocked.variables?.id)
                    ? () => locateFeedbackNodes([toggleLocked.variables!.id])
                    : undefined
                }
              />
            ) : null}
          </div>
          <ReactFlow<WorkspaceNode>
            // Keyboard focus return must preserve the view, including offscreen nodes.
            autoPanOnNodeFocus={false}
            colorMode="dark"
            connectOnClick={false}
            connectionLineComponent={connectionPreview}
            connectionRadius={CANVAS_CONNECTION_RADIUS}
            deleteKeyCode={null}
            edges={relationEdges}
            edgeTypes={edgeTypes}
            isValidConnection={connection => isWorkspaceConnectionValid(canvas.data?.items ?? [], connection)}
            onDragOver={event => {
              if (event.dataTransfer.types.includes(CHARACTER_DRAG_TYPE)) {
                event.preventDefault();
                event.dataTransfer.dropEffect = "copy";
              }
            }}
            onDrop={event => {
              const profileId = event.dataTransfer.getData(CHARACTER_DRAG_TYPE);
              if (!profileId || project.data?.status !== "ACTIVE") return;
              event.preventDefault();
              const point = flow.current?.screenToFlowPosition({ x: event.clientX, y: event.clientY });
              if (point) setCharacterPlacement({ point, profileId });
            }}
            minZoom={CANVAS_MIN_ZOOM}
            nodes={nodes}
            nodeTypes={nodeTypes}
            nodesConnectable={selecting}
            elementsSelectable={selecting}
            panOnDrag={!selecting}
            panActivationKeyCode={null}
            selectionKeyCode={selecting ? "Shift" : null}
            nodeClickDistance={CANVAS_POINTER_THRESHOLD}
            nodeDragThreshold={CANVAS_POINTER_THRESHOLD}
            onBeforeDelete={handleBeforeDelete}
            onConnect={connection => connectInputMutate(connection)}
            onConnectEnd={handleConnectEnd}
            onConnectStart={handleConnectStart}
            zIndexMode="manual"
            selectNodesOnDrag={false}
            onNodeDragStart={(event, node, moving) => {
              const origins = new Map<
                string,
                { x: number; y: number; members: { id: string; x: number; y: number }[] }
              >();
              const ids = new Set<string>();
              for (const current of moving?.length ? moving : [node]) {
                const groupId = canvasGroupIdFromNodeId(current.id);
                if (groupId) {
                  // A prior drop into this group can still be awaiting its receipt.
                  const frame = organization.projection.groups.find(entry => entry.id === current.id);
                  const members = (frame?.memberIds ?? []).flatMap(id => {
                    const item = itemsById.get(id);
                    const draft = useCanvasStore.getState().drafts[id];
                    return item ? [{ id, x: draft?.x ?? item.x, y: draft?.y ?? item.y }] : [];
                  });
                  origins.set(current.id, { ...current.position, members });
                  members.forEach(member => ids.add(member.id));
                } else ids.add(current.id);
              }
              groupDragOrigins.current = origins;
              dragGroupFrames.current = organization.projection.groups;
              setGroupDropTargetId(null);
              raise(ids);
              setDraggingIds([...ids]);
              if (startDrag(event, flow.current?.getZoom() ?? 1)) {
                // A short flick can contain just one move before release.
                handleNodesChange(
                  (moving?.length ? moving : [node]).map(current => ({
                    type: "position",
                    id: current.id,
                    position: current.position,
                    dragging: true,
                  })),
                );
              }
            }}
            onNodeDrag={(_, node, moving) => {
              const target = groupDragOrigins.current.size
                ? undefined
                : canvasGroupDropTarget(
                    dragGroupFrames.current,
                    draggedMemberLayouts(moving?.length ? moving : [node]),
                  );
              setGroupDropTargetId(target?.group.id ?? null);
            }}
            onNodeDragStop={(_, node, moving) => {
              const target = groupDragOrigins.current.size
                ? undefined
                : canvasGroupDropTarget(
                    dragGroupFrames.current,
                    draggedMemberLayouts(moving?.length ? moving : [node]),
                  );
              const updates = new Map<string, { item: CanvasItem; patch: LayoutPatch }>();
              for (const moved of moving?.length ? moving : [node]) {
                const origin = groupDragOrigins.current.get(moved.id);
                const position = dragPosition(moved.position);
                const members = origin
                  ? origin.members.map(member => ({
                      id: member.id,
                      x: member.x + position.x - origin.x,
                      y: member.y + position.y - origin.y,
                    }))
                  : [{ id: moved.id, ...position }];
                for (const member of members) {
                  const item = itemsById.get(member.id);
                  if (!item || item.locked) continue;
                  const patch = {
                    x: member.x,
                    y: member.y,
                    ...effectiveNodeSize(item),
                    ...(target ? { groupId: target.group.id } : {}),
                  };
                  updates.set(item.id, { item, patch });
                }
              }
              finishDrag();
              groupDragOrigins.current.clear();
              dragGroupFrames.current = [];
              setGroupDropTargetId(null);
              setDraggingIds([]);
              clearSelection();
              if (updates.size) {
                const batch = [...updates.values()];
                updateDrafts(new Map(batch.map(({ item, patch }) => [item.id, patch])));
                saveGesture(batch);
              }
            }}
            onNodeClick={(event, node) => {
              if (!selecting || event.metaKey || event.ctrlKey || event.shiftKey) return;
              if (
                event.target instanceof Element &&
                event.target.closest(
                  "button, a, input, textarea, select, summary, [role='button'], [contenteditable]:not([contenteditable='false'])",
                )
              )
                return;
              // An ordinary click explicitly focuses a card, even if it was the only box-selected card.
              setSelectedIds([node.id]);
              if (node.type !== "canvasCard") return;
              if (
                event.detail > 0 &&
                event.target instanceof Element &&
                event.target.closest(".content-card-body, .content-card-empty")
              ) {
                cancelPendingFocus();
                if (event.detail === 1)
                  bodyFocusTimer.current = window.setTimeout(() => focusNodeForEditing(node), TEXT_BODY_FOCUS_DELAY);
              } else focusNodeForEditing(node);
            }}
            onPaneClick={clearSelection}
            onSelectionStart={() => {
              clearSelection();
              boxSelectionActive.current = true;
            }}
            onSelectionEnd={() => {
              boxSelectionActive.current = false;
            }}
            onPointerCancel={() => {
              boxSelectionActive.current = false;
            }}
            onPaneContextMenu={event => {
              event.preventDefault();
              const rect = canvasElement.current?.getBoundingClientRect();
              if (!rect) return;
              const point = flow.current?.screenToFlowPosition({ x: event.clientX, y: event.clientY }) ?? {
                x: event.clientX - rect.left,
                y: event.clientY - rect.top,
              };
              setCreationMenu(null);
              setPaneMenu({ x: event.clientX, y: event.clientY, point });
            }}
            onNodesChange={handleNodesChange}
            onNodeDoubleClick={(event, node) => {
              if (
                node.type !== "canvasCard" ||
                !selecting ||
                (event.target instanceof Element && event.target.closest("button, a, input, textarea, select, summary"))
              )
                return;
              setSelectedIds([node.id]);
              window.requestAnimationFrame(focusArtifactEditor);
            }}
            onEdgesChange={handleEdgesChange}
            onInit={instance => {
              flow.current = instance;
              setFlowReady(true);
            }}
            onMoveStart={event => {
              if (event) {
                cancelCameraMotion();
                clearSelection();
              }
            }}
            selectionOnDrag={selecting}
            selectionMode={SelectionMode.Partial}
            ariaLabelConfig={{
              "controls.ariaLabel": t("canvas.workspace.viewportControls"),
              "controls.zoomIn.ariaLabel": t("canvas.workspace.zoomIn"),
              "controls.zoomOut.ariaLabel": t("canvas.workspace.zoomOut"),
              "controls.fitView.ariaLabel": t("canvas.workspace.fitView"),
              "controls.interactive.ariaLabel": t("canvas.workspace.toggleInteraction"),
              "minimap.ariaLabel": t("canvas.workspace.minimap"),
            }}
            panOnScroll={preferences.panOnScroll}
            zoomOnScroll={!preferences.panOnScroll}
            zoomOnDoubleClick={false}
          >
            {editorOpen && selectedItems[0]?.artifact ? (
              // NodeToolbar keeps the editor in screen pixels below the focused node.
              <NodeToolbar
                nodeId={selectedItems[0].id}
                isVisible
                position={Position.Bottom}
                offset={EDITOR_NODE_GAP}
                style={{
                  // Keep the editor mounted while connecting so unsaved prompts survive the gesture.
                  display: connectGesture ? "none" : undefined,
                }}
                className="workspace-media-toolbar nodrag nowheel nopan"
              >
                <EditorScrollContext value={{ offsets: editorOffsets, itemId: selectedItems[0].id }}>
                  <CanvasEditorOverlay>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label={t("canvas.workspace.closeEditor")}
                      className="workspace-bottom-close"
                      onClick={closeSelectionEditor}
                      type="button"
                    >
                      <X size={15} />
                    </Button>
                    {selectedItems[0].artifact.kind === "IMAGE" ||
                    selectedItems[0].artifact.kind === "VIDEO" ||
                    selectedItems[0].artifact.kind === "AUDIO" ? (
                      <MediaDraftEditor
                        key={selectedItems[0].id}
                        artifact={selectedItems[0].artifact}
                        canvasItemId={selectedItems[0].id}
                        onOpenAgentConversation={
                          selectedItems[0].artifact.kind === "AUDIO" && selectedItems[0].selectedVersionId
                            ? () => {
                                const source = selectedItems[0];
                                if (source) openAudioConversation.mutate(source);
                              }
                            : undefined
                        }
                        openingAgentConversation={openAudioConversation.isPending}
                      />
                    ) : null}
                    {selectedItems[0].artifact.kind === "TEXT" ? (
                      <TextGenerationEditor
                        key={selectedItems[0].id}
                        artifact={selectedItems[0].artifact}
                        canvasItemId={selectedItems[0].id}
                      />
                    ) : null}
                  </CanvasEditorOverlay>
                </EditorScrollContext>
              </NodeToolbar>
            ) : null}
            <CanvasDotBackground
              background={preferences.background}
              spacing={preferences.spacing}
              dotFeedback={preferences.dotFeedback}
            />
            <CanvasViewportControls
              hasNodes={nodes.length > 0}
              editorOpen={editorOpen}
              onFit={editorOpen ? clearSelection : undefined}
              editorZoom={
                editorOpen && selectedItems[0]
                  ? {
                      itemId: selectedItems[0].id,
                      apply: zoom => {
                        const id = selectedItems[0]?.id;
                        const node = id ? flow.current?.getNode(id) : undefined;
                        if (node?.type === "canvasCard") focusNodeForEditing(node, zoom);
                        else viewportMotion.zoomTo(zoom);
                      },
                    }
                  : undefined
              }
              navigation={viewportMotion}
            />
          </ReactFlow>
          {canvas.isSuccess && nodes.length === 0 && !snapshot.isPending && !creationMenu && !paneMenu ? (
            <Empty className="canvas-empty-state">
              <EmptyHeader>
                <EmptyMedia aria-hidden="true">
                  <BoundingBox size={24} />
                </EmptyMedia>
                <EmptyTitle>{t("canvas.empty.title")}</EmptyTitle>
              </EmptyHeader>
              <EmptyContent>
                <Button
                  className="canvas-empty-create"
                  variant="ghost"
                  size="content"
                  ripple
                  aria-haspopup="listbox"
                  onClick={openCenteredCreationMenu}
                >
                  {t("canvas.empty.addFirst")}
                  <CaretDown data-icon="inline-end" aria-hidden />
                </Button>
                <div className="canvas-empty-types" role="group" aria-label={t("canvas.tools.addCard")}>
                  {CREATION_KINDS.map(({ kind, label, icon: CreationIcon }) => (
                    <Button
                      key={kind}
                      className={`canvas-kind-${kind}`}
                      variant="ghost"
                      size="content"
                      ripple
                      disabled={kind === "TEXT" ? addTextCard.isPending : addBlankMedia.isPending}
                      onClick={() => chooseCreationKind(kind, canvasCenter(), true)}
                    >
                      <span className="ui-frame-corners" aria-hidden="true" />
                      <CreationIcon data-icon="inline-start" weight="duotone" aria-hidden="true" />
                      {label}
                    </Button>
                  ))}
                </div>
                <p className="canvas-empty-hint">{t("canvas.workspace.emptyHint")}</p>
              </EmptyContent>
            </Empty>
          ) : null}
          <CanvasPaneMenu
            position={paneMenu}
            onClose={() => setPaneMenu(null)}
            onAdd={kind => chooseCreationKind(kind, paneMenu?.point, false)}
            uploading={uploadMedia.isPending}
            creatingText={addTextCard.isPending}
            onUpload={() => {
              uploadPoint.current = paneMenu?.point ?? canvasCenter();
              setPaneMenu(null);
              uploadInput.current?.click();
            }}
            onArrange={() => {
              setPaneMenu(null);
              clearSelection();
              organizeCanvas.mutate();
            }}
            arranging={organizeCanvas.isPending || saveLayout.isPending || alignSelected.isPending}
            canArrange={
              canvas.isSuccess && canvasConnections.isSuccess && (canvas.data?.items ?? []).some(item => !item.locked)
            }
            canPaste={organization.canPaste && !organization.busy}
            onPaste={() => {
              const point = paneMenu?.point;
              setPaneMenu(null);
              void organization.pasteItems(point).catch(() => undefined);
            }}
          />
          <CanvasToolMenu
            tool={tool}
            spaceHeld={spaceHeld}
            addOpen={creationMenu?.fromRail}
            onToolChange={setTool}
            onAdd={openDockCreationMenu}
          >
            <ToolHint label={t("canvas.edit.undo")} shortcut="Ctrl/⌘ Z">
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={t("canvas.edit.undo")}
                aria-description={t("canvas.edit.historyHint")}
                aria-keyshortcuts="Control+Z Meta+Z"
                disabled={!editing.canUndo || saveLayout.isPending || organization.busy}
                onClick={() => void editing.replay("UNDO").catch(() => undefined)}
              >
                <ArrowCounterClockwise />
              </Button>
            </ToolHint>
            <ToolHint label={t("canvas.edit.redo")} shortcut="Ctrl/⌘ Shift Z">
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={t("canvas.edit.redo")}
                aria-keyshortcuts="Control+Shift+Z Meta+Shift+Z Control+Y"
                disabled={!editing.canRedo || saveLayout.isPending || organization.busy}
                onClick={() => void editing.replay("REDO").catch(() => undefined)}
              >
                <ArrowClockwise />
              </Button>
            </ToolHint>
            <Separator />
            <ToolHint label={t("canvas.group.create")} shortcut="Ctrl/⌘ G">
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={t("canvas.group.create")}
                disabled={
                  !selectedItems.length ||
                  selectedItems.length > CANVAS_EDIT_ITEM_LIMIT ||
                  organization.busy ||
                  saveLayout.isPending ||
                  !organization.editor.isSuccess
                }
                onClick={organization.requestGroup}
              >
                <FolderSimple />
              </Button>
            </ToolHint>

            <ToolHint label={t("director.title")}>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={t("director.title")}
                disabled={addBlankMedia.isPending || !canvas.isSuccess}
                onClick={() =>
                  addBlankMedia.mutate({ kind: "IMAGE", point: canvasCenter(), centerAtPoint: true, director: true })
                }
              >
                <Cube />
              </Button>
            </ToolHint>
            <CanvasSettingsMenu {...displaySettings} editorOpen={editorOpen} />
          </CanvasToolMenu>
          {storyboardOpen ? (
            <StoryboardWorkbench
              projectId={projectId}
              items={canvas.data?.items ?? []}
              onClose={() => setStoryboardOpen(false)}
              onOpenNode={item => {
                // Panel drafts live in Zustand and remain available after editing this one production node.
                setStoryboardOpen(false);
                setSelectedIds([item.id], CANVAS_SELECTION_MODE.SINGLE);
                const node = nodes.find(candidate => candidate.id === item.id);
                if (node?.type === "canvasCard") focusNodeForEditing(node);
                window.requestAnimationFrame(focusArtifactEditor);
              }}
            />
          ) : null}
          {directorItem?.artifact ? (
            <DirectorWorkbench
              key={directorItem.id}
              projectId={projectId}
              artifactId={directorItem.artifact.id}
              canvasItemId={directorItem.id}
              expectedVersion={directorItem.version}
              sourceVersionId={directorItem.selectedVersionId}
              sourceTitle={directorItem.title}
              initialScene={directorItem.selectedVersion?.frozenInput?.directorScene}
              onClose={() => setDirectorItem(null)}
            />
          ) : null}
          {creationMenu ? (
            <Command
              loop
              shouldFilter={false}
              tabIndex={-1}
              className="workspace-create-menu h-auto"
              data-centered={centeredChooser}
              ref={creationMenuElement}
              style={{
                width: CREATION_MENU_WIDTH,
                ...(centeredChooser ? {} : { left: creationMenu.x, top: creationMenu.y }),
              }}
            >
              <CommandList label={t("canvas.tools.addCard")}>
                <CommandGroup
                  heading={t(
                    creationMenu.connectionSource === null
                      ? "canvas.workspace.unsupportedConnection"
                      : creationMenu.point.groupId
                        ? "canvas.group.addNode"
                        : "canvas.tools.addCard",
                  )}
                >
                  {CREATION_KINDS.map(({ kind, label, icon: CreationIcon }) => (
                    <CommandItem
                      key={kind}
                      className={`canvas-kind-${kind}`}
                      value={kind}
                      disabled={
                        creationMenu.connectionSource === null ||
                        (creationMenu.connectionSource !== undefined && kind === "TEXT") ||
                        (kind === "TEXT" ? addTextCard.isPending : addBlankMedia.isPending)
                      }
                      onSelect={() => chooseCreationKind(kind, creationMenu?.point)}
                    >
                      <CreationIcon weight="duotone" aria-hidden="true" />
                      <span>{label}</span>
                    </CommandItem>
                  ))}
                </CommandGroup>
              </CommandList>
            </Command>
          ) : null}
          {nodeActionsVisible && multiSelecting && selectedItems.length > 0 ? (
            <div
              className="workspace-selection-toolbar nodrag nowheel nopan"
              role="group"
              aria-label={t("canvas.workspace.bulkActions")}
            >
              <span className="workspace-selection-count">
                <SelectionAll aria-hidden />
                {t("canvas.selection.count", { "0": selectedItems.length })}
              </span>
              <Separator orientation="vertical" className="data-[orientation=vertical]:h-5" />
              <div className="workspace-selection-actions">
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={organization.busy || selectedItems.length > CANVAS_EDIT_ITEM_LIMIT || saveLayout.isPending}
                  onClick={() => void organization.duplicateItems().catch(() => undefined)}
                >
                  <CopySimple data-icon="inline-start" />
                  {t("canvas.edit.duplicate")}
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={organization.busy || selectedItems.length > CANVAS_EDIT_ITEM_LIMIT || saveLayout.isPending}
                  onClick={() => void organization.copyItems().catch(() => undefined)}
                >
                  {t("canvas.edit.copy")}
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={
                    organization.busy ||
                    selectedItems.length > CANVAS_EDIT_ITEM_LIMIT ||
                    selectedItems.some(item => item.locked) ||
                    saveLayout.isPending
                  }
                  onClick={organization.requestGroup}
                >
                  {t("canvas.group.create")}
                </Button>
                {organization.groups.length ? (
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={
                          organization.busy || selectedItems.length > CANVAS_EDIT_ITEM_LIMIT || saveLayout.isPending
                        }
                      >
                        {t("canvas.group.actions")}
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent>
                      <DropdownMenuGroup>
                        {organization.groups.map(group => (
                          <DropdownMenuItem
                            key={group.id}
                            onSelect={() => void organization.moveToGroup(group.id).catch(() => undefined)}
                          >
                            {group.name}
                          </DropdownMenuItem>
                        ))}
                        <DropdownMenuItem
                          disabled={!selectedItems.some(item => item.groupId)}
                          onSelect={() => void organization.ungroup().catch(() => undefined)}
                        >
                          {t("canvas.group.ungroup")}
                        </DropdownMenuItem>
                      </DropdownMenuGroup>
                    </DropdownMenuContent>
                  </DropdownMenu>
                ) : null}

                <Button
                  variant="ghost"
                  size="sm"
                  className="rounded-full"
                  disabled={Boolean(compositionUnavailable)}
                  title={compositionUnavailable ?? t("canvas.workspace.compositionHint")}
                  onClick={() => requestVideoComposition(selectedItems)}
                  type="button"
                >
                  <Sparkle data-icon="inline-start" />
                  {t("canvas.workspace.composeVideo")}
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={!selectedVideos.length || selectedVideos.some(item => !item.selectedVersionId)}
                  onClick={() => setVideoEditIds(selectedVideos.map(item => item.id))}
                  type="button"
                >
                  {t("video.edit.title")}
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  className="rounded-full"
                  disabled={
                    selectedItems.length < 2 ||
                    alignSelected.isPending ||
                    organization.busy ||
                    saveLayout.isPending ||
                    Boolean(editing.error)
                  }
                  onClick={() => alignSelected.mutate()}
                  type="button"
                >
                  <AlignLeftSimple data-icon="inline-start" />
                  {t("canvas.workspace.alignLeft")}
                </Button>
              </div>
              <Separator orientation="vertical" className="data-[orientation=vertical]:h-5" />
              <Button
                variant="ghost"
                size="icon-sm"
                className="rounded-full"
                aria-label={t("canvas.workspace.closeEditor")}
                onClick={() => setSelectedIds([])}
                type="button"
              >
                <X />
              </Button>
            </div>
          ) : null}
          <AgentChatDock
            open={agentChatOpen}
            onOpenChange={openAgentChat}
            data={
              director
                ? {
                    agent: director,
                    projectId,
                    activeRun: snapshot.data?.activeRun ?? null,
                    canvasNodeCount: canvas.data?.items.length ?? 0,
                    selectedNodeCount: selectedItems.length,
                    runRequest: agentRunRequest,
                    onRunRequestHandled: id => setAgentRunRequest(request => (request?.id === id ? null : request)),
                    onUpdateAgent: handleUpdateAgent,
                    updatingAgent: editAgent.isPending,
                    updateAgentError: editAgent.variables?.agent.id === director.id ? editAgent.error : null,
                  }
                : null
            }
            loading={snapshot.isPending || ensureDirector.isPending}
            error={ensureDirector.error ?? snapshot.error}
            onRetry={() => {
              if (snapshot.isError) void snapshot.refetch();
              else ensureDirector.mutate();
            }}
          />
        </section>
        {organization.dialog ? (
          <CanvasGroupRenameDialog
            key={organization.dialog.mode === "rename" ? organization.dialog.group.id : "create-group"}
            initialName={organization.dialog.mode === "rename" ? organization.dialog.group.name : ""}
            mode={organization.dialog.mode}
            busy={organization.busy}
            retrying={Boolean(editing.error)}
            onSave={organization.saveGroup}
            onClose={organization.closeDialog}
          />
        ) : null}
        {characterPlacement ? (
          <CharacterNodePlacementDialog
            projectId={projectId}
            point={characterPlacement.point}
            initialProfileId={characterPlacement.profileId}
            zIndex={placementZIndex}
            readOnly={characterNarrow || project.data?.status !== "ACTIVE"}
            readOnlyHint={characterNarrow ? t("canvas.workspace.viewportHint") : undefined}
            onClose={() => setCharacterPlacement(null)}
            onManage={() => setCharactersOpen(true)}
            onPlaced={item => {
              queryClient.setQueryData<Canvas>(["canvas", projectId], current => ({
                items: [...(current?.items ?? []).filter(entry => entry.id !== item.id), item],
              }));
              setSelectedIds([item.id], CANVAS_SELECTION_MODE.SINGLE);
              setCharacterPlacement(null);
              void queryClient.invalidateQueries({ queryKey: ["canvas-editor", projectId] });
            }}
          />
        ) : null}
        {characterEditorItem ? (
          <CharacterNodeEditor
            projectId={projectId}
            item={characterEditorItem}
            readOnly={characterNarrow || project.data?.status !== "ACTIVE"}
            readOnlyHint={characterNarrow ? t("canvas.workspace.viewportHint") : undefined}
            onClose={() => setCharacterEditorId(null)}
          />
        ) : null}
        {characterConnection && characterConnectionTarget ? (
          <CharacterConnectionDialog
            key={characterConnection.key}
            projectId={projectId}
            source={canvas.data?.items.find(item => item.id === characterConnection.sourceId)}
            target={characterConnectionTarget}
            readOnly={characterNarrow || project.data?.status !== "ACTIVE"}
            readOnlyHint={characterNarrow ? t("canvas.workspace.viewportHint") : undefined}
            onClose={() => setCharacterConnection(null)}
          />
        ) : null}
        {charactersOpen ? (
          <CharacterManagerDialog projectId={projectId} onClose={() => setCharactersOpen(false)} />
        ) : null}
        {videoEditIds ? (
          <VideoEditDialog
            projectId={projectId}
            items={canvas.data?.items ?? []}
            initialIds={videoEditIds}
            onClose={() => setVideoEditIds(null)}
          />
        ) : null}
        <div className="workspace-narrow-warning">
          <Info aria-hidden="true" size={16} />
          <span>{t("canvas.workspace.viewportHint")}</span>
        </div>
      </main>
    </CanvasEditingContext.Provider>
  );
}

function CanvasCardContents({ data, selected }: NodeProps<CanvasNode>) {
  useLocale();
  const halo = data.connectionTarget ? (
    <span className={`canvas-connection-halo canvas-connection-halo--${data.connectionTarget}`} />
  ) : null;
  const selectionControl = data.multiSelecting ? (
    <CanvasSelectionCheckbox
      title={data.item.title}
      selected={selected}
      onToggle={() => data.onToggleSelection(data.item.id)}
    />
  ) : null;
  const artifact = data.item.artifact;
  if (data.item.characterNode)
    return (
      <>
        <CanvasHandle id="artifact-output" label={t("characterNode.connectPurpose")} />
        {halo}
        {selectionControl}
        <CharacterCanvasCard
          item={data.item}
          projectId={data.projectId}
          selected={selected || data.dragging}
          toolbarVisible={data.toolbarVisible}
          overlapAction={data.overlapAction}
          onEdit={() => data.onEditCharacter(data.item)}
          onDuplicate={() => data.onDuplicate(data.item)}
          onRemove={() => data.onRemove(data.item)}
          onToggleLocked={() => data.onToggleLocked(data.item)}
          onPreviewTarget={data.onPreviewCharacterTarget}
          readOnly={data.characterReadOnly}
          onConnectTarget={targetId => data.onConnectCharacterTarget(data.item.id, targetId)}
        >
          <NodeResizer
            isVisible={selected && data.toolbarVisible && data.resizable && !data.characterReadOnly}
            minWidth={320}
            minHeight={300}
            onResizeEnd={(_, layout) => data.onResizeEnd(data.item.id, layout)}
          />
        </CharacterCanvasCard>
      </>
    );
  if (!artifact) return null;
  const cardProps = {
    artifact,
    item: data.item,
    selected: selected || data.dragging,
    locked: data.item.locked,
    toolbarVisible: data.toolbarVisible,
    overlapAction: data.overlapAction,
    children: (
      <NodeResizer
        isVisible={selected && data.toolbarVisible && data.resizable}
        {...(data.mediaAspectRatio === undefined
          ? {
              minHeight: MIN_ARTIFACT_CARD_SIZE,
              minWidth: MIN_ARTIFACT_CARD_SIZE,
              maxWidth: CANVAS_MAX_SIZE,
              maxHeight: CANVAS_MAX_SIZE,
            }
          : imageNodeResizeBounds(data.mediaAspectRatio))}
        keepAspectRatio={data.mediaAspectRatio !== undefined}
        onResizeEnd={(_, layout) => data.onResizeEnd(data.item.id, layout)}
      />
    ),
  };
  return (
    <>
      <CanvasHandle id="artifact-input" />
      <CanvasHandle id="artifact-output" />
      {halo}
      {selectionControl}
      {artifact.kind === "IMAGE" || artifact.kind === "VIDEO" || artifact.kind === "AUDIO" ? (
        <MediaCanvasCard
          {...cardProps}
          onEdit={focusArtifactEditor}
          onDuplicate={() => data.onDuplicate(data.item)}
          onMakeMV={() => data.onMakeMV(data.item)}
          onComposeVideo={() => data.onComposeVideo(data.item)}
          onEditVideo={() => data.onEditVideo(data.item)}
          compositionDisabledReason={data.compositionDisabledReason}
        />
      ) : (
        <ContentCanvasCard
          {...cardProps}
          // A double click can still arrive when the post-drag click was suppressed.
          onEditStart={() => useCanvasStore.getState().setSelectedIds([data.item.id])}
          onActiveBodyChange={data.onActiveBodyChange}
          onPendingBodyChange={data.onPendingBodyChange}
          onDuplicate={() => data.onDuplicate(data.item)}
        />
      )}
      {data.characterLabel ? (
        <div className="pointer-events-none absolute bottom-1 left-1 flex max-w-full flex-wrap gap-1">
          <Badge variant="secondary" className="max-w-full truncate">
            {data.characterLabel}
          </Badge>
          {data.characterNeedsReview ? <Badge variant="outline">{t("character.needsReview")}</Badge> : null}
        </div>
      ) : null}
    </>
  );
}

// Position and size live on React Flow's wrapper, outside the card contents.
const CanvasCardNode = memo(
  CanvasCardContents,
  (previous, next) => previous.data === next.data && previous.selected === next.selected,
);

function isWorkspaceConnectionValid(items: CanvasItem[], connection: Connection | Edge) {
  return characterConnectionForGesture(items, connection) !== null || isCanvasConnectionValid(items, connection);
}

const nodeTypes = { canvasCard: CanvasCardNode, canvasGroup: CanvasGroupNode };

function SaveBadge({ state, animated }: { state: "saved" | "saving" | "failed" | "conflict"; animated: boolean }) {
  useLocale();
  const labels = {
    saved: t("canvas.workspace.layoutSaved"),
    saving: t("canvas.workspace.layoutSaving"),
    failed: t("canvas.workspace.saveFailed"),
    conflict: t("canvas.workspace.contentConflict"),
  };
  const StatusIcon = state === "saved" ? CheckCircle : WarningCircle;
  return (
    <span className={`save-badge save-badge-${state}`} aria-live="polite">
      {state === "saving" ? <ActivityIndicator animated={animated} /> : <StatusIcon aria-hidden />}
      {labels[state]}
    </span>
  );
}

function WorkspaceError({ error }: { error: Error }) {
  useLocale();
  return (
    <p className="mt-3 rounded-xl bg-red-50 p-3 text-xs text-red-800" role="alert">
      {workspaceErrorMessage(error)}
    </p>
  );
}

function workspaceErrorMessage(error: Error): string {
  return error instanceof ApiError || error instanceof CanvasConnectionError
    ? error.message
    : t("canvas.workspace.actionFailed");
}
