import type { ComicDramaDocument, ComicDramaEpisode } from "@/shared/api/comicDrama";
import { EMPTY_EDIT } from "./comicDramaTimeline";

export type MusicScope = "episode" | "empty" | "series";

export function scoreSignature(doc: ComicDramaDocument) {
  return JSON.stringify(
    doc.episodes.map(({ id, edit }) => [id, edit?.musicVersionId, edit?.musicVolume, !!edit?.smartMix]),
  );
}

/** Empty also covers episodes awaiting their first automatic edit. Never unmute an intentional zero. */
export function musicTargets(document: ComicDramaDocument, scope: MusicScope, episodeId: string) {
  return document.episodes.filter(episode => {
    if (scope === "episode") return episode.id === episodeId;
    if (scope === "empty") return !episode.edit?.musicVersionId;
    return true;
  });
}

export function musicChange(episode: ComicDramaEpisode, version: string | null, volume: number, smartMix = false) {
  const edit = episode.edit ?? EMPTY_EDIT;
  return (
    edit.musicVersionId !== version ||
    (version !== null && (edit.musicVolume !== volume || !!edit.smartMix !== smartMix))
  );
}

/** Set the same immutable recording once. Preserve clip, subtitle, voice and review decisions. */
export function scoreEpisodes(
  document: ComicDramaDocument,
  scope: MusicScope,
  episodeId: string,
  version: string | null,
  volume: number,
  smartMix = false,
): ComicDramaDocument {
  const targets = new Set(musicTargets(document, scope, episodeId));
  return {
    ...document,
    episodes: document.episodes.map(episode => {
      if (!targets.has(episode) || !musicChange(episode, version, volume, smartMix)) return episode;
      const edit = episode.edit ?? EMPTY_EDIT;
      return {
        ...episode,
        edit: {
          ...edit,
          musicVersionId: version,
          smartMix: !!version && smartMix,
          musicVolume: version ? volume : edit.musicVolume,
        },
      };
    }),
  };
}
