import { useLayoutEffect, useRef, type ReactNode, type PointerEvent } from "react";

import { useEditorScroll } from "./useEditorScroll";

type Gesture = {
  pointer: number;
  source: HTMLElement;
  x: number;
  y: number;
  target?: HTMLElement;
  frame?: number;
};

const tileSelector = ".media-draft-reference-chip";
const edgeZone = 28;

function finish(gesture: Gesture | null) {
  if (!gesture) return;
  if (gesture.frame !== undefined) cancelAnimationFrame(gesture.frame);
  gesture.target?.removeAttribute("data-drop");
  gesture.source.removeAttribute("data-moving");
  if (gesture.source.hasPointerCapture?.(gesture.pointer)) gesture.source.releasePointerCapture(gesture.pointer);
}

// Pointer capture keeps a quick drop over a gap or a remove button part of the same gesture.
// Resolve positions from current children so a detached tile never edits another reference.
function targetAt(list: HTMLElement, x: number, y: number) {
  const bounds = list.getBoundingClientRect();
  if (x < bounds.left || x > bounds.right || y < bounds.top || y > bounds.bottom) return;
  const first = list.firstElementChild;
  if (!first) return;
  const width = first.getBoundingClientRect().width;
  const gap = parseFloat(getComputedStyle(list).columnGap) || 0;
  const index = Math.floor((x - bounds.left + list.scrollLeft + gap / 2) / (width + gap));
  const tile = list.children.item(index);
  return tile instanceof HTMLElement ? tile : undefined;
}

export function MediaReferenceStrip({
  label,
  children,
  count,
  onMove,
  readOnly,
}: {
  label: string;
  children: ReactNode;
  count: number;
  onMove: (from: number, to: number) => void;
  readOnly: boolean;
}) {
  const row = useRef<HTMLDivElement>(null);
  const gesture = useRef<Gesture | null>(null);
  const movedByKey = useRef<HTMLElement | null>(null);
  const previousCount = useRef(count);
  useEditorScroll(row, "scrollLeft");

  // React may detach the keyed tile while reordering. Restore focus before the
  // next key repeat, and only scroll the strip, never its canvas ancestors.
  useLayoutEffect(() => {
    const tile = movedByKey.current;
    movedByKey.current = null;
    const list = row.current;
    if (!tile || !list || !list.contains(tile) || readOnly) return;
    tile.focus({ preventScroll: true });
    const bounds = list.getBoundingClientRect();
    const rect = tile.getBoundingClientRect();
    if (rect.left < bounds.left) list.scrollLeft -= Math.ceil(bounds.left - rect.left);
    else if (rect.right > bounds.right) list.scrollLeft += Math.ceil(rect.right - bounds.right);
  });

  useLayoutEffect(() => {
    const list = row.current;
    if (!list) return;
    if (count > previousCount.current) list.scrollLeft = list.scrollWidth;
    previousCount.current = count;
    const wheel = (event: WheelEvent) => {
      if (
        event.ctrlKey ||
        event.metaKey ||
        event.shiftKey ||
        Math.abs(event.deltaX) >= Math.abs(event.deltaY) ||
        list.scrollWidth <= list.clientWidth
      )
        return;
      event.preventDefault();
      list.scrollLeft += event.deltaY * (event.deltaMode === 1 ? 16 : 1);
    };
    function cancel() {
      finish(gesture.current);
      gesture.current = null;
    }
    function escape(event: KeyboardEvent) {
      if (event.key !== "Escape" || !gesture.current) return;
      event.preventDefault();
      event.stopPropagation();
      cancel();
    }
    list.addEventListener("wheel", wheel, { passive: false });
    window.addEventListener("blur", cancel);
    window.addEventListener("keydown", escape, true);
    return () => {
      cancel();
      list.removeEventListener("wheel", wheel);
      window.removeEventListener("blur", cancel);
      window.removeEventListener("keydown", escape, true);
    };
  }, [count, readOnly]);

  function drag(event: PointerEvent<HTMLDivElement>) {
    const active = gesture.current;
    if (!active || active.pointer !== event.pointerId) return;
    if (
      !active.source.hasAttribute("data-moving") &&
      Math.hypot(active.x - event.clientX, active.y - event.clientY) <= 3
    )
      return;
    active.source.setAttribute("data-moving", "");
    active.x = event.clientX;
    active.y = event.clientY;
    const list = event.currentTarget;
    const step = () => {
      const rect = list.getBoundingClientRect();
      const { x, y, source } = active;
      active.frame = undefined;
      const tile = targetAt(list, x, y);
      if (active.target !== tile) {
        active.target?.removeAttribute("data-drop");
        active.target = tile;
        if (tile && tile !== source)
          tile.setAttribute(
            "data-drop",
            source.compareDocumentPosition(tile) & Node.DOCUMENT_POSITION_FOLLOWING ? "after" : "before",
          );
      }
      if (!tile || list.scrollWidth <= list.clientWidth) return;
      const delta = Math.min(0, x - rect.left - edgeZone) + Math.max(0, x - rect.right + edgeZone);
      if (!delta) return;
      const before = list.scrollLeft;
      list.scrollLeft += Math.sign(delta) * Math.ceil(Math.abs(delta) / 3);
      if (list.scrollLeft !== before) active.frame = requestAnimationFrame(step);
    };
    if (active.frame === undefined) step();
  }

  function end(event: PointerEvent<HTMLDivElement>) {
    const active = gesture.current;
    if (!active || active.pointer !== event.pointerId) return;
    gesture.current = null;
    finish(active);
    const list = event.currentTarget;
    if (readOnly || event.type !== "pointerup" || !list.contains(active.source)) return;
    const tile = event.target instanceof Element ? event.target.closest(tileSelector) : null;
    const target = tile && tile !== active.source ? tile : targetAt(list, event.clientX, event.clientY);
    if (!target || target === active.source) return;
    const tiles = Array.from(list.children);
    onMove(tiles.indexOf(active.source), tiles.indexOf(target));
  }
  return (
    <div
      ref={row}
      className="media-draft-reference-list"
      role="list"
      aria-label={label}
      onKeyDown={event => {
        if (
          readOnly ||
          gesture.current ||
          !(event.target instanceof HTMLElement) ||
          !event.target.matches(tileSelector)
        )
          return;
        if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
        event.preventDefault();
        event.stopPropagation();
        const from = Array.from(event.currentTarget.children).indexOf(event.target);
        const to = from + (event.key === "ArrowLeft" ? -1 : 1);
        if (from < 0 || to < 0 || to >= count) return;
        movedByKey.current = event.target;
        onMove(from, to);
      }}
      onPointerDown={event => {
        if (
          readOnly ||
          event.button !== 0 ||
          gesture.current ||
          !(event.target instanceof Element) ||
          event.target.closest("button")
        )
          return;
        const source = event.target.closest<HTMLElement>(tileSelector);
        if (!source) return;
        gesture.current = { pointer: event.pointerId, source, x: event.clientX, y: event.clientY };
        source.setPointerCapture?.(event.pointerId);
      }}
      onPointerMove={drag}
      onPointerUp={end}
      onPointerCancel={end}
      onLostPointerCapture={end}
    >
      {children}
    </div>
  );
}
