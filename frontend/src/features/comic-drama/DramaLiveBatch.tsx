import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Notice } from "@/shared/ui/PagePrimitives";
import { readDramaResources } from "./dramaResources";
import { useMediaIndex } from "./dramaMediaIndex";
import { useState } from "react";
import type { ComicDramaDocument, DramaProduction } from "@/shared/api/comicDrama";
import { t } from "@/shared/i18n";
import { ActivityIndicator } from "@/shared/ui/ActivityIndicator";
import { AudioPlayer } from "@/shared/ui/AudioPlayer";
import { CheckCircle, Clock, FilmStrip, ImageSquare, SpeakerHigh, WarningCircle } from "@/shared/ui/icons";
import { Button } from "@/shared/ui/primitives/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/shared/ui/primitives/dialog";
import { useBatchView } from "./DramaBatchView";
import { episodeCode } from "./comicDramaDeliveryStatus";
import { resourceContentUrl } from "./ComicDramaResourcePicker";
import type { ResolveDramaResource } from "./ComicDramaScript";
import { Visual } from "./DramaPreview";

type Receipt = DramaProduction["mediaProgress"][number];
type Item = Receipt & { title: string; caption: string; seconds?: number; framing?: string };
const jobIcons = { DUBBING: SpeakerHigh, VIDEO: FilmStrip, KEYFRAME: ImageSquare };

function State({ item }: { item: Item }) {
  if (item.problem)
    return (
      <span className="drama-live-state" data-state="error">
        <WarningCircle aria-hidden />
        {t("drama.processingFailed")}
      </span>
    );
  if (item.resultVersionId)
    return (
      <span className="drama-live-state" data-state="ready">
        <CheckCircle weight="fill" aria-hidden />
        {t("drama.resultReady")}
      </span>
    );
  if (item.operationId)
    return (
      <span className="drama-live-state" data-state="active">
        <ActivityIndicator />
        {t("drama.making")}
      </span>
    );
  return (
    <span className="drama-live-state">
      <Clock aria-hidden />
      {t("drama.inQueue")}
    </span>
  );
}

function label(done: number, count: number) {
  return t("drama.batchDone", { done, count });
}

