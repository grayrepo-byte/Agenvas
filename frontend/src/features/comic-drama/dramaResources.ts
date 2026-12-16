import type { QueryClient } from "@tanstack/react-query";
import type { ComicDramaEpisode } from "@/shared/api/comicDrama";
import { listProjectResources } from "@/shared/api/client";
import type { ChosenResource } from "./ComicDramaResourcePicker";

const VERSION_BATCH = 100;

/** Follow the opening cut even when it differs from storyboard order. A video-only production
 * uses the archived poster and never needs a separate image generation for this list. */
export function episodeCover(episode: ComicDramaEpisode) {
  return (
    episode.edit?.clips[0]?.versionId ??
    episode.shots.find(shot => shot.videoVersionId)?.videoVersionId ??
    episode.shots.find(shot => shot.imageVersionId)?.imageVersionId ??
    null
  );
}

/** Resolve exactly the visible immutable inputs, without walking an entire season's catalog.
 * New job receipts extend the in-flight batch. Reuse the results already read in this batch
 * but refresh from the catalog after it closes, including current titles and visibility. */
export async function readDramaResources(
  client: QueryClient,
  projectId: string,
  ids: string[],
  batchVersion: number | undefined,
  signal: AbortSignal,
) {
  const result: Record<string, ChosenResource> = {};
  const needed: string[] = [];
  const key = (id: string) => ["comic-drama-live-resource", projectId, batchVersion, id];
  for (const id of new Set(ids)) {
    const cached = batchVersion !== undefined && client.getQueryData<ChosenResource>(key(id));
    if (cached) result[id] = cached;
    else needed.push(id);
  }
  for (let i = 0; i < needed.length; i += VERSION_BATCH) {
    signal.throwIfAborted();
    const versionIds = needed.slice(i, i + VERSION_BATCH);
    const page = await listProjectResources(projectId, { versionIds, limit: VERSION_BATCH }, signal);
    signal.throwIfAborted();
    const requested = new Set(versionIds);
    for (const item of page.items) {
      if (!requested.has(item.versionId) || (item.projectId && item.projectId !== projectId)) continue;
      result[item.versionId] = item;
      if (batchVersion !== undefined) client.setQueryData(key(item.versionId), item);
    }
  }
  return result;
}
