import { useQuery } from "@tanstack/react-query";
import { getDramaVideoModels, type DramaSettings, type DramaVideoModel } from "@/shared/api/comicDrama";
import { t } from "@/shared/i18n";
import { VideoCamera } from "@/shared/ui/icons";
import { Select } from "@/shared/ui/Select";
import { modelUnavailable, workflowDetails } from "./dramaModels";

export function useVideoCatalog(aspectRatio: DramaSettings["aspectRatio"], enabled = true) {
  return useQuery({
    queryKey: ["drama-video-models", aspectRatio],
    queryFn: ({ signal }) => getDramaVideoModels(aspectRatio, signal),
    enabled,
    staleTime: 15_000,
    retry: false,
  });
}

export function DramaVideoSelect({
  models,
  modelId,
  disabled,
  change,
  compact = false,
  loading = false,
}: {
  models: readonly DramaVideoModel[];
  modelId?: string;
  disabled?: boolean;
  change: (id: string) => void;
  compact?: boolean;
  loading?: boolean;
}) {
  const current = models.find(model => model.id === modelId);
  const details = Object.fromEntries(models.map(model => [model.id, { description: workflowDetails(model) }]));
  return (
    <Select
      className="drama-video-select"
      icon={<VideoCamera aria-hidden />}
      density={compact ? "compact" : undefined}
      variant={compact ? "ghost" : undefined}
      aria-label={t("drama.videoModel")}
      value={current?.id ?? ""}
      disabled={loading || disabled || !models.length}
      title={current ? workflowDetails(current) : t("drama.videoModel")}
      optionDetails={details}
      onChange={event => change(event.target.value)}
    >
      {!current ? (
        <option disabled value="">
          {loading ? t("common.loading") : modelId ? t("drama.unavailableModel") : t("drama.pickModel")}
        </option>
      ) : null}
      {models.map(model => (
        <option disabled={!!modelUnavailable(model)} value={model.id} key={model.id}>
          {model.name}
        </option>
      ))}
    </Select>
  );
}
