import { useContext, useEffect, useMemo, useState } from "react";
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiError, assetContentUrl, getTask, listArtifactVersions, previewVideoComposition } from "@/shared/api/client";
import { create } from "zustand";
import {
  exportComicDrama,
  COMIC_DRAMA_OPERATION_PAGE_SIZE,
  listComicDramaOperations,
  type ComicDramaEpisode,
  type ComicDramaExportRequest,
} from "@/shared/api/comicDrama";
import { formatDate, formatNumber, t } from "@/shared/i18n";
import { createClientId } from "@/shared/lib/clientId";
import { Button } from "@/shared/ui/primitives/button";
import { Checkbox } from "@/shared/ui/primitives/checkbox";
import { Field, FieldGroup, FieldLabel } from "@/shared/ui/primitives/field";
import { Notice, Panel, StatusBadge } from "@/shared/ui/PagePrimitives";
import { LoadingState } from "@/shared/ui/LoadingState";
import { Select } from "@/shared/ui/Select";
import { compositionOutput, frameTimeMs } from "../canvas/compositionTimeline";
import { downloadSubtitleFile, encodeSubtitleFile, validSubtitleCues } from "../canvas/subtitles/subtitleExchange";
import type { SubtitleCue } from "../canvas/subtitles/subtitleTimeline";
import { CollectionActions, DramaField, NumberField, TextField } from "./ComicDramaControls";
import { ComicDramaPreview } from "./ComicDramaPreview";
import type { PickDramaResource, ResolveDramaResource } from "./ComicDramaScript";
import { videoDialogueBasis } from "./ComicDramaShots";
import { moveItem, replaceById, type DramaClip, type DramaEdit } from "./comicDramaDraft";
import { ComicDramaReadOnly } from "./comicDramaReadOnly";
import { useDramaDeliveryLimits } from "./useDramaDeliveryLimits";
import {
  analyzeDramaComposition,
  assembleDramaClips,
  captionTiming,
  clipForShot,
  clipOrderChanges,
  DEFAULT_DRAMA_RESOLUTION,
  dramaDeliveryBudget,
  dramaTimeline,
  type DramaResolution,
  EMPTY_EDIT,
  moveClipToShotOrder,
} from "./comicDramaTimeline";

const DONE = new Set(["SUCCEEDED", "FAILED", "CANCELED", "UNKNOWN", "BLOCKED"]);
type ExportIntent = { input: ComicDramaExportRequest; key: string };

// Keep the original command when moving from the editor to another project surface to fix a shot.
const useExportIntents = create<{
  entries: Record<string, ExportIntent | undefined>;
  put: (id: string, value: ExportIntent | undefined) => void;
}>(set => ({ entries: {}, put: (id, value) => set(state => ({ entries: { ...state.entries, [id]: value } })) }));

