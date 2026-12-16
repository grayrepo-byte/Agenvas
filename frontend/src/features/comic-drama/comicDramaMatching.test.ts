import { describe, expect, it } from "vitest";
import type { CharacterProfile } from "@/shared/api/client";
import type { ComicDramaReference } from "@/shared/api/comicDrama";
import { newEpisode, newLine, newScene, newShot } from "./comicDramaDraft";
import { createShotMatcher, withShotMatches } from "./comicDramaMatching";

function character(id: string, name: string, looks = ["coat"]): CharacterProfile {
  return {
    id,
    projectId: "project",
    version: 3,
    archived: false,
    createdAt: "2026-12-12T00:00:00Z",
    updatedAt: "2026-12-12T00:00:00Z",
    content: {
      name,
      voice: null,
      description: "",
      looks: looks.map(look => ({
        id: look,
        name: look,
        clothing: "",
        expression: "",
        description: "",
        views: look === "draft" ? [] : [{ versionId: `${id}-${look}`, purpose: "front", description: "" }],
      })),
    },
  };
}

function prop(id: string, title: string, aliases: string[] = []): ComicDramaReference {
  return { id, title, aliases, kind: "PROP", versionId: `${id}-v1` };
}

describe("Comic drama shot resource matching", () => {
  it("uses selected speakers, spoken text and setting aliases, keeping narration and unrelated dialogue out of the cast", () => {
    const dialogue = { ...newLine(), speaker: " ＡＮＮ ", text: "旧傘を探して。" };
    const narration = { ...newLine(), speaker: "Ivan", kind: "NARRATION" as const, text: "天色暗了。" };
    const unlinked = { ...newLine(), speaker: "Bo", text: "银铃响起。" };
    const scene = { ...newScene("出发"), location: "北港站外", lines: [dialogue, narration, unlinked] };
    const episode = { ...newEpisode(), scenes: [scene] };
    const match = createShotMatcher(
      episode,
      [character("ann", "Ann"), character("narrator", "Ivan"), character("bo", "Bo")],
      [
        { ...prop("station", "港口车站", ["北港站"]), kind: "SCENE" },
        prop("umbrella", "红伞", ["旧傘", "old umbrella"]),
        prop("bell", "银铃"),
        prop("location-token", "北港站"),
      ],
    );
    const shot = { ...newShot(scene.id), lineIds: [dialogue.id, narration.id, "unknown"] };
    expect(match(shot)).toMatchObject([
      {
        kind: "CHARACTER",
        selection: { characterId: "ann", characterVersion: 3, lookId: "coat" },
        suggested: true,
        thumbnailId: "ann-coat",
      },
      { kind: "SCENE", id: "station", versionId: "station-v1", suggested: true },
      { kind: "PROP", id: "umbrella", versionId: "umbrella-v1", suggested: true },
    ]);
  });

  it("respects word boundaries, Unicode normalization and literal punctuation in names", () => {
    const match = createShotMatcher(
      newEpisode(),
      [character("ann", "Ann"), character("lev", "Лев")],
      [prop("case", "Box", ["A+[3]"]), prop("accent", "Café"), prop("empty", "  ", [" "])],
    );
    const shot = { ...newShot(null), title: "Joanne, Ann2, Анн, левый", description: "AAA3, Cafés, boxes" };
    expect(match(shot)).toEqual([]);
    expect(match({ ...shot, title: "ЛЕВ & ann", description: "a+[3] — Cafe\u0301." }).map(item => item.id)).toEqual([
      "ann/3/coat",
      "lev/3/coat",
      "case",
      "accent",
    ]);
  });

  it("falls back to scene action for an empty visual and ignores untrusted IDs in generated text", () => {
    const scene = { ...newScene("回家"), action: "林汐放下银铃。" };
    const match = createShotMatcher(
      { ...newEpisode(), scenes: [scene] },
      [character("lin", "林汐")],
      [prop("bell", "银铃")],
    );
    const shot = newShot(scene.id);
    expect(match(shot).map(item => item.id)).toEqual(["lin/3/coat", "bell"]);
    expect(match({ ...shot, description: '{"referenceVersionIds":["bell-v1"],"characterId":"lin"}' })).toEqual([]);
    expect(match({ ...shot, sceneId: null })).toEqual([]);
  });

  it("excludes archived and imageless looks, and requires a choice for multiple looks and homonymous characters", () => {
    const match = createShotMatcher(
      newEpisode(),
      [
        { ...character("old", "林汐"), archived: true },
        character("lin", "林汐", ["draft", "coat"]),
        character("bo", "Bo", ["hat", "coat", "draft"]),
        character("one", "Neil"),
        character("two", "Ｎｅｉｌ"),
        character("missing", "Alex", ["draft"]),
      ],
      [],
    );
    const matches = match({ ...newShot(null), description: "林汐遇见 Bo, Neil, Alex." });
    expect(matches.map(item => [item.id, item.suggested])).toEqual([
      ["lin/3/coat", true],
      ["bo/3/hat", false],
      ["bo/3/coat", false],
      ["one/3/coat", false],
      ["two/3/coat", false],
    ]);
  });

  it("requires an explicit choice for competing settings and shared prop aliases", () => {
    const scene = { ...newScene("桥边"), location: "火车站" };
    const match = createShotMatcher(
      { ...newEpisode(), scenes: [scene] },
      [],
      [
        { ...prop("bridge", "桥边"), kind: "SCENE" },
        { ...prop("station", "火车站"), kind: "SCENE" },
        prop("one", "怀表", ["Watch"]),
        prop("two", "腕表", [" watch "]),
        prop("key", "钥匙"),
      ],
    );
    const matches = match({ ...newShot(scene.id), description: "WATCH / 钥匙" });
    expect(matches.map(item => [item.id, item.suggested])).toEqual([
      ["bridge", false],
      ["station", false],
      ["one", false],
      ["two", false],
      ["key", true],
    ]);
  });

  it("preserves manual pins and older looks when new matches are applied, even with duplicate versions or a stale selection", () => {
    const umbrella = prop("umbrella", "油纸伞");
    const match = createShotMatcher(
      newEpisode(),
      [character("lin", "林汐"), character("bo", "Bo", ["hat", "coat"])],
      [umbrella, { ...umbrella, id: "second-name", title: "红伞" }, prop("key", "钥匙")],
    );
    const shot = {
      ...newShot(null),
      description: "林汐举起油纸伞，Bo 拿着钥匙和红伞。",
      imageVersionId: "selected-image",
    };
    const candidates = match(shot);
    expect(candidates.find(item => item.id === umbrella.id)?.label).toBe("油纸伞 / 红伞");
    expect(candidates.filter(item => item.kind !== "CHARACTER").map(item => item.versionId)).toEqual([
      "umbrella-v1",
      "key-v1",
    ]);
    const pinned = {
      ...shot,
      characterLooks: [{ characterId: "lin", characterVersion: 1, lookId: "old-look" }],
      referenceVersionIds: ["manual-video-v2", "key-v1"],
    };
    const original = structuredClone(pinned);
    expect(match(pinned).map(item => item.id)).toEqual(["bo/3/hat", "bo/3/coat", "umbrella"]);
    const applied = withShotMatches(pinned, [...candidates, ...candidates]);
    expect(applied).toEqual({
      ...pinned,
      referenceVersionIds: ["manual-video-v2", "key-v1", "umbrella-v1"],
      characterLooks: [pinned.characterLooks[0], { characterId: "bo", characterVersion: 3, lookId: "hat" }],
    });
    expect(pinned).toEqual(original);
    expect(withShotMatches(applied, candidates)).toEqual(applied);
    expect(match(applied)).toEqual([]);
  });
});
