import { useState } from "react";
import { useInfiniteQuery } from "@tanstack/react-query";
import { Link } from "react-router";
import { listComicDramaOperations, type ComicDramaDocument, type ComicDramaOperation } from "@/shared/api/comicDrama";
import { t } from "@/shared/i18n";
import { TaskStatusIcon } from "@/shared/ui/TaskStatusIcon";
import { Button } from "@/shared/ui/primitives/button";
import { Notice } from "@/shared/ui/PagePrimitives";
import { sourceScopeKey, type DramaSource } from "./comicDramaDraft";
import { nextOperationCursor } from "./comicDramaOperationHistory";

const PAGE_SIZE = 5;
const ACTIVE = new Set(["READY", "RUNNING", "SUBMITTING", "WAITING_PROVIDER"]);
const VIEWS = {
  ANALYSIS: "story",
  OUTLINE: "story",
  SCRIPT: "script",
  STORYBOARD: "shots",
  EXPORT: "edit",
  KEYFRAME: "shots",
  VIDEO: "shots",
  DUBBING: "shots",
} as const;
const KINDS = {
  ANALYSIS: "comicDrama.story",
  OUTLINE: "comicDrama.story",
  SCRIPT: "comicDrama.script",
  STORYBOARD: "comicDrama.shots",
  EXPORT: "comicDrama.edit",
  KEYFRAME: "comicDrama.mediaKeyframe",
  VIDEO: "comicDrama.mediaVideo",
  DUBBING: "comicDrama.mediaDubbing",
} as const;

/** Keep a path back to running jobs in other views and to the particular source being analyzed. */
export function ComicDramaActivity({
  projectId,
  document,
  episodeId,
  view,
}: {
  projectId: string;
  document: ComicDramaDocument;
  episodeId?: string;
  view: string;
}) {
  const [page, setPage] = useState({ episodeId, view, index: 0 });
  const operations = useInfiniteQuery({
    queryKey: ["comic-drama-operations", projectId, "activity"],
    queryFn: ({ pageParam }) => listComicDramaOperations(projectId, { activeOnly: true, beforeOperationId: pageParam }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: nextOperationCursor,
    refetchInterval: query =>
      query.state.data?.pages.some(items => items.some(item => ACTIVE.has(item.status))) ? 2_500 : false,
    retry: false,
  });
  // Prioritize source analysis within each response without moving older jobs ahead of pages already read.
  const visible =
    operations.data?.pages
      .flatMap(items => [
        ...items.filter(item => item.kind === "ANALYSIS"),
        ...items.filter(item => item.kind !== "ANALYSIS"),
      ])
      .filter(
        item =>
          ACTIVE.has(item.status) &&
          (item.kind === "ANALYSIS" ||
            (item.episodeId !== null && item.episodeId !== episodeId) ||
            VIEWS[item.kind] !== view),
      ) ?? [];
  // A full page of jobs for the current view can hide older jobs from another episode.
  if (!visible.length && !operations.hasNextPage && !operations.error) return null;
  const last = Math.max(0, Math.ceil(visible.length / PAGE_SIZE) - 1);
  const index = page.episodeId === episodeId && page.view === view ? Math.min(page.index, last) : 0;
  const start = index * PAGE_SIZE;
  const more = index < last;
  const complete = visible.length >= start + PAGE_SIZE;
  async function loadOlder() {
    const result = await operations.fetchNextPage({ cancelRefetch: false });
    if (result.isSuccess && complete && !more) setPage({ episodeId, view, index: index + 1 });
  }
  return (
    <Notice
      title={
        visible.length
          ? t("comicDrama.activityTitle", { 0: operations.hasNextPage ? `${visible.length}+` : visible.length })
          : undefined
      }
    >
      <div className="flex max-w-full min-w-0 flex-wrap gap-2">
        {visible.slice(start, start + PAGE_SIZE).map(item => {
          const scope = analysisScope(item);
          const label = scope
            ? t("comicDrama.analysisRange", { 0: scope.chapterVersion, 1: scope.start + 1, 2: scope.end })
            : activityLabel(item, document);
          return (
            <Button key={item.id} asChild size="sm" variant="ghost" className="max-w-full">
              <Link title={label} to={`?${destination(item, document, scope, episodeId)}`}>
                {item.kind !== "EXPORT" ? <TaskStatusIcon status={item.status} /> : null}
                <span className="truncate">{label}</span>
              </Link>
            </Button>
          );
        })}
        {index > 0 ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={operations.isFetchingNextPage}
            onClick={() => setPage({ episodeId, view, index: index - 1 })}
          >
            {t("logs.calls.previousPage")}
          </Button>
        ) : null}
        {more || (operations.hasNextPage && !operations.isFetchNextPageError) ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={!more && operations.isFetching}
            loading={operations.isFetchingNextPage}
            onClick={() => (more ? setPage({ episodeId, view, index: index + 1 }) : void loadOlder())}
          >
            {t(
              operations.isFetchingNextPage
                ? "common.loading"
                : complete
                  ? "logs.calls.nextPage"
                  : "comicDrama.olderOperations",
            )}
          </Button>
        ) : null}
        {operations.error ? (
          <>
            <span role="alert">{operations.error.message}</span>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={operations.isFetching}
              onClick={() => void (operations.isFetchNextPageError ? loadOlder() : operations.refetch())}
            >
              {t("common.retryRead")}
            </Button>
          </>
        ) : null}
      </div>
    </Notice>
  );
}

