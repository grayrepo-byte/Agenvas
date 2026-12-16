import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState, useId } from "react";
import orbit from "@/assets/comic-drama/scores/orbit.mp3";
import rainfall from "@/assets/comic-drama/scores/rainfall.mp3";
import silk from "@/assets/comic-drama/scores/silk.mp3";
import sunday from "@/assets/comic-drama/scores/sunday.mp3";
import type { ComicDramaDocument, ComicDramaEpisode } from "@/shared/api/comicDrama";
import { SUPPORTED_LOCALES, t, translate } from "@/shared/i18n";
import { createClientId } from "@/shared/lib/clientId";
import { AudioPlayer } from "@/shared/ui/AudioPlayer";
import { Dialog } from "@/shared/ui/Dialog";
import { Check, MusicNotes, Play, SpeakerHigh, SpeakerSlash, Stop } from "@/shared/ui/icons";
import { Notice } from "@/shared/ui/PagePrimitives";
import { Range } from "@/shared/ui/Range";
import { Select } from "@/shared/ui/Select";
import { Button } from "@/shared/ui/primitives/button";
import { Field, FieldLabel } from "@/shared/ui/primitives/field";
import { Switch } from "@/shared/ui/primitives/switch";
import {
  ComicDramaResourcePicker,
  resourceContentUrl,
  uploadDramaResource,
  type ChosenResource,
  type UploadIntent,
} from "./ComicDramaResourcePicker";
import type { ResolveDramaResource } from "./ComicDramaScript";
import type { DramaUpdate } from "./comicDramaDraft";
import { EMPTY_EDIT } from "./comicDramaTimeline";
import { musicChange, musicTargets, scoreEpisodes, scoreSignature, type MusicScope } from "./dramaScorePlan";

const SCORES = [
  { src: rainfall, title: "drama.rainfall", mood: "drama.rainfallMood", style: "drama.styleAnime" },
  { src: silk, title: "drama.silk", mood: "drama.silkMood", style: "drama.styleInk" },
  { src: orbit, title: "drama.orbit", mood: "drama.orbitMood", style: "drama.styleScifi" },
  { src: sunday, title: "drama.sunday", mood: "drama.sundayMood", style: "drama.styleWarm" },
] as const;

type Score = (typeof SCORES)[number];
type Choice = Score | { versionId: string } | null;
type MusicProps = {
  projectId: string;
  document: ComicDramaDocument;
  episode: ComicDramaEpisode;
  resolve: ResolveDramaResource;
  patch: (update: DramaUpdate) => void;
  disabled: boolean;
  toolbar?: boolean;
};

function suggestedScore(style: string) {
  // The creative brief stays in its original language when the interface locale changes.
  const matches = (
    key: Score["style"] | "drama.styleNoir" | "drama.styleCinema" | "drama.stylePeriod" | "drama.styleRomance",
  ) => SUPPORTED_LOCALES.some(locale => style === translate(locale, key));
  if (matches("drama.styleNoir") || matches("drama.styleCinema")) return SCORES[0];
  if (matches("drama.stylePeriod")) return SCORES[1];
  if (matches("drama.styleRomance")) return SCORES[3];
  return SCORES.find(score => matches(score.style));
}

/** Audition from the bundle. Only an explicit Apply or batch confirmation imports an immutable recording.
 * A retry after a lost response reuses the same upload and artifact command. */
function useScoreImport(projectId: string) {
  const client = useQueryClient();
  const uploads = useRef(new Map<string, UploadIntent>());
  return async (score: Score) => {
    const key = `${projectId}/${score.src}`;
    let intent = uploads.current.get(key);
    if (!intent) {
      const response = await fetch(score.src);
      if (!response.ok) throw new Error(t("audio.player.loadFailed"));
      const blob = await response.blob();
      if (!blob.size || blob.type.startsWith("text/")) throw new Error(t("audio.player.loadFailed"));
      intent = {
        file: new File([blob], t(score.title) + ".mp3", { type: "audio/mpeg" }),
        kind: "AUDIO",
        key: createClientId(),
      };
      uploads.current.set(key, intent);
    }
    const resource = await uploadDramaResource(projectId, intent);
    void client.invalidateQueries({ queryKey: ["comic-drama-resources", projectId] });
    void client.invalidateQueries({ queryKey: ["artifacts", projectId] });
    return resource;
  };
}

