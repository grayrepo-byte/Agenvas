import { useId } from "react";
import "./ActivityIndicator.css";

type ActivityIndicatorProps = {
  variant?: "loading" | "generation" | "startup";
  animated?: boolean;
  illustrated?: boolean;
  className?: string;
  "data-task-phase"?: "generating";
};

/** Decorative only. The caller supplies the label and decides when work has been confirmed. */
export function ActivityIndicator({
  variant = "loading",
  animated = true,
  illustrated = false,
  className = "",
  ...props
}: ActivityIndicatorProps) {
  return (
    <svg
      {...props}
      className={`ui-activity ui-activity--${variant} ${className}`.trim()}
      viewBox={variant === "loading" ? "0 0 24 24" : "0 0 100 100"}
      fill="currentColor"
      aria-hidden="true"
      focusable="false"
      data-animated={animated}
    >
      {variant === "loading" ? (
        <g className="ui-page-folds">
          <path d="M1 9 7 6v11l-6 3Z" />
          <path d="M9 9 15 6v11l-6 3Z" />
          <path d="M17 9 23 6v11l-6 3Z" />
        </g>
      ) : illustrated ? (
        <NightFlight />
      ) : (
        <PaperPlane />
      )}
    </svg>
  );
}

// Small task icons keep the surrounding media colour. Only the main preview
// needs the illuminated folds, trail and stars.
function PaperPlane({ light }: { light?: string }) {
  return (
    <g className="ui-flight-plane">
      <path d="M94 15 29 79 35 48Z" fill={light && `url(#${light}-crease)`} opacity={light ? 1 : 0.5} />
      <path d="M29 79 65 60 94 15 44 54Z" opacity=".85" />
      <path className="ui-flight-wing" d="M6 34 94 15 35 48Z" fill={light && `url(#${light}-upper)`} />
      <path d="M44 54 94 15 64 82Z" fill={light && `url(#${light}-lower)`} opacity={light ? 1 : 0.8} />
      {light && <path d="M64 82 94 15 44 54" fill="none" stroke="white" strokeWidth=".8" />}
    </g>
  );
}

function NightFlight() {
  const light = useId();
  return (
    <>
      <defs>
        <linearGradient id={`${light}-upper`}>
          <stop stopColor="var(--ui-flight-reflection)" />
          <stop offset=".4" stopColor="white" />
          <stop offset="1" stopColor="var(--ui-flight-sun)" />
        </linearGradient>
        <linearGradient id={`${light}-lower`} x1="0" y1="1" x2=".8" y2="0">
          <stop stopColor="var(--ui-flight-wing)" />
          <stop offset=".55" stopColor="var(--ui-flight-paper)" />
          <stop offset="1" stopColor="var(--ui-flight-sun)" />
        </linearGradient>
        <linearGradient id={`${light}-crease`} x1="0" y1="1" x2="1" y2=".1">
          <stop stopColor="var(--ui-flight-shadow)" />
          <stop offset="1" stopColor="var(--ui-flight-reflection)" />
        </linearGradient>
      </defs>
      <g className="ui-flight-stars" fill="var(--ui-flight-paper)">
        <path
          fill="var(--ui-flight-sun)"
          d="M-37 64q1-7 6-7-5-1-6-7-1 6-6 7 5 0 6 7M120 42q1-5 5-5-4-1-5-6-1 5-5 6 4 0 5 5"
        />
        <circle cx="113" cy="78" r="1.5" />
        <circle cx="-30" cy="22" r="1.5" />
        <circle cx="-62" cy="86" r="1.2" />
        <circle cx="148" cy="36" r="1.3" />
      </g>
      <g className="ui-flight-trail" stroke="var(--ui-flight-reflection)" strokeLinecap="round">
        <path d="M18 54 -43 84" />
        <path d="M-1 75 -67 108" />
        <path d="M20 80 -33 106" />
      </g>
      <PaperPlane light={light} />
    </>
  );
}
