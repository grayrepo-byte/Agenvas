import type { CharacterProfile } from "@/shared/api/client";
import type {
  ComicDramaCharacterLook,
  ComicDramaDocument,
  ComicDramaReference,
  ComicDramaScene,
  ComicDramaShot,
} from "@/shared/api/comicDrama";
import { t } from "@/shared/i18n";
import type { ProductionTarget } from "./comicDramaProgress";
import { sceneAssets } from "./comicDramaScriptAssets";

type Point = { episodeId: string; target: ProductionTarget; label: string; title: string };
type Kind = "character" | "location" | "scene" | "time" | "weather" | "prop" | "carried";
export type Finding = { kind: Kind; reason: string; detail: string; previous: Point; current: Point };
type Appearance = { point: Point; selection: ComicDramaCharacterLook };
type Asset = { name: string; terms: Set<string> };
type Frame = {
  point: Point;
  scene?: ComicDramaScene;
  location: string;
  visual: string;
  scenes: Map<string, Asset>;
  props: Map<string, Asset>;
};

function normalized(value = "") {
  return value.normalize("NFKC").trim().toLowerCase().replace(/\s+/gu, " ");
}

// A pinned image can have several catalog names. Resolve names to versions only when unambiguous.
function catalog(references: ComicDramaReference[]) {
  const byKind = { PROP: new Map<string, Asset>(), SCENE: new Map<string, Asset>() };
  const locations = new Map<string, string | null>();
  for (const { kind, versionId, title, aliases } of references) {
    const asset = byKind[kind].get(versionId) ?? { name: title, terms: new Set<string>() };
    for (const term of [title, ...(aliases ?? [])].map(normalized).filter(Boolean)) {
      asset.terms.add(term);
      if (kind === "SCENE") {
        const ambiguous = locations.has(term) && locations.get(term) !== versionId;
        locations.set(term, ambiguous ? null : versionId);
      }
    }
    byKind[kind].set(versionId, asset);
  }
  return { ...byKind, locations };
}
type Catalog = ReturnType<typeof catalog>;

function pinned(shot: ComicDramaShot, assets: Map<string, Asset>) {
  const result = new Map<string, Asset>();
  for (const version of shot.referenceVersionIds) {
    const item = assets.get(version);
    if (item) result.set(version, item);
  }
  return result;
}

function description(selection: ComicDramaCharacterLook, profile?: CharacterProfile) {
  // A stable look ID can refer to different details in different revisions.
  const exact = profile?.version === selection.characterVersion ? profile.content : undefined;
  const look = exact?.looks.find(item => item.id === selection.lookId);
  const version = `v${selection.characterVersion}`;
  if (!look) return t("comicDrama.continuityPinned", { 0: version });
  return [version, look.name, look.ageStage, look.clothing, look.expression].filter(Boolean).join(" · ");
}

function checkAppearance(findings: Finding[], previous: Appearance, current: Appearance, profile?: CharacterProfile) {
  const old = previous.selection;
  const next = current.selection;
  const changedLook = old.lookId !== next.lookId;
  if (!changedLook && old.characterVersion === next.characterVersion) return;
  const known = profile && (profile.version === old.characterVersion || profile.version === next.characterVersion);
  const name = known ? profile.content.name : t("comicDrama.characterReference");
  findings.push({
    kind: "character",
    reason: t(changedLook ? "comicDrama.continuityLook" : "comicDrama.continuityRevision", { 0: name }),
    detail: `${description(old, profile)} → ${description(next, profile)}`,
    previous: previous.point,
    current: current.point,
  });
}

// Restrict free-text hints to explicit carrying actions. Mentions alone (including dialogue) are not evidence.
const HELD =
  /(?:拿[着起]?|手持|握[着紧]|撑[着开]?|举[着起]|提[着起]|拎[着起]|捧[着起]|抱[着起]|攥[着紧]|\b(?:holds?|holding|carries|carrying|clutches|grips)\b|を(?:手に|持|握|抱)|(?:держит|нес[её]т|сжимает))/u;
const PUT_DOWN =
  /(?:放下|丢下|交给|递给|收起|扔掉|搁下|松开|\b(?:puts? down|sets? down|hands? over|drops?)\b|を(?:置|渡)|(?:положил|отдал|бросил))/u;
const OBJECTS = [
  /(?:拿[着起]?|手持|握[着紧]|撑[着开]?|举[着起]|提[着起]|拎[着起]|捧[着起]|抱[着起]|攥[着紧])\s*(?:[一两二三四五\d][把个只部本封支束杯张串件柄])?([\p{Script=Han}]{0,6}?(?:伞|手机|钥匙|手提箱|行李箱|背包|书包|手袋|花束|鲜花|信封|照片|书本|水杯|咖啡|车票|手电筒|相机))/gu,
  /\b(?:holds?|holding|carries|carrying|clutches|grips)\s+(?:(?:a|an|the|his|her|their)\s+)?((?:[a-z]+\s+){0,2}?(?:umbrella|phone|keys?|suitcase|bag|bouquet|envelope|photo|book|cup|ticket|camera))\b/gu,
  /((?:赤い|白い|黒い|青い|黄色い)?(?:傘|スマホ|鍵|バッグ|写真|封筒))を(?:手に|持|握|抱)/gu,
  /(?:держит|нес[её]т|сжимает)\s+((?:[а-яё]+\s+){0,2}?(?:зонт|телефон|ключи|сумку|фото|конверт))(?!\p{L})/gu,
];

function mentions(text: string, asset: Asset) {
  for (const term of asset.terms) if (text.includes(term)) return true;
  return false;
}

