import { describe, expect, it } from "vitest";
import {
  canvasCaptionLayers,
  canvasCardsOverlap,
  canvasStackOrder,
  nextCanvasZIndex,
  raiseCanvasItems,
  reconcileCanvasStack,
} from "./canvasStack";

describe("canvas stack", () => {
  const items = [
    { id: "text-b", zIndex: 1000 },
    { id: "image", zIndex: -1000 },
    { id: "text-a", zIndex: 1000 },
  ];
  it("keeps a stable order across equal persisted layers and shuffled results", () => {
    const expected = ["image", "text-a", "text-b"];
    expect(canvasStackOrder(items)).toEqual(expected);
    expect(canvasStackOrder([...items].reverse())).toEqual(expected);
    expect(nextCanvasZIndex(items)).toBe(1000);
    expect(nextCanvasZIndex([{ id: "a", zIndex: 9 }])).toBe(10);
    expect(nextCanvasZIndex([])).toBe(0);
  });

  it("preserves relative order on group drag and drops stale identities on refresh", () => {
    const order = canvasStackOrder(items);
    const raised = raiseCanvasItems(order, new Set(["text-a", "image"]));
    expect(raised).toEqual(["text-b", "image", "text-a"]);
    expect(reconcileCanvasStack(raised, order)).toEqual(raised);
    expect(reconcileCanvasStack(raised, ["new", "text-a", "text-b"])).toEqual(["text-b", "text-a", "new"]);
    expect(reconcileCanvasStack(raised, [])).toEqual([]);
  });

  it("hides only lower title fragments, including across negative coordinates", () => {
    const card = (id: string, x: number, y: number, zIndex: number) => ({ id, position: { x, y }, zIndex });
    const cards = [card("lower", -12, -8, 1), card("above", 15, 3, 2), card("far", -125, 0, 3), card("row", 0, 33, 4)];
    expect(canvasCaptionLayers(cards)).toEqual({ covered: new Set(["lower"]), stacked: new Set(["above"]) });
    expect(canvasCaptionLayers([{ ...cards[0]!, zIndex: 8 }, ...cards.slice(1)])).toEqual({
      covered: new Set(["above"]),
      stacked: new Set(["lower"]),
    });
  });

  it("uses actual card bounds and ignores gaps or edge contact", () => {
    const card = (x: number, y: number) => ({ position: { x, y }, measured: { width: 320, height: 150 } });
    const origin = card(0, 0);
    expect(canvasCardsOverlap(origin, origin)).toBe(true);
    expect(canvasCardsOverlap(origin, card(-319, -149))).toBe(true);
    expect(canvasCardsOverlap(origin, card(320, 0))).toBe(false);
    expect(canvasCardsOverlap(origin, card(0, -150))).toBe(false);
  });
});
