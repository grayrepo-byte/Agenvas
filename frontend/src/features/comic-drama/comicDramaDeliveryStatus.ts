import { queryOptions, skipToken } from "@tanstack/react-query";
import { visualDirection } from "./ComicDramaShots";
import { getTask, listArtifactVersions } from "@/shared/api/client";
import {
  COMIC_DRAMA_OPERATION_PAGE_SIZE,
  getComicDramaRevision,
  listComicDramaOperations,
  type ComicDramaDocument,
  type ComicDramaEpisode,
  type ComicDramaOperation,
} from "@/shared/api/comicDrama";
import { t } from "@/shared/i18n";
import { encodeSubtitleFile } from "@/shared/media/subtitleExchange";
import type { SubtitleCue } from "@/shared/media/subtitleTimeline";
import { audioBasis } from "./ComicDramaScript";
import type { DramaResolution } from "./comicDramaTimeline";

const RUNNING = new Set(["READY", "RUNNING", "SUBMITTING", "WAITING_PROVIDER"]);
export type CompletedExport = ComicDramaOperation & {
  episodeId: string;
  resultVersionId: string;
  resultAssetId: string;
};
type DeliverySnapshot = {
  episodeId: string;
  latest: ComicDramaOperation;
  completed?: CompletedExport;
  basis?: string;
};
export type DeliveryEntry =
  | { state: "CURRENT" | "OUTDATED"; operation: CompletedExport }
  | { state: "RUNNING" | "MISSING" | "FAILED" | "UNKNOWN" };

export function episodeCode(episodeNumber: number) {
  return `EP${String(episodeNumber).padStart(2, "0")}`;
}

export function deliveryStem(number: number, version: number, resolution?: DramaResolution) {
  return [episodeCode(number), `v${String(version).padStart(2, "0")}`, resolution].filter(Boolean).join("_");
}

/**
 * Compare one episode's production inputs, not the enclosing workspace revision.
 * Include script and storyboard changes, but not budgets, review notes, unused
 * alternatives, unrelated source chapters or a different episode's edits.
 */
export function deliveryBasis(document: ComicDramaDocument, episode: ComicDramaEpisode) {
  const clips = new Map(episode.edit?.clips.map(clip => [clip.shotId, clip]));
  return JSON.stringify([
    visualDirection(document),
    episode.id,
    episode.title,
    episode.scenes.map(scene => [
      scene.id,
      scene.title,
      scene.location,
      scene.time,
      scene.weather ?? "",
      scene.action,
      scene.actionRowsBeforeLines ?? [],
      scene.lines.map(line => [
        line.id,
        audioBasis(line, document.narrationVoice),
        line.audioVersionId,
        line.audioBasis,
      ]),
    ]),
    episode.shots.map(shot => {
      return [
        shot.id,
        shot.sceneId,
        shot.title,
        shot.description,
        shot.framing,
        shot.durationMs,
        shot.lineIds,
        shot.referenceVersionIds,
        shot.characterLooks?.map(look => [look.characterId, look.characterVersion, look.lookId]) ?? [],
        shot.videoVersionId,
        shot.videoAppearanceBasis,
        shot.generatedVideoDialogueBasis,
        clips.get(shot.id)?.keepAudio ? shot.videoDialogueBasis : null,
      ];
    }),
    episode.edit?.clips.map(clip => [
      clip.shotId,
      clip.kind,
      clip.versionId,
      clip.startMs,
      clip.durationMs,
      clip.speed ?? 1,
      clip.keepAudio,
    ]),
    episode.edit?.musicVersionId,
    episode.edit?.musicVersionId ? episode.edit.musicVolume : null,
    !!(episode.edit?.musicVersionId && episode.edit.smartMix),
    episode.edit?.captions.map(cue => [cue.id, cue.startMs, cue.endMs, cue.text]),
  ]);
}

function isCompleted(operation: ComicDramaOperation): operation is CompletedExport {
  return (
    operation.kind === "EXPORT" &&
    operation.status === "SUCCEEDED" &&
    !!operation.episodeId &&
    !!operation.resultAssetId &&
    !!operation.resultVersionId
  );
}

/** Load one newest successful receipt per episode, including successes behind newer failures.
 * A revision can contain an entire season. Extract only needed keys, one revision at a time. */
