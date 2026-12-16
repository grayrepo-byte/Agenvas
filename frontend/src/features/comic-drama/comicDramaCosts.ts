import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { readJson } from "@/shared/api/client";
import {
  listComicDramaOperations,
  type ComicDramaBudget,
  type ComicDramaDocument,
  type ComicDramaOperation,
  type ComicDramaQuotedMedia,
} from "@/shared/api/comicDrama";
import type { components } from "@/shared/api/schema";
import { t, useLocale } from "@/shared/i18n";
import { quotedPrice } from "./comicDramaMediaBatch";
import { nextOperationCursor } from "./comicDramaOperationHistory";

type Usage = components["schemas"]["UsageEntry"];
type Quote = ComicDramaQuotedMedia["details"];
export const MAX_BUDGETS = 2000;
export const BUDGET_AMOUNT = /^(0|[1-9]\d{0,11})(\.\d{1,6})?$/u;
const CURRENCY = /^[A-Z]{3}$/u;
const PRIORITY = { RESERVATION: 1, RELEASE: 2, SETTLEMENT: 3 } as const;
const MEDIA = new Set(["KEYFRAME", "VIDEO", "DUBBING"]);
const GENERAL = "general";

type Spend = { actual?: bigint; estimated?: bigint; reserved?: bigint; rework?: bigint };
export type CostRow = {
  name: string;
  amounts: Map<string, Spend>;
  tasks: number;
  released: number;
  local: number;
  unknown: number;
  uncertain: number;
  reworks: number;
  reworkUnknown: number;
};

export type DramaCostReport = {
  total: CostRow;
  episodes: Map<string, CostRow>;
  shots: Map<string, Map<string, CostRow>>;
  models: Map<string, CostRow>;
  budgets: ComicDramaBudget[];
};

function row(name: string): CostRow {
  return {
    name,
    amounts: new Map(),
    tasks: 0,
    released: 0,
    local: 0,
    unknown: 0,
    uncertain: 0,
    reworks: 0,
    reworkUnknown: 0,
  };
}

function grouped(rows: Map<string, CostRow>, id: string, name: string) {
  let group = rows.get(id);
  if (!group) {
    group = row(name);
    rows.set(id, group);
  }
  return group;
}

/** The persisted ledger uses NUMERIC(18,6). Never pass financial strings through floating point. */
function micros(text: string | null) {
  if (!text || !BUDGET_AMOUNT.test(text)) return undefined;
  const [whole, fraction = ""] = text.split(".");
  return BigInt(`${whole}${fraction.padEnd(6, "0")}`);
}

export function decimal(amount: bigint) {
  const digits = amount.toString().padStart(7, "0");
  const rest = digits.slice(-6).replace(/0+$/u, "");
  return rest ? `${digits.slice(0, -6)}.${rest}` : digits.slice(0, -6);
}

function exposure(spend?: Spend) {
  return (spend?.actual ?? 0n) + (spend?.estimated ?? 0n) + (spend?.reserved ?? 0n);
}

export function amountsLabel(item: CostRow, field?: keyof Spend) {
  const amounts = Array.from(item.amounts, ([currency, spend]) => {
    const amount = field ? spend[field] : exposure(spend);
    return amount === undefined ? "" : `${decimal(amount)} ${currency}`;
  }).filter(Boolean);
  if (!field && !amounts.length && !item.unknown && (item.local || item.released)) return "0";
  return amounts.join(" + ") || "—";
}

export function costLabel(item?: CostRow) {
  if (!item?.tasks) return "—";
  const amounts = amountsLabel(item);
  if (!item.unknown) return amounts;
  const unknown = t("comicDrama.costUnknownCount", { 0: item.unknown });
  return amounts === "—" ? unknown : `${amounts} · ${unknown}`;
}

