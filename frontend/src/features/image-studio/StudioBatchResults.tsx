import {
  Archive,
  ArrowsOutSimple,
  CheckCircle,
  CircleNotch,
  Clock,
  ClockCounterClockwise,
  DownloadSimple,
  MinusCircle,
  Question,
  WarningCircle,
} from "@/shared/ui/icons";
import { useCallback, useEffect, useLayoutEffect, useState, type CSSProperties } from "react";
import { assetContentUrl, assetThumbnailUrl } from "../../shared/api/client";
import type { CreateImageStudioBatch, ImageStudioBatch } from "../../shared/api/imageStudio";
import { t } from "../../shared/i18n";
import { BrandLogo } from "../../shared/ui/BrandLogo";
import { Notice } from "../../shared/ui/PagePrimitives";
import { PlaceholderIcon } from "../../shared/ui/PlaceholderIcon";
import { TaskStatusIcon, taskStatusPhase } from "../../shared/ui/TaskStatusIcon";
import { Button } from "../../shared/ui/primitives/button";
import {
  ARCHIVE_MISSING_CODE,
  ARCHIVE_RETRY_CODE,
  batchFeedback,
  batchReference,
  studioGallery,
  taskFeedback,
  type StudioFeedback,
  type StudioPreview,
  type StudioSlot,
  type StudioStatus,
} from "./studioGallery";

const DOWNLOAD_EXTENSIONS: Readonly<Record<string, string>> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
};
function downloadFilename(index: number, contentType: string) {
  const extension = DOWNLOAD_EXTENSIONS[contentType];
  return extension ? `image-${index}.${extension}` : `image-${index}`;
}

type FrameStatus = StudioStatus | "imageStudio.loadingPreview" | "media.card.previewUnavailable";

function statusAppearance(status: FrameStatus) {
  switch (status) {
    case "imageStudio.status.ready":
      return { tone: "queued", Icon: Clock };
    case "imageStudio.status.archiving":
      return { tone: "working", Icon: Archive };
    case "imageStudio.acceptanceUncertain":
    case "imageStudio.status.unknown":
      return { tone: "warning", Icon: Question };
    case "imageStudio.status.blocked":
    case "imageStudio.status.archiveMissing":
    case "imageStudio.status.partial":
    case "media.card.previewUnavailable":
      return { tone: "warning", Icon: WarningCircle };
    case "imageStudio.status.failed":
      return { tone: "danger", Icon: WarningCircle };
    case "imageStudio.loadingPreview":
      return { tone: "idle", Icon: Clock };
    case "imageStudio.status.canceled":
    case "imageStudio.emptyTitle":
      return { tone: "idle", Icon: MinusCircle };
    case "imageStudio.status.succeeded":
      return { tone: "complete", Icon: CheckCircle };
    default:
      return { tone: "working", Icon: CircleNotch };
  }
}

