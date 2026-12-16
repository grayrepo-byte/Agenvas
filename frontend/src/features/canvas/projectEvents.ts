import { subscribeScopedEvents, type EventCallbacks, type EventDependencies } from "@/shared/api/projectEvents";
import { getProjectSnapshot, type ProjectSnapshot } from "../../shared/api/client";
import { ASSISTANT_STREAM_EVENT_TYPES, isAssistantStreamEvent } from "./agentRunStream";

const supportedTypes = [
  "artifact.created",
  "artifact.version.created",
  "artifact.resource_default_version.changed",
  "media.draft.changed",
  "subtitle.draft.changed",
  "asset.ready",
  "canvas.items.changed",
  "canvas.edited",
  "canvas.item.selected_version.changed",
  "canvas.connection.created",
  "canvas.connection.deleted",
  "agent.instance.changed",
  "agent.conversation.changed",
  "agent.run.changed",
  "agent.media.approval.changed",
  "storyboard.changed",
  "character.profile.changed",
  "character.bindings.changed",
  ...ASSISTANT_STREAM_EVENT_TYPES,
  "llm.turn.requested",
  "llm.turn.recorded",
  "usage.changed",
  "task.changed",
  "task.status.changed",
  "project.changed",
] as const;

export type { EventSyncStatus } from "@/shared/api/projectEvents";

/** Canvas recovery refreshes a full snapshot, including layout and tool state. */
export function subscribeProjectEvents(
  projectId: string,
  initialSequence: number,
  callbacks: EventCallbacks<ProjectSnapshot>,
  dependencies?: EventDependencies<ProjectSnapshot>,
) {
  return subscribeScopedEvents(
    projectId,
    initialSequence,
    callbacks,
    {
      supportedTypes,
      isStreamEvent: isAssistantStreamEvent,
      loadSnapshot: getProjectSnapshot,
    },
    dependencies,
  );
}
