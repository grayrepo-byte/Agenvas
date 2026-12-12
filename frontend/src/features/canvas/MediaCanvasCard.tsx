import { createClientId } from "../../shared/lib/clientId";
import {
  ArrowClockwise,
  ArrowsOutSimple,
  CaretDown,
  CopySimple,
  Crop,
  Cube,
  HighDefinition,
  DownloadSimple,
  Eraser,
  Image as ImageIcon,
  MagicWand,
  MusicNotes,
  PaintBrush,
  Scissors,
  SlidersHorizontal,
  Smiley,
  Stack,
  Sun,
  UploadSimple,
  VideoCamera,
} from "@/shared/ui/icons";
import { TaskStatusIcon } from "@/shared/ui/TaskStatusIcon";
import { PlaceholderIcon } from "@/shared/ui/PlaceholderIcon";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  assetContentUrl,
  assetThumbnailUrl,
  getMediaSettings,
  getMediaFunctions,
  listDirectMediaTasks,
  runImageOperation,
  runVideoOperation,
  type Artifact,
  type CanvasItem,
  type RunImageOperationRequest,
  type RunVideoOperationRequest,
  type VideoOperation,
  type Task,
} from "../../shared/api/client";
import { t, useLocale } from "../../shared/i18n";
import { MEDIA_FILE_ACCEPT } from "../../shared/mediaFiles";
import { Button } from "../../shared/ui/primitives/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "../../shared/ui/primitives/dropdown-menu";
import { Input } from "../../shared/ui/primitives/input";
import { SaveToLibraryButton } from "../library/SaveToLibraryButton";
import { SaveCostumeReferenceButton } from "../reference-catalog/SaveCostumeReferenceButton";
import { ArtifactCardFrame } from "./ArtifactCardFrame";
import { readContentText } from "./artifactContent";
import { AudioPlayer } from "./AudioPlayer";
import { AudioTrimDialog } from "./AudioTrimDialog";
import { BrushMarkupEditor } from "./BrushMarkupEditor";
import { DirectorWorkbench } from "./DirectorWorkbench";
import { EditorFeedbackRow } from "./EditorFeedbackRow";
import { ImageOperationPanel } from "./ImageOperationPanel";
import { THREE_VIEW_OPTIONS, type ThreeViewType } from "./imageOperationOptions";
import { ImageResizePanel } from "./ImageResizePanel";
import { useImageReversePrompt } from "./useImageReversePrompt";
import { CropPanel } from "./CropPanel";
import { MediaPreviewDialog } from "./MediaPreviewDialog";
import { MediaCardUpload } from "./MediaCardUpload";
import {
  assetMetadataQueryOptions,
  displayedMediaAssetId,
  isMediaDraftDisplayed,
  mediaDraftQueryOptions,
  mediaVersionsQueryOptions,
} from "./mediaDisplay";
import { isMediaTaskRunning, latestMediaTask, MEDIA_TASK_REFRESH_INTERVAL_MS } from "./mediaTaskState";
import { MediaVersionPicker } from "./MediaVersionPicker";
import { RelightPanel } from "./RelightPanel";
import { SmartEditDialog } from "./SmartEditDialog";
import { taskErrorDetail } from "./taskErrorMessages";
import { VideoOperationPanel } from "./VideoOperationPanel";
import { VideoPreview } from "./VideoPreview";
import { ImageFunctionConfiguration } from "./ImageFunctionConfiguration";
import { MEDIA_FUNCTIONS_QUERY_KEY, imageFunction, mediaFunctionChoices } from "../../shared/mediaFunctions";

const TASK_LABELS: Partial<Record<Task["status"], string>> = {
  // Synchronous providers generate before returning, so SUBMITTING also covers generation time.
  get READY() {
    return t("tasks.status.queued");
  },
  get RUNNING() {
    return t("media.card.generating");
  },
  get SUBMITTING() {
    return t("media.card.generating");
  },
  get WAITING_PROVIDER() {
    return t("media.card.generating");
  },
  get FAILED() {
    return t("media.card.generationFailed");
  },
  get CANCELED() {
    return t("common.canceled");
  },
  get UNKNOWN() {
    return t("tasks.status.unknown");
  },
  get BLOCKED() {
    return t("media.card.blocked");
  },
  get SUCCEEDED() {
    return t("media.card.resultArchived");
  },
};
type ImageOperation = RunImageOperationRequest["operation"];
type ImageTool = ImageOperation | "BRUSH_MARKUP";

