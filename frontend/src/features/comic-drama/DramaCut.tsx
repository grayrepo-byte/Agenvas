import { dramaPreviewOptions } from "./dramaPreviewOptions";
import { visualDirection } from "./ComicDramaShots";
import { useContext, useEffect, useRef, useState, type RefObject } from "react";
import { useQuery } from "@tanstack/react-query";
import { assetContentUrl } from "@/shared/api/client";
import type { ComicDramaDocument, ComicDramaEpisode, DramaSettings } from "@/shared/api/comicDrama";
import { t } from "@/shared/i18n";
import { CaretDown, CaretUp, FilmSlate, FilmStrip, MusicNotes, Trash } from "@/shared/ui/icons";
import { ActivityIndicator } from "@/shared/ui/ActivityIndicator";
import { LoadingState } from "@/shared/ui/LoadingState";
import { Notice } from "@/shared/ui/PagePrimitives";
import { Button } from "@/shared/ui/primitives/button";
import { Checkbox } from "@/shared/ui/primitives/checkbox";
import { FieldLabel } from "@/shared/ui/primitives/field";
import { Select } from "@/shared/ui/Select";
import { NumberField } from "./ComicDramaControls";
import { ComicDramaDelivery, deliveryLabel, type useDramaDelivery } from "./ComicDramaDelivery";
import { deliveryArchiveOptions, episodeCode, type CompletedExport } from "./comicDramaDeliveryStatus";
import { moveItem, type DramaEdit, type DramaUpdate } from "./comicDramaDraft";
import { ArchivedExport } from "./ComicDramaEdit";
import { ComicDramaPreview } from "./ComicDramaPreview";
import { ComicDramaReadOnly } from "./comicDramaReadOnly";
import { DramaFilmReview } from "./DramaFilmReview";
import { followPlayback } from "./filmChapters";
import { DramaMusic, MusicVolume, SmartMixSwitch } from "./DramaMusic";
import type { ResolveDramaResource } from "./ComicDramaScript";
import { analyzeDramaComposition, captionTiming, dramaTimeline, EMPTY_EDIT } from "./comicDramaTimeline";
import { Visual } from "./DramaPreview";
import type { UpdateEpisode } from "./DramaWriting";

type EpisodeProps = {
  projectId: string;
  document: ComicDramaDocument;
  episode: ComicDramaEpisode;
};