function activityLabel(operation: ComicDramaOperation, document: ComicDramaDocument) {
  const episode = document.episodes.find(item => item.id === operation.episodeId);
  const title = episode?.title || t(operation.episodeId ? "comicDrama.untitledEpisode" : "comicDrama.story");
  const label = operation.episodeId ? `${title} · ${t(KINDS[operation.kind])}` : title;
  if (operation.kind === "KEYFRAME" || operation.kind === "VIDEO" || operation.kind === "STORYBOARD") {
    const index = episode?.shots.findIndex(shot => shot.id === operation.targetId) ?? -1;
    const shot = episode?.shots[index];
    return shot ? `${label} · ${index + 1}. ${shot.title}` : label;
  }
  if (operation.kind === "DUBBING") {
    const scene = episode?.scenes.find(scene => scene.lines.some(line => line.id === operation.targetId));
    const line = scene?.lines.find(line => line.id === operation.targetId);
    return [label, line?.speaker, line?.text].filter(Boolean).join(" · ");
  }
  return label;
}

function analysisScope(operation: ComicDramaOperation): DramaSource | undefined {
  const { kind, targetId, chapterVersion, rangeStart, rangeEnd } = operation;
  if (kind !== "ANALYSIS" || !targetId || !chapterVersion || rangeStart == null || rangeEnd == null) return undefined;
  return { chapterId: targetId, chapterVersion, start: rangeStart, end: rangeEnd };
}

function destination(
  operation: ComicDramaOperation,
  document: ComicDramaDocument,
  scope: DramaSource | undefined,
  currentEpisode: string | undefined,
) {
  const params = new URLSearchParams({ view: VIEWS[operation.kind] });
  if (scope) params.set("analysis", sourceScopeKey(scope));
  const episodeId = operation.episodeId ?? (scope ? currentEpisode : undefined);
  if (episodeId) params.set("episode", episodeId);
  if (!operation.targetId) return params;
  const episode = document.episodes.find(item => item.id === operation.episodeId);
  if (
    operation.kind === "KEYFRAME" ||
    operation.kind === "VIDEO" ||
    (operation.kind === "STORYBOARD" && episode?.shots.some(shot => shot.id === operation.targetId))
  )
    params.set("shot", operation.targetId);
  if (operation.kind === "SCRIPT" || operation.kind === "STORYBOARD") {
    const scene = episode?.scenes.find(
      item => item.id === operation.targetId || item.lines.some(line => line.id === operation.targetId),
    );
    if (scene) params.set("scene", scene.id);
  }
  if (operation.kind === "DUBBING") {
    const shot = episode?.shots.find(item => item.lineIds.some(line => line === operation.targetId));
    if (shot) params.set("shot", shot.id);
  }
  return params;
}
