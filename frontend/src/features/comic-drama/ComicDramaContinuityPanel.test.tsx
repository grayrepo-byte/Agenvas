import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { CharacterProfile } from "@/shared/api/client";
import type {
  ComicDramaDocument,
  ComicDramaEpisode,
  ComicDramaReference,
  ComicDramaShot,
} from "@/shared/api/comicDrama";
import { ComicDramaContinuityPanel } from "./ComicDramaContinuityPanel";
import { checkContinuity } from "./comicDramaContinuity";
import { newEpisode, newLine, newScene, newShot } from "./comicDramaDraft";

const child = {
  id: "school",
  name: "校服",
  ageStage: "少年",
  clothing: "蓝外套",
  expression: "微笑",
  description: "",
  views: [],
};
const adult = { ...child, id: "office", name: "正装", ageStage: "成年", clothing: "米色风衣", expression: "皱眉" };
const profile: CharacterProfile = {
  id: "hero",
  projectId: "project",
  version: 2,
  archived: false,
  createdAt: "2026-10-21T00:00:00Z",
  updatedAt: "2026-10-21T00:00:00Z",
  content: { name: "林雨", description: "", voice: null, looks: [child, adult] },
};
const park = { ...newScene("公园"), location: "河滨公园", weather: "下雨", time: "早晨" };
const station = { ...newScene("站台"), location: "车站", weather: "晴天", time: "夜晚" };
const pin = { characterId: profile.id, characterVersion: 2, lookId: child.id };
const first = { ...newShot(park.id), characterLooks: [pin] };
const later = { ...newShot(station.id), characterLooks: [{ ...pin, lookId: adult.id }] };
const scene: ComicDramaReference = {
  id: "park-id",
  versionId: "park-day",
  kind: "SCENE",
  title: "河滨公园",
  aliases: ["河畔花园"],
};
const otherScene: ComicDramaReference = {
  ...scene,
  id: "other",
  versionId: "park-night",
  title: "夜色公园",
  aliases: [],
};
const prop: ComicDramaReference = {
  id: "umbrella",
  versionId: "prop",
  kind: "PROP",
  title: "红色纸伞",
  aliases: ["红伞", "纸伞"],
};
function book(episodes: ComicDramaEpisode[], references: ComicDramaReference[] = []): ComicDramaDocument {
  return { style: "", narrationVoice: "", chapters: [], episodes, references };
}

function compare(a: Partial<ComicDramaShot>, b: Partial<ComicDramaShot>, references: ComicDramaReference[] = []) {
  const episode = {
    ...newEpisode("公园"),
    scenes: [park],
    shots: [
      { ...newShot(park.id), ...a },
      { ...newShot(park.id), ...b },
    ],
  };
  return checkContinuity(book([episode], references), []).get(episode.id)!;
}

