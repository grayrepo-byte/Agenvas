import { createClientId } from "../../shared/lib/clientId";
import { Popover as PopoverPrimitive } from "radix-ui";
import {
  Popover as ParameterPopover,
  PopoverTrigger,
  PopoverContent,
  PopoverAnchor,
} from "../../shared/ui/primitives/popover";
import { ToggleGroup, ToggleGroupItem } from "../../shared/ui/primitives/toggle-group";
import { FieldSet, FieldLegend } from "../../shared/ui/primitives/field";
import { Switch } from "../../shared/ui/primitives/switch";
import {
  ArrowUp,
  Camera,
  CaretDown,
  Check,
  Coins,
  CheckCircle,
  ImageSquare,
  SquaresFour,
  Users,
  MagicWand,
  MusicNotes,
  PaintBrush,
  SlidersHorizontal,
  VideoCamera,
  X,
} from "@/shared/ui/icons";
import { MediaThumbnail } from "@/shared/ui/MediaThumbnail";
import { PlaceholderIcon } from "@/shared/ui/PlaceholderIcon";
import { useMutation, useMutationState, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCanvasStore, type MediaRunIntent } from "./canvasStore";
import type { CSSProperties, FormEvent } from "react";
import { lazy, Suspense, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  HTTP_STATUS,
  ApiError,
  assetContentUrl,
  cancelQueuedDirectMediaTask,
  createArtifact,
  getDirectMediaQueueStatus,
  assetThumbnailUrl,
  getAssetMetadata,
  listArtifactVersions,
  listArtifacts,
  listCanvasItems,
  listCanvasConnections,
  listDirectMediaTasks,
  removeMediaDraftMediaInput,
  replaceMediaDraftInputs,
  runMediaDraft,
  saveMediaDraft,
  uploadAudioAsset,
  uploadImageAsset,
  uploadVideoAsset,
  type Artifact,
  type MediaCapability,
  type MediaDraft,
  type SaveMediaDraftRequest,
} from "../../shared/api/client";
import type { MediaTemplateImport } from "../../shared/api/client";
import { MINIMAX_H3_ADAPTER, MINIMAX_H3_RESOLUTIONS, minimaxResolutionLabel } from "../../shared/minimaxH3";
import { KLING_VIDEO_ADAPTER, KLING_VIDEO_RESOLUTIONS, klingVideoResolutionLabel } from "../../shared/kling";
import { nativeInputErrors, nativeVersionAssignable } from "../../shared/nativeMedia";
import {
  AUTODL_ADAPTER,
  publishedAutoDlResolutions,
  autoDlRatioSupported,
  resolveAutoDlWorkflow,
} from "../../shared/autodlWorkflows";
import { t, useLocale } from "../../shared/i18n";
import { estimatedMediaCost } from "../../shared/mediaPricing";
import { mediaDraftPricingInputs } from "./mediaDraftPricing";
import { mediaSettingsQueryOptions } from "./mediaDisplay";
import { isAudioFile, isVideoFile, MEDIA_FILE_ACCEPT } from "../../shared/mediaFiles";
import { LoadingState as CanvasLoadingState } from "../../shared/ui/LoadingState";
import { OptionContent } from "../../shared/ui/OptionContent";
import { Alert, AlertDescription } from "../../shared/ui/primitives/alert";
import { Button } from "../../shared/ui/primitives/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../../shared/ui/primitives/dropdown-menu";
import { Input } from "../../shared/ui/primitives/input";
import { Dialog } from "../../shared/ui/Dialog";
import { ReferenceCatalog } from "../reference-catalog/ReferenceCatalog";
import { useCatalogReferenceApplication } from "../reference-catalog/useCatalogReferenceApplication";
import { LibraryReferencePicker } from "../library/LibraryReferencePicker";
import { MediaTemplatePicker } from "../templates/MediaTemplatePicker";
import { templateDraftChanges, type TemplateApplyOptions } from "../templates/templateApplication";
import { mediaModelDetails } from "./mediaModelPresentation";
import { AudioPromptTools } from "./AudioPromptTools";
import "./MediaDraftEditor.css";
import type { CreatorInputField } from "../../shared/creatorInputs";
import {
  evaluateWorkflowFields,
  isWorkflowMediaField,
  workflowValidationErrors,
  workflowUsedVersions,
  workflowFieldValue,
  type WorkflowValue,
} from "./workflowFields";
import { WorkflowMediaInputs, WorkflowParametersDialog } from "./WorkflowDraftControls";
import { MediaReferenceSourceMenu } from "./MediaReferenceSourceMenu";
import { activeWorkflowMediaFields, workflowDefinition, workflowDraftValues } from "./workflowDraft";
import { EditorFeedbackRow } from "./EditorFeedbackRow";
import { VoiceLibrary } from "./VoiceLibrary";
import { readContentText } from "@/shared/media/artifactContent";
import { fieldsFromMediaDraft, useMediaDraftSession, useMediaDraftSessionLifecycle } from "./useMediaDraftSession";
import {
  MEDIA_TASK_REFRESH_INTERVAL_MS,
  latestMediaTask,
  occupiesMediaCard,
  canRegenerateMediaTask,
  isMediaTaskRunning,
  isVideoCompositionTask,
  isAudioTrimTask,
} from "./mediaTaskState";
import { taskErrorDetail } from "./taskErrorMessages";
import { getVoiceDisplayName, VOICES } from "@/shared/media/voiceCatalog";
import {
  ASPECT_RATIO_OPTIONS,
  VIDEO_ASPECT_RATIO_OPTIONS,
  RESOLUTION_OPTIONS,
  QUALITY_OPTIONS,
  QUALITY_LABELS,
  GENERATION_COUNT_OPTIONS,
  mediaDraftCapabilities,
  normalizedImageParameters,
  normalizedVideoParameters,
  preferredImageVideoMode,
  preferredVideoMode,
  inputsForVideoMode,
  planMediaCapabilityChange,
  type MediaDraftFields as DraftFields,
} from "./mediaDraftCapability";
import { MediaReferenceStrip } from "./MediaReferenceStrip";
import { PromptMentionEditor, referenceThumbnailKind, type PromptReference } from "./PromptMentionEditor";
import { promptForMediaInputs, removePromptReferences } from "./mediaPrompt";
import { getMediaStyleLabels, mediaStylesQueryOptions } from "../../shared/mediaStyles";
import { MediaStylePicker } from "./MediaStylePicker";
import { CharacterBindingsDialog } from "../characters/CharacterBindingsDialog";
import { encodeOptimizationPrompt, decodeOptimizationPrompt } from "./videoPromptOptimization";
import { VideoPromptOptimizationDialog } from "./VideoPromptOptimizationDialog";
import { appendVideoPrompt } from "./videoPromptAppend";
import { PromptInputPreview } from "./PromptInputPreview";
import { composePromptInputs, projectPromptInputs } from "./canvasPromptInputs";

const VideoPromptPresetsDialog = lazy(() =>
  import("./VideoPromptPresetsDialog").then(module => ({ default: module.VideoPromptPresetsDialog })),
);

const MAX_PROMPT_LENGTH = 20000;
const MAX_AUDIO_PROMPT_LENGTH = 3000;
const MAX_MEDIA_INPUTS = 14;
const MAX_RUNNINGHUB_INPUT_BYTES = 30 * 1024 * 1024;
const MIN_VIDEO_SECONDS = 1;
const MAX_VIDEO_SECONDS = 30;
const MAX_ARTIFACT_TITLE_LENGTH = 160;
const REFERENCE_PICKER_GAP_PX = 10;
const PICKER_VIEWPORT_MARGIN_PX = 12;
const INPUT_COLORS = [
  "#F15CAF",
  "#67C7F3",
  "#F1B95C",
  "#8DD17E",
  "#A98AF7",
  "#F27979",
  "#56C8B5",
  "#D98BD9",
  "#E56B3F",
  "#4DB6E5",
  "#B8D84A",
  "#8C7AE6",
  "#E7A93D",
  "#4FC38D",
] as const;
const QUEUE_LABELS = {
  get WAITING_WORKER() {
    return t("media.editor.waitingForWorker");
  },
  get NOT_QUEUED() {
    return t("media.editor.notQueued");
  },
} as const;
const ASPECT_RATIO_LABELS: Readonly<Record<(typeof ASPECT_RATIO_OPTIONS)[number], string>> = {
  "1:1": "1:1",
  "2:3": "2:3",
  "3:2": "3:2",
  "9:16": "9:16",
  "16:9": "16:9",
  "3:4": "3:4",
  "4:3": "4:3",
  "21:9": "21:9",
  get AUTO() {
    return t("common.automatic");
  },
};
const VIDEO_MODE_OPTIONS = [
  {
    value: "TEXT",
    get label() {
      return t("media.editor.textToVideo");
    },
    get description() {
      return t("media.editor.textOnlyHint");
    },
    needsImage: false,
  },
  {
    value: "GENERAL_REFERENCE",
    get label() {
      return t("common.mixedReference");
    },
    get description() {
      return t("media.editor.mixedReferencesHint");
    },
    needsImage: true,
  },
  {
    value: "START_END",
    get label() {
      return t("common.startEndFrames");
    },
    get description() {
      return t("media.editor.startFrameHint");
    },
    needsImage: true,
  },
] as const;
type Popover =
  "models" | "modes" | "parameters" | "assetReferences" | "canvasReferences" | "libraryReferences" | "voices";
type UploadProgress = { assetId?: string; createKey: string };
type AssetReferenceCommit = {
  fieldsAtStart: DraftFields;
  nextFields: DraftFields;
  request: SaveMediaDraftRequest;
};
type VideoInputMode = NonNullable<MediaDraft["videoInputMode"]>;

function imageAssetId(content: unknown) {
  const value = readContentText(content, "assetId");
  return value.trim() ? value : null;
}

function uploadArtifactTitle(file: File) {
  const withoutExtension = file.name.replace(/\.[^.]+$/, "").trim();
  return (withoutExtension || t("media.uploadImage")).slice(0, MAX_ARTIFACT_TITLE_LENGTH);
}

/** Conditional prompt availability must use the same effective duration as the visible workflow. */
function mediaDraftDuration(
  fields: DraftFields,
  capability: MediaCapability | undefined,
  workflow: ReturnType<typeof workflowDefinition>,
) {
  const declaredInputs = capability?.settings.nativeInputs ?? capability?.settings.klingInputs;
  if (declaredInputs && !declaredInputs.some(field => field.source === "DURATION_SECONDS")) return null;
  const workflowDuration = workflow?.fields.find(field => field.source === "DURATION_SECONDS")?.defaultValue;
  return (
    fields.durationSeconds ??
    capability?.settings.defaultDurationSeconds ??
    (typeof workflowDuration === "number" ? workflowDuration : null)
  );
}

function MediaReferenceThumbnail({
  index,
  color,
  thumbnailUrl,
  accessibleLabel,
  connected,
  role,
  busy,
  reorderable,
  onRemove,
}: {
  index: number;
  color: string;
  thumbnailUrl?: string;
  accessibleLabel: string;
  role: PromptReference["role"];
  connected: boolean;
  busy: boolean;
  reorderable: boolean;
  onRemove: () => void;
}) {
  useLocale();
  return (
    <div
      className="media-draft-reference-chip"
      style={{ "--reference-color": color } as CSSProperties}
      role="listitem"
      aria-label={t("media.editor.inputLabel", { "0": accessibleLabel, "1": index + 1 })}
      data-reorderable={reorderable ? "true" : undefined}
      {...(reorderable ? { tabIndex: 0, "aria-keyshortcuts": "ArrowLeft ArrowRight" } : {})}
      title={accessibleLabel}
    >
      <MediaThumbnail kind={referenceThumbnailKind(role)} src={thumbnailUrl} />
      <span className="media-draft-reference-index" aria-hidden="true">
        {index + 1}
      </span>
      <Button
        variant="media-overlay"
        data-tone="danger"
        size="icon-sm"
        className="media-draft-reference-remove"
        type="button"
        aria-label={t("media.editor.removeNamedInput", { "0": accessibleLabel })}
        disabled={busy}
        title={connected ? t("media.editor.removeInputAndRelations") : t("media.editor.removeInput")}
        onClick={onRemove}
      >
        <X size={13} />
      </Button>
    </div>
  );
}

function ReferenceChoiceThumbnail({
  projectId,
  choice,
}: {
  projectId: string;
  choice: { kind: Artifact["kind"]; assetId: string };
}) {
  // Audio references have no archived image cover.
  const kind = choice.kind === "AUDIO" ? "audio" : choice.kind === "VIDEO" ? "video" : "image";
  const src =
    kind === "audio" ? undefined : (kind === "video" ? assetThumbnailUrl : assetContentUrl)(projectId, choice.assetId);
  return (
    <span className="media-draft-reference-option-thumbnail">
      <MediaThumbnail kind={kind} src={src} loading="lazy" />
    </span>
  );
}

function FixedImageParameter({ label, value }: { label: string; value: string }) {
  return (
    <p className="media-draft-fixed-image-setting">
      <strong>{label}</strong>
      <span>{value}</span>
    </p>
  );
}

/**
 * Attachment chips, raised pickers and compact task rows adapt Beautiful UI's PromptBar / TaskRows.
 * https://github.com/slev12397/beautiful-ui (MIT, Shane Levine; see beautiful-ui-LICENSE.txt).
 * All states come from persisted drafts/tasks; the source's scripted demo sequences are not used.
 */
