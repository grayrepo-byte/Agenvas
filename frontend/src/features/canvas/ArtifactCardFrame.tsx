import { LockSimple } from "@/shared/ui/icons";
import { NodeToolbar, Position } from "@xyflow/react";
import type { KeyboardEvent, ReactNode } from "react";
import type { CanvasItem } from "../../shared/api/client";
import { t, useLocale } from "../../shared/i18n";
import { CanvasItemTitleEditor } from "./CanvasItemTitleEditor";
import "./ArtifactCardFrame.css";

const TOOLBAR_NODE_GAP = 44;

function moveToolbarFocus(event: KeyboardEvent<HTMLDivElement>) {
  if (
    event.defaultPrevented ||
    event.nativeEvent.isComposing ||
    event.altKey ||
    event.ctrlKey ||
    event.metaKey ||
    event.shiftKey ||
    !["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)
  )
    return;

  // Menus and parameter panels own their keys, including events that bubble through a portal.
  const actions = Array.from(
    event.currentTarget.querySelectorAll<HTMLElement>(
      ":scope > button, :scope > a[href], :scope > :is(.media-version-picker, .text-card-version-picker) > button",
    ),
  ).filter(action => !action.matches(':disabled, [aria-disabled="true"], [hidden]'));
  const current = actions.findIndex(action => action === event.target);
  if (current < 0) return;

  event.preventDefault();
  event.stopPropagation();
  let next = current + (event.key === "ArrowLeft" ? -1 : 1);
  if (event.key === "Home") next = 0;
  if (event.key === "End") next = actions.length - 1;
  actions[(next + actions.length) % actions.length]?.focus({ preventScroll: true });
}

/** Shared media/content surface and node-anchored toolbar; callers own their content and actions. */
export function ArtifactCardFrame({
  title,
  titleIcon,
  kindLabel,
  selected,
  locked,
  toolbar,
  toolbarLabel,
  toolbarRaised = false,
  toolbarVisible = true,
  toolbarStage = "result",
  toolbarStageLabel,
  editableTitle,
  className = "",
  children,
}: {
  title: string;
  kindLabel: string;
  selected: boolean;
  locked: boolean;
  titleIcon?: ReactNode;
  toolbar: ReactNode;
  toolbarLabel?: string;
  toolbarRaised?: boolean;
  toolbarVisible?: boolean;
  toolbarStage?: "draft" | "result";
  toolbarStageLabel?: string;
  editableTitle?: { projectId: string; item: CanvasItem };
  className?: string;
  children: ReactNode;
}) {
  useLocale();
  return (
    <>
      {/* Toolbar portals sit outside the node; exclude their gestures from viewport panning. */}
      <NodeToolbar
        className={`artifact-actions-toolbar nopan${toolbarRaised ? " artifact-card-toolbar-raised" : ""}`}
        isVisible={selected && toolbarVisible ? undefined : false}
        position={Position.Top}
        offset={TOOLBAR_NODE_GAP}
      >
        <div
          className="artifact-card-toolbar nodrag nowheel"
          role="toolbar"
          aria-label={toolbarLabel ?? t("canvas.card.toolbarLabel", { "0": kindLabel })}
          onKeyDown={moveToolbarFocus}
        >
          <span className="studio-result-label">
            {toolbarStageLabel ?? t(toolbarStage === "draft" ? "canvas.studio.draft" : "canvas.studio.result")}
          </span>
          {toolbar}
        </div>
      </NodeToolbar>
      <article
        className={`artifact-canvas-card ${className}${selected ? " is-selected" : ""}`}
        aria-label={`${title} · ${kindLabel}${locked ? t("canvas.card.lockedSuffix") : ""}`}
      >
        <div className="artifact-card-title">
          {titleIcon ? (
            <span className="artifact-card-title-icon" aria-hidden="true">
              {titleIcon}
            </span>
          ) : null}
          {editableTitle ? (
            <CanvasItemTitleEditor {...editableTitle} kindLabel={kindLabel} />
          ) : (
            <span className="artifact-card-caption" title={title}>
              {title}
            </span>
          )}
          {locked ? <LockSimple className="artifact-card-title-lock" size={13} aria-hidden /> : null}
        </div>
        {children}
      </article>
    </>
  );
}
