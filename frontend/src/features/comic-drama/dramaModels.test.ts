import { describe, expect, it } from "vitest";
import type { DramaVideoModel } from "@/shared/api/comicDrama";
import {
  modelUnavailable,
  pickVideoModel,
  selectVideoModel,
  seriesEstimate,
  videoWorkflow,
  workflowDetails,
} from "./dramaModels";
import { DEFAULT_SETTINGS, newSeries } from "./dramaStudio";

const cinema: DramaVideoModel = {
  id: "cinema",
  name: "Cinema",
  connection: "Studio",
  adapterId: "RUNNINGHUB_VIDEO",
  version: 7,
  minimumSeconds: 3,
  maximumSeconds: 12,
  timed: true,
  preferred: false,
  mock: false,
  textToVideo: true,
  requiredImages: 0,
  requiredAudio: 0,
  referenceImages: 1,
  limitation: null,
  nativeAudio: "WORKFLOW",
  shotDurations: [],
};
const reference: DramaVideoModel = {
  ...cinema,
  id: "actor",
  textToVideo: false,
  requiredImages: 1,
  requiredAudio: 1,
  maximumSeconds: 4,
};

describe("film model selection and series duration", () => {
  it("only applies defaults to an unset choice and keeps a retired or blocked choice distinct", () => {
    const unavailable = { ...cinema, id: "cut", preferred: true, limitation: "VIDEO_REQUIRED" as const };
    const models = [unavailable, reference, cinema];
    expect(pickVideoModel(models)).toBe(cinema);
    expect(pickVideoModel(models, "cut")).toBe(unavailable);
    expect(pickVideoModel(models, "retired")).toBeUndefined();
    expect(pickVideoModel([unavailable])).toBeUndefined();
    expect(pickVideoModel([{ ...reference, preferred: true }, cinema])?.id).toBe(reference.id);
    expect(modelUnavailable(unavailable)).toContain("已有视频");
    expect(modelUnavailable({ ...cinema, minimumSeconds: 18, maximumSeconds: 25 })).toContain("时长");
    expect(workflowDetails({ ...cinema, timed: false })).toContain("工作流自定时长");
    expect(workflowDetails(cinema)).toContain("3–12 秒");
    expect(videoWorkflow(reference)).toBe("自动准备首帧和配音");
  });

  it("never offers unsupported native audio or intermediate lengths for fixed-duration video models", () => {
    const fixed = { ...cinema, nativeAudio: "UNAVAILABLE" as const, shotDurations: [5, 10] };
    const preferred = { ...DEFAULT_SETTINGS, shotSeconds: 6, originalAudio: true };
    expect(selectVideoModel(preferred, fixed)).toMatchObject({ shotSeconds: 10, originalAudio: false });
    expect(workflowDetails(fixed)).toContain("5 / 10 秒");
    expect(selectVideoModel({ ...preferred, shotSeconds: 3 }, fixed)).toMatchObject({ shotSeconds: 5 });
    expect(modelUnavailable({ ...fixed, shotDurations: [18, 30] })).toContain("时长");
  });

  it("adapts duration and independent dubbing for a mixed workflow without exceeding 60 shots per episode", () => {
    const input = { ...DEFAULT_SETTINGS, targetSeconds: 300, originalAudio: true, shotSeconds: 8 };
    const updated = selectVideoModel(input, reference);
    expect(updated).toMatchObject({
      targetSeconds: 240,
      originalAudio: false,
      shotSeconds: 4,
      videoCapabilityId: "actor",
    });
    expect(seriesEstimate(updated, 60)).toEqual({ duration: "4 小时", takes: 3600 });
    expect(input.originalAudio).toBe(true);
    expect(selectVideoModel(input, cinema).originalAudio).toBe(true);
    expect(selectVideoModel(input, { ...reference, limitation: "MULTIPLE_REFERENCES" })).toBe(input);
    expect(selectVideoModel({ ...input, shotSeconds: 2 }, cinema).shotSeconds).toBe(3);
  });

  it("starts from automatic video production and preserves all 100 imported screenplay episodes in order", () => {
    expect(DEFAULT_SETTINGS).toMatchObject({ mode: "CONTINUOUS", aspectRatio: "16:9" });
    const settings = { ...DEFAULT_SETTINGS, episodeCount: 100, targetSeconds: 300 };
    expect(seriesEstimate(settings)).toEqual({ duration: "8 小时 20 分钟", takes: 6000 });
    const text = Array.from({ length: 100 }, (_, i) => `第${i + 1}集 航标${i + 1}\n第一场 码头\n船长：准备出发。`).join(
      "\n",
    );
    const input = { title: "港湾", kind: "SCRIPT" as const, text, settings, style: "cinema" as const };
    const story = newSeries(input);
    expect(story.document?.episodes).toHaveLength(100);
    expect(story.document?.episodes[99]?.title).toContain("航标100");
    expect(story.document?.episodes[99]?.scenes[0]?.lines[0]?.text).toBe("准备出发。");
    expect(() => newSeries({ ...input, text: text + "\n第101集 终点\n第一场 码头\n船长：到了。" })).toThrow(/100/);
  });
});
