import type { KeyboardEvent, PointerEvent } from "react";

const waves = new WeakMap<HTMLElement, Animation>();
export const STATIC_FEEDBACK_QUERY = "(prefers-reduced-motion: reduce), (forced-colors: active)";

/** Paint only the control's pseudo-element. No extra children in a Radix Slot,
 * pointer capture, timers or React renders, including inside zoomed canvas nodes. */
function ripple(control: HTMLElement, point?: PointerEvent<HTMLElement>) {
  if (
    !control.animate ||
    !window.CSS?.registerProperty ||
    !window.matchMedia ||
    window.matchMedia(STATIC_FEEDBACK_QUERY).matches ||
    control.matches(':disabled, [aria-disabled="true"], [data-disabled]')
  )
    return;

  let origin = "50% 50%";
  if (point) {
    const { left, top, width, height } = control.getBoundingClientRect();
    if (!width || !height) return;
    origin = `${((point.clientX - left) / width) * 100}% ${((point.clientY - top) / height) * 100}%`;
  }

  // Web Animations takes numeric milliseconds and cannot resolve CSS var() timing values.
  const style = getComputedStyle(control);
  const duration = Number(style.getPropertyValue("--ui-motion-ripple-ms"));
  if (!duration) return;
  waves.get(control)?.cancel();
  const paint = { "--ui-ripple-origin": origin, "--ui-ripple-layer": '""' };
  const wave = control.animate(
    [
      { ...paint, "--ui-ripple-progress": 0 },
      { ...paint, "--ui-ripple-progress": 1 },
    ],
    { duration, easing: style.getPropertyValue("--ui-ease-standard").trim() || "ease-out" },
  );
  waves.set(control, wave);
}

// Capture before a trigger opens its portal. Never consume the business event.
export const pressFeedback = {
  "data-ui-press": "",
  onPointerDownCapture(event: PointerEvent<HTMLElement>) {
    if (event.button === 0 && event.isPrimary !== false && !event.ctrlKey && !event.metaKey && !event.altKey) {
      ripple(event.currentTarget, event);
    }
  },
  onKeyDownCapture(event: KeyboardEvent<HTMLElement>) {
    if (event.repeat || event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key === "Enter" || (event.key === " " && !event.currentTarget.matches("a[href]"))) {
      ripple(event.currentTarget);
    }
  },
};