/** Display committed receipts as they arrive. Only the server adopts outputs into a document revision. */
export function DramaLiveBatch({
  projectId,
  document,
  progress,
}: {
  projectId: string;
  document: ComicDramaDocument;
  progress: DramaProduction;
}) {
  const [preview, setPreview] = useState<Item>();
  const client = useQueryClient();
  const { batch, index } = useMediaIndex(projectId, progress);
  const view = useBatchView(document, batch, true);
  const visibleIds = [
    ...new Set(
      [...view.visible.map(item => item.resultVersionId), preview?.resultVersionId].filter((id): id is string => !!id),
    ),
  ].sort();
  // Load at most one screen of previews plus an open player. An entire season may have
  // thousands of clips and must never cause thousands of media downloads during a poll.
  const resources = useQuery({
    queryKey: ["drama-live-preview", projectId, progress.basisVersion, visibleIds],
    queryFn: ({ signal }) => readDramaResources(client, projectId, visibleIds, progress.basisVersion, signal),
    enabled: visibleIds.length > 0,
    placeholderData: (previous, query) =>
      query?.queryKey[1] === projectId && query.queryKey[2] === progress.basisVersion ? previous : undefined,
    gcTime: 15_000,
  });
  const resolve: ResolveDramaResource = id => (id ? resources.data?.[id] : undefined);
  const visualGroup = view.filtered.filter(item => item.kind !== "DUBBING");
  const voiceGroup = view.filtered.filter(item => item.kind === "DUBBING");
  const episodes = new Map(document.episodes.map((ep, index) => [ep.id, { ep, code: episodeCode(index + 1) }]));
  const frames: Item[] = [];
  const voices: Item[] = [];
  for (const item of view.visible) {
    const episode = episodes.get(item.episodeId);
    if (!episode) continue;
    const { ep, code } = episode;
    if (item.kind === "DUBBING") {
      const line = ep.scenes.flatMap(scene => scene.lines).find(entry => entry.id === item.targetId);
      voices.push({
        ...item,
        title: line?.text || t("drama.dubbing"),
        caption: code + " · " + (line?.speaker || t("comicDrama.narration")),
      });
    } else {
      const index = ep.shots.findIndex(shot => shot.id === item.targetId);
      const title = ep.shots[index]?.title || t("comicDrama.shot");
      frames.push({
        ...item,
        title,
        seconds: (ep.shots[index]?.durationMs ?? 0) / 1000,
        framing: ep.shots[index]?.framing,
        caption: code + " · " + t("comicDrama.shot") + " " + String(index + 1).padStart(2, "0"),
      });
    }
  }
  const voice = preview?.kind === "DUBBING" && resolve(preview.resultVersionId);
  const src = voice && resourceContentUrl(projectId, voice);
  return (
    <section className="drama-live" aria-label={t("drama.liveBatch")}>
      {index.isError || resources.isError ? (
        <Notice tone="warning">
          {index.isError ? t("drama.indexUnavailable") : t("api.errors.projectResourcesUnavailable")}
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => {
              if (index.isError) void index.refetch();
              if (resources.isError) void resources.refetch();
            }}
          >
            {t("common.retry")}
          </Button>
        </Notice>
      ) : null}
      {view.picker ?? <p>{t("drama.liveNote")}</p>}
      <div className="drama-live-columns" data-paired={frames.length > 0 && voices.length > 0}>
        {frames.length > 0 ? (
          <section>
            <header>
              <h3>
                {visualGroup.every(item => item.kind === "VIDEO")
                  ? t("drama.liveVideos")
                  : visualGroup.every(item => item.kind === "KEYFRAME")
                    ? t("drama.liveFrames")
                    : t("drama.visualJobs")}
              </h3>
              <span>{label(visualGroup.filter(item => item.resultVersionId).length, visualGroup.length)}</span>
            </header>
            <div className="drama-live-frames">
              {frames.map(item => {
                const Icon = jobIcons[item.kind];
                const available = item.resultVersionId && resolve(item.resultVersionId);
                return (
                  <Button
                    key={item.episodeId + ":" + item.targetId}
                    type="button"
                    variant="ghost"
                    size="content"
                    className="drama-live-frame"
                    title={item.title}
                    disabled={!available}
                    onClick={() => setPreview(item)}
                  >
                    <span
                      className="drama-live-art"
                      data-active={!!item.operationId && !item.resultVersionId && !item.problem}
                    >
                      {available ? (
                        <Visual
                          projectId={projectId}
                          versionId={item.resultVersionId}
                          title={item.title}
                          resolve={resolve}
                        />
                      ) : (
                        <Icon weight="duotone" aria-hidden />
                      )}
                      {item.kind === "VIDEO" && item.seconds ? (
                        <time>{t("drama.liveTakeSeconds", { seconds: item.seconds })}</time>
                      ) : null}
                      <State item={item} />
                    </span>
                    <span className="drama-live-title">
                      {item.caption}
                      {item.framing ? " · " + item.framing : ""}
                    </span>
                    <strong>{item.title}</strong>
                  </Button>
                );
              })}
            </div>
          </section>
        ) : null}
        {voices.length > 0 ? (
          <section>
            <header>
              <h3>{t("drama.dubbing")}</h3>
              <span>{label(voiceGroup.filter(item => item.resultVersionId).length, voiceGroup.length)}</span>
            </header>
            <div className="drama-live-voices">
              {voices.map(item => (
                <Button
                  key={item.episodeId + ":" + item.targetId}
                  type="button"
                  variant="ghost"
                  size="content"
                  disabled={!resolve(item.resultVersionId)}
                  className="drama-live-voice"
                  onClick={() => setPreview(item)}
                  title={item.title}
                >
                  <SpeakerHigh aria-hidden weight="duotone" />
                  <span>
                    <span className="drama-live-title">{item.caption}</span>
                    <strong>{item.title}</strong>
                  </span>
                  <State item={item} />
                </Button>
              ))}
            </div>
          </section>
        ) : null}
      </div>
      {preview ? (
        <Dialog
          open
          onOpenChange={value => {
            if (!value) setPreview(undefined);
          }}
        >
          <DialogContent
            className={voice ? "app-page drama-voice-preview" : "app-page drama-lightbox"}
            aria-describedby={undefined}
          >
            <DialogHeader>
              <DialogTitle>{preview.caption}</DialogTitle>
            </DialogHeader>
            {src ? (
              <AudioPlayer src={src} title={preview.title} />
            ) : (
              <Visual
                title={preview.title}
                versionId={preview.resultVersionId}
                projectId={projectId}
                resolve={resolve}
                controls
              />
            )}
          </DialogContent>
        </Dialog>
      ) : null}
    </section>
  );
}
