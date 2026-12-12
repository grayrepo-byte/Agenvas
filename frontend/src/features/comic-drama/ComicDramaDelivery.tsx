import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { ComicDramaDocument } from "@/shared/api/comicDrama";
import { t } from "@/shared/i18n";
import { Button } from "@/shared/ui/primitives/button";
import { Notice } from "@/shared/ui/PagePrimitives";
import { LoadingState } from "@/shared/ui/LoadingState";
import { deliveryEntries, deliveryPending, loadDeliverySnapshots } from "./comicDramaDeliveryStatus";
import { downloadSeason } from "./comicDramaDeliveryPackage";

export { deliveryLabel } from "./comicDramaDeliveryStatus";

export function useDramaDelivery(projectId: string, document: ComicDramaDocument) {
  const client = useQueryClient();
  const ids = document.episodes.map(item => item.id).sort();
  const queryKey = ["comic-drama-operations", projectId, "delivery", ids];
  const query = useQuery({
    queryKey,
    queryFn: ({ signal }) => loadDeliverySnapshots(projectId, ids, signal, client.getQueryData(queryKey)),
    staleTime: 0,
    retry: false,
    refetchInterval: query => (query.state.data && deliveryPending(query.state.data) ? 3000 : false),
  });
  const data = useMemo(() => query.data && deliveryEntries(document, query.data), [document, query.data]);
  return {
    data: query.error ? undefined : data,
    error: query.error,
    isPending: query.isPending,
    isFetching: query.isFetching,
    refetch: query.refetch,
  };
}

export function ComicDramaDelivery({
  projectId,
  projectName,
  document,
  unsaved,
  delivery,
}: {
  projectId: string;
  projectName?: string;
  document: ComicDramaDocument;
  unsaved: boolean;
  delivery: ReturnType<typeof useDramaDelivery>;
}) {
  const active = useRef<AbortController | null>(null);
  const [progress, setProgress] = useState<string>();
  const [feedback, setFeedback] = useState<{ kind: "failure" | "complete" | "canceled"; text: string }>();
  useEffect(() => () => active.current?.abort(), []);
  const entries = delivery.data;
  const ready = document.episodes.filter(episode => entries?.get(episode.id)?.state === "CURRENT").length;
  const complete = ready === document.episodes.length;
  const busy = progress !== undefined;
  const disabled = unsaved || !!delivery.error || delivery.isFetching || !ready;
  async function save() {
    if (active.current || !entries || disabled) return;
    const controller = new AbortController();
    active.current = controller;
    let code = "";
    setProgress(code);
    setFeedback(undefined);
    try {
      const silent = await downloadSeason({
        projectId,
        projectName,
        document,
        entries,
        signal: controller.signal,
        onProgress: value => {
          code = value;
          setProgress(value);
        },
      });
      setFeedback({
        kind: "complete",
        text:
          t("comicDrama.seasonReady", { 0: ready }) +
          (silent.length ? " · " + t("comicDrama.seasonSilent", { 0: silent.join(", ") }) : ""),
      });
    } catch (error) {
      const canceled =
        controller.signal.aborted ||
        ((error instanceof DOMException || error instanceof Error) && error.name === "AbortError");
      if (canceled) setFeedback({ kind: "canceled", text: t("comicDrama.seasonCanceled") });
      else {
        controller.abort();
        setFeedback({
          kind: "failure",
          text: [code, t("comicDrama.seasonPackFailed"), error instanceof Error ? error.message : ""]
            .filter(Boolean)
            .join(" · "),
        });
      }
    } finally {
      active.current = null;
      setProgress(undefined);
    }
  }
  return (
    <div className="grid min-w-0 gap-2">
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        {busy ? (
          <>
            <LoadingState compact label={t("comicDrama.seasonPacking", { 0: progress })} />
            <Button type="button" size="sm" variant="outline" onClick={() => active.current?.abort()}>
              {t("common.cancel")}
            </Button>
          </>
        ) : delivery.error ? (
          <>
            <span role="alert">{t("comicDrama.seasonReadFailed")}</span>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={delivery.isFetching}
              onClick={() => void delivery.refetch()}
            >
              {t("common.retryRead")}
            </Button>
          </>
        ) : delivery.isPending ? (
          <LoadingState compact label={t("comicDrama.seasonChecking")} />
        ) : (
          <>
            <Button type="button" size="content" variant="outline" disabled={disabled} onClick={() => void save()}>
              {t(complete || !ready ? "comicDrama.seasonZip" : "comicDrama.seasonPartial", { 0: ready })}
            </Button>
            <span className="ui-muted">
              {unsaved
                ? t("comicDrama.seasonSave")
                : !ready
                  ? t("comicDrama.seasonEmpty")
                  : t("comicDrama.seasonCount", { 0: ready, 1: document.episodes.length })}
            </span>
          </>
        )}
      </div>
      {feedback?.kind === "failure" ? (
        <Notice tone="danger">
          {feedback.text}{" "}
          <Button type="button" size="sm" variant="outline" disabled={disabled} onClick={() => void save()}>
            {t("common.retry")}
          </Button>
        </Notice>
      ) : feedback ? (
        <small role="status">{feedback.text}</small>
      ) : null}
    </div>
  );
}
