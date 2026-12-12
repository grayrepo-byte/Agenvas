import { describe, expect, it } from "vitest";
import type { ComicDramaDocument, ComicDramaOperation } from "@/shared/api/comicDrama";
import { comicDramaProposals, storyboardProposalIds } from "./comicDramaProposal";
import { newChapter, newEpisode, newLine, newScene, newShot } from "./comicDramaDraft";

const operation: ComicDramaOperation = {
  id: "abe08a77-3225-48cc-b48e-81a2613c138b",
  kind: "OUTLINE",
  episodeId: null,
  targetId: null,
  basisVersion: 1,
  taskId: "ee941b0f-4c06-435d-a54e-f4d5ae51dd8c",
  status: "SUCCEEDED",
  errorCode: null,
  resultVersionId: null,
  resultAssetId: null,
  createdAt: "2026-12-12T00:00:00Z",
};

function document() {
  const chapter = newChapter("Chapter", "灯在桥下。🌙");
  const line = { ...newLine(), text: "Stay here.", speaker: "Lin", audioVersionId: "voice-v1" };
  const scene = { ...newScene("Old bridge"), lines: [line], actionRowsBeforeLines: [0] };
  const shot = { ...newShot(scene.id), imageVersionId: "image-v1", lineIds: [line.id] };
  const episode = { ...newEpisode("Bridge"), scenes: [scene], shots: [shot] };
  const source: ComicDramaDocument = {
    style: "",
    narrationVoice: "",
    chapters: [chapter],
    episodes: [episode],
    references: [],
  };
  return { source, chapter, episode, scene, line };
}

describe("Comic drama AI proposals", () => {
  it("adopts an outline only once and pins the original chapter even after its text changes", () => {
    const { source, chapter } = document();
    const changed = { ...source, chapters: [{ ...chapter, version: 2, text: "Changed" }] };
    const raw = JSON.stringify({
      episodes: [
        { title: "Night", outline: "Look under the bridge", handoff: "", targetSeconds: 32, chapterIds: [chapter.id] },
      ],
    });
    const [proposal] = comicDramaProposals(raw, operation, source, changed);
    expect(proposal).toBeDefined();
    const adopted = proposal!.apply(changed);
    expect(adopted.episodes.at(-1)?.sources[0]).toEqual({
      chapterId: chapter.id,
      chapterVersion: 1,
      start: 0,
      end: chapter.text.length,
    });
    expect(proposal!.apply(adopted)).toBe(adopted);
    expect(comicDramaProposals(raw, operation, source, adopted)).toEqual([]);
  });

  it("applies a single proposed line without dropping the shot or old audio and preserves newer manual edits", () => {
    const { source, episode, scene, line } = document();
    const revised = { ...operation, kind: "SCRIPT" as const, episodeId: episode.id, targetId: line.id };
    const output = JSON.stringify({ line: { text: "Wait for me." } });
    const [proposal] = comicDramaProposals(output, revised, source, source);
    expect(proposal?.previous).toBe(line.text);
    const adopted = proposal!.apply(source);
    expect(adopted.episodes[0]?.scenes[0]?.lines[0]).toMatchObject({ ...line, text: "Wait for me." });
    expect(adopted.episodes[0]?.scenes[0]?.actionRowsBeforeLines).toEqual([0]);
    expect(adopted.episodes[0]?.shots).toEqual(episode.shots);
    const manual = {
      ...source,
      episodes: [{ ...episode, scenes: [{ ...scene, lines: [{ ...line, text: "User edit" }] }] }],
    };
    expect(comicDramaProposals(output, revised, source, manual)).toEqual([]);
  });

  it("prunes retired dialogue across the episode and retains exact surviving audio, visuals and other-scene bindings", () => {
    const { source, episode, scene, line } = document();
    const retired = { ...newLine(), speaker: "Lin", text: "The last train." };
    const cross = { ...newLine(), speaker: "Bo", text: "This way!" };
    const other = { ...newScene("Station"), lines: [cross] };
    const original = { ...scene, action: "It rains.", lines: [line, retired], actionRowsBeforeLines: [0, 1] };
    const shots = [scene.id, other.id, null].map(sceneId => ({
      ...newShot(sceneId),
      lineIds: [cross.id, retired.id, line.id],
      videoVersionId: "video-v1",
      imageVersionId: "still-v1",
      referenceVersionIds: ["prop-v1"],
    }));
    const script = { ...source, episodes: [{ ...episode, scenes: [original, other], shots }] };
    const rewrite = { ...operation, kind: "SCRIPT" as const, episodeId: episode.id, targetId: scene.id };
    const next = { ...original, action: "The rain stops.", lines: [line, { ...retired, text: "A bus!" }] };
    const raw = JSON.stringify({ scenes: [{ ...next, actionRowsBeforeLines: [99, 99] }] });
    const [proposal] = comicDramaProposals(raw, rewrite, script, script);
    const adopted = proposal!.apply(script).episodes[0]!;
    expect(adopted.scenes[0]?.id).toBe(scene.id);
    expect(adopted.scenes[0]?.actionRowsBeforeLines).toEqual([0, 1]);
    expect(adopted.scenes[0]?.lines[0]).toEqual(line);
    expect(adopted.scenes[0]?.lines[1]?.id).not.toBe(retired.id);
    expect(adopted.shots).toEqual(shots.map(shot => ({ ...shot, lineIds: [cross.id, line.id] })));
    expect(adopted.scenes[1]).toEqual(other);
    expect(shots[0]?.lineIds).toEqual([cross.id, retired.id, line.id]);

    const changedLayout = JSON.stringify({ scenes: [{ ...next, lines: [line] }] });
    const [shorter] = comicDramaProposals(changedLayout, rewrite, script, script);
    expect(shorter!.apply(script).episodes[0]?.scenes[0]?.actionRowsBeforeLines).toBeUndefined();
  });

  it("keeps proposal positions stable after filtering an adopted AI shot", () => {
    const { source, episode, scene } = document();
    const board = { ...operation, kind: "STORYBOARD" as const, episodeId: episode.id };
    const ids = storyboardProposalIds(board.id);
    expect(new Set(ids).size).toBe(60);
    const shots = Array.from({ length: 60 }, (_, index) => ({
      sceneId: scene.id,
      title: String(index + 1),
      description: "Bridge",
      framing: "Wide",
      durationMs: 1500,
      lineIds: [],
    }));
    const raw = JSON.stringify({ shots });
    const items = comicDramaProposals(raw, board, source, source);
    expect(items.map(item => item.shot?.id)).toEqual(ids);
    const adopted = items[2]!.apply(source);
    const completed = items[1]!.apply(items[0]!.apply(adopted));
    expect(completed.episodes[0]?.shots.slice(1).map(shot => shot.id)).toEqual(ids.slice(0, 3));
    expect(comicDramaProposals(raw, board, source, adopted).map(item => item.shot?.id)).toEqual(
      ids.filter((_, index) => index !== 2),
    );
    expect(() => comicDramaProposals(JSON.stringify({ shots: [...shots, shots[0]] }), board, source, source)).toThrow();
  });
});