function record(group: CostRow, entry: Usage | undefined, rework: boolean, uncertain: boolean) {
  group.tasks++;
  if (rework) group.reworks++;
  if (uncertain) group.uncertain++;
  if (entry?.entryType === "RELEASE") {
    group.released++;
    return;
  }
  const actual = entry?.costStatus === "KNOWN";
  const amount =
    entry && entry.costStatus !== "UNKNOWN" ? micros(actual ? entry.actualCost : entry.estimatedCost) : undefined;
  if (entry?.costSource === "LOCAL_NO_COST" && amount === 0n) {
    group.local++;
    return;
  }
  if (amount === undefined || !entry?.currency || !CURRENCY.test(entry.currency)) {
    group.unknown++;
    if (rework) group.reworkUnknown++;
    return;
  }
  const spend = group.amounts.get(entry.currency) ?? {};
  const category = entry.entryType === "RESERVATION" ? "reserved" : actual ? "actual" : "estimated";
  spend[category] = (spend[category] ?? 0n) + amount;
  if (rework) spend.rework = (spend.rework ?? 0n) + amount;
  group.amounts.set(entry.currency, spend);
}

/** A shared dub is charged once to its first timeline placement, falling back to storyboard order.
 * A split moves existing identities. Deleted or ambiguous targets stay on their original receipt. */
function destinations(document: ComicDramaDocument, report: DramaCostReport, operations: ComicDramaOperation[]) {
  type Link = { episode: string; shot?: string };
  const indexed = new Map<string, Map<string, Link>>();
  // Long scripts can contain many unrecorded lines. Only build a reverse index for billed targets.
  for (const operation of operations) {
    if (!operation.targetId || !MEDIA.has(operation.kind)) continue;
    const key = `${operation.kind === "DUBBING" ? "line" : "shot"}/${operation.targetId}`;
    if (!indexed.has(key)) indexed.set(key, new Map());
  }
  document.episodes.forEach((episode, index) => {
    const id = episode.id;
    const shots = new Map<string, CostRow>();
    report.episodes.set(id, row(`${index + 1}. ${episode.title || t("comicDrama.untitledEpisode")}`));
    report.shots.set(id, shots);
    function indexTarget(type: "shot" | "line", target: string, shot?: string) {
      const key = `${type}/${target}`;
      const locations = indexed.get(key);
      if (locations && !locations.has(id)) locations.set(id, { episode: id, shot });
    }
    const byId = new Map(episode.shots.map(shot => [shot.id, shot]));
    for (const clip of episode.edit?.clips ?? []) {
      byId.get(clip.shotId)?.lineIds.forEach(line => indexTarget("line", line, clip.shotId));
    }
    episode.shots.forEach((shot, position) => {
      shots.set(shot.id, row(`${position + 1}. ${shot.title || t("comicDrama.shot")}`));
      indexTarget("shot", shot.id, shot.id);
      shot.lineIds.forEach(line => indexTarget("line", line, shot.id));
    });
    episode.scenes.forEach(scene => scene.lines.forEach(line => indexTarget("line", line.id)));
  });
  return (op: ComicDramaOperation): Link | undefined => {
    if (!op.targetId || !MEDIA.has(op.kind)) return;
    const locations = indexed.get(`${op.kind === "DUBBING" ? "line" : "shot"}/${op.targetId}`);
    if (!locations) return;
    return locations.get(op.episodeId ?? "") ?? (locations.size === 1 ? locations.values().next().value : undefined);
  };
}

function model(entry?: Usage, fallback?: string | null) {
  const name = entry?.modelId?.trim() || fallback?.trim();
  if (name) return { id: `model/${name}`, name };
  const workflow = entry?.workflowVersion?.trim();
  if (workflow) return { id: `workflow/${workflow}`, name: workflow.replace(/:([a-f0-9]{8})[a-f0-9]{56}$/iu, " · $1") };
  return { id: "missing", name: t("comicDrama.costNoModel") };
}