export function ComicDramaEdit({
  projectId,
  ownerId,
  episode,
  style,
  narrationVoice,
  savedVersion,
  unsaved,
  shotId,
  onUpdate,
  onPick,
  resolve,
  onShot,
}: {
  projectId: string;
  ownerId: string;
  episode: ComicDramaEpisode;
  style: string;
  narrationVoice: string;
  savedVersion: number;
  unsaved: boolean;
  shotId?: string;
  onUpdate: (update: (episode: ComicDramaEpisode) => ComicDramaEpisode) => void;
  onPick: PickDramaResource;
  resolve: ResolveDramaResource;
  onShot: (id: string) => void;
}) {
  const readOnly = useContext(ComicDramaReadOnly);
  const queryClient = useQueryClient();
  const intentId = `${ownerId}/${projectId}/${episode.id}`;
  const intent = useExportIntents(state => state.entries[intentId]);
  const setIntent = useExportIntents(state => state.put);
  const [selectedId, setSelectedId] = useState(shotId);
  const [burnCaptions, setBurnCaptions] = useState(intent?.input.burnCaptions ?? true);
  const [resolution, setResolution] = useState<DramaResolution>(
    intent?.input.composition.output?.resolution ?? DEFAULT_DRAMA_RESOLUTION,
  );
  const [captionError, setCaptionError] = useState(false);
  const edit = episode.edit ?? EMPTY_EDIT;
  const orderChanges = clipOrderChanges(episode);
  const timeline = dramaTimeline(episode);
  const activeId =
    edit.clips.some(clip => clip.shotId === selectedId) || timeline.some(item => item.shot.id === selectedId)
      ? selectedId
      : edit.clips[0]?.shotId;
  useEffect(() => setSelectedId(shotId), [shotId]);
  const capabilities = useDramaDeliveryLimits(projectId, { refresh: true });
  const limits = capabilities.data;
  const planInput = useMemo(
    () => analyzeDramaComposition(episode, narrationVoice, style, resolution),
    [episode, narrationVoice, style, resolution],
  );
  const budget = limits && dramaDeliveryBudget(episode, planInput, limits);
  const readyVisuals = !planInput.missingPictures.length && !planInput.staleClips.length && !!edit.clips.length;
  const canPlan =
    capabilities.isSuccess &&
    !capabilities.isFetching &&
    !!limits &&
    limits.resolutions.includes(resolution) &&
    !!budget &&
    !budget.previewExceeded &&
    !planInput.staleClips.length &&
    !!edit.clips.length;
  const plan = useQuery({
    queryKey: ["comic-drama", projectId, "preview", planInput.request],
    queryFn: ({ signal }) => previewVideoComposition(projectId, planInput.request, signal),
    enabled: canPlan,
    retry: false,
  });
  // Only the placeholder preview needs new offsets. Complete edits retain server millisecond rounding.
  const schedule = canPlan && plan.isSuccess ? plan.data : undefined;
  const previewPlan =
    schedule && !readyVisuals
      ? {
          ...schedule,
          shots: schedule.shots.map((shot, index) => ({
            ...shot,
            timelineStartMs: Math.floor(
              timeline.find(item => item.shot.id === edit.clips[index]?.shotId)?.start ?? shot.timelineStartMs,
            ),
          })),
        }
      : schedule;
  const duration = readyVisuals && schedule ? schedule.durationMs : Math.floor(timeline.at(-1)?.end ?? 0);
  const captions = captionTiming(previewPlan, planInput.orderedLines, edit.captions);
  // Without a voice schedule the list can contain only manual edits, not the complete preview SRT.
  const missingTiming = !previewPlan && planInput.orderedLines.some(lines => lines.length > 0);
  const invalidCaptions =
    captions.length > 0 &&
    (!validSubtitleCues(captions, duration) || captions.some(caption => /[\t\r]/u.test(caption.text)));
  const operationsKey = ["comic-drama-operations", projectId, "exports", episode.id];
  const exportJob = useMutation({
    mutationFn: ({ input, key }: ExportIntent) => exportComicDrama(projectId, input, key),
    onSuccess: () => {
      setIntent(intentId, undefined);
      void queryClient.invalidateQueries({ queryKey: operationsKey });
      void queryClient.invalidateQueries({ queryKey: ["comic-drama-operations", projectId, "activity"] });
    },
    onError: error => {
      if (error instanceof ApiError && error.status >= 400 && error.status < 500 && error.status !== 408)
        setIntent(intentId, undefined);
    },
  });
  const receipt = exportJob.data;
  const operations = useInfiniteQuery({
    queryKey: operationsKey,
    queryFn: ({ pageParam }) =>
      listComicDramaOperations(projectId, { kind: "EXPORT", episodeId: episode.id, beforeOperationId: pageParam }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: page => (page.length === COMIC_DRAMA_OPERATION_PAGE_SIZE ? page.at(-1)?.id : undefined),
    refetchInterval: query => {
      const history = query.state.data?.pages.flat() ?? [];
      const receiptPending = receipt && !DONE.has(receipt.status) && !history.some(item => item.id === receipt.id);
      return receiptPending || history.some(item => !DONE.has(item.status)) ? 2000 : false;
    },
    retry: false,
  });
  const history = operations.data?.pages.flat() ?? [];
  // A recovered receipt may arrive while history is loading. Display it without changing the cursor.
  const exports = receipt && !history.some(item => item.id === receipt.id) ? [receipt, ...history] : history;
  const canExport =
    readyVisuals &&
    !!schedule &&
    !plan.isFetching &&
    budget?.exceeded === false &&
    !planInput.stalePictures.length &&
    !planInput.staleNativeVoices.length &&
    !planInput.missingLines.length &&
    !invalidCaptions &&
    !unsaved;
  const patch = (update: (draft: DramaEdit) => DramaEdit) =>
    onUpdate(value => ({ ...value, edit: update(value.edit ?? EMPTY_EDIT) }));
  function updateClip(id: string, fields: Partial<DramaClip>) {
    patch(value => ({
      ...value,
      clips: value.clips.map(clip => (clip.shotId === id ? { ...clip, ...fields } : clip)),
    }));
  }
  function syncClip(shotId: string, kind?: DramaClip["kind"]) {
    const shot = episode.shots.find(item => item.id === shotId);
    if (!shot) return;
    patch(value => {
      const existing = value.clips.find(item => item.shotId === shotId);
      const preferred = kind ?? (shot.videoVersionId ? "VIDEO" : "IMAGE");
      const clip = clipForShot(shot, preferred, existing);
      if (!clip) return value;
      if (existing) return { ...value, clips: value.clips.map(item => (item.shotId === shotId ? clip : item)) };
      const position = episode.shots.findIndex(item => item.id === shotId);
      const next = value.clips.findIndex(item => episode.shots.findIndex(shot => shot.id === item.shotId) > position);
      const clips = [...value.clips];
      clips.splice(next < 0 ? clips.length : next, 0, clip);
      return { ...value, clips };
    });
  }
  function requestExport() {
    if (readOnly) return;
    if (intent) {
      exportJob.mutate(intent);
      return;
    }
    if (!canExport) return;
    const request = {
      expectedVersion: savedVersion,
      episodeId: episode.id,
      burnCaptions,
      composition: planInput.request,
    };
    const command = { input: request, key: createClientId() };
    setIntent(intentId, command);
    exportJob.mutate(command);
  }
  function downloadCaptions() {
    try {
      downloadSubtitleFile(encodeSubtitleFile(captions, duration, "SRT"), "SRT");
      setCaptionError(false);
    } catch {
      setCaptionError(true);
    }
  }

  return (
    <div className="comic-drama-columns comic-drama-edit">
      <section className="comic-drama-stack">
        <Panel
          title={t("video.edit.clipSettings")}
          actions={
            <Button
              type="button"
              variant="outline"
              disabled={readOnly}
              onClick={() => patch(value => ({ ...value, clips: assembleDramaClips(episode) }))}
            >
              {t("comicDrama.syncShots")}
            </Button>
          }
        >
          {orderChanges.size ? <Notice>{t("comicDrama.clipOrderDifference")}</Notice> : null}
          <ol className="comic-drama-edit-list">
            {edit.clips.map((clip, index) => {
              const source = episode.shots.find(shot => shot.id === clip.shotId);
              const title = source?.title ?? t("comicDrama.shot");
              const orderChange = orderChanges.get(clip.shotId);
              return (
                <li key={clip.shotId}>
                  <div className="comic-drama-row-heading">
                    <Button
                      id={`comic-clip-title-${clip.shotId}`}
                      variant={activeId === clip.shotId ? "secondary" : "ghost"}
                      size="sm"
                      type="button"
                      aria-pressed={activeId === clip.shotId}
                      onClick={() => setSelectedId(clip.shotId)}
                    >
                      {title}
                    </Button>
                    {orderChange ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={readOnly}
                        aria-describedby={`comic-clip-title-${clip.shotId}`}
                        onClick={() => onUpdate(value => moveClipToShotOrder(value, clip.shotId))}
                      >
                        {t("comicDrama.moveClipToShotOrder", { 0: orderChange.to + 1 })}
                      </Button>
                    ) : null}
                    <CollectionActions
                      item={title}
                      index={index}
                      length={edit.clips.length}
                      onMove={offset => patch(value => ({ ...value, clips: moveItem(value.clips, index, offset) }))}
                      onRemove={() =>
                        patch(value => ({ ...value, clips: value.clips.filter(item => item.shotId !== clip.shotId) }))
                      }
                    />
                  </div>
                  {activeId === clip.shotId ? (
                    <FieldGroup className="comic-drama-stack">
                      {source?.imageVersionId && source.videoVersionId ? (
                        <Field>
                          <FieldLabel htmlFor={`comic-source-${clip.shotId}`}>{t("comicDrama.source")}</FieldLabel>
                          <Select
                            id={`comic-source-${clip.shotId}`}
                            value={clip.kind}
                            disabled={readOnly}
                            onChange={event =>
                              syncClip(clip.shotId, event.target.value === "VIDEO" ? "VIDEO" : "IMAGE")
                            }
                          >
                            <option value="IMAGE">{t("comicDrama.mediaKeyframe")}</option>
                            <option value="VIDEO">{t("comicDrama.mediaVideo")}</option>
                          </Select>
                        </Field>
                      ) : null}
                      {source && planInput.staleClips.some(item => item.shotId === clip.shotId) ? (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={readOnly}
                          onClick={() => syncClip(clip.shotId)}
                        >
                          {t("comicDrama.syncClip")}
                        </Button>
                      ) : null}
                      <div className="comic-drama-field-row">
                        {clip.kind === "VIDEO" ? (
                          <NumberField
                            label={t("comicDrama.clipStart")}
                            value={clip.startMs}
                            min={0}
                            max={3_600_000}
                            step={100}
                            onChange={startMs => updateClip(clip.shotId, { startMs })}
                          />
                        ) : null}
                        <NumberField
                          label={t("comicDrama.durationMs")}
                          value={clip.durationMs}
                          min={100}
                          max={3_600_000}
                          step={100}
                          onChange={durationMs => updateClip(clip.shotId, { durationMs })}
                        />
                      </div>
                      {clip.kind === "VIDEO" ? (
                        <Field orientation="horizontal" className="comic-drama-checkbox">
                          <Checkbox
                            id={`comic-original-${clip.shotId}`}
                            checked={clip.keepAudio}
                            disabled={readOnly}
                            onCheckedChange={checked => updateClip(clip.shotId, { keepAudio: checked === true })}
                          />
                          <FieldLabel htmlFor={`comic-original-${clip.shotId}`}>{t("comicDrama.keepAudio")}</FieldLabel>
                        </Field>
                      ) : null}
                      <Button type="button" size="sm" variant="ghost" onClick={() => onShot(clip.shotId)}>
                        {t("comicDrama.openShot")}
                      </Button>
                    </FieldGroup>
                  ) : null}
                </li>
              );
            })}
          </ol>
        </Panel>
        <Panel title={t("video.edit.music")}>
          <div className="comic-drama-actions">
            <Button
              type="button"
              variant="outline"
              disabled={readOnly}
              onClick={() => onPick("AUDIO", item => patch(value => ({ ...value, musicVersionId: item.versionId })))}
            >
              {t("comicDrama.chooseMusic")}
            </Button>
            {edit.musicVersionId ? (
              <Button
                type="button"
                variant="ghost"
                disabled={readOnly}
                onClick={() => patch(value => ({ ...value, musicVersionId: null }))}
              >
                {t("storyboard.remove")}
              </Button>
            ) : null}
          </div>
          {edit.musicVersionId ? (
            <NumberField
              label={t("comicDrama.musicVolume")}
              value={edit.musicVolume}
              min={0}
              max={1}
              step={0.1}
              onChange={musicVolume => patch(value => ({ ...value, musicVolume }))}
            />
          ) : null}
        </Panel>
      </section>
      <section className="comic-drama-stack">
        <Panel title={t("video.edit.compositionPreview")}>
          <ComicDramaPreview
            key={shotId}
            projectId={projectId}
            timeline={timeline}
            edit={edit}
            captions={captions}
            plan={previewPlan}
            initialShotId={shotId}
            resolve={resolve}
            onShot={onShot}
          />
          {plan.isFetching && readyVisuals ? <LoadingState compact label={t("video.edit.preparingPreview")} /> : null}
          {canPlan && plan.error ? (
            <Notice tone="warning">
              <p>{plan.error.message}</p>
              <Button type="button" size="sm" variant="outline" onClick={() => void plan.refetch()}>
                {t("common.retryRead")}
              </Button>
            </Notice>
          ) : null}
          {planInput.missingPictures.length ? (
            <Notice tone="warning" title={t("comicDrama.missingVisual")}>
              <div className="comic-drama-actions">
                {planInput.missingPictures.map(shot => (
                  <Button type="button" variant="ghost" size="sm" key={shot.id} onClick={() => onShot(shot.id)}>
                    {shot.title}
                  </Button>
                ))}
                {planInput.missingPictures
                  .filter(shot => shot.imageVersionId || shot.videoVersionId)
                  .map(shot => (
                    <Button
                      key={shot.id}
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={readOnly}
                      id={`comic-clip-sync-${shot.id}`}
                      onClick={() => syncClip(shot.id)}
                    >
                      {t("comicDrama.syncClip")} · {shot.title}
                    </Button>
                  ))}
              </div>
            </Notice>
          ) : null}
          {planInput.staleClips.length ? <Notice tone="warning">{t("comicDrama.staleClips")}</Notice> : null}
          {planInput.stalePictures.length ? (
            <Notice tone="warning" title={t("comicDrama.reviewShots")}>
              <div className="comic-drama-actions">
                {planInput.stalePictures.map(shot => (
                  <Button type="button" variant="outline" size="sm" key={shot.id} onClick={() => onShot(shot.id)}>
                    {shot.title}
                  </Button>
                ))}
              </div>
            </Notice>
          ) : null}
          {planInput.staleNativeVoices.length ? (
            <Notice tone="warning" title={t("comicDrama.reviewNativeAudio")}>
              {planInput.staleNativeVoices.map(shot => (
                <div className="comic-drama-actions" key={shot.id}>
                  <Button type="button" variant="ghost" size="sm" onClick={() => onShot(shot.id)}>
                    {shot.title}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={readOnly}
                    onClick={() =>
                      onUpdate(value => ({
                        ...value,
                        shots: replaceById(value.shots, shot.id, item => ({
                          ...item,
                          videoDialogueBasis: videoDialogueBasis(item, value),
                        })),
                      }))
                    }
                  >
                    {t("comicDrama.keepNativeAudio")}
                  </Button>
                </div>
              ))}
            </Notice>
          ) : null}
          {planInput.missingLines.length ? (
            <Notice tone="warning" title={t("comicDrama.missingVoices")}>
              <p>{planInput.missingLines.map(line => line.text).join(" · ")}</p>
            </Notice>
          ) : null}
        </Panel>
        <Panel
          title={t("video.edit.outputSettings")}
          actions={
            <Button
              type="button"
              disabled={readOnly || exportJob.isPending || (!canExport && !intent)}
              onClick={requestExport}
            >
              {intent ? t("comicDrama.checkExport") : t("comicDrama.exportMp4")}
            </Button>
          }
        >
          {capabilities.isFetching ? <LoadingState compact label={t("video.edit.readingCapabilities")} /> : null}
          {capabilities.error ? (
            <Notice tone="danger">
              <p>{capabilities.error.message}</p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={capabilities.isFetching}
                onClick={() => void capabilities.refetch()}
              >
                {t("common.retryRead")}
              </Button>
            </Notice>
          ) : null}
          {limits && budget ? (
            <>
              <FieldGroup className="comic-drama-field-row flex-row">
                <DramaField label={t("video.edit.resolution")}>
                  {id => (
                    <Select
                      id={id}
                      disabled={readOnly || !!intent || !capabilities.isSuccess || capabilities.isFetching}
                      value={resolution}
                      onChange={event => {
                        const selected = limits.resolutions.find(item => item === event.target.value);
                        if (selected) setResolution(selected);
                      }}
                    >
                      {limits.resolutions.map(value => {
                        const { width, height } = compositionOutput(value, "9:16");
                        return (
                          <option key={value} value={value}>
                            {value.toLowerCase()} · {width} × {height}
                          </option>
                        );
                      })}
                    </Select>
                  )}
                </DramaField>
                <Field orientation="horizontal" className="comic-drama-checkbox">
                  <Checkbox
                    checked={burnCaptions}
                    disabled={readOnly || !!intent}
                    id="comic-burn-captions"
                    onCheckedChange={checked => setBurnCaptions(checked === true)}
                  />
                  <FieldLabel htmlFor="comic-burn-captions">{t("comicDrama.burnCaptions")}</FieldLabel>
                </Field>
              </FieldGroup>
              <div className="comic-drama-actions">
                <StatusBadge tone={budget.overDuration ? "danger" : "neutral"}>
                  {t("comicDrama.deliveryDuration", {
                    0: formatNumber(budget.durationMs / 1000),
                    1: formatNumber(Math.floor(frameTimeMs(limits.maxFrames)) / 1000),
                  })}
                </StatusBadge>
                <StatusBadge tone={budget.overShots ? "danger" : "neutral"}>
                  {t("comicDrama.deliveryShots", { 0: budget.shots, 1: limits.maxShots })}
                </StatusBadge>
                <StatusBadge tone={budget.overLines ? "danger" : "neutral"}>
                  {t("comicDrama.deliveryLines", { 0: budget.lines, 1: limits.maxLines })}
                </StatusBadge>
                <StatusBadge tone={budget.overSubtitles ? "danger" : "neutral"}>
                  {t("comicDrama.deliverySubtitles", { 0: budget.subtitles, 1: limits.maxSubtitles })}
                </StatusBadge>
              </div>
              {budget.exceeded ? (
                <Notice tone="danger" title={t("comicDrama.deliveryOverBudget")}>
                  {budget.overDuration ? (
                    <p>{t("comicDrama.deliveryTrim", { 0: budget.frames - limits.maxFrames })}</p>
                  ) : null}
                  {budget.overShots ? (
                    <p>{t("comicDrama.deliveryReduceShots", { 0: budget.shots - limits.maxShots })}</p>
                  ) : null}
                  {budget.overLines ? (
                    <p>{t("comicDrama.deliveryReduceLines", { 0: budget.lines - limits.maxLines })}</p>
                  ) : null}
                  {budget.overSubtitles ? (
                    <p>{t("comicDrama.deliveryReduceSubtitles", { 0: budget.subtitles - limits.maxSubtitles })}</p>
                  ) : null}
                </Notice>
              ) : null}
            </>
          ) : null}
          {intent && !exportJob.isPending ? (
            <Notice tone="warning">
              {t("comicDrama.deliveryPending", {
                0: intent.input.expectedVersion,
                1: (intent.input.composition.output?.resolution ?? DEFAULT_DRAMA_RESOLUTION).toLowerCase(),
              })}
            </Notice>
          ) : null}
          {unsaved && !intent ? <p>{t("comicDrama.saveBeforeExport")}</p> : null}
          {exportJob.error ? <Notice tone="danger">{exportJob.error.message}</Notice> : null}
        </Panel>
        <Panel
          title={t("video.edit.captionsTab")}
          actions={
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={readOnly}
              onClick={() =>
                patch(value => ({
                  ...value,
                  captions: [
                    ...value.captions,
                    {
                      id: createClientId(),
                      text: "",
                      startMs: 0,
                      endMs: Math.max(100, Math.min(1000, duration)),
                    },
                  ],
                }))
              }
            >
              {t("video.edit.addSubtitle")}
            </Button>
          }
        >
          <ol className="comic-drama-edit-list">
            {captions.map(caption => {
              const automatic = planInput.orderedLines.some(lines => lines.some(line => line.id === caption.id));
              const updateCaption = (fields: Partial<typeof caption>) =>
                patch(value => ({
                  ...value,
                  captions: value.captions.some(item => item.id === caption.id)
                    ? replaceById(value.captions, caption.id, item => ({ ...item, ...fields }))
                    : [...value.captions, { ...caption, ...fields }],
                }));
              return (
                <li key={caption.id}>
                  <FieldGroup>
                    <TextField
                      label={t("comicDrama.captionText")}
                      value={caption.text}
                      maxLength={500}
                      onChange={text => updateCaption({ text })}
                    />
                    {automatic ? (
                      <p className="ui-muted">
                        {caption.startMs}–{caption.endMs} ms
                      </p>
                    ) : (
                      <div className="comic-drama-field-row">
                        <NumberField
                          label={t("comicDrama.clipStart")}
                          value={caption.startMs}
                          min={0}
                          max={duration}
                          onChange={startMs => updateCaption({ startMs })}
                        />
                        <NumberField
                          label={t("comicDrama.captionEnd")}
                          value={caption.endMs}
                          min={1}
                          max={duration}
                          onChange={endMs => updateCaption({ endMs })}
                        />
                      </div>
                    )}
                    {edit.captions.some(item => item.id === caption.id) ? (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={readOnly}
                        onClick={() =>
                          patch(value => ({
                            ...value,
                            captions: value.captions.filter(item => item.id !== caption.id),
                          }))
                        }
                      >
                        {t(automatic ? "comicDrama.resetCaption" : "storyboard.remove")}
                      </Button>
                    ) : null}
                  </FieldGroup>
                </li>
              );
            })}
          </ol>
          <Button
            type="button"
            variant="outline"
            disabled={!captions.length || missingTiming || invalidCaptions}
            onClick={downloadCaptions}
          >
            {t("comicDrama.downloadPreviewSrt")}
          </Button>
          {captionError || invalidCaptions ? <Notice tone="danger">{t("video.edit.subtitleInvalid")}</Notice> : null}
        </Panel>
      </section>
      <section className="comic-drama-stack comic-drama-export">
        <Panel title={t("comicDrama.exports")}>
          {operations.isPending ? <LoadingState compact label={t("common.loading")} /> : null}
          {operations.error ? (
            <Notice tone="danger">
              <p>{operations.error.message}</p>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={operations.isFetching}
                onClick={() =>
                  void (operations.isFetchNextPageError ? operations.fetchNextPage() : operations.refetch())
                }
              >
                {t(operations.isFetching ? "common.loading" : "common.retryRead")}
              </Button>
            </Notice>
          ) : null}
          <ol className="comic-drama-edit-list">
            {exports.map(operation => (
              <li className="comic-drama-row-heading" key={operation.id}>
                <span>
                  v{operation.basisVersion} · {formatDate(operation.createdAt)}
                </span>
                <StatusBadge
                  tone={
                    operation.status === "SUCCEEDED" ? "success" : operation.status === "FAILED" ? "danger" : "neutral"
                  }
                >
                  {t(
                    operation.status === "WAITING_PROVIDER"
                      ? "comicDrama.taskWaitingProvider"
                      : `comicDrama.task${operation.status}`,
                  )}
                </StatusBadge>
                {operation.errorCode ? <small>{operation.errorCode}</small> : null}
                {operation.resultAssetId ? (
                  <Button variant="outline" size="sm" asChild>
                    <a href={assetContentUrl(projectId, operation.resultAssetId)} download={`${episode.title}.mp4`}>
                      {t("videoStudio.download")}
                    </a>
                  </Button>
                ) : null}
                {operation.status === "SUCCEEDED" && operation.resultVersionId && operation.resultAssetId ? (
                  <ArchivedExportCaptions
                    ownerId={ownerId}
                    projectId={projectId}
                    taskId={operation.taskId}
                    versionId={operation.resultVersionId}
                    assetId={operation.resultAssetId}
                  />
                ) : null}
              </li>
            ))}
          </ol>
          {operations.hasNextPage && !operations.isFetchNextPageError ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={operations.isFetching}
              onClick={() => void operations.fetchNextPage()}
            >
              {t(operations.isFetchingNextPage ? "common.loading" : "comicDrama.olderOperations")}
            </Button>
          ) : null}
        </Panel>
      </section>
    </div>
  );
}

