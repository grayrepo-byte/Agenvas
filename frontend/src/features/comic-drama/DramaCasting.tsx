import { useQuery } from "@tanstack/react-query";
import { useEffect, useId, useState } from "react";
import type { CharacterProfile } from "@/shared/api/client";
import { getVoiceDisplayName, VOICES } from "@/shared/media/voiceCatalog";
import { Select } from "@/shared/ui/Select";
import { Notice } from "@/shared/ui/PagePrimitives";
import { characterQueryOptions } from "../characters/characterQueries";
import type { ComicDramaDocument } from "@/shared/api/comicDrama";
import { t } from "@/shared/i18n";
import { Dialog } from "@/shared/ui/Dialog";
import { Microphone, Play, Stop } from "@/shared/ui/icons";
import { Button } from "@/shared/ui/primitives/button";
import { Field, FieldLabel } from "@/shared/ui/primitives/field";
import { Input } from "@/shared/ui/primitives/input";
import type { DramaUpdate } from "./comicDramaDraft";

type CastRow = { speaker: string; count: number; voices: Set<string> };

function cast(document: ComicDramaDocument) {
  const speakers = new Map<string, CastRow>();
  for (const episode of document.episodes) {
    for (const scene of episode.scenes) {
      for (const line of scene.lines) {
        const speaker = line.speaker.trim();
        if (line.kind !== "DIALOGUE" || !speaker) continue;
        const row = speakers.get(speaker) ?? { speaker, count: 0, voices: new Set<string>() };
        row.count++;
        row.voices.add(line.voice);
        speakers.set(speaker, row);
      }
    }
  }
  return Array.from(speakers.values());
}

/** Only the actors edited in this dialog change. Preserve intentional variations for every other role. */
export function recast(doc: ComicDramaDocument, voices: ReadonlyMap<string, string>): ComicDramaDocument {
  return {
    ...doc,
    narrationVoice: voices.get("") ?? doc.narrationVoice,
    episodes: doc.episodes.map(episode => ({
      ...episode,
      scenes: episode.scenes.map(scene => ({
        ...scene,
        lines: scene.lines.map(line => {
          const speaker = line.speaker.trim();
          const voice = speaker && line.kind === "DIALOGUE" ? voices.get(speaker) : undefined;
          return voice === undefined ? line : { ...line, voice };
        }),
      })),
    })),
  };
}

type Preset = (typeof VOICES)[number];
type RoleVoice = { name: string; voice: string };

function VoiceChoice({
  label,
  value,
  roles,
  mixed,
  automatic,
  change,
  playing,
  preview,
}: {
  label: string;
  value: string;
  roles: RoleVoice[];
  mixed: boolean;
  automatic?: boolean;
  change: (value: string) => void;
  playing?: string;
  preview: (preset?: Preset) => void;
}) {
  const id = useId();
  const [typing, setTyping] = useState(false);
  const preset = VOICES.find(item => item.id === value);
  const profile = roles.find(item => item.voice === value);
  const isCustom = typing || Boolean(value && !profile && !preset);
  const choice = mixed ? "mixed" : isCustom ? "custom" : value ? `voice-${value}` : "";
  const action =
    playing === value
      ? t("audio.voiceLibrary.stopPreviewNamed", { 0: label })
      : t("audio.voiceLibrary.previewNamed", { 0: label });
  return (
    <Field>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <div className="drama-cast-controls">
        <Select
          id={id}
          aria-label={label}
          value={choice}
          onChange={event => {
            const next = event.target.value;
            preview();
            setTyping(next === "custom");
            change(next.startsWith("voice-") ? next.slice("voice-".length) : "");
          }}
        >
          {mixed ? (
            <option value="mixed" disabled>
              {t("drama.mixedCasting")}
            </option>
          ) : null}
          <option value="">{t(automatic ? "drama.castAvailable" : "drama.castDefault")}</option>
          {roles.length ? (
            <optgroup label={t("drama.profileVoices")}>
              {roles.map(item => (
                <option value={`voice-${item.voice}`} key={item.voice}>
                  {item.name}
                </option>
              ))}
            </optgroup>
          ) : null}
          <optgroup label={t("drama.presetVoices")}>
            {VOICES.filter(item => !roles.some(role => role.voice === item.id)).map(item => (
              <option key={item.id} value={`voice-${item.id}`}>
                {getVoiceDisplayName(item)}
              </option>
            ))}
          </optgroup>
          <option value="custom">{t("drama.customVoice")}</option>
        </Select>
        {preset?.previewUrl && !isCustom ? (
          <Button
            type="button"
            aria-label={action}
            title={action}
            size="icon"
            variant="outline"
            onClick={() => preview(playing === value ? undefined : preset)}
          >
            {playing === value ? <Stop weight="fill" aria-hidden /> : <Play weight="fill" aria-hidden />}
          </Button>
        ) : null}
      </div>
      {isCustom ? (
        <Input
          aria-label={t("drama.speakerId", { name: label })}
          value={value}
          maxLength={240}
          placeholder={t("drama.customVoice")}
          required
          onChange={event => change(event.target.value)}
        />
      ) : null}
    </Field>
  );
}

