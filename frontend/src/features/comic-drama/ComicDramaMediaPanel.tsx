import { visualDirection } from "./ComicDramaShots";
import { useMutation, useQuery, useQueryClient, type InfiniteData } from "@tanstack/react-query";
import { useContext, useEffect, useMemo, useState } from "react";
import { ApiError, assetContentUrl, cancelQueuedDirectMediaTask, getMediaSettings } from "@/shared/api/client";
import {
  generateComicDramaMedia,
  getComicDramaOperation,
  quoteComicDramaMedia,
  resumeComicDramaPoll,
  type ComicDramaDocument,
  type ComicDramaEpisode,
  type ComicDramaMediaRequest,
  type ComicDramaOperation,
  type ComicDramaWorkspace,
} from "@/shared/api/comicDrama";
import { formatDate, t } from "@/shared/i18n";
import { createClientId } from "@/shared/lib/clientId";
import { Notice, Panel, StatusBadge } from "@/shared/ui/PagePrimitives";
import { LoadingState } from "@/shared/ui/LoadingState";
import { TaskStatusIcon } from "@/shared/ui/TaskStatusIcon";
import { Button } from "@/shared/ui/primitives/button";
import { Checkbox } from "@/shared/ui/primitives/checkbox";
import { FieldLegend, FieldSet } from "@/shared/ui/primitives/field";
import { Select } from "@/shared/ui/Select";
import { batchCost, MEDIA_BATCH_LIMIT, quotedPrice } from "./comicDramaMediaBatch";
import { mediaHistoryKey, useMediaHistory } from "./comicDramaOperationHistory";
import type { ResolveDramaResource } from "./ComicDramaScript";
import { ComicDramaScreening } from "./ComicDramaScreeningDialog";
import { ComicDramaBudgetWarning } from "./ComicDramaCostCenter";
import {
  adoptResult,
  dubbingTargets,
  loadMediaBasis,
  operationResults,
  pendingReviewShots,
} from "./comicDramaScreening";
import { ComicDramaReadOnly } from "./comicDramaReadOnly";
import type { DramaUpdate } from "./comicDramaDraft";
import { analyzeDramaComposition } from "./comicDramaTimeline";
import {
  DRAMA_MEDIA_KINDS,
  mediaSubmissionKey,
  useMediaSubmissions,
  type MediaSubmission,
} from "./comicDramaMediaRecovery";

const TASK_KIND = { KEYFRAME: "IMAGE_GENERATION", VIDEO: "VIDEO_GENERATION", DUBBING: "AUDIO_GENERATION" } as const;
const NAME = {
  KEYFRAME: "comicDrama.mediaKeyframe",
  VIDEO: "comicDrama.mediaVideo",
  DUBBING: "comicDrama.mediaDubbing",
} as const;
const STATUS = {
  READY: "imageStudio.status.ready",
  RUNNING: "imageStudio.status.running",
  SUBMITTING: "imageStudio.status.submitting",
  WAITING_PROVIDER: "imageStudio.status.waiting",
  UNKNOWN: "imageStudio.status.unknown",
  BLOCKED: "imageStudio.status.blocked",
  SUCCEEDED: "imageStudio.status.succeeded",
  FAILED: "imageStudio.status.failed",
  CANCELED: "imageStudio.status.canceled",
} as const satisfies Record<ComicDramaOperation["status"], string>;
const ACTIVE = new Set(["READY", "RUNNING", "SUBMITTING", "WAITING_PROVIDER"]);
type QuoteRequest = Omit<MediaSubmission["request"], "quoteToken" | "acknowledgeUnknown">;
type Props = {
  projectId: string;
  ownerId: string;
  workspace: ComicDramaWorkspace;
  document: ComicDramaDocument;
  episode: ComicDramaEpisode;
  shotId?: string;
  disabled: boolean;
  saving?: boolean;
  resolve?: ResolveDramaResource;
  onAdopt: (update: DramaUpdate) => void;
};

export function ComicDramaMediaPanel(props: Props) {
  // Never carry a pending command, quote or selection into another account or project.
  return <EpisodeMediaPanel key={mediaSubmissionKey(props.ownerId, props.projectId, props.episode.id)} {...props} />;
}

