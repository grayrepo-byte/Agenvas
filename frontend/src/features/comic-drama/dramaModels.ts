import type { DramaSettings, DramaVideoModel } from "@/shared/api/comicDrama";
import { t } from "@/shared/i18n";

const MAX_SHOTS = 60;
const MAX_SHOT_SECONDS = 15;
const MIN_SHOT_SECONDS = 2;
const MAX_SECONDS = 300;

export function modelLimits(model?: DramaVideoModel) {
  const min = Math.max(MIN_SHOT_SECONDS, model?.timed ? model.minimumSeconds : 0);
  const max = Math.min(
    MAX_SHOT_SECONDS,
    model?.timed && model.maximumSeconds > 0 ? model.maximumSeconds : MAX_SHOT_SECONDS,
  );
  const takes = model?.shotDurations?.length
    ? model.shotDurations.filter(n => n >= min && n <= max)
    : Array.from({ length: Math.max(0, max - min + 1) }, (_, index) => min + index);
  return { min: takes[0] ?? min, max: takes.at(-1) ?? max, takes };
}

export function requiresDubbing(model?: DramaVideoModel) {
  return !!model?.requiredAudio || model?.nativeAudio === "UNAVAILABLE";
}

export function modelUnavailable(model: DramaVideoModel) {
  const { takes } = modelLimits(model);
  if (!takes.length) return t("drama.modelDurationIncompatible");
  switch (model.limitation) {
    case "NO_PROMPT":
      return t("drama.modelNoPrompt");
    case "VIDEO_REQUIRED":
      return t("drama.modelNeedsVideo");
    case "MULTIPLE_REFERENCES":
      return t("drama.modelNeedsReferences");
    case "PARAMETER_REQUIRED":
      return t("drama.modelNeedsParameters");
    default:
      return "";
  }
}

/** A saved choice must stay visible if a connection is disabled. Switching providers changes
 * both the inputs and the bill, so only an unset preference can inherit a new default. */
export function pickVideoModel(models: readonly DramaVideoModel[], id?: string) {
  if (id) return models.find(model => model.id === id);
  const usable = models.filter(model => !modelUnavailable(model));
  return usable.find(model => model.preferred) ?? usable.find(model => model.textToVideo && !model.mock) ?? usable[0];
}

export function videoWorkflow(model: DramaVideoModel) {
  if (model.mock) return t("drama.demoWorkflow");
  if (model.requiredImages && model.requiredAudio) return t("drama.workflowMixed");
  if (model.requiredAudio) return t("drama.workflowAudio");
  if (model.requiredImages || !model.textToVideo) return t("drama.workflowImage");
  return t("drama.workflowText");
}

export function workflowDetails(model: DramaVideoModel) {
  const limitation = modelUnavailable(model);
  if (limitation) return `${model.connection} · ${limitation}`;
  const { min, max } = modelLimits(model);
  return [
    model.connection,
    videoWorkflow(model),
    model.timed
      ? model.shotDurations?.length
        ? t("drama.duration", { seconds: model.shotDurations.join(" / ") })
        : min === max
          ? t("drama.duration", { seconds: min })
          : t("drama.modelRange", { min, max })
      : t("drama.modelTiming"),
  ].join(" · ");
}

export function selectVideoModel(settings: DramaSettings, model?: DramaVideoModel): DramaSettings {
  if (!model || modelUnavailable(model)) return settings;
  const { max, takes } = modelLimits(model);
  const shotSeconds = takes.find(n => n >= settings.shotSeconds) ?? max;
  return {
    ...settings,
    videoCapabilityId: model.id,
    shotSeconds,
    originalAudio: requiresDubbing(model) ? false : settings.originalAudio,
    targetSeconds: Math.min(settings.targetSeconds, maxEpisodeLength(shotSeconds)),
  };
}

export function maxEpisodeLength(shotSeconds: number) {
  return Math.min(MAX_SECONDS, shotSeconds * MAX_SHOTS);
}

export function seriesEstimate(settings: DramaSettings, episodes = settings.episodeCount) {
  return durationEstimate(
    episodes * settings.targetSeconds,
    episodes * Math.ceil(settings.targetSeconds / settings.shotSeconds),
  );
}

export function durationEstimate(seconds: number, takes: number) {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const rest = seconds % 60;
  const duration = [
    hours ? t("drama.hours", { count: hours }) : "",
    minutes ? t("drama.minutes", { count: minutes }) : "",
    rest ? t("drama.duration", { seconds: rest }) : "",
  ]
    .filter(Boolean)
    .join(" ");
  return { duration, takes };
}