export function profileVoices(profiles: CharacterProfile[]) {
  const names = new Map<string, Set<string>>();
  for (const profile of profiles) {
    const voice = profile.content.voice?.speakerId?.trim();
    if (!voice || profile.archived) continue;
    const aliases = names.get(voice) ?? new Set<string>();
    aliases.add(profile.content.name);
    names.set(voice, aliases);
  }
  return Array.from(names, ([voice, aliases]) => ({ name: [...aliases].join(" / "), voice }));
}

export function DramaCasting({
  projectId,
  document,
  patch,
  disabled,
  suggestions,
}: {
  projectId: string;
  document: ComicDramaDocument;
  patch: (update: DramaUpdate) => void;
  disabled: boolean;
  suggestions?: ReadonlyMap<string, string>;
}) {
  const [draft, setDraft] = useState<Map<string, string>>();
  const [sample, setSample] = useState<Preset>();
  const [failed, setFailed] = useState<string>();
  const characters = useQuery({ ...characterQueryOptions(projectId), enabled: !!draft });
  const roles = profileVoices(characters.data?.characters ?? []);
  const speakers = draft ? cast(document) : [];
  useEffect(() => {
    if (!sample?.previewUrl) return;
    // Only an explicit audition contacts the public sample library. No provider key is needed.
    const audio = new Audio(sample.previewUrl);
    let current = true;
    audio.onended = () => {
      if (current) setSample(undefined);
    };
    void audio.play().catch(() => {
      if (current) {
        setSample(undefined);
        setFailed(getVoiceDisplayName(sample));
      }
    });
    return () => {
      current = false;
      audio.onended = null;
      audio.pause();
    };
  }, [sample]);
  function change(speaker: string, voice: string) {
    setDraft(values => new Map(values).set(speaker, voice));
  }
  function close() {
    setSample(undefined);
    setFailed(undefined);
    setDraft(undefined);
  }
  const preview = (preset?: Preset) => {
    setFailed(undefined);
    setSample(preset);
  };
  const voiceProps = { roles, playing: sample?.id, preview };
  return (
    <>
      <Button
        type="button"
        size="sm"
        variant="ghost"
        className="drama-casting"
        onClick={() => setDraft(new Map())}
        disabled={disabled}
        title={t("drama.cast")}
        aria-label={t("drama.cast")}
      >
        <Microphone aria-hidden />
        <span>{t("drama.cast")}</span>
      </Button>
      {draft ? (
        <Dialog
          title={t("drama.cast")}
          description={t("drama.castTip")}
          compact
          onClose={close}
          onSubmit={event => {
            event.preventDefault();
            if (disabled || !draft.size) return;
            const values = new Map(Array.from(draft, ([key, value]) => [key, value.trim()]));
            patch(current => recast(current, values));
            close();
          }}
          footer={
            <>
              <Button type="button" variant="outline" onClick={close}>
                {t("common.cancel")}
              </Button>
              <Button type="submit" disabled={disabled || !draft.size}>
                {t("drama.castApply")}
              </Button>
            </>
          }
        >
          {failed ? <Notice tone="danger">{t("audio.voiceLibrary.previewFailed", { 0: failed })}</Notice> : null}
          {characters.error ? <Notice tone="warning">{characters.error.message}</Notice> : null}
          <VoiceChoice
            {...voiceProps}
            label={t("comicDrama.narrationVoice")}
            value={draft.get("") ?? document.narrationVoice}
            mixed={false}
            change={voice => change("", voice)}
          />
          {speakers.map(item => (
            <VoiceChoice
              key={item.speaker}
              {...voiceProps}
              label={`${item.speaker} · ${t("drama.lineCount", { count: item.count })}`}
              automatic={suggestions?.has(item.speaker)}
              value={
                draft.get(item.speaker) ??
                (item.voices.size > 1 ? "" : [...item.voices][0] || suggestions?.get(item.speaker) || "")
              }
              mixed={item.voices.size > 1 && !draft.has(item.speaker)}
              change={voice => change(item.speaker, voice)}
            />
          ))}
        </Dialog>
      ) : null}
    </>
  );
}
