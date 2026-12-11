import { Background, useStoreApi } from "@xyflow/react";
import { memo, useEffect, useRef } from "react";

const DOT_GAP = 32;
const DOT_SIZE = 1.6;
// 补偿 React Flow 的平铺偏移，让基础网点的圆心与视口变换原点对齐。
const DOT_OFFSET = (DOT_SIZE - DOT_GAP) / 2;
const POINTER_RADIUS = 112;
const POINTER_LIFT = 3;
const PATCH_SIZE = (POINTER_RADIUS + 8) * 2;
const FADE_DURATION = 150;
const HIGHLIGHT_OPACITY = 0.74;

type Point = { x: number; y: number };

function paintPointerDots(
  context: CanvasRenderingContext2D,
  grid: { origin: Point; gap: number; radius: number },
  pointer: Point,
  strength: number,
  palette: { background: string; dot: string; opacity: number },
) {
  const { origin, gap, radius } = grid;
  const dots: Array<Point & { weight: number }> = [];
  const eraseRadius = radius + 1.5;
  context.clearRect(0, 0, PATCH_SIZE, PATCH_SIZE);
  context.beginPath();
  for (let y = origin.y % gap; y < PATCH_SIZE; y += gap) {
    for (let x = origin.x % gap; x < PATCH_SIZE; x += gap) {
      const falloff = 1 - Math.hypot(x - pointer.x, y - pointer.y) / POINTER_RADIUS;
      if (falloff <= 0) continue;
      const weight = strength * falloff * falloff * (3 - 2 * falloff);
      dots.push({ x, y, weight });
      context.rect(x - eraseRadius, y - eraseRadius, eraseRadius * 2, eraseRadius * 2);
    }
  }
  // 先用实色盖住原点，再画一次位移后的点，淡入淡出期间也不会叠出重影。
  context.globalAlpha = 1;
  context.fillStyle = palette.background;
  context.fill();
  context.fillStyle = palette.dot;
  for (const { x, y, weight } of dots) {
    context.globalAlpha = palette.opacity + (HIGHLIGHT_OPACITY - palette.opacity) * weight;
    context.beginPath();
    context.arc(x, y - POINTER_LIFT * weight, radius, 0, 2 * Math.PI);
    context.fill();
  }
}

export const CanvasDotBackground = memo(function CanvasDotBackground() {
  const store = useStoreApi();
  const backgroundRef = useRef<HTMLDivElement>(null);
  const patchRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const background = backgroundRef.current;
    const patch = patchRef.current;
    const flow = background?.parentElement;
    const preference = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    if (!background || !patch || !flow || !preference || !window.CanvasRenderingContext2D) return;
    const context = patch.getContext("2d");
    if (!context) return;

    const colors = getComputedStyle(background);
    const palette = {
      background: colors.getPropertyValue("--ui-canvas-bg").trim(),
      dot: colors.getPropertyValue("--ui-text").trim(),
      opacity: Number(colors.getPropertyValue("--ui-canvas-dot-opacity")),
    };
    let frame: number | undefined;
    let lastFrame: number | undefined;
    let pointer: Point | null = null;
    let hovering = false;
    let strength = 0;

    const reset = () => {
      if (frame !== undefined) cancelAnimationFrame(frame);
      frame = undefined;
      lastFrame = undefined;
      pointer = null;
      hovering = false;
      strength = 0;
      patch.hidden = true;
    };

    const draw = (now: number) => {
      frame = undefined;
      if (!pointer) return;
      const step = Math.min(now - (lastFrame ?? now - 16), 32) / FADE_DURATION;
      lastFrame = now;
      strength = hovering ? Math.min(1, strength + step) : Math.max(0, strength - step);
      if (strength === 0) {
        reset();
        return;
      }

      const bounds = background.getBoundingClientRect();
      const x = pointer.x - bounds.left;
      const y = pointer.y - bounds.top;
      const left = Math.round(x) - PATCH_SIZE / 2;
      const top = Math.round(y) - PATCH_SIZE / 2;
      const [flowX, flowY, zoom] = store.getState().transform;
      const bufferSize = Math.round(PATCH_SIZE * Math.min(window.devicePixelRatio || 1, 2));
      if (patch.width !== bufferSize || patch.height !== bufferSize) {
        patch.width = bufferSize;
        patch.height = bufferSize;
      }
      const scale = bufferSize / PATCH_SIZE;
      context.setTransform(scale, 0, 0, scale, 0, 0);
      paintPointerDots(
        context,
        { origin: { x: flowX - left, y: flowY - top }, gap: DOT_GAP * zoom, radius: (DOT_SIZE * zoom) / 2 },
        { x: x - left, y: y - top },
        strength * strength * (3 - 2 * strength),
        palette,
      );
      patch.style.translate = `${left}px ${top}px`;
      patch.hidden = false;
      if (strength < 1) schedule();
      else lastFrame = undefined;
    };
    // 只重绘光标附近的小区域，合并高频指针采样，静止时不重复绘制。
    const schedule = () => {
      frame ??= requestAnimationFrame(draw);
    };
    const fadeOut = () => {
      if (!hovering) return;
      hovering = false;
      schedule();
    };
    const followPointer = (event: PointerEvent) => {
      if (preference.matches || event.pointerType !== "mouse" || event.buttons !== 0) {
        reset();
      } else if (event.target instanceof Element && event.target.classList.contains("react-flow__pane")) {
        pointer = { x: event.clientX, y: event.clientY };
        hovering = true;
        schedule();
      } else {
        fadeOut();
      }
    };

    const listeners = new AbortController();
    const options = { capture: true, passive: true, signal: listeners.signal };
    flow.addEventListener("pointermove", followPointer, options);
    flow.addEventListener("pointerdown", reset, options);
    flow.addEventListener("pointercancel", reset, options);
    flow.addEventListener("wheel", reset, options);
    flow.addEventListener("pointerleave", fadeOut, { signal: listeners.signal });
    preference.addEventListener?.("change", reset, { signal: listeners.signal });
    window.addEventListener("blur", reset, { signal: listeners.signal });
    const unsubscribe = store.subscribe((state, previous) => {
      if (pointer && state.transform !== previous.transform) reset();
    });
    return () => {
      listeners.abort();
      unsubscribe();
      reset();
    };
  }, [store]);

  return (
    <div aria-hidden="true" className="canvas-dot-background" ref={backgroundRef}>
      <Background color="var(--ui-canvas-dot)" gap={DOT_GAP} size={DOT_SIZE} offset={DOT_OFFSET} />
      <canvas hidden ref={patchRef} className="canvas-dot-pointer" style={{ width: PATCH_SIZE, height: PATCH_SIZE }} />
    </div>
  );
});
