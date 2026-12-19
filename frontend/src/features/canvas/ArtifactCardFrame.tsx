import { LockSimple, Stack } from "@/shared/ui/icons";
import { NodeToolbar, Position, useStore } from "@xyflow/react";
import type { KeyboardEvent, ReactNode } from "react";
import type { CanvasItem } from "../../shared/api/client";
import { t, useLocale } from "../../shared/i18n";
import { CanvasItemTitleEditor } from "./CanvasItemTitleEditor";
import "./ArtifactCardFrame.css";

const VIEWPORT_MARGIN = 16;

/** A change of aspect ratio can move the anchored toolbar under a header.
 * Slide it only as far as a clear gap, keeping the card centre beneath it. */
function watchToolbar(toolbar: HTMLDivElement | null) {
  const anchor = toolbar?.parentElement;
  const shell = anchor?.closest(".workspace-shell");
  if (!toolbar || !anchor || !shell) return;
  const headers = [
    ...shell.querySelectorAll(".workspace-header-identity, .workspace-header-actions, .workspace-header-notices"),
  ];
  const place = () => {
    const rect = anchor.getBoundingClientRect();
    const origin = rect.left;
    const left = VIEWPORT_MARGIN;
    const right = window.innerWidth - VIEWPORT_MARGIN;
    const obstacles = headers.map(header => header.getBoundingClientRect());
    const row = obstacles.filter(other => other.top < rect.bottom && other.bottom > rect.top);
    const clear = (x: number) => row.every(other => x + rect.width <= other.left || x >= other.right);
    let shift = 0;
    if (!clear(origin)) {
      const candidates = row.flatMap(other => [
        other.left - VIEWPORT_MARGIN - rect.width,
        other.right + VIEWPORT_MARGIN,
      ]);
      for (const x of candidates) {
        const dx = x - origin;
        if (x < left || x + rect.width > right || Math.abs(dx) > rect.width / 2 || !clear(x)) continue;
        if (!shift || Math.abs(dx) < Math.abs(shift)) shift = dx;
      }
    }
    // The entrance animation owns translate for its first 180ms.
    toolbar.style.left = shift ? `${shift}px` : "";
  };
  // React Flow positions the portal via transform. Read its unshifted bounds
  // and move only the contents, so the correction can't feed back into itself.
  const moved = new MutationObserver(place);
  moved.observe(anchor, { attributes: true, attributeFilter: ["style"] });
  const resized = new ResizeObserver(place);
  resized.observe(anchor);
  headers.forEach(header => resized.observe(header));
  window.addEventListener("resize", place);
  place();
  return () => {
    moved.disconnect();
    resized.disconnect();
    window.removeEventListener("resize", place);
  };
}

// The caption scales with the canvas, while NodeToolbar offsets are screen pixels.
// Subscribe only while this card owns the visible toolbar.
function CardToolbar({ className, children }: { className: string; children: ReactNode }) {
  const zoom = useStore(state => state.transform[2]);
  const captionHeight = 20 + 8;
  return (
    <NodeToolbar className={className} position={Position.Top} offset={Math.ceil(captionHeight * zoom) + 12}>
      {children}
    </NodeToolbar>
  );
}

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
  overlapAction,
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
  overlapAction?: ReactNode;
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
      {/* An inactive NodeToolbar still scans every node on each store update. Only subscribe
          while the actions can actually be shown. The card and its editor stay mounted. */}
      {selected && toolbarVisible ? (
        <CardToolbar
          className={`artifact-actions-toolbar nopan nokey${toolbarRaised ? " artifact-card-toolbar-raised" : ""}`}
        >
          <div
            ref={watchToolbar}
            className="artifact-card-toolbar nodrag nowheel"
            role="toolbar"
            aria-label={toolbarLabel ?? t("canvas.card.toolbarLabel", { "0": kindLabel })}
            onKeyDown={moveToolbarFocus}
          >
            <span className="studio-result-label">
              {toolbarStageLabel ?? t(toolbarStage === "draft" ? "canvas.studio.draft" : "canvas.studio.result")}
            </span>
            {overlapAction}
            {toolbar}
          </div>
        </CardToolbar>
      ) : null}
      <article
        className={`artifact-canvas-card nokey ${className}${selected ? " is-selected" : ""}`}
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
          <span className="artifact-caption-stack" title={t("canvas.overlap.title")}>
            <Stack size={14} aria-label={t("canvas.overlap.title")} />
          </span>
          {locked ? <LockSimple className="artifact-card-title-lock" size={13} aria-hidden /> : null}
        </div>
        {children}
      </article>
    </>
  );
}
