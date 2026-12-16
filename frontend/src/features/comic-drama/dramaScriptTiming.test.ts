import { describe, it, expect } from "vitest";
import { DEFAULT_SETTINGS, newSeries, type StoryInput } from "./dramaStudio";
import { orderedScriptRows } from "./comicDramaScriptImport";
import { planScreenplay } from "./dramaScriptTiming";

const base: StoryInput = { kind: "SCRIPT", style: "cinema", settings: DEFAULT_SETTINGS, title: "北渡", text: "" };
describe("pacing an imported script", () => {
  it("keeps deliberate episode breaks, production notes and different episode durations", () => {
    const text = [
      "全剧在岛上。",
      "第1集 雨",
      "第一场 海边",
      "林汐：下雨了。",
      "第2集 晴",
      "第一场 码头",
      ...Array.from({ length: 12 }, (_, i) => "渡船上的人：" + i + " 号船还没有靠岸。"),
    ].join("\n");
    const request = newSeries({ ...base, text });
    const episodes = request.document!.episodes;
    expect(request.document?.continuity).toBe("全剧在岛上。");
    expect(episodes.map(ep => ep.title)).toEqual(["雨", "晴"]);
    expect(episodes[0]?.targetSeconds).toBe(15);
    expect(episodes[1]!.targetSeconds).toBeGreaterThan(35);
    expect(request.settings.targetSeconds).toBe(episodes[1]?.targetSeconds);
    const manual = newSeries({
      ...base,
      text,
      fixedScriptTiming: true,
      settings: { ...DEFAULT_SETTINGS, targetSeconds: 90 },
    });
    expect(manual.document?.episodes.map(ep => ep.targetSeconds)).toEqual([90, 90]);
  });

  it("distributes a three-hour script within 100 production episodes without losing an action or voice", () => {
    const rows = Array.from({ length: 2200 }, (_, index) => [`她收起船票 ${index}。`, `林汐：灯亮了。`]).flat();
    const text = ["第一场 车站", ...rows].join("\n");
    const script = planScreenplay(text, "北渡", { ...DEFAULT_SETTINGS, auto: true });
    expect(script.seconds).toBeGreaterThan(10800);
    expect(script.episodes.length).toBeGreaterThan(36);
    expect(script.episodes.length).toBeLessThan(100);
    const made = newSeries({ ...base, text });
    const episodes = made.document!.episodes;
    expect(made.settings.episodeCount).toBe(script.episodes.length);
    const scenes = episodes.flatMap(ep => ep.scenes);
    expect(episodes.every(ep => ep.targetSeconds <= 300 && ep.targetSeconds >= 15 && ep.scenes.length <= 60)).toBe(
      true,
    );
    expect(scenes.every(scene => scene.title === "第一场 车站")).toBe(true);
    expect(new Set(scenes.flatMap(scene => scene.lines.map(line => line.id))).size).toBe(2200);
    expect(
      scenes.flatMap(scene =>
        orderedScriptRows(scene).map(row => (typeof row === "string" ? row : row.speaker + "：" + row.text)),
      ),
    ).toEqual(rows);
  });

  it("keeps punctuation, scripts and complete Unicode code points across long speech and narrow models", () => {
    const monologue = "今天大雨，Pilot 07 still hasn't called. Ждём. 🌧 雨が降っている。".repeat(145);
    const settings = { ...base.settings, shotSeconds: 2 };
    const request = newSeries({ ...base, settings, text: "旁白：" + monologue });
    const episodes = request.document!.episodes;
    expect(episodes.length).toBeGreaterThan(2);
    expect(episodes.every(ep => ep.targetSeconds <= 120)).toBe(true);
    const lines = episodes.flatMap(ep => ep.scenes.flatMap(scene => scene.lines));
    expect(lines.every(line => line.kind === "NARRATION" && !/[\uD800-\uDFFF]/u.test(line.text))).toBe(true);
    expect(lines.map(line => line.text).join("")).toBe(monologue);
  });

  it("respects action storage even when the script contains very long unbroken words", () => {
    const rows = Array.from({ length: 18 }, (_, i) => "A".repeat(3500) + String(i));
    const request = newSeries({ ...base, text: rows.join("\n") });
    const scenes = request.document!.episodes.flatMap(ep => ep.scenes);
    expect(scenes.length).toBeGreaterThan(3);
    expect(scenes.flatMap(scene => scene.action.split("\n"))).toEqual(rows);
    expect(scenes.every(scene => scene.action.length <= 20_000)).toBe(true);
  });

  it("preserves user-specified mode and refuses a fixed run that exceeds the board capacity before writing", () => {
    const text = Array.from({ length: 64 }, (_, i) => `第${i + 1}场 站台\n落叶。`).join("\n");
    expect(() => newSeries({ ...base, text, fixedScriptTiming: true })).toThrow(/60/);
    expect(() =>
      newSeries({ ...base, text, fixedScriptTiming: true, settings: { ...base.settings, targetSeconds: 15 } }),
    ).toThrow(/30/);
    const episodes = newSeries({ ...base, text }).document!.episodes;
    expect(episodes.flatMap(ep => ep.scenes)).toHaveLength(64);
    expect(episodes.every(ep => ep.scenes.length <= 60)).toBe(true);
  });
});
