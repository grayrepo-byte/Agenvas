import { newLine, newScene, type DramaLine, type DramaScene } from "./comicDramaDraft";
import { assetList, SCENE_HEADING } from "./comicDramaScriptAssets";

// Only an explicit heading on its own line starts a new episode. A mention inside dialogue
// or a phrase such as "第一集的结尾" is ordinary script text.
const EPISODE_HEADING =
  /^(?:第\s*[\d零〇一二三四五六七八九十百千两]+\s*[集話话]|(?:ep(?:isode)?\.?|серия)\s*#?\s*\d+)(?:[\s：:、.\-—]+(.+))?$/iu;

type ScriptSection = { name: string; body: string };

/** Split one season without guessing boundaries from duration or changing the order of the script. */
export function screenplaySections(raw: string) {
  const sections: ScriptSection[] = [];
  const text = raw.replace(/^\uFEFF/, "").replace(/\r\n?/gu, "\n");
  let lines: string[] = [];
  let name = "";
  let intro = "";
  for (const line of text.split("\n")) {
    const heading = line.trim().replace(/^#{1,6}\s+/u, "");
    const match = heading.length <= 240 ? EPISODE_HEADING.exec(heading) : null;
    if (!match) {
      lines.push(line);
      continue;
    }
    if (name) sections.push({ name, body: lines.join("\n") });
    else intro = lines.join("\n").trim();
    name = match[1]?.replace(/^[\s：:、.\-—]+/u, "").trim() || heading;
    lines = [];
  }
  sections.push({ name, body: lines.join("\n") });
  // Keep production notes with the season. If the prelude itself reads like a scene, retain it
  // verbatim as the opening of episode one instead of treating dialogue as background notes.
  const first = sections[0];
  if (
    first &&
    intro &&
    (intro.length > 2000 ||
      intro.split("\n").some(row => {
        const trimmed = row.trim().replace(/^#{1,6}\s+/u, "");
        return SCENE_HEADING.test(trimmed) || (ACTOR.test(trimmed) && !assetList(trimmed));
      }))
  ) {
    first.body = `${intro}\n${first.body}`;
    intro = "";
  }
  return { sections, intro };
}

const NARRATION = /^(?:旁白|解说|叙述者|narration|narrator|voice[ -]?over|v\.o\.|ナレーション|закадровый голос)$/iu;
const ACTOR = /^(?<speaker>[\p{L}\p{N}][\p{L}\p{N}\p{M} .·()（）_-]{0,79})\s*[：:]\s*(?<text>.+)$/u;
const ACTION_LABEL =
  /^(?:动作|画面|音效|配乐|字幕|时间|地点|镜头|内景|外景|action|visual|audio|sfx|music|time|location|shot|https?)$/iu;

/** Positions count raw action rows, including blank lines and asset declarations. */
export function orderedScriptRows(scene: DramaScene): (string | DramaLine)[] {
  const positions = scene.actionRowsBeforeLines;
  const actions = scene.action || positions?.at(-1) ? scene.action.split("\n") : [];
  const rows: (string | DramaLine)[] = [];
  let next = 0;
  scene.lines.forEach((line, index) => {
    const before = positions?.[index] ?? actions.length;
    rows.push(...actions.slice(next, before), line);
    next = before;
  });
  return rows.concat(actions.slice(next));
}

/** A scene stores one action string plus row offsets. Editing a paragraph must move only
 * the later offsets or a newly inserted row will drift past its intended dialogue. */
export function editableScriptRows(scene: DramaScene) {
  const actions = scene.action.split("\n");
  const rows: ({ slot: number; text: string } | DramaLine)[] = [];
  let start = 0;
  for (let slot = 0; slot <= scene.lines.length; slot++) {
    const end = scene.actionRowsBeforeLines?.[slot] ?? actions.length;
    if (end > start) rows.push({ slot, text: actions.slice(start, end).join("\n") });
    const line = scene.lines[slot];
    if (line) rows.push(line);
    start = end;
  }
  return rows;
}

export function editActionRows(scene: DramaScene, slot: number, text: string): DramaScene {
  if (slot < 0 || slot > scene.lines.length) return scene;
  const actions = scene.action.split("\n");
  const positions = scene.actionRowsBeforeLines;
  const from = slot === 0 ? 0 : (positions?.[slot - 1] ?? actions.length);
  const to = positions?.[slot] ?? actions.length;
  if (to <= from) return scene;
  const updated = text.split("\n");
  actions.splice(from, to - from, ...updated);
  const delta = updated.length - (to - from);
  return {
    ...scene,
    action: actions.join("\n"),
    actionRowsBeforeLines: positions?.map((offset, index) => (index >= slot ? offset + delta : offset)),
  };
}

export type ScriptRow = string | Pick<DramaLine, "speaker" | "text" | "kind">;
export type ScriptBlock = { title: string; rows: ScriptRow[] };

/** Previewing the imported timing must not allocate persistent identities or change the manuscript. */
export function scriptBlocks(raw: string, fallbackTitle: string) {
  const scenes: ScriptBlock[] = [];
  let current: ScriptBlock = { title: fallbackTitle, rows: [] };
  let namedScene = false;
  function flush() {
    if (namedScene || current.rows.some(row => typeof row !== "string" || row.trim())) scenes.push(current);
  }
  for (const row of raw.replace(/^\uFEFF/, "").split(/\r\n|\r|\n/)) {
    const heading = row.trim().replace(/^#{1,6}\s+/, "");
    if (SCENE_HEADING.test(heading)) {
      flush();
      current = { title: heading, rows: [] };
      namedScene = true;
      continue;
    }
    const actor = ACTOR.exec(row.trim())?.groups;
    const speaker = actor?.speaker?.trim();
    const speech = actor?.text;
    if (!speaker || !speech || ACTION_LABEL.test(speaker) || assetList(row)) {
      current.rows.push(row);
    } else {
      const narration = NARRATION.test(speaker);
      current.rows.push({
        speaker: narration ? "" : speaker,
        text: speech,
        kind: narration ? "NARRATION" : "DIALOGUE",
      });
    }
  }
  flush();
  return scenes;
}

export function createScriptScene(block: ScriptBlock): DramaScene {
  const actions: string[] = [];
  const lines: DramaLine[] = [];
  const actionRowsBeforeLines: number[] = [];
  for (const row of block.rows) {
    if (typeof row === "string") actions.push(row);
    else {
      actionRowsBeforeLines.push(actions.length);
      lines.push({ ...newLine(), ...row });
    }
  }
  const action = actions.join("\n");
  if (
    block.title.length > 240 ||
    action.length > 20_000 ||
    lines.length > 200 ||
    lines.some(line => line.text.length > 4000)
  )
    throw new RangeError("Pasted scene exceeds maximum length");
  return { ...newScene(block.title), action, actionRowsBeforeLines, lines };
}

/** Import explicit screenplay notation. Unrecognized or Markdown-formatted lines remain verbatim action. */
export function readPastedDramaScript(raw: string, fallbackTitle: string): DramaScene[] {
  return scriptBlocks(raw, fallbackTitle).map(createScriptScene);
}
