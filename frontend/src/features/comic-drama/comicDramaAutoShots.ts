import type { ComicDramaEpisode, ComicDramaLine, ComicDramaScene, ComicDramaShot } from "@/shared/api/comicDrama";
import { getLocale, t } from "@/shared/i18n";
import { newShot } from "./comicDramaDraft";
import { assetList, sceneAssets } from "./comicDramaScriptAssets";
import { orderedScriptRows } from "./comicDramaScriptImport";

// Work in the same 100 ms increments as the shot editor. The target is a pacing guide,
// not permission to squeeze a long line into a shorter shot or hold a still indefinitely.
const STEP_MS = 100;
const MAX_HOLD_STEPS = 60;
const MAX_ACTION_GROUPS = 24;
const MAX_SHOT_STEPS = 3_600_000 / STEP_MS;
const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu;

function speakingSteps(text: string) {
  const characters = text.match(CJK)?.length ?? 0;
  const words = text.replace(CJK, " ").match(/[\p{L}\p{N}]+/gu)?.length ?? 0;
  const pauses = text.match(/[,，。.!！？?…、:：;；]+/gu)?.length ?? 0;
  const estimate = 500 + characters * 220 + words * 380 + pauses * 160;
  return Math.min(MAX_SHOT_STEPS, Math.max(16, Math.ceil(estimate / STEP_MS)));
}

function excerpt(text: string) {
  const compact = text.replace(/\s+/gu, " ").trim();
  return compact.length > 36
    ? compact
        .slice(0, 35)
        .replace(/[\uD800-\uDBFF]$/u, "")
        .trimEnd() + "…"
    : compact;
}

