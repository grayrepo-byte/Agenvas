import type { ReactNode } from "react";
import type { DramaSettings } from "@/shared/api/comicDrama";
import { t } from "@/shared/i18n";
import { CaretDown, Clock, SlidersHorizontal, Stack, MagicWand } from "@/shared/ui/icons";
import { Select } from "@/shared/ui/Select";
import { Button } from "@/shared/ui/primitives/button";
import { Checkbox } from "@/shared/ui/primitives/checkbox";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/shared/ui/primitives/field";
import { Popover, PopoverContent, PopoverHeader, PopoverTitle, PopoverTrigger } from "@/shared/ui/primitives/popover";
import { ToggleGroup, ToggleGroupItem } from "@/shared/ui/primitives/toggle-group";

import { DramaVideoSelect, useVideoCatalog } from "./DramaVideoSelect";
import {
  maxEpisodeLength,
  modelLimits,
  pickVideoModel,
  requiresDubbing,
  selectVideoModel,
  seriesEstimate,
} from "./dramaModels";

type Props = {
  value: DramaSettings;
  change: (settings: DramaSettings) => void;
  disabled?: boolean;
};

export function ModeSelect({ value, change, disabled }: Props) {
  return (
    <Select
      className="drama-mode"
      density="compact"
      variant="ghost"
      icon={value.mode === "CONTINUOUS" ? <MagicWand aria-hidden /> : <Stack aria-hidden />}
      value={value.mode}
      aria-label={t("drama.mode")}
      disabled={disabled}
      onChange={event => change({ ...value, mode: event.target.value === "GUIDED" ? "GUIDED" : "CONTINUOUS" })}
      optionDetails={{
        GUIDED: { description: t("drama.guidedDetail") },
        CONTINUOUS: { description: t("drama.continuousDetail") },
      }}
    >
      <option value="CONTINUOUS">{t("drama.continuous")}</option>
      <option value="GUIDED">{t("drama.guided")}</option>
    </Select>
  );
}

