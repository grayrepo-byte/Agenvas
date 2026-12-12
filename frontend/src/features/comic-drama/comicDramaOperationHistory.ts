import { useEffect } from "react";
import { useInfiniteQuery } from "@tanstack/react-query";
import {
  COMIC_DRAMA_OPERATION_PAGE_SIZE,
  listComicDramaOperations,
  type ComicDramaOperation,
} from "@/shared/api/comicDrama";
import { t } from "@/shared/i18n";

const ACTIVE = new Set(["READY", "RUNNING", "SUBMITTING", "WAITING_PROVIDER"]);

export function nextOperationCursor(page: ComicDramaOperation[]) {
  return page.length === COMIC_DRAMA_OPERATION_PAGE_SIZE ? page.at(-1)?.id : undefined;
}

export function mediaHistoryKey(projectId: string, episodeId: string) {
  return ["comic-drama-operations", projectId, "media-history", episodeId] as const;
}

/** Share the panel's cursor and receipts. Only actions needing a complete episode read beyond the visible history. */
export function useMediaHistory(
  projectId: string,
  episodeId: string,
  { enabled = true, loadAll = false, poll = false } = {},
) {
  const history = useInfiniteQuery({
    queryKey: mediaHistoryKey(projectId, episodeId),
    enabled,
    queryFn: async ({ pageParam }) => {
      const page = await listComicDramaOperations(projectId, { episodeId, beforeOperationId: pageParam });
      // A stale or ignored cursor must not send an automatic backfill into a loop.
      if (pageParam && page.some(item => item.id === pageParam))
        throw new Error(t("api.errors.projectResourcesUnavailable"));
      return page;
    },
    initialPageParam: undefined as string | undefined,
    getNextPageParam: nextOperationCursor,
    refetchInterval: query =>
      poll && query.state.data?.pages.some(page => page.some(operation => ACTIVE.has(operation.status))) ? 1800 : false,
    retry: false,
  });
  const { fetchNextPage, hasNextPage, isFetching, isSuccess, data } = history;
  useEffect(() => {
    if (enabled && loadAll && hasNextPage && isSuccess && !isFetching) void fetchNextPage({ cancelRefetch: false });
  }, [enabled, loadAll, hasNextPage, isFetching, isSuccess, fetchNextPage, data]);
  return history;
}

/** Newest first. A new attempt supersedes an ordinary failure, but cannot settle a prior unknown charge. */
export function mediaIssues(pages: ComicDramaOperation[][]) {
  const seen = new Set<string>();
  const issues = { FAILED: new Set<string>(), UNKNOWN: new Set<string>() };
  for (const page of pages) {
    for (const { kind, targetId, status } of page) {
      if (!targetId || (kind !== "KEYFRAME" && kind !== "VIDEO" && kind !== "DUBBING")) continue;
      const key = `${kind}/${targetId}`;
      if (status === "UNKNOWN") issues.UNKNOWN.add(key);
      if (status === "FAILED" && !seen.has(key)) issues.FAILED.add(key);
      seen.add(key);
    }
  }
  return issues;
}
