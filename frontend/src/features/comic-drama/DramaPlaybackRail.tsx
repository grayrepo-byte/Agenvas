import { memo, type KeyboardEvent } from "react";
import { t } from "@/shared/i18n";
import { Range } from "@/shared/ui/Range";
import type { ResolveDramaResource } from "./ComicDramaScript";
import type { dramaTimeline } from "./comicDramaTimeline";
import { Visual } from "./DramaPreview";

type Timeline = ReturnType<typeof dramaTimeline>;
type StripProps = { timeline: Timeline; projectId: string; resolve: ResolveDramaResource; active?: string };

/** The widths use output time, including cuts and speed changes. Reuse the immutable
 * thumbnails in the inspector. Never seek every source video when moving the playhead. */
const Strip = memo(function Strip({ timeline, projectId, resolve, active }: StripProps) {
  return (
    <div className="drama-rail-clips" aria-hidden>
      {timeline.map(({ shot, clip, start, end }) => (
        <span
          key={shot.id}
          data-current={shot.id === active}
          data-voice={shot.lineIds.length > 0}
          style={{ flexGrow: end - start }}
        >
          {clip ? (
            <Visual projectId={projectId} versionId={clip.versionId} title={shot.title} resolve={resolve} />
          ) : null}
        </span>
      ))}
    </div>
  );
});

export function DramaPlaybackRail({
  position,
  duration,
  seek,
  time,
  ...strip
}: StripProps & {
  position: number;
  duration: number;
  seek: (position: number) => void;
  time: string;
}) {
  const index = strip.timeline.findIndex(entry => entry.shot.id === strip.active);
  const shot = strip.timeline[index]?.shot;
  const label = shot
    ? t("drama.cutClipDetails", {
        number: String(index + 1).padStart(2, "0"),
        title: shot.title || t("comicDrama.shot"),
      })
    : "";
  const move = (event: KeyboardEvent<HTMLInputElement>) => {
    // A millisecond step on the native range is useful for pointer input, but the keyboard
    // should step through actual output frames, even when the source speed is fractional.
    if (event.altKey || event.metaKey || event.ctrlKey) return;
    const delta = event.key === "ArrowLeft" ? -1 : event.key === "ArrowRight" ? 1 : 0;
    if (!delta) return;
    event.preventDefault();
    const ms = event.shiftKey ? position + delta * 1000 : ((Math.round((position * 30) / 1000) + delta) * 1000) / 30;
    seek(Math.min(duration, Math.max(0, ms)));
  };
  return (
    <div className="drama-playback-rail" title={t("drama.scrubHint")}>
      <Strip {...strip} />
      <i aria-hidden style={{ left: `${duration ? (position / duration) * 100 : 0}%` }} />
      <Range
        variant="media"
        min={0}
        max={Math.round(duration) || 1}
        step={1}
        value={Math.round(position)}
        disabled={!duration}
        aria-label={t("video.edit.compositionProgress")}
        aria-valuetext={[label, time].filter(Boolean).join(" · ")}
        onKeyDown={move}
        onChange={event => seek(event.currentTarget.valueAsNumber)}
      />
    </div>
  );
}
