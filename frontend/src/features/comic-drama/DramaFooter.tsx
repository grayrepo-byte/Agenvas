import type { ReactNode } from "react";
import type { ComicDramaDocument, DramaProduction, DramaStage } from "@/shared/api/comicDrama";
import { t } from "@/shared/i18n";
import { ActivityIndicator } from "@/shared/ui/ActivityIndicator";
import { ArrowRight, CheckCircle, Pause, Play, WarningCircle } from "@/shared/ui/icons";
import { Button } from "@/shared/ui/primitives/button";
import { Progress } from "@/shared/ui/primitives/progress";
import { DramaSettingsControls, ModeSelect } from "./DramaSettingsControls";
import type { useDramaQuote } from "./DramaApproval";
import { STAGE_VIEWS, type Section } from "./dramaFlow";
import { STAGE_LABELS } from "./dramaStudio";
import type { useDramaCommands } from "./useDramaCommands";

export function DramaFooter({
  command,
  flow,
  document,
  section,
  target,
  disabled,
  unsaved,
  basisChanged,
  follow,
  batch,
  approvalVisible,
  inspectingOtherEpisode,
  download,
}: {
  command: ReturnType<typeof useDramaCommands>;
  flow: DramaProduction;
  document: ComicDramaDocument;
  section: Section;
  target: DramaStage;
  disabled: boolean;
  unsaved: boolean;
  basisChanged: boolean;
  follow: () => void;
  batch: ReturnType<typeof useDramaQuote>;
  approvalVisible: boolean;
  inspectingOtherEpisode: boolean;
  download?: ReactNode;
}) {
  const { settings, changed, change, controls } = command;
  const running = flow.status === "RUNNING";
  const waiting = flow.status === "AWAITING_APPROVAL" && section === "media";
  const resume = flow.status === "PAUSED" && !basisChanged && !unsaved && !changed;
  const backToQuote = waiting && !approvalVisible;
  const home =
    section === "references" ||
    backToQuote ||
    (flow.status === "AWAITING_APPROVAL" && !waiting && !unsaved && !changed && !basisChanged);
  const completed = flow.status === "COMPLETED" && !unsaved && !basisChanged && !changed && section === "export";
  const refresh = waiting && (changed || unsaved || basisChanged);
  const quote = waiting && !refresh && approvalVisible;
  const quoted = batch.quote.data?.items ?? [];
  const multi = quoted.length > 1;
  const noWork = quote && batch.quote.data?.items.length === 0;
  const noManuscript = !document.episodes.length && !document.chapters.some(chapter => chapter.text.trim());
  const text = running
    ? t("drama.pause")
    : backToQuote
      ? t("drama.seeQuote")
      : home
        ? t("drama.goBackToReview", { stage: t(STAGE_LABELS[flow.stage]) })
        : resume
          ? t("drama.resume")
          : refresh
            ? t("drama.refreshPrice")
            : quote && !noWork
              ? batch.trialTake
                ? t("drama.trialApprove", { count: quoted.length })
                : batch.lookSources.length
                  ? t("drama.lookSelected", { count: batch.lookSources.length })
                  : multi
                    ? t("drama.approveAll", { count: quoted.length })
                    : t("drama.approve")
              : completed
                ? t("drama.redoExport")
                : target === "EXPORT"
                  ? t("drama.exportAll")
                  : flow.status === "BLOCKED" && STAGE_VIEWS[flow.stage] === section
                    ? t("drama.retryStage")
                    : t("drama.next");
  const incomplete =
    target === "SCRIPT"
      ? document.episodes.findIndex(item => !item.scenes.length && !item.shots.length)
      : target === "STORYBOARD"
        ? document.episodes.findIndex(item => !item.shots.length)
        : -1;
  const earlier = (target === "SCRIPT" && section !== "outline") || (target === "STORYBOARD" && section !== "script");
  const reuse =
    (target === "OUTLINE" && document.episodes.length > 0) ||
    ((target === "SCRIPT" || target === "STORYBOARD") && incomplete < 0);
  const unassigned =
    (section === "shots" || section === "script") &&
    document.episodes.some(ep => {
      if (!ep.shots.length) return false;
      const placed = new Set(ep.shots.flatMap(shot => shot.lineIds));
      return ep.scenes.some(scene => scene.lines.some(line => line.text.trim() && !placed.has(line.id)));
    });
  const hint = running
    ? t("drama.background")
    : resume
      ? t("drama.resumeHint")
      : home
        ? t("drama.stageHelp")
        : completed
          ? t("drama.finishHint")
          : noManuscript
            ? t("drama.noDraft")
            : refresh
              ? t(changed ? "drama.newSettings" : "drama.refreshAfterEdit")
              : quote && !noWork
                ? batch.trialTake
                  ? t("drama.trialConfirm")
                  : t("drama.approvalHint")
                : earlier && incomplete >= 0
                  ? t("drama.fillEpisode", { number: incomplete + 1, stage: t(STAGE_LABELS[target]) })
                  : unassigned
                    ? t("drama.placeDialogue")
                    : reuse && settings.mode === "GUIDED"
                      ? t("drama.keptStage", { stage: t(STAGE_LABELS[target]) })
                      : settings.mode === "CONTINUOUS"
                        ? t("drama.automaticHint")
                        : t("drama.reviewHint", { stage: t(STAGE_LABELS[target]) });
  function advance() {
    if (running) controls.mutate({ action: "PAUSE" });
    else if (home) follow();
    else if (resume) controls.mutate({ action: "RESUME" });
    else if (quote && !noWork) {
      if (batch.approvedToken && !unsaved) controls.mutate({ action: "APPROVE", batch });
    } else controls.mutate({ action: "NEXT", stage: refresh ? "MEDIA" : target });
  }
  const unavailable = disabled || (!home && !running && (noManuscript || (quote && (!batch.approvedToken || unsaved))));
  const options = {
    value: settings,
    change,
    disabled: running || disabled || controls.isPending,
  };
  return (
    <footer className="drama-footer" data-running={running}>
      <div className="drama-footer-settings">
        <ModeSelect {...options} />
        <DramaSettingsControls {...options} episodes={!document.episodes.length} timing={!document.episodes.length} />
      </div>
      {download ?? (
        <>
          <div className="drama-footer-summary" role="status">
            {running ? (
              <>
                <ActivityIndicator />
                <span>
                  {flow.stage === "EXPORT" && flow.problem === "DRAMA_SILENT_DIALOGUE"
                    ? t("drama.checkingDialogue")
                    : t("drama.waiting", { stage: t(STAGE_LABELS[flow.stage]) })}
                </span>
                {flow.total ? (
                  <>
                    <Progress
                      aria-label={t("drama.steps")}
                      value={Math.min(100, (100 * flow.completed) / flow.total)}
                    />
                    <span>
                      {flow.completed} / {flow.total}
                    </span>
                  </>
                ) : null}
                {section !== STAGE_VIEWS[flow.stage] || inspectingOtherEpisode ? (
                  <Button variant="link" size="sm" onClick={follow}>
                    {t("drama.returnToStage")}
                  </Button>
                ) : null}
              </>
            ) : (
              <>
                {completed ? (
                  <CheckCircle aria-hidden />
                ) : flow.status === "BLOCKED" ? (
                  <WarningCircle aria-hidden />
                ) : null}
                <span>{hint}</span>
              </>
            )}
          </div>
          <Button
            type="button"
            size="lg"
            variant={running || completed ? "outline" : "default"}
            className="drama-next"
            disabled={unavailable}
            loading={controls.isPending}
            onClick={advance}
          >
            {running ? <Pause weight="fill" aria-hidden /> : resume ? <Play weight="fill" aria-hidden /> : null}
            {text}
            {!running && !resume ? <ArrowRight data-icon="inline-end" weight="bold" aria-hidden /> : null}
          </Button>
        </>
      )}
    </footer>
  );
}
