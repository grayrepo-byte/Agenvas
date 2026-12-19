import { create } from "zustand";
import type { ImageGenerationParameters, SaveMediaDraftRequest } from "../../shared/api/client";

export type MediaDraftRecovery = { request: SaveMediaDraftRequest; saving: boolean; error: Error | null };
export type MediaRunIntent = { key: string; expectedDraftVersion: number };

export type TextGenerationIntent = {
  key: string;
  projectId: string;
  artifactId: string;
  draftKey: string;
  prompt: string;
  expectedArtifactVersion: number;
  expectedCurrentVersionId: string;
};
type TextGenerationDraft = { prompt: string; intent: TextGenerationIntent | null };

export type LayoutDraft = {
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  /** A drop into a group is acknowledged together with the node's position. */
  groupId?: string | null;
};

type SaveState = "saved" | "saving" | "failed" | "conflict";

export const CANVAS_SELECTION_MODE = { SINGLE: "single", MULTIPLE: "multiple" } as const;
type CanvasSelectionMode = (typeof CANVAS_SELECTION_MODE)[keyof typeof CANVAS_SELECTION_MODE];

type CanvasInteractionState = {
  drafts: Record<string, LayoutDraft>;
  selectedIds: string[];
  /** Box selection remains a group gesture even when it contains only one card. */
  selectionMode: CanvasSelectionMode;
  saveState: SaveState;
  imageRatioDrafts: Record<string, ImageGenerationParameters["aspectRatio"]>;
  setImageRatioDraft: (key: string, ratio: ImageGenerationParameters["aspectRatio"]) => void;
  clearImageRatioDraft: (key: string) => void;
  mediaDraftRecoveries: Record<string, MediaDraftRecovery>;
  setMediaDraftRecovery: (key: string, recovery: MediaDraftRecovery) => void;
  clearMediaDraftRecovery: (key: string) => void;
  mediaRunIntents: Record<string, MediaRunIntent>;
  setMediaRunIntent: (scope: string, intent: MediaRunIntent) => void;
  clearMediaRunIntent: (scope: string, intent: MediaRunIntent) => void;
  clearMediaRunIntents: () => void;
  /** Memory-only prompts; closing a node editor is not a save or a generation. */
  textGenerationDrafts: Record<string, TextGenerationDraft>;
  setTextGenerationPrompt: (key: string, prompt: string) => void;
  setTextGenerationIntent: (key: string, intent: TextGenerationIntent) => void;
  clearTextGenerationIntent: (key: string, intentKey: string) => void;
  clearTextGenerationDrafts: () => void;
  updateDraft: (itemId: string, patch: LayoutDraft) => void;
  updateDrafts: (patches: ReadonlyMap<string, LayoutDraft>) => void;
  clearSubmittedDrafts: (submitted: readonly { itemId: string; draft: LayoutDraft | undefined }[]) => void;
  clearDraft: (itemId: string) => void;
  setSelectedIds: (itemIds: string[], mode?: CanvasSelectionMode) => void;
  setSaveState: (saveState: SaveState) => void;
};

/** Interaction-only state: persisted entities remain exclusively in TanStack Query. */
export const useCanvasStore = create<CanvasInteractionState>(set => ({
  drafts: {},
  selectedIds: [],
  selectionMode: CANVAS_SELECTION_MODE.SINGLE,
  saveState: "saved",
  imageRatioDrafts: {},
  mediaDraftRecoveries: {},
  mediaRunIntents: {},
  setMediaRunIntent: (scope, intent) =>
    set(state => ({ mediaRunIntents: { ...state.mediaRunIntents, [scope]: intent } })),
  clearMediaRunIntent: (scope, intent) =>
    set(state => {
      if (state.mediaRunIntents[scope] !== intent) return state;
      const remaining = { ...state.mediaRunIntents };
      delete remaining[scope];
      return { mediaRunIntents: remaining };
    }),
  clearMediaRunIntents: () => set({ mediaRunIntents: {} }),
  textGenerationDrafts: {},
  setTextGenerationPrompt: (key, prompt) =>
    set(state => ({
      textGenerationDrafts: { ...state.textGenerationDrafts, [key]: { prompt, intent: null } },
    })),
  setTextGenerationIntent: (key, intent) =>
    set(state => ({
      textGenerationDrafts: {
        ...state.textGenerationDrafts,
        [key]: {
          prompt: state.textGenerationDrafts[key]?.prompt ?? intent.prompt,
          intent,
        },
      },
    })),
  clearTextGenerationIntent: (key, intentKey) =>
    set(state => {
      const draft = state.textGenerationDrafts[key];
      if (!draft || draft.intent?.key !== intentKey) return state;
      return { textGenerationDrafts: { ...state.textGenerationDrafts, [key]: { ...draft, intent: null } } };
    }),
  clearTextGenerationDrafts: () => set({ textGenerationDrafts: {} }),
  setMediaDraftRecovery: (key, recovery) =>
    set(state => ({
      mediaDraftRecoveries: { ...state.mediaDraftRecoveries, [key]: recovery },
    })),
  clearMediaDraftRecovery: key =>
    set(state => {
      if (!(key in state.mediaDraftRecoveries)) return state;
      const { [key]: ignored, ...remaining } = state.mediaDraftRecoveries;
      void ignored;
      return { mediaDraftRecoveries: remaining };
    }),
  setImageRatioDraft: (key, ratio) =>
    set(state =>
      state.imageRatioDrafts[key] === ratio ? state : { imageRatioDrafts: { ...state.imageRatioDrafts, [key]: ratio } },
    ),
  clearImageRatioDraft: key =>
    set(state => {
      if (!(key in state.imageRatioDrafts)) return state;
      const { [key]: ignored, ...remaining } = state.imageRatioDrafts;
      void ignored;
      return { imageRatioDrafts: remaining };
    }),
  updateDraft: (itemId, patch) =>
    set(state => ({
      drafts: {
        ...state.drafts,
        [itemId]: { ...state.drafts[itemId], ...patch },
      },
    })),
  // One atomic notification per pointer sample, even for a whole group. The draft object
  // itself remains the acknowledgement token, including when coordinates happen to repeat.
  updateDrafts: patches =>
    set(state => {
      if (!patches.size) return state;
      const drafts = { ...state.drafts };
      for (const [id, patch] of patches) drafts[id] = { ...drafts[id], ...patch };
      return { drafts };
    }),
  clearSubmittedDrafts: submitted =>
    set(state => {
      let drafts = state.drafts;
      for (const { itemId, draft } of submitted) {
        if (!draft || drafts[itemId] !== draft) continue;
        if (drafts === state.drafts) drafts = { ...state.drafts };
        delete drafts[itemId];
      }
      return drafts === state.drafts ? state : { drafts };
    }),
  clearDraft: itemId =>
    set(state => {
      const { [itemId]: ignored, ...remaining } = state.drafts;
      void ignored;
      return { drafts: remaining };
    }),
  setSelectedIds: (selectedIds, mode) =>
    set(state => {
      const selectionMode =
        selectedIds.length > 1 ? CANVAS_SELECTION_MODE.MULTIPLE : (mode ?? CANVAS_SELECTION_MODE.SINGLE);
      return state.selectionMode === selectionMode &&
        state.selectedIds.length === selectedIds.length &&
        state.selectedIds.every((itemId, index) => itemId === selectedIds[index])
        ? state
        : { selectedIds, selectionMode };
    }),
  setSaveState: saveState => set({ saveState }),
}));