export function MediaDraftEditor({
  artifact,
  canvasItemId,
  onOpenAgentConversation,
  openingAgentConversation = false,
}: {
  artifact: Artifact;
  canvasItemId: string;
  onOpenAgentConversation?: () => void;
  openingAgentConversation?: boolean;
}) {
  useLocale();
  const isAudio = artifact.kind === "AUDIO";
  const queryClient = useQueryClient();
  const session = useMediaDraftSession(artifact.projectId, canvasItemId);
  const { draft, queryKey: key, recovery, save, setError } = session;
  const { fields, expectedVersion, dirty, error } = session.state;
  const resources = useQuery({
    queryKey: ["artifacts", artifact.projectId],
    queryFn: () => listArtifacts(artifact.projectId),
  });
  const imageResources = (resources.data?.items ?? []).filter(candidate =>
    ["IMAGE", "AUDIO", "VIDEO"].includes(candidate.kind),
  );
  const imageHistories = useQueries({
    queries: imageResources.map(candidate => ({
      queryKey: ["artifact-versions", artifact.projectId, candidate.id],
      queryFn: () => listArtifactVersions(artifact.projectId, candidate.id),
    })),
  });
  const settings = useQuery(mediaSettingsQueryOptions());
  const tasksKey = ["direct-media-tasks", artifact.projectId, canvasItemId] as const;
  const directTasks = useQuery({
    queryKey: tasksKey,
    queryFn: () => listDirectMediaTasks(artifact.projectId, artifact.id, canvasItemId),
    refetchInterval: MEDIA_TASK_REFRESH_INTERVAL_MS,
  });
  const latestTask = latestMediaTask(directTasks.data);
  const localComposition = latestTask && isVideoCompositionTask(latestTask);
  const localAudioTrim = latestTask && isAudioTrimTask(latestTask);
  const localProcessing = localComposition || localAudioTrim;
  const queue = useQuery({
    queryKey: ["direct-media-queue", artifact.projectId, latestTask?.id],
    queryFn: () => getDirectMediaQueueStatus(artifact.projectId, latestTask!.id),
    enabled: latestTask?.status === "READY" && latestTask.runId === null && !localProcessing,
    refetchInterval: MEDIA_TASK_REFRESH_INTERVAL_MS,
  });
  const [stylePickerOpen, setStylePickerOpen] = useState(false);
  const [cameraPresetsOpen, setCameraPresetsOpen] = useState(false);
  const [optimizationSource, setOptimizationSource] = useState<{
    prompt: string;
    mentions: DraftFields["mentions"];
    fingerprint: string;
  } | null>(null);
  const [extendedParametersOpen, setExtendedParametersOpen] = useState(false);
  const [workflowUploading, setWorkflowUploading] = useState(false);
  const workflowUploads = useRef(new Set<string>());
  const styles = useQuery({
    ...mediaStylesQueryOptions(),
    enabled: !isAudio && (stylePickerOpen || Boolean(fields?.styleId)),
  });
  const [failedRemovalVersionId, setFailedRemovalVersionId] = useState<string | null>(null);
  const runScope = `${artifact.projectId}:${canvasItemId}:${artifact.id}`;
  const runIntent = useCanvasStore(state => state.mediaRunIntents[runScope]);
  const runKey = ["direct-media-generation", artifact.projectId, canvasItemId, artifact.id] as const;
  const submissions = useMutationState({
    filters: { mutationKey: runKey, exact: true },
    select: mutation => mutation.state,
  });
  const submitting = submissions.some(submission => submission.status === "pending");
  const [libraryBusy, setLibraryBusy] = useState(false);
  const [catalogOpen, setCatalogOpen] = useState(false);
  const [templateOpen, setTemplateOpen] = useState(false);
  const [templateBusy, setTemplateBusy] = useState(false);
  const [characterOpen, setCharacterOpen] = useState(false);
  const [characterBusy, setCharacterBusy] = useState(false);
  const [popover, setPopover] = useState<Popover | null>(null);
  const [referenceSourcesOpen, setReferenceSourcesOpen] = useState(false);
  const [submissionTipOpen, setSubmissionTipOpen] = useState(false);
  const popoverRef = useRef<HTMLDivElement>(null);
  const referencePickerAnchorRef = useRef<HTMLDivElement>(null);
  const focusModelMenu = useCallback((element: HTMLDivElement | null) => {
    popoverRef.current = element;
    if (element) queueMicrotask(() => element.querySelector<HTMLElement>("[aria-checked=true]")?.focus());
  }, []);
  const parameterTrigger = useRef<HTMLButtonElement>(null);
  // Changing aspect ratio resizes the node and moves its toolbar. Keep the
  // current targets under the pointer until the user dismisses this panel.
  const parameterAnchor = useRef<{ getBoundingClientRect: () => DOMRect } | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const uploadInputRef = useRef<HTMLInputElement>(null);
  const uploadedKinds = useRef(new Map<string, "IMAGE" | "AUDIO" | "VIDEO">());
  const uploadProgress = useRef(new Map<File, UploadProgress>());
  const [uploadBatch, setUploadBatch] = useState<{ index: number; total: number } | null>(null);
  const uploading = uploadBatch !== null;
  const [failedUploads, setFailedUploads] = useState<File[]>([]);
  const [uploadError, setUploadError] = useState<Error | null>(null);
  const [workflowPickerFieldKey, setWorkflowPickerFieldKey] = useState<string | null>(null);
  const [assetSearch, setAssetSearch] = useState("");
  const [assetSelection, setAssetSelection] = useState<string[]>([]);
  const [assetSelectionError, setAssetSelectionError] = useState<Error | null>(null);
  const id = useId();
  const { availableCapabilities, chosenCapability } = mediaDraftCapabilities(
    settings.data,
    artifact.kind,
    fields?.capabilityId,
  );

  const runningHub = chosenCapability?.settings.runningHub;
  const klingInputs = chosenCapability?.settings.klingInputs;
  const nativeInputs = chosenCapability?.settings.nativeInputs;
  const declaredNativeInputs = nativeInputs ?? klingInputs;
  const fullyDeclaredInputs = Boolean(runningHub || declaredNativeInputs);
  const motionVersion =
    chosenCapability?.settings.operation === "MOTION_CONTROL" && fields
      ? workflowDraftValues(chosenCapability, fields).motion_video
      : undefined;
  const motionAssetId =
    typeof motionVersion === "string"
      ? imageHistories
          .flatMap(history => history.data?.items ?? [])
          .flatMap(version => (version.id === motionVersion ? [imageAssetId(version.content)] : []))
          .find(Boolean)
      : undefined;
  const motionMetadata = useQuery({
    queryKey: ["asset-metadata", artifact.projectId, motionAssetId],
    queryFn: () => getAssetMetadata(artifact.projectId, motionAssetId ?? ""),
    enabled: Boolean(motionAssetId),
    retry: false,
  });
  const workflow = workflowDefinition(chosenCapability);
  const chosenCapabilityRef = useRef(chosenCapability);
  useLayoutEffect(() => {
    chosenCapabilityRef.current = chosenCapability;
  }, [chosenCapability]);
  const catalogApplication = useCatalogReferenceApplication({
    projectId: artifact.projectId,
    canvasItemId,
    kind: artifact.kind,
    capability: chosenCapability,
    slotKey: workflowPickerFieldKey,
    colors: INPUT_COLORS,
    session,
    onApplied: () => setCatalogOpen(false),
  });
  const promptConnections = useQuery({
    queryKey: ["canvas-connections", artifact.projectId],
    queryFn: () => listCanvasConnections(artifact.projectId),
  });
  const hasPromptConnections =
    promptConnections.data?.items.some(
      edge => edge.relationType === "PROMPT_INPUT" && edge.targetCanvasItemId === canvasItemId,
    ) ?? false;
  const canvas = useQuery({
    queryKey: ["canvas", artifact.projectId],
    queryFn: () => listCanvasItems(artifact.projectId),
    enabled: popover === "canvasReferences" || Boolean(workflow) || hasPromptConnections,
  });

  const linkedPromptInputs = useMemo(
    () => projectPromptInputs(canvas.data?.items ?? [], promptConnections.data?.items ?? [], canvasItemId),
    [canvas.data?.items, promptConnections.data?.items, canvasItemId],
  );
  const promptInputsLoading = promptConnections.isPending || (hasPromptConnections && canvas.isPending);
  const promptInputsError =
    promptConnections.error || (hasPromptConnections && (canvas.error || linkedPromptInputs === null));
  const composeLinkedPrompt = useCallback(
    (local: string) => composePromptInputs(linkedPromptInputs ?? [], local),
    [linkedPromptInputs],
  );

  useEffect(() => {
    if (popover) setReferenceSourcesOpen(false);
  }, [popover]);

  useLayoutEffect(() => {
    if (popover !== "assetReferences" && popover !== "canvasReferences" && popover !== "libraryReferences") return;
    function fitPicker() {
      const anchor = referencePickerAnchorRef.current;
      const picker = popoverRef.current;
      if (!anchor || !picker) return;
      const header = anchor.closest(".workspace-shell")?.querySelector(".workspace-header");
      const safeTop = (header?.getBoundingClientRect().bottom ?? 0) + PICKER_VIEWPORT_MARGIN_PX;
      const space = anchor.getBoundingClientRect().top - REFERENCE_PICKER_GAP_PX - safeTop;
      // With a very short anchor, shift the picker down so results remain usable.
      anchor.style.setProperty("--media-reference-picker-space", `${Math.max(248, space)}px`);
      // Fixed menus escape the scrolling editor; clamp the menu itself when its
      // preferred upward position would leave the viewport. Keep the editor anchored.
      picker.style.translate = "";
      const bounds = picker.getBoundingClientRect();
      const left = Math.max(
        PICKER_VIEWPORT_MARGIN_PX,
        Math.min(bounds.left, window.innerWidth - PICKER_VIEWPORT_MARGIN_PX - bounds.width),
      );
      const top = Math.min(
        window.innerHeight - PICKER_VIEWPORT_MARGIN_PX - bounds.height,
        Math.max(bounds.top, safeTop),
      );
      picker.style.translate = `${left - bounds.left}px ${top - bounds.top}px`;
    }
    fitPicker();
    const observer = new ResizeObserver(fitPicker);
    if (popoverRef.current) observer.observe(popoverRef.current);
    window.addEventListener("resize", fitPicker);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", fitPicker);
    };
  }, [popover]);

  useEffect(() => {
    if (!popover || popover === "models" || popover === "modes" || popover === "parameters") return;
    const firstControl = popoverRef.current?.querySelector<HTMLElement>(
      popover === "voices" ? "input[type=search]" : "[aria-checked='true'], button, select, input",
    );
    (firstControl ?? popoverRef.current)?.focus();
    function onPointerDown(event: PointerEvent) {
      if (popover === "libraryReferences" && libraryBusy) return;
      const listbox = event.target instanceof Element ? event.target.closest('[role="listbox"]') : null;
      // Select portals sit outside the picker; the trigger's ARIA link identifies only its own menu.
      if (
        (popover === "libraryReferences" || popover === "voices") &&
        listbox?.id &&
        [...(popoverRef.current?.querySelectorAll('[role="combobox"][aria-controls]') ?? [])].some(
          control => control.getAttribute("aria-controls") === listbox.id,
        )
      )
        return;
      if (
        event.target instanceof Node &&
        !popoverRef.current?.contains(event.target) &&
        !triggerRef.current?.contains(event.target)
      )
        setPopover(null);
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        // The voice filter owns the first Escape; keep the library open while
        // Radix dismisses its menu and restores focus to the filter trigger.
        if (popover === "voices" && popoverRef.current?.querySelector('[role="combobox"][aria-expanded="true"]'))
          return;
        event.preventDefault();
        event.stopPropagation();
        if (popover === "libraryReferences" && libraryBusy) return;
        setPopover(null);
        triggerRef.current?.focus();
      }
    }
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown, true);
    };
  }, [popover, libraryBusy]);

  const commitAssetReferences = useMutation({
    mutationFn: ({ request }: AssetReferenceCommit) => {
      if (session.isReadOnly()) throw new Error(t("media.editor.editingLocked"));
      return saveMediaDraft(artifact.projectId, canvasItemId, request);
    },
    onMutate: () => {
      setAssetSelectionError(null);
      return { finishWrite: session.beginBusinessWrite() };
    },
    onSuccess: (saved, input) => {
      const latest = session.getLatest().fields;
      const changedWhileSaving = latest !== null && latest !== input.fieldsAtStart;
      const next = changedWhileSaving ? { ...latest, mediaInputs: input.nextFields.mediaInputs } : input.nextFields;
      session.acceptSaved(saved, { fields: next, dirty: changedWhileSaving, error: null });
      discardRunIntent();
      setAssetSelection([]);
      setAssetSelectionError(null);
      setPopover(null);
      triggerRef.current?.focus();
    },
    onError: async failure => {
      setAssetSelection([]);
      setAssetSelectionError(failure instanceof Error ? failure : new Error(t("media.editor.selectionSaveFailed")));
      await Promise.all([resources.refetch(), ...imageHistories.map(history => history.refetch())]);
    },
    onSettled: (_saved, failure, _input, context) => context?.finishWrite(failure),
  });
  const removeConnectedInput = useMutation({
    mutationFn: async ({
      versionId,
      version = expectedVersion,
      allowDirty = false,
    }: {
      versionId: string;
      version?: number | null;
      allowDirty?: boolean;
      preserveLocalChanges?: boolean;
    }) => {
      if (session.isReadOnly()) throw new Error(t("media.editor.editingLocked"));
      if (!draft.data || version === null || ((dirty || save.isPending) && !allowDirty)) {
        throw new Error(t("media.editor.waitForSaveBeforeRemoval"));
      }
      return removeMediaDraftMediaInput(artifact.projectId, canvasItemId, versionId, {
        expectedVersion: version,
      });
    },
    onMutate: ({ versionId, preserveLocalChanges = false }) => {
      setFailedRemovalVersionId(null);
      setError(null);
      return {
        versionId,
        fieldsAtStart: session.getLatest().fields,
        preserveLocalChanges,
        finishWrite: session.beginBusinessWrite(),
      };
    },
    onSuccess: async (saved, _versionId, context) => {
      const latest = session.getLatest().fields;
      let changedWhileRemoving = false;
      let next = fieldsFromMediaDraft(saved);
      if (latest !== null && (context?.preserveLocalChanges === true || latest !== context?.fieldsAtStart)) {
        changedWhileRemoving = true;
        next = {
          ...latest,
          mediaInputs: latest.mediaInputs.filter(input => input.versionId !== context.versionId),
          ...removePromptReferences(latest.prompt, latest.mentions, context.versionId),
        };
      }
      if (
        artifact.kind === "VIDEO" &&
        !fullyDeclaredInputs &&
        next.mediaInputs.length === 0 &&
        context?.fieldsAtStart?.mediaInputs.length &&
        next.videoInputMode === "TEXT" &&
        chosenCapability &&
        !chosenCapability.supportedVideoInputModes.includes("TEXT")
      ) {
        next = { ...next, videoInputMode: preferredVideoMode(chosenCapability, false) };
        changedWhileRemoving = true;
      }
      session.acceptSaved(saved, { fields: next, dirty: changedWhileRemoving });
      discardRunIntent();
      setFailedRemovalVersionId(null);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["canvas", artifact.projectId] }),
        queryClient.invalidateQueries({ queryKey: ["canvas-connections", artifact.projectId] }),
      ]);
    },
    onError: (failure, versionId) => {
      setFailedRemovalVersionId(versionId.versionId);
      setError(failure);
    },
    onSettled: (_saved, failure, _input, context) => context?.finishWrite(failure),
  });
  const run = useMutation({
    mutationKey: runKey,
    mutationFn: (intent: MediaRunIntent) =>
      runMediaDraft(
        artifact.projectId,
        artifact.id,
        { canvasItemId, expectedDraftVersion: intent.expectedDraftVersion },
        intent.key,
      ),
    onSuccess: async (_task, intent) => {
      useCanvasStore.getState().clearMediaRunIntent(runScope, intent);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: tasksKey }),
        queryClient.invalidateQueries({ queryKey: ["snapshot", artifact.projectId] }),
        queryClient.invalidateQueries({ queryKey: ["canvas", artifact.projectId] }),
        queryClient.invalidateQueries({ queryKey: ["canvas-connections", artifact.projectId] }),
        queryClient.invalidateQueries({ queryKey: key }),
      ]);
    },
    onError: (failure, intent) => {
      // A definitive rejection releases the frozen request. Network loss keeps it available for explicit replay.
      if (
        failure instanceof ApiError &&
        failure.status >= 400 &&
        failure.status < HTTP_STATUS.INTERNAL_SERVER_ERROR &&
        failure.status !== 408 &&
        failure.status !== HTTP_STATUS.TOO_MANY_REQUESTS
      ) {
        useCanvasStore.getState().clearMediaRunIntent(runScope, intent);
        if (failure.status === HTTP_STATUS.CONFLICT) void queryClient.invalidateQueries({ queryKey: key });
      }
    },
  });
  const runError = runIntent
    ? submissions.findLast(submission => submission.variables === runIntent)?.error
    : run.error;
  const runLabel = submitting
    ? t("media.editor.submittingRun")
    : runIntent
      ? t("imageStudio.retryAcceptance")
      : t("media.editor.run");

  function discardRunIntent() {
    if (runIntent) useCanvasStore.getState().clearMediaRunIntent(runScope, runIntent);
    if (!submitting) run.reset();
  }

  function submitRun() {
    if (expectedVersion === null || queryClient.isMutating({ mutationKey: runKey, exact: true })) return;
    // Until a receipt or explicit edit, reopening the card must replay the same CAS version and key.
    const store = useCanvasStore.getState();
    if (store.mediaRunIntents[runScope] !== runIntent) return;
    const intent = runIntent ?? { key: createClientId(), expectedDraftVersion: expectedVersion };
    if (!runIntent) store.setMediaRunIntent(runScope, intent);
    run.mutate(intent);
  }
  // Card-scoped history includes approved Agent work. Active requests lock edits
  // through local archival; unresolved direct requests allow an explicit new generation.
  const editorReadOnly =
    !isAudio && (submitting || !directTasks.isSuccess || Boolean(directTasks.data?.some(isMediaTaskRunning)));
  useEffect(() => {
    if (!editorReadOnly) return;
    setPopover(null);
    setWorkflowPickerFieldKey(null);
    setReferenceSourcesOpen(false);
    setStylePickerOpen(false);
    setCameraPresetsOpen(false);
    setTemplateOpen(false);
    setSubmissionTipOpen(false);
  }, [editorReadOnly]);

  const cancel = useMutation({
    mutationFn: (taskId: string) => cancelQueuedDirectMediaTask(artifact.projectId, taskId),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: tasksKey }),
  });

  useMediaDraftSessionLifecycle(session, artifact.kind, {
    readOnly: editorReadOnly,
    refreshBlocked:
      commitAssetReferences.isPending ||
      libraryBusy ||
      templateBusy ||
      characterOpen ||
      (submitting && fields !== null),
    autosaveBlocked:
      commitAssetReferences.isPending ||
      removeConnectedInput.isPending ||
      libraryBusy ||
      templateBusy ||
      characterOpen ||
      catalogOpen ||
      popover === "libraryReferences",
    closeBlocked: libraryBusy || templateBusy || characterBusy,
  });

  useEffect(() => {
    if (
      editorReadOnly ||
      !fields ||
      !chosenCapability ||
      dirty ||
      save.isPending ||
      error ||
      submitting ||
      runIntent ||
      commitAssetReferences.isPending ||
      removeConnectedInput.isPending ||
      templateBusy
    )
      return;
    const changes: Partial<DraftFields> = {};
    if (declaredNativeInputs && artifact.kind === "VIDEO" && fields.videoInputMode !== "GENERAL_REFERENCE") {
      changes.videoInputMode = "GENERAL_REFERENCE";
    } else if (!fullyDeclaredInputs && artifact.kind === "VIDEO") {
      const hasInputs = fields.mediaInputs.length > 0;
      const useDefault =
        fields.videoInputMode === null ||
        (fields.videoInputMode === "TEXT" &&
          (hasInputs || !chosenCapability.supportedVideoInputModes.includes("TEXT")));
      const desiredMode = useDefault ? preferredVideoMode(chosenCapability, hasInputs) : fields.videoInputMode;
      const parameters = {
        ...normalizedVideoParameters(fields.parameters, chosenCapability),
        ...(workflow ? { dynamicValues: fields.parameters.dynamicValues } : {}),
      };
      if (desiredMode && fields.videoInputMode !== desiredMode) {
        changes.videoInputMode = desiredMode;
        changes.mediaInputs = inputsForVideoMode(fields.mediaInputs, desiredMode);
      }
      if (JSON.stringify(fields.parameters) !== JSON.stringify(parameters)) changes.parameters = parameters;
    }
    if (Object.keys(changes).length > 0) edit(changes);
  }, [
    artifact.kind,
    chosenCapability,
    fullyDeclaredInputs,
    declaredNativeInputs,
    workflow,
    commitAssetReferences.isPending,
    dirty,
    fields,
    removeConnectedInput.isPending,
    save.isPending,
    templateBusy,
    error,
    submitting,
    runIntent,
    editorReadOnly,
  ]);

  function edit(changes: Partial<DraftFields>) {
    if (session.isReadOnly()) return;
    setSubmissionTipOpen(false);
    discardRunIntent();
    session.edit(current => ({
      ...current,
      ...(workflow && chosenCapability ? { capabilityId: chosenCapability.id } : {}),
      ...changes,
    }));
    setFailedRemovalVersionId(null);
  }

  async function retry() {
    if (!fields || expectedVersion === null) return;
    if (error instanceof ApiError && error.status === HTTP_STATUS.CONFLICT) {
      if (await session.refreshVersion()) setFailedRemovalVersionId(null);
      return;
    }
    setError(null);
    if (failedRemovalVersionId) {
      if (dirty) {
        try {
          const fieldsBeingSaved = fields;
          const saved = await save.mutateAsync({ ...fieldsBeingSaved, expectedVersion });
          removeConnectedInput.mutate({
            versionId: failedRemovalVersionId,
            version: saved.version,
            allowDirty: true,
            preserveLocalChanges: session.getLatest().fields !== fieldsBeingSaved,
          });
        } catch {
          // The save mutation exposes its own actionable error and retains local fields.
        }
        return;
      }
      removeConnectedInput.mutate({ versionId: failedRemovalVersionId });
      return;
    }
    save.mutate({ ...fields, expectedVersion });
  }

  function togglePopover(next: Popover, trigger: HTMLButtonElement) {
    if (session.isReadOnly() || libraryBusy) return;
    triggerRef.current = trigger;
    setPopover(current => (current === next ? null : next));
  }

  function chooseCapability(capabilityId: string) {
    if (session.isReadOnly()) return;
    if (!fields) return;
    const resolvedCapabilityId = capabilityId;
    const next = availableCapabilities.find(candidate => candidate.id === resolvedCapabilityId);
    const change = planMediaCapabilityChange({
      kind: artifact.kind,
      fields,
      capabilityId,
      resolvedCapabilityId,
      previous: chosenCapability,
      next,
    });
    edit(change.fields);
    setWorkflowPickerFieldKey(null);
    setPopover(null);
    triggerRef.current?.focus();
  }

  useEffect(() => {
    if (!cameraPresetsOpen) return;
    const promptField = workflow?.fields.find(field => field.source === "PROMPT");
    const promptAvailable =
      !workflow ||
      Boolean(
        fields &&
        promptField &&
        evaluateWorkflowFields(
          workflow,
          workflowDraftValues(chosenCapability, fields),
          fields.prompt,
          mediaDraftDuration(fields, chosenCapability, workflow),
          composeLinkedPrompt,
        ).activeFields.includes(promptField),
      );
    if (artifact.kind !== "VIDEO" || !fields || !promptAvailable) setCameraPresetsOpen(false);
  }, [artifact.kind, cameraPresetsOpen, chosenCapability, fields, workflow, composeLinkedPrompt]);

  if (!fields)
    return (
      <div className="media-draft-editor media-draft-initial" aria-label={t("media.editor.title")}>
        {draft.error ? (
          <div role="alert">
            {t("media.editor.draftFailed", { "0": draft.error.message })}
            <Button
              variant="ghost"
              className="media-draft-text-action"
              disabled={draft.isFetching}
              onClick={() => void draft.refetch()}
              type="button"
            >
              {t("media.editor.retryDraft")}
            </Button>
          </div>
        ) : (
          <CanvasLoadingState
            compact
            label={recovery?.saving ? t("media.editor.saving") : t("media.editor.draftLoading")}
          />
        )}
      </div>
    );

  const videoCapacity = chosenCapability?.maxReferenceVideos ?? 0;
  const imageChoices = imageResources.flatMap((candidate, index) =>
    (imageHistories[index]?.data?.items ?? []).flatMap(version => {
      const assetId = imageAssetId(version.content);
      return assetId &&
        (workflow ||
          candidate.kind === "IMAGE" ||
          (candidate.kind === "AUDIO" && artifact.kind !== "IMAGE") ||
          (candidate.kind === "VIDEO" && videoCapacity > 0))
        ? [
            {
              id: version.id,
              label: `${candidate.title} · v${version.versionNo}`,
              title: candidate.title,
              kind: candidate.kind,
              versionNo: version.versionNo,
              assetId,
              available: imageHistories[index]?.isSuccess === true,
              current: version.id === candidate.resourceDefaultVersionId,
            },
          ]
        : [];
    }),
  );
  const canvasChoices = (canvas.data?.items ?? []).flatMap(item => {
    if (
      !item.artifact ||
      item.id === canvasItemId ||
      !["IMAGE", "AUDIO", ...(workflow || videoCapacity > 0 ? ["VIDEO"] : [])].includes(item.artifact.kind) ||
      !item.selectedVersion
    )
      return [];
    const assetId = imageAssetId(item.selectedVersion.content);
    return assetId
      ? [
          {
            canvasItemId: item.id,
            versionId: item.selectedVersion.id,
            title: item.title,
            kind: item.artifact.kind,
            versionNo: item.selectedVersion.versionNo,
            assetId,
          },
        ]
      : [];
  });
  const effectiveMode =
    artifact.kind === "VIDEO" ? (fields.videoInputMode ?? chosenCapability?.defaultVideoInputMode ?? null) : null;
  const canReorder =
    !editorReadOnly &&
    effectiveMode !== "START_END" &&
    !removeConnectedInput.isPending &&
    !commitAssetReferences.isPending;
  const selectedReferences = fields.mediaInputs.map(input => ({
    input,
    choice: imageChoices.find(choice => choice.id === input.versionId),
  }));
  const promptReferences: PromptReference[] = selectedReferences.map(({ input, choice }, index) => ({
    ...input,
    ...(choice ? { description: choice.label } : {}),
    label:
      input.role === "START_FRAME"
        ? "Start Frame"
        : input.role === "END_FRAME"
          ? "End Frame"
          : `${input.role === "VIDEO_REFERENCE" ? "Video" : input.role === "AUDIO_REFERENCE" ? "Audio" : "Image"} ${fields.mediaInputs.slice(0, index + 1).filter(ref => ref.role === input.role).length}`,
    ...(choice && choice.kind !== "AUDIO"
      ? {
          thumbnailUrl:
            choice.kind === "VIDEO"
              ? assetThumbnailUrl(artifact.projectId, choice.assetId)
              : assetContentUrl(artifact.projectId, choice.assetId),
        }
      : {}),
  }));
  const imageCapacity = chosenCapability?.maxReferenceImages ?? 0;
  const audioCapacity = chosenCapability?.maxReferenceAudios ?? 0;
  const audioCount = fields.mediaInputs.filter(input => input.role === "AUDIO_REFERENCE").length;
  const videoCount = fields.mediaInputs.filter(input => input.role === "VIDEO_REFERENCE").length;
  const imageCount = fields.mediaInputs.length - audioCount - videoCount;
  const mediaCapacity = imageCapacity + audioCapacity + videoCapacity;
  // Never hide previously attached references after a model change: they may
  // need removal before the draft can be submitted.
  const showReferencePanel =
    !settings.isSuccess || !chosenCapability || Boolean(workflow) || mediaCapacity > 0 || fields.mediaInputs.length > 0;
  const referenceLimitReached =
    fields.mediaInputs.length >= MAX_MEDIA_INPUTS ||
    (imageCount >= imageCapacity && audioCount >= audioCapacity && videoCount >= videoCapacity);
  const allInputsAvailable = selectedReferences.every(({ choice }) => choice?.available);
  const startFrame = fields.mediaInputs.find(input => input.role === "START_FRAME");
  const endFrame = fields.mediaInputs.find(input => input.role === "END_FRAME");
  const audioSpeaker = fields.parameters.speaker ?? chosenCapability?.settings.defaultParameters?.speaker ?? "";
  const selectedVoice = VOICES.find(voice => voice.id === audioSpeaker);
  const voiceLabel = selectedVoice ? getVoiceDisplayName(selectedVoice) : t("media.editor.voiceLibrary");
  const audioMixValid = imageCount === 0 || (audioCount === 0 && !audioSpeaker);
  const withinCapacity =
    fields.mediaInputs.length <= MAX_MEDIA_INPUTS &&
    imageCount <= imageCapacity &&
    audioCount <= audioCapacity &&
    videoCount <= videoCapacity;
  const combinedPrompt = composeLinkedPrompt(fields.prompt);
  const semanticInputsValid = isAudio
    ? withinCapacity &&
      audioMixValid &&
      audioCount + (audioSpeaker ? 1 : 0) <= audioCapacity &&
      Array.from(combinedPrompt).length <= MAX_AUDIO_PROMPT_LENGTH
    : artifact.kind === "IMAGE"
      ? withinCapacity && audioCount === 0 && videoCount === 0
      : effectiveMode === "TEXT"
        ? fields.mediaInputs.length === 0
        : effectiveMode === "START_END"
          ? Boolean(startFrame) &&
            withinCapacity &&
            audioCount === 0 &&
            videoCount === 0 &&
            (chosenCapability?.supportsEndFrame || !endFrame)
          : effectiveMode === "GENERAL_REFERENCE"
            ? fields.mediaInputs.length > 0 &&
              withinCapacity &&
              (chosenCapability?.adapterId !== "ARK_SEEDANCE_2_I2V" || imageCount + videoCount > 0)
            : false;
  const occupied = latestTask ? occupiesMediaCard(latestTask) && !canRegenerateMediaTask(latestTask) : false;
  const duration = mediaDraftDuration(fields, chosenCapability, workflow);
  const validDuration =
    duration != null &&
    Number.isInteger(duration) &&
    duration >= Math.max(MIN_VIDEO_SECONDS, chosenCapability?.minimumSeconds ?? MIN_VIDEO_SECONDS) &&
    duration <= Math.min(MAX_VIDEO_SECONDS, chosenCapability?.maximumSeconds ?? MAX_VIDEO_SECONDS);
  const imageParameters = normalizedImageParameters(fields.parameters, chosenCapability);
  const videoParameters = normalizedVideoParameters(fields.parameters, chosenCapability);
  const supportedImageAspectRatios = chosenCapability?.supportedImageAspectRatios ?? ["AUTO"];
  const supportedImageResolutions = chosenCapability?.supportedImageResolutions ?? ["1K"];
  const supportedImageQualities = chosenCapability?.supportedImageQualities ?? [];
  const fixedRatio = supportedImageAspectRatios.length === 1;
  const fixedResolution = supportedImageResolutions.length === 1;
  const imageParametersSupported =
    artifact.kind !== "IMAGE" ||
    (Boolean(chosenCapability) &&
      supportedImageAspectRatios.includes(imageParameters.aspectRatio) &&
      supportedImageResolutions.includes(imageParameters.resolution) &&
      (supportedImageQualities.length === 0 || supportedImageQualities.includes(imageParameters.quality)) &&
      (!imageParameters.transparentBackground || chosenCapability!.supportsTransparentBackground));
  const autodlWorkflow =
    chosenCapability?.adapterId === AUTODL_ADAPTER ? resolveAutoDlWorkflow(chosenCapability.settings) : undefined;
  const autodlTier =
    videoParameters.videoResolution ??
    chosenCapability?.settings.videoResolution ??
    autodlWorkflow?.defaultResolution ??
    "";
  const minimax = chosenCapability?.adapterId === MINIMAX_H3_ADAPTER;
  const klingVideo = chosenCapability?.adapterId === KLING_VIDEO_ADAPTER;
  const videoResolutionLabel = minimax
    ? minimaxResolutionLabel
    : klingVideo
      ? klingVideoResolutionLabel
      : (tier: string) => tier;
  const autodlTiers: readonly string[] = minimax
    ? MINIMAX_H3_RESOLUTIONS
    : klingVideo
      ? KLING_VIDEO_RESOLUTIONS
      : chosenCapability?.adapterId === AUTODL_ADAPTER
        ? publishedAutoDlResolutions(chosenCapability.settings)
        : [];
  const autodlTierValid =
    !videoParameters.videoResolution ||
    ((Boolean(autodlWorkflow) || minimax || klingVideo) && autodlTiers.some(tier => tier === autodlTier));
  const autodlInputsValid =
    !autodlWorkflow ||
    (imageCount >= autodlWorkflow.minimumImages &&
      audioCount >= autodlWorkflow.minimumAudios &&
      (autodlWorkflow.mode !== "START_END" || Boolean(endFrame)) &&
      Array.from(combinedPrompt).length <= autodlWorkflow.promptLimit);
  const autodlRatioValid =
    !autodlWorkflow || autoDlRatioSupported(autodlWorkflow, autodlTier, videoParameters.aspectRatio);
  const videoModeSupported =
    artifact.kind !== "VIDEO" ||
    (effectiveMode !== null && (chosenCapability?.supportedVideoInputModes.includes(effectiveMode) ?? false));
  const workflowValues = workflowDraftValues(chosenCapability, fields);
  const pricing = mediaDraftPricingInputs(
    chosenCapability,
    fields,
    {
      imageCount: fullyDeclaredInputs ? 1 : imageParameters.generationCount,
      durationSeconds: isAudio && !fullyDeclaredInputs ? 120 : duration,
      videoResolution: autodlTier,
    },
    motionMetadata.data?.durationMs,
  );
  const estimateDuration = pricing.durationSeconds;
  const estimateResolution = pricing.videoResolution;
  const estimatedCost = estimatedMediaCost(chosenCapability, pricing.imageCount, estimateDuration, estimateResolution);
  const estimatePrice =
    Object.entries(chosenCapability?.settings.pricingByResolution ?? {}).find(
      ([tier]) => tier === estimateResolution,
    )?.[1] ?? chosenCapability?.settings.pricing;
  // Motion may trim its reference clip, so archived input duration only gives an upper estimate.
  const motionDurationUpperBound =
    chosenCapability?.settings.operation === "MOTION_CONTROL" &&
    estimatePrice?.unit === "SECOND" &&
    estimateDuration !== null &&
    estimatedCost !== t("media.pricing.unknown");
  const dynamicErrors = workflow
    ? workflowValidationErrors(workflow, workflowValues, fields.prompt, duration, imageChoices, composeLinkedPrompt)
    : [];
  const dynamicUsedVersions = workflow
    ? workflowUsedVersions(workflow, workflowValues, fields.prompt, duration, composeLinkedPrompt)
    : new Set<string>();
  const evaluatedWorkflow = workflow
    ? evaluateWorkflowFields(workflow, workflowValues, fields.prompt, duration, composeLinkedPrompt)
    : undefined;
  const promptField =
    workflow?.fields.find(field => field.source === "PROMPT" && evaluatedWorkflow?.activeFields.includes(field)) ??
    workflow?.fields.find(field => field.source === "PROMPT");
  const promptEnabled = !workflow || Boolean(promptField && evaluatedWorkflow?.activeFields.includes(promptField));
  const promptValue = promptField
    ? workflowFieldValue(promptField, workflowValues, fields.prompt, duration)
    : fields.prompt;
  const displayedPrompt = promptEnabled && typeof promptValue === "string" ? promptValue : fields.prompt;
  let previewMentionIndex = 0;
  const localPromptPreview = displayedPrompt.replace(/\uFFFC/g, () => {
    const mention = fields.mentions[previewMentionIndex++];
    const reference = promptReferences.find(
      candidate => candidate.versionId === mention?.versionId && candidate.role === mention.role,
    );
    return reference ? `@${reference.label}` : "";
  });
  const cameraPresetsBusy =
    commitAssetReferences.isPending ||
    removeConnectedInput.isPending ||
    libraryBusy ||
    templateBusy ||
    characterOpen ||
    characterBusy ||
    uploading ||
    workflowUploading;

  function applyCameraPreset(presetPrompt: string) {
    const latest = session.getLatest().fields;
    if (!latest || session.isReadOnly() || cameraPresetsBusy) return false;
    const currentPromptField = workflow?.fields.find(field => field.source === "PROMPT");
    const evaluation = workflow
      ? evaluateWorkflowFields(
          workflow,
          workflowDraftValues(chosenCapability, latest),
          latest.prompt,
          mediaDraftDuration(latest, chosenCapability, workflow),
          composeLinkedPrompt,
        )
      : undefined;
    if (workflow && (!currentPromptField || !evaluation?.activeFields.includes(currentPromptField))) return false;
    // An untouched mapped default is visible in the editor and must survive appending a preset.
    const effectivePrompt = currentPromptField
      ? workflowFieldValue(
          currentPromptField,
          workflowDraftValues(chosenCapability, latest),
          latest.prompt,
          mediaDraftDuration(latest, chosenCapability, workflow),
        )
      : latest.prompt;
    const nextPrompt = appendVideoPrompt(
      typeof effectivePrompt === "string" ? effectivePrompt : latest.prompt,
      presetPrompt,
    );
    if (nextPrompt.length > (currentPromptField?.maxLength ?? MAX_PROMPT_LENGTH)) return false;
    edit({ prompt: nextPrompt });
    setCameraPresetsOpen(false);
    return true;
  }
  const supportsStyle = !isAudio && promptEnabled;
  const selectedStyle = styles.data?.find(style => style.id === fields.styleId);
  const styleAvailable = !fields.styleId || (supportsStyle && styles.isSuccess && Boolean(selectedStyle?.enabled));
  const historyPending = resources.isPending || imageHistories.some(history => history.isPending);
  const validationMessages: string[] = [];
  if (workflow) {
    validationMessages.push(...dynamicErrors);
    if (
      fields.mediaInputs.length > INPUT_COLORS.length ||
      fields.mediaInputs.some(input => !dynamicUsedVersions.has(input.versionId))
    )
      validationMessages.push(t("media.editor.unassignedSlots"));
  }
  if (nativeInputs && chosenCapability)
    validationMessages.push(...nativeInputErrors(chosenCapability, workflowValues, combinedPrompt, duration));
  if (declaredNativeInputs && !withinCapacity)
    validationMessages.push(
      nativeInputs
        ? t("media.native.referenceLimits", { "0": imageCapacity, "1": videoCapacity, "2": audioCapacity })
        : t("media.creator.referenceLimits", { "0": imageCapacity, "1": videoCapacity }),
    );
  if (!fullyDeclaredInputs) {
    if (promptEnabled && !combinedPrompt.trim()) validationMessages.push(t("media.editor.promptRequired"));
    if (artifact.kind === "IMAGE" && !semanticInputsValid)
      validationMessages.push(t("media.editor.referenceLimits", { "0": imageCapacity, "1": audioCapacity }));
    if (!imageParametersSupported) validationMessages.push(t("media.editor.imageParametersUnsupported"));
    if (artifact.kind === "VIDEO" && !videoModeSupported)
      validationMessages.push(
        t("media.editor.unsupportedModeHint", {
          "0": VIDEO_MODE_OPTIONS.find(option => option.value === effectiveMode)?.label,
        }),
      );
    if (autodlWorkflow && !autodlInputsValid)
      validationMessages.push(
        t("media.editor.workflowLimitsHint", {
          "0": autodlWorkflow.minimumImages,
          "1": autodlWorkflow.minimumAudios,
          "2": autodlWorkflow.mode === "START_END" ? t("media.editor.startEndRequiredHint") : "",
          "3": autodlWorkflow.promptLimit,
        }),
      );
    if (!autodlTierValid) validationMessages.push(t("media.editor.unsupportedResolution"));
    if (autodlWorkflow && !autodlRatioValid) validationMessages.push(t("media.editor.workflowAspectRatioUnsupported"));
    if (isAudio && !semanticInputsValid) validationMessages.push(t("media.editor.audioInputLimitsHint"));
    if (artifact.kind === "VIDEO" && !validDuration) validationMessages.push(t("media.editor.durationValidation"));
    if (artifact.kind === "VIDEO" && !semanticInputsValid && !workflow)
      validationMessages.push(t("media.editor.invalidVideoInputs"));
  }
  if (hasPromptConnections && !promptEnabled) validationMessages.push(t("media.promptInputs.unsupported"));
  if (
    hasPromptConnections &&
    isAudio &&
    !fullyDeclaredInputs &&
    Array.from(combinedPrompt).length > MAX_AUDIO_PROMPT_LENGTH
  )
    validationMessages.push(t("media.promptInputs.tooLong", { "0": MAX_AUDIO_PROMPT_LENGTH }));
  if (hasPromptConnections && combinedPrompt.length > MAX_PROMPT_LENGTH)
    validationMessages.push(t("media.promptInputs.tooLong", { "0": MAX_PROMPT_LENGTH }));
  if (promptInputsError) validationMessages.push(t("media.promptInputs.failed"));
  if (fields.mediaInputs.length > 0 && !historyPending && (!resources.isSuccess || !allInputsAvailable))
    validationMessages.push(t("media.editor.fixedVersionUnavailable"));
  // Draft validation is shown on submit; operational locks still disable the button.
  const canSubmit =
    !dirty &&
    !save.isPending &&
    !commitAssetReferences.isPending &&
    !removeConnectedInput.isPending &&
    !libraryBusy &&
    !error &&
    !submitting &&
    !templateBusy &&
    !uploading &&
    !workflowUploading &&
    directTasks.isSuccess &&
    !occupied &&
    (Boolean(runIntent) ||
      (settings.isSuccess &&
        Boolean(chosenCapability) &&
        styleAvailable &&
        !historyPending &&
        !promptInputsLoading &&
        !promptInputsError));
  const dimensionLabel =
    artifact.kind === "IMAGE"
      ? `${ASPECT_RATIO_LABELS[imageParameters.aspectRatio]} · ${imageParameters.resolution}`
      : `${ASPECT_RATIO_LABELS[videoParameters.aspectRatio]}${autodlWorkflow || minimax || klingVideo ? ` · ${videoResolutionLabel(autodlTier)}` : ""}`;
  const qualityLabel =
    artifact.kind === "IMAGE"
      ? supportedImageQualities.length
        ? QUALITY_LABELS[imageParameters.quality]
        : t("media.editor.modelDefault")
      : chosenCapability?.settings.quality
        ? t("media.editor.qualityLabel", { "0": QUALITY_LABELS[chosenCapability.settings.quality] })
        : t("media.editor.defaultQuality");
  const defaultQuality =
    artifact.kind === "IMAGE" ? !supportedImageQualities.length : !chosenCapability?.settings.quality;
  const durationPrefix = artifact.kind === "VIDEO" ? t("media.editor.durationPrefix", { "0": duration ?? "—" }) : "";
  const countSuffix =
    artifact.kind === "IMAGE" ? t("media.editor.imageCountSuffix", { "0": imageParameters.generationCount }) : "";
  const parameterSummary = isAudio
    ? t("media.editor.audioControls")
    : `${durationPrefix}${dimensionLabel} · ${qualityLabel}${countSuffix}`;
  const historyError = imageHistories.find(history => history.error)?.error;
  const normalizedAssetSearch = assetSearch.trim().toLocaleLowerCase();
  const workflowMediaFields = evaluatedWorkflow?.activeFields.filter(isWorkflowMediaField) ?? [];
  const pickerField = workflowMediaFields.find(field => field.key === workflowPickerFieldKey);
  const emptyWorkflowFields = workflowMediaFields.filter(field => {
    const value = workflowFieldValue(field, workflowValues, fields.prompt, duration);
    return value === undefined || value === "";
  });
  const pickerKinds: Artifact["kind"][] = workflow
    ? [...new Set((pickerField ? [pickerField] : emptyWorkflowFields).map(field => field.type as Artifact["kind"]))]
    : ["IMAGE", ...(audioCapacity > 0 ? ["AUDIO" as const] : []), ...(videoCapacity > 0 ? ["VIDEO" as const] : [])];
  function availableWorkflowVersion(kind: Artifact["kind"], versionId: string) {
    const target = pickerField ?? emptyWorkflowFields.find(field => field.type === kind);
    return (
      !nativeInputs ||
      Boolean(
        target && chosenCapability && nativeVersionAssignable(chosenCapability, workflowValues, target.key, versionId),
      )
    );
  }
  const pickerChoices = workflow
    ? imageChoices.filter(
        choice => pickerKinds.includes(choice.kind) && availableWorkflowVersion(choice.kind, choice.id),
      )
    : imageChoices;
  const pickerCanvasChoices = workflow
    ? canvasChoices.filter(
        choice => pickerKinds.includes(choice.kind) && availableWorkflowVersion(choice.kind, choice.versionId),
      )
    : canvasChoices;
  const mixedPicker = pickerKinds.some(kind => kind !== "IMAGE");
  const filteredImageChoices = normalizedAssetSearch
    ? pickerChoices.filter(choice => choice.label.toLocaleLowerCase().includes(normalizedAssetSearch))
    : pickerChoices;
  const remainingAssetCapacity = Math.max(0, Math.min(mediaCapacity, MAX_MEDIA_INPUTS) - fields.mediaInputs.length);
  const ModelIcon = artifact.kind === "IMAGE" ? ImageSquare : isAudio ? MusicNotes : VideoCamera;
  const pendingStatus = removeConnectedInput.isPending
    ? t("media.editor.removingInput")
    : failedRemovalVersionId
      ? t("media.editor.removeInputFailed")
      : commitAssetReferences.isPending
        ? t("media.editor.resourcesAdding")
        : save.isPending
          ? t("common.saving")
          : dirty
            ? error
              ? t("media.editor.saveFailed")
              : t("media.editor.unsaved")
            : null;
  const currentFields = fields;
  // All candidates see the same pending batch. Build it once, even in large libraries.
  const plannedInputs =
    popover === "assetReferences" && !workflow ? fieldsWithReferences(assetSelection).mediaInputs : fields.mediaInputs;

  // The shared add entry assigns by media type; existing thumbnails target their named slot.
  function workflowTargetField(kind: Artifact["kind"] | undefined) {
    // An invalidated named slot must not fall back to another empty slot.
    if (workflowPickerFieldKey !== null) return pickerField?.type === kind ? pickerField : undefined;
    return emptyWorkflowFields.find(field => field.type === kind);
  }

  function changeDynamicField(fieldKey: string, value: WorkflowValue | undefined) {
    if (!workflow || session.isReadOnly()) return;
    const field = workflow.fields.find(item => item.key === fieldKey);
    const latest = session.getLatest().fields ?? currentFields;
    if (!field) return;
    if (field.source === "PROMPT") {
      edit({ prompt: typeof value === "string" ? value : "", mentions: [] });
      return;
    }
    if (field.source === "DURATION_SECONDS") {
      edit({ durationSeconds: typeof value === "number" ? value : null });
      return;
    }
    const dynamicValues = workflowDraftValues(chosenCapability, latest);
    if (
      chosenCapability?.settings.nativeInputs &&
      ["IMAGE", "VIDEO", "AUDIO"].includes(field.type) &&
      typeof value === "string" &&
      !nativeVersionAssignable(chosenCapability, dynamicValues, fieldKey, value)
    ) {
      setError(new Error(t("media.native.duplicateReference")));
      return;
    }
    const previousValue = dynamicValues[fieldKey];
    if (value === undefined) delete dynamicValues[fieldKey];
    else dynamicValues[fieldKey] = value;
    const mediaField = isWorkflowMediaField(field);
    const stillAssigned = workflow.fields.some(
      slot => isWorkflowMediaField(slot) && dynamicValues[slot.key] === previousValue,
    );
    const removedVersion =
      mediaField && typeof previousValue === "string" && previousValue !== value && !stillAssigned
        ? previousValue
        : null;
    const inputs = latest.mediaInputs.filter(input => input.versionId !== removedVersion);
    if (mediaField && typeof value === "string" && !inputs.some(input => input.versionId === value)) {
      if (inputs.length >= INPUT_COLORS.length) {
        setError(new Error(t("media.editor.inputLimit")));
        return;
      }
      const role =
        field.type === "VIDEO" ? "VIDEO_REFERENCE" : field.type === "AUDIO" ? "AUDIO_REFERENCE" : "REFERENCE";
      const color = INPUT_COLORS.find(candidate => !inputs.some(input => input.color === candidate)) ?? INPUT_COLORS[0];
      inputs.push({ versionId: value, role, color });
    }
    edit({
      parameters: { ...latest.parameters, dynamicValues },
      mediaInputs: inputs,
      ...promptForMediaInputs(latest, inputs),
      ...(artifact.kind === "VIDEO"
        ? { videoInputMode: inputs.length ? "GENERAL_REFERENCE" : preferredVideoMode(chosenCapability, false) }
        : {}),
    });
    // A linked input must also remove its persistent sources; retain the new local assignment
    // while that CAS operation runs, then save it against the acknowledged draft version.
    if (removedVersion && hasConnectionSource(removedVersion)) {
      removeConnectedInput.mutate({ versionId: removedVersion, allowDirty: true, preserveLocalChanges: true });
    }
  }

  async function uploadReferenceArtifact(file: File, kind: "IMAGE" | "AUDIO" | "VIDEO") {
    const progress = uploadProgress.current.get(file) ?? { createKey: createClientId() };
    uploadProgress.current.set(file, progress);
    if (!progress.assetId) {
      const asset = await (
        kind === "VIDEO" ? uploadVideoAsset : kind === "AUDIO" ? uploadAudioAsset : uploadImageAsset
      )(artifact.projectId, file);
      progress.assetId = asset.id;
    }
    // Keep the archived bytes and command key until the caller has accepted the exact version.
    return createArtifact(
      artifact.projectId,
      { kind, title: uploadArtifactTitle(file), content: { sourceType: "UPLOAD", assetId: progress.assetId } },
      progress.createKey,
    );
  }

  async function uploadDynamicSlot(field: CreatorInputField, file: File, options?: { requireEmptySlot: boolean }) {
    if (runningHub && file.size > MAX_RUNNINGHUB_INPUT_BYTES) throw new Error(t("media.editor.runningHubSizeLimit"));
    const scope = chosenCapabilityRef.current;
    const uploadToken = createClientId();
    workflowUploads.current.add(uploadToken);
    setWorkflowUploading(true);
    try {
      const uploaded = await uploadReferenceArtifact(
        file,
        field.type === "VIDEO" ? "VIDEO" : field.type === "AUDIO" ? "AUDIO" : "IMAGE",
      );
      await queryClient.invalidateQueries({ queryKey: ["artifacts", artifact.projectId] });
      if (!uploaded.resourceDefaultVersionId) throw new Error(t("media.editor.uploadedVersionPending"));
      if (session.isReadOnly()) throw new Error(t("media.editor.editingLocked"));
      const current = chosenCapabilityRef.current;
      if (
        !scope ||
        current?.id !== scope.id ||
        current.capabilityVersion !== scope.capabilityVersion ||
        current.mappingSha256 !== scope.mappingSha256
      )
        throw new Error(t("media.editor.capabilityConflict"));
      let targetField = field;
      if (options?.requireEmptySlot) {
        // A canvas connection can fill the original slot while the upload is archiving.
        // Add to the next available slot instead of replacing that newer user input.
        const latest = session.getLatest().fields;
        const definition = workflowDefinition(current);
        const values = latest ? workflowDraftValues(current, latest) : {};
        const active =
          latest && definition
            ? activeWorkflowMediaFields(
                definition,
                values,
                latest.prompt,
                latest.durationSeconds ?? current.settings.defaultDurationSeconds,
                composeLinkedPrompt,
              )
            : [];
        const empty = active.find(candidate => {
          const value = workflowFieldValue(
            candidate,
            values,
            latest?.prompt ?? "",
            latest?.durationSeconds ?? current.settings.defaultDurationSeconds,
          );
          return candidate.type === field.type && (value === undefined || value === "");
        });
        if (!empty)
          throw new Error(
            t("media.workflow.noEmptySlot", {
              "0":
                field.type === "VIDEO"
                  ? t("common.video")
                  : field.type === "AUDIO"
                    ? t("common.audio")
                    : t("common.image"),
            }),
          );
        targetField = empty;
      }
      changeDynamicField(targetField.key, uploaded.resourceDefaultVersionId);
      uploadProgress.current.delete(file);
    } finally {
      workflowUploads.current.delete(uploadToken);
      setWorkflowUploading(workflowUploads.current.size > 0);
    }
  }

  function nextRole(inputs = currentFields.mediaInputs, mode = effectiveMode) {
    if (artifact.kind === "IMAGE" || isAudio || mode === "GENERAL_REFERENCE") return "REFERENCE" as const;
    if (mode === "START_END")
      return inputs.some(input => input.role === "START_FRAME") ? ("END_FRAME" as const) : ("START_FRAME" as const);
    return null;
  }

  function referenceKind(versionId: string) {
    return (
      imageChoices.find(choice => choice.id === versionId)?.kind ??
      canvasChoices.find(choice => choice.versionId === versionId)?.kind ??
      uploadedKinds.current.get(versionId)
    );
  }

  function canAddReference(kind: Artifact["kind"] | undefined, inputs: DraftFields["mediaInputs"]) {
    const audio = kind === "AUDIO";
    const video = kind === "VIDEO";
    const role = video ? "VIDEO_REFERENCE" : audio ? "AUDIO_REFERENCE" : "REFERENCE";
    const count = inputs.filter(input =>
      video || audio ? input.role === role : input.role !== "AUDIO_REFERENCE" && input.role !== "VIDEO_REFERENCE",
    ).length;
    if (
      !kind ||
      inputs.length >= MAX_MEDIA_INPUTS ||
      count >= (video ? videoCapacity : audio ? audioCapacity - (isAudio && audioSpeaker ? 1 : 0) : imageCapacity)
    )
      return false;
    if ((video || (audio && artifact.kind === "VIDEO")) && effectiveMode === "START_END") return false;
    if (
      isAudio &&
      (audio
        ? inputs.some(input => input.role !== "AUDIO_REFERENCE")
        : Boolean(audioSpeaker) || inputs.some(input => input.role === "AUDIO_REFERENCE"))
    )
      return false;
    return true;
  }

  function fieldsWithReferences(versionIds: string[], baseFields = currentFields) {
    const nextInputs = [...baseFields.mediaInputs];
    const nextMode = modeForAddedReference(baseFields);
    for (const versionId of versionIds) {
      if (nextInputs.some(input => input.versionId === versionId)) continue;
      const kind = referenceKind(versionId);
      if (!canAddReference(kind, nextInputs)) return baseFields;
      const audio = kind === "AUDIO";
      const role =
        kind === "VIDEO" && nextMode === "GENERAL_REFERENCE"
          ? "VIDEO_REFERENCE"
          : audio && (isAudio || nextMode === "GENERAL_REFERENCE")
            ? "AUDIO_REFERENCE"
            : nextRole(nextInputs, nextMode);
      if (!role || (role === "END_FRAME" && !chosenCapability?.supportsEndFrame)) continue;
      const used = new Set(nextInputs.map(input => input.color));
      const color =
        INPUT_COLORS.find(candidate => !used.has(candidate)) ?? INPUT_COLORS[nextInputs.length % INPUT_COLORS.length]!;
      nextInputs.push({ versionId, role, color });
    }
    return nextInputs.length === baseFields.mediaInputs.length
      ? baseFields
      : { ...baseFields, mediaInputs: nextInputs, ...(artifact.kind === "VIDEO" ? { videoInputMode: nextMode } : {}) };
  }

  function modeForAddedReference(baseFields: DraftFields) {
    if (artifact.kind !== "VIDEO") return effectiveMode;
    return baseFields.videoInputMode === null || baseFields.videoInputMode === "TEXT"
      ? preferredImageVideoMode(chosenCapability)
      : baseFields.videoInputMode;
  }

  function appendReferences(versionIds: string[], baseFields = currentFields) {
    if (session.isReadOnly()) return;
    const next = fieldsWithReferences(versionIds, baseFields);
    if (next !== baseFields)
      edit({
        mediaInputs: next.mediaInputs,
        ...(artifact.kind === "VIDEO" ? { videoInputMode: next.videoInputMode } : {}),
      });
  }

  function openAssetReferences() {
    setAssetSearch("");
    setAssetSelection([]);
    setAssetSelectionError(null);
    setPopover("assetReferences");
  }

  function chooseWorkflowReference(versionId: string) {
    const field = workflowTargetField(referenceKind(versionId));
    if (!field || session.isReadOnly() || libraryBusy) return;
    changeDynamicField(field.key, versionId);
    setPopover(null);
    triggerRef.current?.focus();
  }

  function toggleAssetReference(versionId: string) {
    setAssetSelectionError(null);
    setAssetSelection(current => {
      if (current.includes(versionId)) return current.filter(candidate => candidate !== versionId);
      const pending = fieldsWithReferences(current).mediaInputs;
      return canAddReference(referenceKind(versionId), pending) ? [...current, versionId] : current;
    });
  }

  function confirmAssetReferences() {
    if (session.isReadOnly()) return;
    if (!assetSelection.length || expectedVersion === null || save.isPending || commitAssetReferences.isPending) return;
    const nextFields = fieldsWithReferences(assetSelection);
    if (nextFields === currentFields) return;
    commitAssetReferences.mutate({
      fieldsAtStart: currentFields,
      nextFields,
      request: { ...nextFields, expectedVersion },
    });
  }

  async function uploadFiles(files: File[]) {
    if (session.isReadOnly()) return;
    const remaining = Math.max(0, mediaCapacity - currentFields.mediaInputs.length);
    if (files.length > remaining) {
      setUploadError(new Error(t("media.editor.remainingImageLimit", { "0": remaining })));
      setFailedUploads([]);
      return;
    }
    const selectedAudioCount = files.filter(isAudioFile).length;
    const selectedVideoCount = files.filter(isVideoFile).length;
    const selectedImageCount = files.length - selectedAudioCount - selectedVideoCount;
    if (
      files.length + currentFields.mediaInputs.length > MAX_MEDIA_INPUTS ||
      selectedVideoCount + videoCount > videoCapacity ||
      ((selectedVideoCount > 0 || (selectedAudioCount > 0 && !isAudio)) && effectiveMode === "START_END") ||
      selectedImageCount + imageCount > imageCapacity ||
      selectedAudioCount + audioCount + (isAudio && audioSpeaker ? 1 : 0) > audioCapacity ||
      (isAudio && selectedImageCount + imageCount > 0 && (selectedAudioCount + audioCount > 0 || Boolean(audioSpeaker)))
    ) {
      setUploadError(new Error(t("media.editor.invalidMixedInputs")));
      setFailedUploads([]);
      return;
    }
    // The editor can unmount before the final upload resolves. Its close-save must
    // include the accepted versions as well as edits made while waiting.
    const finishWrite = session.beginBusinessWrite();
    setUploadError(null);
    const successfulVersions: string[] = [];
    const failures: File[] = [];
    let firstFailure: Error | null = null;
    try {
      for (const [index, file] of files.entries()) {
        setUploadBatch({ index: index + 1, total: files.length });
        const audio = isAudioFile(file);
        try {
          const uploadedArtifact = await uploadReferenceArtifact(
            file,
            isVideoFile(file) ? "VIDEO" : audio ? "AUDIO" : "IMAGE",
          );
          if (!uploadedArtifact.resourceDefaultVersionId) {
            throw new Error(t("media.editor.uploadedVersionUnavailable", { "0": file.name }));
          }
          uploadedKinds.current.set(
            uploadedArtifact.resourceDefaultVersionId,
            uploadedArtifact.kind === "VIDEO" ? "VIDEO" : uploadedArtifact.kind === "AUDIO" ? "AUDIO" : "IMAGE",
          );
          successfulVersions.push(uploadedArtifact.resourceDefaultVersionId);
          uploadProgress.current.delete(file);
        } catch (failure) {
          failures.push(file);
          firstFailure ??= failure instanceof Error ? failure : new Error(t("api.errors.imageUploadFailed"));
        }
      }
      if (successfulVersions.length) {
        appendReferences(successfulVersions, session.getLatest().fields ?? currentFields);
        await queryClient.invalidateQueries({ queryKey: ["artifacts", artifact.projectId] });
      }
    } catch (error) {
      firstFailure ??= error instanceof Error ? error : new Error(t("api.errors.imageUploadFailed"));
    } finally {
      setFailedUploads(failures);
      setUploadError(firstFailure);
      setUploadBatch(null);
      finishWrite(
        firstFailure ? new Error(t("media.editor.referenceUploadFailed", { "0": firstFailure.message })) : null,
      );
    }
  }

  function handleUploadSelection(event: FormEvent<HTMLInputElement>) {
    const files = Array.from(event.currentTarget.files ?? []);
    event.currentTarget.value = "";
    if (files.length) void uploadFiles(files);
  }

  function removeReference(versionId: string) {
    if (session.isReadOnly()) return;
    if (hasConnectionSource(versionId)) {
      removeConnectedInput.mutate({ versionId });
      return;
    }
    const dynamicValues = workflowDraftValues(chosenCapability, currentFields);
    if (workflow)
      for (const field of workflow.fields) {
        if (["IMAGE", "AUDIO", "VIDEO"].includes(field.type) && dynamicValues[field.key] === versionId)
          delete dynamicValues[field.key];
      }
    const nextPrompt = removePromptReferences(currentFields.prompt, currentFields.mentions, versionId);
    const remaining = currentFields.mediaInputs.filter(input => input.versionId !== versionId);
    const nextMode =
      artifact.kind === "VIDEO" && remaining.length === 0 ? preferredVideoMode(chosenCapability, false) : effectiveMode;
    edit({
      mediaInputs: remaining,
      ...(workflow ? { parameters: { ...currentFields.parameters, dynamicValues } } : {}),
      ...(artifact.kind === "VIDEO" ? { videoInputMode: nextMode } : {}),
      ...nextPrompt,
    });
  }

  function chooseVideoMode(mode: VideoInputMode) {
    if (session.isReadOnly()) return;
    if (artifact.kind !== "VIDEO" || (mode === "TEXT" && currentFields.mediaInputs.length > 0)) return;
    const nextInputs = inputsForVideoMode(currentFields.mediaInputs, mode);
    if (
      nextInputs.length < currentFields.mediaInputs.length &&
      !window.confirm(t("media.editor.startEndConversionConfirmation"))
    )
      return;
    edit({ videoInputMode: mode, mediaInputs: nextInputs, ...promptForMediaInputs(currentFields, nextInputs) });
    setPopover(null);
    triggerRef.current?.focus();
  }

  function moveReferenceTo(index: number, target: number) {
    if (!canReorder || session.isReadOnly()) return;
    if (index < 0 || target < 0 || target >= currentFields.mediaInputs.length || index === target) return;
    const next = [...currentFields.mediaInputs];
    const [moving] = next.splice(index, 1);
    if (!moving) return;
    next.splice(target, 0, moving);
    edit({ mediaInputs: next });
  }

  function hasConnectionSource(versionId: string) {
    const persisted = draft.data?.mediaInputs.find(input => input.versionId === versionId);
    return persisted?.sources.some(source => source.type === "CONNECTION" && source.connectionId) ?? false;
  }

  async function applyTemplate(imported: MediaTemplateImport, options: TemplateApplyOptions) {
    if ((artifact.kind !== "IMAGE" && artifact.kind !== "VIDEO") || imported.targetKind !== artifact.kind) {
      throw new Error(t("templates.kindMismatch"));
    }
    const settledSave = await session.awaitPendingSave();
    const { fields: latest, expectedVersion: latestVersion } = session.getLatest();
    const acknowledgedVersion = settledSave?.version ?? latestVersion;
    if (!latest || acknowledgedVersion === null) throw new Error(t("media.editor.waitForDraft"));
    if (JSON.stringify(latest) !== JSON.stringify(currentFields)) throw new Error(t("templates.draftChanged"));
    // Calculate the complete replacement before any current reference or line is removed.
    const changes = templateDraftChanges(artifact.kind, latest, chosenCapability, imported, options, INPUT_COLORS);
    const freshResources = await queryClient.fetchQuery({
      queryKey: ["artifacts", artifact.projectId],
      queryFn: () => listArtifacts(artifact.projectId),
      staleTime: 0,
    });
    await Promise.all(
      freshResources.items
        .filter(item => item.kind !== "TEXT")
        .map(item =>
          queryClient.fetchQuery({
            queryKey: ["artifact-versions", artifact.projectId, item.id],
            queryFn: () => listArtifactVersions(artifact.projectId, item.id),
            staleTime: 0,
          }),
        ),
    );
    if (session.isReadOnly()) throw new Error(t("media.editor.editingLocked"));
    if (imported.images.length > 0 || (imported.references?.length ?? 0) > 0) {
      // Reference replacement and connected-line removal either commit together or leave the old draft intact.
      const acknowledged = await replaceMediaDraftInputs(artifact.projectId, canvasItemId, {
        ...latest,
        ...changes,
        expectedVersion: acknowledgedVersion,
      });
      session.acceptSaved(acknowledged);
      discardRunIntent();
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["canvas", artifact.projectId] }),
        queryClient.invalidateQueries({ queryKey: ["canvas-connections", artifact.projectId] }),
      ]);
      return;
    }
    edit(changes);
  }

  return (
    <div
      className="media-draft-editor"
      aria-label={t("media.editor.title")}
      data-kind={artifact.kind}
      data-reference-panel={showReferencePanel}
      // Use the source text instead of wrapped rows so widening the prompt cannot toggle this back.
      data-long-prompt={fields.prompt.length >= 200 || fields.prompt.split("\n", 6).length === 6}
      data-reference-count={
        !workflow && showReferencePanel && !promptInputsError ? selectedReferences.length : undefined
      }
    >
      {stylePickerOpen ? (
        <MediaStylePicker
          selected={fields.styleId ?? null}
          onClose={() => setStylePickerOpen(false)}
          onSelect={styleId => edit({ styleId })}
        />
      ) : null}
      {cameraPresetsOpen && artifact.kind === "VIDEO" && promptEnabled ? (
        <Suspense
          fallback={
            <Dialog
              compact
              title={t("video.presets.title")}
              onClose={() => setCameraPresetsOpen(false)}
              onSubmit={event => event.preventDefault()}
            >
              <CanvasLoadingState compact label={t("common.loading")} />
            </Dialog>
          }
        >
          <VideoPromptPresetsDialog
            prompt={displayedPrompt}
            maxLength={promptField?.maxLength ?? MAX_PROMPT_LENGTH}
            onApply={applyCameraPreset}
            onClose={() => setCameraPresetsOpen(false)}
          />
        </Suspense>
      ) : null}
      {optimizationSource && artifact.kind === "VIDEO" && promptEnabled ? (
        <VideoPromptOptimizationDialog
          projectId={artifact.projectId}
          canvasItemId={canvasItemId}
          prompt={optimizationSource.prompt}
          maxLength={promptField?.maxLength ?? MAX_PROMPT_LENGTH}
          onClose={() => setOptimizationSource(null)}
          onApply={value => {
            const latest = session.getLatest().fields;
            const decoded = decodeOptimizationPrompt(value, optimizationSource.mentions);
            // A stale result must not overwrite typing, input remapping or a capability change.
            if (
              !latest ||
              session.isReadOnly() ||
              cameraPresetsBusy ||
              submitting ||
              !decoded ||
              decoded.prompt.length > (promptField?.maxLength ?? MAX_PROMPT_LENGTH) ||
              JSON.stringify(latest) !== optimizationSource.fingerprint
            )
              return false;
            edit(decoded);
            setOptimizationSource(null);
            return true;
          }}
        />
      ) : null}
      {workflow ? (
        <WorkflowParametersDialog
          open={extendedParametersOpen}
          onOpenChange={setExtendedParametersOpen}
          definition={workflow}
          values={workflowValues}
          prompt={fields.prompt}
          composePrompt={composeLinkedPrompt}
          durationSeconds={duration}
          disabled={editorReadOnly || submitting}
          onChange={changeDynamicField}
        />
      ) : null}
      <fieldset className="media-draft-controls" disabled={editorReadOnly}>
        <div className="media-draft-header">
          <DropdownMenu
            open={popover === "models"}
            onOpenChange={open => {
              if (!editorReadOnly && !libraryBusy) setPopover(open ? "models" : null);
            }}
            modal={false}
          >
            <div className="media-draft-popover-anchor media-draft-model-anchor">
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  className="media-draft-toolbar-button media-draft-model-trigger"
                  type="button"
                  disabled={editorReadOnly}
                  title={chosenCapability?.name}
                  aria-label={t("media.editor.chooseModel")}
                  aria-haspopup="menu"
                  aria-expanded={popover === "models"}
                  aria-controls={`${id}-models`}
                  onPointerDown={event => {
                    triggerRef.current = event.currentTarget;
                  }}
                >
                  <ModelIcon size={16} weight="duotone" aria-hidden />
                  <span>
                    {settings.isPending
                      ? t("models.loading")
                      : settings.error
                        ? t("models.loadFailed")
                        : ((chosenCapability
                            ? `${chosenCapability.name}${chosenCapability.settings.outputFormat === "gif" ? " · GIF" : ""}`
                            : undefined) ??
                          (fields.capabilityId
                            ? t("media.editor.modelUnavailable")
                            : t("media.editor.defaultNotConfigured")))}
                  </span>
                  <CaretDown size={12} />
                </Button>
              </DropdownMenuTrigger>
              {popover === "models" ? (
                <DropdownMenuContent
                  aria-labelledby={undefined}
                  side="top"
                  align="start"
                  onEscapeKeyDown={event => event.stopPropagation()}
                  className="media-draft-popover media-draft-models"
                  collisionPadding={12}
                  ref={focusModelMenu}
                  id={`${id}-models`}
                  role="menu"
                  aria-label={t("media.editor.model")}
                >
                  <DropdownMenuGroup>
                    <p className="media-draft-popover-title">
                      {artifact.kind === "IMAGE"
                        ? t("media.editor.imageModel")
                        : isAudio
                          ? t("media.editor.audioModel")
                          : t("media.editor.videoModel")}
                    </p>
                    {availableCapabilities.map(capability => (
                      <DropdownMenuItem
                        variant="rich"
                        className="media-draft-model-option"
                        role="menuitemradio"
                        aria-checked={chosenCapability?.id === capability.id}
                        key={capability.id}
                        onSelect={event => {
                          event.preventDefault();
                          chooseCapability(capability.id);
                        }}
                      >
                        <OptionContent
                          {...mediaModelDetails(capability, capability.connectionName)}
                          title={capability.name}
                          note={capability.mock ? t("media.editor.mock") : undefined}
                        />
                        {chosenCapability?.id === capability.id ? <Check size={16} /> : null}
                      </DropdownMenuItem>
                    ))}
                    {settings.isPending ? (
                      <CanvasLoadingState compact label={t("media.editor.availableModelsLoading")} />
                    ) : null}
                    {settings.error ? (
                      <div role="alert">
                        {t("media.editor.modelsFailed")}
                        <Button
                          variant="ghost"
                          className="media-draft-text-action"
                          onClick={() => void settings.refetch()}
                          type="button"
                        >
                          {t("media.editor.retryModels")}
                        </Button>
                      </div>
                    ) : null}
                    {settings.isSuccess && !availableCapabilities.length ? (
                      <p>{t("media.editor.noModelsHint")}</p>
                    ) : null}
                  </DropdownMenuGroup>
                </DropdownMenuContent>
              ) : null}
            </div>
          </DropdownMenu>
          <div className="media-draft-actions">
            {artifact.kind === "VIDEO" && promptEnabled ? (
              <Button
                variant="ghost"
                className="media-draft-tab"
                type="button"
                disabled={cameraPresetsBusy || editorReadOnly || submitting}
                onClick={() => {
                  setPopover(null);
                  setReferenceSourcesOpen(false);
                  setCameraPresetsOpen(true);
                }}
              >
                <Camera data-icon="inline-start" aria-hidden="true" />
                {t("video.presets.entry")}
              </Button>
            ) : null}
            {artifact.kind === "VIDEO" && promptEnabled ? (
              <Button
                variant="ghost"
                className="media-draft-tab"
                type="button"
                title={
                  encodeOptimizationPrompt(
                    displayedPrompt,
                    displayedPrompt === fields.prompt ? fields.mentions : [],
                  ) === null
                    ? t("video.optimize.referenceInvalid")
                    : undefined
                }
                disabled={
                  cameraPresetsBusy ||
                  editorReadOnly ||
                  submitting ||
                  !displayedPrompt.trim() ||
                  encodeOptimizationPrompt(
                    displayedPrompt,
                    displayedPrompt === fields.prompt ? fields.mentions : [],
                  ) === null
                }
                onClick={() => {
                  const mentions = displayedPrompt === fields.prompt ? fields.mentions : [];
                  const encoded = encodeOptimizationPrompt(displayedPrompt, mentions);
                  if (encoded === null) return;
                  setPopover(null);
                  setReferenceSourcesOpen(false);
                  setOptimizationSource({
                    prompt: encoded,
                    mentions,
                    fingerprint: JSON.stringify(session.getLatest().fields),
                  });
                }}
              >
                <MagicWand data-icon="inline-start" />
                {t("video.optimize.title")}
              </Button>
            ) : null}
            <Button
              variant="ghost"
              className="media-draft-tab"
              type="button"
              disabled={characterBusy || templateBusy || libraryBusy || submitting}
              onClick={() => {
                setPopover(null);
                setReferenceSourcesOpen(false);
                setCharacterOpen(true);
              }}
            >
              <Users aria-hidden />
              {t("character.bindingsTitle")}
            </Button>
            {artifact.kind === "IMAGE" || artifact.kind === "VIDEO" ? (
              <Button
                variant="ghost"
                className="media-draft-tab"
                type="button"
                disabled={
                  !promptEnabled ||
                  templateBusy ||
                  save.isPending ||
                  submitting ||
                  commitAssetReferences.isPending ||
                  removeConnectedInput.isPending ||
                  libraryBusy ||
                  Boolean(error)
                }
                onClick={() => {
                  setPopover(null);
                  setReferenceSourcesOpen(false);
                  setTemplateOpen(true);
                }}
              >
                <SquaresFour aria-hidden />
                {t("templates.entry")}
              </Button>
            ) : null}
            {linkedPromptInputs ? (
              <PromptInputPreview
                inputs={linkedPromptInputs}
                combinedPrompt={composeLinkedPrompt(localPromptPreview)}
              />
            ) : null}
            {isAudio && onOpenAgentConversation ? (
              <Button
                variant="ghost"
                className="media-draft-tab"
                type="button"
                onClick={onOpenAgentConversation}
                disabled={openingAgentConversation}
                title={t("media.editor.openAudioAgent")}
              >
                {openingAgentConversation ? t("media.editor.opening") : t("media.editor.agentConversation")}
              </Button>
            ) : null}
            {!fullyDeclaredInputs && isAudio ? (
              <AudioPromptTools
                projectId={artifact.projectId}
                canvasItemId={canvasItemId}
                prompt={fields.prompt}
                hasMentions={fields.mentions.length > 0}
                onApply={prompt => edit({ prompt, mentions: [] })}
              />
            ) : null}
          </div>
          <span className={`media-draft-save-state${error ? " is-error" : ""}`} role="status">
            {!pendingStatus && !error ? <CheckCircle aria-hidden /> : null}
            {pendingStatus ?? t("common.saved")}
          </span>
        </div>
        {catalogOpen ? (
          <Dialog
            className="reference-picker-dialog"
            title={t("reference.title")}
            busy={libraryBusy}
            onClose={() => setCatalogOpen(false)}
            onSubmit={event => event.preventDefault()}
            footer={
              <Button type="button" variant="outline" disabled={libraryBusy} onClick={() => setCatalogOpen(false)}>
                {t("common.close")}
              </Button>
            }
          >
            <ReferenceCatalog
              projectId={artifact.projectId}
              disabledReason={catalogApplication.disabledReason}
              onApply={catalogApplication.onApply}
              onBusy={busy => {
                catalogApplication.onBusy(busy);
                setLibraryBusy(busy);
              }}
            />
          </Dialog>
        ) : null}
        {characterOpen ? (
          <CharacterBindingsDialog
            projectId={artifact.projectId}
            itemId={canvasItemId}
            session={session}
            readOnly={editorReadOnly}
            onBusy={setCharacterBusy}
            onClose={() => setCharacterOpen(false)}
          />
        ) : null}
        {templateOpen && (artifact.kind === "IMAGE" || artifact.kind === "VIDEO") ? (
          <MediaTemplatePicker
            projectId={artifact.projectId}
            targetKind={artifact.kind}
            fields={fields}
            capability={chosenCapability}
            seedImages={selectedReferences.flatMap(({ input, choice }) =>
              choice?.kind === "IMAGE"
                ? [
                    {
                      versionId: input.versionId,
                      title: choice.title,
                      thumbnailUrl: assetThumbnailUrl(artifact.projectId, choice.assetId),
                    },
                  ]
                : [],
            )}
            onApply={applyTemplate}
            onBusy={setTemplateBusy}
            onClose={() => setTemplateOpen(false)}
          />
        ) : null}
        <div ref={referencePickerAnchorRef} className="media-draft-reference-picker-anchor">
          {!showReferencePanel ? null : !workflow ? (
            <div
              className="media-draft-reference-row"
              aria-label={audioCapacity > 0 ? t("media.editor.mixedInputs") : t("media.editor.imageInputs")}
            >
              <div className="media-draft-popover-anchor">
                <Input
                  ref={uploadInputRef}
                  className="media-draft-upload-input"
                  type="file"
                  accept={[
                    MEDIA_FILE_ACCEPT.IMAGE,
                    ...(audioCapacity > 0 ? [MEDIA_FILE_ACCEPT.AUDIO] : []),
                    ...(videoCapacity > 0 ? [MEDIA_FILE_ACCEPT.VIDEO] : []),
                  ].join(",")}
                  multiple
                  aria-label={
                    videoCapacity > 0
                      ? t("media.editor.chooseLocalAllMedia")
                      : audioCapacity > 0
                        ? t("media.editor.chooseLocalMedia")
                        : t("media.editor.chooseLocalImage")
                  }
                  onChange={handleUploadSelection}
                />
                <MediaReferenceSourceMenu
                  catalogDisabled={isAudio}
                  open={referenceSourcesOpen && !popover}
                  onOpenChange={setReferenceSourcesOpen}
                  suspended={Boolean(popover)}
                  disabled={
                    editorReadOnly ||
                    !chosenCapability ||
                    referenceLimitReached ||
                    uploading ||
                    commitAssetReferences.isPending
                  }
                  libraryDisabled={save.isPending || expectedVersion === null}
                  label={
                    videoCapacity > 0
                      ? t("media.editor.addVideoMediaInput")
                      : audioCapacity > 0
                        ? t("media.editor.addMixedInput")
                        : t("media.editor.addImageInput")
                  }
                  title={
                    uploading
                      ? t("media.editor.assetUploading")
                      : videoCapacity > 0
                        ? t("media.editor.videoReferenceLimits", {
                            "0": imageCapacity,
                            "1": videoCapacity,
                            "2": audioCapacity,
                          })
                        : t("media.editor.referenceLimits", { "0": imageCapacity, "1": audioCapacity })
                  }
                  onTrigger={trigger => {
                    triggerRef.current = trigger;
                  }}
                  onChoose={source => {
                    setWorkflowPickerFieldKey(null);
                    if (source === "upload") uploadInputRef.current?.click();
                    else if (source === "catalog") setCatalogOpen(true);
                    else if (source === "resources") openAssetReferences();
                    else setPopover(source === "canvas" ? "canvasReferences" : "libraryReferences");
                  }}
                />
              </div>

              <MediaReferenceStrip
                count={selectedReferences.length}
                onMove={moveReferenceTo}
                readOnly={!canReorder}
                label={audioCapacity > 0 ? t("media.editor.selectedReferences") : t("media.editor.selectedImages")}
              >
                {selectedReferences.map(({ input, choice }, index) => (
                  <MediaReferenceThumbnail
                    key={input.versionId}
                    index={index}
                    role={input.role}
                    color={input.color}
                    accessibleLabel={choice?.label ?? t("media.editor.numberedImageInput", { "0": index + 1 })}
                    {...(choice && choice.kind !== "AUDIO"
                      ? {
                          thumbnailUrl:
                            choice.kind === "VIDEO"
                              ? assetThumbnailUrl(artifact.projectId, choice.assetId)
                              : assetContentUrl(artifact.projectId, choice.assetId),
                        }
                      : {})}
                    connected={hasConnectionSource(input.versionId)}
                    busy={
                      editorReadOnly ||
                      removeConnectedInput.isPending ||
                      commitAssetReferences.isPending ||
                      (hasConnectionSource(input.versionId) && (dirty || save.isPending))
                    }
                    reorderable={canReorder}
                    onRemove={() => removeReference(input.versionId)}
                  />
                ))}
              </MediaReferenceStrip>
            </div>
          ) : (
            <WorkflowMediaInputs
              definition={workflow}
              values={workflowValues}
              prompt={fields.prompt}
              composePrompt={composeLinkedPrompt}
              durationSeconds={duration}
              choices={imageChoices.map(choice => ({
                ...choice,
                thumbnailUrl:
                  choice.kind === "AUDIO" ? undefined : assetThumbnailUrl(artifact.projectId, choice.assetId),
              }))}
              canvasChoices={canvasChoices.map(choice => ({
                id: choice.versionId,
                label: `${choice.title} · v${choice.versionNo}`,
                kind: choice.kind,
                available: true,
                thumbnailUrl:
                  choice.kind === "AUDIO" ? undefined : assetThumbnailUrl(artifact.projectId, choice.assetId),
              }))}
              disabled={editorReadOnly || submitting || removeConnectedInput.isPending || libraryBusy}
              catalogEnabled={!isAudio}
              libraryDisabled={save.isPending || expectedVersion === null || workflowUploading}
              pickerOpen={Boolean(popover)}
              onChooseSource={(field, source, trigger) => {
                if (source === "library" && workflowUploads.current.size > 0) return;
                triggerRef.current = trigger;
                setWorkflowPickerFieldKey(field?.key ?? null);
                if (source === "catalog") setCatalogOpen(true);
                else if (source === "resources") openAssetReferences();
                else setPopover(source === "canvas" ? "canvasReferences" : "libraryReferences");
              }}
              onChange={changeDynamicField}
              onUpload={uploadDynamicSlot}
            />
          )}
          {popover === "libraryReferences" && expectedVersion !== null ? (
            <div
              className="ui-popover-surface media-draft-popover media-draft-library-popover"
              ref={popoverRef}
              role="dialog"
              aria-label={t("media.editor.libraryReferences")}
            >
              <Button variant="ghost" type="button" disabled={libraryBusy} onClick={() => setPopover(null)}>
                {t("media.editor.closePicker")}
              </Button>
              <LibraryReferencePicker
                key={pickerField?.key ?? "references"}
                projectId={artifact.projectId}
                itemId={canvasItemId}
                slotKey={pickerField?.key}
                kinds={pickerKinds}
                draft={{ ...fields, expectedVersion }}
                onBusy={setLibraryBusy}
                plan={entry => {
                  if (workflow) {
                    const field = workflowTargetField(entry.kind);
                    if (!field) return null;
                    const color =
                      INPUT_COLORS.find(candidate => !fields.mediaInputs.some(input => input.color === candidate)) ??
                      INPUT_COLORS[0];
                    return {
                      role:
                        entry.kind === "VIDEO"
                          ? "VIDEO_REFERENCE"
                          : entry.kind === "AUDIO"
                            ? "AUDIO_REFERENCE"
                            : "REFERENCE",
                      color,
                      videoInputMode: fields.videoInputMode,
                      slotKey: field.key,
                    };
                  }
                  if (!canAddReference(entry.kind, fields.mediaInputs)) return null;
                  const audio = entry.kind === "AUDIO";
                  const mode = modeForAddedReference(fields);
                  const role =
                    entry.kind === "VIDEO"
                      ? mode === "GENERAL_REFERENCE"
                        ? ("VIDEO_REFERENCE" as const)
                        : null
                      : audio
                        ? isAudio || mode === "GENERAL_REFERENCE"
                          ? ("AUDIO_REFERENCE" as const)
                          : null
                        : nextRole(fields.mediaInputs, mode);
                  if (!role || (role === "END_FRAME" && !chosenCapability?.supportsEndFrame)) return null;
                  const color =
                    INPUT_COLORS.find(candidate => !fields.mediaInputs.some(input => input.color === candidate)) ??
                    INPUT_COLORS[0];
                  return { role, color, videoInputMode: mode };
                }}
                onApplied={(saved, submitted, assignedSlotKey) => {
                  const latest = session.getLatest().fields;
                  const changed =
                    latest !== null &&
                    JSON.stringify(latest) !==
                      JSON.stringify(
                        Object.fromEntries(Object.entries(submitted).filter(([name]) => name !== "expectedVersion")),
                      );
                  const savedFields = fieldsFromMediaDraft(saved);
                  const oldVersions = new Set(submitted.mediaInputs.map(input => input.versionId));
                  let next = savedFields;
                  if (changed && latest) {
                    if (assignedSlotKey) {
                      const values = workflowDraftValues(chosenCapability, latest);
                      const savedValue = workflowDraftValues(chosenCapability, savedFields)[assignedSlotKey];
                      if (savedValue === undefined) delete values[assignedSlotKey];
                      else values[assignedSlotKey] = savedValue;
                      next = {
                        ...latest,
                        videoInputMode: saved.videoInputMode,
                        parameters: { ...latest.parameters, dynamicValues: values },
                        mediaInputs: savedFields.mediaInputs,
                      };
                    } else
                      next = {
                        ...latest,
                        videoInputMode: saved.videoInputMode,
                        mediaInputs: [
                          ...latest.mediaInputs,
                          ...savedFields.mediaInputs.filter(input => !oldVersions.has(input.versionId)),
                        ],
                      };
                  }
                  session.acceptSaved(saved, { fields: next, dirty: changed, error: null });
                  discardRunIntent();
                  setPopover(null);
                  void queryClient.invalidateQueries({ queryKey: ["artifacts", artifact.projectId] });
                }}
              />
            </div>
          ) : null}
          {popover === "assetReferences" ? (
            <div
              className="ui-popover-surface media-draft-popover media-draft-references"
              ref={popoverRef}
              data-many={pickerChoices.length > 4}
              id={`${id}-asset-references`}
              role="dialog"
              aria-label={mixedPicker ? t("media.editor.inputMediaVersions") : t("media.editor.inputImageVersions")}
            >
              <p className="media-draft-popover-title">
                {pickerField?.label ??
                  (mixedPicker ? t("media.editor.chooseMixedVersion") : t("media.editor.chooseImageVersion"))}
              </p>
              <label className="sr-only" htmlFor={`${id}-asset-search`}>
                {mixedPicker ? t("media.editor.searchMedia") : t("media.editor.searchImages")}
              </label>
              <Input
                id={`${id}-asset-search`}
                type="search"
                value={assetSearch}
                placeholder={t("media.editor.searchPlaceholder")}
                onChange={event => {
                  setAssetSearch(event.target.value);
                  const results = popoverRef.current?.querySelector(".media-draft-reference-options");
                  if (results) results.scrollTop = 0;
                }}
              />
              <div
                className="media-draft-reference-options"
                role="group"
                aria-label={mixedPicker ? t("media.editor.mediaVersions") : t("media.editor.imageVersions")}
              >
                {filteredImageChoices.map(choice => {
                  const alreadyAdded = workflow
                    ? Boolean(pickerField && workflowValues[pickerField.key] === choice.id)
                    : fields.mediaInputs.some(input => input.versionId === choice.id);
                  const order = assetSelection.indexOf(choice.id);
                  const selected = order >= 0;
                  const selectionFull = !workflow && !selected && !canAddReference(choice.kind, plannedInputs);
                  return (
                    <button
                      key={choice.id}
                      type="button"
                      role={workflow ? "button" : "checkbox"}
                      className="media-draft-reference-option"
                      title={choice.label}
                      aria-label={t("media.editor.selectNamed", { "0": choice.label })}
                      {...(workflow ? { "aria-pressed": alreadyAdded } : { "aria-checked": alreadyAdded || selected })}
                      disabled={
                        editorReadOnly ||
                        !choice.available ||
                        (!workflow && alreadyAdded) ||
                        selectionFull ||
                        commitAssetReferences.isPending
                      }
                      onClick={() => (workflow ? chooseWorkflowReference(choice.id) : toggleAssetReference(choice.id))}
                    >
                      <ReferenceChoiceThumbnail projectId={artifact.projectId} choice={choice} />
                      <span>
                        <strong>{choice.title}</strong>
                        <small>
                          v{choice.versionNo} ·{" "}
                          {choice.current ? t("media.editor.selectedVersion") : t("media.editor.historicalVersions")}
                        </small>
                      </span>
                      {alreadyAdded ? (
                        <Check size={15} aria-hidden />
                      ) : selected ? (
                        <span className="media-draft-choice-index" aria-hidden>
                          {fields.mediaInputs.length + order + 1}
                        </span>
                      ) : null}
                    </button>
                  );
                })}
              </div>
              {historyPending ? <CanvasLoadingState compact label={t("media.editor.imageVersionsLoading")} /> : null}
              {!historyPending && !resources.error && !historyError && !pickerChoices.length ? (
                <div className="media-draft-reference-empty">
                  <PlaceholderIcon kind="references" />
                  <p>{t("media.editor.imagesEmpty")}</p>
                </div>
              ) : null}
              {!historyPending &&
              !resources.error &&
              !historyError &&
              pickerChoices.length > 0 &&
              !filteredImageChoices.length ? (
                <p>{t("media.editor.imageVersionsEmpty")}</p>
              ) : null}
              {resources.error || historyError ? (
                <div role="alert">
                  {t("media.editor.imageVersionsFailed")}
                  <Button
                    variant="ghost"
                    className="media-draft-text-action"
                    onClick={() => {
                      void resources.refetch();
                      imageHistories.forEach(history => {
                        void history.refetch();
                      });
                    }}
                    type="button"
                  >
                    {t("media.editor.retryImages")}
                  </Button>
                </div>
              ) : null}
              {assetSelectionError ? (
                <div className="media-draft-reference-error" role="alert">
                  {t("media.editor.batchSelectionFailed")}
                </div>
              ) : null}
              <div className="media-draft-reference-actions">
                {!workflow ? (
                  <p>
                    {t("media.editor.selectionOrderHint", {
                      "0": Math.max(0, remainingAssetCapacity - assetSelection.length),
                    })}
                  </p>
                ) : null}
                <Button
                  variant="outline"
                  size="sm"
                  type="button"
                  disabled={commitAssetReferences.isPending}
                  onClick={() => setPopover(null)}
                >
                  {t("common.cancel")}
                </Button>
                {!workflow ? (
                  <Button
                    size="sm"
                    type="button"
                    disabled={!assetSelection.length || save.isPending || commitAssetReferences.isPending}
                    onClick={confirmAssetReferences}
                  >
                    {commitAssetReferences.isPending
                      ? t("common.adding")
                      : t("media.editor.addSelected", {
                          "0": mixedPicker ? t("media.editor.assets") : t("common.image"),
                          "1": assetSelection.length,
                        })}
                  </Button>
                ) : null}
              </div>
            </div>
          ) : null}
          {popover === "canvasReferences" ? (
            <div
              className="ui-popover-surface media-draft-popover media-draft-references"
              ref={popoverRef}
              id={`${id}-canvas-references`}
              role="dialog"
              aria-label={mixedPicker ? t("media.editor.chooseCanvasMedia") : t("media.editor.chooseCanvasImage")}
            >
              <p className="media-draft-popover-title">
                {pickerField?.label ??
                  (mixedPicker ? t("media.editor.canvasMedia") : t("media.editor.otherCanvasImages"))}
              </p>
              <div className="media-draft-reference-options">
                {pickerCanvasChoices.map(choice => (
                  <Button
                    variant="ghost"
                    key={choice.canvasItemId}
                    type="button"
                    className="media-draft-reference-option"
                    aria-label={t("media.editor.useCanvasMedia", {
                      "0":
                        choice.kind === "VIDEO"
                          ? t("common.video")
                          : choice.kind === "AUDIO"
                            ? t("common.audio")
                            : t("common.image"),
                      "1": choice.title,
                    })}
                    aria-pressed={
                      workflow
                        ? Boolean(pickerField && workflowValues[pickerField.key] === choice.versionId)
                        : fields.mediaInputs.some(input => input.versionId === choice.versionId)
                    }
                    disabled={
                      editorReadOnly ||
                      (!workflow &&
                        (fields.mediaInputs.some(input => input.versionId === choice.versionId) ||
                          !canAddReference(referenceKind(choice.versionId), fields.mediaInputs)))
                    }
                    onClick={() =>
                      workflow ? chooseWorkflowReference(choice.versionId) : appendReferences([choice.versionId])
                    }
                  >
                    <ReferenceChoiceThumbnail projectId={artifact.projectId} choice={choice} />
                    <span>
                      <strong>{choice.title}</strong>
                      <small>{t("media.editor.canvasSelectedVersion", { "0": choice.versionNo })}</small>
                    </span>
                    {(
                      workflow
                        ? pickerField && workflowValues[pickerField.key] === choice.versionId
                        : fields.mediaInputs.some(input => input.versionId === choice.versionId)
                    ) ? (
                      <Check size={15} />
                    ) : null}
                  </Button>
                ))}
              </div>
              {canvas.isPending ? <CanvasLoadingState compact label={t("media.editor.canvasImagesLoading")} /> : null}
              {canvas.isSuccess && !pickerCanvasChoices.length ? (
                <div className="media-draft-reference-empty">
                  <PlaceholderIcon kind="references" />
                  <p>{t("media.editor.canvasImagesEmpty")}</p>
                </div>
              ) : null}
              {canvas.error ? (
                <div role="alert">
                  {t("media.editor.canvasImagesFailed")}
                  <Button
                    variant="ghost"
                    className="media-draft-text-action"
                    onClick={() => void canvas.refetch()}
                    type="button"
                  >
                    {t("media.editor.retryCanvas")}
                  </Button>
                </div>
              ) : null}
              <p>{t("media.editor.selectedCanvasVersionsHint")}</p>
            </div>
          ) : null}
        </div>
        {promptInputsError ? (
          <Alert variant="destructive">
            <AlertDescription>
              {t("media.promptInputs.failed")}
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => {
                  void promptConnections.refetch();
                  if (hasPromptConnections) void canvas.refetch();
                }}
              >
                {t("common.retry")}
              </Button>
            </AlertDescription>
          </Alert>
        ) : null}
        <PromptMentionEditor
          id={`${id}-prompt`}
          label={
            isAudio
              ? t("media.editor.audioPrompt")
              : artifact.kind === "IMAGE"
                ? t("media.editor.imagePrompt")
                : t("media.editor.videoPrompt")
          }
          placeholder={
            !promptEnabled
              ? t(declaredNativeInputs ? "media.creator.noPrompt" : "media.workflow.noPrompt")
              : promptField?.description ||
                (isAudio
                  ? t("media.editor.audioPromptPlaceholder")
                  : artifact.kind === "IMAGE"
                    ? t("media.editor.imagePromptPlaceholder")
                    : t("media.editor.videoPromptPlaceholder"))
          }
          prompt={displayedPrompt}
          mentions={displayedPrompt === fields.prompt ? fields.mentions : []}
          references={promptReferences}
          readOnly={editorReadOnly || !promptEnabled}
          maxLength={promptField?.maxLength ?? MAX_PROMPT_LENGTH}
          onChange={(prompt, mentions) => edit({ prompt, mentions })}
        />
        <div className="media-draft-toolbar" role="group" aria-label={t("canvas.studio.input")}>
          {!workflow && artifact.kind === "VIDEO" ? (
            <DropdownMenu
              open={popover === "modes"}
              onOpenChange={open => {
                if (!editorReadOnly && !libraryBusy) setPopover(open ? "modes" : null);
              }}
              modal={false}
            >
              <div className="media-draft-popover-anchor media-draft-mode-anchor">
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="ghost"
                    className="media-draft-toolbar-button media-draft-mode-trigger"
                    type="button"
                    disabled={editorReadOnly}
                    aria-label={t("media.editor.chooseVideoMode")}
                    aria-haspopup="menu"
                    aria-expanded={popover === "modes"}
                    aria-controls={`${id}-modes`}
                    onPointerDown={event => {
                      triggerRef.current = event.currentTarget;
                    }}
                  >
                    <VideoCamera size={17} />
                    <span>
                      {VIDEO_MODE_OPTIONS.find(option => option.value === effectiveMode)?.label ??
                        t("media.editor.chooseInputMode")}
                    </span>
                    <CaretDown size={12} />
                  </Button>
                </DropdownMenuTrigger>
                {popover === "modes" ? (
                  <DropdownMenuContent
                    aria-labelledby={undefined}
                    onEscapeKeyDown={event => event.stopPropagation()}
                    side="top"
                    align="start"
                    sideOffset={8}
                    collisionPadding={12}
                    className="media-draft-popover media-draft-modes"
                    ref={popoverRef}
                    id={`${id}-modes`}
                    role="menu"
                    aria-label={t("media.editor.videoInputMode")}
                  >
                    <DropdownMenuGroup>
                      <p className="media-draft-popover-title">{t("media.editor.videoMode")}</p>
                      {VIDEO_MODE_OPTIONS.map(option => {
                        const missingImage =
                          option.value === "START_END"
                            ? imageCount === 0
                            : option.needsImage && fields.mediaInputs.length === 0;
                        const hasImagesForText = option.value === "TEXT" && fields.mediaInputs.length > 0;
                        const unsupported = !chosenCapability?.supportedVideoInputModes.includes(option.value);
                        const disabled = hasImagesForText || unsupported;
                        const reason = unsupported
                          ? t("media.editor.unsupportedModel")
                          : hasImagesForText
                            ? t("media.editor.automaticModeHint")
                            : missingImage
                              ? t("media.editor.requiresImage")
                              : option.value === "START_END" && autodlWorkflow
                                ? t("media.editor.startEndRequired")
                                : option.description;
                        return (
                          <DropdownMenuItem
                            className="media-draft-model-option"
                            role="menuitemradio"
                            aria-checked={effectiveMode === option.value}
                            disabled={disabled}
                            title={reason}
                            key={option.value}
                            onSelect={event => {
                              event.preventDefault();
                              chooseVideoMode(option.value);
                            }}
                          >
                            <span>
                              <strong>{option.label}</strong>
                              <small>{reason}</small>
                            </span>
                            {effectiveMode === option.value ? <Check size={16} /> : null}
                          </DropdownMenuItem>
                        );
                      })}
                    </DropdownMenuGroup>
                  </DropdownMenuContent>
                ) : null}
              </div>
            </DropdownMenu>
          ) : null}
          {supportsStyle || fields.styleId ? (
            <Button
              variant="ghost"
              className="media-draft-toolbar-button"
              type="button"
              aria-label={t("styles.choose")}
              disabled={!supportsStyle}
              aria-haspopup="dialog"
              onClick={() => {
                setPopover(null);
                setReferenceSourcesOpen(false);
                setStylePickerOpen(true);
              }}
            >
              <PaintBrush data-icon="inline-start" />
              <span>
                {fields.styleId
                  ? selectedStyle
                    ? getMediaStyleLabels(selectedStyle).name
                    : t("styles.unavailable")
                  : t("styles.title")}
              </span>
            </Button>
          ) : null}
          {fields.styleId ? (
            <Button
              variant="ghost"
              className="media-draft-toolbar-button"
              size="icon-sm"
              type="button"
              aria-label={t("styles.clear")}
              onClick={() => edit({ styleId: null })}
            >
              <X />
            </Button>
          ) : null}
          {workflow ? (
            <Button
              variant="ghost"
              className="media-draft-toolbar-button"
              type="button"
              aria-label={t("media.workflow.extendedParameters")}
              aria-haspopup="dialog"
              aria-expanded={extendedParametersOpen}
              onClick={() => {
                setPopover(null);
                setExtendedParametersOpen(true);
              }}
            >
              <SlidersHorizontal size={16} />
              <span>{t("media.workflow.extendedParameters")}</span>
              <CaretDown size={12} />
            </Button>
          ) : null}
          {!fullyDeclaredInputs ? (
            <div className="media-draft-popover-anchor media-draft-parameters-anchor">
              <ParameterPopover
                open={popover === "parameters"}
                onOpenChange={open => {
                  if (open && (session.isReadOnly() || libraryBusy)) return;
                  if (open && parameterTrigger.current) {
                    const rect = parameterTrigger.current.getBoundingClientRect();
                    parameterAnchor.current = { getBoundingClientRect: () => rect };
                  }
                  setPopover(current => (open ? "parameters" : current === "parameters" ? null : current));
                }}
              >
                <PopoverAnchor virtualRef={parameterAnchor} />
                <PopoverTrigger asChild>
                  <Button
                    ref={parameterTrigger}
                    variant="ghost"
                    className="media-draft-toolbar-button"
                    type="button"
                    aria-label={isAudio ? t("media.editor.audioParameters") : t("media.editor.sizeQuality")}
                  >
                    <SlidersHorizontal size={16} />
                    <span title={parameterSummary}>
                      {!isAudio && defaultQuality ? (
                        <>
                          {durationPrefix}
                          {dimensionLabel}
                          <span className="media-draft-default-quality"> · {qualityLabel}</span>
                          {countSuffix}
                        </>
                      ) : (
                        parameterSummary
                      )}
                    </span>
                    <CaretDown size={12} />
                  </Button>
                </PopoverTrigger>
                <PopoverContent
                  side="top"
                  align="start"
                  sideOffset={8}
                  collisionPadding={12}
                  className="media-draft-parameters nodrag nowheel nopan nokey"
                  aria-label={t("media.editor.sizeQualitySettings")}
                >
                  <fieldset className="media-draft-controls" disabled={editorReadOnly}>
                    <legend className="sr-only">{t("media.editor.parameters")}</legend>
                    {isAudio ? (
                      <div className="media-draft-audio-parameters">
                        {(
                          [
                            { key: "speechRate", label: t("media.editor.speechRate"), min: -50, max: 100 },
                            { key: "loudnessRate", label: t("media.editor.loudnessRate"), min: -50, max: 100 },
                            { key: "pitchRate", label: t("media.editor.pitchRate"), min: -12, max: 12 },
                          ] as const
                        ).map(control => (
                          <label key={control.key}>
                            {control.label}
                            <Input
                              type="number"
                              min={control.min}
                              max={control.max}
                              step={1}
                              value={fields.parameters[control.key] ?? 0}
                              onChange={event =>
                                edit({
                                  parameters: {
                                    ...fields.parameters,
                                    [control.key]: Number(event.target.value),
                                  },
                                })
                              }
                            />
                          </label>
                        ))}
                        <p className="ui-muted">{t("media.editor.audioDurationHint")}</p>
                      </div>
                    ) : artifact.kind === "IMAGE" ? (
                      <div className="media-draft-image-parameters" data-fixed-size={fixedRatio && fixedResolution}>
                        {fixedRatio ? (
                          <FixedImageParameter
                            label={t("media.editor.aspectRatio")}
                            value={ASPECT_RATIO_LABELS[imageParameters.aspectRatio]}
                          />
                        ) : (
                          <FieldSet>
                            <FieldLegend>{t("media.editor.aspectRatio")}</FieldLegend>
                            <ToggleGroup
                              spacing={1}
                              type="single"
                              value={imageParameters.aspectRatio}
                              className="media-draft-choice-grid media-draft-aspect-grid"
                              onValueChange={selected => {
                                const next = ASPECT_RATIO_OPTIONS.find(option => String(option) === selected);
                                if (next !== undefined)
                                  edit({ parameters: { ...fields.parameters, ...imageParameters, aspectRatio: next } });
                              }}
                            >
                              {ASPECT_RATIO_OPTIONS.filter(value => supportedImageAspectRatios.includes(value)).map(
                                value => (
                                  <ToggleGroupItem key={value} value={String(value)}>
                                    <span
                                      className={`media-draft-ratio-icon ratio-${value.replace(":", "-").toLowerCase()}`}
                                      aria-hidden="true"
                                    />
                                    <small>{ASPECT_RATIO_LABELS[value]}</small>
                                  </ToggleGroupItem>
                                ),
                              )}
                            </ToggleGroup>
                          </FieldSet>
                        )}
                        {fixedResolution ? (
                          <FixedImageParameter
                            label={t("media.editor.resolution")}
                            value={imageParameters.resolution}
                          />
                        ) : (
                          <FieldSet>
                            <FieldLegend>{t("media.editor.resolution")}</FieldLegend>
                            <ToggleGroup
                              spacing={1}
                              type="single"
                              value={imageParameters.resolution}
                              className="media-draft-segmented"
                              onValueChange={selected => {
                                const next = RESOLUTION_OPTIONS.find(option => String(option) === selected);
                                if (next !== undefined)
                                  edit({ parameters: { ...fields.parameters, ...imageParameters, resolution: next } });
                              }}
                            >
                              {RESOLUTION_OPTIONS.filter(value => supportedImageResolutions.includes(value)).map(
                                value => (
                                  <ToggleGroupItem key={value} value={String(value)}>
                                    {value}
                                  </ToggleGroupItem>
                                ),
                              )}
                            </ToggleGroup>
                          </FieldSet>
                        )}
                        <FieldSet className="media-draft-batch">
                          <FieldLegend>{t("media.editor.batchSize")}</FieldLegend>
                          <ToggleGroup
                            spacing={1}
                            type="single"
                            value={String(imageParameters.generationCount)}
                            className="media-draft-segmented"
                            onValueChange={selected => {
                              const next = GENERATION_COUNT_OPTIONS.find(option => String(option) === selected);
                              if (next !== undefined)
                                edit({
                                  parameters: { ...fields.parameters, ...imageParameters, generationCount: next },
                                });
                            }}
                          >
                            {GENERATION_COUNT_OPTIONS.map(value => (
                              <ToggleGroupItem key={value} value={String(value)}>
                                {value}
                              </ToggleGroupItem>
                            ))}
                          </ToggleGroup>
                        </FieldSet>
                        {supportedImageQualities.length ? (
                          <FieldSet>
                            <FieldLegend>{t("media.editor.quality")}</FieldLegend>
                            <ToggleGroup
                              spacing={1}
                              type="single"
                              value={imageParameters.quality}
                              className="media-draft-segmented"
                              onValueChange={selected => {
                                const next = QUALITY_OPTIONS.find(option => String(option) === selected);
                                if (next !== undefined)
                                  edit({ parameters: { ...fields.parameters, ...imageParameters, quality: next } });
                              }}
                            >
                              {QUALITY_OPTIONS.filter(value => supportedImageQualities.includes(value)).map(value => (
                                <ToggleGroupItem key={value} value={String(value)}>
                                  {QUALITY_LABELS[value]}
                                </ToggleGroupItem>
                              ))}
                            </ToggleGroup>
                          </FieldSet>
                        ) : (
                          <FixedImageParameter
                            label={t("media.editor.quality")}
                            value={t("media.editor.fixedByModel")}
                          />
                        )}
                        <div className="media-draft-switch-row">
                          <span>{t("media.editor.transparentBackground")}</span>
                          <Switch
                            aria-label={t("media.editor.transparentBackground")}
                            checked={imageParameters.transparentBackground}
                            disabled={!chosenCapability?.supportsTransparentBackground}
                            title={
                              chosenCapability?.supportsTransparentBackground
                                ? undefined
                                : t("media.editor.transparencyUnsupported")
                            }
                            onCheckedChange={checked =>
                              edit({
                                parameters: {
                                  ...fields.parameters,
                                  ...imageParameters,
                                  transparentBackground: checked,
                                },
                              })
                            }
                          />
                        </div>
                      </div>
                    ) : (
                      <div className="media-draft-video-parameters">
                        <FieldSet>
                          <FieldLegend>{t("media.editor.aspectRatio")}</FieldLegend>
                          <ToggleGroup
                            spacing={1}
                            type="single"
                            value={videoParameters.aspectRatio}
                            className="media-draft-choice-grid media-draft-video-aspect-grid"
                            onValueChange={selected => {
                              const next = VIDEO_ASPECT_RATIO_OPTIONS.find(option => String(option) === selected);
                              if (next !== undefined)
                                edit({ parameters: { ...fields.parameters, ...videoParameters, aspectRatio: next } });
                            }}
                          >
                            {VIDEO_ASPECT_RATIO_OPTIONS.filter(
                              value => !autodlWorkflow || autoDlRatioSupported(autodlWorkflow, autodlTier, value),
                            ).map(value => (
                              <ToggleGroupItem
                                key={value}
                                value={String(value)}
                                aria-label={ASPECT_RATIO_LABELS[value]}
                              >
                                <span
                                  className={`media-draft-ratio-icon ratio-${value.replace(":", "-").toLowerCase()}`}
                                  aria-hidden="true"
                                />
                                <small>{ASPECT_RATIO_LABELS[value]}</small>
                              </ToggleGroupItem>
                            ))}
                          </ToggleGroup>
                        </FieldSet>
                        {autodlWorkflow || minimax || klingVideo ? (
                          <FieldSet>
                            <FieldLegend>{t("media.editor.resolution")}</FieldLegend>
                            <ToggleGroup
                              spacing={1}
                              type="single"
                              value={autodlTier}
                              className="media-draft-segmented"
                              onValueChange={selected => {
                                const next = autodlTiers.find(tier => tier === selected);
                                if (next)
                                  edit({
                                    parameters: { ...fields.parameters, ...videoParameters, videoResolution: next },
                                  });
                              }}
                            >
                              {autodlTiers.map(tier => (
                                <ToggleGroupItem key={tier} value={tier}>
                                  {videoResolutionLabel(tier)}
                                </ToggleGroupItem>
                              ))}
                            </ToggleGroup>
                          </FieldSet>
                        ) : null}
                        <p className="media-draft-fixed-parameter">
                          {t(klingVideo ? "media.editor.klingVideoProtocolHint" : "media.editor.fixedVideoQuality")}
                        </p>
                      </div>
                    )}
                    {artifact.kind === "VIDEO" ? (
                      <div className="media-draft-duration">
                        <label htmlFor={`${id}-duration`}>{t("media.editor.durationSeconds")}</label>
                        <Input
                          id={`${id}-duration`}
                          aria-describedby={chosenCapability ? `${id}-duration-help` : undefined}
                          min={Math.max(MIN_VIDEO_SECONDS, chosenCapability?.minimumSeconds ?? MIN_VIDEO_SECONDS)}
                          max={Math.min(MAX_VIDEO_SECONDS, chosenCapability?.maximumSeconds ?? MAX_VIDEO_SECONDS)}
                          step={1}
                          type="number"
                          value={duration ?? ""}
                          onChange={event =>
                            edit({ durationSeconds: event.target.value ? Number(event.target.value) : null })
                          }
                        />
                        {chosenCapability ? (
                          <span id={`${id}-duration-help`}>
                            {t("media.editor.durationRange", {
                              "0": chosenCapability.minimumSeconds,
                              "1": chosenCapability.maximumSeconds,
                            })}
                          </span>
                        ) : null}
                      </div>
                    ) : null}
                  </fieldset>
                </PopoverContent>
              </ParameterPopover>
            </div>
          ) : null}
          {!fullyDeclaredInputs && isAudio ? (
            <div className="media-draft-popover-anchor media-draft-voice-anchor">
              <Button
                variant="ghost"
                type="button"
                className="media-draft-toolbar-button"
                aria-label={t("media.editor.chooseVoice")}
                aria-expanded={popover === "voices"}
                onClick={event => togglePopover("voices", event.currentTarget)}
              >
                <MusicNotes size={17} />
                <span title={voiceLabel}>{voiceLabel}</span>
                <CaretDown size={12} />
              </Button>
              {popover === "voices" ? (
                <VoiceLibrary
                  containerRef={popoverRef}
                  selected={audioSpeaker}
                  onSelect={speaker => {
                    edit({ parameters: { ...fields.parameters, speaker } });
                    setPopover(null);
                    triggerRef.current?.focus();
                  }}
                  onClose={() => setPopover(null)}
                />
              ) : null}
            </div>
          ) : null}
          <div className="media-draft-submit">
            <span className="media-draft-cost" title={t("media.editor.estimateHint")}>
              <Coins size={16} />
              <span>
                {estimatedCost}
                {motionDurationUpperBound ? ` · ${t("media.pricing.referenceDurationUpperBound")}` : null}
              </span>
            </span>
            <PopoverPrimitive.Root open={submissionTipOpen} onOpenChange={setSubmissionTipOpen}>
              <PopoverPrimitive.Anchor asChild>
                <Button
                  size="sm"
                  className="media-draft-run"
                  type="button"
                  disabled={!canSubmit}
                  aria-label={runLabel}
                  title={occupied ? t("media.editor.activeTaskHint") : runLabel}
                  onClick={() => {
                    if (!canSubmit) return;
                    if (!runIntent && validationMessages.length > 0) {
                      setSubmissionTipOpen(true);
                      return;
                    }
                    setSubmissionTipOpen(false);
                    submitRun();
                  }}
                >
                  <span>
                    {submitting || runIntent
                      ? runLabel
                      : artifact.kind === "IMAGE"
                        ? t("canvas.studio.generateImage")
                        : artifact.kind === "AUDIO"
                          ? t("canvas.studio.generateAudio")
                          : t("media.generateVideo")}
                  </span>
                  <ArrowUp size={18} weight="bold" aria-hidden />
                </Button>
              </PopoverPrimitive.Anchor>
              <PopoverPrimitive.Portal>
                <PopoverPrimitive.Content
                  side="top"
                  align="end"
                  sideOffset={10}
                  className="media-draft-submit-tip z-[var(--ui-z-popup)] nodrag nowheel nopan"
                  aria-label={t("media.editor.checkInputs")}
                  onOpenAutoFocus={event => event.preventDefault()}
                  onCloseAutoFocus={event => event.preventDefault()}
                >
                  <Alert role="status">
                    <AlertDescription>
                      <div className="media-draft-submit-tip-heading">
                        <strong>{t("media.editor.checkInputs")}</strong>
                        <PopoverPrimitive.Close asChild>
                          <Button variant="ghost" size="icon-xs" type="button" aria-label={t("common.close")}>
                            <X />
                          </Button>
                        </PopoverPrimitive.Close>
                      </div>
                      <ul>
                        {validationMessages.map(message => (
                          <li key={message}>{message}</li>
                        ))}
                      </ul>
                    </AlertDescription>
                  </Alert>
                </PopoverPrimitive.Content>
              </PopoverPrimitive.Portal>
            </PopoverPrimitive.Root>
          </div>
        </div>
      </fieldset>
      <div className="media-draft-feedback">
        {editorReadOnly && directTasks.isSuccess ? (
          <EditorFeedbackRow>{t("media.editor.editingLocked")}</EditorFeedbackRow>
        ) : null}
        {fields.styleId && !supportsStyle ? (
          <EditorFeedbackRow tone="danger">{t("styles.promptRequired")}</EditorFeedbackRow>
        ) : null}
        {fields.styleId && supportsStyle && styles.isPending ? (
          <EditorFeedbackRow tone="loading">{t("styles.loading")}</EditorFeedbackRow>
        ) : null}
        {fields.styleId && styles.error ? (
          <EditorFeedbackRow
            tone="danger"
            action={
              <Button variant="ghost" size="xs" type="button" onClick={() => void styles.refetch()}>
                {t("common.retry")}
              </Button>
            }
          >
            {t("styles.loadFailed")}
          </EditorFeedbackRow>
        ) : null}
        {fields.styleId && styles.isSuccess && !selectedStyle?.enabled ? (
          <EditorFeedbackRow tone="danger">{t("styles.unavailableHint")}</EditorFeedbackRow>
        ) : null}
        {workflow ? (
          <>
            {fields.mediaInputs
              .filter(input => !dynamicUsedVersions.has(input.versionId))
              .map(input => (
                <EditorFeedbackRow
                  key={input.versionId}
                  action={
                    <Button
                      variant="ghost"
                      size="xs"
                      type="button"
                      disabled={editorReadOnly || dirty || save.isPending || removeConnectedInput.isPending}
                      onClick={() => removeReference(input.versionId)}
                    >
                      {t("media.editor.removeUnusedReferences")}
                    </Button>
                  }
                >
                  {t("media.editor.unassignedSlots")}
                </EditorFeedbackRow>
              ))}
            {runningHub?.retainSeconds ? (
              <EditorFeedbackRow>
                {t("media.editor.instanceRetentionCostHint", { "0": runningHub.retainSeconds })}
              </EditorFeedbackRow>
            ) : null}
          </>
        ) : null}
        {uploadBatch ? (
          <EditorFeedbackRow tone="loading">
            {uploadBatch.total > 1 ? (
              <>
                {t("media.editor.assetUploading")}{" "}
                <span className="tabular-nums">
                  {uploadBatch.index} / {uploadBatch.total}
                </span>
              </>
            ) : (
              t("media.editor.referenceUploading")
            )}
          </EditorFeedbackRow>
        ) : null}
        {uploadError ? (
          <EditorFeedbackRow
            tone="danger"
            action={
              failedUploads.length ? (
                <Button
                  variant="ghost"
                  size="xs"
                  type="button"
                  disabled={editorReadOnly || uploading}
                  onClick={() => void uploadFiles(failedUploads)}
                >
                  {t("media.editor.retryFailedImages")}
                </Button>
              ) : null
            }
          >
            {t("media.editor.referenceUploadFailed", { "0": uploadError.message })}
          </EditorFeedbackRow>
        ) : null}
        {submitting ? <EditorFeedbackRow tone="loading">{t("media.editor.submittingTask")}</EditorFeedbackRow> : null}
        {runError ? (
          <EditorFeedbackRow tone="danger">{t("media.editor.runFailed", { "0": runError.message })}</EditorFeedbackRow>
        ) : null}
        {directTasks.isPending ? (
          <EditorFeedbackRow tone="loading">{t("media.editor.taskChecking")}</EditorFeedbackRow>
        ) : null}
        {directTasks.error ? (
          <EditorFeedbackRow
            tone="danger"
            action={
              <Button variant="ghost" size="xs" type="button" onClick={() => void directTasks.refetch()}>
                {t("media.editor.retryTaskCheck")}
              </Button>
            }
          >
            {t("media.editor.taskStatusFailed", { "0": directTasks.error.message })}
          </EditorFeedbackRow>
        ) : null}
        {settings.isSuccess && !chosenCapability ? (
          <EditorFeedbackRow
            tone="warning"
            action={
              availableCapabilities.length > 0 ? (
                <Button
                  variant="ghost"
                  size="xs"
                  type="button"
                  disabled={editorReadOnly || libraryBusy}
                  onClick={event => togglePopover("models", event.currentTarget)}
                >
                  {t("models.chooseAvailable")}
                </Button>
              ) : (
                <>
                  <Button asChild variant="ghost" size="xs">
                    <a href="/settings/media" target="_blank" rel="noopener noreferrer">
                      {t("models.configureMedia")}
                    </a>
                  </Button>
                  <Button
                    variant="ghost"
                    size="xs"
                    type="button"
                    disabled={settings.isFetching}
                    onClick={() => void settings.refetch()}
                  >
                    {t("models.refreshConfiguration")}
                  </Button>
                </>
              )
            }
          >
            {fields.capabilityId
              ? t("media.editor.modelUnavailableHint")
              : availableCapabilities.length > 0
                ? t("media.editor.defaultModelMissingHint")
                : t("media.editor.noModelsHint")}
          </EditorFeedbackRow>
        ) : null}
        {settings.error ? (
          <EditorFeedbackRow
            tone="danger"
            action={
              <Button variant="ghost" size="xs" onClick={() => void settings.refetch()} type="button">
                {t("media.editor.retryModels")}
              </Button>
            }
          >
            {t("media.editor.modelSettingsFailed")}
          </EditorFeedbackRow>
        ) : null}
        {((chosenCapability?.adapterId === "ARK_SEEDANCE_2_I2V" || minimax) && videoCount > 0) ||
        (chosenCapability?.adapterId === "WAN_VIDEO" && videoCount + audioCount > 0) ? (
          <EditorFeedbackRow>{t("media.editor.videoRelayHint")}</EditorFeedbackRow>
        ) : null}
        {latestTask && (latestTask.status === "FAILED" || latestTask.status === "BLOCKED") ? (
          <EditorFeedbackRow tone="danger">
            {t("media.editor.generationIncomplete", {
              "0": taskErrorDetail(latestTask.errorCode, latestTask.output?.providerFailure),
            })}
          </EditorFeedbackRow>
        ) : null}
        {localProcessing &&
        latestTask.runId === null &&
        ["READY", "RUNNING", "SUBMITTING"].includes(latestTask.status) ? (
          <EditorFeedbackRow
            tone="neutral"
            taskStatus={latestTask.cancelRequested ? undefined : latestTask.status}
            action={
              <Button
                variant="ghost"
                size="xs"
                type="button"
                disabled={cancel.isPending || latestTask.cancelRequested}
                onClick={() => cancel.mutate(latestTask.id)}
              >
                {cancel.isPending || latestTask.cancelRequested
                  ? t(localAudioTrim ? "audio.trim.stopping" : "media.editor.compositionStopping")
                  : t(localAudioTrim ? "audio.trim.cancelTask" : "media.editor.cancelComposition")}
              </Button>
            }
          >
            {latestTask.cancelRequested
              ? t(localAudioTrim ? "audio.trim.stopRequested" : "media.editor.compositionStopRequested")
              : latestTask.status === "READY"
                ? t(localAudioTrim ? "audio.trim.queued" : "media.editor.compositionQueued")
                : t(localAudioTrim ? "audio.trim.running" : "media.editor.compositionRunning")}
          </EditorFeedbackRow>
        ) : null}
        {!localProcessing && latestTask?.status === "READY" && latestTask.runId === null ? (
          <EditorFeedbackRow
            tone={queue.error ? "warning" : "neutral"}
            taskStatus={queue.error ? undefined : latestTask.status}
            action={
              <Button
                variant="ghost"
                size="xs"
                type="button"
                disabled={cancel.isPending}
                onClick={() => cancel.mutate(latestTask.id)}
              >
                {cancel.isPending ? t("media.editor.canceling") : t("media.editor.cancelQueue")}
              </Button>
            }
          >
            {queue.error
              ? t("media.editor.queuePositionUnavailable")
              : queue.data
                ? t("media.editor.queuePosition", {
                    "0": queue.data.waitingAhead,
                    "1": QUEUE_LABELS[queue.data.reason],
                  })
                : t("tasks.status.queued")}
          </EditorFeedbackRow>
        ) : null}
        {cancel.error ? (
          <EditorFeedbackRow tone="danger">
            {t("media.editor.cancelFailed", { "0": cancel.error.message })}
          </EditorFeedbackRow>
        ) : null}
        {latestTask?.status === "UNKNOWN" ? (
          <EditorFeedbackRow tone="warning" title={t("tasks.status.unknown")}>
            {taskErrorDetail(latestTask.errorCode, latestTask.output?.providerFailure).replace(/^ · /, "")}
            {canRegenerateMediaTask(latestTask) ? <> {t("media.editor.regenerateUnknownHint")}</> : null}
          </EditorFeedbackRow>
        ) : null}
        {error ? (
          <EditorFeedbackRow
            tone="danger"
            action={
              <Button variant="ghost" size="xs" disabled={editorReadOnly} onClick={() => void retry()} type="button">
                {error instanceof ApiError && error.status === HTTP_STATUS.CONFLICT
                  ? t("media.editor.refreshVersion")
                  : failedRemovalVersionId
                    ? t("media.editor.retryRemoval")
                    : t("common.retrySave")}
              </Button>
            }
          >
            {error instanceof ApiError && error.status === HTTP_STATUS.CONFLICT
              ? t("media.editor.draftConflict")
              : error.message}
          </EditorFeedbackRow>
        ) : null}
      </div>
    </div>
  );
}
