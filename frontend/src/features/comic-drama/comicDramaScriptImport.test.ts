import { describe, expect, it } from "vitest";
import { newEpisode } from "./comicDramaDraft";
import { missingScriptAssets } from "./comicDramaScriptAssets";
import { planComicDramaShots } from "./comicDramaAutoShots";
import { createShotMatcher } from "./comicDramaMatching";
import { orderedScriptRows, readPastedDramaScript } from "./comicDramaScriptImport";

describe("Import an existing comic drama script", () => {
  it("splits explicit Chinese and screenplay headings and preserves actions verbatim", () => {
    const source = [
      "## 第一场：旧车站",
      "**雨声停了。**",
      "动作：林汐移开椅子。",
      "旁白：门外没有人。",
      "林汐：谁在敲门？",
      "EXT. RIVERSIDE - NIGHT",
      "https://example.com stays in the notes",
      "Driver: I have to go.",
    ].join("\r\n");
    const actual = readPastedDramaScript(source, "Untitled scene");
    expect(actual).toHaveLength(2);
    expect(actual[0]).toMatchObject({
      title: "第一场：旧车站",
      action: "**雨声停了。**\n动作：林汐移开椅子。",
      actionRowsBeforeLines: [2, 2],
      lines: [
        { kind: "NARRATION", speaker: "", text: "门外没有人。" },
        { kind: "DIALOGUE", speaker: "林汐", text: "谁在敲门？" },
      ],
    });
    expect(actual[1]).toMatchObject({
      title: "EXT. RIVERSIDE - NIGHT",
      action: "https://example.com stays in the notes",
      actionRowsBeforeLines: [1],
      lines: [{ speaker: "Driver", text: "I have to go." }],
    });
  });

  it("reconstructs source order across blank rows, declarations and consecutive lines after a round trip", () => {
    const source = [
      "第一场：站台",
      "小云：等一等。",
      "旁白：灯亮了。",
      "",
      "道具：伞",
      "门开了。",
      "司机：上车吧。",
      "小云登上车。",
      "第二场：车内",
      "司机：坐稳。",
      "第三场：到站",
      "",
      "小云：谢谢！",
    ].join("\r\n");
    const scenes = readPastedDramaScript(source, "开场");
    const first = scenes[0]!;
    expect(scenes.map(scene => scene.actionRowsBeforeLines)).toEqual([[0, 0, 3], [0], [1]]);
    expect(orderedScriptRows(JSON.parse(JSON.stringify(first)))).toEqual([
      first.lines[0],
      first.lines[1],
      "",
      "道具：伞",
      "门开了。",
      first.lines[2],
      "小云登上车。",
    ]);
    expect(orderedScriptRows(scenes[1]!)).toEqual([scenes[1]!.lines[0]]);
    expect(orderedScriptRows(scenes[2]!)).toEqual(["", scenes[2]!.lines[0]]);
    for (const positions of [undefined, []]) {
      expect(orderedScriptRows({ ...first, actionRowsBeforeLines: positions })).toEqual([
        ...first.action.split("\n"),
        ...first.lines,
      ]);
    }
  });

  it("keeps a warning before the action it precedes in the imported script", () => {
    const scenes = readPastedDramaScript("林汐：不要开门！\n门开了。\n司机：太迟了。", "开场");
    const scene = scenes[0]!;
    const { shots } = planComicDramaShots({ ...newEpisode(), scenes }, [scene.id]);
    expect(shots.map(shot => shot.lineIds[0] ?? shot.description)).toEqual([
      scene.lines[0]!.id,
      "门开了。",
      scene.lines[1]!.id,
    ]);
  });

  it("separates cast and prop lists from speech and action, offers missing names and resolves existing aliases", () => {
    const source = "第一场：北站\n人物：小云，江寅\n道具：红伞、怀表\n小云合上旧伞。\n小云：走吧。";
    const scenes = readPastedDramaScript(source, "未命名");
    const episode = { ...newEpisode(), scenes };
    const refs = [
      { id: "station", versionId: "station-v1", title: "车站", kind: "SCENE" as const, aliases: ["北站"] },
      { id: "umbrella", versionId: "umbrella-v1", title: "红伞", kind: "PROP" as const, aliases: ["旧伞"] },
    ];
    const scene = scenes[0]!;
    expect(scene.action).toContain("道具：红伞、怀表");
    expect(scene.lines).toHaveLength(1);
    expect(missingScriptAssets(episode, [], refs)).toEqual([
      { kind: "CHARACTER", name: "小云" },
      { kind: "CHARACTER", name: "江寅" },
      { kind: "PROP", name: "怀表" },
    ]);
    const { shots } = planComicDramaShots(episode, [scene.id]);
    expect(shots).toHaveLength(2);
    expect(shots[0]?.description).toBe("小云合上旧伞。");
    const match = createShotMatcher(episode, [], refs);
    expect(match(shots[0]!)).toMatchObject([
      { id: "station", suggested: true },
      { id: "umbrella", suggested: true },
    ]);
    expect(match(shots[1]!)).toMatchObject([
      { id: "station", suggested: true },
      { id: "umbrella", suggested: false },
    ]);
  });

  it("preserves a location declaration without inventing a speaker or a separate take", () => {
    const scenes = readPastedDramaScript("Location: Café\nProps: Watch, Mirror\nAlice: Hello.", "Opening");
    const episode = { ...newEpisode(), scenes };
    expect(missingScriptAssets(episode, [], [])).toEqual([
      { kind: "CHARACTER", name: "Alice" },
      { kind: "SCENE", name: "Café" },
      { kind: "PROP", name: "Watch" },
      { kind: "PROP", name: "Mirror" },
    ]);
    const { shots } = planComicDramaShots(episode, [scenes[0]!.id]);
    expect(shots.map(shot => shot.lineIds)).toEqual([[], [scenes[0]!.lines[0]!.id]]);
    expect(shots[0]?.description).toBe("Café");
  });

  it("keeps unstructured text in one editable scene and rejects content that exceeds a scene limit", () => {
    expect(readPastedDramaScript("\n  枯叶\n\t走廊上有脚步声。", "New scene")).toMatchObject([
      { title: "New scene", action: "\n  枯叶\n\t走廊上有脚步声。", lines: [] },
    ]);
    expect(readPastedDramaScript("\ufeff\n\t", "New scene")).toEqual([]);
    expect(() => readPastedDramaScript(`旁白：${"字".repeat(4001)}`, "New scene")).toThrow(RangeError);
  });
});
