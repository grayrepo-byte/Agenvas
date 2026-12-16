import { useState } from "react";
import type { ComicDramaDocument } from "@/shared/api/comicDrama";
import { t } from "@/shared/i18n";
import { Select } from "@/shared/ui/Select";
import { Button } from "@/shared/ui/primitives/button";
import { CaretLeft, CaretRight, FilmSlate } from "@/shared/ui/icons";
import { episodeCode } from "./comicDramaDeliveryStatus";

const FOLLOW = "follow";
const ALL = "all";
// The review window is independent of server quote pages and of the approval boundary.
const TASKS_PER_PAGE = 48;
type Item = {
  episodeId: string;
  operationId?: string | null;
  resultVersionId?: string | null;
  problem?: string | null;
};

/** Filtering only affects inspection. The full quote remains visible in the total and the
 * confirmation action. While working, follow the earliest unfinished episode unless pinned. */
export function useBatchView<T extends Item>(document: ComicDramaDocument, items: T[], live = false) {
  const [requested, choose] = useState(live ? FOLLOW : ALL);
  const [manual, setManual] = useState<{ group: string; index: number }>();
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const group = groups.get(item.episodeId) ?? [];
    group.push(item);
    groups.set(item.episodeId, group);
  }
  if (groups.size < 2 && items.length <= TASKS_PER_PAGE) return { visible: items, filtered: items, picker: null };
  const choices = document.episodes.flatMap((ep, index) => {
    const jobs = groups.get(ep.id);
    if (!jobs) return [];
    const code = episodeCode(index + 1);
    const done = jobs.filter(job => job.resultVersionId).length;
    const count = live ? `${done}/${jobs.length}` : t("drama.tasks", { count: jobs.length });
    return [{ id: ep.id, code, label: `${code} · ${ep.title} · ${count}` }];
  });
  const selection = requested === FOLLOW || groups.has(requested) ? requested : ALL;
  const active =
    items.find(item => item.operationId && !item.resultVersionId && !item.problem) ??
    items.find(item => !item.resultVersionId && !item.problem) ??
    items.at(-1);
  const focus = selection === FOLLOW ? active?.episodeId : selection;
  const filtered = (focus && groups.get(focus)) || items;
  const pages = Math.ceil(filtered.length / TASKS_PER_PAGE);
  const group = selection === FOLLOW ? FOLLOW + "/" + focus : selection;
  const auto = selection === FOLLOW && active ? Math.max(0, Math.floor(filtered.indexOf(active) / TASKS_PER_PAGE)) : 0;
  const index = Math.min(pages - 1, manual?.group === group ? manual.index : auto);
  const start = index * TASKS_PER_PAGE;
  const visible = filtered.slice(start, start + TASKS_PER_PAGE);
  const move = (next: number) => setManual({ group, index: next });
  const range = (page: number) =>
    t("drama.batchRange", {
      from: page * TASKS_PER_PAGE + 1,
      to: Math.min((page + 1) * TASKS_PER_PAGE, filtered.length),
      total: filtered.length,
    });
  const code = choices.find(item => item.id === active?.episodeId)?.code ?? "";
  return {
    visible,
    filtered,
    picker: (
      <div className="drama-batch-view">
        <Select
          icon={<FilmSlate aria-hidden />}
          density="compact"
          aria-label={t("drama.batchView")}
          value={selection}
          onChange={event => {
            choose(event.target.value);
            setManual(undefined);
          }}
        >
          {live ? <option value={FOLLOW}>{t("drama.followJobs", { episode: code })}</option> : null}
          <option value={ALL}>{t("drama.batchAll")}</option>
          {choices.map(option => (
            <option key={option.id} value={option.id}>
              {option.label}
            </option>
          ))}
        </Select>
        <span>
          {live
            ? t("drama.liveNote")
            : selection === ALL
              ? t("drama.tasks", { count: items.length })
              : t("drama.filterNotice", { count: items.length })}
        </span>
        {pages > 1 ? (
          <div className="drama-batch-pages">
            <Button
              type="button"
              variant="outline"
              size="icon-sm"
              disabled={index === 0}
              aria-label={t("drama.batchPrevious")}
              onClick={() => move(index - 1)}
            >
              <CaretLeft aria-hidden />
            </Button>
            <Select
              aria-label={t("drama.batchSegment")}
              density="compact"
              value={String(index)}
              onChange={event => move(Number(event.target.value))}
            >
              {Array.from({ length: pages }, (_, page) => (
                <option key={page} value={String(page)}>
                  {range(page)}
                </option>
              ))}
            </Select>
            <Button
              type="button"
              variant="outline"
              size="icon-sm"
              disabled={index + 1 >= pages}
              aria-label={t("drama.batchNext")}
              onClick={() => move(index + 1)}
            >
              <CaretRight aria-hidden />
            </Button>
          </div>
        ) : null}
      </div>
    ),
  };
}
