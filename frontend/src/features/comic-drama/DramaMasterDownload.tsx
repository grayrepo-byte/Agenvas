import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { dramaMasterPath, getDramaMaster, type DramaProduction } from "@/shared/api/comicDrama";
import { formatNumber, t } from "@/shared/i18n";
import { Dialog } from "@/shared/ui/Dialog";
import { DownloadSimple, FilmStrip, WarningCircle } from "@/shared/ui/icons";
import { LoadingState } from "@/shared/ui/LoadingState";
import { Notice } from "@/shared/ui/PagePrimitives";
import { Button } from "@/shared/ui/primitives/button";
import { episodeCode } from "./comicDramaDeliveryStatus";
import { filmTime } from "./filmChapters";

function size(bytes: number) {
  const unit = bytes >= 1024 ** 3 ? "GiB" : "MiB";
  const value = bytes / (unit === "GiB" ? 1024 ** 3 : 1024 ** 2);
  return `${formatNumber(Math.ceil(value * 10) / 10)} ${unit}`;
}

export function DramaMasterDownload({
  projectId,
  production,
  disabled,
  onReview,
}: {
  projectId: string;
  production: DramaProduction;
  onReview?: (episodeId: string) => void;
  disabled: boolean;
}) {
  const [open, setOpen] = useState(false);
  const { basisVersion, version, settings } = production;
  const manifest = useQuery({
    queryKey: ["drama-master", projectId, basisVersion, version],
    queryFn: ({ signal }) => getDramaMaster(projectId, basisVersion, version, signal),
    enabled: open && !disabled,
    retry: false,
    refetchOnWindowFocus: false,
  });
  const data = manifest.data;
  const link = (format: "mp4" | "srt") => dramaMasterPath(projectId, basisVersion, version, format);
  return (
    <>
      <Button className="drama-next" size="lg" type="button" disabled={disabled} onClick={() => setOpen(true)}>
        <DownloadSimple aria-hidden weight="bold" />
        {t("drama.downloadMaster")}
      </Button>
      {open ? (
        <Dialog
          title={t("drama.downloadMaster")}
          className="drama-master"
          onClose={() => setOpen(false)}
          onSubmit={event => event.preventDefault()}
          footer={
            <>
              <Button type="button" variant="outline" onClick={() => setOpen(false)}>
                {t("common.close")}
              </Button>
              {data && !manifest.error && !disabled && !manifest.isFetching ? (
                <>
                  {data.captionCount ? (
                    <Button asChild variant="outline">
                      <a href={link("srt")} download target="_blank" rel="noopener noreferrer">
                        {t("drama.wholeSubtitles")}
                      </a>
                    </Button>
                  ) : null}
                  {/* Use the browser's native download stream. Do not buffer a multi-hour film in JavaScript. */}
                  {data.movieStatus === "READY" ? (
                    <Button asChild>
                      <a href={link("mp4")} download target="_blank" rel="noopener noreferrer">
                        <DownloadSimple aria-hidden />
                        {t("drama.downloadMp4")}
                      </a>
                    </Button>
                  ) : (
                    <Button type="button" onClick={() => void manifest.refetch()}>
                      {t("common.retry")}
                    </Button>
                  )}
                </>
              ) : null}
            </>
          }
        >
          {manifest.error ? (
            <Notice tone="danger">
              {manifest.error.message}
              <Button type="button" size="sm" variant="outline" onClick={() => void manifest.refetch()}>
                {t("common.retry")}
              </Button>
            </Notice>
          ) : manifest.isFetching || disabled || !data ? (
            <LoadingState label={t("drama.preparingMaster")} />
          ) : (
            <div className="drama-master-info">
              <div>
                <FilmStrip aria-hidden />
                <strong>{filmTime(data.durationMs)}</strong>
                <span>{settings.resolution}</span>
                <span>{settings.aspectRatio}</span>
                <span>{t("drama.masterApprox", { size: size(data.sourceBytes) })}</span>
              </div>
              <p>{t("drama.masterDetail", { count: data.chapters.length })}</p>
              {data.movieStatus !== "READY" ? (
                <Notice tone="warning">
                  {t(
                    data.movieStatus === "BUSY"
                      ? "drama.masterBusy"
                      : data.movieStatus === "INSUFFICIENT_SPACE"
                        ? "drama.masterFull"
                        : "drama.masterStorage",
                  )}
                </Notice>
              ) : null}
              <ol aria-label={t("drama.chapters")}>
                {data.chapters.map((part, index) => (
                  <li key={part.episodeId}>
                    <span>{episodeCode(index + 1)}</span>
                    <strong>{part.title || t("drama.episode", { number: index + 1 })}</strong>
                    <time>{filmTime(part.startMs)}</time>
                    {part.pictureAlerts && part.pictureAlerts > 0 ? (
                      <div className="drama-master-flag">
                        <WarningCircle aria-hidden />
                        {onReview ? (
                          <Button
                            size="content"
                            type="button"
                            variant="ghost"
                            onClick={() => {
                              setOpen(false);
                              onReview(part.episodeId);
                            }}
                          >
                            {t("drama.pictureFlags", { count: part.pictureAlerts })}
                          </Button>
                        ) : (
                          t("drama.pictureFlags", { count: part.pictureAlerts })
                        )}
                      </div>
                    ) : null}
                  </li>
                ))}
              </ol>
            </div>
          )}
        </Dialog>
      ) : null}
    </>
  );
}
