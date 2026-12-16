import { useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { getDramaSeries } from "@/shared/api/comicDrama";
import { subscribeScopedEvents } from "@/shared/api/projectEvents";

const SERIES_EVENTS = [
  "artifact.created",
  "artifact.version.created",
  "artifact.resource_default_version.changed",
  "asset.ready",
  "character.profile.changed",
  "character.bindings.changed",
  "comic_drama.changed",
  "comic_drama.production",
  "llm.turn.requested",
  "llm.turn.recorded",
  "usage.changed",
  "task.changed",
  "task.status.changed",
  "project.changed",
] as const;

/** A series snapshot has its own event anchor. Even a missed event must never load a canvas. */
export function useComicDramaEvents(projectId: string, enabled: boolean) {
  const client = useQueryClient();
  useEffect(() => {
    if (!enabled || typeof EventSource === "undefined") return;
    let disposed = false;
    let close: (() => void) | undefined;
    // A burst of chapter saves or task events can arrive before the previous snapshot has
    // finished downloading. Read once more after that request, never repeatedly cancel it.
    const deferred = new Map<string, ReturnType<typeof setTimeout>>();
    const invalidate = (name: string) => {
      if (disposed || deferred.has(name)) return;
      const queryKey = [name, projectId];
      if (client.isFetching({ queryKey, exact: name === "comic-drama" })) {
        deferred.set(
          name,
          setTimeout(() => {
            deferred.delete(name);
            invalidate(name);
          }, 140),
        );
        return;
      }
      void client.invalidateQueries({ queryKey }, { cancelRefetch: false });
    };
    const refresh = () => {
      invalidate("comic-drama");
      invalidate("comic-drama-series");
      invalidate("comic-drama-production");
      invalidate("project-characters");
      invalidate("comic-drama-operations");
      invalidate("comic-drama-resource-index");
    };
    const loadSnapshot = async (id: string) => ({ snapshotSeq: (await getDramaSeries(id)).eventSeq });
    let retry: ReturnType<typeof setTimeout> | undefined;
    const connect = () => {
      void loadSnapshot(projectId).then(
        snapshot => {
          if (disposed) return;
          refresh();
          close = subscribeScopedEvents(
            projectId,
            snapshot.snapshotSeq,
            {
              onChange(event) {
                if (event.type === "character.profile.changed") invalidate("project-characters");
                if (event.type === "comic_drama.changed") invalidate("comic-drama");
                if (event.type === "comic_drama.production") invalidate("comic-drama-production");
                if (event.type === "project.changed") invalidate("comic-drama-series");
                if (event.type === "task.status.changed" || event.type === "task.changed")
                  invalidate("comic-drama-operations");
              },
              onSnapshot: refresh,
              onStatus() {},
            },
            { supportedTypes: SERIES_EVENTS, loadSnapshot },
          );
        },
        () => {
          if (!disposed) retry = setTimeout(connect, 5000);
        },
      );
    };
    connect();
    return () => {
      disposed = true;
      clearTimeout(retry);
      for (const timer of deferred.values()) clearTimeout(timer);
      close?.();
    };
  }, [client, enabled, projectId]);
}
