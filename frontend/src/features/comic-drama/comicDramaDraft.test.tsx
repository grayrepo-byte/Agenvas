import { useState } from "react";
import { QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { createQueryClient } from "@/app/queryClient";
import { server } from "@/test/server";
import { ComicDramaScript } from "./ComicDramaScript";
import {
  appendSceneLine,
  compareEpisodeDraft,
  newChapter,
  newEpisode,
  newLine,
  withLineKind,
  newScene,
  newShot,
  removeLine,
  removeScene,
  useComicDramaDrafts,
  withScriptScenes,
} from "./comicDramaDraft";
import { orderedScriptRows, readPastedDramaScript } from "./comicDramaScriptImport";

it("releases a role-specific voice when turning a line into narration but keeps the previous take for review", () => {
  const selected = {
    ...newLine(),
    speaker: "周舟",
    voice: "cast",
    text: "下船了。",
    audioVersionId: "old",
    audioBasis: "before",
  };
  expect(withLineKind(selected, "DIALOGUE")).toBe(selected);
  const narration = withLineKind(selected, "NARRATION");
  expect(narration).toEqual({ ...selected, speaker: "", voice: "", kind: "NARRATION" });
  expect(withLineKind({ ...narration, voice: "reader" }, "DIALOGUE").voice).toBe("");
});

describe("episode draft conflicts", () => {
  const first = newEpisode("上集");
  const second = newEpisode("下集");
  const base = {
    version: 3,
    document: { style: "", narrationVoice: "", chapters: [], episodes: [first, second], references: [] },
  };
  const local = { ...base.document, episodes: [{ ...first, outline: "修改了上集" }, second] };
  const saved = { ...base.document, episodes: [first, { ...second, handoff: "修改了下集" }] };

  it("keeps edits typed during autosave, ignores stale responses, and clears only the acknowledged draft", () => {
    const key = "autosave";
    const store = useComicDramaDrafts.getState();
    const current = () => useComicDramaDrafts.getState().drafts[key];
    store.change(key, base, () => local);
    const sent = current()!;
    store.change(key, base, d => ({ ...d, style: "newer" }));
    const saved = { version: 4, document: local };
    store.acknowledge(key, sent, saved);
    expect(current()?.base).toBe(saved);
    expect(current()?.document.style).toBe("newer");
    const newer = current()!;
    store.acknowledge(key, sent, saved);
    expect(current()).toBe(newer);
    store.acknowledge(key, newer, { version: 5, document: newer.document });
    expect(current()).toBeUndefined();
    store.change(key, base, () => local, true);
    store.acknowledge(key, sent, saved);
    expect(current()?.slot).not.toBe(sent.slot);
    expect(current()?.manual).toBe(true);
    store.discard(key);
  });

  it("advances only new draft chapter ranges chosen while an earlier revision was being saved", () => {
    const chapter = newChapter("原文", "甲");
    const key = "chapter-save";
    const original = { ...base, document: { ...base.document, chapters: [chapter] } };
    const sentChapter = { ...chapter, text: "甲乙" };
    const sentSource = { chapterId: chapter.id, chapterVersion: 2, start: 0, end: 2 };
    const oldSource = { ...sentSource, chapterVersion: 1, end: 1 };
    const nextSource = { ...sentSource, end: 3 };
    const store = useComicDramaDrafts.getState();
    store.change(key, original, doc => ({
      ...doc,
      chapters: [sentChapter],
      episodes: [{ ...first, sources: [oldSource, sentSource] }],
    }));
    const sent = useComicDramaDrafts.getState().drafts[key]!;
    store.change(key, original, doc => ({
      ...doc,
      chapters: [{ ...chapter, text: "甲乙丙" }],
      episodes: [{ ...first, sources: [oldSource, sentSource, nextSource] }],
    }));
    store.acknowledge(key, sent, {
      version: 4,
      document: { ...sent.document, chapters: [{ ...sentChapter, version: 2 }] },
    });
    const draft = useComicDramaDrafts.getState().drafts[key]!;
    expect(draft.document.episodes[0]?.sources).toEqual([oldSource, sentSource, { ...nextSource, chapterVersion: 3 }]);
    expect(draft.document.chapters[0]?.text).toBe("甲乙丙");
    store.discard(key);
  });

  it("refuses overlapping episode edits, changes to shared data and reordered or removed episodes", () => {
    const draft = { base, document: local };
    const conflict = { ...saved, episodes: [{ ...first, handoff: "同一集的另一处修改" }, second] };
    expect(compareEpisodeDraft(draft, { version: 4, document: conflict })).toMatchObject({
      overlaps: ["1. 上集"],
      merged: undefined,
    });
    for (const document of [
      { ...saved, style: "水墨" },
      { ...saved, episodes: [second, first] },
      { ...saved, episodes: [first] },
    ]) {
      expect(compareEpisodeDraft(draft, { version: 4, document })).toBeUndefined();
      expect(compareEpisodeDraft({ base, document }, { version: 4, document: local })).toBeUndefined();
    }
  });

  it("does not replace newer input with the draft that was compared", () => {
    const key = "conflict-test";
    const store = useComicDramaDrafts.getState();
    store.change(key, base, () => local);
    const previous = useComicDramaDrafts.getState().drafts[key]!;
    store.change(key, base, value => ({ ...value, style: "铅笔" }));
    store.rebase(key, previous, { version: 4, document: saved });
    const draft = useComicDramaDrafts.getState().drafts[key]!;
    expect(draft.document.style).toBe("铅笔");
    expect(draft.base.version).toBe(3);
    store.discard(key);
  });
});

describe("Comic drama script edits", () => {
  it("preserves imported positions when editing and swapping lines, extends and removes slots, then resets after a row count change", () => {
    const [scene] = readPastedDramaScript("林汐：停！\n门被推开。\n司机：来不及了。\n灯亮了。", "车站");
    const initial = { ...newEpisode(), scenes: [scene!] };
    let draft = initial;
    server.use(http.get("/api/v1/projects/demo/characters", () => HttpResponse.json({ characters: [], bindings: [] })));
    function Editor() {
      const [episode, setEpisode] = useState(initial);
      return (
        <ComicDramaScript
          projectId="demo"
          episode={episode}
          narrationVoice=""
          onScene={() => {}}
          onPick={() => {}}
          resolve={() => undefined}
          onOpenShots={() => {}}
          onUpdate={update => {
            draft = update(episode);
            setEpisode(draft);
          }}
        />
      );
    }
    render(
      <QueryClientProvider client={createQueryClient()}>
        <Editor />
      </QueryClientProvider>,
    );
    const action = screen.getByRole("textbox", { name: "场次动作" });
    fireEvent.change(action, { target: { value: "门开了。\n灯亮了。" } });
    fireEvent.change(screen.getAllByRole("textbox", { name: "台词文字" })[0]!, { target: { value: "别开门！" } });
    fireEvent.click(screen.getByRole("button", { name: "上移 司机" }));
    expect(draft.scenes[0]?.actionRowsBeforeLines).toEqual([0, 1]);
    expect(orderedScriptRows(draft.scenes[0]!).map(row => (typeof row === "string" ? row : row.text))).toEqual([
      "来不及了。",
      "门开了。",
      "别开门！",
      "灯亮了。",
    ]);
    fireEvent.click(screen.getByRole("button", { name: "新增台词" }));
    expect(draft.scenes[0]?.actionRowsBeforeLines).toEqual([0, 1, 2]);
    fireEvent.click(screen.getByRole("button", { name: "移除 林汐" }));
    expect(draft.scenes[0]?.actionRowsBeforeLines).toEqual([0, 2]);
    fireEvent.change(action, { target: { value: "天亮了。" } });
    expect(draft.scenes[0]?.actionRowsBeforeLines).toBeUndefined();
    expect(scene?.actionRowsBeforeLines).toEqual([0, 1]);
  });

  it("keeps legacy or empty positions unspecified when appending a line", () => {
    const scene = newScene();
    expect(appendSceneLine(scene).actionRowsBeforeLines).toBeUndefined();
    expect(appendSceneLine({ ...scene, actionRowsBeforeLines: [] }).actionRowsBeforeLines).toEqual([]);
    for (const blank of ["", "\n"]) {
      const imported = readPastedDramaScript(`${blank}林汐：坐稳。`, "车站")[0]!;
      const appended = appendSceneLine(imported);
      expect(orderedScriptRows(appended)).toEqual([...orderedScriptRows(imported), appended.lines[1]]);
    }
  });

  it("updates verbatim subtitles after a rewrite without overwriting a manual translation", () => {
    const scenes = readPastedDramaScript("第一场：渡口\n林汐：看！\n林汐：是他。", "渡口");
    const first = scenes[0]!;
    const captions = first.lines.map((line, i) => ({
      id: line.id,
      text: i === 0 ? line.text : "There he is.",
      startMs: i * 500,
      endMs: i * 500 + 440,
    }));
    const episode = { ...newEpisode(), scenes, edit: { clips: [], captions, musicVersionId: null, musicVolume: 0.2 } };
    const corrected = {
      ...first,
      lines: first.lines.map((line, i) => ({ ...line, text: i === 0 ? "你看！" : "他回来了。" })),
    };
    expect(withScriptScenes(episode, [corrected]).edit?.captions.map(cue => cue.text)).toEqual([
      "你看！",
      "There he is.",
    ]);
  });

  it("removes only corrections for deleted lines when deleting dialogue, deleting a scene or rewriting it", () => {
    const scenes = readPastedDramaScript("第一场：车内\n林汐：听！\n第二场：桥头\n司机：怎么了？", "出发");
    const first = scenes[0]!;
    const one = first.lines[0]!.id;
    const two = scenes[1]!.lines[0]!.id;
    const captions = [one, two, "manual"].map((id, index) => ({
      id,
      text: "校对字幕",
      startMs: index * 1000,
      endMs: (index + 1) * 1000,
    }));
    const edit = { clips: [], captions, musicVersionId: "track", musicVolume: 0.4 };
    const episode = { ...newEpisode(), scenes, edit };
    const replacement = { ...first, lines: [{ ...first.lines[0]!, id: "new-line" }] };
    for (const result of [
      removeLine(episode, first.id, one),
      removeScene(episode, first),
      withScriptScenes(episode, [replacement, scenes[1]!]),
    ]) {
      expect(result.edit).toEqual({ ...edit, captions: captions.slice(1) });
    }
    expect(withScriptScenes(episode, [...scenes].reverse()).edit).toBe(edit);
    expect(episode.edit.captions).toHaveLength(3);
  });

  it("detaches only the removed scene and unbinds its dialogue from every shot without changing the cut", () => {
    const scenes = readPastedDramaScript("第一场：车内\n林汐：听！\n第二场：桥头\n司机：怎么了？", "出发");
    const first = scenes[0]!;
    const second = scenes[1]!;
    const one = first.lines[0]!.id;
    const two = second.lines[0]!.id;
    const shots = [first.id, second.id, null].map(sceneId => ({
      ...newShot(sceneId),
      lineIds: [one, two],
      videoVersionId: "video-v1",
      referenceVersionIds: ["prop-v1"],
    }));
    const edit = { clips: [], captions: [], musicVersionId: "track-v1", musicVolume: 0.4 };
    const episode = { ...newEpisode(), scenes, shots, edit };
    const updated = removeScene(episode, first);
    expect(updated.scenes).toEqual([second]);
    expect(updated.shots).toEqual(
      shots.map(shot => ({
        ...shot,
        sceneId: shot.sceneId === first.id ? null : shot.sceneId,
        lineIds: [two],
      })),
    );
    expect(updated.edit).toBe(edit);
    expect(episode.shots[0]?.lineIds).toEqual([one, two]);
  });
});
