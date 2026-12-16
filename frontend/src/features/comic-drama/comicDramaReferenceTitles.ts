import type { ComicDramaReference } from "@/shared/api/comicDrama";

/** Shots pin an image version, so a pin can represent multiple catalog entries. */
export function referenceTitlesByVersion(references: readonly ComicDramaReference[]): Map<string, string> {
  const names = new Map<string, Set<string>>();
  for (const { versionId, title } of references) {
    const titles = names.get(versionId) ?? new Set<string>();
    titles.add(title);
    names.set(versionId, titles);
  }
  return new Map(Array.from(names, ([id, titles]) => [id, [...titles].join(" / ")]));
}