describe("Comic drama continuity", () => {
  it("tracks character identity across cutaways and episodes and navigates to either original shot", async () => {
    const before = { ...newEpisode("童年"), scenes: [park], shots: [first, newShot(park.id)] };
    const after = {
      ...newEpisode("归来"),
      scenes: [station],
      shots: [later, { ...newShot(station.id), characterLooks: later.characterLooks }],
    };
    const draft = book([before, after]);
    const original = structuredClone(draft);
    const findings = checkContinuity(draft, [profile]);
    expect(findings.get(before.id)).toEqual([]);
    expect(findings.get(after.id)).toHaveLength(1);
    const onOpen = vi.fn();
    render(<ComicDramaContinuityPanel findings={findings.get(after.id)} onOpen={onOpen} />);
    expect(screen.getByText("林雨的造型发生变化")).toBeVisible();
    expect(screen.getByText("v2 · 校服 · 少年 · 蓝外套 · 微笑 → v2 · 正装 · 成年 · 米色风衣 · 皱眉")).toBeVisible();
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "对照 第 1 集 · 镜头 1" }));
    await user.click(screen.getByRole("button", { name: "查看 第 2 集 · 镜头 1" }));
    expect(onOpen.mock.calls).toEqual([
      [before.id, { view: "shots", shot: first.id, scene: park.id }],
      [after.id, { view: "shots", shot: later.id, scene: station.id }],
    ]);
    expect(draft).toEqual(original);
  });

  it("compares exact revisions without substituting a current profile for older clothing", () => {
    const early = { ...first, characterLooks: [{ ...pin, characterVersion: 1 }] };
    const changed = { ...newShot(park.id), characterLooks: [pin] };
    const stranger = { ...newShot(park.id), characterLooks: [{ ...pin, characterId: "same-name" }] };
    const episode = { ...newEpisode(), shots: [early, stranger, changed], scenes: [park] };
    const draft = book([episode]);
    const findings = checkContinuity(draft, [profile, { ...profile, id: "same-name" }]).get(episode.id)!;
    expect(findings).toHaveLength(1);
    expect(findings[0]?.reason).toContain("版本发生变化");
    expect(findings[0]?.detail.split(" → ")[0]).toBe("v1 · 造型详情请在镜头中查看");
    expect(findings[0]?.detail.split(" → ")[1]).toContain("校服");
    expect(checkContinuity(draft, []).get(episode.id)?.[0]?.detail).not.toContain("校服");
  });

  it("compares adjacent episodes at the same named location, including aliases, set pins and scene conditions", () => {
    const previous = {
      ...newEpisode(),
      scenes: [park],
      shots: [{ ...newShot(park.id), referenceVersionIds: [scene.versionId, prop.versionId] }],
    };
    const next = {
      ...newEpisode(),
      scenes: [{ ...station, location: " 河畔花园 " }],
      shots: [{ ...newShot(station.id), referenceVersionIds: [otherScene.versionId] }],
    };
    const references = [scene, otherScene, prop];
    const results = checkContinuity(book([previous, next], references), []).get(next.id);
    expect(results?.map(item => [item.kind, item.detail])).toEqual([
      ["time", "早晨 → 夜晚"],
      ["weather", "下雨 → 晴天"],
      ["scene", "河滨公园 → 夜色公园"],
      ["prop", "红色纸伞"],
    ]);
    expect(checkContinuity(book([previous, newEpisode(), next], references), []).get(next.id)).toEqual([]);
    expect(checkContinuity(book([previous, { ...next, scenes: [station] }], references), []).get(next.id)).toEqual([]);
    expect(
      checkContinuity(book([previous, next], [...references, { ...otherScene, aliases: ["河畔花园"] }]), []).get(
        next.id,
      ),
    ).toEqual([]);
  });

  it("flags contradictory locations sharing a scene pin and ignores order-only reference changes", () => {
    const episode = {
      ...newEpisode(),
      scenes: [park, station],
      shots: [
        { ...newShot(park.id), referenceVersionIds: [scene.versionId, prop.versionId] },
        { ...newShot(station.id), referenceVersionIds: [prop.versionId, scene.versionId] },
      ],
    };
    const findings = checkContinuity(book([episode], [scene, prop]), []).get(episode.id)!;
    expect(findings.map(item => item.kind)).toEqual(["location", "time", "weather"]);
    expect(findings[0]?.detail).toBe("河滨公园 → 车站");
  });

  it.each([
    ["女孩拿着一把红伞，走向站台。", "红伞"],
    ["她手持红伞。", "红伞"],
    ["She holds a red umbrella.", "red umbrella"],
    ["赤い傘を持つ女性。", "赤い傘"],
    ["Она держит красный зонт.", "красный зонт"],
  ])("checks explicitly carried objects in %s", (description, name) => {
    const issues = compare({ description }, { description: "她两手空空，走进车厢。" });
    expect(issues.map(item => [item.kind, item.detail])).toEqual([["carried", name]]);
  });

  it("respects aliases, explicit hand-offs, empty shots, non-visual dialogue and duplicate catalog names", () => {
    const held = { description: "她拿着红伞。", referenceVersionIds: [prop.versionId] };
    const away = { description: "她走进车厢。" };
    expect(compare(held, away, [prop, { ...prop, id: "another", title: "雨伞" }]).map(item => item.kind)).toEqual([
      "prop",
    ]);
    expect(compare(held, { description: "纸伞上滴着水。" }, [prop])).toEqual([]);
    expect(compare({ description: "她手持手机，脚边是一把红伞。" }, { description: "手机响了。" }, [prop])).toEqual([]);
    expect(compare({ description: "她拿着红伞，随后放下红伞。" }, away)).toEqual([]);
    expect(compare({ description: "她拿着红伞。" }, {})).toEqual([]);
    const dialogue = { ...newLine(), text: "她拿着红伞。" };
    const episode = {
      ...newEpisode(),
      scenes: [{ ...park, lines: [dialogue], action: "她拿着红伞。" }],
      shots: [
        { ...newShot(park.id), lineIds: [dialogue.id] },
        { ...newShot(park.id), ...away },
      ],
    };
    expect(checkContinuity(book([episode]), []).get(episode.id)).toEqual([]);
  });
});
