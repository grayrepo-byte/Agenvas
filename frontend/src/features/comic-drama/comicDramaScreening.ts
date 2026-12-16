import type { QueryClient } from "@tanstack/react-query";
import {
  getComicDramaRevision,
  type ComicDramaDocument,
  type ComicDramaEpisode,
  type ComicDramaOperation,
  type ComicDramaWorkspace,
} from "@/shared/api/comicDrama";
import { t } from "@/shared/i18n";
import { createClientId } from "@/shared/lib/clientId";
import { readContentText } from "@/shared/media/artifactContent";
import { audioBasis, LINE_LABELS, type ResolveDramaResource } from "./ComicDramaScript";
import { visualDirection, appearanceBasis, videoDialogueBasis, visualNeedsReview } from "./ComicDramaShots";
import { replaceById, type DramaShot } from "./comicDramaDraft";

export type Review = NonNullable<ComicDramaEpisode["reviews"]>[number];
export type ReviewKind = Review["kind"];
export type ReviewChoice = {
  shotId: string;
  versionId: string | null;
  assetId?: string | null;
  operation?: ComicDramaOperation;
  late?: boolean;
};
export const REVIEW_REASON_LIMIT = 500;
const REVIEW_LIMIT = 5000;

export function dubbingTargets(episode: ComicDramaEpisode) {
  const shotNumbers = new Map<string, number[]>();
  episode.shots.forEach((shot, index) => {
    for (const id of shot.lineIds) {
      const numbers = shotNumbers.get(id) ?? [];
      numbers.push(index + 1);
      shotNumbers.set(id, numbers);
    }
  });
  return episode.scenes.flatMap((scene, sceneIndex) =>
    scene.lines.map((line, lineIndex) => {
      const numbers = shotNumbers.get(line.id);
      const name = [
        t("comicDrama.screenScene", { 0: sceneIndex + 1, 1: lineIndex + 1 }),
        scene.title,
        line.speaker.trim() || t(LINE_LABELS[line.kind]),
        numbers ? t("comicDrama.screenShots", { 0: numbers.join(", ") }) : t("comicDrama.progressUnlinked"),
        line.text,
      ]
        .filter(Boolean)
        .join(" · ");
      return { id: line.id, name, text: line.text, version: line.audioVersionId };
    }),
  );
}

export function operationResults(operation: ComicDramaOperation) {
  if (operation.results?.length) return operation.results;
  return operation.resultVersionId && operation.resultAssetId
    ? [{ versionId: operation.resultVersionId, assetId: operation.resultAssetId, late: false }]
    : [];
}

function chosenVersion(shot: DramaShot, kind: ReviewKind) {
  return kind === "KEYFRAME" ? shot.imageVersionId : shot.videoVersionId;
}

/** A rejection of an alternate take does not invalidate a separate selected version. */
export function pendingReviewShots(episode: ComicDramaEpisode, kind?: ReviewKind) {
  const pending = new Set<string>();
  const shots = new Map(episode.shots.map(shot => [shot.id, shot]));
  for (const format of kind ? [kind] : (["KEYFRAME", "VIDEO"] as const)) {
    const needsWork = new Set<string>();
    for (const review of episode.reviews ?? []) {
      const shot = shots.get(review.shotId);
      if (!shot || review.kind !== format) continue;
      if (review.decision === "ADOPTED") needsWork.delete(shot.id);
      else if (review.decision === "REWORK" || !chosenVersion(shot, format)) needsWork.add(shot.id);
    }
    for (const id of needsWork) pending.add(id);
  }
  return pending;
}

