import { useContext, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { useQuery } from "@tanstack/react-query";
import { assetThumbnailUrl } from "@/shared/api/client";
import type { ComicDramaEpisode } from "@/shared/api/comicDrama";
import { t } from "@/shared/i18n";
import { readContentText } from "@/shared/media/artifactContent";
import { Scissors, WarningCircle, CheckCircle, CaretRight } from "@/shared/ui/icons";
import { MediaThumbnail } from "@/shared/ui/MediaThumbnail";
import { Button } from "@/shared/ui/primitives/button";
import { deliveryArchiveOptions, type CompletedExport } from "./comicDramaDeliveryStatus";
import { ComicDramaReadOnly } from "./comicDramaReadOnly";
import type { ResolveDramaResource } from "./ComicDramaScript";
import { filmChapters, filmTime, followPlayback } from "./filmChapters";

export function DramaFilmReview({
  ownerId,
  projectId,
  output,
  episode,
  video,
  resolve,
  onEdit,
}: {
  ownerId: string;
  projectId: string;
  output: CompletedExport;
  episode: ComicDramaEpisode;
  video: RefObject<HTMLVideoElement | null>;
  resolve: ResolveDramaResource;
  onEdit: (shotId: string) => void;
}) {
  const readOnly = useContext(ComicDramaReadOnly);
  const { data: archive } = useQuery(
    deliveryArchiveOptions(ownerId, projectId, output.taskId, output.resultVersionId, output.resultAssetId),
  );
  const chapters = useMemo(() => filmChapters(episode, archive?.shots ?? []), [episode, archive]);
  const cues = archive?.cues;
  const strip = useRef<HTMLDivElement>(null);
  const transcript = useRef<HTMLDivElement>(null);
  const [index, setIndex] = useState(0);
  const [cueIndex, setCueIndex] = useState(-1);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const player = video.current;
    if (!player) return;
    const sync = () => {
      const ms = Math.round(player.currentTime * 1000);
      setReady(!player.error && player.readyState >= 1);
      setIndex(chapters.findLastIndex(marker => marker.startMs <= ms));
      setCueIndex(cues?.findIndex(cue => cue.startMs <= ms && ms < cue.endMs) ?? -1);
    };
    sync();
    const events = ["timeupdate", "seeking", "loadedmetadata", "error", "emptied"];
    for (const name of events) player.addEventListener(name, sync);
    return () => {
      for (const name of events) player.removeEventListener(name, sync);
    };
  }, [chapters, cues, video]);
  useEffect(() => {
    const list = strip.current;
    if (!list) return;
    const reveal = () => followPlayback(list, true);
    reveal();
    const observer = new ResizeObserver(reveal);
    observer.observe(list);
    return () => observer.disconnect();
  }, [index, chapters]);
  useEffect(() => followPlayback(transcript.current), [cueIndex, cues]);
  const active = chapters[index];
  const flagged = chapters.flatMap((marker, i) => {
    const alert = marker.review;
    if (!alert || alert.status === "CLEAR") return [];
    return [{ ...alert, at: marker.startMs + alert.startMs, shotId: marker.shotId, index: i }];
  });
  const checked = chapters.length > 0 && chapters.every(item => item.review);
  if (!chapters.length && !cues?.length) return null;

  function seek(ms: number, durationMs: number) {
    const player = video.current;
    if (!player || player.error || player.readyState < 1) return;
    // Seek just inside the new frame, including when the recorded offset was rounded down.
    player.currentTime = (ms + Math.min(20, durationMs / 2)) / 1000;
    const bounds = player.getBoundingClientRect();
    if (bounds.bottom <= 0 || bounds.top >= window.innerHeight) player.scrollIntoView({ block: "nearest" });
  }

  return (
    <div className="drama-film-review">
      {active ? (
        <div className="drama-review-heading">
          <span>{t("video.presets.shotNumber", { count: String(index + 1).padStart(2, "0") })}</span>
          <strong title={active.title}>{active.title}</strong>
          {!readOnly ? (
            <Button size="sm" variant="ghost" onClick={() => onEdit(active.shotId)}>
              <Scissors aria-hidden />
              {t("drama.reviewEdit")}
            </Button>
          ) : null}
        </div>
      ) : null}
      {chapters.length ? (
        <div className="drama-review-strip" ref={strip} role="group" aria-label={t("drama.reviewShots")}>
          {chapters.map((marker, i) => {
            const asset = readContentText(resolve(marker.versionId)?.content, "assetId");
            const label = t("drama.reviewSeek", { number: i + 1, title: marker.title, time: filmTime(marker.startMs) });
            return (
              <Button
                key={marker.shotId}
                size="content"
                variant="ghost"
                aria-current={i === index ? "time" : undefined}
                aria-label={label}
                data-review={marker.review?.status}
                title={label}
                data-active={i === index}
                disabled={!ready}
                onClick={() => seek(marker.startMs, marker.durationMs)}
              >
                <MediaThumbnail
                  kind={marker.kind === "VIDEO" ? "video" : "image"}
                  src={asset ? assetThumbnailUrl(projectId, asset) : null}
                  loading="lazy"
                />
                {marker.review && marker.review.status !== "CLEAR" ? (
                  <WarningCircle weight="fill" className="drama-review-mark" aria-hidden />
                ) : null}
                <span>{filmTime(marker.startMs)}</span>
              </Button>
            );
          })}
        </div>
      ) : null}
      {flagged.length ? (
        <section className="drama-picture-alerts" aria-label={t("drama.pictureFlags", { count: flagged.length })}>
          <div>
            <WarningCircle aria-hidden />
            <strong>{t("drama.pictureFlags", { count: flagged.length })}</strong>
          </div>
          <div className="drama-flag-list">
            {flagged.map(issue => (
              <Button
                key={issue.shotId}
                variant="ghost"
                size="content"
                disabled={!ready}
                onClick={() => seek(issue.at, issue.endMs - issue.startMs)}
              >
                <time>{filmTime(issue.at)}</time>
                <span>
                  {t("video.presets.shotNumber", { count: String(issue.index + 1).padStart(2, "0") })} ·{" "}
                  {t(issue.status === "BLACK" ? "drama.blackPicture" : "drama.stillPicture")}
                </span>
                <CaretRight aria-hidden />
              </Button>
            ))}
          </div>
          <p>{t("drama.pictureNote")}</p>
        </section>
      ) : checked ? (
        <div className="drama-picture-clear">
          <CheckCircle aria-hidden />
          {t("drama.pictureChecked", { count: chapters.length })}
        </div>
      ) : null}
      {cues?.length ? (
        <div className="drama-review-cues" ref={transcript} role="group" aria-label={t("drama.reviewCues")}>
          {cues.map((cue, i) => (
            <Button
              key={i}
              size="content"
              variant="ghost"
              aria-current={i === cueIndex ? "time" : undefined}
              data-active={i === cueIndex}
              disabled={!ready}
              onClick={() => seek(cue.startMs, cue.endMs - cue.startMs)}
            >
              <span>{filmTime(cue.startMs)}</span>
              <span>{cue.text}</span>
            </Button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