function BatchNotices({
  batch,
  status,
  readyCount,
  total,
}: {
  batch: ImageStudioBatch;
  status: StudioStatus;
  readyCount: number;
  total: number;
}) {
  const unknown = batch.tasks.some(task => task.status === "UNKNOWN");
  const blocked = batch.tasks.some(task => task.status === "BLOCKED");
  const archiving = batch.tasks.some(task => task.errorCode === ARCHIVE_RETRY_CODE);
  const missing = batch.tasks.some(task => task.errorCode === ARCHIVE_MISSING_CODE);
  const hasErrors = batch.tasks.some(task => task.errorCode);
  const terminal = !unknown && !blocked && !archiving && !missing;
  const partial = terminal && status === "imageStudio.status.partial";
  const failed = terminal && status === "imageStudio.status.failed";
  if (!unknown && !blocked && !archiving && !missing && !partial && !failed && !hasErrors) return null;
  return (
    <div className="image-studio-task-feedback">
      {unknown ? (
        <Notice tone="warning" title={t("imageStudio.status.unknown")}>
          <p>{t("imageStudio.unknownHint")}</p>
        </Notice>
      ) : null}
      {archiving ? (
        <Notice title={t("imageStudio.archiveRetryTitle")}>
          <p>{t("imageStudio.archiveRetryHint")}</p>
        </Notice>
      ) : null}
      {missing ? (
        <Notice tone="warning" title={t("imageStudio.archiveMissingTitle")}>
          <p>{t("imageStudio.archiveMissingHint")}</p>
        </Notice>
      ) : blocked ? (
        <Notice tone="warning" title={t("imageStudio.status.blocked")}>
          <p>{t("imageStudio.blockedHint")}</p>
        </Notice>
      ) : null}
      {partial || failed ? (
        <Notice tone={partial ? "warning" : "danger"} title={t(status)}>
          <p>
            {t(partial ? "imageStudio.partialResultHint" : "imageStudio.failedResultHint", {
              "0": readyCount,
              "1": total,
            })}
          </p>
        </Notice>
      ) : null}
      {hasErrors ? (
        <details>
          <summary className="w-fit cursor-pointer">{t("imageStudio.errorDetails")}</summary>
          {batch.tasks.map((task, index) =>
            task.errorCode ? (
              <p className="image-studio-task" key={task.id}>
                <strong>{t("imageStudio.taskLabel", { "0": index + 1 })}</strong>
                <span>{t(taskFeedback(task).status)}</span>
                <code>{task.errorCode}</code>
              </p>
            ) : null,
          )}
        </details>
      ) : null}
    </div>
  );
}

function GenerationFrame({
  status,
  taskStatus,
  prompt,
  format,
  onExit,
}: {
  status: FrameStatus;
  taskStatus?: StudioFeedback["taskStatus"];
  prompt: string;
  format: string;
  onExit?: () => void;
}) {
  const { tone, Icon } = statusAppearance(status);
  const phase = taskStatusPhase(taskStatus);
  const generating = phase === "generating";
  return (
    <div
      className="image-studio-generation-frame"
      data-tone={tone}
      data-generating={generating || undefined}
      data-exiting={onExit ? "" : undefined}
      aria-hidden={onExit ? true : undefined}
      onAnimationEnd={onExit}
    >
      <span className="image-studio-frame-format">{format}</span>
      <div className="image-studio-frame-content">
        <h2>
          {generating ? (
            <span className="image-studio-loading-mark" data-task-phase={phase} aria-hidden="true">
              <BrandLogo variant="square" decorative />
            </span>
          ) : phase ? (
            <TaskStatusIcon status={taskStatus} />
          ) : (
            <Icon aria-hidden="true" />
          )}
          {t(status)}
        </h2>
        {generating ? <span className="image-studio-exposure" aria-hidden="true" /> : null}
        <p title={prompt}>{prompt}</p>
      </div>
    </div>
  );
}

type ImageOutcome = "ready" | "failed";
type ImageRead = { outcome?: ImageOutcome; attempt?: number };
type ImageReads = Record<string, ImageRead>;

function previewUrl(url: string, attempt?: number) {
  return attempt === undefined ? url : `${url}?previewRetry=${attempt}`;
}

function retryFailedReads(reads: ImageReads, attempt: number, onlyVersion?: string): ImageReads {
  const next = { ...reads };
  for (const version of onlyVersion === undefined ? Object.keys(reads) : [onlyVersion]) {
    if (reads[version]?.outcome === "failed") next[version] = { attempt };
  }
  return next;
}

function ResultPhoto({
  preview,
  original,
  thumbnail,
  firstPhoto,
  onOriginal,
}: {
  preview: StudioPreview;
  original?: ImageRead;
  thumbnail?: ImageRead;
  firstPhoto: boolean;
  onOriginal: (outcome: ImageOutcome) => void;
}) {
  const { result, projectId, index } = preview;
  return (
    <span
      className="image-studio-photo"
      style={
        thumbnail?.outcome === "ready" && (!firstPhoto || original?.outcome !== "ready")
          ? { backgroundImage: `url("${previewUrl(assetThumbnailUrl(projectId, result.assetId), thumbnail.attempt)}")` }
          : undefined
      }
    >
      <img
        key={original?.attempt}
        src={previewUrl(assetContentUrl(projectId, result.assetId), original?.attempt)}
        width={result.width}
        height={result.height}
        alt={t("imageStudio.resultImage", { "0": index })}
        data-loaded={original?.outcome === "ready"}
        onLoad={() => onOriginal("ready")}
        onError={() => onOriginal("failed")}
      />
    </span>
  );
}

