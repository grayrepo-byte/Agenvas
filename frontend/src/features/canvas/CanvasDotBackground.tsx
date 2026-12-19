import { Background, BackgroundVariant, useStoreApi } from "@xyflow/react";
import { memo, useEffect, useRef } from "react";
import { STATIC_FEEDBACK_QUERY } from "../../shared/ui/pressFeedback";
import { CANVAS_POINTER_THRESHOLD } from "./canvasInteraction";
import { DEFAULT_CANVAS_DISPLAY_PREFERENCES, type CanvasDisplayPreferences } from "./useCanvasDisplayPreferences";

const DOT_SIZE = 1.6;
const POINTER_RADIUS = 112;
const POINTER_LIFT = 3;
const RIPPLE_RADIUS = 192;
const RIPPLE_BAND = 40;
const RIPPLE_DURATION = 560;
const HOVER_SIZE = (POINTER_RADIUS + 8) * 2;
const RIPPLE_SIZE = (RIPPLE_RADIUS + RIPPLE_BAND + 8) * 2;
const FADE_DURATION = 150;
const HIGHLIGHT_OPACITY = 0.74;

type Point = { x: number; y: number };

function smoothStep(t: number) {
  return t * t * (3 - 2 * t);
}

function onPane(event: MouseEvent) {
  return event.target instanceof Element && event.target.classList.contains("react-flow__pane");
}

function withinClick(point: Point, event: MouseEvent) {
  return Math.hypot(point.x - event.clientX, point.y - event.clientY) <= CANVAS_POINTER_THRESHOLD;
}

function paintPointerDots(
  context: CanvasRenderingContext2D,
  grid: { origin: Point; gap: number; radius: number },
  pointer: Point,
  strength: number,
  palette: { background: string; dot: string; accent: string; opacity: number },
  progress: number | null,
) {
  const { origin, gap, radius } = grid;
  const dots: Array<Point & { weight: number; size: number }> = [];
  const eraseRadius = radius + 1.5;
  // 一次只绘制一圈。波峰逐渐减速，经过的点向外偏移再归位，缩小时限制位移以免网点交叠。
  const crest = progress === null ? 0 : RIPPLE_RADIUS * progress * (2 - progress);
  const reach = progress === null ? POINTER_RADIUS : crest + RIPPLE_BAND;
  const push = Math.min(5, gap / 4);
  const start = (axis: number, center: number) => axis + Math.ceil((center - reach - axis) / gap) * gap;
  const size = progress === null ? HOVER_SIZE : RIPPLE_SIZE;
  context.clearRect(0, 0, size, size);
  context.beginPath();
  for (let y = start(origin.y, pointer.y); y <= pointer.y + reach; y += gap) {
    for (let x = start(origin.x, pointer.x); x <= pointer.x + reach; x += gap) {
      const dx = x - pointer.x;
      const dy = y - pointer.y;
      const distance = Math.hypot(dx, dy);
      const falloff = progress === null ? 1 - distance / POINTER_RADIUS : 1 - Math.abs(distance - crest) / RIPPLE_BAND;
      if (falloff <= 0) continue;
      const weight = strength * smoothStep(falloff);
      if (progress === null) {
        dots.push({ x, y: y - POINTER_LIFT * weight, weight, size: radius });
      } else {
        const offset = (push * weight) / Math.max(distance, 1);
        dots.push({ x: x + dx * offset, y: y + dy * offset, weight, size: radius + weight * 1.25 });
      }
      context.rect(x - eraseRadius, y - eraseRadius, eraseRadius * 2, eraseRadius * 2);
    }
  }
  // 先用实色盖住原点，再画一次位移后的点，淡入淡出期间也不会叠出重影。
  context.globalAlpha = 1;
  context.fillStyle = palette.background;
  context.fill();
  if (progress === null) context.fillStyle = palette.dot;
  else {
    const { x, y } = pointer;
    const wave = context.createRadialGradient(x, y, 0, x, y, reach);
    wave.addColorStop(Math.max(0, (crest - RIPPLE_BAND) / reach), palette.dot);
    wave.addColorStop(crest / reach, palette.accent);
    wave.addColorStop(1, palette.dot);
    context.fillStyle = wave;
  }
  for (const { x, y, weight, size } of dots) {
    context.globalAlpha = palette.opacity + (HIGHLIGHT_OPACITY - palette.opacity) * weight;
    context.beginPath();
    context.arc(x, y, size, 0, 2 * Math.PI);
    context.fill();
  }
}

