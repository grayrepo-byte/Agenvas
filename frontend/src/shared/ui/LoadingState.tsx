import { t, useLocale } from "../i18n";
import { useEffect, useState } from "react";
import { ActivityIndicator } from "./ActivityIndicator";
import "./LoadingState.css";

const ELAPSED_UPDATE_MS = 1_000;
const MILLISECONDS_PER_SECOND = 1_000;
const SECONDS_PER_MINUTE = 60;

/** Only use the full-page treatment when no interactive page is available. */
export function PageLoadingState({ label }: { label: string }) {
  return (
    <main className="app-page app-page-loading">
      <div className="ui-page-loader ui-creation-sky" role="status" aria-label={label}>
        <ActivityIndicator variant="startup" illustrated />
        <span className="ui-page-loader-brand" aria-hidden="true">
          Agenvas
        </span>
        {label}
      </div>
    </main>
  );
}

type LoadingStateProps = {
  label: string;
  /** Server-provided task start time. Omit when the actual start is unknown. */
  startedAt?: string;
  compact?: boolean;
};

function elapsedLabel(elapsedMs: number) {
  const seconds = Math.floor(elapsedMs / MILLISECONDS_PER_SECOND);
  if (seconds < SECONDS_PER_MINUTE) return `${seconds}s`;
  return `${Math.floor(seconds / SECONDS_PER_MINUTE)}m ${seconds % SECONDS_PER_MINUTE}s`;
}

export function LoadingState({ label, startedAt, compact = false }: LoadingStateProps) {
  useLocale();
  const parsedStart = startedAt === undefined ? Number.NaN : Date.parse(startedAt);
  const startTime = Number.isFinite(parsedStart) ? parsedStart : undefined;
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (startTime === undefined) return;
    // Read the clock on every tick so a backgrounded tab does not accumulate drift.
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), ELAPSED_UPDATE_MS);
    return () => window.clearInterval(timer);
  }, [startTime]);

  const elapsed = startTime === undefined ? undefined : elapsedLabel(Math.max(0, now - startTime));

  return (
    <div
      className={`canvas-loading-state${compact ? " canvas-loading-state--compact" : ""}`}
      role="status"
      aria-label={label}
    >
      <ActivityIndicator />
      <span className="canvas-loading-state__label">{label}</span>
      {elapsed !== undefined && (
        <span className="canvas-loading-state__elapsed" aria-hidden="true" title={t("ui.loadingState.elapsedTimeHint")}>
          {elapsed}
        </span>
      )}
    </div>
  );
}
