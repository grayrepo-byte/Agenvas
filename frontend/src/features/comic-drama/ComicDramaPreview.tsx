import { useEffect, useEffectEvent, useRef, useState } from "react";
import { Pause, Play } from "@/shared/ui/icons";
import type { VideoCompositionPreview } from "@/shared/api/client";
import { t } from "@/shared/i18n";
import { Button } from "@/shared/ui/primitives/button";
import { Range } from "@/shared/ui/Range";
import { visibleCompositionCaptions } from "../canvas/compositionTimeline";
import { resourceContentUrl } from "./ComicDramaResourcePicker";
import type { ResolveDramaResource } from "./ComicDramaScript";
import { dramaTimeline } from "./comicDramaTimeline";
import type { DramaEdit } from "./comicDramaDraft";

type MediaTrack = { src: string; time: number; volume: number; rate: number };

function updateMedia(
  element: HTMLMediaElement | null,
  track: MediaTrack | undefined,
  playing: boolean,
  onError: () => void,
) {
  if (!element) return;
  if (!track) {
    if (!element.paused) element.pause();
    return;
  }
  if (element.getAttribute("src") !== track.src) element.src = track.src;
  // A previous source may still dispatch a queued event while the browser selects the new source.
  if (element.currentSrc && element.currentSrc !== element.src) return;
  element.volume = track.volume;
  element.playbackRate = track.rate;
  const targetTime = Math.min(track.time, element.duration || track.time);
  if (element.readyState >= 1 && Math.abs(element.currentTime - targetTime) > (playing ? 0.12 : 0.001)) {
    element.currentTime = targetTime;
  }
  if (playing && element.paused && element.readyState >= 2 && !element.ended) void element.play().catch(onError);
  if (!playing && !element.paused) element.pause();
}

