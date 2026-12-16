import type { CharacterProfile } from "@/shared/api/client";
import type { ComicDramaEpisode, ComicDramaReference, ComicDramaScene } from "@/shared/api/comicDrama";

// A heading or an explicit list can supply names. Keep the source in the editable script.
export const SCENE_HEADING =
  /^(?:第[\d零〇一二三四五六七八九十百千两]+场|(?:场次|场景|scene|シーン|сцена)\s*[\d零〇一二三四五六七八九十百千两]+|(?:INT\.?\s*\/\s*EXT\.?|INT\.|EXT\.|I\/E\.))(?=$|[\s：:、.\-—])/iu;
const ASSET_LABELS = {
  CHARACTER: /^(?:人物|角色|出场人物|cast|characters?|登場人物|персонажи)$/iu,
  SCENE: /^(?:地点|场景|location|場所|локация)$/iu,
  PROP: /^(?:道具|props?|小道具|реквизит)$/iu,
};
type AssetKind = keyof typeof ASSET_LABELS;
const KINDS = Object.keys(ASSET_LABELS) as AssetKind[];
const normalize = (name: string) => name.normalize("NFKC").trim().toLowerCase();

export function assetList(line: string) {
  const match = /^([^：:]+)[：:]\s*(.+)$/u.exec(line.trim());
  if (!match?.[1] || !match[2]) return;
  const label = match[1].trim();
  const kind = KINDS.find(key => ASSET_LABELS[key].test(label));
  if (!kind) return;
  const names = (kind === "SCENE" ? [match[2]] : match[2].split(/[,，、;；]/u))
    .map(name => name.trim())
    .filter(Boolean);
  return names.length ? { kind, names } : undefined;
}

export function sceneAssets(scene: ComicDramaScene) {
  const names: Record<AssetKind, string[]> = { CHARACTER: [], SCENE: [], PROP: [] };
  if (scene.location.trim()) names.SCENE.push(scene.location.trim());
  const action = scene.action
    .split("\n")
    .filter(line => {
      const entry = assetList(line);
      if (!entry) return true;
      names[entry.kind].push(...entry.names);
      return false;
    })
    .join("\n")
    .trim();
  if (!names.SCENE.length && SCENE_HEADING.test(scene.title)) {
    const location = scene.title
      .replace(SCENE_HEADING, "")
      .replace(/^[\s：:、.\-—]+/u, "")
      .split(/\s+[-—]\s+/u)[0]
      ?.trim();
    if (location) names.SCENE.push(location);
  }
  return { names, action };
}

/** These are creation shortcuts, never saved data or a source of authority for a shot. */
export function missingScriptAssets(
  episode: ComicDramaEpisode,
  characters: CharacterProfile[],
  references: ComicDramaReference[],
) {
  const known = new Set<string>();
  function key(kind: AssetKind, name: string) {
    return `${kind}/${normalize(name)}`;
  }
  characters.forEach(profile => {
    if (!profile.archived) known.add(key("CHARACTER", profile.content.name));
  });
  for (const reference of references) {
    for (const name of [reference.title, ...(reference.aliases ?? [])]) known.add(key(reference.kind, name));
  }
  const missing: { kind: AssetKind; name: string }[] = [];
  for (const scene of episode.scenes) {
    const { names } = sceneAssets(scene);
    for (const line of scene.lines) if (line.kind === "DIALOGUE") names.CHARACTER.push(line.speaker.trim());
    for (const kind of KINDS) {
      for (const name of names[kind]) {
        const id = key(kind, name);
        if (!name || name.length > (kind === "CHARACTER" ? 160 : 240) || known.has(id)) continue;
        known.add(id);
        missing.push({ kind, name });
      }
    }
  }
  return missing;
}
