import { useCallback, useMemo, useState } from "react";
import type { CanvasItem } from "../../shared/api/client";

type Layer = Pick<CanvasItem, "id" | "zIndex">;
const MAX_Z_INDEX = 1000;

/** Placement commands must stay inside the API range even after deletion or on large canvases. */
export function nextCanvasZIndex(items: readonly Layer[] = []) {
  return Math.min(
    MAX_Z_INDEX,
    items.reduce((next, item) => Math.max(next, item.zIndex + 1), 0),
  );
}

/** Keep the server's bottom-to-top order across kinds. A stable tie-break also covers snapshots
 * and receipts whose item arrays arrive in different orders. */
export function canvasStackOrder(items: readonly Layer[]) {
  return [...items]
    .sort((a, b) => a.zIndex - b.zIndex || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .map(item => item.id);
}

export function raiseCanvasItems(order: readonly string[], raised: ReadonlySet<string>) {
  const back: string[] = [];
  const front: string[] = [];
  for (const id of order) (raised.has(id) ? front : back).push(id);
  return back.concat(front);
}

/** Only keep identities in the session stack. New placements go above prior gestures, deleted
 * items leave immediately, and a save response cannot push the last drop back under a neighbour. */
export function reconcileCanvasStack(order: readonly string[], incoming: readonly string[]) {
  const added = new Set(incoming);
  const retained = order.filter(id => added.delete(id));
  return retained.concat([...added]);
}

export function useCanvasStack(items: readonly Layer[] | undefined) {
  const incoming = useMemo(() => canvasStackOrder(items ?? []), [items]);
  const [order, setOrder] = useState(incoming);
  const [previous, setPrevious] = useState(incoming);
  if (previous !== incoming) {
    setPrevious(incoming);
    setOrder(reconcileCanvasStack(order, incoming));
  }
  const raise = useCallback((ids: ReadonlySet<string>) => setOrder(current => raiseCanvasItems(current, ids)), []);
  const ranks = useMemo(() => new Map(order.map((id, index) => [id, index + 1])), [order]);
  return { ranks, raise };
}

type Bounds = { position: { x: number; y: number }; measured?: { width?: number; height?: number } };

/** Use projected dimensions (including unsaved resize and media aspect ratios). Touching edges
 * do not obstruct each other. Called only for the active card, never pairwise on every move. */
export function canvasCardsOverlap(a: Bounds, b: Bounds) {
  return (
    a.position.x < b.position.x + (b.measured?.width ?? 0) &&
    b.position.x < a.position.x + (a.measured?.width ?? 0) &&
    a.position.y < b.position.y + (b.measured?.height ?? 0) &&
    b.position.y < a.position.y + (a.measured?.height ?? 0)
  );
}

// Reserve the icon and start of the title (roughly five full-width characters). Long names
// still have an opaque backing. A cell can contain at most one accepted caption anchor.
const CAPTION_WIDTH = 96;
const CAPTION_HEIGHT = 28;
type CaptionAnchor = { id: string; position: { x: number; y: number }; zIndex?: number };

/** Suppress fragments of lower captions on nearly coincident cards. Test only neighbouring
 * cells, including across zero, so a pile of hundreds of cards never needs a pairwise scan. */
export function canvasCaptionLayers(cards: readonly CaptionAnchor[]) {
  const stacked = new Set<string>();
  const covered = new Set<string>();
  const visible = new Map<string, CaptionAnchor>();
  for (const card of [...cards].sort((a, b) => (b.zIndex ?? 0) - (a.zIndex ?? 0))) {
    const { x, y } = card.position;
    const column = Math.floor(x / CAPTION_WIDTH);
    const row = Math.floor(y / CAPTION_HEIGHT);
    for (let i = column - 1; i <= column + 1 && !covered.has(card.id); i++) {
      for (let j = row - 1; j <= row + 1; j++) {
        const other = visible.get(`${i}:${j}`);
        if (
          other &&
          Math.abs(other.position.x - x) < CAPTION_WIDTH &&
          Math.abs(other.position.y - y) < CAPTION_HEIGHT
        ) {
          covered.add(card.id);
          stacked.add(other.id);
          break;
        }
      }
    }
    if (!covered.has(card.id)) visible.set(`${column}:${row}`, card);
  }
  return { covered, stacked };
}
