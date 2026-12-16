import { queryOptions } from "@tanstack/react-query";
import { ApiError, previewVideoComposition, type VideoCompositionRequest } from "@/shared/api/client";

/** A preview is a read-only frame and dialogue schedule. Source versions, trims and timing
 * affect it, playback gain does not. Saving a new manuscript revision must not re-run FFmpeg. */
export function dramaPreviewOptions(projectId: string, request: VideoCompositionRequest, enabled: boolean) {
  const timing = request.music ? { ...request, music: { ...request.music, volume: undefined } } : request;
  return queryOptions({
    queryKey: ["comic-drama-timing", projectId, timing],
    queryFn: ({ signal }) => previewVideoComposition(projectId, request, signal),
    enabled,
    // A canceled editor read may still occupy a server preview slot for a moment.
    // Never apply this policy to media generation, exports or validation errors.
    retry: (failures, error) => failures < 2 && error instanceof ApiError && error.code === "VIDEO_PREVIEW_BUSY",
    retryDelay: attempt => 450 * (attempt + 1),
  });
}