export type StudioResultsView =
  | { batch: ImageStudioBatch; gallery: ReturnType<typeof studioGallery> }
  | { request: CreateImageStudioBatch; pending: boolean };

export function StudioBatchResults({
  view,
  awaitingFirstPreview,
  onFirstPreview,
  onChoose,
  onPreview,
  onRestore,
  locked,
}: {
  view: StudioResultsView;
  awaitingFirstPreview: boolean;
  onFirstPreview: (batchId: string, version: string) => void;
  onChoose: (batchId: string, version: string) => void;
  onPreview: (preview: StudioPreview) => void;
  onRestore: (batch: ImageStudioBatch) => void;
  locked: boolean;
}) {
  const batch = "batch" in view ? view.batch : undefined;
  const { parameters, prompt } = "batch" in view ? view.batch : view.request;
  const { status, taskStatus }: StudioFeedback =
    "batch" in view
      ? batchFeedback(view.batch)
      : { status: view.pending ? "imageStudio.sendingRequest" : "imageStudio.acceptanceUncertain" };
  const gallery = "gallery" in view ? view.gallery : undefined;
  const active = gallery?.active;
  const slots: StudioSlot[] =
    gallery?.slots ?? Array.from({ length: parameters.generationCount ?? 1 }, (_, i) => ({ key: String(i), status }));
  const showSlotIcons = Boolean(active) || slots.some(slot => slot.status !== status);
  const [thumbnails, setThumbnails] = useState<ImageReads>({});
  const [originals, setOriginals] = useState<ImageReads>({});
  const [originalCandidate, setOriginalCandidate] = useState<string>();
  const [reveal, setReveal] = useState<{ version: string; playing: boolean }>();
  const finishReveal = useCallback(() => {
    setReveal(current => (current?.playing ? { ...current, playing: false } : current));
  }, []);
  let firstReady: StudioPreview | undefined;
  let thumbnailPending = false;
  let photo = active;
  if (awaitingFirstPreview && batch) {
    let next: StudioPreview | undefined;
    let current: StudioPreview | undefined;
    for (const [index, { result }] of slots.entries()) {
      if (!result) continue;
      const version = result.artifactVersionId;
      const preview = { result, projectId: batch.projectId, index: index + 1 };
      thumbnailPending ||= thumbnails[version]?.outcome === undefined;
      if (thumbnails[version]?.outcome === "ready" || originals[version]?.outcome === "ready") {
        firstReady = preview;
        break;
      }
      if (originals[version]?.outcome !== "failed") {
        next ??= preview;
        if (version === originalCandidate) current = preview;
      }
    }
    // Keep one original in flight. Newly archived earlier slots can win via their thumbnails,
    // but must not interrupt an in-flight original for a later numbered slot.
    photo = firstReady ?? current ?? next;
    if (!firstReady && photo?.result.artifactVersionId !== originalCandidate)
      setOriginalCandidate(photo?.result.artifactVersionId);
  }
  const firstVersion = firstReady?.result.artifactVersionId;
  const batchId = batch?.id;
  useLayoutEffect(() => {
    if (!batchId || !firstVersion) return;
    setReveal({
      version: firstVersion,
      playing: !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches,
    });
    onFirstPreview(batchId, firstVersion);
  }, [batchId, firstVersion, onFirstPreview]);
  const playing = reveal?.playing;
  useEffect(() => {
    if (!playing) return;
    const preference = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    if (!preference) return;
    function stopIfReduced() {
      if (preference?.matches) finishReveal();
    }
    preference.addEventListener("change", stopIfReduced);
    stopIfReduced();
    return () => preference.removeEventListener("change", stopIfReduced);
  }, [playing, finishReveal]);
  const waitingForImage = awaitingFirstPreview && !firstReady;
  const frameStatus =
    active && waitingForImage
      ? photo || thumbnailPending
        ? "imageStudio.loadingPreview"
        : "media.card.previewUnavailable"
      : status;
  const photoVersion = photo?.result.artifactVersionId;
  const firstPhoto = awaitingFirstPreview || (reveal !== undefined && reveal.version === photoVersion);
  const revealing = playing && firstPhoto;
  const photoThumbnail = photoVersion ? thumbnails[photoVersion] : undefined;
  const photoOriginal = photoVersion ? originals[photoVersion] : undefined;
  const photoFailed = photoOriginal?.outcome === "failed" && photoThumbnail?.outcome !== undefined;
  const canReload = waitingForImage ? frameStatus === "media.card.previewUnavailable" : photoFailed;
  function reloadPreview() {
    const attempt = Date.now();
    const version = waitingForImage ? undefined : photoVersion;
    setThumbnails(previous => retryFailedReads(previous, attempt, version));
    setOriginals(previous => retryFailedReads(previous, attempt, version));
  }
  const ratio = parameters.aspectRatio && parameters.aspectRatio !== "AUTO" ? parameters.aspectRatio : "1:1";
  const aspect = photo ? photo.result.width / photo.result.height : ratio.replace(":", " / ");
  const format = [ratio, parameters.resolution].filter(Boolean).join(" · ");
  const { tone } = statusAppearance(status);
  return (
    <>
      {batch && gallery ? (
        <BatchNotices batch={batch} status={status} readyCount={gallery.readyCount} total={slots.length} />
      ) : null}
      <div className="image-studio-hero" style={{ "--studio-result-ratio": aspect } as CSSProperties}>
        {photo && photoVersion ? (
          <Button
            className="image-studio-image-button"
            variant="ghost"
            size="content"
            type="button"
            data-version-id={photoVersion}
            aria-label={t("imageStudio.previewImage", { "0": photo.index })}
            aria-hidden={waitingForImage || undefined}
            inert={waitingForImage || undefined}
            style={waitingForImage ? { visibility: "hidden" } : undefined}
            onClick={() => onPreview(photo)}
          >
            <ResultPhoto
              key={photoVersion}
              preview={photo}
              original={photoOriginal}
              thumbnail={photoThumbnail}
              firstPhoto={firstPhoto}
              onOriginal={outcome =>
                setOriginals(previous => ({ ...previous, [photoVersion]: { ...previous[photoVersion], outcome } }))
              }
            />
            <span className="image-studio-photo-index" aria-hidden="true">
              {String(photo.index).padStart(2, "0")} / {String(slots.length).padStart(2, "0")}
            </span>
          </Button>
        ) : null}
        {!photo || waitingForImage || revealing ? (
          <GenerationFrame
            status={revealing ? "imageStudio.loadingPreview" : frameStatus}
            taskStatus={!revealing && frameStatus === status ? taskStatus : undefined}
            prompt={prompt}
            format={format}
            onExit={revealing ? finishReveal : undefined}
          />
        ) : null}
      </div>
      {canReload ? (
        <div className="flex shrink-0 flex-wrap items-center justify-center gap-2 text-sm text-muted-foreground">
          {photoFailed ? (
            <span aria-live="polite">
              {t(
                photoThumbnail.outcome === "ready"
                  ? "imageStudio.originalUnavailable"
                  : "media.card.previewUnavailable",
              )}
            </span>
          ) : null}
          <Button
            className="image-studio-reload-preview"
            variant="outline"
            size="sm"
            type="button"
            onClick={reloadPreview}
          >
            {t("imageStudio.reloadPreview")}
          </Button>
        </div>
      ) : null}
      <div className="image-studio-gallery">
        <div className="image-studio-gallery-caption">
          <div className="image-studio-gallery-summary" role="status" aria-atomic="true">
            <strong>
              {gallery
                ? t("imageStudio.readyCount", { "0": gallery.readyCount, "1": slots.length })
                : t("imageStudio.countLabel", { "0": slots.length })}
            </strong>
            <span className={active ? "image-studio-gallery-status" : "sr-only"} data-tone={tone}>
              {t(status)}
            </span>
          </div>
          {batch ? (
            <span className="image-studio-batch-reference" title={batch.id}>
              {t("imageStudio.batchReference", { "0": batchReference(batch.id) })}
            </span>
          ) : null}
        </div>
        <div className="image-studio-result-tools">
          <div className="image-studio-filmstrip" role="group" aria-label={t("imageStudio.variants")}>
            {slots.map((slot, index) => {
              const number = String(index + 1).padStart(2, "0");
              const item = slot.result;
              if (item && batch) {
                const label = t("imageStudio.chooseVariant", { "0": index + 1 });
                const version = item.artifactVersionId;
                const thumbnail = thumbnails[version];
                const previewUnavailable = thumbnail?.outcome === "failed";
                const setOutcome = (outcome: ImageOutcome) =>
                  setThumbnails(previous => ({ ...previous, [version]: { ...previous[version], outcome } }));
                return (
                  <Button
                    key={slot.key}
                    type="button"
                    variant="ghost"
                    size="content"
                    className="image-studio-variant"
                    data-version-id={version}
                    aria-pressed={!waitingForImage && version === photoVersion}
                    aria-label={label}
                    title={previewUnavailable ? `${label} · ${t("media.card.previewUnavailable")}` : label}
                    onClick={() => {
                      finishReveal();
                      onChoose(batch.id, version);
                    }}
                  >
                    {previewUnavailable ? (
                      <span className="image-studio-thumbnail-placeholder" aria-hidden="true">
                        <PlaceholderIcon kind="image" />
                        <WarningCircle className="image-studio-thumbnail-warning" />
                      </span>
                    ) : (
                      <img
                        key={thumbnail?.attempt}
                        src={previewUrl(assetThumbnailUrl(batch.projectId, item.assetId), thumbnail?.attempt)}
                        alt=""
                        onLoad={() => setOutcome("ready")}
                        onError={() => setOutcome("failed")}
                      />
                    )}
                    <span className="image-studio-slot-number" aria-hidden="true">
                      {number}
                    </span>
                  </Button>
                );
              }
              const { tone: slotTone, Icon } = statusAppearance(slot.status);
              const phase = taskStatusPhase(slot.taskStatus);
              const label = t("imageStudio.slotStatus", { "0": index + 1, "1": t(slot.status) });
              return (
                <span
                  key={slot.key}
                  className="image-studio-slot"
                  role="img"
                  aria-label={label}
                  title={label}
                  data-tone={slotTone}
                >
                  {showSlotIcons && (phase ? <TaskStatusIcon status={slot.taskStatus} /> : <Icon aria-hidden="true" />)}
                  {active || slot.status !== status ? (
                    <span className="image-studio-slot-status" aria-hidden="true">
                      {t(slot.status)}
                    </span>
                  ) : null}
                  <span className="image-studio-slot-number" aria-hidden="true">
                    {number}
                  </span>
                </span>
              );
            })}
          </div>
          {batch ? (
            <div className="image-studio-result-actions">
              <Button
                className="image-studio-restore"
                variant="ghost"
                size="icon-sm"
                type="button"
                disabled={locked}
                aria-label={t("imageStudio.restore")}
                title={t("imageStudio.restore")}
                onClick={() => onRestore(batch)}
              >
                <ClockCounterClockwise aria-hidden="true" />
              </Button>
              {active ? (
                <>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label={t("imageStudio.expandImage")}
                    title={t("imageStudio.expandImage")}
                    onClick={() => onPreview(active)}
                  >
                    <ArrowsOutSimple aria-hidden="true" />
                  </Button>
                  <Button asChild variant="ghost" size="icon-sm">
                    <a
                      href={assetContentUrl(batch.projectId, active.result.assetId)}
                      download={downloadFilename(active.index, active.result.contentType)}
                      title={t("imageStudio.downloadImage", { "0": active.index })}
                      aria-label={t("imageStudio.downloadImage", { "0": active.index })}
                    >
                      <DownloadSimple aria-hidden="true" />
                    </a>
                  </Button>
                </>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>
    </>
  );
}
