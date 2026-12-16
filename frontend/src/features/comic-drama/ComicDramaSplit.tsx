import { useMemo, useState } from "react";
import type { VideoCompositionCapabilities } from "@/shared/api/client";
import type { ComicDramaEpisode } from "@/shared/api/comicDrama";
import { formatNumber, t, useLocale } from "@/shared/i18n";
import { Button } from "@/shared/ui/primitives/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/shared/ui/primitives/dialog";
import { Input } from "@/shared/ui/primitives/input";
import { Notice } from "@/shared/ui/PagePrimitives";
import { DramaField } from "./ComicDramaControls";
import { applySplit, planSplit } from "./comicDramaSplitPlan";

export function ComicDramaSplit({
  episode,
  limits,
  episodeCount,
  narrationVoice,
  disabled,
  onApply,
}: {
  episode: ComicDramaEpisode;
  limits: VideoCompositionCapabilities;
  episodeCount: number;
  narrationVoice: string;
  disabled: boolean;
  onApply: (episodes: ComicDramaEpisode[]) => void;
}) {
  const locale = useLocale();
  const [open, setOpen] = useState(false);
  const [maximum, setMaximum] = useState("");
  const plan = useMemo(
    () => (open ? planSplit(episode, limits, episodeCount, Number(maximum), narrationVoice) : null),
    [open, episode, limits, episodeCount, maximum, narrationVoice, locale],
  );
  return (
    <div className="comic-drama-actions">
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={disabled}
        onClick={() => {
          setMaximum(String(Math.min(limits.maxShots, episode.shots.length - 1)));
          setOpen(true);
        }}
      >
        {t("comicDrama.splitTitle")}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="app-page comic-drama-dialog">
          <DialogHeader>
            <DialogTitle>{t("comicDrama.splitTitle")}</DialogTitle>
            <DialogDescription>{t("comicDrama.splitExplain", { 0: limits.maxShots })}</DialogDescription>
          </DialogHeader>
          <DramaField label={t("comicDrama.splitMaximum")}>
            {id => (
              <Input
                id={id}
                type="number"
                min={1}
                max={limits.maxShots}
                step={1}
                value={maximum}
                onChange={event => setMaximum(event.target.value)}
              />
            )}
          </DramaField>
          {plan?.error ? <Notice tone="warning">{plan.error}</Notice> : null}
          {plan?.parts && plan.parts.length < 2 ? <Notice>{t("comicDrama.splitFits")}</Notice> : null}
          {plan?.parts && plan.parts.length > 1 ? (
            <>
              <ol className="comic-drama-resources">
                {plan.parts.map(part => (
                  <li key={part.start}>
                    <strong>{part.episode.title}</strong>
                    <div className="ui-muted">
                      {t("comicDrama.splitPart", {
                        0: part.start + 1,
                        1: part.end,
                        2: formatNumber(part.durationMs / 1000),
                      })}{" "}
                      ·{" "}
                      {part.episode.scenes
                        .map(scene => scene.title)
                        .filter(Boolean)
                        .join(" / ") || part.episode.shots[0]?.title}
                    </div>
                  </li>
                ))}
              </ol>
              <Notice>{t("comicDrama.splitNotice")}</Notice>
            </>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>
              {t("common.cancel")}
            </Button>
            <Button
              type="button"
              disabled={disabled || !plan?.parts || plan.parts.length < 2}
              onClick={() => {
                if (!plan?.parts || plan.parts.length < 2) return;
                onApply(applySplit(plan.parts));
                setOpen(false);
              }}
            >
              {t("comicDrama.splitApply")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