export async function loadDeliverySnapshots(
  projectId: string,
  ids: string[],
  signal: AbortSignal,
  previous: DeliverySnapshot[] = [],
) {
  const waiting = new Set(ids);
  const cached = new Map(previous.map(item => [item.episodeId, item]));
  const found = new Map<string, DeliverySnapshot>();
  const groups = new Map<number, DeliverySnapshot[]>();
  const cursors = new Set<string>();
  let beforeOperationId: string | undefined;
  while (waiting.size) {
    signal.throwIfAborted();
    const page = await listComicDramaOperations(projectId, { kind: "EXPORT", beforeOperationId }, signal);
    for (const operation of page) {
      const { episodeId } = operation;
      if (operation.kind !== "EXPORT" || !episodeId || !waiting.has(episodeId)) continue;
      const snapshot = found.get(episodeId) ?? { episodeId, latest: operation };
      found.set(episodeId, snapshot);
      if (!isCompleted(operation)) continue;
      snapshot.completed = operation;
      waiting.delete(episodeId);
      // Polling and unrelated task events refresh receipts. Revision contents are immutable.
      const prior = cached.get(episodeId);
      if (prior?.completed?.basisVersion === operation.basisVersion && prior.basis !== undefined) {
        snapshot.basis = prior.basis;
        continue;
      }
      const group = groups.get(operation.basisVersion) ?? [];
      group.push(snapshot);
      groups.set(operation.basisVersion, group);
    }
    if (page.length < COMIC_DRAMA_OPERATION_PAGE_SIZE || !waiting.size) break;
    beforeOperationId = page.at(-1)?.id;
    if (!beforeOperationId || cursors.has(beforeOperationId))
      throw new Error(t("api.errors.projectResourcesUnavailable"));
    cursors.add(beforeOperationId);
  }
  for (const [version, group] of groups) {
    signal.throwIfAborted();
    const revision = await getComicDramaRevision(projectId, version, signal);
    signal.throwIfAborted();
    if (revision.version !== version) throw new Error(t("comicDrama.seasonReadFailed"));
    for (const snapshot of group) {
      const episode = revision.document.episodes.find(item => item.id === snapshot.episodeId);
      if (!episode) throw new Error(t("comicDrama.seasonReadFailed"));
      snapshot.basis = deliveryBasis(revision.document, episode);
    }
  }
  return [...found.values()];
}

export type DeliveryFormat = NonNullable<ComicDramaOperation["exportSettings"]>;

export function deliveryEntries(document: ComicDramaDocument, snapshots: DeliverySnapshot[], format?: DeliveryFormat) {
  const byId = new Map(snapshots.map(item => [item.episodeId, item]));
  const entries = new Map<string, DeliveryEntry>();
  for (const episode of document.episodes) {
    const item = byId.get(episode.id);
    if (item?.completed) {
      const output = item.completed.exportSettings;
      const matches =
        !format || (output?.resolution === format.resolution && output.burnCaptions === format.burnCaptions);
      const current = matches && item.basis === deliveryBasis(document, episode);
      entries.set(episode.id, { state: current ? "CURRENT" : "OUTDATED", operation: item.completed });
    } else if (item && RUNNING.has(item.latest.status)) entries.set(episode.id, { state: "RUNNING" });
    else if (item?.latest.status === "FAILED") entries.set(episode.id, { state: "FAILED" });
    else if (item && item.latest.status !== "CANCELED") entries.set(episode.id, { state: "UNKNOWN" });
    else entries.set(episode.id, { state: "MISSING" });
  }
  return entries;
}

export function deliveryPending(snapshots: DeliverySnapshot[]) {
  return snapshots.some(item => RUNNING.has(item.latest.status));
}