export function dramaCosts(
  document: ComicDramaDocument,
  operations: ComicDramaOperation[],
  ledger: Usage[],
): DramaCostReport {
  const report: DramaCostReport = {
    total: row(t("comicDrama.costSeries")),
    episodes: new Map(),
    shots: new Map(),
    models: new Map(),
    budgets: document.budgets ?? [],
  };
  const findTarget = destinations(document, report, operations);
  const pending = new Set(operations.map(op => op.taskId));
  const charges = new Map<string, Usage>();
  const models = new Map<string, string>();
  for (const entry of ledger) {
    if (!entry.taskId || !pending.has(entry.taskId)) continue;
    const previous = charges.get(entry.taskId);
    if (!previous || PRIORITY[entry.entryType] > PRIORITY[previous.entryType]) charges.set(entry.taskId, entry);
    if (entry.modelId) models.set(entry.taskId, entry.modelId);
  }

  // Receipts are ordered newest first. An alias or a repeated page must never count as a retry.
  const attempts = new Set<string>();
  const archived = new Map<string, string>();
  const archivedName = (id: string) => {
    if (!archived.has(id)) archived.set(id, t("comicDrama.costPastEpisode", { 0: archived.size + 1 }));
    return archived.get(id)!;
  };
  for (let index = operations.length - 1; index >= 0; index--) {
    const op = operations[index]!;
    if (!pending.delete(op.taskId)) continue;
    const entry = charges.get(op.taskId);
    const target = findTarget(op);
    const id = target?.episode ?? op.episodeId ?? GENERAL;
    const episode =
      report.episodes.get(id) ??
      grouped(report.episodes, id, id === GENERAL ? t("comicDrama.costShared") : archivedName(id));
    const source = model(entry, op.modelId || models.get(op.taskId));
    const groups = [report.total, episode, grouped(report.models, source.id, source.name)];
    // Shared production work and deleted/unbound assets must still reconcile to the episode subtotal.
    const shots = report.shots.get(id) ?? new Map<string, CostRow>();
    report.shots.set(id, shots);
    groups.push((target?.shot && shots.get(target.shot)) || grouped(shots, GENERAL, t("comicDrama.costUnlinked")));
    const key = `${id}/${op.kind}/${op.targetId}`;
    const rework = !!op.targetId && MEDIA.has(op.kind) && attempts.has(key);
    attempts.add(key);
    for (const group of groups) record(group, entry, rework, op.status === "UNKNOWN");
  }
  for (const budget of report.budgets) {
    if (budget.episodeId && !report.episodes.has(budget.episodeId))
      report.episodes.set(budget.episodeId, row(archivedName(budget.episodeId)));
  }
  return report;
}

export function budgetStatus(report: DramaCostReport, budget: ComicDramaBudget, quotes: Quote[] = []) {
  const group = budget.episodeId ? report.episodes.get(budget.episodeId) : report.total;
  const limit = micros(budget.amount);
  if (!group || limit === undefined) return;
  let used = exposure(group.amounts.get(budget.currency));
  let unknown = group.unknown;
  for (const detail of quotes) {
    const cost = quotedPrice(detail);
    if (!cost) unknown++;
    else if (cost.unit === budget.currency) used += cost.micros;
  }
  const state =
    used > limit
      ? "exceeded"
      : used >= limit
        ? "reached"
        : used * 5n >= limit * 4n
          ? "near"
          : unknown
            ? "incomplete"
            : "ok";
  return { group, used, limit, state, unknown } as const;
}

async function readCosts(projectId: string, signal?: AbortSignal, receipts?: ComicDramaOperation[]) {
  const operations = receipts ?? [];
  if (!receipts) {
    const cursors = new Set<string>();
    let cursor: string | undefined;
    do {
      signal?.throwIfAborted();
      const page = await listComicDramaOperations(projectId, { beforeOperationId: cursor }, signal);
      if (cursor && page.some(item => item.id === cursor)) throw new Error(t("comicDrama.costLoadFailed"));
      operations.push(...page);
      cursor = nextOperationCursor(page);
      if (cursor && cursors.has(cursor)) throw new Error(t("comicDrama.costLoadFailed"));
      if (cursor) cursors.add(cursor);
    } while (cursor);
  }
  signal?.throwIfAborted();
  const ledger = operations.length
    ? await readJson<Usage[]>(
        `/api/v1/projects/${encodeURIComponent(projectId)}/usage`,
        t("comicDrama.costLoadFailed"),
        signal,
      )
    : [];
  return { operations, ledger };
}

