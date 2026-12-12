import type { ComicDramaMediaRequest } from "@/shared/api/comicDrama";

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
