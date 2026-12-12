import { describe, expect, it } from "vitest";
import { readPastedDramaScript } from "./comicDramaScriptImport";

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
      lines: [
        { kind: "NARRATION", speaker: "", text: "门外没有人。" },
        { kind: "DIALOGUE", speaker: "林汐", text: "谁在敲门？" },
      ],
    });
    expect(actual[1]).toMatchObject({
      title: "EXT. RIVERSIDE - NIGHT",
      action: "https://example.com stays in the notes",
      lines: [{ speaker: "Driver", text: "I have to go." }],
    });
  });

  it("keeps unstructured text in one editable scene and rejects content that exceeds a scene limit", () => {
    expect(readPastedDramaScript("\n  枯叶\n\t走廊上有脚步声。", "New scene")).toMatchObject([
      { title: "New scene", action: "\n  枯叶\n\t走廊上有脚步声。", lines: [] },
    ]);
    expect(readPastedDramaScript("\ufeff\n\t", "New scene")).toEqual([]);
    expect(() => readPastedDramaScript(`旁白：${"字".repeat(4001)}`, "New scene")).toThrow(RangeError);
  });
});
