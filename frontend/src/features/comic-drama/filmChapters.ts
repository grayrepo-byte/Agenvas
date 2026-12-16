import type { ComicDramaEpisode } from "@/shared/api/comicDrama";
import type { FilmMarker } from "./comicDramaDeliveryStatus";

/** Edit order can differ from storyboard order. Never jump into an unrelated clip. */
export function filmChapters(episode: Pick<ComicDramaEpisode, "shots" | "edit">, markers: FilmMarker[]) {
  const clips = episode.edit?.clips;
  if (!clips || clips.length !== markers.length) return [];
  const byId = new Map(episode.shots.map(shot => [shot.id, shot]));
  const result: (FilmMarker & { shotId: string; title: string })[] = [];
  for (const [index, marker] of markers.entries()) {
    const clip = clips[index];
    if (!clip) return [];
    const shot = byId.get(clip.shotId);
    if (!shot || marker.versionId !== clip.versionId || marker.kind !== clip.kind) return [];
    result.push({ ...marker, shotId: shot.id, title: shot.title });
  }
  return result;
}

export function filmTime(ms: number) {
  const seconds = Math.floor(ms / 1000);
  const parts =
    seconds >= 3600
      ? [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
      : [Math.floor(seconds / 60), seconds % 60];
  return parts.map(part => String(part).padStart(2, "0")).join(":");
}

// Scroll the track itself; playback must not steal focus or move the surrounding page.
export function followPlayback(list: HTMLElement | null, horizontal = false) {
  const row = list?.querySelector<HTMLElement>('[data-active="true"]');
  if (!list || !row || list.querySelector(":focus-visible")) return;
  const bounds = list.getBoundingClientRect();
  const active = row.getBoundingClientRect();
  if (horizontal) {
    if (active.right > bounds.right) list.scrollLeft += active.right - bounds.right + 3;
    else if (active.left < bounds.left) list.scrollLeft -= bounds.left - active.left + 3;
  } else if (active.bottom > bounds.bottom) list.scrollTop += active.bottom - bounds.bottom;
  else if (active.top < bounds.top) list.scrollTop -= bounds.top - active.top;
}
