import { describe, expect, it } from "vitest";
import { setLocale, t } from "@/shared/i18n";
import { insertPlannedShots, planComicDramaShots } from "./comicDramaAutoShots";
import { storyboardProposalIds } from "./comicDramaProposal";
import { readPastedDramaScript } from "./comicDramaScriptImport";
import { newEpisode, newLine, newScene, newShot } from "./comicDramaDraft";

const scene = {
  ...newScene("车站"),
  location: "站台",
  action: "林汐在站台捡起红伞。司机停下脚步。",
  lines: [
    { ...newLine(), kind: "NARRATION" as const, text: "雨已经停了。" },
    { ...newLine(), speaker: "林汐", text: "这把红伞是谁的？" },
    { ...newLine(), speaker: "司机", text: "我在桥边见过它。" },
  ],
};
const next = { ...newScene("桥边"), location: "石桥", time: "傍晚" };

describe("Offline comic drama shot planning", () => {
  it("keeps script order, combines narration with a visual, and cuts to the responding speaker", () => {
    const episode = { ...newEpisode(), scenes: [scene, next], targetSeconds: 24 };
    const original = structuredClone(episode);
    const shots = planComicDramaShots(episode, [next.id, scene.id, next.id]).shots;
    expect(shots.map(shot => shot.sceneId)).toEqual([scene.id, scene.id, scene.id, scene.id, next.id]);
    expect(shots[0]).toMatchObject({
      framing: t("comicDrama.autoFramingWide"),
      description: "林汐在站台捡起红伞。",
      lineIds: [scene.lines[0]!.id],
    });
    expect(shots[1]?.description).toBe("司机停下脚步。");
    expect(shots[2]?.framing).toBe(t("comicDrama.autoFramingClose"));
    expect(shots[3]?.framing).toBe(t("comicDrama.autoFramingReverse"));
    expect(shots[3]?.description).toContain("司机");
    expect(shots[4]?.description).toBe("石桥 · 傍晚");
    expect(shots.flatMap(shot => shot.lineIds)).toEqual(scene.lines.map(line => line.id));
    expect(new Set(shots.map(shot => shot.id)).size).toBe(shots.length);
    expect(
      shots.every(shot => !shot.imageVersionId && !shot.videoVersionId && shot.referenceVersionIds.length === 0),
    ).toBe(true);
    expect(shots.reduce((sum, shot) => sum + shot.durationMs, 0)).toBe(24_000);
    expect(episode).toEqual(original);
    expect(planComicDramaShots({ ...episode, shots }, [scene.id, next.id]).shots).toEqual([]);
  });

  it("skips unselected, unknown, empty and already covered parts without changing manually bound shots", () => {
    const empty = { ...newScene(), action: " \t ", lines: [{ ...newLine(), text: " " }] };
    const manual = {
      ...newShot(scene.id),
      description: "林汐在站台捡起红伞。",
      imageVersionId: "already-picked",
      durationMs: 6100,
    };
    const existing = { ...newShot(null), lineIds: [scene.lines[0]!.id, scene.lines[1]!.id], durationMs: 2900 };
    const episode = { ...newEpisode(), scenes: [empty, scene, next], shots: [manual, existing], targetSeconds: 21 };
    expect(planComicDramaShots(episode, []).shots).toEqual([]);
    expect(planComicDramaShots(episode, [empty.id, "unknown"]).shots).toEqual([]);
    const shots = planComicDramaShots(episode, [scene.id]).shots;
    expect(shots).toHaveLength(2);
    expect(shots[0]?.description).toBe("司机停下脚步。");
    expect(shots.flatMap(shot => shot.lineIds)).toEqual([scene.lines[2]!.id]);
    expect(shots.reduce((sum, shot) => sum + shot.durationMs, 0)).toBe(6000);
    expect(manual.imageVersionId).toBe("already-picked");
    expect(
      planComicDramaShots({ ...episode, shots: [{ ...manual, description: scene.action }, existing] }, [scene.id])
        .shots,
    ).toHaveLength(1);
  });

  it("preserves speech time when the requested runtime is already exhausted and caps very long holds", () => {
    setLocale("en");
    const lines = [
      { ...newLine(), speaker: "Lin", text: "Wait!" },
      { ...newLine(), speaker: "Lin", text: "When the clock strikes midnight the bridge will vanish into the mist." },
      { ...newLine(), kind: "NARRATION" as const, text: "第二天，他们走进了一条被月光照亮的小巷。" },
      { ...newLine(), text: " " },
    ];
    const spoken = { ...newScene(), lines };
    const episode = { ...newEpisode(), scenes: [spoken], targetSeconds: 1, shots: [newShot(null)] };
    const shots = planComicDramaShots(episode, [spoken.id]).shots;
    expect(shots).toHaveLength(3);
    expect(shots[0]?.description).toContain("Lin");
    expect(shots[1]!.durationMs).toBeGreaterThan(shots[0]!.durationMs);
    expect(shots[2]!.durationMs).toBeGreaterThan(shots[0]!.durationMs);
    expect(shots[2]?.description).toBe(lines[2]!.text);
    expect(shots.every(shot => shot.durationMs >= 100 && shot.durationMs % 100 === 0)).toBe(true);
    const [single] = planComicDramaShots({ ...episode, scenes: [next], targetSeconds: 3600 }, [next.id]).shots;
    expect(single!.durationMs).toBeLessThan(10_000);
  });

  it("keeps each action and line once when a partially adopted plan is completed", () => {
    const sequence = { ...scene, action: "雨停了；林汐搁下旧伞。\n司机转身。" };
    const episode = { ...newEpisode(), scenes: [sequence] };
    const first = planComicDramaShots(episode, [sequence.id]).shots;
    const kept = first.filter((_, index) => index % 2 === 0);
    const partial = { ...episode, shots: kept };
    const remaining = planComicDramaShots(partial, [sequence.id]);
    const completed = insertPlannedShots(partial, remaining.shots, remaining.order);
    expect(completed.map(shot => shot.description)).toEqual(first.map(shot => shot.description));
    expect(completed.flatMap(shot => shot.lineIds).sort()).toEqual(scene.lines.map(line => line.id).sort());
    expect(completed.map(shot => shot.description).sort()).toEqual(first.map(shot => shot.description).sort());
    expect(first.map(shot => shot.description)).toEqual(
      expect.arrayContaining(["雨停了；", "林汐搁下旧伞。", "司机转身。"]),
    );
    expect(planComicDramaShots({ ...episode, shots: completed }, [sequence.id]).shots).toEqual([]);
  });

  it("keeps long and mixed-language source material intact, without truncating the review list to 200 shots", () => {
    const action = "新月。".repeat(97) + "🌙";
    const long = {
      ...newScene(),
      action,
      lines: Array.from({ length: 200 }, (_, index) => ({
        ...newLine(),
        text: index ? "…".repeat(100) : "字".repeat(20_000),
        speaker: "墨".repeat(34) + "🌙abc",
      })),
    };
    const episode = { ...newEpisode(), scenes: [long] };
    const shots = planComicDramaShots(episode, [long.id]).shots;
    expect(shots.length).toBeGreaterThan(200);
    expect(shots.flatMap(shot => shot.lineIds)).toEqual(long.lines.map(line => line.id));
    expect(
      shots
        .filter(shot => !shot.lineIds.length)
        .map(shot => shot.description)
        .join(""),
    ).toBe(action);
    expect(shots.every(shot => shot.title.length <= 240 && !/[\uD800-\uDFFF]/u.test(shot.title))).toBe(true);
    expect(shots.every(shot => shot.durationMs <= 3_600_000 && shot.description.length <= 20_000)).toBe(true);
  });
});

