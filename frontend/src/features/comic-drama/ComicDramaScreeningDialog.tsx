import { useContext, useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { assetContentUrl, assetThumbnailUrl } from "@/shared/api/client";
import type {
  ComicDramaDocument,
  ComicDramaEpisode,
  ComicDramaOperation,
  ComicDramaWorkspace,
} from "@/shared/api/comicDrama";
import { formatDate, t } from "@/shared/i18n";
import { LoadingState } from "@/shared/ui/LoadingState";
import { MediaThumbnail } from "@/shared/ui/MediaThumbnail";
import { EmptyState, Notice, StatusBadge } from "@/shared/ui/PagePrimitives";
import { Button } from "@/shared/ui/primitives/button";
import { Checkbox } from "@/shared/ui/primitives/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/shared/ui/primitives/dialog";
import { Input } from "@/shared/ui/primitives/input";
import { ToggleGroup, ToggleGroupItem } from "@/shared/ui/primitives/toggle-group";
import { DramaField } from "./ComicDramaControls";
import type { ResolveDramaResource } from "./ComicDramaScript";
import type { DramaUpdate } from "./comicDramaDraft";
import { MEDIA_BATCH_LIMIT } from "./comicDramaMediaBatch";
import { ComicDramaReadOnly } from "./comicDramaReadOnly";
import {
  applyReview,
  loadMediaBasis,
  REVIEW_REASON_LIMIT,
  reviewRows,
  type Review,
  type ReviewChoice,
  type ReviewKind,
} from "./comicDramaScreening";
import "./ComicDramaScreening.css";

const OUTCOME = {
  REJECTED: "comicDrama.screenRejected",
  ADOPTED: "comicDrama.screenAdopted",
  REWORK: "comicDrama.screenRework",
} as const;
const FILTERS = {
  ALL: "comicDrama.screenAll",
  REWORK: "comicDrama.screenProblems",
} as const;
const KINDS = {
  KEYFRAME: "comicDrama.mediaKeyframe",
  VIDEO: "comicDrama.mediaVideo",
} as const;

type Props = {
  projectId: string;
  workspace: ComicDramaWorkspace;
  document: ComicDramaDocument;
  episode: ComicDramaEpisode;
  shotId?: string;
  initialKind: ReviewKind;
  history: ComicDramaOperation[];
  historyComplete: boolean;
  historyError: Error | null;
  retry: () => void;
  busy: (kind: ReviewKind, id: string) => boolean;
  resolve?: ResolveDramaResource;
  saving: boolean;
  onAdopt: (update: DramaUpdate) => void;
  onPrepare: (kind: ReviewKind, ids: string[]) => void;
  onClose: () => void;
};

export function ComicDramaScreening({
  projectId,
  workspace,
  document,
  episode,
  shotId,
  initialKind,
  history,
  historyComplete,
  historyError,
  retry,
  busy,
  resolve,
  saving,
  onAdopt,
  onPrepare,
  onClose,
}: Props) {
  const readOnly = useContext(ComicDramaReadOnly);
  const client = useQueryClient();
  const [kind, setKind] = useState(initialKind);
  const [filter, setFilter] = useState<keyof typeof FILTERS>("ALL");
  const [activeId, setActiveId] = useState(shotId);
  // Keep immutable version IDs in the selection. A newly arrived first result must not displace a checked candidate.
  const [checks, setChecks] = useState(new Map<string, string | null>());
  const [reason, setReason] = useState("");
  const [feedback, setFeedback] = useState<{ error: boolean; text: string }>();
  const rows = useMemo(() => reviewRows(episode, kind, history, resolve), [episode, kind, history, resolve]);
  const shown = rows.filter(row => filter === "ALL" || row.pending);
  const active = shown.find(row => row.shot.id === activeId) ?? shown[0];
  const picks: ReviewChoice[] = [];
  for (const row of shown) {
    if (!checks.has(row.shot.id)) continue;
    const match = row.choices.find(choice => choice.versionId === checks.get(row.shot.id));
    if (match) picks.push(match);
    else if (!row.choices.length && checks.get(row.shot.id) === null)
      picks.push({ shotId: row.shot.id, versionId: null });
  }
  const stale = checks.size !== picks.length;
  const hasPictures = picks.every(pick => !!pick.versionId);
  const marked = checks.size > 0 && shown.every(row => !checks.has(row.shot.id) || row.pending);
  const inFlight = picks.some(pick => busy(kind, pick.shotId));
  const tooMany = picks.length > MEDIA_BATCH_LIMIT;
  const [problemCount, selectedCount] = [rows.filter(row => row.pending).length, checks.size];
  const pendingCheck = useRef<AbortController | null>(null);
  useEffect(() => () => pendingCheck.current?.abort(), []);
  const review = useMutation({
    mutationFn: async ({ decision, signal }: { decision: Review["decision"]; signal: AbortSignal }) => {
      const bases = new Map<number, ComicDramaDocument>();
      const versions = new Set(picks.flatMap(pick => (pick.operation ? [pick.operation.basisVersion] : [])));
      // A large batch can span many revisions. Only adoption needs those immutable inputs.
      if (decision === "ADOPTED")
        for (const version of versions) {
          signal.throwIfAborted();
          bases.set(version, await loadMediaBasis(client, projectId, workspace, version));
        }
      signal.throwIfAborted();
      return { source: document, next: applyReview(document, episode.id, kind, picks, decision, reason, bases) };
    },
    onSuccess: ({ source, next }, { signal, decision }) => {
      if (signal.aborted) return;
      if (readOnly || saving || source !== document || stale) {
        setFeedback({ error: true, text: t("comicDrama.reviewChanged") });
        return;
      }
      onAdopt(current => (current === source ? next : current));
      setChecks(new Map());
      setReason("");
      setFeedback({ error: false, text: t("comicDrama.screenUpdated", { 0: t(OUTCOME[decision]), 1: picks.length }) });
    },
    onError: (error, { signal }) => {
      if (!signal.aborted) setFeedback({ error: true, text: error.message });
    },
  });
  const blocked = readOnly || saving || review.isPending || !historyComplete;
  const cannotApply = blocked || !checks.size || stale;
  function change(shotId: string, pick?: ReviewChoice) {
    const next = new Map(checks);
    if (pick) next.set(shotId, pick.versionId);
    else next.delete(shotId);
    setActiveId(shotId);
    setChecks(next);
    setFeedback(undefined);
  }
  function decide(decision: Review["decision"]) {
    if (cannotApply) return;
    setFeedback(undefined);
    pendingCheck.current = new AbortController();
    review.mutate({ decision, signal: pendingCheck.current.signal });
  }
  function close() {
    pendingCheck.current?.abort();
    onClose();
  }
  return (
    <Dialog
      open
      onOpenChange={open => {
        if (!open) close();
      }}
    >
      <DialogContent className="app-page comic-drama-dialog comic-screening">
        <DialogHeader>
          <DialogTitle>
            {t("comicDrama.screenTitle")} · {episode.title}
          </DialogTitle>
          <DialogDescription>{t("comicDrama.screenHint")}</DialogDescription>
        </DialogHeader>
        <div className="comic-drama-actions">
          <ToggleGroup
            type="single"
            variant="outline"
            size="sm"
            value={kind}
            aria-label={t("comicDrama.mediaType")}
            disabled={!!checks.size || review.isPending}
            onValueChange={value => {
              if (value === "KEYFRAME" || value === "VIDEO") {
                setKind(value);
                setFeedback(undefined);
              }
            }}
          >
            {(["KEYFRAME", "VIDEO"] as const).map(item => (
              <ToggleGroupItem value={item} key={item}>
                {t(KINDS[item])}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
          <ToggleGroup
            type="single"
            variant="outline"
            size="sm"
            value={filter}
            aria-label={t("comicDrama.filterShots")}
            disabled={!!checks.size || review.isPending}
            onValueChange={value => {
              if (value === "ALL" || value === "REWORK") {
                setFilter(value);
                setFeedback(undefined);
              }
            }}
          >
            {(["ALL", "REWORK"] as const).map(item => (
              <ToggleGroupItem value={item} key={item}>
                {t(FILTERS[item])} · {item === "ALL" ? rows.length : problemCount}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
          {!readOnly ? (
            <>
              <span role="status">{t("comicDrama.screenSelected", { 0: selectedCount })}</span>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={!checks.size || review.isPending}
                onClick={() => {
                  setChecks(new Map());
                  setFeedback(undefined);
                }}
              >
                {t("comicDrama.batchClear")}
              </Button>
            </>
          ) : null}
        </div>
        {historyError ? (
          <Notice tone="danger">
            {historyError.message}{" "}
            <Button type="button" variant="outline" size="sm" onClick={retry}>
              {t("common.retryRead")}
            </Button>
          </Notice>
        ) : !historyComplete ? (
          <LoadingState compact label={t("comicDrama.historyLoading")} />
        ) : null}
        {active ? (
          <div className="comic-screening-body">
            <ol aria-label={t("comicDrama.screenWall")} className="comic-screening-wall">
              {shown.map(row => {
                const id = row.shot.id;
                const picked = checks.has(id);
                const versionId = picked ? checks.get(id) : row.selected;
                const choice = row.choices.find(choice => choice.versionId === versionId) ?? row.choices[0];
                return (
                  <li key={id} data-active={active.shot.id === id} data-checked={picked}>
                    <Button
                      type="button"
                      variant="ghost"
                      size="content"
                      aria-label={row.label}
                      title={row.label}
                      aria-pressed={active.shot.id === id}
                      onClick={() => setActiveId(id)}
                    >
                      <MediaThumbnail
                        kind={kind === "VIDEO" ? "video" : "image"}
                        src={choice?.assetId ? assetThumbnailUrl(projectId, choice.assetId) : null}
                        loading="lazy"
                      />
                      <span className="truncate">{row.label}</span>
                    </Button>
                    <div className="comic-drama-actions">
                      {!readOnly ? (
                        <Checkbox
                          aria-label={row.label}
                          checked={picked}
                          disabled={blocked}
                          onCheckedChange={checked =>
                            change(id, checked === true ? (choice ?? { shotId: id, versionId: null }) : undefined)
                          }
                        />
                      ) : null}
                      <small>{t("comicDrama.screenCount", { 0: row.choices.length })}</small>
                      {row.pending ? <StatusBadge tone="warning">{t("comicDrama.screenProblems")}</StatusBadge> : null}
                    </div>
                  </li>
                );
              })}
            </ol>
            <section
              className="comic-screening-takes"
              key={active.shot.id + kind}
              aria-label={t("comicDrama.screenCompare")}
            >
              <h3>{active.label}</h3>
              <p className="ui-muted">{active.shot.description}</p>
              {active.choices.length ? (
                <ol>
                  {active.choices.map((choice, index) => {
                    const label = t("comicDrama.screenTake", { 0: index + 1 });
                    const marked = checks.get(active.shot.id) === choice.versionId;
                    const last = active.records.findLast(entry => entry.versionId === choice.versionId);
                    return (
                      <li key={choice.versionId} data-checked={marked}>
                        {choice.assetId ? (
                          kind === "VIDEO" ? (
                            <video
                              src={assetContentUrl(projectId, choice.assetId)}
                              poster={assetThumbnailUrl(projectId, choice.assetId)}
                              controls
                              preload="none"
                              aria-label={label}
                            />
                          ) : (
                            <img
                              src={assetContentUrl(projectId, choice.assetId)}
                              loading="lazy"
                              decoding="async"
                              alt={label}
                            />
                          )
                        ) : (
                          <small>{t("media.card.previewUnavailable")}</small>
                        )}
                        <div className="comic-drama-actions">
                          {readOnly ? (
                            <span>{label}</span>
                          ) : (
                            <Button
                              size="sm"
                              type="button"
                              variant={marked ? "default" : "outline"}
                              disabled={blocked}
                              aria-pressed={marked}
                              onClick={() => change(active.shot.id, marked ? undefined : choice)}
                            >
                              {label}
                            </Button>
                          )}
                          {choice.versionId === active.selected ? (
                            <StatusBadge tone="success">{t("comicDrama.readyShots")}</StatusBadge>
                          ) : null}
                          {choice.late ? (
                            <StatusBadge tone="warning">{t("comicDrama.mediaLateResult")}</StatusBadge>
                          ) : null}
                          {last && last.decision !== "ADOPTED" ? (
                            <StatusBadge tone="warning">{t(OUTCOME[last.decision])}</StatusBadge>
                          ) : null}
                        </div>
                        {choice.operation ? (
                          <small className="ui-muted">
                            v{choice.operation.basisVersion} · {formatDate(choice.operation.createdAt)}
                          </small>
                        ) : null}
                      </li>
                    );
                  })}
                </ol>
              ) : (
                <p className="ui-muted">{t("comicDrama.screenEmpty")}</p>
              )}
              {active.records.length ? (
                <details>
                  <summary>{t("comicDrama.screenHistory", { 0: active.records.length })}</summary>
                  <ol className="comic-drama-stack">
                    {active.records
                      .slice()
                      .reverse()
                      .map(record => {
                        const index = active.choices.findIndex(choice => choice.versionId === record.versionId);
                        return (
                          <li key={record.id}>
                            <strong>{t(OUTCOME[record.decision])}</strong> ·{" "}
                            {index >= 0
                              ? t("comicDrama.screenTake", { 0: index + 1 })
                              : record.versionId?.slice(0, 8) || t("comicDrama.shot")}{" "}
                            · {formatDate(record.createdAt)}
                            {record.reason ? <p className="whitespace-pre-wrap">{record.reason}</p> : null}
                          </li>
                        );
                      })}
                  </ol>
                </details>
              ) : null}
            </section>
          </div>
        ) : (
          <EmptyState title={t(rows.length ? "resources.emptySearch" : "comicDrama.noShots")} />
        )}
        {stale ? <Notice tone="warning">{t("comicDrama.reviewChanged")}</Notice> : null}
        {feedback ? <Notice tone={feedback.error ? "danger" : "success"}>{feedback.text}</Notice> : null}
        {review.isPending ? <LoadingState compact label={t("common.loading")} /> : null}
        {!readOnly && rows.length ? (
          <div className="comic-drama-stack">
            <DramaField label={t("comicDrama.screenReason")}>
              {id => (
                <Input
                  id={id}
                  value={reason}
                  disabled={review.isPending}
                  maxLength={REVIEW_REASON_LIMIT}
                  onChange={event => setReason(event.target.value)}
                />
              )}
            </DramaField>
            <div className="comic-drama-actions">
              <Button type="button" disabled={cannotApply || !hasPictures} onClick={() => decide("ADOPTED")}>
                {t("comicDrama.screenAdopt")}
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={cannotApply || !hasPictures || !reason.trim()}
                onClick={() => decide("REJECTED")}
              >
                {t("comicDrama.screenReject")}
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={cannotApply || !reason.trim()}
                onClick={() => decide("REWORK")}
              >
                {t("comicDrama.screenMark")}
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={cannotApply || !marked || tooMany || inFlight}
                onClick={() =>
                  onPrepare(
                    kind,
                    picks.map(pick => pick.shotId),
                  )
                }
              >
                {t("comicDrama.screenPrepare")}
              </Button>
            </div>
            <small className="ui-muted">
              {marked && inFlight
                ? t("comicDrama.screenBusy")
                : marked && tooMany
                  ? t("comicDrama.mediaBatchLimit")
                  : t("comicDrama.screenPrepareHint", { 0: MEDIA_BATCH_LIMIT })}
            </small>
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