const EXTENSIONS = [
  {
    get label() {
      return t("media.card.threeView");
    },
    icon: Cube,
    operation: "THREE_VIEW",
    submenu: true,
  },
  {
    get label() {
      return t("media.card.splitLayers");
    },
    icon: Stack,
    operation: "LAYER_SPLIT",
    submenu: false,
  },
  {
    get label() {
      return t("media.card.changeExpression");
    },
    icon: Smiley,
    operation: "EXPRESSION_EDIT",
    submenu: false,
  },
  {
    get label() {
      return t("media.card.relight");
    },
    icon: Sun,
    operation: "RELIGHT",
    submenu: false,
  },
  {
    get label() {
      return t("media.card.upscaleTitle");
    },
    icon: ArrowsOutSimple,
    operation: "UPSCALE",
    submenu: false,
  },
  {
    get label() {
      return t("media.card.crop");
    },
    icon: Crop,
    operation: "CROP",
    submenu: false,
  },
  {
    get label() {
      return t("media.card.rotateClockwise");
    },
    icon: ArrowClockwise,
    operation: "ROTATE",
    submenu: false,
  },
  {
    get label() {
      return t("media.card.flipHorizontal");
    },
    icon: ArrowClockwise,
    operation: "FLIP_HORIZONTAL",
    submenu: false,
  },
  {
    get label() {
      return t("image.markupEditor.title");
    },
    icon: PaintBrush,
    operation: "BRUSH_MARKUP",
    submenu: false,
  },
  {
    get label() {
      return t("media.card.removeBackground");
    },
    icon: Scissors,
    operation: "REMOVE_BACKGROUND",
    submenu: false,
  },
  {
    get label() {
      return t("media.card.outpaint");
    },
    icon: ArrowsOutSimple,
    operation: "OUTPAINT",
    submenu: false,
  },
  {
    get label() {
      return t("media.card.removeObject");
    },
    icon: Eraser,
    operation: "OBJECT_REMOVE",
    submenu: false,
  },
  {
    get label() {
      return t("media.card.changeAngle");
    },
    icon: Cube,
    operation: "VIEW_ANGLE",
    submenu: false,
  },
] as const;

