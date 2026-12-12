import { useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { getProjectSnapshot } from "@/shared/api/client";
import { subscribeProjectEvents } from "../canvas/projectEvents";

export function useComicDramaEvents(projectId: string, enabled: boolean) {
  const client = useQueryClient();
  useEffect(() => {
    if (!enabled) return;
    let disposed = false;
    let close: (() => void) | undefined;
    const workbench = () => void client.invalidateQueries({ queryKey: ["comic-drama", projectId] });
    const characters = () => void client.invalidateQueries({ queryKey: ["project-characters", projectId] });
    const operations = () => void client.invalidateQueries({ queryKey: ["comic-drama-operations", projectId] });
    void getProjectSnapshot(projectId).then(
      snapshot => {
        if (disposed) return;
        workbench();
        close = subscribeProjectEvents(projectId, snapshot.snapshotSeq, {
          onChange(event) {
            if (event.type === "character.profile.changed") characters();
            if (event.type === "comic_drama.changed") workbench();
            if (event.type === "task.status.changed" || event.type === "task.changed") operations();
          },
          onSnapshot() {
            characters();
            workbench();
            operations();
          },
          onStatus() {},
        });
      },
      () => {
        if (!disposed) workbench();
      },
    );
    return () => {
      disposed = true;
      close?.();
    };
  }, [client, enabled, projectId]);
}