function ArchivedExportCaptions({
  ownerId,
  projectId,
  taskId,
  versionId,
  assetId,
}: {
  ownerId: string;
  projectId: string;
  taskId: string;
  versionId: string;
  assetId: string;
}) {
  const [requested, setRequested] = useState(false);
  const archived = useQuery({
    queryKey: ["comic-drama-export-captions", ownerId, projectId, taskId, versionId],
    queryFn: () => readArchivedSrt(projectId, taskId, versionId, assetId),
    enabled: requested,
    staleTime: Infinity,
    retry: false,
  });
  if (requested && archived.isSuccess && archived.data === null) {
    return <small role="status">{t("comicDrama.noArchivedCaptions")}</small>;
  }
  return (
    <>
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={requested && archived.isFetching}
        onClick={() => {
          if (archived.data) downloadSubtitleFile(archived.data, "SRT");
          else if (requested) void archived.refetch();
          else setRequested(true);
        }}
      >
        {archived.data
          ? t("comicDrama.downloadArchivedSrt")
          : requested && archived.isFetching
            ? t("common.loading")
            : requested && archived.isError
              ? t("common.retryRead")
              : t("comicDrama.viewArchivedCaptions")}
      </Button>
      {requested && archived.error ? <small role="alert">{archived.error.message}</small> : null}
    </>
  );
}

