import { useQuery } from "@tanstack/react-query";
import { getVideoCompositionCapabilities } from "@/shared/api/client";

/** Planning views share the current limits. Recheck them when entering the export editor. */
export function useDramaDeliveryLimits(projectId: string, { enabled = true, refresh = false } = {}) {
  return useQuery({
    queryKey: ["video-composition-capabilities", projectId],
    queryFn: ({ signal }) => getVideoCompositionCapabilities(projectId, signal),
    enabled,
    retry: false,
    refetchOnMount: refresh ? "always" : true,
    refetchOnWindowFocus: false,
  });
}
