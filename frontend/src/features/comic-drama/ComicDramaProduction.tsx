import { useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { ComicDramaDocument } from "@/shared/api/comicDrama";
import { formatNumber, t, useLocale } from "@/shared/i18n";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/shared/ui/primitives/tabs";
import { LoadingState } from "@/shared/ui/LoadingState";
import { Notice, StatusBadge } from "@/shared/ui/PagePrimitives";
import { ArrowRight } from "@/shared/ui/icons";
import { Button } from "@/shared/ui/primitives/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/shared/ui/primitives/dialog";
import { Progress } from "@/shared/ui/primitives/progress";
import { characterQueryOptions } from "../characters/characterQueries";
import { ComicDramaCosts } from "./ComicDramaCostCenter";
import { costLabel, useDramaCosts } from "./comicDramaCosts";
import { ComicDramaDelivery, useDramaDelivery, deliveryLabel } from "./ComicDramaDelivery";
import { checkContinuity } from "./comicDramaContinuity";
import { ComicDramaContinuityPanel } from "./ComicDramaContinuityPanel";
import type { DramaUpdate } from "./comicDramaDraft";
import { episodeProduction, type ProductionTarget } from "./comicDramaProgress";
import { useDramaDeliveryLimits } from "./useDramaDeliveryLimits";

type Report = ReturnType<typeof episodeProduction>;
const ISSUE_PAGE = 20;

function targetControl(target: ProductionTarget) {
  if (target.view === "script" && target.line)
    return document.getElementById(`comic-script-line-${target.line}`)?.querySelector("textarea");
  if (target.view === "shots" && target.line) return document.getElementById(`comic-line-${target.line}`);
  if (target.view === "shots" && target.shot) return document.getElementById(`comic-shot-${target.shot}`);
  if (target.view === "edit" && target.shot)
    return (
      document.getElementById(`comic-clip-title-${target.shot}`) ??
      document.getElementById(`comic-clip-sync-${target.shot}`)
    );
}

function episodeState(report: Report) {
  if (report.budget?.exceeded) return t("comicDrama.progressLimit");
  if (!report.episode.shots.length) return t("comicDrama.boardScript");
  if (report.rework.size) return t("comicDrama.screenRework");
  if (report.pictures < report.episode.shots.length) return t("comicDrama.boardVisual");
  if (report.voiced < report.lines) return t("comicDrama.boardAudio");
  if (report.issues.length) return t("comicDrama.progressPending", { 0: report.issues.length });
  return t("comicDrama.progressCheck");
}

export function ComicDramaProduction({
  projectId,
  projectName,
  onUpdate,
  document,
  episodeId,
  unsaved,
  onOpen,
  onClose,
}: {
  projectId: string;
  projectName: string;
  onUpdate: (update: DramaUpdate) => void;
  document: ComicDramaDocument;
  episodeId: string;
  unsaved: boolean;
  onOpen: (episodeId: string, target: ProductionTarget) => void;
  onClose: () => void;
}) {
  const [selectedId, setSelectedId] = useState(episodeId);
  const destination = useRef<ProductionTarget | null>(null);
  const locale = useLocale();
  const limits = useDramaDeliveryLimits(projectId);
  const costs = useDramaCosts(projectId, document);
  const delivery = useDramaDelivery(projectId, document);
  const characters = useQuery(characterQueryOptions(projectId));
  const continuity = useMemo(
    () => checkContinuity(document, characters.data?.characters ?? []),
    [document, characters.data, locale],
  );
  function navigate(id: string, target: ProductionTarget) {
    destination.current = target;
    onOpen(id, target);
  }
  const reports = useMemo(
    () => document.episodes.map(episode => episodeProduction(episode, document, limits.data)),
    [document, limits.data, locale],
  );
  const active = reports.find(report => report.episode.id === selectedId) ?? reports[0];
  const pending = reports.filter(report => {
    const state = delivery.data?.get(report.episode.id)?.state;
    return (
      report.issues.length ||
      report.budget?.exceeded ||
      state === "OUTDATED" ||
      state === "FAILED" ||
      state === "UNKNOWN"
    );
  }).length;
  return (
    <Dialog
      open
      onOpenChange={open => {
        if (!open) onClose();
      }}
    >
      <DialogContent
        className="app-page comic-drama-dialog comic-production"
        onCloseAutoFocus={event => {
          const target = destination.current;
          if (!target) return;
          const focus =
            targetControl(target) ??
            window.document.querySelector<HTMLElement>('.comic-drama-toolbar [role="tab"][aria-selected="true"]');
          if (focus) {
            event.preventDefault();
            focus.focus({ preventScroll: true });
            focus.scrollIntoView({ block: "center" });
          }
        }}
      >
        <DialogHeader>
          <DialogTitle>{t("comicDrama.progress")}</DialogTitle>
          <DialogDescription>
            {t("comicDrama.progressSummary", { 0: reports.length, 1: pending })}
            {unsaved ? ` · ${t("comicDrama.progressDraft")}` : null}
          </DialogDescription>
        </DialogHeader>
        <ComicDramaDelivery
          projectId={projectId}
          projectName={projectName}
          document={document}
          unsaved={unsaved}
          delivery={delivery}
        />
        <Tabs defaultValue="progress" className="min-w-0">
          <TabsList variant="line" aria-label={t("comicDrama.progress")}>
            <TabsTrigger value="progress">{t("comicDrama.boardTitle")}</TabsTrigger>
            <TabsTrigger value="costs">{t("comicDrama.costTitle")}</TabsTrigger>
          </TabsList>
          <TabsContent value="costs">
            <ComicDramaCosts query={costs} document={document} onUpdate={onUpdate} />
          </TabsContent>
          <TabsContent value="progress" className="comic-drama-stack min-w-0">
            {costs.isPending ? <LoadingState compact label={t("comicDrama.costLoading")} /> : null}
            {costs.error ? (
              <Notice tone="warning">
                {t("comicDrama.costLoadFailed")}{" "}
                <Button variant="outline" size="sm" disabled={costs.isFetching} onClick={() => void costs.refetch()}>
                  {t("common.retryRead")}
                </Button>
              </Notice>
            ) : null}
            {characters.error ? (
              <Notice tone="warning">
                {characters.error.message}{" "}
                <Button variant="outline" size="sm" onClick={() => void characters.refetch()}>
                  {t("common.retryRead")}
                </Button>
              </Notice>
            ) : null}
            {limits.isPending ? <LoadingState compact label={t("video.edit.readingCapabilities")} /> : null}
            {limits.error ? (
              <Notice tone="warning">
                {t("video.edit.capabilitiesFailed")}
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={limits.isFetching}
                  onClick={() => void limits.refetch()}
                >
                  {t("common.retryRead")}
                </Button>
              </Notice>
            ) : null}
            <div className="comic-production-layout">
              <ol className="comic-production-episodes" aria-label={t("comicDrama.episodes")}>
                {reports.map((report, index) => {
                  const { episode } = report;
                  const entry = delivery.data?.get(episode.id);
                  const version = deliveryLabel(entry);
                  const total = episode.shots.length;
                  const selected = active?.episode.id === episode.id;
                  return (
                    <li key={episode.id}>
                      <Button
                        type="button"
                        size="content"
                        variant={selected ? "secondary" : "ghost"}
                        aria-pressed={selected}
                        onClick={() => setSelectedId(episode.id)}
                      >
                        <span className="truncate">
                          {index + 1}. {episode.title || t("comicDrama.untitledEpisode")}
                        </span>
                        <small className="comic-production-state">
                          {entry?.state !== "CURRENT" || report.issues.length || report.budget?.exceeded
                            ? episodeState(report)
                            : null}
                          {version ? <span>{version}</span> : null}
                        </small>
                        <span className="comic-production-row">
                          <span>
                            {t("comicDrama.shots")} <b>{total}</b>
                          </span>
                          <span>
                            {t("comicDrama.boardPictures")} <b>{total ? `${report.pictures}/${total}` : "—"}</b>
                          </span>
                          <span>
                            {t("comicDrama.boardVoices")}{" "}
                            <b>{report.lines ? `${report.voiced}/${report.lines}` : "—"}</b>
                          </span>
                          {!costs.isPending ? (
                            <span>
                              {t("comicDrama.boardCost")} <b>{costLabel(costs.data?.episodes.get(episode.id))}</b>
                            </span>
                          ) : null}
                        </span>
                        {continuity.get(episode.id)?.length ? (
                          <small>{t("comicDrama.continuityCount", { 0: continuity.get(episode.id)!.length })}</small>
                        ) : null}
                      </Button>
                    </li>
                  );
                })}
              </ol>
              {active ? (
                <div className="comic-production-detail comic-drama-stack">
                  <EpisodeDetails
                    key={active.episode.id}
                    report={active}
                    onOpen={target => navigate(active.episode.id, target)}
                  />
                  <ComicDramaContinuityPanel
                    key={active.episode.id + "-continuity"}
                    findings={continuity.get(active.episode.id) ?? []}
                    onOpen={navigate}
                  />
                </div>
              ) : null}
            </div>
          </TabsContent>
        </Tabs>
      </DialogContent>
    </Dialog>
  );
}

function EpisodeDetails({ report, onOpen }: { report: Report; onOpen: (target: ProductionTarget) => void }) {
  const [visible, setVisible] = useState(ISSUE_PAGE);
  const { episode, issues, pictures, lines, voiced, synced, budget } = report;
  const shots = episode.shots.length;
  return (
    <section className="comic-drama-stack">
      <div className="comic-drama-row-heading">
        <h3>{episode.title || t("comicDrama.untitledEpisode")}</h3>
        {budget && shots ? (
          <span className="ui-muted">
            {t("comicDrama.progressTiming", { 0: formatNumber(budget.durationMs / 1000), 1: episode.targetSeconds })}
          </span>
        ) : null}
      </div>
      <div className="comic-production-counts">
        <Metric label={t("comicDrama.progressPictures")} count={pictures} total={shots} />
        <Metric label={t("comicDrama.progressVoices")} count={voiced} total={lines} />
        <Metric label={t("comicDrama.progressClips")} count={synced} total={shots} />
      </div>
      <div className="comic-drama-actions">
        <Button variant="outline" size="sm" type="button" onClick={() => onOpen({ view: "script" })}>
          {t("comicDrama.script")}
        </Button>
        <Button variant="outline" size="sm" type="button" onClick={() => onOpen({ view: "shots" })}>
          {t("comicDrama.shots")}
        </Button>
        <Button variant="outline" size="sm" type="button" onClick={() => onOpen({ view: "edit" })}>
          {t("comicDrama.openEdit")}
          <ArrowRight data-icon="inline-end" aria-hidden />
        </Button>
      </div>
      {report.orderChanged ? <Notice>{t("comicDrama.clipOrderDifference")}</Notice> : null}
      {budget?.exceeded ? (
        <Notice tone="warning" title={t("comicDrama.progressLimit")}>
          {t("comicDrama.progressLimitHint")}
        </Notice>
      ) : null}
      {!issues.length && !budget?.exceeded ? <p className="ui-muted">{t("comicDrama.progressCheckHint")}</p> : null}
      {issues.length ? (
        <ol className="comic-production-issues">
          {issues.slice(0, visible).map(({ reason, label, target }, index) => (
            <li key={index}>
              <Button variant="ghost" size="content" type="button" onClick={() => onOpen(target)}>
                <StatusBadge tone="warning">{reason}</StatusBadge>
                <span className="truncate" title={label}>
                  {label}
                </span>
                <ArrowRight data-icon="inline-end" aria-hidden />
              </Button>
            </li>
          ))}
        </ol>
      ) : null}
      {issues.length > visible ? (
        <Button type="button" variant="outline" size="sm" onClick={() => setVisible(visible + ISSUE_PAGE)}>
          {t("resources.loadMore")}
        </Button>
      ) : null}
    </section>
  );
}

function Metric({ label, count, total }: { label: string; count: number; total: number }) {
  return (
    <div>
      <span>{label}</span>
      <strong>{total ? `${count} / ${total}` : "—"}</strong>
      {total ? <Progress aria-label={label} value={(count / total) * 100} /> : null}
    </div>
  );
}