export function DramaCut({
  projectId,
  document,
  episode,
  update,
  patchDocument,
  resolve,
  shotId,
  onShot,
  openShot,
  resolution,
  aspectRatio,
}: EpisodeProps & {
  update: UpdateEpisode;
  patchDocument: (update: DramaUpdate) => void;
  resolve: ResolveDramaResource;
  shotId?: string;
  onShot: (id: string) => void;
  openShot: (id: string) => void;
  resolution: DramaSettings["resolution"];
  aspectRatio: DramaSettings["aspectRatio"];
}) {
  const readOnly = useContext(ComicDramaReadOnly);
  const edit = episode.edit ?? EMPTY_EDIT;
  const timeline = dramaTimeline(episode);
  const plan = analyzeDramaComposition(
    episode,
    document.narrationVoice,
    visualDirection(document),
    resolution,
    aspectRatio,
  );
  const ready = !!edit.clips.length && !plan.staleClips.length && !plan.missingPictures.length;
  const preview = useQuery(dramaPreviewOptions(projectId, plan.request, ready));
  const schedule = ready ? preview.data : undefined;
  const captions = captionTiming(schedule, plan.orderedLines, edit.captions);
  const patch = (change: (current: DramaEdit) => DramaEdit) =>
    update(current => ({ ...current, edit: change(current.edit ?? EMPTY_EDIT) }));
  const initial = edit.clips.find(clip => clip.shotId === shotId) ?? edit.clips[0];
  const [playhead, setPlayhead] = useState(initial?.shotId);
  const [seek, setSeek] = useState(0);
  const active = timeline.find(item => item.shot.id === playhead);
  const current = active?.clip;
  const rate = current?.speed ?? 1;
  const rates = [...new Set([0.5, 0.75, 0.8, 1, 1.25, 1.5, 2, rate])].sort((a, b) => a - b);
  const tracks = useRef<HTMLDivElement>(null);
  const [choosingMusic, setChoosingMusic] = useState(false);
  const theme = resolve(edit.musicVersionId);
  useEffect(() => followPlayback(tracks.current), [playhead]);
  return (
    <section className="drama-cut">
      <div className="drama-cut-preview">
        <ComicDramaPreview
          key={`${initial?.shotId}:${seek}`}
          projectId={projectId}
          timeline={timeline}
          filmstrip
          edit={edit}
          captions={captions}
          plan={schedule}
          initialShotId={initial?.shotId}
          onCurrentShot={setPlayhead}
          suspendPlayback={choosingMusic}
          resolve={resolve}
          onShot={openShot}
        />
        {current && active ? (
          <div className="drama-cut-detail">
            <div>
              <strong>
                {t("drama.cutClipDetails", {
                  number: String(edit.clips.indexOf(current) + 1).padStart(2, "0"),
                  title: active.shot.title || t("comicDrama.shot"),
                })}
              </strong>
              <span>
                {t("drama.clipSourceTime")} {(current.durationMs / 1000).toFixed(1)}s · {t("drama.clipOutputTime")}{" "}
                {((active.end - active.start) / 1000).toFixed(1)}s
              </span>
            </div>
            <Select
              density="compact"
              aria-label={t("drama.clipSpeed")}
              value={String(rate)}
              disabled={readOnly}
              onChange={event => {
                const speed = Number(event.target.value);
                patch(draft => ({
                  ...draft,
                  clips: draft.clips.map(clip => (clip.shotId === current.shotId ? { ...clip, speed } : clip)),
                }));
              }}
            >
              {rates.map(speed => (
                <option key={speed} value={String(speed)}>
                  {speed}×
                </option>
              ))}
            </Select>
            <Button type="button" variant="outline" size="sm" onClick={() => openShot(current.shotId)}>
              {t("drama.cutOpen")}
            </Button>
          </div>
        ) : null}
        {!ready ? (
          <Notice tone="warning">{t("drama.syncEdit")}</Notice>
        ) : preview.error ? (
          <Notice tone="warning">
            {preview.error.message}
            <Button variant="outline" size="sm" onClick={() => void preview.refetch()}>
              {t("common.retryRead")}
            </Button>
          </Notice>
        ) : preview.isFetching ? (
          <LoadingState compact label={t("video.edit.preparingPreview")} />
        ) : null}
      </div>
      <div className="drama-cut-inspector" ref={tracks}>
        <div className="drama-cut-label">
          <h3>
            <FilmStrip aria-hidden />
            {t("drama.timeLine")}
          </h3>
          <span>{((schedule?.durationMs ?? timeline.at(-1)?.end ?? 0) / 1000).toFixed(1)}s</span>
        </div>
        <ol className="drama-cut-list">
          {edit.clips.map((clip, index) => {
            const shot = episode.shots.find(item => item.id === clip.shotId);
            const title = shot?.title || t("comicDrama.shot");
            return (
              <li className="drama-cut-row" key={clip.shotId} data-active={playhead === clip.shotId}>
                <Button
                  size="content"
                  variant="ghost"
                  aria-pressed={playhead === clip.shotId}
                  onClick={() => {
                    // A second click on the same row should also rewind to its first frame.
                    if (initial?.shotId === clip.shotId) setSeek(last => last + 1);
                    onShot(clip.shotId);
                  }}
                >
                  <span>{String(index + 1).padStart(2, "0")}</span>
                  <Visual projectId={projectId} versionId={clip.versionId} resolve={resolve} title={title} />
                  <strong>
                    {title}
                    {clip.speed && clip.speed !== 1 ? <small>{clip.speed}×</small> : null}
                  </strong>
                </Button>
                <NumberField
                  label={t("drama.seconds")}
                  min={0.1}
                  max={3600}
                  step={0.1}
                  value={clip.durationMs / 1000}
                  onChange={seconds =>
                    patch(current => ({
                      ...current,
                      clips: current.clips.map(item =>
                        item.shotId === clip.shotId ? { ...item, durationMs: Math.round(seconds * 1000) } : item,
                      ),
                    }))
                  }
                />
                <span>s</span>
                <div>
                  {[-1, 1].map(delta => (
                    <Button
                      key={delta}
                      variant="ghost"
                      size="icon-xs"
                      disabled={readOnly || !edit.clips[index + delta]}
                      aria-label={t(delta === -1 ? "comicDrama.moveUp" : "comicDrama.moveDown", { 0: title })}
                      onClick={() => patch(current => ({ ...current, clips: moveItem(current.clips, index, delta) }))}
                    >
                      {delta === -1 ? <CaretUp aria-hidden /> : <CaretDown aria-hidden />}
                    </Button>
                  ))}
                </div>
              </li>
            );
          })}
        </ol>
        <div className="drama-cut-label">
          <h3>
            <MusicNotes aria-hidden />
            <span title={theme?.title}>{theme?.title || t("video.edit.music")}</span>
          </h3>
          <DramaMusic
            projectId={projectId}
            document={document}
            episode={episode}
            patch={patchDocument}
            resolve={resolve}
            disabled={readOnly}
            onOpenChange={setChoosingMusic}
          />
        </div>
        {edit.musicVersionId ? (
          <div className="drama-music-settings">
            <div className="drama-music">
              <MusicVolume
                volume={edit.musicVolume}
                disabled={readOnly}
                change={musicVolume => patch(current => ({ ...current, musicVolume }))}
              />
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={t("drama.removeMusic")}
                title={t("drama.removeMusic")}
                disabled={readOnly}
                onClick={() => patch(current => ({ ...current, musicVersionId: null, smartMix: false }))}
              >
                <Trash aria-hidden />
              </Button>
            </div>
            <SmartMixSwitch
              enabled={edit.smartMix}
              disabled={readOnly}
              change={smartMix => patch(current => ({ ...current, smartMix }))}
            />
          </div>
        ) : null}
      </div>
    </section>
  );
}