function elapsed(ms: number) {
  const seconds = Math.floor(ms / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

export function ComicDramaPreview({
  projectId,
  timeline,
  edit,
  captions,
  plan,
  initialShotId,
  resolve,
  onShot,
}: {
  projectId: string;
  timeline: ReturnType<typeof dramaTimeline>;
  edit: DramaEdit;
  captions: DramaEdit["captions"];
  plan?: VideoCompositionPreview;
  initialShotId?: string;
  resolve: ResolveDramaResource;
  onShot: (id: string) => void;
}) {
  const duration = timeline.at(-1)?.end ?? 0;
  const [position, setPosition] = useState(() => timeline.find(item => item.shot.id === initialShotId)?.start ?? 0);
  const [playing, setPlaying] = useState(false);
  const [error, setError] = useState(false);
  const video = useRef<HTMLVideoElement>(null);
  const music = useRef<HTMLAudioElement>(null);
  const voice = useRef<HTMLAudioElement>(null);
  const playFrom = useRef(0);
  const currentPosition = Math.min(position, duration);
  const active = timeline.find(item => currentPosition >= item.start && currentPosition < item.end) ?? timeline.at(-1);
  const clip = active?.clip;
  const asset = resolve(clip?.versionId ?? null);
  const assetSrc = asset ? resourceContentUrl(projectId, asset) : null;
  const musicAsset = resolve(edit.musicVersionId);
  const musicSrc = musicAsset ? resourceContentUrl(projectId, musicAsset) : null;
  const plannedVoice = plan?.shots
    .flatMap(shot =>
      shot.lines.map(line => ({
        ...line,
        timelineStart: line.startMs + shot.timelineStartMs,
        timelineEnd: line.endMs + shot.timelineStartMs,
      })),
    )
    .find(line => currentPosition >= line.timelineStart && currentPosition < line.timelineEnd);
  const voiceResource = resolve(plannedVoice?.audioVersionId ?? null);
  const voiceSrc = voiceResource ? resourceContentUrl(projectId, voiceResource) : null;

  const advancePlayback = useEffectEvent((elapsedMs: number) => {
    setPosition(Math.min(elapsedMs, duration));
    if (elapsedMs < duration) return true;
    setPlaying(false);
    return false;
  });
  useEffect(() => {
    if (!playing) return;
    // Timeline edits change the end of playback without changing the origin of its clock.
    const start = performance.now() - playFrom.current;
    let frame = requestAnimationFrame(function tick(time) {
      if (advancePlayback(time - start)) frame = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(frame);
  }, [playing]);

  const syncMedia = useEffectEvent(() => {
    const onError = () => setError(true);
    updateMedia(
      video.current,
      assetSrc && clip?.kind === "VIDEO" && active
        ? {
            src: assetSrc,
            time: (clip.startMs + Math.max(0, currentPosition - active.start)) / 1000,
            rate: 1,
            volume: clip.keepAudio ? 1 : 0,
          }
        : undefined,
      playing,
      onError,
    );
    updateMedia(
      music.current,
      musicSrc
        ? {
            src: musicSrc,
            time: currentPosition / 1000,
            volume: edit.musicVolume,
            rate: 1,
          }
        : undefined,
      playing,
      onError,
    );
    updateMedia(
      voice.current,
      plannedVoice && voiceSrc
        ? {
            src: voiceSrc,
            time:
              (plannedVoice.trimStartMs + (currentPosition - plannedVoice.timelineStart) * plannedVoice.speed) / 1000,
            volume: 1,
            rate: plannedVoice.speed,
          }
        : undefined,
      playing,
      onError,
    );
  });
  useEffect(() => {
    const elements = [video.current, music.current, voice.current];
    const ready = () => syncMedia();
    elements.forEach(element => {
      element?.addEventListener("loadedmetadata", ready);
      element?.addEventListener("canplay", ready);
    });
    return () => {
      elements.forEach(element => {
        element?.removeEventListener("loadedmetadata", ready);
        element?.removeEventListener("canplay", ready);
        if (element && !element.paused) element.pause();
      });
    };
  }, []);
  useEffect(() => {
    syncMedia();
  }, [active, assetSrc, clip, currentPosition, edit.musicVolume, musicSrc, plannedVoice, playing, voiceSrc]);

  const visible = visibleCompositionCaptions(captions, currentPosition);
  return (
    <div className="comic-drama-stack">
      <div className="comic-drama-monitor">
        <video
          ref={video}
          hidden={clip?.kind !== "VIDEO" || !assetSrc}
          preload="metadata"
          playsInline
          aria-label={active?.shot.title}
          onError={() => setError(true)}
        />
        <audio ref={music} preload="metadata" aria-hidden onError={() => setError(true)} />
        <audio ref={voice} preload="metadata" aria-hidden onError={() => setError(true)} />
        {clip?.kind === "IMAGE" && assetSrc ? (
          <img src={assetSrc} alt={active?.shot.title ?? ""} onError={() => setError(true)} />
        ) : null}
        {active && !assetSrc ? (
          <Button type="button" variant="ghost" onClick={() => onShot(active.shot.id)}>
            {active.shot.title} · {t("comicDrama.missingVisual")}
          </Button>
        ) : null}
        {visible.length ? (
          <div className="comic-drama-preview-captions" aria-label={t("video.edit.captionsTab")}>
            {visible.map((caption, i) => (
              <span key={`${i}:${caption}`}>{caption}</span>
            ))}
          </div>
        ) : null}
      </div>
      <div className="comic-drama-preview-controls">
        <Button
          variant="outline"
          type="button"
          size="icon"
          disabled={!duration}
          aria-label={t(playing ? "video.edit.pauseComposition" : "video.edit.playComposition")}
          onClick={() => {
            if (!playing) {
              playFrom.current = currentPosition >= duration ? 0 : currentPosition;
              setError(false);
            }
            setPlaying(!playing);
          }}
        >
          {playing ? <Pause aria-hidden /> : <Play aria-hidden />}
        </Button>
        <Range
          variant="media"
          min={0}
          max={Math.round(duration) || 1}
          step={1}
          value={Math.round(currentPosition)}
          disabled={!duration}
          aria-label={t("video.edit.compositionProgress")}
          onChange={event => {
            setPlaying(false);
            setPosition(event.currentTarget.valueAsNumber);
          }}
        />
        <span>
          {elapsed(currentPosition)} / {elapsed(duration)}
        </span>
      </div>
      {error ? <p role="alert">{t("video.edit.previewFailed")}</p> : null}
    </div>
  );
}
