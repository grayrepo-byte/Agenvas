import { useContext, useState } from "react";
import type { ComicDramaBudget, ComicDramaDocument, ComicDramaQuotedMedia } from "@/shared/api/comicDrama";
import { t } from "@/shared/i18n";
import { LoadingState } from "@/shared/ui/LoadingState";
import { Notice, StatusBadge, SummaryStrip } from "@/shared/ui/PagePrimitives";
import { Select } from "@/shared/ui/Select";
import { Button } from "@/shared/ui/primitives/button";
import { FieldGroup } from "@/shared/ui/primitives/field";
import { Input } from "@/shared/ui/primitives/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/shared/ui/primitives/table";
import { DramaField } from "./ComicDramaControls";
import { ComicDramaReadOnly } from "./comicDramaReadOnly";
import type { DramaUpdate } from "./comicDramaDraft";
import {
  BUDGET_AMOUNT,
  MAX_BUDGETS,
  amountsLabel,
  budgetStatus,
  costLabel,
  costReportCsv,
  decimal,
  useDramaCosts,
  type CostRow,
  type DramaCostReport,
} from "./comicDramaCosts";
import "./ComicDramaCosts.css";

type Props = {
  document: ComicDramaDocument;
  onUpdate: (update: DramaUpdate) => void;
};
type Quote = ComicDramaQuotedMedia["details"];
type Query = ReturnType<typeof useDramaCosts>;

const STATE = {
  exceeded: "comicDrama.costExceeded",
  reached: "comicDrama.costReached",
  near: "comicDrama.costNear",
  ok: "comicDrama.costWithin",
  incomplete: "comicDrama.costIncomplete",
} as const;

function ReportError({ query }: { query: Query }) {
  return (
    <Notice tone="warning" title={t("comicDrama.costLoadFailed")}>
      <p>{query.error?.message}</p>
      <Button
        size="sm"
        type="button"
        variant="outline"
        disabled={query.isFetching}
        onClick={() => void query.refetch()}
      >
        {t("common.retryRead")}
      </Button>
    </Notice>
  );
}

function BudgetLine({
  report,
  budget,
  quotes,
  onRemove,
}: {
  report: DramaCostReport;
  budget: ComicDramaBudget;
  quotes?: Quote[];
  onRemove?: () => void;
}) {
  const status = budgetStatus(report, budget, quotes);
  if (!status) return null;
  const { group, used, limit, state, unknown } = status;
  const tone = state === "ok" ? "neutral" : state === "near" || state === "incomplete" ? "warning" : "danger";
  return (
    <div className="comic-drama-actions">
      <span className="min-w-0 wrap-anywhere">{group.name}</span>
      <strong>
        {decimal(used)} / {decimal(limit)} {budget.currency}
      </strong>
      <StatusBadge tone={tone}>{t(STATE[state])}</StatusBadge>
      {unknown ? <span>{t("comicDrama.costUnknownCount", { 0: unknown })}</span> : null}
      {onRemove ? (
        <Button
          size="sm"
          type="button"
          variant="ghost"
          aria-label={t("comicDrama.costRemoveNamed", { 0: group.name, 1: budget.currency })}
          onClick={onRemove}
        >
          {t("comicDrama.costRemove")}
        </Button>
      ) : null}
    </div>
  );
}

/** Refresh the ledger at confirmation time only when this quote has an applicable budget. */
export function ComicDramaBudgetWarning({
  projectId,
  document,
  episodeId,
  details,
}: {
  projectId: string;
  document: ComicDramaDocument;
  episodeId: string;
  details: Quote[];
}) {
  const budgets = document.budgets?.filter(b => !b.episodeId || b.episodeId === episodeId) ?? [];
  const show = !!budgets.length && !!details.length;
  const query = useDramaCosts(projectId, document, show);
  if (!show) return null;
  if (query.error) return <ReportError query={query} />;
  const report = query.data;
  if (!report || query.isFetching) return <LoadingState compact label={t("comicDrama.costLoading")} />;
  const over = budgets.some(b => budgetStatus(report, b, details)?.state !== "ok");
  return (
    <Notice tone={over ? "warning" : "info"} title={t("comicDrama.costAfterQuote")}>
      {budgets.map(budget => (
        <BudgetLine key={budgetKey(budget)} budget={budget} report={report} quotes={details} />
      ))}
      <small>{t("comicDrama.costBudgetHint")}</small>
    </Notice>
  );
}

function budgetKey(budget: Pick<ComicDramaBudget, "currency" | "episodeId">) {
  return `${budget.episodeId ?? ""}/${budget.currency}`;
}