function DramaFilm({
  video,
  ownerId,
  projectId,
  output,
  title,
  autoPlay,
  onPlay,
  onEnded,
}: {
  video: RefObject<HTMLVideoElement | null>;
  ownerId: string;
  projectId: string;
  output: CompletedExport;
  title: string;
  autoPlay: boolean;
  onPlay: () => void;
  onEnded: () => void;
}) {
  const archive = useQuery(
    deliveryArchiveOptions(ownerId, projectId, output.taskId, output.resultVersionId, output.resultAssetId),
  );
  const vtt = archive.data?.vtt;
  const track = useRef<HTMLTrackElement>(null);
  useEffect(() => {
    const element = track.current;
    if (!vtt || !element) return;
    const url = URL.createObjectURL(new Blob([vtt], { type: "text/vtt;charset=utf-8" }));
    element.src = url;
    element.track.mode = "showing";
    return () => {
      element.removeAttribute("src");
      URL.revokeObjectURL(url);
    };
  }, [vtt]);
  return (
    <video
      ref={video}
      controls
      playsInline
      preload="metadata"
      aria-label={title}
      src={assetContentUrl(projectId, output.resultAssetId)}
      autoPlay={autoPlay}
      onPlay={onPlay}
      onEnded={onEnded}
    >
      {vtt ? <track ref={track} kind="captions" srcLang="und" label={t("video.edit.captionsTab")} default /> : null}
    </video>
  );
}

