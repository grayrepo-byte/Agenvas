export type CanvasEditorViewportInput = {
  canvas: { width: number; height: number };
  nodeSize: { width: number; height: number };
  currentZoom: number;
  minZoom: number;
  editorHeight: number;
  editorGap: number;
  reserveEditor?: number;
  topToolbarSpace: number;
  margin: number;
};

/** Reserve screen space for a node's toolbar and editor without changing its layout.
 * Prefer the upper third of the canvas, leaving more room for the editor below.
 * Keep the user's zoom when possible and leave room for the toolbar above tall nodes.
 * Add centerOffsetY to the node's world-space center when calling React Flow's setCenter.
 */
export function calculateCanvasEditorViewport({
  canvas,
  nodeSize,
  currentZoom,
  minZoom,
  editorHeight,
  editorGap,
  topToolbarSpace,
  reserveEditor = 0,
  margin,
}: CanvasEditorViewportInput): { zoom: number; centerOffsetY: number } {
  const availableWidth = canvas.width - margin * 2;
  const availableHeight = canvas.height - margin * 2 - topToolbarSpace - editorGap - editorHeight;
  const zoom =
    availableWidth <= 0 || availableHeight <= 0
      ? minZoom
      : Math.max(minZoom, Math.min(currentZoom, availableWidth / nodeSize.width, availableHeight / nodeSize.height));
  const canvasCenterY = canvas.height / 2;
  const halfNodeHeight = (nodeSize.height * zoom) / 2;
  const topLimit = margin + topToolbarSpace + halfNodeHeight;
  const bottomLimit = canvas.height - margin - editorHeight - editorGap - halfNodeHeight;
  // At minZoom the full stack may still not fit. Keep the editor's scrolling fallback
  // instead of moving the node below the canvas center to satisfy the top boundary.
  const preferredY = Math.min(canvasCenterY, Math.max(topLimit, Math.min(canvas.height / 3, bottomLimit)));
  // Keep enough room to write and run at the requested scale. Long drafts scroll
  // inside their panel, so they never push the entire subject offscreen.
  const targetY = reserveEditor
    ? Math.min(
        preferredY,
        canvas.height - margin - editorGap - Math.min(reserveEditor, canvas.height / 3) - halfNodeHeight,
      )
    : preferredY;
  return { zoom, centerOffsetY: (canvasCenterY - targetY) / zoom };
}

type FocusArea = Pick<DOMRect, "left" | "width" | "top">;

/** Focus beside an open director only if the whole stack fits at the user's zoom.
 * This changes the target of a deliberate click, never the layout or an existing selection.
 */
export function canvasFocusArea(
  canvas: FocusArea,
  railRight: number,
  directorLeft: number,
  stackWidth: number,
  margin: number,
): FocusArea {
  const availableWidth = directorLeft - railRight;
  if (availableWidth < stackWidth + margin * 2) return canvas;
  return { left: railRight, width: availableWidth, top: canvas.top };
}

/** Project the screen-sized toolbar to the horizontal center of the next view.
 * Only the floating panels block it. A short strip can still fit in their gap.
 */
export function centeredToolbarInset(
  canvas: FocusArea,
  toolbarWidth: number,
  panels: readonly Pick<DOMRect, "left" | "right" | "bottom">[],
): number {
  if (!toolbarWidth) return 0;
  const left = canvas.left + (canvas.width - toolbarWidth) / 2;
  const right = left + toolbarWidth;
  return panels.reduce((inset, panel) => {
    if (panel.right <= left || panel.left >= right) return inset;
    return Math.max(inset, panel.bottom - canvas.top);
  }, 0);
}
