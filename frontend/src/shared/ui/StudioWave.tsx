import { memo } from "react";

// A project keeps the same linework across filtering, renaming and sorting.
// It is an abstract identifier, independent of any private media or draft text.
function waveSeed(value: string) {
  let hash = 2166136261;
  for (const char of value) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619);
  return hash >>> 0;
}

const inks = ["sky", "jade", "iris", "sand", "ice", "rose"] as const;

/** One SVG path per cover. Interpolating the control points produces a family
 * of curves that fold over one another without animating every line. */
export const StudioWave = memo(function StudioWave({ identity }: { identity?: string }) {
  const seed = waveSeed(identity ?? "Agenvas");
  const center = 112 + ((seed >>> 4) % 96);
  const sweep = 48 + ((seed >>> 12) % 55);
  const drift = ((seed >>> 20) % 100) - 50;
  const tilt = (seed >>> 28) * 4 - 30;
  const flipped = Boolean(seed & 1);
  const inverted = Boolean(seed & 2);
  const lines = Array.from({ length: 30 }, (_, i) => {
    const t = i / 29;
    const fold = Math.sin(t * Math.PI);
    const x = Math.round(center + drift * fold);
    const y = Math.round(80 + tilt * (2 * t - 1) - 20 * fold);
    const span = Math.round(sweep * (2 * t - 1));
    const bow = Math.round(42 * fold);
    return `M-8 ${42 + i * 3} C${Math.round(x * 0.42)} ${y - span - bow} ${x - 64} ${y + span} ${x} ${y} S${x + 84} ${y - span + bow} 328 ${138 - i * 4}`;
  });
  return (
    <svg
      className="ui-studio-wave"
      viewBox={identity ? "0 0 320 160" : "0 -12 320 184"}
      preserveAspectRatio="none"
      aria-hidden="true"
      focusable="false"
      data-ink={identity ? inks[(seed >>> 5) % inks.length] : "sky"}
    >
      <path
        transform={`translate(${flipped ? 320 : 0} ${inverted ? 160 : 0}) scale(${flipped ? -1 : 1} ${inverted ? -1 : 1})`}
        d={lines.join(" ")}
        fill="none"
        stroke="currentColor"
        strokeWidth={identity ? 1 : 0.9}
      />
    </svg>
  );
});