export function useInitialMusic(projectId: string, document: ComicDramaDocument, enabled: boolean) {
  const importScore = useScoreImport(projectId);
  const [selection, select] = useState<Score | null>();
  // Null is a deliberate choice of silence. No edit is eligible once someone has started cutting or
  // setting the score, even if they removed the recording or turned its volume down to zero.
  const available = enabled && document.episodes.length > 0 && document.episodes.every(episode => !episode.edit);
  const score = available ? (selection === undefined ? suggestedScore(document.style) : selection) : null;
  return {
    available,
    score,
    select,
    prepare: async () => {
      if (!score) return undefined;
      try {
        return (await importScore(score)).versionId;
      } catch {
        throw new Error(t("drama.initialMusicError"));
      }
    },
  };
}

function Listen({ score }: { score: Score }) {
  const audio = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const element = audio.current;
    return () => {
      if (element && !element.paused) element.pause();
    };
  }, []);
  const label = t(playing ? "audio.voiceLibrary.stopPreviewNamed" : "audio.voiceLibrary.previewNamed", {
    0: t(score.title),
  });
  return (
    <>
      <audio
        aria-hidden
        ref={audio}
        src={score.src}
        preload="none"
        onPlaying={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => setPlaying(false)}
      />
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        title={label}
        aria-label={label}
        onClick={() => {
          const element = audio.current;
          if (!element) return;
          setFailed(false);
          if (element.paused) void element.play().catch(() => setFailed(true));
          else element.pause();
        }}
      >
        {playing ? <Stop weight="fill" aria-hidden /> : <Play weight="fill" aria-hidden />}
      </Button>
      {failed ? <small role="alert">{t("audio.player.loadFailed")}</small> : null}
    </>
  );
}

export function InitialMusic({ music, disabled }: { music: ReturnType<typeof useInitialMusic>; disabled: boolean }) {
  if (!music.available) return null;
  return (
    <div className="drama-initial-music">
      <span>
        <MusicNotes aria-hidden />
        {t("drama.initialMusic")}
      </span>
      <div>
        <Select
          aria-label={t("drama.initialMusic")}
          value={music.score?.title ?? ""}
          optionDetails={Object.fromEntries(SCORES.map(score => [score.title, { description: t(score.mood) }]))}
          onChange={event => music.select(SCORES.find(score => score.title === event.target.value) ?? null)}
          disabled={disabled}
          variant="ghost"
          density="compact"
        >
          {SCORES.map(score => (
            <option key={score.title} value={score.title}>
              {t(score.title)}
            </option>
          ))}
          <option value="">{t("drama.noMusic")}</option>
        </Select>
        {music.score && !disabled ? <Listen key={music.score.title} score={music.score} /> : null}
      </div>
      {music.score ? <small>{t("drama.initialMusicHint")}</small> : null}
    </div>
  );
}

export function SmartMixSwitch({
  enabled,
  disabled,
  change,
}: {
  enabled?: boolean;
  disabled: boolean;
  change: (on: boolean) => void;
}) {
  const id = useId();
  return (
    <div className="drama-smart-mix">
      <Switch
        id={id}
        size="sm"
        disabled={disabled}
        checked={!!enabled}
        onCheckedChange={change}
        aria-describedby={id + "-hint"}
      />
      <div>
        <FieldLabel htmlFor={id}>{t("drama.smartMix")}</FieldLabel>
        <span id={id + "-hint"}>{t("drama.smartMixHint")}</span>
      </div>
    </div>
  );
}

export function MusicVolume({
  volume,
  change,
  disabled,
}: {
  volume: number;
  change: (volume: number) => void;
  disabled: boolean;
}) {
  const percent = Math.round(volume * 100);
  return (
    <div className="drama-music-level">
      {percent ? <SpeakerHigh aria-hidden /> : <SpeakerSlash aria-hidden />}
      <Range
        min={0}
        max={100}
        step={1}
        value={percent}
        aria-label={t("drama.volume")}
        aria-valuetext={`${percent}%`}
        disabled={disabled}
        onChange={event => change(event.currentTarget.valueAsNumber / 100)}
      />
      <span>{percent}%</span>
    </div>
  );
}