function EpisodeMediaPanel({
  projectId,
  ownerId,
  workspace,
  document,
  episode,
  shotId,
  disabled,
  saving = false,
  resolve,
  onAdopt,
}: Props) {
  const readOnly = useContext(ComicDramaReadOnly);
  const client = useQueryClient();
  const { pending, track } = useMediaSubmissions(ownerId, projectId, document, episode.id);
  const [kind, setKind] = useState<ComicDramaMediaRequest["kind"]>("KEYFRAME");
  const [capabilityId, setCapabilityId] = useState("");
  const [targets, setTargets] = useState<{ ids: string[]; untried?: boolean; rework?: boolean }>();
  const [screening, setScreening] = useState(false);
  const [quickSelect, setQuickSelect] = useState(false);
  const [failures, setFailures] = useState<string[]>([]);
  const [missingReceipts, setMissingReceipts] = useState(new Map<string, number>());
  const [focusedResult, setFocusedResult] = useState<string>();
  const [received, setReceived] = useState<ComicDramaOperation[]>([]);
  const [visibleCount, setVisibleCount] = useState(12);
  const settings = useQuery({ queryKey: ["media-settings"], queryFn: getMediaSettings });
  const taskKey = mediaHistoryKey(projectId, episode.id);
  const operations = useMediaHistory(projectId, episode.id, { loadAll: quickSelect || screening, poll: true });
  const all = dubbingTargets(episode);
  const shots = episode.shots;
  const shotsById = new Map(shots.map(shot => [shot.id, shot.title]));
  const linesById = new Map(all.map(line => [line.id, line.name]));
  function targetLabel(request: Pick<ComicDramaMediaRequest, "kind" | "targetId">) {
    return (request.kind === "DUBBING" ? linesById : shotsById).get(request.targetId);
  }
  const items =
    kind === "DUBBING"
      ? all.filter(line => line.text.trim())
      : shots.map(shot => ({
          id: shot.id,
          name: shot.title,
          version: kind === "VIDEO" ? shot.videoVersionId : shot.imageVersionId,
        }));
  const capabilities = (settings.data?.connections ?? [])
    .filter(connection => connection.enabled && connection.platform !== "LOCAL")
    .flatMap(connection =>
      connection.capabilities.filter(capability => capability.enabled && capability.kind === TASK_KIND[kind]),
    );
  const model =
    capabilities.find(cap => cap.id === capabilityId) ??
    capabilities.find(cap =>
      settings.data?.defaults.some(item => item.kind === TASK_KIND[kind] && item.capabilityId === cap.id),
    ) ??
    capabilities[0];
  const history = operations.data?.pages.flat() ?? [];
  const taskHistory = [
    ...received.filter(item => !history.some(operation => operation.id === item.id)),
    ...history,
  ].filter((operation): operation is ComicDramaOperation & { kind: ComicDramaMediaRequest["kind"] } =>
    DRAMA_MEDIA_KINDS.some(kind => kind === operation.kind),
  );
  const activeTargets = new Set(
    taskHistory
      .filter(operation => operation.kind === kind && ACTIVE.has(operation.status))
      .map(operation => operation.targetId),
  );
  const pendingTargets = new Set(pending.filter(item => item.request.kind === kind).map(item => item.request.targetId));
  const attempted = new Set(
    taskHistory.filter(operation => operation.kind === kind).map(operation => operation.targetId),
  );
  const available = items.filter(item => !activeTargets.has(item.id) && !pendingTargets.has(item.id));
  // Leave retained video dialogue to explicit selection, even while its original audio awaits review.
  const originalAudio = useMemo(
    () =>
      kind === "DUBBING"
        ? analyzeDramaComposition(episode, document.narrationVoice, visualDirection(document)).originalAudioByLine
        : undefined,
    [kind, episode, document],
  );
  const untried = available.filter(item => !item.version && !attempted.has(item.id) && !originalAudio?.has(item.id));
  const selection = targets?.ids ?? (kind !== "DUBBING" && shotId ? [shotId] : []);
  const allowed = new Set((targets?.untried ? untried : available).map(item => item.id));
  const rework = targets?.rework && kind !== "DUBBING" ? pendingReviewShots(episode, kind) : undefined;
  const selected = selection.filter(id => allowed.has(id) && (!rework || rework.has(id)));

  // The first page cannot prove an item was never submitted. Leave manual choices intact on a failed read.
  useEffect(() => {
    if (!quickSelect || operations.isFetching) return;
    if (readOnly || disabled || operations.isError) {
      setQuickSelect(false);
      return;
    }
    if (!operations.isSuccess || operations.hasNextPage) return;
    const ids = untried.slice(0, MEDIA_BATCH_LIMIT).map(item => item.id);
    setTargets({ ids, untried: true });
    setQuickSelect(false);
    setFailures(ids.length ? [] : [t("comicDrama.batchEmpty")]);
  }, [
    quickSelect,
    readOnly,
    disabled,
    operations.isError,
    operations.isSuccess,
    operations.isFetching,
    operations.hasNextPage,
    untried,
  ]);
  function showReceipts(values: ComicDramaOperation[]) {
    if (values.length) {
      setReceived(current =>
        [...values, ...current.filter(item => !values.some(value => value.id === item.id))].slice(0, 12),
      );
      client.setQueryData<InfiniteData<ComicDramaOperation[]>>(
        taskKey,
        current =>
          current && {
            ...current,
            pages: current.pages.map(page => page.map(item => values.find(value => value.id === item.id) ?? item)),
          },
      );
    }
    void client.invalidateQueries({ queryKey: ["comic-drama-operations", projectId] });
  }
  const recheck = useMutation({
    mutationFn: (id: string) => getComicDramaOperation(projectId, id),
    onSuccess: value => showReceipts([value]),
  });
  const resumePoll = useMutation({
    mutationFn: ({ id, expectedTaskVersion }: { id: string; expectedTaskVersion: number }) =>
      resumeComicDramaPoll(projectId, id, { expectedTaskVersion }),
    onSuccess: value => showReceipts([value]),
    onError: () => void client.invalidateQueries({ queryKey: taskKey }),
  });
  function forgetMissing(key: string) {
    setMissingReceipts(current => {
      const next = new Map(current);
      next.delete(key);
      return next;
    });
  }
  const recover = useMutation({
    mutationFn: async ({ submission }: { submission: MediaSubmission; checkedVersion: number }) => {
      const receipt = await getComicDramaOperation(projectId, submission.key);
      const { request } = submission;
      if (
        receipt.id !== submission.key ||
        receipt.kind !== request.kind ||
        receipt.episodeId !== request.episodeId ||
        receipt.targetId !== request.targetId ||
        receipt.basisVersion !== request.expectedVersion
      )
        throw new Error(t("comicDrama.reviewChanged"));
      return receipt;
    },
    onMutate: ({ submission }) => forgetMissing(submission.key),
    onSuccess: (value, { submission }) => {
      track([], [submission]);
      showReceipts([value]);
      setFailures([]);
    },
    onError: (error, { submission, checkedVersion }) => {
      const missing = error instanceof ApiError && error.status === 404 && error.code === "RESOURCE_NOT_FOUND";
      if (missing) setMissingReceipts(current => new Map(current).set(submission.key, checkedVersion));
      setFailures(missing ? [] : [message(error)]);
    },
  });
  const cancel = useMutation({
    mutationFn: (taskId: string) => cancelQueuedDirectMediaTask(projectId, taskId),
    onSuccess: () => void client.invalidateQueries({ queryKey: taskKey }),
  });
  const historyComplete = operations.isSuccess && !operations.hasNextPage;
  const requests: QuoteRequest[] =
    !readOnly &&
    !disabled &&
    model &&
    (!(targets?.untried || targets?.rework) || historyComplete) &&
    selected.length <= MEDIA_BATCH_LIMIT
      ? selected.map(targetId => ({
          expectedVersion: workspace.version,
          episodeId: episode.id,
          kind,
          targetId,
          capabilityId: model.id,
          expectedCapabilityVersion: model.capabilityVersion,
        }))
      : [];
  const preflight = useMutation({
    mutationFn: (inputs: QuoteRequest[]) =>
      Promise.allSettled(
        inputs.map(async request => ({
          request,
          key: createClientId(),
          quote: await quoteComicDramaMedia(projectId, request),
        })),
      ),
  });
  // Drop the mutation observer as soon as its input changes, including while quotes are in flight.
  // A late response from an abandoned preflight must never repopulate the confirmation controls.
  const invalidated = !!preflight.variables && JSON.stringify(preflight.variables) !== JSON.stringify(requests);
  const resetQuote = preflight.reset;
  useEffect(() => {
    if (!invalidated) return;
    resetQuote();
    setFailures([t("comicDrama.batchChanged")]);
  }, [invalidated, resetQuote]);
  const results = invalidated ? [] : (preflight.data ?? []);
  const intents = results.flatMap(result => (result.status === "fulfilled" ? [result.value] : []));
  const quoteErrors = results.flatMap((result, index) => {
    const target = requests[index];
    return result.status === "rejected"
      ? [`${(target && targetLabel(target)) || t("comicDrama.mediaTitle")} · ${message(result.reason)}`]
      : [];
  });
  const mayDuplicate = intents.some(({ quote }) => quote.mayDuplicate);
  const cost = batchCost(intents.map(({ quote }) => quote.details));
  const submit = useMutation({
    mutationFn: (submitted: MediaSubmission[]) =>
      Promise.allSettled(submitted.map(({ request, key }) => generateComicDramaMedia(projectId, request, key))),
    onSuccess: (results, submitted) => {
      const confirmed = submitted.filter((_, index) => {
        const result = results[index];
        return result?.status === "fulfilled" || (result?.status === "rejected" && knownRejected(result.reason));
      });
      track([], confirmed);
      showReceipts(results.flatMap(result => (result.status === "fulfilled" ? [result.value] : [])));
      setFailures(
        results.flatMap((result, index) => {
          const target = submitted[index]?.request;
          return result.status === "rejected"
            ? [`${(target && targetLabel(target)) || t("comicDrama.mediaTitle")} · ${message(result.reason)}`]
            : [];
        }),
      );
    },
  });
  const adopt = useMutation({
    mutationFn: async (operation: ComicDramaOperation) => {
      const basis = await loadMediaBasis(client, projectId, workspace, operation.basisVersion);
      return { source: document, next: adoptResult(document, basis, episode.id, operation) };
    },
    onSuccess: ({ source, next }) => {
      if (saving || readOnly || source !== document) {
        setFailures([t("comicDrama.reviewChanged")]);
        return;
      }
      onAdopt(current => (current === source ? next : current));
      setFailures([]);
    },
  });

  const processing = quickSelect || preflight.isPending || submit.isPending || intents.length > 0 || adopt.isPending;
  const locked = readOnly || processing;
  function confirmQuotes() {
    if (readOnly || disabled || submit.isPending || !intents.length) return;
    const submissions = intents.map(({ request, quote, key }) => ({
      request: { ...request, quoteToken: quote.token, acknowledgeUnknown: quote.mayDuplicate },
      key,
    }));
    resetQuote();
    setTargets({ ids: [] });
    setFailures([]);
    track(submissions, []);
    submit.mutate(submissions);
  }

  return (
    <Panel
      title={t("comicDrama.mediaTitle")}
      actions={
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={processing || saving}
          onClick={() => {
            setScreening(true);
            void operations.refetch({ cancelRefetch: false });
          }}
        >
          {t("comicDrama.screenTitle")}
        </Button>
      }
    >
      {screening ? (
        <ComicDramaScreening
          key={episode.id}
          projectId={projectId}
          workspace={workspace}
          document={document}
          episode={episode}
          shotId={shotId}
          initialKind={kind === "VIDEO" ? "VIDEO" : "KEYFRAME"}
          history={taskHistory}
          historyComplete={historyComplete}
          historyError={operations.error}
          retry={() =>
            void (operations.isFetchNextPageError
              ? operations.fetchNextPage({ cancelRefetch: false })
              : operations.refetch())
          }
          busy={(format, id) =>
            pending.some(item => item.request.kind === format && item.request.targetId === id) ||
            taskHistory.some(item => item.kind === format && item.targetId === id && ACTIVE.has(item.status))
          }
          resolve={resolve}
          saving={saving}
          onAdopt={onAdopt}
          onPrepare={(format, ids) => {
            setKind(format);
            if (format !== kind) setCapabilityId("");
            setTargets({ ids, rework: true });
            setFailures([]);
            resetQuote();
            setScreening(false);
          }}
          onClose={() => setScreening(false)}
        />
      ) : null}
      <div className="flex flex-wrap items-end gap-3">
        <Select
          aria-label={t("comicDrama.mediaType")}
          disabled={locked}
          value={kind}
          onChange={event => {
            const next = DRAMA_MEDIA_KINDS.find(kind => kind === event.target.value);
            if (next) {
              setKind(next);
              setTargets(undefined);
              setCapabilityId("");
              setFailures([]);
            }
          }}
        >
          {DRAMA_MEDIA_KINDS.map(item => (
            <option key={item} value={item}>
              {t(NAME[item])}
            </option>
          ))}
        </Select>
        <Select
          aria-label={t("comicDrama.mediaModel")}
          disabled={locked || !capabilities.length}
          value={model?.id ?? ""}
          onChange={event => setCapabilityId(event.target.value)}
        >
          <option value="" disabled>
            {t("comicDrama.mediaModel")}
          </option>
          {capabilities.map(capability => (
            <option key={capability.id} value={capability.id}>
              {capability.name}
            </option>
          ))}
        </Select>
        <Button
          type="button"
          variant="outline"
          disabled={locked || !requests.length}
          loading={preflight.isPending}
          onClick={() => {
            setFailures([]);
            preflight.mutate(requests);
          }}
        >
          {t(preflight.isPending ? "storyboard.checking" : "comicDrama.mediaQuote")}
        </Button>
      </div>
      {settings.isLoading || operations.isLoading ? <LoadingState compact label={t("common.loading")} /> : null}
      {!readOnly && settings.isSuccess && !model ? <Notice>{t("comicDrama.mediaNoModel")}</Notice> : null}
      {!readOnly && disabled && model ? <p className="ui-muted">{t("comicDrama.batchSaveFirst")}</p> : null}
      {rework ? <Notice>{t("comicDrama.screenPrepared", { 0: selected.length })}</Notice> : null}
      <FieldSet className="mt-3 min-w-0 gap-2">
        <FieldLegend className="sr-only">{t(NAME[kind])}</FieldLegend>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={locked || disabled || !items.length}
            loading={quickSelect}
            onClick={() => {
              setFailures([]);
              setQuickSelect(true);
              void operations.refetch({ cancelRefetch: false });
            }}
          >
            {t(quickSelect ? "common.loading" : "comicDrama.batchSelect")}
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={!quickSelect && (locked || (!selected.length && !targets?.rework))}
            onClick={() => (quickSelect ? setQuickSelect(false) : setTargets({ ids: [] }))}
          >
            {t(quickSelect ? "common.cancel" : "comicDrama.batchClear")}
          </Button>
          <small role="status">{t("comicDrama.batchCount", { 0: selected.length, 1: MEDIA_BATCH_LIMIT })}</small>
        </div>
        <div className="flex max-h-40 flex-wrap gap-2 overflow-auto">
          {items.map(item => (
            <label key={item.id} title={item.name} className="flex min-w-0 max-w-72 items-center gap-2">
              <Checkbox
                disabled={
                  locked ||
                  activeTargets.has(item.id) ||
                  pendingTargets.has(item.id) ||
                  (!!rework && !rework.has(item.id))
                }
                checked={selected.includes(item.id)}
                onCheckedChange={checked => {
                  setTargets({
                    ids: checked === true ? [...selected, item.id] : selected.filter(id => id !== item.id),
                    rework: targets?.rework,
                  });
                  setFailures([]);
                }}
              />
              <span className={kind === "DUBBING" ? "wrap-anywhere" : "truncate"}>{item.name}</span>
            </label>
          ))}
        </div>
      </FieldSet>
      {selected.length > MEDIA_BATCH_LIMIT ? <Notice tone="warning">{t("comicDrama.mediaBatchLimit")}</Notice> : null}
      {intents.length ? (
        <div className="mt-3 grid gap-2">
          {mayDuplicate ? <Notice tone="warning">{t("comicDrama.mediaDuplicateCharge")}</Notice> : null}
          {document.budgets?.length ? (
            <ComicDramaBudgetWarning
              projectId={projectId}
              document={document}
              episodeId={episode.id}
              details={intents.map(item => item.quote.details)}
            />
          ) : null}
          <div role="status" className="flex flex-wrap gap-2">
            {cost.totals.length ? (
              <strong>{t("comicDrama.batchSubtotal", { 0: cost.totals.join(" + ") })}</strong>
            ) : null}
            {cost.unknown ? <span>{t("comicDrama.batchUnknown", { 0: cost.unknown })}</span> : null}
          </div>
          {intents.map(({ request, key, quote }) => {
            const price = quotedPrice(quote.details);
            return (
              <details key={key}>
                <summary>
                  {targetLabel(request) ?? quote.details.title} ·{" "}
                  {price ? `${price.amount} ${price.unit}` : t("comicDrama.mediaUnknownPrice")}{" "}
                  {quote.mayDuplicate ? <StatusBadge tone="warning">{t("comicDrama.batchRisk")}</StatusBadge> : null}
                </summary>
                <p className="ui-muted">
                  {t("comicDrama.batchVersions", {
                    0: quote.details.capabilityVersion,
                    1: quote.details.connectionVersion,
                  })}
                  {quote.details.durationSeconds != null
                    ? ` · ${t("agent.approval.seconds", { 0: quote.details.durationSeconds })}`
                    : null}
                </p>
                <div className="whitespace-pre-wrap">{quote.details.prompt}</div>
                <ul>
                  {quote.details.inputVersionIds.map(id => (
                    <li key={id}>{id}</li>
                  ))}
                </ul>
              </details>
            );
          })}
          <div className="flex flex-wrap gap-2">
            <Button type="button" disabled={readOnly || disabled || submit.isPending} onClick={confirmQuotes}>
              {t(mayDuplicate ? "comicDrama.mediaConfirmUnknown" : "comicDrama.mediaConfirm", { "0": intents.length })}
            </Button>
            <Button
              type="button"
              variant="ghost"
              disabled={submit.isPending}
              onClick={() => {
                resetQuote();
                setFailures([]);
              }}
            >
              {t("common.cancel")}
            </Button>
          </div>
        </div>
      ) : null}
      {pending.length ? (
        <Notice tone="warning" title={t("comicDrama.mediaPendingReceipt")}>
          {pending.map(item => {
            const moved = item.request.episodeId !== episode.id;
            const missing = missingReceipts.get(item.key) === workspace.version;
            const expired = item.request.expectedVersion < workspace.version;
            return (
              <div key={item.key} className="comic-drama-actions">
                <span>{targetLabel(item.request) || t(NAME[item.request.kind])}</span>
                {moved ? (
                  <small>{t("comicDrama.screenOriginalRequest", { 0: item.request.expectedVersion })}</small>
                ) : null}
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={submit.isPending || recover.isPending}
                  onClick={() => recover.mutate({ submission: item, checkedVersion: workspace.version })}
                >
                  {t("comicDrama.mediaCheckReceipt")}
                </Button>
                {missing ? (
                  <>
                    <span>{t(moved ? "comicDrama.screenReceiptMissing" : "comicDrama.mediaReceiptMissing")}</span>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      disabled={readOnly || disabled || submit.isPending || recover.isPending || (moved && !expired)}
                      onClick={() => {
                        forgetMissing(item.key);
                        if (moved) {
                          if (expired) track([], [item]);
                        } else submit.mutate([item]);
                      }}
                    >
                      {t(moved ? "comicDrama.screenDismissReceipt" : "comicDrama.mediaRetryReceipt")}
                    </Button>
                  </>
                ) : null}
              </div>
            );
          })}
        </Notice>
      ) : null}
      {failures.length ||
      quoteErrors.length ||
      settings.error ||
      operations.error ||
      adopt.error ||
      cancel.error ||
      recheck.error ||
      resumePoll.error ? (
        <Notice tone="warning">
          {[
            ...new Set([
              ...failures,
              ...quoteErrors,
              ...[settings.error, operations.error, adopt.error, cancel.error, recheck.error, resumePoll.error].flatMap(
                error => (error ? [error.message] : []),
              ),
            ]),
          ].map(error => (
            <p key={error}>{error}</p>
          ))}
        </Notice>
      ) : null}
      <div className="mt-3 grid gap-2">
        {taskHistory.slice(0, visibleCount).map(operation => {
          const pollVersion = operation.pollRecoveryVersion;
          const targetName = operation.targetId && targetLabel({ kind: operation.kind, targetId: operation.targetId });
          const variants = operationResults(operation);
          return (
            <div key={operation.id} className="flex flex-wrap items-center gap-2">
              <span className="comic-drama-task-status">
                <TaskStatusIcon status={operation.status} />
                <span className="min-w-0 wrap-anywhere">
                  {targetName ? `${targetName} · ` : null}
                  {t(NAME[operation.kind])} · {t(STATUS[operation.status])}
                </span>
              </span>
              <small className="ui-muted">
                v{operation.basisVersion} · {formatDate(operation.createdAt)}
              </small>
              {operation.errorCode ? <span>{operation.errorCode}</span> : null}
              {operation.status === "READY" ? (
                <Button
                  size="sm"
                  variant="ghost"
                  type="button"
                  disabled={readOnly || cancel.isPending}
                  onClick={() => cancel.mutate(operation.taskId)}
                >
                  {t("common.cancel")}
                </Button>
              ) : null}
              {operation.status === "UNKNOWN" || operation.status === "CANCELED" ? (
                <Button
                  size="sm"
                  variant="ghost"
                  type="button"
                  disabled={recheck.isPending}
                  onClick={() => recheck.mutate(operation.id)}
                >
                  {t("comicDrama.mediaCheckReceipt")}
                </Button>
              ) : null}
              {operation.status === "BLOCKED" && pollVersion != null ? (
                <Button
                  size="sm"
                  variant="outline"
                  type="button"
                  disabled={readOnly || resumePoll.isPending}
                  onClick={() => resumePoll.mutate({ id: operation.id, expectedTaskVersion: pollVersion })}
                >
                  {t("comicDrama.mediaResumePoll")}
                </Button>
              ) : null}
              {operation.status === "FAILED" && operation.targetId ? (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={locked || disabled}
                  onClick={() => {
                    if (!operation.targetId) return;
                    setKind(operation.kind);
                    setTargets({ ids: [operation.targetId] });
                    setCapabilityId("");
                  }}
                >
                  {t("comicDrama.mediaSelectFailed")}
                </Button>
              ) : null}
              {variants.map((variant, index) => {
                const result = assetContentUrl(projectId, variant.assetId);
                const previewId = variant.versionId;
                return (
                  <div key={previewId} className="flex basis-full flex-wrap items-center gap-2">
                    {variants.length > 1 ? (
                      <span>
                        {index + 1} / {variants.length}
                      </span>
                    ) : null}
                    {variant.late ? <span>{t("comicDrama.mediaLateResult")}</span> : null}
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => setFocusedResult(focusedResult === previewId ? undefined : previewId)}
                    >
                      {t("comicDrama.mediaPreview")}
                    </Button>
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      disabled={locked || saving}
                      onClick={() =>
                        adopt.mutate({
                          ...operation,
                          resultVersionId: variant.versionId,
                          resultAssetId: variant.assetId,
                        })
                      }
                    >
                      {t("comicDrama.mediaAdopt")}
                    </Button>
                    {focusedResult === previewId ? (
                      <div className="basis-full">
                        {operation.kind === "DUBBING" ? (
                          <audio src={result} controls preload="metadata" />
                        ) : operation.kind === "VIDEO" ? (
                          <video src={result} controls preload="metadata" className="max-h-64" />
                        ) : (
                          <img src={result} alt={t("comicDrama.mediaKeyframe")} className="max-h-64 object-contain" />
                        )}
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          );
        })}
      </div>
      {taskHistory.length > visibleCount || operations.hasNextPage ? (
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={quickSelect || operations.isFetchingNextPage}
          onClick={() => {
            if (taskHistory.length > visibleCount) setVisibleCount(current => current + 12);
            else
              void operations.fetchNextPage().then(result => {
                if (!result.isFetchNextPageError) setVisibleCount(current => current + 12);
              });
          }}
        >
          {t(operations.isFetchNextPageError ? "common.retryRead" : "comicDrama.olderOperations")}
        </Button>
      ) : null}
    </Panel>
  );
}

function message(error: unknown) {
  return error instanceof Error ? error.message : t("common.failed");
}

function knownRejected(error: unknown) {
  return (
    error instanceof ApiError &&
    error.code !== "HTTP_ERROR" &&
    error.status >= 400 &&
    error.status < 500 &&
    error.status !== 408
  );
}