async function readArchivedSrt(projectId: string, taskId: string, versionId: string, assetId: string) {
  const task = await getTask(projectId, taskId);
  const artifactId = task.output?.artifactId;
  // The receipt and the Task both point at the immutable render that produced this download.
  if (task.status !== "SUCCEEDED" || !artifactId || task.output?.artifactVersionId !== versionId) {
    throw new Error(t("comicDrama.archivedCaptionsUnavailable"));
  }
  const versions = await listArtifactVersions(projectId, artifactId);
  const content = versions.items.find(item => item.id === versionId)?.content;
  if (!content || !("sourceTaskId" in content) || content.sourceTaskId !== taskId || content.assetId !== assetId) {
    throw new Error(t("comicDrama.archivedCaptionsUnavailable"));
  }
  const composition = content.parameters.videoComposition;
  if (typeof composition !== "object" || composition === null || !("subtitles" in composition)) return null;
  const { subtitles } = composition;
  if (Array.isArray(subtitles) && subtitles.length === 0) return null;
  if (
    !Array.isArray(subtitles) ||
    !subtitles.every(isSubtitleCue) ||
    !("durationMs" in composition) ||
    typeof composition.durationMs !== "number"
  ) {
    throw new Error(t("comicDrama.archivedCaptionsUnavailable"));
  }
  try {
    return encodeSubtitleFile(subtitles, composition.durationMs, "SRT");
  } catch {
    throw new Error(t("comicDrama.archivedCaptionsUnavailable"));
  }
}

function isSubtitleCue(value: unknown): value is SubtitleCue {
  return (
    typeof value === "object" &&
    value !== null &&
    "text" in value &&
    typeof value.text === "string" &&
    "startMs" in value &&
    typeof value.startMs === "number" &&
    "endMs" in value &&
    typeof value.endMs === "number"
  );
}