export const CanvasDotBackground = memo(function CanvasDotBackground({
  background = DEFAULT_CANVAS_DISPLAY_PREFERENCES.background,
  spacing = DEFAULT_CANVAS_DISPLAY_PREFERENCES.spacing,
  dotFeedback = DEFAULT_CANVAS_DISPLAY_PREFERENCES.dotFeedback,
}: Partial<Pick<CanvasDisplayPreferences, "background" | "spacing" | "dotFeedback">>) {
  const interactive = background === "dots" && dotFeedback;
  const store = useStoreApi();
  const backgroundRef = useRef<HTMLDivElement>(null);
  const patchRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    if (!interactive) return;
    const background = backgroundRef.current;
    const patch = patchRef.current;
    const flow = background?.parentElement;
    const preference = window.matchMedia?.(STATIC_FEEDBACK_QUERY);
    if (!background || !patch || !flow || !preference || !window.CanvasRenderingContext2D) return;
    const context = patch.getContext("2d");
    if (!context) return;

    const colors = getComputedStyle(background);
    const palette = {
      background: colors.getPropertyValue("--ui-canvas-bg").trim(),
      dot: colors.getPropertyValue("--ui-text").trim(),
      accent: colors.getPropertyValue("--ui-accent").trim(),
      opacity: Number(colors.getPropertyValue("--ui-canvas-dot-opacity")),
    };
    let frame: number | undefined;
    let lastFrame: number | undefined;
    let pointer: Point | null = null;
    let pressed: Point | null = null;
    let ripple: { center: Point; startedAt: number } | null = null;
    let hovering = false;
    let strength = 0;

    const reset = () => {
      if (frame !== undefined) cancelAnimationFrame(frame);
      frame = undefined;
      lastFrame = undefined;
      pointer = null;
      pressed = null;
      ripple = null;
      hovering = false;
      strength = 0;
      patch.hidden = true;
    };

    const draw = (now: number) => {
      frame = undefined;
      if (ripple && now - ripple.startedAt >= RIPPLE_DURATION) ripple = null;
      const center = ripple?.center ?? pointer;
      if (!center) {
        reset();
        return;
      }
      const progress = ripple ? Math.max(0, now - ripple.startedAt) / RIPPLE_DURATION : null;
      const step = Math.min(now - (lastFrame ?? now - 16), 32) / FADE_DURATION;
      lastFrame = now;
      strength = hovering && !ripple ? Math.min(1, strength + step) : Math.max(0, strength - step);
      if (!ripple && strength === 0) {
        reset();
        return;
      }

      const bounds = background.getBoundingClientRect();
      const x = center.x - bounds.left;
      const y = center.y - bounds.top;
      const size = ripple ? RIPPLE_SIZE : HOVER_SIZE;
      const left = Math.round(x) - size / 2;
      const top = Math.round(y) - size / 2;
      const [flowX, flowY, zoom] = store.getState().transform;
      const bufferSize = Math.round(size * Math.min(window.devicePixelRatio || 1, 2));
      if (patch.width !== bufferSize || patch.height !== bufferSize) {
        patch.width = bufferSize;
        patch.height = bufferSize;
      }
      if (patch.style.width !== `${size}px`) patch.style.width = patch.style.height = `${size}px`;
      const scale = bufferSize / size;
      context.setTransform(scale, 0, 0, scale, 0, 0);
      paintPointerDots(
        context,
        { origin: { x: flowX - left, y: flowY - top }, gap: spacing * zoom, radius: (DOT_SIZE * zoom) / 2 },
        { x: x - left, y: y - top },
        progress === null ? smoothStep(strength) : 1 - progress * progress,
        palette,
        progress,
      );
      patch.style.translate = `${left}px ${top}px`;
      patch.hidden = false;
      if (ripple || strength < 1) schedule();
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
      if (preference.matches || event.pointerType !== "mouse") {
        reset();
      } else if (event.buttons !== 0) {
        if (pressed && event.buttons === 1 && withinClick(pressed, event)) return;
        reset();
      } else if (onPane(event)) {
        pointer = { x: event.clientX, y: event.clientY };
        hovering = true;
        schedule();
      } else {
        fadeOut();
      }
    };

    // 仅响应空白处完整的鼠标单击。保留原生点击、双击和画布手势，不捕获指针。
    const startPress = (event: PointerEvent) => {
      reset();
      if (
        !preference.matches &&
        event.pointerType === "mouse" &&
        event.button === 0 &&
        !event.ctrlKey &&
        !event.altKey &&
        !event.metaKey &&
        !event.shiftKey &&
        onPane(event)
      ) {
        pressed = { x: event.clientX, y: event.clientY };
      }
    };
    const release = (event: MouseEvent) => {
      const start = pressed;
      pressed = null;
      if (
        !start ||
        preference.matches ||
        event.detail !== 1 ||
        event.button !== 0 ||
        !onPane(event) ||
        !withinClick(start, event)
      )
        return;
      ripple = { center: start, startedAt: performance.now() };
      schedule();
    };

    const listeners = new AbortController();
    const options = { capture: true, passive: true, signal: listeners.signal };
    flow.addEventListener("pointermove", followPointer, options);
    flow.addEventListener("pointerdown", startPress, options);
    flow.addEventListener("click", release, options);
    flow.addEventListener("pointercancel", reset, options);
    flow.addEventListener("wheel", reset, options);
    flow.addEventListener("pointerleave", fadeOut, { signal: listeners.signal });
    preference.addEventListener?.("change", reset, { signal: listeners.signal });
    window.addEventListener("blur", reset, { signal: listeners.signal });
    const unsubscribe = store.subscribe((state, previous) => {
      if ((pressed || ripple || pointer) && state.transform !== previous.transform) reset();
    });
    return () => {
      listeners.abort();
      unsubscribe();
      reset();
    };
  }, [store, interactive, spacing]);

  if (background === "plain") return null;
  // Keep the static pattern and local pointer effect on the same world-space origin.
  const offset = ((background === "dots" ? DOT_SIZE : 0) - spacing) / 2;
  return (
    <div aria-hidden="true" data-pattern={background} className="canvas-dot-background" ref={backgroundRef}>
      <Background
        variant={background === "grid" ? BackgroundVariant.Lines : BackgroundVariant.Dots}
        color={background === "grid" ? "color-mix(in srgb, var(--ui-text) 8%, transparent)" : "var(--ui-canvas-dot)"}
        gap={spacing}
        size={DOT_SIZE}
        offset={offset}
      />
      {interactive ? <canvas hidden ref={patchRef} className="canvas-dot-pointer" /> : null}
    </div>
  );
});
