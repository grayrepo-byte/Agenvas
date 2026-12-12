import type { CharacterProfile } from "@/shared/api/client";
import type {
  ComicDramaCharacterLook,
  ComicDramaEpisode,
  ComicDramaReference,
  ComicDramaShot,
} from "@/shared/api/comicDrama";
import { referenceTitlesByVersion } from "./comicDramaReferenceTitles";
import { sceneAssets } from "./comicDramaScriptAssets";

export const MAX_SHOT_LOOKS = 12;
export const MAX_SHOT_REFERENCES = 30;
export const MAX_EPISODE_SHOTS = 200;

export type ShotMatch = {
  id: string;
  label: string;
  thumbnailId: string;
  suggested: boolean;
} & (
  { kind: "CHARACTER"; selection: ComicDramaCharacterLook } | { kind: ComicDramaReference["kind"]; versionId: string }
);

function normalize(text: string) {
  return text.normalize("NFKC").trim().toLowerCase();
}

function keyword(name: string) {
  const term = normalize(name);
  if (!term) return undefined;
  // Names in continuous scripts don't require spaces. For other scripts avoid e.g. Ann in Joanne.
  if (/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(term))
    return { term, test: (context: string) => context.includes(term) };
  const literal = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern = new RegExp(`(?:^|[^\\p{L}\\p{N}\\p{M}])${literal}(?:$|[^\\p{L}\\p{N}\\p{M}])`, "u");
  return { term, test: (context: string) => pattern.test(context) };
}

/** Build suggestions exclusively from the project's catalog. No identifiers from generated text are trusted. */
export function createShotMatcher(
  episode: ComicDramaEpisode,
  characters: CharacterProfile[],
  references: ComicDramaReference[],
) {
  const scenes = new Map(episode.scenes.map(scene => [scene.id, scene]));
  const parsed = new Map<string, ReturnType<typeof sceneAssets>>();
  const lines = new Map(episode.scenes.flatMap(scene => scene.lines.map(line => [line.id, line] as const)));
  const cast = characters.flatMap(profile => {
    const name = keyword(profile.content.name);
    return name && !profile.archived ? [{ profile, name }] : [];
  });
  const titles = referenceTitlesByVersion(references);
  const assets = references.map(reference => ({
    reference,
    names: [reference.title, ...(reference.aliases ?? [])].map(keyword).filter(name => name !== undefined),
  }));
  return (shot: ComicDramaShot): ShotMatch[] => {
    const source = shot.sceneId ? scenes.get(shot.sceneId) : undefined;
    if (source && !parsed.has(source.id)) parsed.set(source.id, sceneAssets(source));
    const scene = source && parsed.get(source.id);
    const dialogue = shot.lineIds.flatMap(id => lines.get(id) ?? []);
    const speakers = new Set(dialogue.filter(line => line.kind === "DIALOGUE").map(line => normalize(line.speaker)));
    const visual = normalize(
      [shot.title, shot.description.trim() || scene?.action, ...dialogue.map(line => line.text)].join("\n"),
    );
    const location = normalize([scene?.names.SCENE.join("\n"), source?.title, visual].join("\n"));
    const matches: ShotMatch[] = [];
    const declaredCast = new Set(scene?.names.CHARACTER.map(normalize));
    const declaredProps = new Set(scene?.names.PROP.map(normalize));
    const present = cast.filter(
      ({ name }) => speakers.has(name.term) || name.test(visual) || declaredCast.has(name.term),
    );
    for (const { profile, name } of present) {
      if (shot.characterLooks?.some(item => item.characterId === profile.id)) continue;
      const looks = profile.content.looks.filter(look => look.views.length);
      const unique = looks.length === 1 && present.filter(item => item.name.term === name.term).length === 1;
      for (const look of looks) {
        const view = look.views[0];
        if (!view) continue;
        matches.push({
          id: `${profile.id}/${profile.version}/${look.id}`,
          label: `${profile.content.name} · ${look.name}`,
          kind: "CHARACTER",
          selection: { characterId: profile.id, characterVersion: profile.version, lookId: look.id },
          thumbnailId: view.versionId,
          suggested: unique && (speakers.has(name.term) || name.test(visual)),
        });
      }
    }
    const found = assets.flatMap(({ reference, names }) => {
      const text = reference.kind === "SCENE" ? location : visual;
      const terms = names.filter(name => name.test(text)).map(name => name.term);
      const declared = reference.kind === "PROP" && names.some(name => declaredProps.has(name.term));
      return terms.length || declared ? [{ reference, terms }] : [];
    });
    const seen = new Set(shot.referenceVersionIds);
    for (const { reference, terms } of found) {
      if (seen.has(reference.versionId)) continue;
      seen.add(reference.versionId);
      // Keep homonyms, shared aliases and competing locations available for an explicit choice.
      const ambiguous = found.some(
        other =>
          other.reference.versionId !== reference.versionId &&
          other.reference.kind === reference.kind &&
          (reference.kind === "SCENE" || other.terms.some(term => terms.includes(term))),
      );
      matches.push({
        id: reference.id,
        label: titles.get(reference.versionId) ?? reference.title,
        kind: reference.kind,
        versionId: reference.versionId,
        thumbnailId: reference.versionId,
        suggested: terms.length > 0 && !ambiguous,
      });
    }
    return matches;
  };
}

/** Existing pins take precedence, including older character revisions and manually added media. */
export function withShotMatches(shot: ComicDramaShot, matches: ShotMatch[]): ComicDramaShot {
  const characterLooks = [...(shot.characterLooks ?? [])];
  const referenceVersionIds = new Set(shot.referenceVersionIds);
  for (const match of matches) {
    if (match.kind === "CHARACTER") {
      if (characterLooks.some(item => item.characterId === match.selection.characterId)) continue;
      characterLooks.push(match.selection);
    } else referenceVersionIds.add(match.versionId);
  }
  return { ...shot, characterLooks, referenceVersionIds: [...referenceVersionIds] };
}
