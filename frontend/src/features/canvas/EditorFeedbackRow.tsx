import { CheckCircle, CircleNotch, Info, WarningCircle } from "@/shared/ui/icons";
import type { ReactNode } from "react";
import "./EditorFeedbackRow.css";

/** 画布内的紧凑状态行，操作和状态文字同行。 */
export function EditorFeedbackRow({
  children,
  action,
  ariaLabel,
  tone = "neutral",
  title,
}: {
  children?: ReactNode;
  action?: ReactNode;
  ariaLabel?: string;
  tone?: "neutral" | "loading" | "warning" | "danger" | "success";
  title?: string;
}) {
  const Icon =
    tone === "loading"
      ? CircleNotch
      : tone === "warning" || tone === "danger"
        ? WarningCircle
        : tone === "success"
          ? CheckCircle
          : Info;
  return (
    <div
      className="editor-feedback-row"
      data-tone={tone}
      role={tone === "danger" ? "alert" : "status"}
      aria-label={ariaLabel}
    >
      <Icon className="editor-feedback-icon" aria-hidden="true" />
      <div className="editor-feedback-copy">
        {title ? <strong>{title}</strong> : null}
        {children ? <span>{children}</span> : null}
      </div>
      {action ? <div className="editor-feedback-action">{action}</div> : null}
    </div>
  );
}
