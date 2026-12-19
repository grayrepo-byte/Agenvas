import { describe, expect, it } from "vitest";
import {
  calculateCanvasEditorViewport,
  canvasFocusArea,
  centeredToolbarInset,
  type CanvasEditorViewportInput,
} from "./canvasEditorViewport";

const input = (patch: Partial<CanvasEditorViewportInput> = {}): CanvasEditorViewportInput => ({
  canvas: { width: 1280, height: 900 },
  nodeSize: { width: 420, height: 270 },
  currentZoom: 1,
  minZoom: 0.1,
  editorHeight: 220,
  editorGap: 16,
  topToolbarSpace: 48,
  margin: 16,
  ...patch,
});

describe("calculateCanvasEditorViewport", () => {
  it("keeps the current zoom and leaves more editor space by focusing in the upper third", () => {
    expect(calculateCanvasEditorViewport(input())).toEqual({ zoom: 1, centerOffsetY: 150 });
  });

  it("moves the node upward at 720px without zooming when that leaves room for the editor", () => {
    const options = input({ canvas: { width: 1280, height: 720 } });
    const result = calculateCanvasEditorViewport(options);
    expect(result).toEqual({ zoom: 1, centerOffsetY: 120 });
    const nodeCenterY = options.canvas.height / 2 - result.centerOffsetY * result.zoom;
    const editorBottom =
      nodeCenterY + (options.nodeSize.height * result.zoom) / 2 + options.editorGap + options.editorHeight;
    expect(nodeCenterY).toBe(240);
    expect(editorBottom).toBeLessThan(options.canvas.height - options.margin);
  });

  it("zooms a tall node out in a 600px canvas so the toolbar, node and editor all fit", () => {
    const options = input({ canvas: { width: 1280, height: 600 }, nodeSize: { width: 420, height: 600 } });
    const result = calculateCanvasEditorViewport(options);
    expect(result.zoom).toBeCloseTo(284 / 600);
    expect(result.centerOffsetY).toBeGreaterThan(0);
    const nodeCenterY = options.canvas.height / 2 - result.centerOffsetY * result.zoom;
    const halfNodeHeight = (options.nodeSize.height * result.zoom) / 2;
    expect(nodeCenterY - halfNodeHeight - options.topToolbarSpace).toBeCloseTo(options.margin);
    expect(nodeCenterY + halfNodeHeight + options.editorGap + options.editorHeight).toBeCloseTo(
      options.canvas.height - options.margin,
    );
  });

  it("keeps a portrait editor accessible when the full card cannot fit at explicit zoom", () => {
    const options = input({
      canvas: { width: 1024, height: 720 },
      nodeSize: { width: 186, height: 330 },
      currentZoom: 2,
      minZoom: 2,
      editorHeight: 0,
      reserveEditor: 137,
    });
    const result = calculateCanvasEditorViewport(options);
    expect(result.zoom).toBe(2);
    const center = 360 - result.centerOffsetY * result.zoom;
    expect(center + 330 + options.editorGap + 137).toBe(704);
  });

  it("preserves the top toolbar margin when a two-line editor fits under a portrait card", () => {
    const options = input({
      canvas: { width: 1280, height: 600 },
      nodeSize: { width: 420, height: 600 },
      currentZoom: 0.45,
      minZoom: 0.45,
      editorHeight: 0,
      reserveEditor: 137,
      topToolbarSpace: 144,
    });
    const result = calculateCanvasEditorViewport(options);
    const center = 300 - result.centerOffsetY * result.zoom;
    expect(center - 135 - options.topToolbarSpace).toBeCloseTo(options.margin);
    expect(center + 135 + options.editorGap + 137).toBeLessThanOrEqual(600 - options.margin);
  });

  it("accounts for node width when choosing the zoom", () => {
    const options = input({ canvas: { width: 400, height: 900 }, nodeSize: { width: 1000, height: 270 } });
    const result = calculateCanvasEditorViewport(options);
    expect(result.zoom).toBeCloseTo(0.368);
    expect(result.zoom * options.nodeSize.width).toBeCloseTo(options.canvas.width - options.margin * 2);
    expect(options.canvas.height / 2 - result.centerOffsetY * result.zoom).toBeCloseTo(300);
  });

  it("preserves an already smaller zoom instead of enlarging the node", () => {
    expect(calculateCanvasEditorViewport(input({ currentZoom: 0.5 }))).toEqual({ zoom: 0.5, centerOffsetY: 300 });
  });

  it("keeps a tall media node's toolbar visible while preserving the current zoom", () => {
    const options = input({ nodeSize: { width: 420, height: 600 }, editorHeight: 0, editorGap: 0, minZoom: 1 });
    const result = calculateCanvasEditorViewport(options);
    expect(result).toEqual({ zoom: 1, centerOffsetY: 86 });
    const nodeTop = options.canvas.height / 2 - result.centerOffsetY * result.zoom - 300;
    expect(nodeTop - options.topToolbarSpace).toBe(options.margin);
  });

  it.each([
    { width: 1280, height: 220 },
    { width: 20, height: 220 },
  ])("stops at minZoom and never moves the node downward when space runs out: %o", canvas => {
    const result = calculateCanvasEditorViewport(
      input({ canvas, nodeSize: { width: 420, height: 600 }, minZoom: 0.4 }),
    );
    expect(result).toEqual({ zoom: 0.4, centerOffsetY: 0 });
  });

  it("honors minZoom even when the remaining positive space cannot fit the full stack", () => {
    const result = calculateCanvasEditorViewport(
      input({ canvas: { width: 1280, height: 400 }, nodeSize: { width: 420, height: 600 }, minZoom: 0.4 }),
    );
    expect(result.zoom).toBe(0.4);
    expect(result.centerOffsetY).toBe(40);
  });
});

describe("centeredToolbarInset", () => {
  const canvas = { left: 50, width: 1200, top: 80 };
  const panels = [
    { left: 70, right: 440, bottom: 138 },
    { left: 910, right: 1230, bottom: 146 },
  ];
  it("keeps the transparent header gap free", () => {
    expect(centeredToolbarInset(canvas, 420, panels)).toBe(0);
    expect(centeredToolbarInset(canvas, 0, panels)).toBe(0);
  });
  it("reserves only the panels in the path of the centered toolbar", () => {
    expect(centeredToolbarInset(canvas, 500, panels)).toBe(58);
    expect(centeredToolbarInset(canvas, 560, panels)).toBe(66);
    expect(centeredToolbarInset(canvas, 560, [])).toBe(0);
  });
});

describe("canvasFocusArea", () => {
  const canvas = { left: 0, width: 1280, top: 0 };
  it("centers a complete stack between tools and the open director with room for both margins", () => {
    expect(canvasFocusArea(canvas, 70, 820, 718, 16)).toEqual({ left: 70, width: 750, top: 0 });
  });
  it("uses the full canvas instead of clipping long actions or forcing a zoom change", () => {
    expect(canvasFocusArea(canvas, 70, 820, 1150, 16)).toEqual(canvas);
    expect(canvasFocusArea(canvas, 70, 500, 700, 16)).toEqual(canvas);
  });
});
