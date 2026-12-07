import type { Task } from "../api/client";
import { CircleNotch, Clock, Stop, WarningCircle } from "./icons";
import "./PlaceholderIcon.css";

const ICONS = { queued: Clock, generating: CircleNotch, failed: WarningCircle, canceled: Stop };

const PHASES: Partial<Record<Task["status"], keyof typeof ICONS>> = {
  READY: "queued",
  SUBMITTING: "generating",
  RUNNING: "generating",
  WAITING_PROVIDER: "generating",
  FAILED: "failed",
  CANCELED: "canceled",
};

export function taskStatusPhase(status: Task["status"] | undefined) {
  return status ? PHASES[status] : undefined;
}

/** 图标只表示已确认的任务状态，文案与恢复操作由调用方提供。 */
export function TaskStatusIcon({ status }: { status?: Task["status"] }) {
  const phase = taskStatusPhase(status);
  if (!phase) return null;

  const Icon = ICONS[phase];
  return <Icon className="ui-placeholder-icon task-status-icon" data-task-phase={phase} aria-hidden="true" />;
}
