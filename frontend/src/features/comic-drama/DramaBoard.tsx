import { useContext, useEffect, useRef } from "react";
import type { ComicDramaEpisode } from "@/shared/api/comicDrama";
import { t } from "@/shared/i18n";
import {
  ArrowsOutSimple,
  ArrowClockwise,
  CaretLeft,
  CaretRight,
  Check,
  FilmStrip,
  ImageSquare,
  Plus,
  SpeakerHigh,
} from "@/shared/ui/icons";
import { AudioPlayer } from "@/shared/ui/AudioPlayer";
import { Button } from "@/shared/ui/primitives/button";
import { Checkbox } from "@/shared/ui/primitives/checkbox";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/shared/ui/primitives/dialog";
import { FieldLabel } from "@/shared/ui/primitives/field";
import { Popover, PopoverContent, PopoverTrigger } from "@/shared/ui/primitives/popover";
import { NumberField, TextField } from "./ComicDramaControls";
import { ComicDramaReadOnly } from "./comicDramaReadOnly";
import { resourceContentUrl } from "./ComicDramaResourcePicker";
import { audioBasis, type ResolveDramaResource } from "./ComicDramaScript";
import { keepVisual, visualNeedsReview } from "./ComicDramaShots";
import { newShot, replaceById, type DramaLine, type DramaShot } from "./comicDramaDraft";
import { Visual } from "./DramaPreview";
import type { UpdateEpisode } from "./DramaWriting";

