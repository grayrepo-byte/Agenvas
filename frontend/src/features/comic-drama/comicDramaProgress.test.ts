import { describe, expect, it } from "vitest";
import type { ComicDramaEpisode } from "@/shared/api/comicDrama";
import { audioBasis } from "./ComicDramaScript";
import { appearanceBasis, videoDialogueBasis } from "./ComicDramaShots";
import { newEpisode, newLine, newScene, newShot } from "./comicDramaDraft";
import { episodeProduction } from "./comicDramaProgress";
import { assembleDramaClips, EMPTY_EDIT } from "./comicDramaTimeline";

const settings = { style: "铅笔", narrationVoice: "轻声" };
function example() {
  const line = { ...newLine(), text: "车来了。", kind: "NARRATION" as const };
  const scene = { ...newScene("车站"), lines: [line, { ...newLine(), text: "  " }] };
  const episode = { ...newEpisode("末班车"), scenes: [scene] };
  const still = { ...newShot(scene.id), title: "车站", lineIds: [line.id], videoVersionId: "still" };
  const video = { ...newShot(scene.id), title: "进站", lineIds: [line.id], videoVersionId: "video" };
  const arranged = {
    ...episode,
    shots: [
      { ...still, videoAppearanceBasis: appearanceBasis(still, episode, settings.style) },
      {
        ...video,
        videoAppearanceBasis: appearanceBasis(video, episode, settings.style),
        videoDialogueBasis: videoDialogueBasis(video, episode),
      },
    ],
  };
  const clips = assembleDramaClips(arranged).map(clip => ({ ...clip, keepAudio: clip.versionId === "video" }));
  return { episode: { ...arranged, edit: { ...EMPTY_EDIT, clips } }, line, scene };
}

describe("episode production overview", () => {
  it("counts a shared line once and takes original dialogue only from its first placement", () => {
    const { episode, line, scene } = example();
    const original = episodeProduction(episode, settings);
    expect(original).toMatchObject({ lines: 1, voiced: 0, synced: 2, pictures: 2 });
    expect(original.issues.map(issue => issue.target)).toEqual([{ view: "script", scene: scene.id, line: line.id }]);
    episode.edit.clips.reverse();
    expect(episodeProduction(episode, settings)).toMatchObject({ lines: 1, voiced: 1, issues: [], orderChanged: true });
    line.text = "车走了。";
    const changed = episodeProduction(episode, settings);
    expect(changed.voiced).toBe(0);
    expect(changed.issues.map(issue => issue.target)).toEqual([{ view: "edit", shot: episode.shots[1]!.id }]);
  });

  it("distinguishes unsynced, unconfirmed and removed clips without altering the edit", () => {
    const { episode, line, scene } = example();
    const corrected = { ...line, audioVersionId: "voice", audioBasis: audioBasis(line, settings.narrationVoice) };
    const draft: ComicDramaEpisode = {
      ...episode,
      scenes: [{ ...scene, lines: [corrected] }],
      shots: [{ ...episode.shots[0]!, videoVersionId: "changed-selection" }],
    };
    const report = episodeProduction(draft, settings);
    expect(report).toMatchObject({ lines: 1, voiced: 1, pictures: 1, synced: 0 });
    expect(report.issues.map(issue => issue.target)).toEqual(
      episode.shots.map(shot => ({ view: "edit", shot: shot.id })),
    );
    expect(draft.edit?.clips[0]?.versionId).toBe("still");
    const revised = episodeProduction(draft, { style: "水彩", narrationVoice: "另一位旁白" });
    expect(revised).toMatchObject({ lines: 1, voiced: 0, pictures: 0, synced: 0 });
    expect(revised.issues.map(item => item.reason)).toContain("配音待复核");
    expect(revised.issues.map(item => item.reason)).toContain("待复核");
  });

  it("checks only the picture used for this cut and reports unattached dialogue separately", () => {
    const { episode, line, scene } = example();
    const edited: ComicDramaEpisode = {
      ...episode,
      shots: episode.shots.map(shot => ({ ...shot, lineIds: [] })),
    };
    edited.shots[0]!.imageVersionId = "unused-reference";
    const report = episodeProduction(edited, settings);
    expect(report.pictures).toBe(2);
    expect(report.issues.filter(issue => issue.target.line === line.id).map(issue => issue.target)).toEqual([
      { view: "script", scene: scene.id, line: line.id },
      { view: "shots", shot: edited.shots[0]!.id, scene: scene.id, line: line.id },
    ]);
  });
});
