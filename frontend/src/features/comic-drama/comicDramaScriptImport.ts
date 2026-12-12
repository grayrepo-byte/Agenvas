import { newLine, newScene, type DramaScene } from "./comicDramaDraft";

const SCENE =
  /^(?:第[\d零〇一二三四五六七八九十百千两]+场|(?:场次|场景|scene)\s*[\d零〇一二三四五六七八九十百千两]+|(?:INT\.?\s*\/\s*EXT\.?|INT\.|EXT\.|I\/E\.))(?=$|[\s：:、.\-—])/iu;
const NARRATION = /^(?:旁白|解说|叙述者|narration|narrator|voice[ -]?over|v\.o\.|ナレーション|закадровый голос)$/iu;
const ACTOR = /^(?<speaker>[\p{L}\p{N}][\p{L}\p{N}\p{M} .·()（）_-]{0,79})\s*[：:]\s*(?<text>.+)$/u;
const ACTION_LABEL =
  /^(?:动作|画面|音效|配乐|字幕|时间|地点|镜头|内景|外景|action|visual|audio|sfx|music|time|location|shot|https?)$/iu;

/** Import explicit screenplay notation. Unrecognized or Markdown-formatted lines remain verbatim action. */
export function readPastedDramaScript(raw: string, fallbackTitle: string): DramaScene[] {
  const scenes: DramaScene[] = [];
  let current = newScene(fallbackTitle);
  let actions: string[] = [];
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
      scenes.push({ ...current, action });
    }
    actions = [];
  }
  for (const line of raw.replace(/^\uFEFF/, "").split(/\r\n|\r|\n/)) {
    const heading = line.trim().replace(/^#{1,6}\s+/, "");
    if (SCENE.test(heading)) {
      flush();
      current = newScene(heading);
      namedScene = true;
      continue;
    }
    const actor = ACTOR.exec(line.trim())?.groups;
    const speaker = actor?.speaker?.trim();
    const speech = actor?.text;
    if (!speaker || !speech || ACTION_LABEL.test(speaker)) {
      actions.push(line);
    } else {
      const narration = NARRATION.test(speaker);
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
