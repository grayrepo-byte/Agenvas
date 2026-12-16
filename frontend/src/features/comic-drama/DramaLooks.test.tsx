import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import type { ComicDramaDocument, DramaBatchQuote } from "@/shared/api/comicDrama";
import { newEpisode, newShot } from "./comicDramaDraft";
import { LookCandidates, releaseLook, usedLooks, type ShotTarget } from "./DramaLooks";

const pin = { characterId: "lin", characterVersion: 4, lookId: "rain" };
const other = { characterId: "ning", characterVersion: 1, lookId: "work" };
const a = { episodeId: "ep-a", shotId: "a" };
const b = { episodeId: "ep-b", shotId: "a" };
const c = { episodeId: "ep-b", shotId: "b" };
const d = { episodeId: "ep-b", shotId: "c" };

function book(): ComicDramaDocument {
  const first = {
    ...newEpisode("初见"),
    id: a.episodeId,
    shots: [{ ...newShot(null), id: a.shotId, title: "林汐回首", characterLooks: [pin, other] }],
  };
  const next = {
    ...newEpisode("告别"),
    id: b.episodeId,
    shots: [
      { ...newShot(null), id: b.shotId, title: "林汐站在渡口", characterLooks: [pin] },
      { ...newShot(null), id: c.shotId, title: "陈宁微笑", characterLooks: [other] },
      { ...newShot(null), id: d.shotId, title: "旧照", characterLooks: [{ ...pin, characterVersion: 3 }] },
    ],
  };
  return { style: "", narrationVoice: "", episodes: [first, next], references: [], chapters: [] };
}

const item = (where: ShotTarget): DramaBatchQuote["items"][number] => ({
  episodeId: where.episodeId,
  targetId: where.shotId,
  kind: "KEYFRAME",
  mock: true,
  mayDuplicate: false,
  details: {
    title: "",
    prompt: "",
    inputVersionIds: [],
    currency: null,
    estimatedCost: null,
    durationSeconds: null,
    priceUnknown: true,
    capabilityId: "image",
    capabilityVersion: 1,
    connectionVersion: 1,
  },
});

describe("character portrait approval", () => {
  it("lets the author narrow a two-portrait estimate and inspect the precise source and target", async () => {
    const user = userEvent.setup();
    const open = vi.fn();
    const changes = vi.fn();
    const document = book();
    function Preview() {
      const [selected, setSelected] = useState<ShotTarget[]>([]);
      return (
        <LookCandidates
          document={document}
          options={[
            { name: "林汐", source: a, targets: [b] },
            { name: "陈宁", source: c, targets: [d] },
          ]}
          selected={selected}
          change={next => {
            setSelected(next);
            changes(next);
          }}
          open={open}
          disabled={false}
        />
      );
    }
    render(<Preview />);
    const all = screen.getByRole("checkbox", { name: "先做角色定妆" });
    expect(all).not.toBeChecked();
    await user.click(all);
    expect(changes).toHaveBeenLastCalledWith([a, c]);
    await user.click(screen.getByRole("checkbox", { name: "陈宁" }));
    expect(changes).toHaveBeenLastCalledWith([a]);
    expect(all).toHaveAttribute("aria-checked", "mixed");
    await user.click(screen.getByRole("button", { name: /林汐回首/ }));
    expect(open).toHaveBeenLastCalledWith("ep-a", "a");
    const summaries = screen.getAllByTitle("查看应用范围");
    await user.click(summaries[0]!);
    await user.click(screen.getByRole("button", { name: /林汐站在渡口/ }));
    expect(open).toHaveBeenLastCalledWith("ep-b", "a");
    await user.click(screen.getByRole("checkbox", { name: "林汐" }));
    expect(changes).toHaveBeenLastCalledWith([]);
  });

  it("keeps portraits reviewable when the next quote sends them directly to the video model", () => {
    const doc = book();
    const group = usedLooks(doc, [
      { ...item(a), kind: "VIDEO" },
      { ...item(b), kind: "VIDEO" },
    ]).get("lin/4/rain")!;
    expect(group.targets).toEqual([a, b]);
    const next = releaseLook(doc, group);
    expect(next.episodes[1]?.shots[0]?.characterLooks).toEqual([]);
    expect(next.episodes[1]?.shots[2]).toEqual(doc.episodes[1]?.shots[2]);
  });

  it("groups only quoted keyframes and releases the selected version without changing another episode", () => {
    const doc = book();
    const groups = usedLooks(doc, [item(a), { ...item(b), kind: "DUBBING" }, item(d)]);
    expect(groups.size).toBe(3);
    const group = groups.get("lin/4/rain")!;
    expect(group.targets).toEqual([a]);
    const next = releaseLook(doc, group);
    expect(next.episodes[0]?.shots[0]?.characterLooks).toEqual([other]);
    expect(next.episodes[1]).toEqual(doc.episodes[1]);
    expect(doc.episodes[0]?.shots[0]?.characterLooks).toEqual([pin, other]);
  });
});