/** Receipts are newest first. A late result is a separate choice and never replaces a checked take. */
export function reviewRows(
  episode: ComicDramaEpisode,
  kind: ReviewKind,
  history: ComicDramaOperation[],
  resolve?: ResolveDramaResource,
) {
  const byShot = new Map<string, Map<string, ReviewChoice>>();
  for (const operation of history) {
    const { targetId } = operation;
    if (operation.kind !== kind || !targetId) continue;
    const variants = byShot.get(targetId) ?? new Map<string, ReviewChoice>();
    for (const variant of operationResults(operation)) {
      if (!variants.has(variant.versionId))
        variants.set(variant.versionId, {
          shotId: targetId,
          ...variant,
          operation: { ...operation, resultVersionId: variant.versionId, resultAssetId: variant.assetId },
        });
    }
    byShot.set(targetId, variants);
  }
  const events = new Map<string, Review[]>();
  for (const review of episode.reviews ?? []) {
    if (review.kind !== kind) continue;
    const list = events.get(review.shotId) ?? [];
    list.push(review);
    events.set(review.shotId, list);
  }
  const pending = pendingReviewShots(episode, kind);
  return episode.shots.map((shot, index) => {
    const selected = chosenVersion(shot, kind);
    const choices = [...(byShot.get(shot.id)?.values() ?? [])];
    if (selected && !byShot.get(shot.id)?.has(selected)) {
      const resource = resolve?.(selected);
      choices.unshift({
        shotId: shot.id,
        versionId: selected,
        assetId: resource && readContentText(resource.content, "assetId"),
      });
    }
    const records = events.get(shot.id) ?? [];
    return {
      shot,
      label: `${index + 1}. ${shot.title || t("comicDrama.shot")}`,
      selected,
      choices,
      records,
      pending: pending.has(shot.id),
    };
  });
}

/** Keep task provenance pinned to the original episode, including shots subsequently split into a new episode. */
export function isCurrentInput(
  current: ComicDramaDocument,
  basis: ComicDramaDocument,
  episodeId: string,
  operation: ComicDramaOperation,
) {
  const before = basis.episodes.find(episode => episode.id === operation.episodeId);
  const after = current.episodes.find(episode => episode.id === episodeId);
  if (!before || !after || !operation.targetId || !operation.resultVersionId) return false;
  if (operation.kind === "DUBBING") {
    const original = before.scenes.flatMap(scene => scene.lines).find(line => line.id === operation.targetId);
    const live = after.scenes.flatMap(scene => scene.lines).find(line => line.id === operation.targetId);
    return original && live && audioBasis(original, basis.narrationVoice) === audioBasis(live, current.narrationVoice);
  }
  if (operation.kind !== "KEYFRAME" && operation.kind !== "VIDEO") return false;
  const original = before.shots.find(shot => shot.id === operation.targetId);
  const live = after.shots.find(shot => shot.id === operation.targetId);
  return (
    original &&
    live &&
    appearanceBasis(original, before, visualDirection(basis)) ===
      appearanceBasis(live, after, visualDirection(current)) &&
    (operation.kind !== "VIDEO" ||
      (original.imageVersionId === live.imageVersionId &&
        original.durationMs === live.durationMs &&
        videoDialogueBasis(original, before) === videoDialogueBasis(live, after)))
  );
}

export async function loadMediaBasis(
  client: QueryClient,
  projectId: string,
  workspace: ComicDramaWorkspace,
  version: number,
) {
  if (version === workspace.version) return workspace.document;
  const revision = await client.fetchQuery({
    queryKey: ["comic-drama-revision", projectId, version],
    queryFn: () => getComicDramaRevision(projectId, version),
    staleTime: Infinity,
  });
  if (revision.version !== version) throw new Error(t("comicDrama.mediaOldInput"));
  return revision.document;
}

function selectShot(shot: DramaShot, episode: ComicDramaEpisode, style: string, kind: ReviewKind, versionId: string) {
  // Reaffirming a reviewed take keeps its original-audio confirmation intact.
  if (
    chosenVersion(shot, kind) === versionId &&
    !visualNeedsReview(shot, episode, style, kind === "KEYFRAME" ? "IMAGE" : "VIDEO")
  )
    return shot;
  if (kind === "KEYFRAME")
    return { ...shot, imageVersionId: versionId, appearanceBasis: appearanceBasis(shot, episode, style) };
  return {
    ...shot,
    videoVersionId: versionId,
    videoAppearanceBasis: appearanceBasis(shot, episode, style),
    videoDialogueBasis: null,
    generatedVideoDialogueBasis: episode.scenes.some(scene =>
      scene.lines.some(line => shot.lineIds.includes(line.id) && line.text.trim()),
    )
      ? videoDialogueBasis(shot, episode)
      : null,
  };
}

