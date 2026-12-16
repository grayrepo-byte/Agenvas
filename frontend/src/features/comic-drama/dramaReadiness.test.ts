import { describe, expect, it } from "vitest";
import type { ComicDramaDocument } from "@/shared/api/comicDrama";
import { audioBasis } from "./ComicDramaScript";
import { appearanceBasis, keepVisual, videoDialogueBasis, visualDirection, visualNeedsReview } from "./ComicDramaShots";
import { newEpisode, newLine, newScene, newShot, type DramaClip } from "./comicDramaDraft";
import { EMPTY_EDIT } from "./comicDramaTimeline";
import { currentSection, targetStage, productionEpisode } from "./dramaFlow";
import { stageReadiness } from "./dramaReadiness";
import { DEFAULT_SETTINGS } from "./dramaStudio";

function prepared() {
  const line = { ...newLine(), speaker: "林汐", text: "下一站。", voice: "actor", audioVersionId: "sound" };
  const scene = { ...newScene(), lines: [{ ...line, audioBasis: audioBasis(line, "") }] };
  const entry = { ...newShot(scene.id), lineIds: [line.id], imageVersionId: "frame", videoVersionId: "motion" };
  const ep = { ...newEpisode("雨夜"), scenes: [scene] };
  const basis = appearanceBasis(entry, ep, "Ink");
  const frame = {
    ...entry,
    appearanceBasis: basis,
    videoAppearanceBasis: basis,
    videoDialogueBasis: videoDialogueBasis(entry, ep),
  };
  const clip: DramaClip = {
    shotId: frame.id,
    kind: "VIDEO",
    versionId: "motion",
    durationMs: 5000,
    startMs: 0,
    keepAudio: false,
  };
  const episode = { ...ep, shots: [frame], edit: { ...EMPTY_EDIT, clips: [clip] } };
  const document: ComicDramaDocument = {
    style: "Ink",
    narrationVoice: "",
    chapters: [],
    episodes: [episode],
    references: [],
  };
  return { document, episode, scene, frame, clip };
}