export function DramaDeliveries({
  ownerId,
  projectId,
  projectName,
  rendering,
  delivery,
  downloadInFooter,
  document,
  episode,
  unsaved,
  resolve,
  onEdit,
  onEpisode,
}: EpisodeProps & {
  ownerId: string;
  projectName: string;
  rendering: boolean;
  delivery: ReturnType<typeof useDramaDelivery>;
  downloadInFooter: boolean;
  unsaved: boolean;
  resolve: ResolveDramaResource;
  onEdit: (shotId: string) => void;
  onEpisode: (id: string) => void;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const entry = delivery.data?.get(episode.id);
  const output = entry && "operation" in entry ? entry.operation : undefined;
  const [playThrough, setPlayThrough] = useState(true);
  const [automatic, setAutomatic] = useState<string>();
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const container = list.current;
    const item = container?.querySelector<HTMLElement>('article[data-active="true"]');
    if (!item || !container) return;
    const reveal = () => {
      if (container.scrollHeight <= container.clientHeight) return;
      const bounds = container.getBoundingClientRect();
      const active = item.getBoundingClientRect();
      if (active.top < bounds.top || active.height > bounds.height) container.scrollTop += active.top - bounds.top;
      else if (active.bottom > bounds.bottom) container.scrollTop += active.bottom - bounds.bottom;
    };
    reveal();
    const observer = new ResizeObserver(reveal);
    observer.observe(container);
    observer.observe(item);
    return () => observer.disconnect();
  }, [episode.id]);
  function advance() {
    // Only an ended, up-to-date episode can start its immediate successor. Never skip a gap.
    if (unsaved || !playThrough || entry?.state !== "CURRENT") return;
    const index = document.episodes.findIndex(item => item.id === episode.id);
    const next = index >= 0 ? document.episodes[index + 1] : undefined;
    const nextEntry = next && delivery.data?.get(next.id);
    if (!next || nextEntry?.state !== "CURRENT") return;
    setAutomatic(nextEntry.operation.id);
    onEpisode(next.id);
  }
  return (
    <section className="drama-deliveries">
      <div className="drama-final-screen">
        {output ? (
          <DramaFilm
            key={output.id}
            video={video}
            ownerId={ownerId}
            projectId={projectId}
            output={output}
            title={episode.title}
            autoPlay={automatic === output.id && !unsaved && entry?.state === "CURRENT"}
            onPlay={() => setAutomatic(undefined)}
            onEnded={advance}
          />
        ) : delivery.isPending || (delivery.isFetching && !entry) ? (
          <LoadingState label={t("common.loading")} />
        ) : rendering || entry?.state === "RUNNING" ? (
          <div role="status" className="drama-final-rendering">
            <ActivityIndicator variant="generation" illustrated />
            <p>{t("drama.prepareRender")}</p>
            <span>{t("drama.background")}</span>
          </div>
        ) : (
          <div>
            <FilmSlate weight="duotone" aria-hidden />
            <p>{entry && entry.state !== "MISSING" ? deliveryLabel(entry) : t("drama.notRendered")}</p>
          </div>
        )}
      </div>
      <div className="drama-delivery-list" ref={list}>
        {!downloadInFooter ? (
          <ComicDramaDelivery
            projectId={projectId}
            projectName={projectName}
            document={document}
            unsaved={unsaved}
            delivery={delivery}
          />
        ) : null}
        {document.episodes.length > 1 ? (
          <FieldLabel className="drama-play-through">
            <Checkbox checked={playThrough} onCheckedChange={checked => setPlayThrough(checked === true)} />
            {t("drama.playThrough")}
          </FieldLabel>
        ) : null}
        {delivery.isPending ? <LoadingState compact label={t("common.loading")} /> : null}
        {document.episodes.map((item, index) => {
          const state = delivery.data?.get(item.id);
          const operation = state && "operation" in state ? state.operation : undefined;
          return (
            <article key={item.id} data-active={episode.id === item.id}>
              <Button
                variant="ghost"
                size="content"
                aria-pressed={episode.id === item.id}
                onClick={() => {
                  setAutomatic(undefined);
                  onEpisode(item.id);
                }}
              >
                <span>{episodeCode(index + 1)}</span>
                <strong title={item.title}>{item.title}</strong>
                <span data-current={state?.state === "CURRENT"}>{deliveryLabel(state)}</span>
              </Button>
              {operation ? (
                <div className="comic-drama-actions">
                  <ArchivedExport
                    ownerId={ownerId}
                    projectId={projectId}
                    episodeNumber={index + 1}
                    basisVersion={operation.basisVersion}
                    taskId={operation.taskId}
                    versionId={operation.resultVersionId}
                    assetId={operation.resultAssetId}
                  />
                  {operation.exportSettings ? (
                    <span className="drama-delivery-format">
                      {operation.exportSettings.resolution.toLowerCase()}
                      {operation.exportSettings.burnCaptions ? " · " + t("drama.burned") : null}
                    </span>
                  ) : null}
                </div>
              ) : null}
              {episode.id === item.id && state?.state === "CURRENT" && !unsaved ? (
                <DramaFilmReview
                  key={state.operation.id}
                  ownerId={ownerId}
                  projectId={projectId}
                  output={state.operation}
                  episode={item}
                  video={video}
                  resolve={resolve}
                  onEdit={onEdit}
                />
              ) : null}
            </article>
          );
        })}
      </div>
    </section>
  );
}