/** The media surface contains only the preview; editing and history live outside its bounds. */
export function MediaCanvasCard({
  artifact,
  item,
  selected,
  toolbarVisible,
  locked,
  onEdit,
  onDuplicate,
  onMakeMV,
  onComposeVideo,
  onEditVideo,
  compositionDisabledReason,
  children,
}: {
  artifact: Artifact;
  item: CanvasItem;
  selected: boolean;
  toolbarVisible?: boolean;
  locked: boolean;
  onEdit: () => void;
  onDuplicate?: () => void;
  onComposeVideo?: () => void;
  onEditVideo?: () => void;
  compositionDisabledReason?: string | null;
  onMakeMV?: () => void;
  children: ReactNode;
}) {
  useLocale();
  const [menuOpen, setMenuOpen] = useState(false);
  const [threeViewMenuOpen, setThreeViewMenuOpen] = useState(false);
  const [operationOpen, setOperationOpen] = useState<ImageTool | null>(null);
  const [smartEditSource, setSmartEditSource] = useState<{
    versionId: string;
    canvasVersion: number;
    assetId: string;
    title: string;
  } | null>(null);
  const [videoOperationOpen, setVideoOperationOpen] = useState<VideoOperation | null>(null);
  const [audioTrim, setAudioTrim] = useState<{
    assetId: string;
    sourceVersionId: string;
    expectedCanvasItemVersion: number;
    durationMs: number;
  } | null>(null);
  const videoCommand = useRef<{ payload: string; key: string; input: RunVideoOperationRequest } | null>(null);
  const [threeViewType, setThreeViewType] = useState<ThreeViewType | null>(null);
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [directorOpen, setDirectorOpen] = useState(false);
  const uploadInput = useRef<HTMLInputElement>(null);
  const queryClient = useQueryClient();
  const draft = useQuery(mediaDraftQueryOptions(artifact.projectId, item.id));
  const showDraft = isMediaDraftDisplayed(item, draft.data);
  const toolbarActive = selected && toolbarVisible !== false;
  const history = useQuery({
    ...mediaVersionsQueryOptions(artifact.projectId, item.id),
    // An existing version proves saved results; empty selections still need history to discover them.
    enabled: toolbarActive || item.selectedVersionId === null,
  });
  const hasResults = Boolean(history.data?.items.length);
  const tasks = useQuery({
    queryKey: ["direct-media-tasks", artifact.projectId, item.id],
    queryFn: () => listDirectMediaTasks(artifact.projectId, artifact.id, item.id),
    enabled: showDraft,
    refetchInterval: query => (query.state.data?.some(isMediaTaskRunning) ? MEDIA_TASK_REFRESH_INTERVAL_MS : false),
  });
  const latest = latestMediaTask(tasks.data);
  const showSavedResults = hasResults || latest?.status === "SUCCEEDED" || item.selectedVersionId !== null;
  const busy = showDraft && latest && isMediaTaskRunning(latest);
  // 草稿和历史读取完成后，才能确认节点处于空闲状态。
  const showIdlePlaceholder =
    !showSavedResults && !latest && !uploadFile && draft.isSuccess && history.isSuccess && tasks.isSuccess;
  const status =
    showDraft && latest
      ? latest.status === "SUCCEEDED" && item.selectedVersionId
        ? t("media.card.draftDisplayed")
        : TASK_LABELS[latest.status]
      : undefined;
  const assetId = displayedMediaAssetId(item, draft.data);
  const content = item.selectedVersion?.content;
  const parameters = content && typeof content === "object" && "parameters" in content ? content.parameters : null;
  const demo = Boolean(
    parameters && typeof parameters === "object" && "mock" in parameters && parameters.mock === true,
  );
  const isImage = artifact.kind === "IMAGE";
  const isAudio = artifact.kind === "AUDIO";
  const isVideo = artifact.kind === "VIDEO";
  const downloadLabel = isImage
    ? t("media.card.downloadImage")
    : isAudio
      ? t("media.card.downloadAudio")
      : t("media.card.downloadVideo");
  const reversePrompt = useImageReversePrompt({
    projectId: artifact.projectId,
    artifactId: artifact.id,
    canvasItemId: item.id,
    request:
      isImage && assetId && item.selectedVersionId
        ? { canvasItemId: item.id, sourceVersionId: item.selectedVersionId, expectedCanvasItemVersion: item.version }
        : null,
    enabled: isImage && Boolean(assetId) && toolbarActive,
  });
  const metadata = useQuery(assetMetadataQueryOptions(artifact.projectId, assetId));
  const audioDurationMs = metadata.data?.durationMs;
  const canTrimAudio = Number.isSafeInteger(audioDurationMs) && (audioDurationMs ?? 0) > 0;
  const settings = useQuery({
    queryKey: ["settings", "media"],
    queryFn: getMediaSettings,
    enabled: isImage && Boolean(assetId),
  });
  const functions = useQuery({
    queryKey: MEDIA_FUNCTIONS_QUERY_KEY,
    queryFn: getMediaFunctions,
    enabled: isImage && Boolean(assetId),
    retry: false,
  });
  const imageCommand = useRef<{ payload: string; key: string; input: RunImageOperationRequest } | null>(null);
  const operation = useMutation({
    mutationFn: (input: RunImageOperationRequest) => {
      const payload = JSON.stringify({ ...input, expectedCanvasItemVersion: undefined });
      if (imageCommand.current?.payload !== payload) imageCommand.current = { payload, key: createClientId(), input };
      return runImageOperation(artifact.projectId, artifact.id, imageCommand.current.input, imageCommand.current.key);
    },
    onSuccess: async () => {
      imageCommand.current = null;
      setOperationOpen(null);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["canvas", artifact.projectId] }),
        queryClient.invalidateQueries({ queryKey: ["canvas-connections", artifact.projectId] }),
        queryClient.invalidateQueries({ queryKey: ["direct-media-tasks", artifact.projectId] }),
      ]);
    },
  });
  const videoOperation = useMutation({
    mutationFn: (input: RunVideoOperationRequest) => {
      // A layout save after an uncertain response must replay the original command.
      const payload = JSON.stringify({ ...input, expectedCanvasItemVersion: undefined });
      if (videoCommand.current?.payload !== payload) videoCommand.current = { payload, key: createClientId(), input };
      return runVideoOperation(artifact.projectId, artifact.id, videoCommand.current.input, videoCommand.current.key);
    },
    onSuccess: async () => {
      videoCommand.current = null;
      setVideoOperationOpen(null);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["canvas", artifact.projectId] }),
        queryClient.invalidateQueries({ queryKey: ["canvas-connections", artifact.projectId] }),
        queryClient.invalidateQueries({ queryKey: ["direct-media-tasks", artifact.projectId] }),
      ]);
    },
  });
  const { isPending: operationPending, reset: resetOperation } = operation;
  const { isPending: videoPending, reset: resetVideoOperation } = videoOperation;

  useEffect(() => {
    if (toolbarActive) return;
    // The card stays mounted when its toolbar hides; dismiss all transient tool state.
    setMenuOpen(false);
    setThreeViewMenuOpen(false);
    setOperationOpen(null);
    setVideoOperationOpen(null);
    setThreeViewType(null);
    // Keep tracking an in-flight submission even after its panel is dismissed.
    if (!operationPending) resetOperation();
    if (!videoPending) resetVideoOperation();
  }, [toolbarActive, operationPending, resetOperation, videoPending, resetVideoOperation]);

  function runOperation(name: ImageOperation, parameters: RunImageOperationRequest["parameters"] = {}) {
    const sourceVersionId = item.selectedVersion?.id;
    if (!sourceVersionId || operation.isPending) return;
    const setting = functions.data?.find(entry => entry.operation === imageFunction(name));
    const configured =
      settings.data && setting?.capabilityId
        ? mediaFunctionChoices(settings.data, imageFunction(name)).find(
            ({ capability }) => capability.id === setting.capabilityId,
          )
        : undefined;
    if (!setting || !configured || configured.capability.adapterId !== "LOCAL_IMAGE_PROCESSOR") {
      setOperationOpen(name);
      return;
    }
    operation.mutate({
      canvasItemId: item.id,
      sourceVersionId,
      expectedCanvasItemVersion: item.version,
      operation: name,
      instruction: null,
      parameters,
      expectedFunctionVersion: setting.version,
      expectedCapabilityVersion: configured.capability.capabilityVersion,
    });
  }

  const operationImage =
    (operationOpen === "SMART_EDIT" || operationOpen === "COSTUME_EXTRACT") && smartEditSource
      ? smartEditSource
      : {
          versionId: item.selectedVersionId ?? "",
          canvasVersion: item.version,
          assetId: assetId ?? "",
          title: item.title,
        };

  function chooseOperation(name: ImageTool, threeView: ThreeViewType | null = null) {
    if ((name === "SMART_EDIT" || name === "COSTUME_EXTRACT") && item.selectedVersionId && assetId)
      setSmartEditSource({
        versionId: item.selectedVersionId,
        canvasVersion: item.version,
        assetId,
        title: item.title,
      });
    setMenuOpen(false);
    setThreeViewMenuOpen(false);
    setThreeViewType(threeView);
    if (name === "ROTATE") runOperation(name, { quarterTurns: 1 });
    else if (name === "FLIP_HORIZONTAL" || name === "FLIP_VERTICAL") runOperation(name);
    else setOperationOpen(name);
  }

  function imageToolMethod(name: ImageTool) {
    if (name === "BRUSH_MARKUP") return t("media.card.local");
    const setting = functions.data?.find(entry => entry.operation === imageFunction(name));
    const configured =
      settings.data && setting?.capabilityId
        ? mediaFunctionChoices(settings.data, imageFunction(name)).find(
            ({ capability }) => capability.id === setting.capabilityId,
          )
        : undefined;
    if (!configured) return t("models.unconfigured");
    return configured.capability.adapterId === "LOCAL_IMAGE_PROCESSOR" ? t("media.card.local") : "AI";
  }

  return (
    <ArtifactCardFrame
      title={item.title}
      kindLabel={isImage ? t("common.image") : isAudio ? t("common.audio") : t("common.video")}
      titleIcon={isImage ? <ImageIcon size={16} /> : isAudio ? <MusicNotes size={16} /> : <VideoCamera size={16} />}
      className={isAudio && assetId ? "audio-canvas-card" : undefined}
      selected={selected}
      locked={locked}
      toolbarVisible={toolbarVisible}
      toolbarStage={assetId ? "result" : "draft"}
      toolbarRaised={
        directorOpen || menuOpen || operationOpen !== null || videoOperationOpen !== null || audioTrim !== null
      }
      editableTitle={{ projectId: artifact.projectId, item }}
      toolbarLabel={t("media.card.toolbarLabel")}
      toolbar={
        <>
          <MediaVersionPicker projectId={artifact.projectId} item={item} />
          {assetId ? <SaveToLibraryButton projectId={artifact.projectId} itemId={item.id} /> : null}
          {isImage ? (
            <>
              <Button
                variant="ghost"
                type="button"
                disabled={locked || Boolean(busy) || operation.isPending}
                onClick={() => setDirectorOpen(true)}
              >
                <Cube data-icon="inline-start" />
                {t("director.title")}
              </Button>
              {assetId ? (
                <>
                  {item.selectedVersionId ? (
                    <SaveCostumeReferenceButton
                      projectId={artifact.projectId}
                      canvasItemId={item.id}
                      sourceVersionId={item.selectedVersionId}
                      expectedCanvasItemVersion={item.version}
                      sourceTitle={item.title}
                      disabled={locked || Boolean(busy) || operation.isPending}
                    />
                  ) : null}
                  {reversePrompt.controls}
                  <Button
                    variant="ghost"
                    type="button"
                    disabled={locked || Boolean(busy) || operation.isPending}
                    onClick={() => chooseOperation("COSTUME_EXTRACT")}
                  >
                    <Scissors data-icon="inline-start" />
                    {t("costume.extract")}
                  </Button>
                  <Button
                    variant="ghost"
                    type="button"
                    disabled={!assetId || Boolean(busy) || operation.isPending}
                    onClick={() => chooseOperation("SMART_EDIT")}
                  >
                    <MagicWand size={17} />
                    {t("media.card.smartEdit")}
                  </Button>
                  <Button
                    variant="ghost"
                    type="button"
                    disabled={!assetId || Boolean(busy) || operation.isPending}
                    onClick={() => runOperation("DEPTH_MAP")}
                  >
                    <Stack size={17} />
                    {t("media.card.extractDepth")}
                  </Button>
                  <Button
                    variant="ghost"
                    type="button"
                    disabled={!assetId || Boolean(busy) || operation.isPending}
                    onClick={() => setOperationOpen("RESIZE")}
                  >
                    <ArrowsOutSimple data-icon="inline-start" />
                    {t("image.resize.title")}
                  </Button>
                  <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen} modal={false}>
                    <DropdownMenuTrigger asChild>
                      <Button variant="ghost" type="button">
                        <MagicWand />
                        {t("media.card.extensions")}
                        <CaretDown />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent
                      aria-labelledby={undefined}
                      aria-label={t("media.card.imageExtensions")}
                      className="w-max p-2 nodrag nowheel nopan"
                    >
                      <DropdownMenuGroup>
                        {EXTENSIONS.map(entry =>
                          entry.submenu ? (
                            <DropdownMenuSub
                              key={entry.label}
                              open={threeViewMenuOpen}
                              onOpenChange={setThreeViewMenuOpen}
                            >
                              <DropdownMenuSubTrigger
                                className="py-2"
                                disabled={!assetId || Boolean(busy) || operation.isPending}
                              >
                                <entry.icon />
                                <span>{entry.label}</span>
                              </DropdownMenuSubTrigger>
                              <DropdownMenuSubContent
                                aria-labelledby={undefined}
                                aria-label={t("media.card.threeViewType")}
                                className="w-max p-2"
                              >
                                <DropdownMenuGroup>
                                  {THREE_VIEW_OPTIONS.map(option => (
                                    <DropdownMenuItem
                                      key={option.value}
                                      className="py-2"
                                      disabled={!assetId || Boolean(busy) || operation.isPending}
                                      onSelect={() => chooseOperation("THREE_VIEW", option.value)}
                                    >
                                      <option.icon />
                                      <span>{option.label}</span>
                                      <small>AI</small>
                                    </DropdownMenuItem>
                                  ))}
                                </DropdownMenuGroup>
                              </DropdownMenuSubContent>
                            </DropdownMenuSub>
                          ) : (
                            <DropdownMenuItem
                              key={entry.label}
                              className="py-2"
                              disabled={!assetId || Boolean(busy) || operation.isPending}
                              onSelect={() => chooseOperation(entry.operation)}
                            >
                              <entry.icon />
                              <span>{entry.label}</span>
                              <small>{imageToolMethod(entry.operation)}</small>
                            </DropdownMenuItem>
                          ),
                        )}
                      </DropdownMenuGroup>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </>
              ) : null}
              {operationOpen === "BRUSH_MARKUP" ? (
                assetId && item.selectedVersionId ? (
                  <BrushMarkupEditor
                    key={item.id}
                    projectId={artifact.projectId}
                    canvasItemId={item.id}
                    sourceVersionId={item.selectedVersionId}
                    expectedVersion={item.version}
                    sourceTitle={item.title}
                    sourceUrl={assetContentUrl(artifact.projectId, assetId)}
                    onClose={() => setOperationOpen(null)}
                  />
                ) : null
              ) : operationOpen && operationImage.assetId && operationImage.versionId ? (
                <ImageFunctionConfiguration
                  operation={operationOpen}
                  sourceVersionId={operationImage.versionId}
                  busy={operation.isPending}
                  onClose={() => {
                    setOperationOpen(null);
                    operation.reset();
                  }}
                  onSubmit={input =>
                    operation.mutate({
                      ...input,
                      canvasItemId: item.id,
                      sourceVersionId: operationImage.versionId,
                      expectedCanvasItemVersion: operationImage.canvasVersion,
                      operation: operationOpen,
                    })
                  }
                >
                  {({ capability, controls, parameterControls, submitDisabled, submit }) =>
                    operationOpen === "SMART_EDIT" ? (
                      <SmartEditDialog
                        projectId={artifact.projectId}
                        sourceVersionId={operationImage.versionId}
                        sourceTitle={operationImage.title}
                        sourceUrl={assetContentUrl(artifact.projectId, operationImage.assetId)}
                        capabilities={[capability]}
                        configuredMethod
                        extraControls={parameterControls}
                        submitDisabled={submitDisabled}
                        busy={operation.isPending}
                        error={operation.error}
                        onClose={() => {
                          setOperationOpen(null);
                          operation.reset();
                        }}
                        onSubmit={input =>
                          submit({}, input.instruction, {
                            referenceVersionIds: input.referenceVersionIds,
                            maskAssetId: input.maskAssetId ?? null,
                            ...(input.markupAssetId ? { markupAssetId: input.markupAssetId } : {}),
                          })
                        }
                      />
                    ) : operationOpen === "RELIGHT" ? (
                      <RelightPanel
                        sourceUrl={assetContentUrl(artifact.projectId, operationImage.assetId)}
                        capabilities={[capability]}
                        configuredMethod
                        extraControls={controls}
                        submitDisabled={submitDisabled}
                        busy={operation.isPending}
                        error={operation.error}
                        onClose={() => {
                          setOperationOpen(null);
                          operation.reset();
                        }}
                        onSubmit={(parameters, instruction) => submit(parameters, instruction)}
                      />
                    ) : operationOpen === "RESIZE" ? (
                      <ImageResizePanel
                        key={item.selectedVersionId}
                        sourceUrl={assetContentUrl(artifact.projectId, operationImage.assetId)}
                        sourceTitle={item.title}
                        sourceWidth={metadata.data?.width}
                        sourceHeight={metadata.data?.height}
                        loading={metadata.isPending}
                        metadataError={metadata.error}
                        onRetryMetadata={() => void metadata.refetch()}
                        busy={operation.isPending}
                        error={operation.error}
                        extraControls={controls}
                        submitDisabled={submitDisabled}
                        onClose={() => {
                          setOperationOpen(null);
                          operation.reset();
                        }}
                        onSubmit={parameters => submit(parameters)}
                      />
                    ) : operationOpen === "CROP" ? (
                      <CropPanel
                        sourceUrl={assetContentUrl(artifact.projectId, operationImage.assetId)}
                        sourceWidth={metadata.data?.width}
                        sourceHeight={metadata.data?.height}
                        busy={operation.isPending}
                        error={operation.error}
                        onClose={() => {
                          setOperationOpen(null);
                          operation.reset();
                        }}
                        onSubmit={parameters => submit(parameters)}
                      />
                    ) : (
                      <ImageOperationPanel
                        operation={operationOpen}
                        sourceUrl={assetContentUrl(artifact.projectId, operationImage.assetId)}
                        sourceTitle={item.title}
                        sourceWidth={metadata.data?.width}
                        sourceHeight={metadata.data?.height}
                        initialThreeViewType={threeViewType ?? undefined}
                        capabilities={[capability]}
                        extraControls={controls}
                        submitDisabled={submitDisabled}
                        busy={operation.isPending}
                        error={operation.error}
                        onClose={() => {
                          setOperationOpen(null);
                          operation.reset();
                        }}
                        onSubmit={(parameters, instruction) => submit(parameters, instruction)}
                      />
                    )
                  }
                </ImageFunctionConfiguration>
              ) : null}
            </>
          ) : null}
          {isVideo ? (
            <>
              {onComposeVideo ? (
                <Button
                  variant="ghost"
                  type="button"
                  disabled={
                    !assetId ||
                    !item.selectedVersionId ||
                    Boolean(busy) ||
                    videoPending ||
                    Boolean(compositionDisabledReason)
                  }
                  title={
                    compositionDisabledReason ??
                    (!item.selectedVersionId
                      ? t("canvas.workspace.compositionResultRequired")
                      : t("canvas.workspace.compositionHint"))
                  }
                  onClick={onComposeVideo}
                >
                  <MusicNotes data-icon="inline-start" />
                  {t("canvas.workspace.composeVideo")}
                </Button>
              ) : null}
              <span className="media-toolbar-divider" aria-hidden="true" />
              <Button
                variant="ghost"
                type="button"
                disabled={!assetId || !item.selectedVersionId || Boolean(busy) || videoPending}
                onClick={() => {
                  videoOperation.reset();
                  setVideoOperationOpen("UPSCALE");
                }}
              >
                <HighDefinition size={17} />
                {t("media.video.upscale")}
              </Button>
              <span className="media-toolbar-divider" aria-hidden="true" />
              <Button
                variant="ghost"
                type="button"
                disabled={!assetId || !item.selectedVersionId || Boolean(busy) || videoPending}
                onClick={() => {
                  videoOperation.reset();
                  setVideoOperationOpen("DEPTH_MAP");
                }}
              >
                <Stack size={17} />
                {t("media.card.extractDepth")}
              </Button>
              <span className="media-toolbar-divider" aria-hidden="true" />
              <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen} modal={false}>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" type="button">
                    <MagicWand size={17} />
                    {t("media.video.edit")}
                    <CaretDown size={14} />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent aria-label={t("media.video.editTools")} className="w-max p-2 nodrag nowheel nopan">
                  <DropdownMenuGroup>
                    {onEditVideo ? (
                      <DropdownMenuItem
                        disabled={!assetId || !item.selectedVersionId || Boolean(busy) || videoPending}
                        onSelect={() => {
                          setMenuOpen(false);
                          onEditVideo();
                        }}
                      >
                        {t("video.edit.title")}
                      </DropdownMenuItem>
                    ) : null}
                    <DropdownMenuItem
                      className="py-2"
                      disabled={!assetId || !item.selectedVersionId || Boolean(busy) || videoPending}
                      onSelect={() => {
                        setMenuOpen(false);
                        videoOperation.reset();
                        setVideoOperationOpen("EXTRACT_AUDIO");
                      }}
                    >
                      <MusicNotes size={17} />
                      <span>{t("media.video.extractAudio")}</span>
                    </DropdownMenuItem>
                  </DropdownMenuGroup>
                </DropdownMenuContent>
              </DropdownMenu>
              {videoOperationOpen && item.selectedVersionId ? (
                <VideoOperationPanel
                  operation={videoOperationOpen}
                  sourceUrl={assetId ? assetContentUrl(artifact.projectId, assetId) : undefined}
                  posterUrl={assetId ? assetThumbnailUrl(artifact.projectId, assetId) : undefined}
                  sourceVersionId={item.selectedVersionId}
                  sourceTitle={item.title}
                  busy={videoPending}
                  error={videoOperation.error}
                  onClose={() => {
                    setVideoOperationOpen(null);
                    videoOperation.reset();
                  }}
                  onSubmit={input =>
                    videoOperation.mutate({
                      ...input,
                      operation: videoOperationOpen,
                      canvasItemId: item.id,
                      sourceVersionId: item.selectedVersionId ?? "",
                      expectedCanvasItemVersion: item.version,
                    })
                  }
                />
              ) : null}
            </>
          ) : null}
          {isAudio ? (
            <Button
              variant="ghost"
              type="button"
              disabled={locked || !assetId || !item.selectedVersionId || Boolean(busy) || !canTrimAudio}
              title={!canTrimAudio ? t("audio.trim.durationRequired") : undefined}
              onClick={() => {
                if (assetId && item.selectedVersionId && metadata.data?.durationMs)
                  setAudioTrim({
                    assetId,
                    sourceVersionId: item.selectedVersionId,
                    expectedCanvasItemVersion: item.version,
                    durationMs: metadata.data.durationMs,
                  });
              }}
            >
              <Scissors data-icon="inline-start" />
              {t("audio.trim.title")}
            </Button>
          ) : null}
          {isAudio && assetId && onMakeMV ? (
            <Button variant="ghost" type="button" onClick={onMakeMV}>
              <VideoCamera size={17} />
              {t("media.card.musicVideo")}
            </Button>
          ) : null}
          <Button variant="ghost" type="button" onClick={onEdit} title={t("media.card.regenerateHint")}>
            <ArrowClockwise size={17} />
            {item.selectedVersionId ? t("media.card.regenerate") : t("media.card.editDraft")}
          </Button>
          {onDuplicate ? (
            <Button variant="ghost" type="button" onClick={onDuplicate} title={t("media.card.copyHint")}>
              <CopySimple size={17} />
              {t("common.copy")}
            </Button>
          ) : null}
          {assetId ? (
            <Button asChild variant="ghost" size="icon-sm">
              <a
                href={assetContentUrl(artifact.projectId, assetId)}
                download
                aria-label={downloadLabel}
                title={downloadLabel}
              >
                <DownloadSimple aria-hidden />
              </a>
            </Button>
          ) : null}
        </>
      }
    >
      {children}
      {audioTrim ? (
        <AudioTrimDialog
          projectId={artifact.projectId}
          artifactId={artifact.id}
          source={{
            canvasItemId: item.id,
            sourceVersionId: audioTrim.sourceVersionId,
            expectedCanvasItemVersion: audioTrim.expectedCanvasItemVersion,
          }}
          src={assetContentUrl(artifact.projectId, audioTrim.assetId)}
          title={item.title}
          durationMs={audioTrim.durationMs}
          onClose={() => setAudioTrim(null)}
        />
      ) : null}
      {/* A modal editing session outlives toolbar visibility and selection changes. */}
      {isImage && directorOpen ? (
        <DirectorWorkbench
          key={item.id}
          projectId={artifact.projectId}
          artifactId={artifact.id}
          canvasItemId={item.id}
          expectedVersion={item.version}
          sourceVersionId={item.selectedVersionId}
          sourceTitle={item.title}
          sourceUrl={assetId ? assetContentUrl(artifact.projectId, assetId) : undefined}
          initialScene={item.selectedVersion?.frozenInput?.directorScene}
          onClose={() => setDirectorOpen(false)}
        />
      ) : null}
      {(isImage || isAudio || isVideo) && !assetId ? (
        <Input
          ref={uploadInput}
          className="sr-only nodrag"
          type="file"
          aria-label={
            isAudio
              ? t("media.card.chooseAudioUpload")
              : isVideo
                ? t("media.card.chooseVideoUpload")
                : t("media.card.chooseImageUpload")
          }
          accept={isAudio ? MEDIA_FILE_ACCEPT.AUDIO : isVideo ? MEDIA_FILE_ACCEPT.VIDEO : MEDIA_FILE_ACCEPT.IMAGE}
          onClick={event => event.stopPropagation()}
          onPointerDown={event => event.stopPropagation()}
          onChange={event => {
            const selectedFile = event.currentTarget.files?.[0];
            event.currentTarget.value = "";
            if (selectedFile) setUploadFile(selectedFile);
          }}
        />
      ) : null}
      {assetId ? (
        <>
          <MediaPreview
            key={assetId}
            assetId={assetId}
            artifact={artifact}
            title={item.title}
            audioDescription={readContentText(content, "prompt")}
            demo={demo}
            selected={selected}
            audioEditing={audioTrim !== null}
            width={metadata.data?.width ?? undefined}
            height={metadata.data?.height ?? undefined}
            contentType={metadata.data?.contentType}
          />
          {metadata.error ? (
            <p className="media-card-error media-card-size-error nodrag" role="alert">
              {isAudio
                ? t("audio.trim.metadataFailed")
                : metadata.data
                  ? isImage
                    ? t("media.card.imageDimensionsRefreshFailed")
                    : t("media.card.videoDimensionsRefreshFailed")
                  : isImage
                    ? t("media.card.imageDimensionsLoadFailed")
                    : t("media.card.videoDimensionsLoadFailed")}
              <Button
                variant="ghost"
                type="button"
                onClick={() => void metadata.refetch()}
                disabled={metadata.isFetching}
              >
                {metadata.isFetching
                  ? t("common.retrying")
                  : isAudio
                    ? t("audio.trim.retryMetadata")
                    : t("media.card.retryDimensions")}
              </Button>
            </p>
          ) : null}
        </>
      ) : (
        <div className="media-card-empty">
          {busy && !uploadFile && latest.status !== "READY" ? (
            <EditorFeedbackRow tone="loading" ariaLabel={status}>
              {status}
            </EditorFeedbackRow>
          ) : busy ? (
            <div className="media-card-state media-card-task-activity" role="status" aria-label={status}>
              {!uploadFile ? (
                <span className="media-card-task-mark" aria-hidden="true">
                  <span className="ui-frame-corners" />
                  <TaskStatusIcon status={latest.status} />
                  <span className="media-card-task-dots">
                    <span />
                    <span />
                    <span />
                  </span>
                </span>
              ) : null}
              {status}
            </div>
          ) : (
            <>
              {showDraft && latest && !uploadFile ? <TaskStatusIcon status={latest.status} /> : null}
              {showIdlePlaceholder ? <PlaceholderIcon kind={isImage ? "image" : isAudio ? "audio" : "video"} /> : null}
              {status ? (
                <div className="media-card-state" role="status">
                  {status}
                  {latest?.status === "SUCCEEDED" ? <small>{t("media.card.savedResultHint")}</small> : null}
                  {latest?.errorCode || latest?.output?.providerFailure ? (
                    <small>
                      {taskErrorDetail(latest?.errorCode, latest?.output?.providerFailure).replace(/^ · /, "")}
                    </small>
                  ) : null}
                  {latest?.status === "UNKNOWN" && !latest.runId ? (
                    <small>{t("media.card.retryEditorHint")}</small>
                  ) : null}
                </div>
              ) : null}
              {uploadFile ? (
                <MediaCardUpload
                  key={`${uploadFile.name}:${uploadFile.size}:${uploadFile.lastModified}`}
                  artifact={artifact}
                  item={item}
                  initialFile={uploadFile}
                  compact
                  onDone={() => setUploadFile(null)}
                />
              ) : latest?.status === "UNKNOWN" || latest?.status === "BLOCKED" ? (
                <Button variant="ghost" className="media-upload-button nodrag" type="button" onClick={onEdit}>
                  <SlidersHorizontal size={15} />
                  {t("media.card.viewTask")}
                </Button>
              ) : showSavedResults ? null : (
                <Button
                  variant="outline"
                  className="media-upload-button nodrag"
                  type="button"
                  onPointerDown={event => event.stopPropagation()}
                  onClick={event => {
                    event.stopPropagation();
                    uploadInput.current?.click();
                  }}
                >
                  <UploadSimple data-icon="inline-start" />
                  {isAudio
                    ? t("media.card.uploadAudio")
                    : isVideo
                      ? t("media.card.uploadVideo")
                      : t("media.uploadImage")}
                </Button>
              )}
            </>
          )}
          {draft.error ? (
            <p className="media-card-error" role="alert">
              {t("media.card.draftLoadFailed")}
              <Button variant="ghost" type="button" className="nodrag" onClick={() => void draft.refetch()}>
                {t("common.retry")}
              </Button>
            </p>
          ) : null}
          {tasks.error ? (
            <p className="media-card-error" role="alert">
              {t("media.card.statusUnavailable")}
              <Button variant="ghost" type="button" className="nodrag" onClick={() => void tasks.refetch()}>
                {t("media.card.retryStatus")}
              </Button>
            </p>
          ) : null}
        </div>
      )}
      {isImage && selected ? reversePrompt.feedback : null}
    </ArtifactCardFrame>
  );
}

