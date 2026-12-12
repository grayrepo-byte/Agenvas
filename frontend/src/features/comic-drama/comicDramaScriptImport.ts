import { newLine, newScene, type DramaLine, type DramaScene } from "./comicDramaDraft";
import { assetList, SCENE_HEADING } from "./comicDramaScriptAssets";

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

/** Import explicit screenplay notation. Unrecognized or Markdown-formatted lines remain verbatim action. */
export function readPastedDramaScript(raw: string, fallbackTitle: string): DramaScene[] {
  const scenes: DramaScene[] = [];
  let current = newScene(fallbackTitle);
  let actions: string[] = [];
  let actionRowsBeforeLines: number[] = [];
  let namedScene = false;
  function flush() {
    if (namedScene || current.lines.length || actions.some(line => line.trim())) {
      const action = actions.join("\n");
      if (
        current.title.length > 240 ||
        action.length > 20_000 ||
        current.lines.length > 200 ||
        current.lines.some(line => line.text.length > 4000)
      ) {
        throw new RangeError("Pasted scene exceeds maximum length");
      }
      scenes.push({ ...current, action, actionRowsBeforeLines });
    }
    actions = [];
    actionRowsBeforeLines = [];
  }
  for (const line of raw.replace(/^\uFEFF/, "").split(/\r\n|\r|\n/)) {
    const heading = line.trim().replace(/^#{1,6}\s+/, "");
    if (SCENE_HEADING.test(heading)) {
      flush();
      current = newScene(heading);
      namedScene = true;
      continue;
    }
    const actor = ACTOR.exec(line.trim())?.groups;
    const speaker = actor?.speaker?.trim();
    const speech = actor?.text;
    if (!speaker || !speech || ACTION_LABEL.test(speaker) || assetList(line)) {
      actions.push(line);
    } else {
      const narration = NARRATION.test(speaker);
      actionRowsBeforeLines.push(actions.length);
      current.lines.push({
        ...newLine(),
        speaker: narration ? "" : speaker,
        text: speech,
        kind: narration ? "NARRATION" : "DIALOGUE",
      });
    }
  }
  flush();
  return scenes;
}