export function deliveryLabel(entry?: DeliveryEntry) {
  switch (entry?.state) {
    case "CURRENT":
      return t("comicDrama.seasonCurrent", { 0: entry.operation.basisVersion });
    case "OUTDATED":
      return t("comicDrama.seasonOutdated", { 0: entry.operation.basisVersion });
    case "RUNNING":
      return t("comicDrama.seasonRunning");
    case "FAILED":
      return t("comicDrama.seasonFailed");
    case "UNKNOWN":
      return t("comicDrama.seasonUnknown");
    case "MISSING":
      return t("comicDrama.seasonMissing");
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

type PictureReview = { status: "CLEAR" } | { status: "BLACK" | "STATIC"; startMs: number; endMs: number };

/** Treat a partial or foreign receipt as unchecked. Invalid flags cannot disable its downloads. */
function pictureReview(value: unknown, length: number): PictureReview | undefined {
  if (!value || typeof value !== "object" || !("status" in value)) return;
  const { status } = value;
  if (status === "CLEAR") return { status };
  if (status !== "BLACK" && status !== "STATIC") return;
  if (!("startMs" in value) || !("endMs" in value)) return;
  const { startMs, endMs } = value;
  if (
    typeof startMs !== "number" ||
    typeof endMs !== "number" ||
    !Number.isSafeInteger(startMs) ||
    !Number.isSafeInteger(endMs) ||
    startMs < 0 ||
    endMs <= startMs ||
    endMs > length
  )
    return;
  return { status, startMs, endMs };
}

export type FilmMarker = {
  review?: PictureReview;
  kind: "VIDEO";
  versionId: string;
  startMs: number;
  durationMs: number;
};

/** Use the final render schedule. Silence trimming and speech may have retimed a shot.
 * A missing or inconsistent marker disables chapter navigation only, never delivery. */
export function readFilmMarkers(value: unknown, durationMs: unknown): FilmMarker[] {
  if (!Array.isArray(value) || typeof durationMs !== "number" || !Number.isSafeInteger(durationMs) || durationMs <= 0)
    return [];
  const markers: FilmMarker[] = [];
  let previousEnd = 0;
  for (const item of value as unknown[]) {
    if (!item || typeof item !== "object" || !("timelineStartMs" in item) || !("durationMs" in item)) return [];
    const { timelineStartMs: startMs, durationMs: length } = item;
    if ("imageVersionId" in item || !("videoVersionId" in item)) return [];
    const versionId = item.videoVersionId;
    // Frame offsets and lengths are each rounded down. Contiguous clips can be 1 ms apart.
    if (
      typeof versionId !== "string" ||
      !versionId ||
      typeof startMs !== "number" ||
      !Number.isSafeInteger(startMs) ||
      startMs < previousEnd ||
      startMs - previousEnd > (markers.length ? 1 : 0) ||
      startMs >= durationMs ||
      typeof length !== "number" ||
      !Number.isSafeInteger(length) ||
      length <= 0
    )
      return [];
    const review = "pictureReview" in item ? pictureReview(item.pictureReview, length) : undefined;
    markers.push({ kind: "VIDEO", versionId, startMs, durationMs: length, ...(review ? { review } : {}) });
    previousEnd = startMs + length;
  }
  // The file's measured length can differ from the planned duration by one encoded frame.
  return Math.abs(previousEnd - durationMs) <= 42 ? markers : [];
}

/** The operation, Task and immutable artifact must all point at the same result.
 * Never borrow subtitles or output settings from today's draft or a newer result. */
export async function readDeliveryArchive(
  projectId: string,
  taskId: string,
  versionId: string,
  assetId: string,
  signal?: AbortSignal,
) {
  const unavailable = () => new Error(t("comicDrama.archivedCaptionsUnavailable"));
  signal?.throwIfAborted();
  const task = await getTask(projectId, taskId, signal);
  signal?.throwIfAborted();
  const artifactId = task.output?.artifactId;
  if (task.status !== "SUCCEEDED" || !artifactId || task.output?.artifactVersionId !== versionId) throw unavailable();
  const versions = await listArtifactVersions(projectId, artifactId, signal);
  signal?.throwIfAborted();
  const content = versions.items.find(item => item.id === versionId)?.content;
  if (!content || !("sourceTaskId" in content) || content.sourceTaskId !== taskId || content.assetId !== assetId)
    throw unavailable();
  const composition = content.parameters.videoComposition;
  if (typeof composition !== "object" || composition === null) throw unavailable();
  const output = "output" in composition ? composition.output : undefined;
  const raw = output && typeof output === "object" && "resolution" in output ? output.resolution : undefined;
  const resolution: DramaResolution | undefined =
    raw === "720P" || raw === "1080P" || raw === "2160P" ? raw : undefined;
  const shots = readFilmMarkers(
    "shots" in composition ? composition.shots : undefined,
    "durationMs" in composition ? composition.durationMs : undefined,
  );
  if (!("subtitles" in composition) || (Array.isArray(composition.subtitles) && !composition.subtitles.length))
    return { resolution, shots, cues: [] as SubtitleCue[], srt: null, vtt: null };
  const { subtitles } = composition;
  if (
    !Array.isArray(subtitles) ||
    !subtitles.every(isSubtitleCue) ||
    !("durationMs" in composition) ||
    typeof composition.durationMs !== "number"
  )
    throw unavailable();
  try {
    // Earlier exports always burned captions. Showing a second text track would duplicate them.
    return {
      resolution,
      shots,
      cues: subtitles,
      srt: encodeSubtitleFile(subtitles, composition.durationMs, "SRT"),
      vtt:
        "burnCaptions" in composition && composition.burnCaptions === false
          ? encodeSubtitleFile(subtitles, composition.durationMs, "VTT")
          : null,
    };
  } catch {
    throw unavailable();
  }
}

/** The player and the download share a verified receipt, scoped to this signed-in user. */
export function deliveryArchiveOptions(
  ownerId: string,
  projectId: string,
  taskId: string,
  versionId: string | null,
  assetId: string,
) {
  return queryOptions({
    queryKey: ["comic-drama-export-captions", ownerId, projectId, taskId, versionId, assetId],
    queryFn: versionId ? ({ signal }) => readDeliveryArchive(projectId, taskId, versionId, assetId, signal) : skipToken,
    staleTime: Infinity,
    retry: false,
  });
}