describe("production progress", () => {
  it("matches the server's compact portrait signature for a script with emoji and quotes", () => {
    const shot = { ...newShot(null), title: "雨夜", description: '站台\n"灯火"', framing: "中景" };
    const direction = visualDirection({ style: "Ink", continuity: "红伞 🌧️" });
    expect(appearanceBasis(shot, newEpisode(), direction)).toBe(
      "73d0b96362cb8e651b297d4929e24add3afc692f5dc13271b60ea64676968e32",
    );
    const { document } = prepared();
    expect(stageReadiness({ ...document, continuity: "改用黑色大衣。" }, false, true).MEDIA).toBe(false);
  });

  it("marks stale takes, edits and exports incomplete as soon as an actor or image changes", () => {
    const { document, episode, scene, frame } = prepared();
    expect(stageReadiness(document, false, true)).toMatchObject({ MEDIA: true, EDIT: true, EXPORT: true });
    expect(stageReadiness(document, false, false)).toMatchObject({ MEDIA: true, EDIT: true, EXPORT: false });
    expect(stageReadiness({ ...document, style: "Oil" }, false, true)).toMatchObject({
      MEDIA: false,
      EDIT: false,
      EXPORT: false,
    });
    const changed = {
      ...episode,
      scenes: [{ ...scene, lines: scene.lines.map(line => ({ ...line, voice: "different" })) }],
    };
    expect(stageReadiness({ ...document, episodes: [changed] }, false, true).MEDIA).toBe(false);
    const orphan = { ...episode, shots: [{ ...frame, lineIds: [] }] };
    expect(stageReadiness({ ...document, episodes: [orphan] }, false, true).MEDIA).toBe(false);
  });
  it("requires moving footage even when an approved reference frame exists, and supports native dialogue", () => {
    const { document, episode, scene, frame, clip } = prepared();
    const referenceOnly = { ...episode, shots: [{ ...frame, videoVersionId: null }] };
    expect(stageReadiness({ ...document, episodes: [referenceOnly] }, false, true)).toMatchObject({
      MEDIA: false,
      EDIT: false,
      EXPORT: false,
    });
    const native: DramaClip = { ...clip, kind: "VIDEO", versionId: "motion", keepAudio: true };
    const cut = {
      ...episode,
      scenes: [{ ...scene, lines: scene.lines.map(line => ({ ...line, audioVersionId: null })) }],
      edit: { ...EMPTY_EDIT, clips: [native] },
    };
    expect(stageReadiness({ ...document, episodes: [cut] }, true, true).MEDIA).toBe(true);
    expect(
      stageReadiness(
        { ...document, episodes: [{ ...cut, shots: [{ ...frame, videoDialogueBasis: "old" }] }] },
        true,
        true,
      ).MEDIA,
    ).toBe(false);
  });
  it("keeps re-approval of footage and first frame independent", () => {
    const { episode, frame } = prepared();
    const changed = { ...frame, description: "Daylight", generatedVideoDialogueBasis: "old lines" };
    expect(visualNeedsReview(changed, episode, "Ink", "VIDEO")).toBe(true);
    const approved = keepVisual(changed, episode, "Ink", "VIDEO");
    expect(approved).not.toHaveProperty("videoDialogueBasis");
    expect(approved).not.toHaveProperty("appearanceBasis");
    expect(visualNeedsReview({ ...changed, ...approved }, episode, "Ink", "VIDEO")).toBe(false);
    expect(visualNeedsReview({ ...changed, ...approved }, episode, "Ink", "IMAGE")).toBe(true);
    const restored = { ...changed, ...keepVisual(changed, episode, "Ink", "IMAGE") };
    expect(visualNeedsReview(restored, episode, "Ink", "IMAGE")).toBe(false);
    expect(visualNeedsReview(restored, episode, "Ink", "VIDEO")).toBe(true);
  });

  it("counts a shared line once in cut order, including when the creator moves the native take first", () => {
    const { document, episode, scene, frame, clip } = prepared();
    const next = { ...frame, id: "another" };
    const native = { ...clip, shotId: next.id, kind: "VIDEO" as const, versionId: "motion", keepAudio: true };
    const cut = {
      ...episode,
      scenes: [{ ...scene, lines: scene.lines.map(line => ({ ...line, audioVersionId: null })) }],
      shots: [frame, next],
      edit: { ...EMPTY_EDIT, clips: [native, clip] },
    };
    expect(stageReadiness({ ...document, episodes: [cut] }, false, true).EXPORT).toBe(true);
    expect(
      stageReadiness(
        { ...document, episodes: [{ ...cut, edit: { ...EMPTY_EDIT, clips: [clip, native] } }] },
        false,
        true,
      ).MEDIA,
    ).toBe(false);
  });

  it("follows in-flight writing and reviewed rewrites without redirecting playback", () => {
    const { document, episode } = prepared();
    const second = { ...newEpisode("第二集"), scenes: episode.scenes };
    const third = newEpisode("第三集");
    const doc = { ...document, episodes: [episode, second, third] };
    const between = { stage: "SCRIPT", status: "RUNNING", episodeId: null } as const;
    expect(productionEpisode("script", doc, between)).toBe(third);
    expect(productionEpisode("shots", doc, { ...between, stage: "STORYBOARD" })).toBe(second);
    const rewrite = { ...between, episodeId: second.id };
    expect(productionEpisode("script", doc, rewrite)).toBe(second);
    expect(productionEpisode("script", doc, { ...rewrite, status: "REVIEW" })).toBe(second);
    expect(productionEpisode("shots", doc, rewrite)).toBeUndefined();
    expect(productionEpisode("export", doc, { ...rewrite, stage: "EXPORT" })).toBeUndefined();
    expect(productionEpisode("export", doc, { ...rewrite, stage: "EXPORT", status: "BLOCKED" })).toBe(second);
  });

  it("detects unfinished episodes even from a deep link and resumes the right stopped stage", () => {
    const { document } = prepared();
    const other = { ...document, episodes: [...document.episodes, newEpisode("第二集")] };
    const flow = {
      version: 1,
      stage: "MEDIA",
      status: "PAUSED",
      settings: DEFAULT_SETTINGS,
      basisVersion: 1,
      completed: 0,
      total: 1,
      episodeId: null,
      operationId: null,
      problem: null,
      mediaProgress: [],
      mock: false,
      updatedAt: "2026-01-01T00:00:00Z",
    } as const;
    const paused = { ...flow, mediaProgress: [] };
    expect(currentSection(null, paused, document)).toBe("media");
    expect(currentSection("shots", paused, document)).toBe("shots");
    expect(targetStage("export", other, paused)).toBe("SCRIPT");
    expect(targetStage("media", document, paused)).toBe("MEDIA");
    expect(targetStage("edit", document, paused)).toBe("EXPORT");
  });
});
