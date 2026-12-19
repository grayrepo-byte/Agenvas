import { t, type MessageKey } from "../../shared/i18n";
import { useEffect, useState } from "react";

export const CANVAS_BACKGROUNDS = ["dots", "grid", "plain"] as const;
export const CANVAS_SPACING = [24, 32, 48] as const;
export type CanvasDisplayPreferences = {
  background: (typeof CANVAS_BACKGROUNDS)[number];
  spacing: (typeof CANVAS_SPACING)[number];
  dotFeedback: boolean;
  panOnScroll: boolean;
  smoothNavigation: boolean;
  alwaysShowConnections: boolean;
  connectionFlowEnabled: boolean;
};

export const DEFAULT_CANVAS_DISPLAY_PREFERENCES: Readonly<CanvasDisplayPreferences> = Object.freeze({
  background: "dots",
  spacing: 32,
  dotFeedback: true,
  panOnScroll: false,
  smoothNavigation: true,
  alwaysShowConnections: true,
  connectionFlowEnabled: true,
});
const STORAGE_PREFIX = "agenvas:canvas-display";
const STORAGE_VERSION = 1;
const READ_ERROR = "canvas.displayPreferences.readFailed";
const SAVE_ERROR = "canvas.displayPreferences.saveFailed";

export function canvasDisplayStorageKey(userId: string, projectId: string) {
  return `${STORAGE_PREFIX}:${encodeURIComponent(userId)}:${encodeURIComponent(projectId)}`;
}

type PreferenceState = {
  storageKey: string | null;
  preferences: CanvasDisplayPreferences;
  persistenceError: MessageKey | null;
};

function readPreferences(storageKey: string | null): PreferenceState {
  const defaults = { storageKey, preferences: DEFAULT_CANVAS_DISPLAY_PREFERENCES, persistenceError: null };
  if (!storageKey) return defaults;
  try {
    const raw = localStorage.getItem(storageKey);
    if (!raw) return defaults;
    const saved: unknown = JSON.parse(raw);
    if (typeof saved !== "object" || saved === null || !("version" in saved) || saved.version !== STORAGE_VERSION)
      return defaults;
    // Older v1 entries only store the two connection switches. Validate each
    // setting independently so a damaged value never replaces unrelated choices.
    const values: Record<string, unknown> = saved;
    const fallback = DEFAULT_CANVAS_DISPLAY_PREFERENCES;
    const flag = (key: Exclude<keyof CanvasDisplayPreferences, "background" | "spacing">) => {
      const value = values[key];
      return typeof value === "boolean" ? value : fallback[key];
    };
    return {
      ...defaults,
      preferences: {
        background: CANVAS_BACKGROUNDS.find(value => value === values.background) ?? fallback.background,
        spacing: CANVAS_SPACING.find(value => value === values.spacing) ?? fallback.spacing,
        dotFeedback: flag("dotFeedback"),
        panOnScroll: flag("panOnScroll"),
        smoothNavigation: flag("smoothNavigation"),
        alwaysShowConnections: flag("alwaysShowConnections"),
        connectionFlowEnabled: flag("connectionFlowEnabled"),
      },
    };
  } catch {
    return { ...defaults, persistenceError: READ_ERROR };
  }
}

/** Local presentation preferences only; the server remains authoritative for every relation. */
export function useCanvasDisplayPreferences(userId: string | undefined, projectId: string) {
  const storageKey = userId ? canvasDisplayStorageKey(userId, projectId) : null;
  const [state, setState] = useState(() => readPreferences(storageKey));
  // Resolve a newly authenticated user/project before rendering its preferences, avoiding a stale
  // preference frame or a write of the previous scope's defaults during hydration.
  if (state.storageKey !== storageKey) setState(readPreferences(storageKey));

  useEffect(() => {
    if (!storageKey) return;
    const synchronize = (event: StorageEvent) => {
      if (event.key === storageKey || event.key === null) setState(readPreferences(storageKey));
    };
    window.addEventListener("storage", synchronize);
    return () => window.removeEventListener("storage", synchronize);
  }, [storageKey]);

  function save(preferences: CanvasDisplayPreferences) {
    if (!storageKey) return;
    let persistenceError: MessageKey | null = null;
    try {
      localStorage.setItem(storageKey, JSON.stringify({ version: STORAGE_VERSION, ...preferences }));
    } catch {
      persistenceError = SAVE_ERROR;
    }
    setState({ storageKey, preferences, persistenceError });
  }

  return {
    preferences: state.preferences,
    persistenceError: state.persistenceError ? t(state.persistenceError) : null,
    setPreference: <K extends keyof CanvasDisplayPreferences>(key: K, value: CanvasDisplayPreferences[K]) =>
      save({ ...state.preferences, [key]: value }),
    reset: () => save(DEFAULT_CANVAS_DISPLAY_PREFERENCES),
    retrySave: () => save(state.preferences),
    ready: storageKey !== null,
  };
}