function BudgetEditor({ report, document, onUpdate }: Props & { report: DramaCostReport }) {
  const readOnly = useContext(ComicDramaReadOnly);
  const [episodeId, setEpisodeId] = useState<string | null>(null);
  const [currency, setCurrency] = useState("CNY");
  const [amount, setAmount] = useState<string>();
  const active = document.episodes.some(item => item.id === episodeId) ? episodeId : null;
  const current = { episodeId: active, currency };
  const existing = report.budgets.find(b => budgetKey(b) === budgetKey(current));
  const limit = report.budgets.length >= MAX_BUDGETS && !existing;
  const value = amount ?? existing?.amount ?? "";
  const valid = BUDGET_AMOUNT.test(value);
  const currencies = new Set(["CNY", "USD", ...report.total.amounts.keys(), ...report.budgets.map(b => b.currency)]);
  function update(target: ComicDramaBudget, remove = false) {
    if (readOnly) return;
    onUpdate(previous => {
      const budgets = (previous.budgets ?? []).filter(b => budgetKey(b) !== budgetKey(target));
      if (!remove) budgets.push(target);
      return { ...previous, budgets };
    });
    setAmount(undefined);
  }
  if (readOnly && !report.budgets.length) return null;
  return (
    <section className="comic-drama-stack" aria-label={t("comicDrama.costBudget")}>
      <h3>{t("comicDrama.costBudget")}</h3>
      {report.budgets.length ? (
        <div className="comic-cost-budgets">
          {report.budgets.map(b => (
            <BudgetLine
              key={budgetKey(b)}
              budget={b}
              report={report}
              onRemove={readOnly ? undefined : () => update(b, true)}
            />
          ))}
        </div>
      ) : null}
      {!readOnly ? (
        <>
          <FieldGroup className="comic-cost-fields">
            <DramaField label={t("comicDrama.costBudgetScope")}>
              {id => (
                <Select
                  id={id}
                  value={active ?? ""}
                  onChange={event => {
                    setEpisodeId(event.target.value || null);
                    setAmount(undefined);
                  }}
                >
                  <option value="">{t("comicDrama.costSeries")}</option>
                  {document.episodes.map(item => (
                    <option key={item.id} value={item.id}>
                      {report.episodes.get(item.id)?.name}
                    </option>
                  ))}
                </Select>
              )}
            </DramaField>
            <DramaField label={t("settings.capabilities.currency")}>
              {id => (
                <Select
                  id={id}
                  value={currency}
                  onChange={event => {
                    setCurrency(event.target.value);
                    setAmount(undefined);
                  }}
                >
                  {Array.from(currencies, code => (
                    <option key={code} value={code}>
                      {code}
                    </option>
                  ))}
                </Select>
              )}
            </DramaField>
            <DramaField label={t("comicDrama.costAmount")}>
              {id => (
                <Input
                  id={id}
                  inputMode="decimal"
                  value={value}
                  aria-invalid={!!value && !valid}
                  onChange={event => setAmount(event.target.value.trim().replace(",", "."))}
                />
              )}
            </DramaField>
            <Button
              type="button"
              variant="outline"
              disabled={!valid || limit || value === existing?.amount}
              onClick={() => update({ ...current, amount: value })}
            >
              {t(existing ? "comicDrama.costUpdateBudget" : "comicDrama.costAddBudget")}
            </Button>
          </FieldGroup>
          {value && !valid ? <Notice tone="warning">{t("comicDrama.costInvalid")}</Notice> : null}
          {limit ? <Notice tone="warning">{t("comicDrama.costLimit", { 0: MAX_BUDGETS })}</Notice> : null}
        </>
      ) : null}
      <small className="ui-muted">{t("comicDrama.costBudgetHint")}</small>
    </section>
  );
}

