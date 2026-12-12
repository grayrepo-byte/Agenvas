import { t } from "../i18n";
import { readJson, writeJson } from "./client";
import type { components } from "./schema";

type Schemas = components["schemas"];

export type ComicDramaWorkspace = Schemas["ComicDramaWorkspace"];
export type ComicDramaDocument = Schemas["ComicDramaDocument"];
export type ComicDramaBudget = Schemas["ComicDramaBudget"];
export type ComicDramaReview = Schemas["ComicDramaReview"];
export type ComicDramaChapter = Schemas["ComicDramaChapter"];
export type ComicDramaChapterProgress = Schemas["ComicDramaChapterProgress"];
export type ComicDramaEpisode = Schemas["ComicDramaEpisode"];
export type ComicDramaScene = Schemas["ComicDramaScene"];
export type ComicDramaLine = Schemas["ComicDramaLine"];
export type ComicDramaShot = Schemas["ComicDramaShot"];
export type ComicDramaCharacterLook = Schemas["ComicDramaCharacterLook"];
export type ComicDramaReference = Schemas["ComicDramaReference"];
export type ComicDramaSource = Schemas["ComicDramaSource"];
export type ComicDramaEdit = Schemas["ComicDramaEdit"];
export type ComicDramaClip = Schemas["ComicDramaClip"];
export type ComicDramaCaption = Schemas["ComicDramaCaption"];
export type ComicDramaRevision = Schemas["ComicDramaRevision"];
export type SaveComicDramaRequest = Schemas["SaveComicDramaRequest"];
export type ComicDramaOperation = Schemas["ComicDramaOperation"];
export type ComicDramaOperationKind = Schemas["ComicDramaOperationKind"];
export type ComicDramaProposalRequest = Schemas["ComicDramaProposalRequest"];
export type ComicDramaCandidate = Schemas["ComicDramaCandidate"];
export type ComicDramaExportRequest = Schemas["ComicDramaExportRequest"];
export type ComicDramaMediaRequest = Schemas["ComicDramaMediaRequest"];
export type ComicDramaQuotedMedia = Schemas["ComicDramaQuotedMedia"];
export const COMIC_DRAMA_OPERATION_PAGE_SIZE = 60;

function path(projectId: string) {
  return `/api/v1/projects/${encodeURIComponent(projectId)}/comic-drama`;
}

export function getComicDrama(projectId: string, signal?: AbortSignal): Promise<ComicDramaWorkspace> {
  return readJson(path(projectId), t("api.errors.projectResourcesUnavailable"), signal);
}

export function getComicDramaAnalysisProgress(
  projectId: string,
  signal?: AbortSignal,
): Promise<ComicDramaChapterProgress[]> {
  return readJson(`${path(projectId)}/analysis-progress`, t("api.errors.projectResourcesUnavailable"), signal);
}

export function saveComicDrama(projectId: string, input: SaveComicDramaRequest): Promise<ComicDramaWorkspace> {
  return writeJson(path(projectId), { method: "PUT", body: JSON.stringify(input) });
}

export function loadComicDramaSample(
  projectId: string,
  input: SaveComicDramaRequest,
  key: string,
): Promise<ComicDramaWorkspace> {
  return writeCommand(`${path(projectId)}/sample`, input, key);
}

export function listComicDramaRevisions(projectId: string, beforeVersion?: number): Promise<ComicDramaRevision[]> {
  const suffix = beforeVersion === undefined ? "" : `?beforeVersion=${encodeURIComponent(beforeVersion)}`;
  return readJson(`${path(projectId)}/revisions${suffix}`, t("api.errors.projectResourcesUnavailable"));
}

export function getComicDramaRevision(
  projectId: string,
  version: number,
  signal?: AbortSignal,
): Promise<ComicDramaWorkspace> {
  return readJson(`${path(projectId)}/revisions/${version}`, t("api.errors.projectResourcesUnavailable"), signal);
}

