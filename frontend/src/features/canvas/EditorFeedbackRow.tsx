import type { Task } from "@/shared/api/client";
import { ActivityIndicator } from "@/shared/ui/ActivityIndicator";
import { CheckCircle, Info, WarningCircle } from "@/shared/ui/icons";
import { TaskStatusIcon } from "@/shared/ui/TaskStatusIcon";
import type { ReactNode } from "react";
import "./EditorFeedbackRow.css";

/** 画布内的紧凑状态行，操作和状态文字同行。 */
export function EditorFeedbackRow({
  children,
  action,
  ariaLabel,
  taskStatus,
  tone = "neutral",
  title,
}: {
  children?: ReactNode;
  action?: ReactNode;
  ariaLabel?: string;
  taskStatus?: Task["status"];
  tone?: "neutral" | "loading" | "warning" | "danger" | "success";
  title?: string;
}) {
  const Icon = tone === "warning" || tone === "danger" ? WarningCircle : tone === "success" ? CheckCircle : Info;
  return (
    <div
      className="editor-feedback-row"
      data-tone={tone}
      role={tone === "danger" ? "alert" : "status"}
      aria-label={ariaLabel}
    >
      {taskStatus ? (
        <TaskStatusIcon status={taskStatus} animated={tone === "loading"} />
      ) : tone === "loading" ? (
        <ActivityIndicator className="editor-feedback-icon" />
      ) : (
        <Icon className="editor-feedback-icon" aria-hidden="true" />
      )}
      <div className="editor-feedback-copy">
        {title ? <strong>{title}</strong> : null}
        {children ? <span>{children}</span> : null}
      </div>
      {action ? <div className="editor-feedback-action">{action}</div> : null}
    </div>
  );
}