export async function loadDramaCosts(
  projectId: string,
  document: ComicDramaDocument,
  signal?: AbortSignal,
  receipts?: ComicDramaOperation[],
) {
  const { operations, ledger } = await readCosts(projectId, signal, receipts);
  return dramaCosts(document, operations, ledger);
}

export function useDramaCosts(projectId: string, document: ComicDramaDocument, enabled = true) {
  const locale = useLocale();
  const query = useQuery({
    queryKey: ["comic-drama-operations", projectId, "costs"],
    queryFn: ({ signal }) => readCosts(projectId, signal),
    enabled,
    retry: false,
    staleTime: 0,
  });
  const data = useMemo(
    () =>
      enabled && !query.error && query.data
        ? dramaCosts(document, query.data.operations, query.data.ledger)
        : undefined,
    [query.data, query.error, document, locale, enabled],
  );
  return { ...query, data, operations: query.data?.operations };
}

export function csvCell(value: string | number) {
  // Quoting by itself does not prevent spreadsheet formulas in user-provided titles or model names.
  const raw = String(value).replace(/\p{Cc}/gu, " ");
  const safe = /^[\s\p{Cf}]*[=+@\-＝＋－＠]/u.test(raw) ? `'${raw}` : raw;
  return `"${safe.replaceAll('"', '""')}"`;
}

/** One row per currency. Counts apply to the complete scope and are included only on its first row. */
export function costReportCsv(report: DramaCostReport) {
  const rows: (string | number)[][] = [
    [
      t("comicDrama.costScope"),
      t("comicDrama.episodes"),
      t("comicDrama.costItem"),
      t("comicDrama.costTasks"),
      t("comicDrama.costReleased"),
      t("comicDrama.costFree"),
      t("comicDrama.costUnknown"),
      t("comicDrama.costUncertain"),
      t("comicDrama.costReworkCount"),
      t("comicDrama.costReworkUnknown"),
      t("settings.capabilities.currency"),
      t("comicDrama.costActual"),
      t("comicDrama.costEstimate"),
      t("comicDrama.costReserved"),
      t("comicDrama.costTotal"),
      t("comicDrama.costRework"),
      t("comicDrama.costBudget"),
    ],
  ];
  function add(scope: string, item: CostRow, episode: string, budgets: ComicDramaBudget[] = []) {
    const currencies = new Set([...item.amounts.keys(), ...budgets.map(budget => budget.currency)]);
    if (!currencies.size) currencies.add("");
    let first = true;
    for (const currency of currencies) {
      const spend = item.amounts.get(currency);
      const counts = first
        ? [item.tasks, item.released, item.local, item.unknown, item.uncertain, item.reworks, item.reworkUnknown]
        : Array<string>(7).fill("");
      rows.push([
        scope,
        episode,
        item.name,
        ...counts,
        currency,
        spend?.actual !== undefined ? decimal(spend.actual) : "",
        spend?.estimated !== undefined ? decimal(spend.estimated) : "",
        spend?.reserved !== undefined ? decimal(spend.reserved) : "",
        spend ? decimal(exposure(spend)) : !item.unknown && (item.local || item.released) ? "0" : "",
        spend?.rework !== undefined ? decimal(spend.rework) : "",
        budgets.find(b => b.currency === currency)?.amount ?? "",
      ]);
      first = false;
    }
  }
  add(
    t("comicDrama.costSeries"),
    report.total,
    "",
    report.budgets.filter(item => !item.episodeId),
  );
  report.episodes.forEach((episode, id) => {
    add(
      t("comicDrama.costEpisode"),
      episode,
      episode.name,
      report.budgets.filter(item => item.episodeId === id),
    );
    report.shots.get(id)?.forEach(shot => add(t("comicDrama.shot"), shot, episode.name));
  });
  report.models.forEach(item => add(t("comicDrama.costModel"), item, ""));
  return "\uFEFF" + rows.map(cells => cells.map(csvCell).join(",")).join("\r\n") + "\r\n";
}