export function getComicDramaChapterRevision(
  projectId: string,
  chapterId: string,
  version: number,
): Promise<ComicDramaChapter> {
  return readJson(
    `${path(projectId)}/chapters/${encodeURIComponent(chapterId)}/revisions/${version}`,
    t("api.errors.projectResourcesUnavailable"),
  );
}

export function importComicDramaStoryboard(
  projectId: string,
  episodeId: string,
  input: { expectedVersion: number; storyboardVersion: number },
  commandKey: string,
): Promise<ComicDramaWorkspace> {
  return writeCommand(
    `${path(projectId)}/episodes/${encodeURIComponent(episodeId)}/import-storyboard`,
    input,
    commandKey,
  );
}

export function listComicDramaOperations(
  projectId: string,
  filters: {
    episodeId?: string;
    kind?: ComicDramaOperationKind;
    targetId?: string;
    chapterVersion?: number;
    rangeStart?: number;
    rangeEnd?: number;
    activeOnly?: boolean;
    beforeOperationId?: string;
  } = {},
  signal?: AbortSignal,
): Promise<ComicDramaOperation[]> {
  const query = new URLSearchParams();
  if (filters.episodeId) query.set("episodeId", filters.episodeId);
  if (filters.kind) query.set("kind", filters.kind);
  if (filters.targetId) query.set("targetId", filters.targetId);
  if (filters.chapterVersion !== undefined) query.set("chapterVersion", String(filters.chapterVersion));
  if (filters.rangeStart !== undefined) query.set("rangeStart", String(filters.rangeStart));
  if (filters.rangeEnd !== undefined) query.set("rangeEnd", String(filters.rangeEnd));
  if (filters.activeOnly) query.set("activeOnly", "true");
  if (filters.beforeOperationId) query.set("beforeOperationId", filters.beforeOperationId);
  return readJson(`${path(projectId)}/operations?${query}`, t("api.errors.projectResourcesUnavailable"), signal);
}

export function getComicDramaOperation(projectId: string, operationId: string): Promise<ComicDramaOperation> {
  return readJson(
    `${path(projectId)}/operations/${encodeURIComponent(operationId)}`,
    t("api.errors.projectResourcesUnavailable"),
  );
}

export function resumeComicDramaPoll(
  projectId: string,
  operationId: string,
  input: { expectedTaskVersion: number },
): Promise<ComicDramaOperation> {
  return writeJson(`${path(projectId)}/operations/${encodeURIComponent(operationId)}/resume-poll`, {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function proposeComicDramaText(
  projectId: string,
  input: ComicDramaProposalRequest,
  commandKey: string,
): Promise<ComicDramaOperation> {
  return writeCommand(`${path(projectId)}/proposals`, input, commandKey);
}

export function getComicDramaCandidate(projectId: string, operationId: string): Promise<ComicDramaCandidate> {
  return readJson(
    `${path(projectId)}/proposals/${encodeURIComponent(operationId)}`,
    t("api.errors.projectResourcesUnavailable"),
  );
}

export function exportComicDrama(
  projectId: string,
  input: ComicDramaExportRequest,
  commandKey: string,
): Promise<ComicDramaOperation> {
  return writeCommand(`${path(projectId)}/exports`, input, commandKey);
}

export function quoteComicDramaMedia(projectId: string, input: ComicDramaMediaRequest): Promise<ComicDramaQuotedMedia> {
  return writeJson(`${path(projectId)}/media/quote`, { method: "POST", body: JSON.stringify(input) });
}

export function generateComicDramaMedia(
  projectId: string,
  input: ComicDramaMediaRequest,
  commandKey: string,
): Promise<ComicDramaOperation> {
  return writeCommand(`${path(projectId)}/media`, input, commandKey);
}

function writeCommand<T>(url: string, input: object, commandKey: string): Promise<T> {
  return writeJson(url, {
    method: "POST",
    headers: { "Idempotency-Key": commandKey },
    body: JSON.stringify(input),
  });
}
