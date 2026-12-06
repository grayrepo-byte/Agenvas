import type { Task } from "../api/client";
import { UiArtwork, type UiArtworkKind } from "./UiArtwork";
import "./TaskStatusArtwork.css";

const ARTWORK = {
  queued: "task-queued",
  generating: "task-generating",
  failed: "preview-error",
  canceled: "task-canceled",
} as const satisfies Record<string, UiArtworkKind>;

const PHASES: Partial<Record<Task["status"], keyof typeof ARTWORK>> = {
  READY: "queued",
  SUBMITTING: "generating",
  RUNNING: "generating",
  WAITING_PROVIDER: "generating",
  FAILED: "failed",
  CANCELED: "canceled",
};

/** Only confirmed task statuses have artwork. Callers retain their localized status and actions. */
export function taskArtworkPhase(status: Task["status"] | undefined) {
  return status ? PHASES[status] : undefined;
}

export function TaskStatusArtwork({ status }: { status?: Task["status"] }) {
  const phase = taskArtworkPhase(status);
  if (!phase) return null;

  return (
    <span className="task-status-artwork" data-task-phase={phase} aria-hidden="true">
      <UiArtwork kind={ARTWORK[phase]} />
    </span>
  );
}