function CostBreakdown({ report }: { report: DramaCostReport }) {
  const [mode, setMode] = useState("episodes");
  const [episodeId, setEpisodeId] = useState("");
  const selected = report.episodes.has(episodeId) ? episodeId : report.episodes.keys().next().value;
  const options = [
    { id: "episodes", label: t("comicDrama.costEpisode"), rows: report.episodes },
    { id: "shots", label: t("comicDrama.shot"), rows: selected ? report.shots.get(selected) : undefined },
    { id: "models", label: t("comicDrama.costModel"), rows: report.models },
  ];
  const active = options.find(item => item.id === mode);
  return (
    <section className="comic-drama-stack" aria-label={t("comicDrama.costBreakdown")}>
      <div className="comic-drama-actions">
        <Select aria-label={t("comicDrama.costBreakdown")} value={mode} onChange={event => setMode(event.target.value)}>
          {options.map(item => (
            <option value={item.id} key={item.id}>
              {item.label}
            </option>
          ))}
        </Select>
        {mode === "shots" && selected ? (
          <Select
            aria-label={t("comicDrama.costChooseEpisode")}
            value={selected}
            onChange={event => setEpisodeId(event.target.value)}
          >
            {Array.from(report.episodes, ([key, item]) => (
              <option key={key} value={key}>
                {item.name}
              </option>
            ))}
          </Select>
        ) : null}
      </div>
      {active?.rows?.size ? (
        <Table aria-label={active.label}>
          <TableHeader>
            <TableRow>
              <TableHead>{active.label}</TableHead>
              <TableHead>{t("comicDrama.costTotal")}</TableHead>
              <TableHead>{t("comicDrama.costTasks")}</TableHead>
              <TableHead>{t("comicDrama.costEstimate")}</TableHead>
              <TableHead>{t("comicDrama.costActual")}</TableHead>
              <TableHead>{t("comicDrama.costReserved")}</TableHead>
              <TableHead>{t("comicDrama.costRework")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {Array.from(active.rows, ([key, item]) => (
              <ReportRow key={key} item={item} />
            ))}
          </TableBody>
        </Table>
      ) : (
        <p className="ui-muted">{t("comicDrama.costEmpty")}</p>
      )}
      <small className="ui-muted">{t("comicDrama.costReworkHint")}</small>
      {mode === "shots" ? <small className="ui-muted">{t("comicDrama.costAllocationHint")}</small> : null}
    </section>
  );
}

function ReportRow({ item }: { item: CostRow }) {
  return (
    <TableRow>
      <TableCell className="max-w-48 whitespace-normal wrap-anywhere">{item.name}</TableCell>
      <TableCell>{costLabel(item)}</TableCell>
      <TableCell>{item.tasks}</TableCell>
      <TableCell>{amountsLabel(item, "estimated")}</TableCell>
      <TableCell>{amountsLabel(item, "actual")}</TableCell>
      <TableCell>{amountsLabel(item, "reserved")}</TableCell>
      <TableCell>
        {item.reworks ? (
          <>
            {t("comicDrama.costAttempts", { 0: item.reworks })} · {amountsLabel(item, "rework")}
            {item.reworkUnknown ? (
              <small className="block">{t("comicDrama.costUnknownCount", { 0: item.reworkUnknown })}</small>
            ) : null}
          </>
        ) : (
          "—"
        )}
      </TableCell>
    </TableRow>
  );
}

function downloadCosts(report: DramaCostReport) {
  const url = URL.createObjectURL(new Blob([costReportCsv(report)], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `${t("comicDrama.costTitle")}.csv`;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 0);
}

export function ComicDramaCosts({ query, document, onUpdate }: Props & { query: Query }) {
  const report = query.data;
  const total = report?.total;
  return (
    <div className="comic-drama-stack comic-costs">
      <div className="comic-drama-row-heading">
        <h3>{t("comicDrama.costTitle")}</h3>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          disabled={query.isFetching}
          onClick={() => void query.refetch()}
        >
          {t("comicDrama.costRefresh")}
        </Button>
        {report ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={query.isFetching || !!query.error}
            onClick={() => downloadCosts(report)}
          >
            {t("comicDrama.costDownload")}
          </Button>
        ) : null}
      </div>
      {query.isFetching ? <LoadingState compact label={t("comicDrama.costLoading")} /> : null}
      {query.error ? <ReportError query={query} /> : null}
      {report && total ? (
        <>
          {total.tasks ? (
            <>
              <SummaryStrip
                items={[
                  {
                    label: t("comicDrama.costTotal"),
                    value: amountsLabel(total),
                    detail: t("comicDrama.costCounts", { 0: total.tasks, 1: total.local, 2: total.released }),
                  },
                  {
                    label: t("comicDrama.costEstimate"),
                    value: amountsLabel(total, "estimated"),
                    detail: t("comicDrama.costActualTotal", { 0: amountsLabel(total, "actual") }),
                  },
                  {
                    label: t("comicDrama.costReserved"),
                    value: amountsLabel(total, "reserved"),
                    detail: t("comicDrama.costReworkTotal", { 0: total.reworks, 1: amountsLabel(total, "rework") }),
                  },
                ]}
              />
              {total.unknown || total.uncertain ? (
                <Notice tone="warning">{t("comicDrama.costPartial", { 0: total.unknown, 1: total.uncertain })}</Notice>
              ) : null}
              <small className="ui-muted">{t("comicDrama.costNote")}</small>
            </>
          ) : (
            <Notice>{t("comicDrama.costEmpty")}</Notice>
          )}
          <BudgetEditor report={report} document={document} onUpdate={onUpdate} />
          {total.tasks ? <CostBreakdown report={report} /> : null}
        </>
      ) : null}
    </div>
  );
}