export function DramaBoard({
  projectId,
  episode,
  shotId,
  onShot,
  resolve,
  update,
  style,
  narrationVoice,
  media = false,
}: {
  projectId: string;
  episode: ComicDramaEpisode;
  shotId?: string;
  onShot: (id: string, sceneId: string | null) => void;
  resolve: ResolveDramaResource;
  update: UpdateEpisode;
  style: string;
  narrationVoice: string;
  media?: boolean;
}) {
  const readOnly = useContext(ComicDramaReadOnly);
  const screen = useRef<HTMLDivElement>(null);
  const shot = episode.shots.find(item => item.id === shotId) ?? episode.shots[0];
  const strip = useRef<HTMLDivElement>(null);
  // Scroll the strip itself, never the manuscript or the parent workspace on a small screen.
  useEffect(() => {
    const root = strip.current;
    const selected = root?.querySelector<HTMLElement>(".drama-frame[aria-pressed=true]");
    if (!root || !selected) return;
    const reveal = () => {
      const frame = selected.getBoundingClientRect();
      const bounds = root.getBoundingClientRect();
      if (frame.left < bounds.left || frame.right > bounds.right)
        root.scrollLeft += frame.left - bounds.left - (root.clientWidth - frame.width) / 2;
      if (frame.top < bounds.top || frame.bottom > bounds.bottom)
        root.scrollTop += frame.top - bounds.top - (root.clientHeight - frame.height) / 2;
    };
    reveal();
    const observer = new ResizeObserver(reveal);
    observer.observe(root);
    return () => observer.disconnect();
  }, [shot?.id]);
  if (!shot) return null;
  const allLines = episode.scenes.flatMap(scene => scene.lines);
  const linked = new Set(shot.lineIds);
  const lines = shot.lineIds.flatMap(id => allLines.find(line => line.id === id) ?? []);
  const index = episode.shots.indexOf(shot);
  const clips = new Map(episode.edit?.clips.map(clip => [clip.shotId, clip]));
  // An approved starting frame can guide the next take, but cannot complete a shot.
  const currentVisual = (item: DramaShot) => item.videoVersionId ?? item.imageVersionId;
  const visual = currentVisual(shot);
  const kind = visual && shot.videoVersionId === visual ? "VIDEO" : "IMAGE";
  const reviewed = !!visual && !visualNeedsReview(shot, episode, style, kind);
  const hasImages = episode.shots.some(item => currentVisual(item));
  const clip = clips.get(shot.id);
  const nativeSound = !!clip?.keepAudio && clip.kind === "VIDEO" && clip.versionId === shot.videoVersionId;
  function patch(id: string, changes: Partial<DramaShot>) {
    update(current => ({ ...current, shots: replaceById(current.shots, id, item => ({ ...item, ...changes })) }));
  }
  function changeTiming(id: string, durationMs: number) {
    // Updating the simple timing field must also change a cut that is already assembled.
    update(current => ({
      ...current,
      shots: replaceById(current.shots, id, item => ({ ...item, durationMs })),
      edit: current.edit
        ? {
            ...current.edit,
            clips: current.edit.clips.map(item => (item.shotId === id ? { ...item, durationMs } : item)),
          }
        : null,
    }));
  }
  function patchVoice(id: string, change: Partial<DramaLine>) {
    update(current => ({
      ...current,
      scenes: current.scenes.map(scene => ({
        ...scene,
        lines: replaceById(scene.lines, id, item => ({ ...item, ...change })),
      })),
    }));
  }
  function addShot() {
    const added = newShot(shot?.sceneId ?? episode.scenes[0]?.id ?? null);
    update(current => ({ ...current, shots: [...current.shots, added] }));
    onShot(added.id, added.sceneId);
  }
  function select(position: number) {
    const chosen = episode.shots[position];
    if (chosen) onShot(chosen.id, chosen.sceneId);
  }
  const add = !readOnly ? (
    <Button
      type="button"
      variant="outline"
      className="drama-add-frame"
      onClick={addShot}
      disabled={episode.shots.length >= 200}
      aria-label={t("comicDrama.newShot")}
      title={t("comicDrama.newShot")}
    >
      <Plus aria-hidden />
      {!hasImages ? t("comicDrama.newShot") : null}
    </Button>
  ) : null;
  const film = (
    <div ref={strip} className="drama-filmstrip" aria-label={t("drama.stageBoard")} role="group">
      {episode.shots.map((item, i) => {
        const version = currentVisual(item);
        const retake =
          version && visualNeedsReview(item, episode, style, item.videoVersionId === version ? "VIDEO" : "IMAGE");
        return (
          <Button
            key={item.id}
            type="button"
            size="content"
            variant="ghost"
            className="drama-frame"
            aria-pressed={item.id === shot.id}
            aria-label={`${i + 1}. ${item.title}${retake ? " · " + t("drama.visualPending") : ""}`}
            data-retake={retake || undefined}
            onClick={() => select(i)}
          >
            <Visual projectId={projectId} versionId={version} title={item.title} resolve={resolve} />
            <span>{String(i + 1).padStart(2, "0")}</span>
            {!hasImages ? (
              <div className="drama-shot-copy">
                <div className="drama-shot-heading">
                  <strong>{item.title || t("comicDrama.shot")}</strong>
                  {item.framing ? <span>{item.framing}</span> : null}
                  {item.lineIds.length ? (
                    <span>
                      <SpeakerHigh size={13} aria-hidden />
                      {t("drama.lineCount", { count: item.lineIds.length })}
                    </span>
                  ) : null}
                </div>
                {item.description !== item.title ? <p>{item.description}</p> : null}
              </div>
            ) : null}
            <time>
              {((clips.get(item.id)?.durationMs ?? item.durationMs) / 1000 / (clips.get(item.id)?.speed ?? 1)).toFixed(
                1,
              )}
              s
            </time>
          </Button>
        );
      })}
      {add}
    </div>
  );
  return (
    <div className="drama-board" data-visuals={hasImages}>
      <div className="drama-board-main">
        {hasImages ? (
          <div className="drama-screen" ref={screen}>
            {visual ? (
              <Visual
                key={visual}
                projectId={projectId}
                versionId={visual}
                resolve={resolve}
                title={shot.title}
                controls
              />
            ) : (
              <div className="drama-frame-empty">
                <ImageSquare weight="duotone" aria-hidden />
                <p>{t("drama.pendingVisual")}</p>
              </div>
            )}
            <div className="drama-frame-number">
              <FilmStrip aria-hidden />
              {String(index + 1).padStart(2, "0")} / {String(episode.shots.length).padStart(2, "0")}
            </div>
            <Dialog
              key={shot.id}
              onOpenChange={open => {
                // Keep the inline video from playing behind the enlarged preview.
                if (open) screen.current?.querySelector("video")?.pause();
              }}
            >
              <DialogTrigger asChild>
                <Button
                  type="button"
                  className="drama-frame-zoom"
                  disabled={!visual}
                  variant="ghost"
                  size="icon-sm"
                  aria-label={t("drama.showFrame")}
                >
                  <ArrowsOutSimple aria-hidden />
                </Button>
              </DialogTrigger>
              {visual ? (
                <DialogContent className="app-page drama-lightbox" aria-describedby={undefined}>
                  <DialogHeader>
                    <DialogTitle>{shot.title}</DialogTitle>
                  </DialogHeader>
                  <Visual
                    key={visual}
                    projectId={projectId}
                    versionId={visual}
                    title={shot.title}
                    resolve={resolve}
                    controls
                  />
                </DialogContent>
              ) : null}
            </Dialog>
            {[-1, 1].map(delta => (
              <Button
                key={delta}
                className="drama-frame-nav"
                data-direction={delta}
                type="button"
                variant="ghost"
                size="icon"
                disabled={!episode.shots[index + delta]}
                onClick={() => select(index + delta)}
                aria-label={t("comicDrama.shot") + " " + (index + 1 + delta)}
              >
                {delta < 0 ? <CaretLeft aria-hidden /> : <CaretRight aria-hidden />}
              </Button>
            ))}
          </div>
        ) : (
          film
        )}
        <div className="drama-shot-panel" key={shot.id}>
          <div className="drama-inspector-title">
            <span>
              {t("comicDrama.shot")} {String(index + 1).padStart(2, "0")}
            </span>
            {kind === "IMAGE" && visual ? (
              <span>{t("drama.referenceOnly")}</span>
            ) : (
              visual && (
                <span data-current={Boolean(reviewed)}>
                  {reviewed ? <Check aria-hidden /> : null}
                  {reviewed ? t("comicDrama.progressPictures") : t("drama.visualPending")}
                  {!readOnly ? (
                    <Button
                      className="drama-retake-visual"
                      size="xs"
                      variant="ghost"
                      title={reviewed ? t("drama.retakeHint") : t("drama.retakeKeepHint")}
                      onClick={() =>
                        patch(
                          shot.id,
                          reviewed ? { videoAppearanceBasis: null } : keepVisual(shot, episode, style, "VIDEO"),
                        )
                      }
                    >
                      {reviewed ? <ArrowClockwise aria-hidden /> : <Check aria-hidden />}
                      {t(reviewed ? "drama.retake" : "drama.keepTake")}
                    </Button>
                  ) : null}
                </span>
              )
            )}
          </div>
          <TextField
            label={t("drama.shotTitle")}
            maxLength={240}
            value={shot.title}
            onChange={title => patch(shot.id, { title })}
          />
          <div className="drama-shot-pair">
            <TextField
              label={t("comicDrama.framing")}
              maxLength={240}
              value={shot.framing}
              onChange={framing => patch(shot.id, { framing })}
            />
            <NumberField
              label={t("drama.seconds")}
              min={0.1}
              max={3600}
              step={0.1}
              value={(clip?.durationMs ?? shot.durationMs) / 1000}
              onChange={seconds => changeTiming(shot.id, Math.round(seconds * 1000))}
            />
          </div>
          <TextField
            label={t("comicDrama.shotDescription")}
            maxLength={20000}
            value={shot.description}
            multiline
            onChange={description => patch(shot.id, { description })}
          />
          {shot.videoVersionId && !reviewed && !readOnly ? (
            <p className="drama-retake-hint">{t("drama.retakeHint")}</p>
          ) : null}
          <div className="drama-line-heading">
            <h4>
              <SpeakerHigh aria-hidden />
              {t("comicDrama.lines")}
            </h4>
            {!readOnly && allLines.length > 0 ? (
              <Popover>
                <PopoverTrigger asChild>
                  <Button size="xs" variant="ghost">
                    {t("drama.linkLine")}
                  </Button>
                </PopoverTrigger>
                <PopoverContent className="app-page drama-linked-lines">
                  {allLines.map(line => (
                    <FieldLabel key={line.id}>
                      <Checkbox
                        checked={linked.has(line.id)}
                        onCheckedChange={checked => {
                          const lineIds = checked
                            ? [...shot.lineIds, line.id]
                            : shot.lineIds.filter(id => id !== line.id);
                          patch(shot.id, { lineIds });
                        }}
                      />
                      <span>
                        {line.speaker || t("comicDrama.narration")} · {line.text}
                      </span>
                    </FieldLabel>
                  ))}
                </PopoverContent>
              </Popover>
            ) : null}
          </div>
          {lines.length ? (
            lines.map(line => {
              const voice = resolve(line.audioVersionId);
              const src = voice && resourceContentUrl(projectId, voice);
              const voiceCurrent = line.audioBasis === audioBasis(line, narrationVoice);
              return (
                <div className="drama-line-review" key={line.id}>
                  <p>
                    <strong>{line.speaker || t("comicDrama.narration")}</strong>
                    {line.text}
                  </p>
                  {line.audioVersionId && !voiceCurrent ? <small>{t("comicDrama.voiceNeedsReview")}</small> : null}
                  {media ? (
                    <TextField
                      label={t("comicDrama.voice")}
                      maxLength={240}
                      value={line.voice}
                      onChange={voice => patchVoice(line.id, { voice })}
                    />
                  ) : null}
                  {src ? (
                    <div className="drama-track">
                      <AudioPlayer key={src} src={src} title={line.text} />
                      {!readOnly && !nativeSound && line.text.trim() ? (
                        <Button
                          className="drama-retake-voice"
                          size="xs"
                          variant="ghost"
                          onClick={() =>
                            patchVoice(line.id, { audioBasis: voiceCurrent ? null : audioBasis(line, narrationVoice) })
                          }
                          title={t(voiceCurrent ? "drama.retakeVoiceHint" : "drama.retakeVoiceKeepHint")}
                        >
                          {voiceCurrent ? <ArrowClockwise aria-hidden /> : <Check aria-hidden />}
                          {t(voiceCurrent ? "drama.retakeVoice" : "comicDrama.keepVoice")}
                        </Button>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              );
            })
          ) : (
            <p className="drama-quiet">{t("drama.noVoice")}</p>
          )}
        </div>
      </div>
      {hasImages ? film : null}
    </div>
  );
}