/**
 * Image cards load the archived original so a resized node stays sharp; the archived 480px
 * preview is kept for later list-style surfaces and is not used here. Videos load only their
 * cover frame until the pointer enters the preview.
 */
function MediaPreview({
  artifact,
  assetId,
  title,
  audioDescription,
  demo,
  selected,
  audioEditing,
  width,
  height,
  contentType,
}: {
  artifact: Artifact;
  assetId: string;
  title: string;
  audioDescription: string;
  demo: boolean;
  selected: boolean;
  audioEditing?: boolean;
  width?: number;
  height?: number;
  contentType?: string;
}) {
  useLocale();
  const [failed, setFailed] = useState(false);
  const [expanded, setExpanded] = useState(false);

  if (artifact.kind === "AUDIO")
    return (
      <AudioPlayer
        key={assetId}
        src={assetContentUrl(artifact.projectId, assetId)}
        title={title}
        description={audioDescription || title}
        selected={selected}
        demo={demo}
        playbackResetKey={audioEditing ? "editing" : "preview"}
      />
    );
  if (artifact.kind === "VIDEO")
    return (
      <VideoPreview
        key={assetId}
        title={title}
        demo={demo}
        src={assetContentUrl(artifact.projectId, assetId)}
        posterSrc={assetThumbnailUrl(artifact.projectId, assetId)}
        width={width}
        height={height}
        contentType={contentType}
      />
    );
  return (
    <div className="media-card-preview">
      {!failed ? (
        <img
          alt={t("media.card.mediaLabel", { "0": title, "1": t("media.card.preview") })}
          decoding="async"
          draggable={false}
          loading="lazy"
          onError={() => setFailed(true)}
          src={assetContentUrl(artifact.projectId, assetId)}
        />
      ) : (
        <div className="media-card-empty media-card-preview-unavailable">
          <PlaceholderIcon kind="image" />
          <span>{t("media.card.previewUnavailable")}</span>
          <Button variant="ghost" className="media-upload-button nodrag" type="button" onClick={() => setFailed(false)}>
            {t("media.card.retryPreview")}
          </Button>
        </div>
      )}
      {demo ? <span className="media-demo-badge">{t("media.card.mockAsset")}</span> : null}
      <Button
        variant="media-overlay"
        size="icon-lg"
        className="media-expand-button nodrag nowheel nopan"
        type="button"
        aria-label={t("media.card.upscale")}
        title={t("media.card.upscale")}
        onPointerDown={event => event.stopPropagation()}
        onMouseDown={event => event.stopPropagation()}
        onClick={event => {
          event.stopPropagation();
          setExpanded(true);
        }}
      >
        <ArrowsOutSimple size={19} />
      </Button>
      {expanded ? (
        <MediaPreviewDialog
          kind="image"
          title={title}
          width={width}
          height={height}
          sourceUrl={assetContentUrl(artifact.projectId, assetId)}
          onClose={() => setExpanded(false)}
        />
      ) : null}
    </div>
  );
}