/** Validate every choice against the same draft before appending any decision or changing a shot. */
export function applyReview(
  document: ComicDramaDocument,
  episodeId: string,
  kind: ReviewKind,
  picks: ReviewChoice[],
  decision: Review["decision"],
  reason: string,
  bases: ReadonlyMap<number, ComicDramaDocument>,
): ComicDramaDocument {
  const episode = document.episodes.find(item => item.id === episodeId);
  const changes = new Map(picks.map(pick => [pick.shotId, pick]));
  if (
    !episode ||
    !picks.length ||
    changes.size !== picks.length ||
    reason.length > REVIEW_REASON_LIMIT ||
    (decision !== "ADOPTED" && !reason.trim())
  )
    throw new Error(t("comicDrama.reviewChanged"));
  if ((episode.reviews?.length ?? 0) + picks.length > REVIEW_LIMIT)
    throw new Error(t("comicDrama.screenLimit", { 0: REVIEW_LIMIT }));
  const shots = episode.shots.map(shot => {
    const pick = changes.get(shot.id);
    if (!pick) return shot;
    changes.delete(shot.id);
    const { operation, versionId } = pick;
    if (
      operation
        ? operation.kind !== kind || operation.targetId !== shot.id || operation.resultVersionId !== versionId
        : versionId !== chosenVersion(shot, kind)
    )
      throw new Error(t("comicDrama.reviewChanged"));
    if (decision === "REWORK") return shot;
    if (!versionId) throw new Error(t("comicDrama.reviewChanged"));
    if (decision === "REJECTED") {
      if (chosenVersion(shot, kind) !== versionId) return shot;
      return kind === "KEYFRAME"
        ? { ...shot, imageVersionId: null, appearanceBasis: null }
        : {
            ...shot,
            videoVersionId: null,
            videoAppearanceBasis: null,
            videoDialogueBasis: null,
            generatedVideoDialogueBasis: null,
          };
    }
    if (operation) {
      const basis = bases.get(operation.basisVersion);
      if (!basis || !isCurrentInput(document, basis, episodeId, operation)) {
        throw new Error(`${shot.title} · ${t("comicDrama.mediaOldInput")}`);
      }
    } else if (visualNeedsReview(shot, episode, visualDirection(document), kind === "KEYFRAME" ? "IMAGE" : "VIDEO")) {
      throw new Error(`${shot.title} · ${t("comicDrama.mediaOldInput")}`);
    }
    return selectShot(shot, episode, visualDirection(document), kind, versionId);
  });
  if (changes.size) throw new Error(t("comicDrama.reviewChanged"));
  const createdAt = new Date().toISOString();
  const entries: Review[] = picks.map(({ shotId, versionId }) => ({
    id: createClientId(),
    shotId,
    kind,
    versionId,
    decision,
    reason: reason.trim(),
    createdAt,
  }));
  return {
    ...document,
    episodes: replaceById(document.episodes, episodeId, item => ({
      ...item,
      shots,
      reviews: [...(item.reviews ?? []), ...entries],
    })),
  };
}

export function adoptResult(
  current: ComicDramaDocument,
  basis: ComicDramaDocument,
  episodeId: string,
  operation: ComicDramaOperation,
): ComicDramaDocument {
  if (!isCurrentInput(current, basis, episodeId, operation) || !operation.targetId)
    throw new Error(t("comicDrama.mediaOldInput"));
  if (operation.kind === "KEYFRAME" || operation.kind === "VIDEO") {
    return applyReview(
      current,
      episodeId,
      operation.kind,
      [{ shotId: operation.targetId, versionId: operation.resultVersionId, operation }],
      "ADOPTED",
      "",
      new Map([[operation.basisVersion, basis]]),
    );
  }
  const lineId = operation.targetId;
  return {
    ...current,
    episodes: replaceById(current.episodes, episodeId, episode => ({
      ...episode,
      scenes: episode.scenes.map(scene => ({
        ...scene,
        lines: replaceById(scene.lines, lineId, line => ({
          ...line,
          audioVersionId: operation.resultVersionId,
          audioBasis: audioBasis(line, current.narrationVoice),
        })),
      })),
    })),
  };
}
