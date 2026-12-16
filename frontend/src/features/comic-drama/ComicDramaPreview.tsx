import { useEffect, useEffectEvent, useRef, useState, useMemo } from "react";
import { DramaPlaybackRail } from "./DramaPlaybackRail";
import { scoreLevels, scorePosition } from "./dramaScoreTiming";
import { Pause, Play } from "@/shared/ui/icons";
import type { VideoCompositionPreview } from "@/shared/api/client";
import { t } from "@/shared/i18n";
import { Button } from "@/shared/ui/primitives/button";
import { Range } from "@/shared/ui/Range";
import { visibleCompositionCaptions } from "@/shared/media/compositionTimeline";
import { resourceContentUrl } from "./ComicDramaResourcePicker";
import type { ResolveDramaResource } from "./ComicDramaScript";
import { dramaTimeline } from "./comicDramaTimeline";
import type { DramaEdit } from "./comicDramaDraft";

type MediaTrack = { src: string; time: number; volume: number; rate: number; levels?: Float32Array };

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
  const { time: targetTime, gain, loop } = scorePosition(track.time, element.duration, track.levels);
  if (element.loop !== loop) element.loop = loop;
  const volume = track.volume * gain;
  if (element.volume !== volume) element.volume = volume;
  if (element.playbackRate !== track.rate) element.playbackRate = track.rate;
  const tolerance = !playing ? 0.001 : element.paused ? 0.012 : 0.075;
  if (element.readyState >= 1 && !element.seeking && Math.abs(element.currentTime - targetTime) > tolerance) {
    element.currentTime = targetTime;
  }
  if (playing && element.paused && element.readyState >= 2 && !element.ended)
    void element.play().catch((reason: unknown) => {
      if (reason instanceof DOMException && reason.name === "AbortError") return;
      if (element.getAttribute("src") === track.src) onError();
    });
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
  onCurrentShot,
  suspendPlayback = false,
  filmstrip = false,
}: {
  projectId: string;
  timeline: ReturnType<typeof dramaTimeline>;
  edit: DramaEdit;
  captions: DramaEdit["captions"];
  plan?: VideoCompositionPreview;
  initialShotId?: string;
  resolve: ResolveDramaResource;
  onShot: (id: string) => void;
  onCurrentShot?: (id: string) => void;
  suspendPlayback?: boolean;
  filmstrip?: boolean;
}) {
  const duration = timeline.at(-1)?.end ?? 0;
  const [position, setPosition] = useState(() => timeline.find(item => item.shot.id === initialShotId)?.start ?? 0);
  const [playing, setPlaying] = useState(false);
  const [error, setError] = useState(false);
  const video = useRef<HTMLVideoElement>(null);
  const reserve = useRef<HTMLVideoElement>(null);
  const music = useRef<HTMLAudioElement>(null);
  const voice = useRef<HTMLAudioElement>(null);
  const playFrom = useRef(0);
  const currentPosition = Math.min(position, duration);
  const active = timeline.find(item => currentPosition >= item.start && currentPosition < item.end) ?? timeline.at(-1);
  const activeIndex = active ? timeline.indexOf(active) : -1;
  const alternate = filmstrip && activeIndex >= 0 && activeIndex % 2 === 1;
  const next = filmstrip ? timeline[activeIndex + 1]?.clip : undefined;
  const upcoming = next ? resolve(next.versionId) : undefined;
  const upcomingSrc = upcoming ? resourceContentUrl(projectId, upcoming) : null;
  const display = useEffectEvent((id: string) => onCurrentShot?.(id));
  useEffect(() => {
    if (active?.shot.id) display(active.shot.id);
  }, [active?.shot.id]);
  const clip = active?.clip;
  const asset = resolve(clip?.versionId ?? null);
  const assetSrc = asset ? resourceContentUrl(projectId, asset) : null;
  const musicAsset = resolve(edit.musicVersionId);
  const musicSrc = musicAsset ? resourceContentUrl(projectId, musicAsset) : null;
  const levels = useMemo(
    () => (edit.smartMix && musicSrc ? scoreLevels(duration, plan) : undefined),
    [duration, plan, musicSrc, edit.smartMix],
  );
  const voices = useMemo(
    () =>
      plan?.shots.flatMap(shot =>
        shot.lines.map(line => ({
          ...line,
          timelineStart: line.startMs + shot.timelineStartMs,
          timelineEnd: line.endMs + shot.timelineStartMs,
        })),
      ),
    [plan],
  );
  const plannedVoice = voices?.find(
    line => currentPosition >= line.timelineStart && currentPosition < line.timelineEnd,
  );
  const voiceResource = resolve(plannedVoice?.audioVersionId ?? null);
  const voiceSrc = voiceResource ? resourceContentUrl(projectId, voiceResource) : null;

  useEffect(() => {
    if (suspendPlayback) setPlaying(false);
  }, [suspendPlayback]);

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
    // Rotate two video elements. A new shot can start on its already decoded opening
    // frame. Loading and seeking a hidden clip must never play its sound.
    updateMedia(
      alternate ? video.current : reserve.current,
      next && upcomingSrc
        ? { src: upcomingSrc, time: next.startMs / 1000, volume: 0, rate: next.speed ?? 1 }
        : undefined,
      false,
      () => undefined,
    );
    updateMedia(
      alternate ? reserve.current : video.current,
      assetSrc && clip?.kind === "VIDEO" && active
        ? {
            src: assetSrc,
            time: (clip.startMs + Math.max(0, currentPosition - active.start) * (clip.speed ?? 1)) / 1000,
            rate: clip.speed ?? 1,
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
            levels,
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
    const elements = [video.current, reserve.current, music.current, voice.current];
    const ready = () => syncMedia();
    elements.forEach(element => {
      element?.addEventListener("loadedmetadata", ready);
      element?.addEventListener("canplay", ready);
      element?.addEventListener("seeked", ready);
    });
    return () => {
      elements.forEach(element => {
        element?.removeEventListener("loadedmetadata", ready);
        element?.removeEventListener("canplay", ready);
        element?.removeEventListener("seeked", ready);
        if (element && !element.paused) element.pause();
      });
    };
  }, []);
  useEffect(() => {
    syncMedia();
  }, [
    active,
    alternate,
    next,
    upcomingSrc,
    assetSrc,
    clip,
    currentPosition,
    edit.musicVolume,
    levels,
    musicSrc,
    plannedVoice,
    playing,
    voiceSrc,
  ]);

  const visible = visibleCompositionCaptions(captions, currentPosition);
  return (
    <div className="comic-drama-stack">
      <div className="comic-drama-monitor">
        {[video, ...(filmstrip ? [reserve] : [])].map((ref, slot) => {
          const current = slot === (alternate ? 1 : 0);
          return (
            <video
              key={slot}
              ref={ref}
              hidden={!current || clip?.kind !== "VIDEO" || !assetSrc}
              aria-hidden={!current || undefined}
              preload={playing ? "auto" : "metadata"}
              playsInline
              aria-label={current ? active?.shot.title : undefined}
              onError={() => {
                if (current) setError(true);
              }}
            />
          );
        })}
        <audio ref={music} preload="metadata" aria-hidden onError={() => setError(true)} />
        <audio ref={voice} preload="metadata" aria-hidden onError={() => setError(true)} />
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
        {filmstrip ? (
          <DramaPlaybackRail
            projectId={projectId}
            timeline={timeline}
            active={active?.shot.id}
            resolve={resolve}
            duration={duration}
            position={currentPosition}
            time={elapsed(currentPosition) + " / " + elapsed(duration)}
            seek={value => {
              setPlaying(false);
              setPosition(value);
            }}
          />
        ) : (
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
        )}
        <span>
          {elapsed(currentPosition)} / {elapsed(duration)}
        </span>
      </div>
      {error ? <p role="alert">{t("video.edit.previewFailed")}</p> : null}
    </div>
  );
}
