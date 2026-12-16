import { MiniMap, useReactFlow, useStore } from "@xyflow/react";
import { useState } from "react";
import { ArrowsOut, Keyboard, MapTrifold, Minus, Plus } from "@/shared/ui/icons";
import { t, useLocale } from "../../shared/i18n";
import { Button } from "../../shared/ui/primitives/button";
import { Separator } from "../../shared/ui/primitives/separator";
import {
  Popover,
  PopoverContent,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from "../../shared/ui/primitives/popover";
import { ToolHint, useCanvasPopupFocus } from "./CanvasToolMenu";
import { TooltipProvider } from "../../shared/ui/primitives/tooltip";
import { canvasViewportMotionOptions } from "./canvasViewportMotion";
import type { CanvasViewportNavigation } from "./useCanvasViewportMotion";

/** Subscribe only this small dock to zoom updates, rather than rebuilding the workspace. */
export function CanvasViewportControls({
  hasNodes,
  editorOpen = false,
  navigation,
}: {
  hasNodes: boolean;
  editorOpen?: boolean;
  navigation?: CanvasViewportNavigation;
}) {
  useLocale();
  const flow = useReactFlow();
  const zoom = useStore(state => state.transform[2]);
  const minZoom = useStore(state => state.minZoom);
  const maxZoom = useStore(state => state.maxZoom);
  const [overviewOpen, setOverviewOpen] = useState(false);
  // The editor owns the bottom of the viewport. Restore the user's overview when it closes.
  const overviewAvailable = hasNodes && !editorOpen;
  const showOverview = overviewAvailable && overviewOpen;
  const zoomPercent = Math.round(zoom * 100);
  // Read at action time so changes to the OS preference apply without remounting the canvas.
  const motion = () => canvasViewportMotionOptions("zoom");
  return (
    <TooltipProvider delayDuration={350}>
      {showOverview ? (
        <MiniMap
          className="canvas-overview"
          position="bottom-left"
          pannable
          zoomable
          nodeColor={node =>
            node.style?.visibility === "hidden"
              ? "transparent"
              : node.selected
                ? "var(--ui-accent)"
                : "var(--ui-canvas-minimap-node)"
          }
          nodeStrokeColor={node => (node.style?.visibility === "hidden" ? "transparent" : "var(--ui-border-strong)")}
          maskColor="var(--ui-canvas-minimap-mask)"
        />
      ) : null}
      <div
        className="canvas-viewport-dock nodrag nopan nowheel"
        role="group"
        aria-label={t("canvas.workspace.viewportControls")}
      >
        <ToolHint side="top" label={t("canvas.workspace.zoomOut")}>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={t("canvas.workspace.zoomOut")}
            disabled={zoom <= minZoom + 0.001}
            onClick={() => (navigation ? navigation.zoomOut() : void flow.zoomOut(motion()))}
          >
            <Minus />
          </Button>
        </ToolHint>
        <ToolHint side="top" label={t("canvas.viewport.resetZoom")}>
          <Button
            variant="ghost"
            size="sm"
            className="canvas-zoom-value"
            aria-label={t("canvas.viewport.resetZoom")}
            aria-description={t("canvas.viewport.currentZoom", { 0: zoomPercent })}
            onClick={() => (navigation ? navigation.zoomTo(1) : void flow.zoomTo(1, motion()))}
          >
            {zoomPercent}%
          </Button>
        </ToolHint>
        <ToolHint side="top" label={t("canvas.workspace.zoomIn")}>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={t("canvas.workspace.zoomIn")}
            disabled={zoom >= maxZoom - 0.001}
            onClick={() => (navigation ? navigation.zoomIn() : void flow.zoomIn(motion()))}
          >
            <Plus />
          </Button>
        </ToolHint>
        <Separator orientation="vertical" className="data-[orientation=vertical]:h-4" />
        <ToolHint side="top" label={t("canvas.workspace.fitView")}>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={t("canvas.workspace.fitView")}
            disabled={!hasNodes}
            onClick={() => {
              const options = {
                padding: 0.2,
                maxZoom: 1,
                nodes: flow
                  .getNodes()
                  .filter(node => node.style?.visibility !== "hidden")
                  .map(({ id }) => ({ id })),
              };
              if (navigation) navigation.fit(options);
              else void flow.fitView({ ...options, ...canvasViewportMotionOptions("overview") });
            }}
          >
            <ArrowsOut />
          </Button>
        </ToolHint>
        <ToolHint side="top" label={editorOpen ? t("canvas.viewport.overviewPaused") : t("canvas.workspace.minimap")}>
          <span className="inline-flex">
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={t("canvas.workspace.minimap")}
              aria-description={editorOpen ? t("canvas.viewport.overviewPaused") : undefined}
              aria-pressed={showOverview}
              disabled={!overviewAvailable}
              onClick={() => setOverviewOpen(open => !open)}
            >
              <MapTrifold />
            </Button>
          </span>
        </ToolHint>
        <CanvasShortcuts />
      </div>
    </TooltipProvider>
  );
}

function CanvasShortcuts() {
  const title = t("canvas.viewport.shortcuts");
  const popupFocus = useCanvasPopupFocus();
  const shortcuts = [
    [t("canvas.tools.selectionTool"), "V"],
    [t("canvas.tools.handTool"), "Space"],
    [t("canvas.viewport.pan"), "Space"],
    [t("canvas.viewport.boxSelect"), "Shift"],
    [t("canvas.viewport.selectAll"), "Ctrl/⌘", "A"],
    [t("canvas.edit.duplicate"), "Ctrl/⌘", "D"],
    [t("canvas.edit.copy"), "Ctrl/⌘", "C"],
    [t("canvas.edit.paste"), "Ctrl/⌘", "V"],
    [t("canvas.group.create"), "Ctrl/⌘", "G"],
    [t("canvas.group.ungroup"), "Ctrl/⌘", "Shift", "G"],
    [t("canvas.edit.undo"), "Ctrl/⌘", "Z"],
    [t("canvas.edit.redo"), "Ctrl/⌘", "Shift", "Z"],
  ];
  return (
    <Popover>
      <ToolHint label={title} side="top">
        <PopoverTrigger asChild>
          <Button
            variant="ghost"
            size="icon-sm"
            className="canvas-shortcuts-trigger"
            onFocus={popupFocus.onTriggerFocus}
            aria-label={title}
          >
            <Keyboard />
          </Button>
        </PopoverTrigger>
      </ToolHint>
      <PopoverContent
        className="canvas-shortcuts"
        aria-label={title}
        side="top"
        align="center"
        sideOffset={12}
        collisionPadding={{ left: 84, right: 12, top: 72, bottom: 12 }}
        onEscapeKeyDown={popupFocus.onEscapeKeyDown}
      >
        <PopoverHeader>
          <PopoverTitle>{title}</PopoverTitle>
        </PopoverHeader>
        <dl>
          {shortcuts.map(([label, ...keys]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>
                {keys.map(key => (
                  <kbd key={key}>{key}</kbd>
                ))}
              </dd>
            </div>
          ))}
        </dl>
        <p>{t("canvas.edit.historyHint")}</p>
      </PopoverContent>
    </Popover>
  );
}