export function DramaMusic(props: MusicProps & { onOpenChange?: (open: boolean) => void }) {
  const [open, setOpen] = useState(false);
  const change = (next: boolean) => {
    setOpen(next);
    props.onOpenChange?.(next);
  };
  const title = props.toolbar
    ? t("drama.score")
    : props.episode.edit?.musicVersionId
      ? t("drama.editMusic")
      : t("comicDrama.chooseMusic");
  return (
    <>
      <Button
        className="drama-music-open"
        size="sm"
        variant={props.toolbar ? "ghost" : "outline"}
        type="button"
        onClick={() => change(true)}
        title={title}
        aria-label={title}
        disabled={props.disabled}
      >
        {props.toolbar ? <MusicNotes aria-hidden /> : null}
        <span>{title}</span>
      </Button>
      {open ? <MusicDialog {...props} onClose={() => change(false)} /> : null}
    </>
  );
}

function MusicDialog({
  projectId,
  document,
  episode,
  patch,
  resolve,
  disabled,
  toolbar,
  onClose,
}: MusicProps & { onClose: () => void }) {
  const tracks = document.episodes.filter(ep => ep.edit?.musicVersionId);
  const emptyCount = document.episodes.length - tracks.length;
  const [original] = useState(() => scoreSignature(document));
  const conflict = original !== scoreSignature(document);
  const [browsing, setBrowsing] = useState(false);
  const [picked, setPicked] = useState<ChosenResource>();
  const [chosen, choose] = useState<Choice>(() =>
    episode.edit?.musicVersionId
      ? { versionId: episode.edit.musicVersionId }
      : (suggestedScore(document.style) ?? SCORES[0]),
  );
  const [scope, setScope] = useState<MusicScope>(() =>
    document.episodes.length === 1
      ? "episode"
      : !tracks.length
        ? "series"
        : toolbar && emptyCount
          ? "empty"
          : "episode",
  );
  const [volume, setVolume] = useState(episode.edit?.musicVolume ?? EMPTY_EDIT.musicVolume);
  const [smartMix, setSmartMix] = useState(episode.edit?.musicVersionId ? !!episode.edit.smartMix : true);
  const audio = useRef<HTMLAudioElement | null>(null);
  const attach = useCallback((element: HTMLAudioElement | null) => {
    audio.current = element;
  }, []);
  const setLevel = (value: number) => {
    setVolume(value);
    if (audio.current) audio.current.volume = value;
  };
  const importScore = useScoreImport(projectId);
  const add = useMutation({
    mutationFn: importScore,
    onSuccess: resource => {
      if (conflict || disabled) {
        setPicked(resource);
        choose({ versionId: resource.versionId });
        return;
      }
      patch(doc => scoreEpisodes(doc, scope, episode.id, resource.versionId, volume, smartMix));
      onClose();
    },
  });
  const preset = chosen && "src" in chosen ? chosen : undefined;
  const version = chosen && "versionId" in chosen ? chosen.versionId : null;
  const resource = version ? (picked?.versionId === version ? picked : resolve(version)) : undefined;
  const src = preset?.src ?? (resource ? resourceContentUrl(projectId, resource) : null);
  const targets = musicTargets(document, scope, episode.id);
  const changed = targets.filter(ep => preset || musicChange(ep, version, volume, smartMix));
  const replacing = changed.filter(ep => ep.edit?.musicVersionId);
  const busy = add.isPending;
  const blocked = busy || disabled || conflict || !changed.length || (!!chosen && !src);
  const setTrack = (choice: Choice) => {
    add.reset();
    if (!choice && scope === "empty") setScope("episode");
    setSmartMix(
      choice && "src" in choice
        ? true
        : !!(choice && choice.versionId === episode.edit?.musicVersionId && episode.edit?.smartMix),
    );
    choose(choice);
  };
  return (
    <Dialog
      className="drama-score-dialog"
      title={t("drama.score")}
      description={t("drama.scoreHint")}
      busy={busy}
      onClose={onClose}
      onSubmit={event => {
        event.preventDefault();
        if (blocked) return;
        if (preset) add.mutate(preset);
        else {
          patch(doc => scoreEpisodes(doc, scope, episode.id, version, volume, smartMix));
          onClose();
        }
      }}
      footer={
        <>
          <Button type="button" variant="outline" disabled={busy} onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button type="submit" disabled={blocked} loading={busy}>
            {add.error
              ? t("common.retry")
              : scope === "series"
                ? t("drama.castApply")
                : scope === "empty"
                  ? t("drama.fillScore", { count: emptyCount })
                  : t("drama.scoreOne")}
          </Button>
        </>
      }
    >
      <div className="drama-score-library">
        {SCORES.map(score => (
          <Button
            type="button"
            size="content"
            variant="outline"
            key={score.title}
            disabled={busy}
            aria-pressed={preset === score}
            onClick={() => setTrack(score)}
          >
            <span>
              <strong>{t(score.title)}</strong>
              <small>{t(score.mood)}</small>
            </span>
            {preset === score ? <Check aria-hidden /> : null}
          </Button>
        ))}
      </div>
      <div className="drama-score-actions">
        <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() => setBrowsing(true)}>
          <MusicNotes aria-hidden />
          {t("drama.scoreLibrary")}
        </Button>
        {episode.edit?.musicVersionId ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={busy}
            aria-pressed={version === episode.edit.musicVersionId}
            onClick={() => {
              const id = episode.edit?.musicVersionId;
              if (id) setTrack({ versionId: id });
            }}
          >
            {t("drama.currentMusic")}
          </Button>
        ) : null}
        {tracks.length ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={busy}
            aria-pressed={!chosen}
            onClick={() => setTrack(null)}
          >
            <SpeakerSlash aria-hidden />
            {t("drama.noMusic")}
          </Button>
        ) : null}
      </div>
      {chosen ? (
        <div className="drama-score-audition">
          {src && !browsing ? (
            <AudioPlayer
              key={src}
              title={preset ? t(preset.title) : (resource?.title ?? t("drama.score"))}
              src={src}
              onElement={attach}
              onLoadedMetadata={audio => {
                audio.volume = volume;
              }}
            />
          ) : !src ? (
            <Notice tone="warning">{t("comicDrama.mediaUnavailable")}</Notice>
          ) : null}
          <MusicVolume volume={volume} change={setLevel} disabled={busy} />
          <SmartMixSwitch enabled={smartMix} disabled={busy} change={setSmartMix} />
        </div>
      ) : null}
      {document.episodes.length > 1 ? (
        <Field>
          <FieldLabel>{t("drama.musicScope")}</FieldLabel>
          <Select
            aria-label={t("drama.musicScope")}
            value={scope}
            disabled={busy}
            onChange={event => {
              const value = event.target.value;
              if (value === "series" || value === "empty" || value === "episode") setScope(value);
            }}
          >
            <option value="episode">
              {t("drama.onlyMusic", { number: document.episodes.indexOf(episode) + 1 })} · {episode.title}
            </option>
            {chosen && emptyCount ? (
              <option value="empty">{t("drama.onlyNoMusic", { count: emptyCount })}</option>
            ) : null}
            <option value="series">{t("drama.allMusic", { count: document.episodes.length })}</option>
          </Select>
        </Field>
      ) : null}
      {conflict ? (
        <Notice tone="warning">{t("drama.scoreConflict")}</Notice>
      ) : scope === "series" && replacing.length ? (
        <Notice tone="warning">{t("drama.musicOverwrite", { count: replacing.length })}</Notice>
      ) : null}
      {add.error ? <Notice tone="danger">{add.error.message}</Notice> : null}
      {browsing ? (
        <ComicDramaResourcePicker
          projectId={projectId}
          kind="AUDIO"
          onChoose={item => {
            setPicked(item);
            setTrack({ versionId: item.versionId });
          }}
          onClose={() => setBrowsing(false)}
        />
      ) : null}
    </Dialog>
  );
}
