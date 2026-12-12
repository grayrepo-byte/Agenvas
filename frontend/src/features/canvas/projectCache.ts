import type { QueryClient } from "@tanstack/react-query";
import type { ProjectEvent, ProjectSnapshot } from "../../shared/api/client";
import { applyAssistantStreamEvent, isAssistantStreamEvent, restoreAssistantStreams } from "./agentRunStream";

const HISTORY_QUERY_PREFIXES = [
  "run-history",
  "agent-conversations",
  "conversation-runs",
  "run-history-tasks",
  "run-actions",
  "run-media-approvals",
] as const;

/** Updates the workspace cache after validated project events or snapshot recovery. */
export function projectCacheCallbacks(queryClient: QueryClient, projectId: string) {
  function invalidate(...prefixes: string[]) {
    for (const prefix of prefixes) {
      void queryClient.invalidateQueries({ queryKey: [prefix, projectId] });
    }
  }

  function invalidateRunState(runId: unknown) {
    for (const prefix of ["run-history-tasks", "run-actions", "run-tasks"]) {
      void queryClient.invalidateQueries({
        queryKey: typeof runId === "string" ? [prefix, projectId, runId] : [prefix, projectId],
      });
    }
  }

  return {
    onChange: (event: ProjectEvent) => {
      if (isAssistantStreamEvent(event.type)) {
        const needsRecovery = applyAssistantStreamEvent(queryClient, projectId, event);
        if (needsRecovery) invalidate("snapshot");
        if (needsRecovery || event.type !== "agent.turn.stream.delta") invalidateRunState(event.payload.runId);
        return;
      }
      if (event.type === "storyboard.changed") {
        invalidate("storyboard", "storyboard-revisions", "storyboard-media-approvals");
      }
      if (event.type === "comic_drama.changed") invalidate("comic-drama");
      if (event.type === "agent.media.approval.changed") {
        invalidate("storyboard-media-approvals");
        void queryClient.invalidateQueries({
          queryKey:
            typeof event.payload.runId === "string"
              ? ["run-media-approvals", projectId, event.payload.runId]
              : ["run-media-approvals", projectId],
        });
        invalidate("snapshot");
        invalidateRunState(event.payload.runId);
      }
      if (event.type === "llm.turn.requested" || event.type === "llm.turn.recorded") {
        invalidate("snapshot");
        invalidateRunState(event.payload.runId);
      }
      if (event.type.startsWith("canvas.") || event.type === "task.status.changed") {
        invalidate("canvas-media-versions");
      }
      if (event.type.startsWith("canvas.")) invalidate("canvas-editor");
      if (event.type.startsWith("artifact.") || event.type === "task.status.changed") invalidate("project-resources");
      if (event.type === "canvas.edited" && event.payload.operation === "DUPLICATE") {
        invalidate("canvas-connections", "media-draft", "artifacts");
      }
      if (
        event.type.startsWith("artifact.") ||
        event.type.startsWith("canvas.") ||
        event.type === "agent.instance.changed"
      ) {
        invalidate("canvas");
        if (event.type.startsWith("artifact.")) {
          // Reference pickers have their own catalog/history caches outside the canvas projection.
          invalidate("artifacts");
          if (event.type === "artifact.created" || event.type === "artifact.version.created") {
            void queryClient.invalidateQueries({ queryKey: ["artifact-versions", projectId, event.aggregateId] });
          }
        }
        if (event.type.startsWith("canvas.connection.") || event.type === "canvas.items.changed") {
          invalidate("canvas-connections", "media-draft");
        }
        if (event.type === "agent.instance.changed") invalidate("snapshot");
        if (event.type.startsWith("artifact.")) invalidate("media-draft");
        if (event.type === "canvas.item.selected_version.changed" && typeof event.payload.canvasItemId === "string") {
          void queryClient.invalidateQueries({
            queryKey: ["media-draft", projectId, event.payload.canvasItemId],
          });
          if (typeof event.payload.artifactId === "string") {
            void queryClient.invalidateQueries({
              queryKey: ["artifact-versions", projectId, event.payload.artifactId],
            });
          }
        }
      }
      if (event.type === "character.profile.changed") invalidate("canvas");
      if (event.type === "project.changed") invalidate("projects");
      if (
        event.type === "task.status.changed" ||
        event.type === "agent.run.changed" ||
        event.type === "agent.conversation.changed"
      ) {
        invalidate("snapshot", ...HISTORY_QUERY_PREFIXES);
      }
      const activeRunId = queryClient.getQueryData<ProjectSnapshot>(["snapshot", projectId])?.activeRun?.id;
      if (event.type === "task.status.changed" && event.payload.artifactId) {
        invalidate("canvas", "media-draft");
      }
      if (event.type.startsWith("task.") && activeRunId) {
        void queryClient.invalidateQueries({ queryKey: ["run-tasks", projectId, activeRunId] });
      }
      if (event.type === "task.status.changed") {
        invalidate("direct-media-tasks", "direct-media-queue", "storyboard-media-approvals");
      }
      if (event.type === "media.draft.changed") invalidate("media-draft", "canvas-connections");
      if (event.type === "subtitle.draft.changed") invalidate("subtitle-drafts");
      if (event.type === "task.status.changed" && typeof event.payload.subtitleId === "string")
        invalidate("subtitle-drafts", "task");
      if (event.type === "usage.changed") invalidate("project-usage");
      // Character review depends on the current draft and exact selected result, not
      // just profile mutations. Reconnect recovery refreshes the same projection below.
      if (
        event.type.startsWith("character.") ||
        event.type.startsWith("canvas.") ||
        event.type === "media.draft.changed" ||
        event.type === "artifact.version.created"
      ) {
        invalidate("project-characters");
      }
    },
    onSnapshot: (fresh: ProjectSnapshot) => {
      queryClient.setQueryData(["snapshot", projectId], fresh);
      queryClient.setQueryData(["projects", projectId], fresh.project);
      queryClient.setQueryData(["canvas", projectId], fresh.canvas);
      queryClient.setQueryData(["canvas-connections", projectId], { items: fresh.connections });
      restoreAssistantStreams(queryClient, projectId, fresh.activeTasks);
      // The snapshot contains the current workspace, but not historical panels or lists.
      // A missed event may have changed any of them while the stream was unavailable.
      invalidate(
        ...HISTORY_QUERY_PREFIXES,
        "run-tasks",
        "direct-media-tasks",
        "media-draft",
        "canvas-media-versions",
        "project-usage",
        "storyboard",
        "storyboard-revisions",
        "storyboard-media-approvals",
        "comic-drama",
        "project-characters",
        "canvas-editor",
        "project-resources",
        "artifacts",
        "artifact-versions",
        "subtitle-drafts",
        "task",
      );
    },
  };
}