export function DramaSettingsControls({
  value,
  change,
  disabled,
  episodes = true,
  timing = true,
  summary,
  children,
  creating = false,
  scriptTiming,
}: Props & {
  scriptTiming?: { auto: boolean; choose: (fixed: boolean) => void };
  creating?: boolean;
  episodes?: boolean;
  timing?: boolean;
  summary?: boolean;
  children?: ReactNode;
}) {
  const catalog = useVideoCatalog(value.aspectRatio);
  const candidates = catalog.data ?? [];
  const model = pickVideoModel(candidates, value.videoCapabilityId);
  const { takes } = modelLimits(model);
  const estimate = seriesEstimate(value);
  const durations = Array.from(new Set([15, 30, 45, 60, 90, 120, 180, 240, 300, value.targetSeconds]))
    .sort((a, b) => a - b)
    .filter(seconds => seconds <= maxEpisodeLength(value.shotSeconds));
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size={summary ? "sm" : "icon-sm"}
          type="button"
          disabled={disabled}
          aria-label={t("drama.settings")}
          title={t("drama.settings")}
        >
          {summary ? (
            <>
              <Clock aria-hidden />
              {episodes ? t("drama.epCount", { count: value.episodeCount }) + " · " : null}
              {scriptTiming?.auto ? t("drama.autoLength") : t("drama.duration", { seconds: value.targetSeconds })}
              <CaretDown aria-hidden />
            </>
          ) : (
            <SlidersHorizontal aria-hidden />
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent className="app-page drama-settings-popover" align="start" collisionPadding={14}>
        <PopoverHeader>
          <PopoverTitle>{t("drama.settings")}</PopoverTitle>
          <span>
            {value.aspectRatio} · {value.resolution}
          </span>
        </PopoverHeader>
        <FieldGroup>
          {children}
          {!creating ? (
            <Field>
              <FieldLabel>{t("drama.videoModel")}</FieldLabel>
              <DramaVideoSelect
                models={candidates}
                modelId={value.videoCapabilityId ?? model?.id}
                change={id => change(selectVideoModel(value, pickVideoModel(candidates, id)))}
                loading={catalog.isPending}
                disabled={disabled}
              />
            </Field>
          ) : null}
          {timing && episodes ? (
            <div className="drama-durations">
              {(
                [
                  [1, 60],
                  [12, 60],
                  [24, 180],
                  [60, 300],
                ] as const
              ).map(([count, seconds]) =>
                seconds <= maxEpisodeLength(value.shotSeconds) ? (
                  <Button
                    key={count}
                    variant="outline"
                    size="sm"
                    type="button"
                    aria-pressed={value.episodeCount === count && value.targetSeconds === seconds}
                    onClick={() => change({ ...value, episodeCount: count, targetSeconds: seconds })}
                  >
                    {t("drama.episodePreset", { count, minutes: seconds / 60 })}
                  </Button>
                ) : null,
              )}
            </div>
          ) : null}
          {timing ? (
            <div className="drama-settings-pair">
              {episodes ? (
                <Field>
                  <FieldLabel>{t("drama.count")}</FieldLabel>
                  <Select
                    aria-label={t("drama.count")}
                    value={value.episodeCount}
                    onChange={event => change({ ...value, episodeCount: Number(event.target.value) })}
                  >
                    {Array.from({ length: 100 }, (_, index) => (
                      <option key={index + 1} value={index + 1}>
                        {t("drama.epCount", { count: index + 1 })}
                      </option>
                    ))}
                  </Select>
                </Field>
              ) : null}
              <Field>
                <FieldLabel>{t("drama.length")}</FieldLabel>
                <Select
                  aria-label={t("drama.length")}
                  value={scriptTiming?.auto ? "AUTO" : value.targetSeconds}
                  onChange={event => {
                    const selection = event.target.value;
                    scriptTiming?.choose(selection !== "AUTO");
                    if (selection !== "AUTO") change({ ...value, targetSeconds: Number(selection) });
                  }}
                >
                  {scriptTiming ? <option value="AUTO">{t("drama.autoLength")}</option> : null}
                  {durations.map(n => (
                    <option key={n} value={n}>
                      {t("drama.duration", { seconds: n })}
                    </option>
                  ))}
                </Select>
              </Field>
            </div>
          ) : null}
          {scriptTiming?.auto ? (
            <FieldDescription>
              {t("drama.autoLengthHint", { seconds: maxEpisodeLength(value.shotSeconds) })}
            </FieldDescription>
          ) : null}
          {timing ? (
            <Field>
              <FieldLabel>{t("drama.takeDuration")}</FieldLabel>
              <Select
                aria-label={t("drama.takeDuration")}
                value={value.shotSeconds}
                onChange={event => {
                  const shotSeconds = Number(event.target.value);
                  change({
                    ...value,
                    shotSeconds,
                    targetSeconds: Math.min(value.targetSeconds, maxEpisodeLength(shotSeconds)),
                  });
                }}
              >
                {takes.map(seconds => (
                  <option key={seconds} value={seconds}>
                    {t("drama.duration", { seconds })}
                  </option>
                ))}
              </Select>
              <FieldDescription>
                {model && !model.timed ? t("drama.fixedWorkflowTiming") : t("drama.takeDurationHint")}
              </FieldDescription>
            </Field>
          ) : null}
          {timing && episodes ? <p className="drama-runtime-estimate">{t("drama.seriesEstimate", estimate)}</p> : null}
          <Field>
            <FieldLabel>{t("drama.soundMode")}</FieldLabel>
            <ToggleGroup
              type="single"
              variant="outline"
              value={value.originalAudio ? "ORIGINAL" : "DUB"}
              aria-label={t("drama.soundMode")}
              onValueChange={mode => {
                if (mode) change({ ...value, originalAudio: mode === "ORIGINAL" });
              }}
            >
              <ToggleGroupItem value="DUB">{t("drama.smartDub")}</ToggleGroupItem>
              <ToggleGroupItem value="ORIGINAL" disabled={requiresDubbing(model)}>
                {t("drama.nativeSound")}
              </ToggleGroupItem>
            </ToggleGroup>
            <FieldDescription>
              {model?.requiredAudio
                ? t("drama.needsSpeech")
                : requiresDubbing(model)
                  ? t("drama.onlyDubbing")
                  : value.originalAudio
                    ? model?.nativeAudio === "REQUIRES_1080P"
                      ? t("drama.nativeHd")
                      : t("drama.nativeHint")
                    : t("drama.dubHint")}
            </FieldDescription>
          </Field>
          <Field>
            <FieldLabel>{t("drama.resolution")}</FieldLabel>
            <ToggleGroup
              type="single"
              variant="outline"
              value={value.resolution}
              aria-label={t("drama.resolution")}
              onValueChange={resolution => {
                if (resolution === "720P" || resolution === "1080P" || resolution === "2160P")
                  change({ ...value, resolution });
              }}
            >
              {["720P", "1080P", "2160P"].map(resolution => (
                <ToggleGroupItem value={resolution} key={resolution}>
                  {resolution}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          </Field>
          <Field>
            <FieldLabel>
              <Checkbox
                checked={value.burnCaptions}
                onCheckedChange={checked => change({ ...value, burnCaptions: checked === true })}
              />
              {t("drama.burn")}
            </FieldLabel>
            <FieldDescription>{t("drama.subtitleHint")}</FieldDescription>
          </Field>
        </FieldGroup>
      </PopoverContent>
    </Popover>
  );
}