function missingProps(previous: Frame, current: Frame, assets: Catalog) {
  const missing = new Set<string>();
  const carried = new Set<string>();
  const putDown = PUT_DOWN.test(previous.visual);
  for (const [id, prop] of previous.props) {
    if (!current.props.has(id) && !mentions(current.visual, prop) && !putDown) missing.add(prop.name);
  }
  if (putDown || !current.visual || !HELD.test(previous.visual)) return { missing, carried };
  const recognized: Asset[] = [];
  const actions = previous.visual.split(/[，。？！；、.,!?:;]/u).filter(part => HELD.test(part));
  for (const [id, prop] of assets.PROP) {
    if (!actions.some(action => mentions(action, prop))) continue;
    recognized.push(prop);
    if (!previous.props.has(id) && !current.props.has(id) && !mentions(current.visual, prop)) carried.add(prop.name);
  }
  for (const pattern of OBJECTS) {
    for (const match of previous.visual.matchAll(pattern)) {
      const name = match[1];
      if (!name || recognized.some(prop => mentions(name, prop))) continue;
      if (!current.visual.includes(name) && ![...current.props.values()].some(prop => mentions(name, prop)))
        carried.add(name);
    }
  }
  return { missing, carried };
}

/** World changes are meaningful at a cut, not between unrelated locations or across unwritten episodes. */
function compareCut(findings: Finding[], previous: Frame, current: Frame, assets: Catalog) {
  const from = normalized(previous.location);
  const to = normalized(current.location);
  const sameScene =
    previous.point.episodeId === current.point.episodeId && previous.point.target.scene === current.point.target.scene;
  const sameLocation =
    from &&
    to &&
    (from === to || (!!assets.locations.get(from) && assets.locations.get(from) === assets.locations.get(to)));
  const sharedSet = [...previous.scenes.keys()].some(id => current.scenes.has(id));
  if (!sameScene && !sameLocation && !sharedSet) return;
  const add = (kind: Kind, reason: string, detail: string) =>
    findings.push({ kind, reason, detail, previous: previous.point, current: current.point });
  if (sharedSet && from && to && !sameLocation)
    add("location", t("comicDrama.continuityLocation"), `${previous.location} → ${current.location}`);
  for (const field of ["time", "weather"] as const) {
    const before = previous.scene?.[field]?.trim();
    const after = current.scene?.[field]?.trim();
    if (before && after && normalized(before) !== normalized(after))
      add(
        field,
        t(field === "time" ? "comicDrama.continuityTime" : "comicDrama.continuityWeather"),
        `${before} → ${after}`,
      );
  }
  if (previous.scenes.size !== current.scenes.size || [...previous.scenes.keys()].some(id => !current.scenes.has(id))) {
    const titles = (frame: Frame) => [...frame.scenes.values()].map(asset => asset.name).join(" / ") || "—";
    add("scene", t("comicDrama.continuityScene"), `${titles(previous)} → ${titles(current)}`);
  }
  const { missing, carried } = missingProps(previous, current, assets);
  if (missing.size) add("prop", t("comicDrama.continuityProp"), [...missing].join(" / "));
  if (carried.size) add("carried", t("comicDrama.continuityCarried"), [...carried].join(" / "));
}

/** Read-only storyboard checks. Each risk belongs to the later shot, with a link back to the exact earlier pin. */
export function checkContinuity(document: ComicDramaDocument, characters: CharacterProfile[]) {
  const result = new Map<string, Finding[]>();
  const profiles = new Map(characters.map(profile => [profile.id, profile]));
  const appearances = new Map<string, Appearance>();
  const assets = catalog(document.references);
  let previous: Frame | undefined;
  document.episodes.forEach((episode, episodeIndex) => {
    const findings: Finding[] = [];
    result.set(episode.id, findings);
    if (!episode.shots.length) previous = undefined;
    const scenes = new Map(episode.scenes.map(scene => [scene.id, { scene, ...sceneAssets(scene) }]));
    const counts = new Map<string | null, number>();
    for (const { sceneId } of episode.shots) counts.set(sceneId, (counts.get(sceneId) ?? 0) + 1);
    episode.shots.forEach((shot, shotIndex) => {
      const point: Point = {
        episodeId: episode.id,
        target: { view: "shots", scene: shot.sceneId, shot: shot.id },
        label: t("comicDrama.continuityPoint", { 0: episodeIndex + 1, 1: shotIndex + 1 }),
        title: [episode.title, shot.title].filter(Boolean).join(" · "),
      };
      for (const selection of shot.characterLooks ?? []) {
        const prior = appearances.get(selection.characterId);
        if (prior) checkAppearance(findings, prior, { point, selection }, profiles.get(selection.characterId));
        appearances.set(selection.characterId, { point, selection });
      }
      const source = shot.sceneId ? scenes.get(shot.sceneId) : undefined;
      // Multi-shot scene directions may describe a different moment. Use them only for a one-shot scene.
      const action = shot.description.trim() || (counts.get(shot.sceneId) === 1 ? source?.action : "");
      const current: Frame = {
        point,
        scene: source?.scene,
        location: source?.names.SCENE[0] ?? "",
        visual: normalized(
          [shot.title === t("comicDrama.newShot") ? "" : shot.title, action].filter(Boolean).join(" "),
        ),
        scenes: pinned(shot, assets.SCENE),
        props: pinned(shot, assets.PROP),
      };
      if (previous) compareCut(findings, previous, current, assets);
      previous = current;
    });
  });
  return result;
}
