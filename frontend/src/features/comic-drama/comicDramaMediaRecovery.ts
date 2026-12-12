import { useEffect, useMemo, useState } from "react";
import type { ComicDramaDocument, ComicDramaMediaRequest } from "@/shared/api/comicDrama";

export const DRAMA_MEDIA_KINDS = ["KEYFRAME", "VIDEO", "DUBBING"] as const;

export type MediaSubmission = {
  key: string;
  request: Pick<
    ComicDramaMediaRequest,
    "episodeId" | "expectedVersion" | "kind" | "targetId" | "capabilityId" | "expectedCapabilityVersion"
  > & {
    quoteToken: string;
    acknowledgeUnknown: boolean;
  };
};

const UUID = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
const FINGERPRINT = /^[\da-f]{64}$/u;

export function mediaSubmissionKey(ownerId: string, projectId: string, episodeId: string) {
  return `agenvas.comic-drama.media.v1/${ownerId}/${projectId}/${episodeId}`;
}

export function readMediaSubmissions(storageKey: string, episodeId: string): MediaSubmission[] {
  try {
    const raw: unknown = JSON.parse(sessionStorage.getItem(storageKey) ?? "[]");
    return Array.isArray(raw) ? raw.flatMap(value => readSubmission(value, episodeId) ?? []) : [];
  } catch {
    return [];
  }
}

function readSubmission(value: unknown, episodeId: string): MediaSubmission | undefined {
  if (typeof value !== "object" || !value || !("key" in value) || !("request" in value)) return;
  const { key, request } = value;
  if (typeof key !== "string" || !UUID.test(key) || typeof request !== "object" || !request) return;
  const input = request as Partial<MediaSubmission["request"]>;
  const { expectedVersion, expectedCapabilityVersion, kind, targetId, capabilityId, quoteToken, acknowledgeUnknown } =
    input;
  if (
    input.episodeId !== episodeId ||
    !kind ||
    !DRAMA_MEDIA_KINDS.includes(kind) ||
    typeof expectedVersion !== "number" ||
    !Number.isSafeInteger(expectedVersion) ||
    expectedVersion < 1 ||
    typeof expectedCapabilityVersion !== "number" ||
    !Number.isSafeInteger(expectedCapabilityVersion) ||
    expectedCapabilityVersion < 1 ||
    typeof targetId !== "string" ||
    !UUID.test(targetId) ||
    typeof capabilityId !== "string" ||
    !UUID.test(capabilityId) ||
    typeof quoteToken !== "string" ||
    !FINGERPRINT.test(quoteToken) ||
    typeof acknowledgeUnknown !== "boolean"
  )
    return;
  return {
    key,
    request: {
      episodeId,
      expectedVersion,
      expectedCapabilityVersion,
      kind,
      targetId,
      capabilityId,
      quoteToken,
      acknowledgeUnknown,
    },
  };
}

/** Keep only command identifiers, versions and the quote digest, so a reload can replay the same confirmed input. */
export function writeMediaSubmissions(storageKey: string, submissions: MediaSubmission[]) {
  try {
    if (submissions.length) sessionStorage.setItem(storageKey, JSON.stringify(submissions));
    else sessionStorage.removeItem(storageKey);
  } catch {
    // Within the open view, in-memory recovery remains available when storage is denied.
  }
}

/** A split can move a target twice or remove the original episode. Only read this owner's project buckets. */
function readProjectSubmissions(prefix: string) {
  const submissions: MediaSubmission[] = [];
  try {
    for (let index = 0; index < sessionStorage.length; index++) {
      const key = sessionStorage.key(index);
      if (!key?.startsWith(prefix)) continue;
      const source = key.slice(prefix.length);
      if (UUID.test(source)) submissions.push(...readMediaSubmissions(key, source));
    }
  } catch {
    // Browser policy can deny access to sessionStorage itself.
  }
  return submissions;
}

/** Only the notice follows a uniquely located shot or line. An ambiguous or deleted target stays at its source. */
function visibleSubmissions(document: ComicDramaDocument, episodeId: string, submissions: MediaSubmission[]) {
  return submissions.filter(({ request }) => {
    const matches = document.episodes.filter(episode =>
      request.kind === "DUBBING"
        ? episode.scenes.some(scene => scene.lines.some(line => line.id === request.targetId))
        : episode.shots.some(shot => shot.id === request.targetId),
    );
    return (matches.length === 1 ? matches[0]!.id : request.episodeId) === episodeId;
  });
}

type Change = (current: MediaSubmission[]) => MediaSubmission[];
const observers = new Map<string, Set<(change: Change) => void>>();

export function useMediaSubmissions(
  ownerId: string,
  projectId: string,
  document: ComicDramaDocument,
  episodeId: string,
) {
  const prefix = mediaSubmissionKey(ownerId, projectId, "");
  const [all, setAll] = useState(() => readProjectSubmissions(prefix));
  useEffect(() => {
    const listeners = observers.get(prefix) ?? new Set<(change: Change) => void>();
    listeners.add(setAll);
    observers.set(prefix, listeners);
    return () => {
      listeners.delete(setAll);
      if (!listeners.size) observers.delete(prefix);
    };
  }, [prefix]);
  const pending = useMemo(() => visibleSubmissions(document, episodeId, all), [all, document, episodeId]);

  function track(added: MediaSubmission[], resolved: MediaSubmission[]) {
    const sources = new Set([...added, ...resolved].map(item => item.request.episodeId));
    for (const source of sources) {
      const next = added.filter(item => item.request.episodeId === source);
      const removed = new Set(resolved.filter(item => item.request.episodeId === source).map(item => item.key));
      const change: Change = current => [
        ...current.filter(
          item =>
            item.request.episodeId !== source ||
            (!removed.has(item.key) && !next.some(entry => entry.key === item.key)),
        ),
        ...next,
      ];
      // A response from a previously mounted panel can arrive after a split. Amend the live source
      // bucket instead of restoring the panel's stale copy, then notify the currently mounted panel.
      const key = mediaSubmissionKey(ownerId, projectId, source);
      writeMediaSubmissions(key, change(readMediaSubmissions(key, source)));
      observers.get(prefix)?.forEach(notify => notify(change));
    }
  }
  return { pending, track };
}