describe("Incremental storyboard adoption", () => {
  it("recovers screenplay order for any subset without touching existing shot data or the edit", () => {
    const scenes = readPastedDramaScript(
      "第一场 码头\n小林：听！\n汽笛响起。\n小林：走吧。\n渡轮离岸。\n第二场 船舱\n灯灭了。\n阿远：快看！",
      "渡轮",
    );
    const ids = scenes.map(scene => scene.id);
    const episode = { ...newEpisode(), scenes };
    const full = planComicDramaShots(episode, ids).shots;
    expect(full).toHaveLength(6);
    for (let mask = 0; mask < 1 << full.length; mask++) {
      const saved = full
        .filter((_, index) => mask & (1 << index))
        .map(shot => ({
          ...shot,
          imageVersionId: "pinned",
          referenceVersionIds: ["hand-selected"],
          durationMs: 4975,
        }));
      const current = { ...episode, shots: saved };
      const before = structuredClone(current);
      const plan = planComicDramaShots(current, ids);
      const merged = insertPlannedShots(current, plan.shots, plan.order);
      expect(merged.map(shot => [shot.sceneId, shot.description, shot.lineIds])).toEqual(
        full.map(shot => [shot.sceneId, shot.description, shot.lineIds]),
      );
      expect(merged.filter(shot => shot.imageVersionId)).toEqual(saved);
      expect(current).toEqual(before);
    }
  });

  it("places new scenes before later scenes and keeps manual cuts in their existing relative order", () => {
    const one = newShot(scene.id);
    const two = newShot(next.id);
    const cutaway = newShot(null);
    const end = newShot(next.id);
    const prior = { ...newEpisode(), scenes: [scene, next], shots: [cutaway, two, end] };
    expect(insertPlannedShots(prior, [one], [one.id])).toEqual([cutaway, one, two, end]);
    const reversed = { ...prior, shots: [end, cutaway, two] };
    const middle = newShot(next.id);
    const merged = insertPlannedShots(reversed, [middle], [two.id, middle.id, end.id]);
    expect(merged.filter(shot => shot !== middle)).toEqual(reversed.shots);
  });

  it("keeps two identical action beats separated by dialogue and fills a missing occurrence exactly once", () => {
    const scenes = readPastedDramaScript("门铃响了。\n阿宁：谁？\n门铃响了。", "门外");
    const ids = scenes.map(scene => scene.id);
    const episode = { ...newEpisode(), scenes };
    const plan = planComicDramaShots(episode, ids);
    const partial = { ...episode, shots: plan.shots.slice(0, 2) };
    const omitted = planComicDramaShots(partial, ids);
    expect(omitted.shots.map(shot => shot.description)).toEqual(["门铃响了。"]);
    const shots = insertPlannedShots(partial, omitted.shots, omitted.order);
    expect(shots.map(shot => shot.description)).toEqual(plan.shots.map(shot => shot.description));
    expect(planComicDramaShots({ ...episode, shots }, ids).shots).toEqual([]);
  });

  it("uses earlier AI proposal identities even if their text was edited by hand", () => {
    const order = storyboardProposalIds("a003a436-6e07-40cc-a1a1-c5036c291ef0");
    const [first, middle, last] = order.slice(0, 3).map(id => ({ ...newShot(scene.id), id, title: "edited" }));
    const episode = { ...newEpisode(), scenes: [scene], shots: [first!, last!] };
    expect(insertPlannedShots(episode, [first!, middle!], order)).toEqual([first, middle, last]);
  });
});
