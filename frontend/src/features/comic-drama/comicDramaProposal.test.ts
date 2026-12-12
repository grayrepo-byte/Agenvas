import { describe, expect, it } from "vitest";
import type { ComicDramaDocument, ComicDramaOperation } from "@/shared/api/comicDrama";
import { comicDramaProposals } from "./comicDramaProposal";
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
  const scene = { ...newScene("Old bridge"), lines: [line] };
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
    expect(adopted.episodes[0]?.shots).toEqual(episode.shots);
    const manual = {
      ...source,
      episodes: [{ ...episode, scenes: [{ ...scene, lines: [{ ...line, text: "User edit" }] }] }],
    };
    expect(comicDramaProposals(output, revised, source, manual)).toEqual([]);
  });
});
