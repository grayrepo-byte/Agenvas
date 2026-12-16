import { create } from "zustand";
import type { ComicDramaDocument, CreateDramaSeries, DramaSettings } from "@/shared/api/comicDrama";
import type { StoryInput } from "./dramaStudio";

type Kind = StoryInput["kind"];
type Source = Kind | "SAMPLE" | "BLANK";
export type DraftInput = Pick<StoryInput, "title" | "text" | "style" | "fixedScriptTiming">;
export type CreateIntent = {
  source: Source;
  key: string;
  request: CreateDramaSeries;
  sample?: { key: string; document: ComicDramaDocument };
};
export type ComposerDraft = {
  kind: Kind;
  drafts: Record<Kind, DraftInput>;
  settings?: DramaSettings;
  attempts: Partial<Record<Source, { fingerprint: string; command: CreateIntent }>>;
};

const blank: DraftInput = { title: "", text: "", style: "cinema" };
export const DEFAULT_COMPOSER: ComposerDraft = {
  kind: "STORY",
  drafts: { STORY: blank, SCRIPT: blank },
  attempts: {},
};
type DraftStore = {
  session: number;
  owners: Record<string, ComposerDraft>;
  change: (owner: string, session: number, update: (current: ComposerDraft) => ComposerDraft) => void;
  clear: () => void;
};

/** Keep both forms and uncertain creation attempts only for this login. File reads and network
 * callbacks can outlive a route or an entire session. Never restore them into a later session. */
export const useDramaComposerStore = create<DraftStore>(set => ({
  session: 0,
  owners: {},
  change: (owner, session, update) =>
    set(state => {
      if (!owner || session !== state.session) return state;
      const before = state.owners[owner] ?? DEFAULT_COMPOSER;
      const after = update(before);
      return after === before ? state : { owners: { ...state.owners, [owner]: after } };
    }),
  clear: () => set(state => ({ owners: {}, session: state.session + 1 })),
}));

export function acknowledgeCreation(before: ComposerDraft, command: CreateIntent): ComposerDraft {
  const { source } = command;
  const accepted = before.attempts[source];
  if (accepted?.command.key !== command.key) return before;
  const attempts = { ...before.attempts };
  delete attempts[source];
  if (source === "BLANK" || source === "SAMPLE") return { ...before, attempts };
  // A returned request can be older than a draft the creator started typing on their next visit.
  if (accepted.fingerprint !== draftFingerprint(before, source)) return { ...before, attempts };
  const other = source === "STORY" ? "SCRIPT" : "STORY";
  const hasOther = before.drafts[other].text || before.drafts[other].title;
  return {
    kind: hasOther ? other : "STORY",
    drafts: { ...before.drafts, [source]: blank },
    settings: hasOther ? before.settings : undefined,
    attempts,
  };
}

export function draftFingerprint(draft: ComposerDraft, source: Kind) {
  return JSON.stringify([draft.drafts[source], draft.settings]);
}
