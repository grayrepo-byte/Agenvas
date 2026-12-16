import { maxEpisodeLength } from "./dramaModels";
import { screenplaySections, scriptBlocks, type ScriptBlock, type ScriptRow } from "./comicDramaScriptImport";

type Timed<T> = { item: T; ms: number; actionLength?: number };
type EpisodePlan = { title: string; blocks: ScriptBlock[]; seconds: number };
type Options = { shotSeconds: number; targetSeconds: number; originalAudio: boolean; auto: boolean };
const EAST_ASIAN = /[\p{Script=Han}\p{Script=Hangul}\p{Script=Hiragana}\p{Script=Katakana}]/u;
const WORD = /[\p{L}\p{M}\p{N}]/u;
const STOP = /[。？！!?…；;、，,.：:]/u;
const SCENE_PAUSE = 1200;

/** A local estimate for budgeting the shoot, never a substitute for the returned recording.
 * Use code points, preserve all text and prefer a sentence or word boundary for long monologues. */
function measure(row: ScriptRow, options: Options): Timed<ScriptRow>[] {
  const speech = typeof row !== "string";
  const text = speech ? row.text : row;
  if (!text.trim() && text.length <= 3900) return [{ item: row, ms: 0, actionLength: text.length + 1 }];
  const maximum = speech && options.originalAudio ? options.shotSeconds * 1000 : 45000;
  const overhead = speech ? 350 : 850;
  const chunks: Timed<ScriptRow>[] = [];
  let start = 0,
    offset = 0,
    elapsed = 0,
    boundary = 0,
    boundaryTime = 0;
  let word = false;
  function push(end: number, ms: number) {
    const part = text.slice(start, end);
    chunks.push({
      item: speech ? { ...row, text: part } : part,
      actionLength: speech ? 0 : part.length + 1,
      ms: Math.max(speech ? 3100 : 2200, overhead + ms),
    });
    start = end;
    elapsed -= ms;
  }
  for (const char of text) {
    const syllable = EAST_ASIAN.test(char);
    const segment = !syllable && WORD.test(char);
    const pause = STOP.test(char);
    // Roughly four syllables or two and a half words per second, plus room for a reaction.
    const unit = syllable ? 255 : segment ? (word ? 0 : 410) : pause ? 235 : 0;
    const cost = speech ? unit : Math.round(unit * 0.56);
    if (offset > start && (overhead + elapsed + cost > maximum || offset + char.length - start > 3900)) {
      const split = boundary > start && boundaryTime >= elapsed * 0.55 && boundaryTime > 0;
      push(split ? boundary : offset, split ? boundaryTime : elapsed);
    }
    elapsed += cost;
    offset += char.length;
    word = segment;
    if (pause || /\s/u.test(char)) {
      boundary = offset;
      boundaryTime = elapsed;
    }
  }
  if (start < text.length) push(text.length, elapsed);
  return chunks;
}

/** Greedy order-preserving packing, followed by a backwards pass to avoid a tiny final part.
 * Never join across an author's episode heading or move a line ahead of its action. */
function partition<T>(items: Timed<T>[], limit: number, capacity: number) {
  // The database stores all action paragraphs in one field with newline separators.
  const maxAction = 20_000 + 1;
  const groups: { ms: number; actionLength: number; rows: Timed<T>[] }[] = [];
  for (const entry of items) {
    let group = groups.at(-1);
    if (
      !group ||
      group.ms + entry.ms > limit ||
      group.rows.length >= capacity ||
      group.actionLength + (entry.actionLength ?? 0) > maxAction
    ) {
      group = { ms: 0, rows: [], actionLength: 0 };
      groups.push(group);
    }
    group.rows.push(entry);
    group.ms += entry.ms;
    group.actionLength += entry.actionLength ?? 0;
  }
  for (let i = groups.length - 1; i > 0; i--) {
    const current = groups[i],
      previous = groups[i - 1];
    if (!current || !previous) continue;
    while (previous.rows.length > 1 && current.rows.length < capacity) {
      const last = previous.rows.at(-1);
      if (
        !last ||
        current.ms + last.ms >= previous.ms ||
        current.ms + last.ms > limit ||
        current.actionLength + (last.actionLength ?? 0) > maxAction
      )
        break;
      previous.rows.pop();
      current.rows.unshift(last);
      current.ms += last.ms;
      previous.ms -= last.ms;
      current.actionLength += last.actionLength ?? 0;
      previous.actionLength -= last.actionLength ?? 0;
    }
  }
  return groups;
}

function timedBlocks(scene: ScriptBlock, limit: number, options: Options): Timed<ScriptBlock>[] {
  const rows = scene.rows.flatMap(row => measure(row, options));
  if (!rows.length) return [{ item: scene, ms: 2200 }];
  const groups = partition(rows, limit - SCENE_PAUSE, 200);
  return groups.map(group => ({
    item: { title: scene.title, rows: group.rows.map(row => row.item) },
    ms: SCENE_PAUSE + group.ms,
  }));
}

export function planScreenplay(raw: string, name: string, options: Options) {
  const { sections, intro } = screenplaySections(raw);
  const episodes: EpisodePlan[] = [];
  const limit = maxEpisodeLength(options.shotSeconds) * 1000;
  for (const section of sections) {
    const title = section.name || name;
    const blocks = scriptBlocks(section.body, title);
    if (!options.auto || !blocks.length) {
      episodes.push({ title, blocks, seconds: options.targetSeconds });
      continue;
    }
    const parts = partition(
      blocks.flatMap(scene => timedBlocks(scene, limit, options)),
      limit,
      60,
    );
    for (const [index, part] of parts.entries()) {
      const suffix = parts.length === 1 ? "" : ` · ${index + 1}/${parts.length}`;
      const seconds = Math.max(15, Math.min(limit / 1000, Math.ceil(part.ms / 5000) * 5));
      episodes.push({
        title: title.slice(0, 240 - suffix.length).replace(/[\uD800-\uDBFF]$/u, "") + suffix,
        blocks: part.rows.map(entry => entry.item),
        seconds,
      });
    }
  }
  return {
    intro,
    episodes,
    sourceCount: sections.length,
    seconds: episodes.reduce((sum, ep) => sum + ep.seconds, 0),
    takes: episodes.reduce(
      (sum, ep) => sum + Math.max(ep.blocks.length, Math.ceil(ep.seconds / options.shotSeconds)),
      0,
    ),
  };
}
