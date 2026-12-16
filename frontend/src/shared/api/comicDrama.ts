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
  return `/api/v1/drama-studio/${encodeURIComponent(projectId)}`;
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

export type DramaSeries = Schemas["DramaSeries"];
export type DramaSeriesPage = Schemas["DramaSeriesPage"];
export type CreateDramaSeries = Schemas["CreateDramaSeries"];
export type DramaSettings = Schemas["DramaSettings"];
export type DramaVideoModel = Schemas["DramaVideoModel"];
export type DramaMaster = Schemas["DramaMaster"];
export type DramaStage = Schemas["DramaStage"];
export type DramaProduction = Schemas["DramaProduction"];
export type DramaBatchQuote = Schemas["DramaBatchQuote"];
export type DramaQuoteRequest = Schemas["DramaQuoteRequest"];
export type DramaControl = Schemas["DramaControl"];

export function listDramaSeries(
  includeArchived: boolean,
  cursor?: string,
  signal?: AbortSignal,
  name?: string,
  productionStatus?: DramaProduction["status"],
): Promise<DramaSeriesPage> {
  const query = new URLSearchParams({ includeArchived: String(includeArchived), limit: "24" });
  if (cursor) query.set("cursor", cursor);
  if (name) query.set("name", name);
  if (productionStatus) query.set("productionStatus", productionStatus);
  return readJson(`/api/v1/drama-studio?${query}`, t("api.errors.projectResourcesUnavailable"), signal);
}

export function createDramaSeries(input: CreateDramaSeries, key: string): Promise<DramaSeries> {
  return writeCommand("/api/v1/drama-studio", input, key);
}

export function getDramaSeries(projectId: string, signal?: AbortSignal): Promise<DramaSeries> {
  return readJson(`${path(projectId)}/info`, t("api.errors.projectResourcesUnavailable"), signal);
}

export function renameDramaSeries(projectId: string, input: Schemas["RenameDramaSeries"]): Promise<DramaSeries> {
  return writeJson(`${path(projectId)}/info`, { method: "PATCH", body: JSON.stringify(input) });
}

export function archiveDramaSeries(projectId: string, input: Schemas["ArchiveDramaSeries"]): Promise<DramaSeries> {
  return writeJson(`${path(projectId)}/archive`, { method: "POST", body: JSON.stringify(input) });
}

export function getDramaProduction(projectId: string, signal?: AbortSignal): Promise<DramaProduction> {
  return readJson(`${path(projectId)}/production`, t("api.errors.projectResourcesUnavailable"), signal);
}

export type DramaMediaIndex = Schemas["DramaMediaIndex"];

export function getDramaMediaIndex(
  projectId: string,
  runVersion: number,
  settledFrom?: number,
  signal?: AbortSignal,
): Promise<DramaMediaIndex> {
  const query = new URLSearchParams({ runVersion: String(runVersion) });
  if (settledFrom !== undefined) query.set("settledFrom", String(settledFrom));
  return readJson(
    `${path(projectId)}/production/media-index?${query}`,
    t("api.errors.projectResourcesUnavailable"),
    signal,
  );
}

export function controlDramaProduction(projectId: string, input: DramaControl, key: string): Promise<DramaProduction> {
  return writeCommand(`${path(projectId)}/production`, input, key);
}

export function getDramaVideoModels(
  aspectRatio: DramaSettings["aspectRatio"],
  signal?: AbortSignal,
): Promise<DramaVideoModel[]> {
  return readJson(
    `/api/v1/drama-studio/video-models?${new URLSearchParams({ aspectRatio })}`,
    t("api.errors.mediaSettingsUnavailable"),
    signal,
  );
}

/** Only the final, server-linked token approves the complete list. Never expose a partial
 * price as an actionable quote. A settings change aborts the remaining page requests. */
export async function quoteDramaProduction(
  projectId: string,
  input: DramaQuoteRequest,
  signal?: AbortSignal,
  onProgress?: (read: number, total: number) => void,
): Promise<DramaBatchQuote> {
  const nextPage = (afterToken?: string) =>
    writeJson<DramaBatchQuote>(`${path(projectId)}/production/quote`, {
      method: "POST",
      signal,
      body: JSON.stringify({ ...input, afterToken }),
    });
  signal?.throwIfAborted();
  const first = await nextPage();
  const total = first.items.length + first.remaining;
  const items = [...first.items];
  let last = first;
  let mock = first.mock;
  while (last.remaining > 0) {
    onProgress?.(items.length, total);
    signal?.throwIfAborted();
    const next = await nextPage(last.token);
    if (
      !next.items.length ||
      next.remaining < 0 ||
      next.items.length + next.remaining !== last.remaining ||
      next.token === last.token
    )
      throw new Error(t("drama.incompleteQuote"));
    items.push(...next.items);
    last = next;
    mock ||= next.mock;
  }
  signal?.throwIfAborted();
  return { ...first, items, token: last.token, mock, remaining: 0 };
}

export function dramaMasterPath(
  projectId: string,
  expectedVersion: number,
  expectedProductionVersion: number,
  format?: "mp4" | "srt",
) {
  const query = new URLSearchParams({
    expectedVersion: String(expectedVersion),
    expectedProductionVersion: String(expectedProductionVersion),
  });
  return `${path(projectId)}/master${format ? "." + format : ""}?${query}`;
}

export function getDramaMaster(
  projectId: string,
  expectedVersion: number,
  expectedProductionVersion: number,
  signal?: AbortSignal,
): Promise<DramaMaster> {
  return readJson(
    dramaMasterPath(projectId, expectedVersion, expectedProductionVersion),
    t("drama.masterUnavailable"),
    signal,
  );
}