function spokenShot(line: ComicDramaLine, previous?: ComicDramaLine) {
  if (line.kind === "NARRATION") {
    return {
      title: `${t("comicDrama.narration")} · ${excerpt(line.text)}`,
      description: line.text.trim(),
      framing: t("comicDrama.autoFramingWide"),
    };
  }
  const name = line.speaker.trim();
  const prior = previous?.kind === "DIALOGUE" && previous.speaker.trim();
  const reply = name && prior && name !== prior;
  const question = /[?？]["'”’」』）)]*$/u.test(line.text.trim());
  const [title, direction, framing] = reply
    ? (["comicDrama.autoTitleReply", "comicDrama.autoCameraReply", "comicDrama.autoFramingReverse"] as const)
    : question
      ? (["comicDrama.autoTitleQuestion", "comicDrama.autoCameraQuestion", "comicDrama.autoFramingClose"] as const)
      : (["comicDrama.autoTitleDialogue", "comicDrama.autoCameraSpeaker", "comicDrama.autoFramingMedium"] as const);
  return {
    // Dialogue already travels by line ID. Copying it into a visual prompt would preserve
    // obsolete wording after an author revised that line.
    title: t(title, { 0: excerpt(name) || t("comicDrama.autoTitleSpeaker") }),
    description: t(direction, { 0: name || t("comicDrama.autoTitleSpeaker") }),
    framing: t(framing),
  };
}

function actionBeats(action: string, segmenter: Intl.Segmenter) {
  if (!action.trim()) return [];
  const sentences = Array.from(segmenter.segment(action), part => part.segment.split(/(?<=[;；])/u)).flat();
  // Keep long paragraphs usable in the preview without dropping their tail.
  const groupSize = Math.max(1, Math.ceil(sentences.length / MAX_ACTION_GROUPS));
  const beats: string[] = [];
  for (let i = 0; i < sentences.length; i += groupSize) {
    const beat = sentences
      .slice(i, i + groupSize)
      .join("")
      .trim();
    if (beat) beats.push(beat);
  }
  return beats;
}

type Beat = { actions: string[]; line?: ComicDramaLine };

/** Imported scripts have an exact interleaving. Keep dialogue cuts even with multiline action,
 * and leave action after the final speaker at the end of the scene. */
function sceneBeats(scene: ComicDramaScene, segmenter: Intl.Segmenter): Beat[] {
  const { action, names } = sceneAssets(scene);
  if (action && scene.actionRowsBeforeLines?.length) {
    const beats: Beat[] = [];
    let rows: string[] = [];
    for (const row of orderedScriptRows(scene)) {
      if (typeof row === "string") {
        if (!assetList(row)) rows.push(row);
      } else if (row.text.trim()) {
        beats.push({ actions: actionBeats(rows.join("\n"), segmenter), line: row });
        rows = [];
      }
    }
    if (rows.length) beats.push({ actions: actionBeats(rows.join("\n"), segmenter) });
    return beats;
  }
  // Hand-authored and older scenes don't have interleaving information.
  const lines = scene.lines.filter(line => line.text.trim());
  const actions = actionBeats(action, segmenter);
  const location = names.SCENE[0];
  if (!actions.length && location) actions.push([location, scene.time.trim()].filter(Boolean).join(" · "));
  const slots = Math.max(lines.length, 1);
  return Array.from({ length: slots }, (_, index) => ({
    actions: actions.slice(
      Math.ceil((index * actions.length) / slots),
      Math.ceil(((index + 1) * actions.length) / slots),
    ),
    line: lines[index],
  }));
}

/** Order includes the IDs of previously covered beats, so adopting a subset leaves useful insertion points. */
export function planComicDramaShots(episode: ComicDramaEpisode, sceneIds: readonly string[]) {
  const selected = new Set(sceneIds);
  const covered = new Map(episode.shots.flatMap(shot => shot.lineIds.map(id => [id, shot.id] as const)));
  const segmenter = new Intl.Segmenter(getLocale(), { granularity: "sentence" });
  const shots: ComicDramaShot[] = [];
  const order: string[] = [];
  let plannedScenes = 0;
  let otherScenes = 0;
  for (const scene of episode.scenes) {
    const existing = episode.shots.filter(shot => shot.sceneId === scene.id);
    if (!selected.has(scene.id)) {
      if (
        !existing.length &&
        (scene.action.trim() || scene.location.trim() || scene.lines.some(line => line.text.trim()))
      )
        otherScenes++;
      continue;
    }
    const start = shots.length;
    const descriptions = new Map<string, string[]>();
    for (const shot of existing) {
      const key = shot.description.trim();
      if (key) descriptions.set(key, [...(descriptions.get(key) ?? []), shot.id]);
    }
    const whole = descriptions.get(scene.action.trim())?.[0];
    let actionIndex = 0;
    let previous: ComicDramaLine | undefined;
    for (const { actions, line } of sceneBeats(scene, segmenter)) {
      const before = shots.length;
      for (const beat of actions) {
        const opening = actionIndex++ === 0;
        // Repeated actions are distinct beats. One old close-up cannot cover two occurrences.
        const existingId = whole ?? descriptions.get(beat)?.shift();
        if (existingId) {
          order.push(existingId);
          continue;
        }
        const shot = {
          ...newShot(scene.id),
          title: excerpt(beat),
          description: beat,
          framing: t(opening ? "comicDrama.autoFramingWide" : "comicDrama.autoFramingMedium"),
          durationMs: opening ? 2500 : 1800,
        };
        shots.push(shot);
        order.push(shot.id);
      }
      if (!line) continue;
      const speakerBefore = previous;
      previous = line;
      const anchor = covered.get(line.id);
      if (anchor) {
        order.push(anchor);
        continue;
      }
      const visual = shots[before];
      if (visual && line.kind === "NARRATION") {
        visual.lineIds = [line.id];
        visual.durationMs = Math.max(visual.durationMs, speakingSteps(line.text) * STEP_MS);
      } else {
        const shot = {
          ...newShot(scene.id),
          ...spokenShot(line, speakerBefore),
          lineIds: [line.id],
          durationMs: speakingSteps(line.text) * STEP_MS,
        };
        shots.push(shot);
        order.push(shot.id);
      }
    }
    if (shots.length > start) plannedScenes++;
  }
  if (!shots.length) return { shots, order };
  const usedMs = episode.shots.reduce((total, shot) => total + shot.durationMs, 0);
  const share = plannedScenes / (plannedScenes + otherScenes);
  const budget = Math.floor(((episode.targetSeconds * 1000 - usedMs) * share) / STEP_MS);
  const minimum = shots.reduce((total, shot) => total + shot.durationMs / STEP_MS, 0);
  let spare = Math.max(0, budget - minimum);
  shots.forEach((shot, index) => {
    const hold = Math.min(
      MAX_HOLD_STEPS,
      Math.round(spare / (shots.length - index)),
      MAX_SHOT_STEPS - shot.durationMs / STEP_MS,
    );
    shot.durationMs += hold * STEP_MS;
    spare -= hold;
  });
  return { shots, order };
}

/** Insert in the gaps of the existing board. If its author has recut it, neither the
 * existing shots nor the selected batch may be silently sorted by scene. */
export function insertPlannedShots(
  episode: ComicDramaEpisode,
  selected: ComicDramaShot[],
  order: readonly string[],
): ComicDramaShot[] {
  const existing = episode.shots;
  const index = new Map(existing.map((shot, i) => [shot.id, i]));
  const sceneIndex = new Map(episode.scenes.map((scene, i) => [scene.id, i]));
  const previous = new Map<string | null, number>();
  const next = new Map<string | null, number>();
  const positions = new Map<string, number>();
  const chosen = new Map(selected.map(shot => [shot.id, shot]));
  // Previously adopted beats in the same scene are the strongest evidence for a gap.
  for (const id of order) {
    const old = index.get(id);
    const shot = chosen.get(id);
    if (old !== undefined) previous.set(existing[old]!.sceneId, old);
    else if (shot) {
      const before = previous.get(shot.sceneId);
      if (before !== undefined) positions.set(id, before + 1);
    }
  }
  for (let i = order.length - 1; i >= 0; i--) {
    const id = order[i]!;
    const old = index.get(id);
    const shot = chosen.get(id);
    if (old !== undefined) next.set(existing[old]!.sceneId, old);
    else if (shot) {
      const after = next.get(shot.sceneId);
      if (after !== undefined && after >= (positions.get(id) ?? 0)) positions.set(id, after);
    }
  }
  const result: ComicDramaShot[] = [];
  let cursor = 0;
  for (const shot of selected) {
    if (index.has(shot.id)) continue;
    let gap = positions.get(shot.id);
    if (gap === undefined) {
      const scene = shot.sceneId ? sceneIndex.get(shot.sceneId) : undefined;
      const last = existing.findLastIndex(item => item.sceneId === shot.sceneId);
      const later =
        scene === undefined
          ? -1
          : existing.findIndex(item => item.sceneId && (sceneIndex.get(item.sceneId) ?? -1) > scene);
      gap = last >= 0 ? last + 1 : later >= 0 ? later : existing.length;
    }
    while (cursor < gap) result.push(existing[cursor++]!);
    result.push(shot);
  }
  return result.concat(existing.slice(cursor));
}
