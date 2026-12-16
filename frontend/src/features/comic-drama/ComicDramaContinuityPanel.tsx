import { useState } from "react";
import { t } from "@/shared/i18n";
import { Button } from "@/shared/ui/primitives/button";
import type { Finding } from "./comicDramaContinuity";
import type { ProductionTarget } from "./comicDramaProgress";

const PAGE_SIZE = 12;

export function ComicDramaContinuityPanel({
  findings = [],
  onOpen,
}: {
  findings?: Finding[];
  onOpen: (episodeId: string, target: ProductionTarget) => void;
}) {
  const [visible, setVisible] = useState(PAGE_SIZE);
  return (
    <section className="comic-drama-stack" aria-label={t("comicDrama.continuityTitle")}>
      <h3>{t("comicDrama.continuityCount", { 0: findings.length })}</h3>
      <small className="ui-muted">{t("comicDrama.continuityHint")}</small>
      {findings.length ? (
        <ol>
          {findings.slice(0, visible).map(({ previous, current, reason, detail }, index) => (
            <li key={index} className="comic-drama-review-row">
              <strong className="comic-drama-row-heading">{reason}</strong>
              <p>{detail}</p>
              <div className="comic-drama-actions">
                {[previous, current].map(point => (
                  <Button
                    key={point.label}
                    type="button"
                    size="sm"
                    variant={point === previous ? "ghost" : "outline"}
                    title={point.title}
                    onClick={() => onOpen(point.episodeId, point.target)}
                  >
                    {t(point === previous ? "comicDrama.continuityPrevious" : "comicDrama.continuityCurrent", {
                      0: point.label,
                    })}
                  </Button>
                ))}
              </div>
            </li>
          ))}
        </ol>
      ) : null}
      {findings.length > visible ? (
        <Button type="button" variant="outline" size="sm" onClick={() => setVisible(visible + PAGE_SIZE)}>
          {t("resources.loadMore")}
        </Button>
      ) : null}
    </section>
  );
}
