import { useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { getDramaMediaIndex, type DramaMediaIndex, type DramaProduction } from "@/shared/api/comicDrama";
import { t } from "@/shared/i18n";

type IndexScope = Pick<DramaProduction, "mediaRunVersion" | "mediaOffset" | "total" | "mediaProgress">;

/** The first visit fetches a safe index of this exact approved batch. Subsequent visits only
 * ask for newly closed pages. The changing job states come from the regular progress poll. */
export async function readMediaIndex(
  client: QueryClient,
  projectId: string,
  run: number,
  offset: number,
  total: number,
  signal: AbortSignal,
) {
  const key = ["drama-index-snapshot", projectId, run];
  const cached = client.getQueryData<DramaMediaIndex>(key);
  if (cached && cached.settled >= offset) return cached;
  const next = await getDramaMediaIndex(projectId, run, cached?.settled, signal);
  signal.throwIfAborted();
  if (
    next.runVersion !== run ||
    next.settled < offset ||
    next.settled >= total ||
    next.items.length !== (cached ? next.settled - cached.settled : total)
  ) {
    throw new Error(t("drama.indexUnavailable"));
  }
  if (cached) {
    const items = cached.items.slice();
    for (const [index, item] of next.items.entries()) {
      const at = cached.settled + index;
      const previous = items[at];
      if (
        !previous ||
        !item.resultVersionId ||
        previous.episodeId !== item.episodeId ||
        previous.targetId !== item.targetId ||
        previous.kind !== item.kind
      ) {
        throw new Error(t("drama.indexUnavailable"));
      }
      items[at] = item;
    }
    next.items = items;
  }
  return client.setQueryData<DramaMediaIndex>(key, prev => (prev && prev.settled > next.settled ? prev : next)) ?? next;
}

export function useMediaIndex(projectId: string, progress: IndexScope) {
  const client = useQueryClient();
  const { mediaRunVersion: run = 0, mediaOffset: offset = 0, mediaProgress: active, total } = progress;
  const index = useQuery({
    queryKey: ["drama-index", projectId, run, offset],
    queryFn: ({ signal }) => readMediaIndex(client, projectId, run, offset, total, signal),
    enabled: run > 0,
    staleTime: Infinity,
    gcTime: 15_000,
    retry: 1,
    placeholderData: (previous, query) =>
      query?.queryKey[1] === projectId && previous?.runVersion === run ? previous : undefined,
  });
  const snapshot = index.data;
  if (!run || !snapshot || snapshot.items.length !== total) return { batch: active, index };
  // An index read can complete after another page has settled on the server. Never replace
  // sealed data with an older poll, even when the user was offline for many pages.
  if (snapshot.settled > offset) return { batch: snapshot.items, index };
  const batch = snapshot.items.slice();
  for (const [n, item] of active.entries()) batch[offset + n] = item;
  return { batch, index };
}
