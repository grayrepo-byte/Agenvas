import { QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createQueryClient } from "@/app/queryClient";
import type { ComicDramaDocument, ComicDramaOperation } from "@/shared/api/comicDrama";
import { server } from "@/test/server";
import { ComicDramaDelivery, useDramaDelivery } from "./ComicDramaDelivery";
import {
  deliveryBasis,
  deliveryEntries,
  deliveryLabel,
  deliveryPending,
  loadDeliverySnapshots,
  readDeliveryArchive,
  readFilmMarkers,
  type DeliveryEntry,
} from "./comicDramaDeliveryStatus";
import { filmChapters, filmTime } from "./filmChapters";
import { downloadSeason } from "./comicDramaDeliveryPackage";
import { newEpisode, newLine, newScene, newShot } from "./comicDramaDraft";
import { EMPTY_EDIT, assembleDramaClips } from "./comicDramaTimeline";

const project = "/api/v1/projects/project";
const operations = "/api/v1/drama-studio/project/operations";
const revision = "/api/v1/drama-studio/project/revisions/3";
const signal = () => new AbortController().signal;
const stamp = "2026-12-10T00:00:00Z";

function episode(id: string) {
  const line = { ...newLine(), text: "到站了", speaker: "小许", audioVersionId: "voice-v1" };
  const scene = { ...newScene("雨夜"), action: "车停下\n车门打开", actionRowsBeforeLines: [1], lines: [line] };
  const shot = {
    ...newShot(scene.id),
    title: "=2+3",
    description: "镜头,向右",
    lineIds: [line.id],
    videoVersionId: "image",
  };
  const item = { ...newEpisode("末班车 " + id), id, scenes: [scene], shots: [shot] };
  return {
    ...item,
    edit: {
      ...EMPTY_EDIT,
      clips: assembleDramaClips(item),
      captions: [{ id: "demo", startMs: 0, endMs: 900, text: "草稿字幕" }],
    },
  };
}

function season(...ids: string[]): ComicDramaDocument {
  return { style: "水彩", narrationVoice: "", episodes: ids.map(episode), chapters: [], references: [] };
}

function receipt(id: string) {
  return {
    id: "export-" + id,
    taskId: id,
    kind: "EXPORT",
    episodeId: id,
    targetId: null,
    basisVersion: 3,
    status: "SUCCEEDED",
    errorCode: null,
    resultAssetId: "asset-" + id,
    resultVersionId: "video-" + id,
    createdAt: stamp,
  } satisfies ComicDramaOperation;
}

function fixtures(document: ComicDramaDocument) {
  const receipts = document.episodes.map(item => receipt(item.id));
  server.use(
    http.get(operations, () => HttpResponse.json(receipts)),
    http.get(revision, () => HttpResponse.json({ version: 3, document })),
    http.get(project + "/usage", () => HttpResponse.json([])),
    http.get(project + "/tasks/:id", ({ params }) =>
      HttpResponse.json({
        status: "SUCCEEDED",
        output: { artifactId: params.id, artifactVersionId: "video-" + params.id },
      }),
    ),
    http.get(project + "/artifacts/:id/versions", ({ params }) =>
      HttpResponse.json({
        items: [
          { id: "latest", content: {} },
          {
            id: "video-" + params.id,
            content: {
              sourceTaskId: params.id,
              assetId: "asset-" + params.id,
              parameters: {
                videoComposition: {
                  durationMs: 5000,
                  shots:
                    params.id === "legacy"
                      ? undefined
                      : [{ videoVersionId: "image", timelineStartMs: 0, durationMs: 5000 }],
                  ...(params.id === "legacy" ? {} : { burnCaptions: params.id === "burned" }),
                  output: { resolution: "1080P" },
                  subtitles: params.id === "silent" ? [] : [{ startMs: 150, endMs: 850, text: "成片原始字幕" }],
                },
              },
            },
          },
        ],
      }),
    ),
    http.get(
      project + "/assets/:id/content",
      ({ params }) => new HttpResponse("MP4 " + params.id, { headers: { "Content-Type": "video/mp4" } }),
    ),
    http.get(
      project + "/assets/:id/thumbnail",
      ({ params }) => new HttpResponse("PNG " + params.id, { headers: { "Content-Type": "image/png" } }),
    ),
  );
  const entries = new Map<string, DeliveryEntry>();
  for (const operation of receipts) entries.set(operation.episodeId, { state: "CURRENT", operation });
  return { projectId: "project", projectName: "雨夜", document, entries, signal: signal(), onProgress: vi.fn() };
}

function captureDisk() {
  // jsdom's TextEncoder and fetch use Node's realm. Match browser instanceof checks inside client-zip.
  vi.stubGlobal("Uint8Array", new TextEncoder().encode().constructor);
  const chunks: Uint8Array[] = [];
  const abort = vi.fn();
  const close = vi.fn();
  const picker = vi.fn(async () => ({
    createWritable: async () =>
      new WritableStream<Uint8Array>({
        write(chunk) {
          chunks.push(Uint8Array.from(chunk));
        },
        abort,
        close,
      }),
  }));
  vi.stubGlobal("showSaveFilePicker", picker);
  return { picker, close, abort, chunks };
}

// Read only the small, stored entries in these fixtures, using the ZIP directory rather than byte substring checks.
function unzip(chunks: Uint8Array[]) {
  const bytes = new Uint8Array(chunks.reduce((sum, chunk) => sum + chunk.length, 0));
  let pointer = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, pointer);
    pointer += chunk.length;
  }
  const view = new DataView(bytes.buffer);
  const short = (offset: number) => view.getUint16(offset, true);
  const int = (offset: number) => view.getUint32(offset, true);
  const text = (offset: number, length: number) => new TextDecoder().decode(bytes.subarray(offset, offset + length));
  const end = bytes.length - 22;
  expect(int(end)).toBe(0x06054b50);
  const files = new Map<string, string>();
  let entry = int(end + 16);
  for (let index = 0; index < short(end + 10); index++) {
    expect(int(entry)).toBe(0x02014b50);
    const local = int(entry + 42);
    expect(int(local)).toBe(0x04034b50);
    const name = text(entry + 46, short(entry + 28));
    const data = local + 30 + short(local + 26) + short(local + 28);
    files.set(name, text(data, int(entry + 20)));
    entry += 46 + short(entry + 28) + short(entry + 30) + short(entry + 32);
  }
  return files;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("episode delivery versions", () => {
  it("walks past newer failures, reuses immutable revisions, and compares only the episode being delivered", async () => {
    const draft = season("a", "b", "c", "d", "e", "f");
    const history = Array.from({ length: 60 }, (_, index) => ({
      ...receipt("a"),
      id: "failed-" + index,
      status: "FAILED",
    }));
    const cursor: string[] = [];
    const read = vi.fn(() => HttpResponse.json({ version: 3, document: draft }));
    server.use(
      http.get(operations, ({ request }) => {
        const params = new URL(request.url).searchParams;
        cursor.push(params.get("kind") + "/" + params.get("beforeOperationId"));
        return HttpResponse.json(
          params.has("beforeOperationId")
            ? [
                receipt("a"),
                receipt("b"),
                { ...receipt("c"), status: "READY" },
                { ...receipt("d"), status: "UNKNOWN" },
                { ...receipt("e"), status: "FAILED" },
              ]
            : history,
        );
      }),
      http.get(revision, read),
    );
    const ids = draft.episodes.map(item => item.id);
    const saved = await loadDeliverySnapshots("project", ids, signal());
    expect(cursor).toEqual(["EXPORT/null", "EXPORT/failed-59"]);
    expect(deliveryPending(saved)).toBe(true);
    draft.episodes[1]!.edit!.captions[0]!.text = "改过";
    draft.budgets = [{ episodeId: "a", currency: "CNY", amount: "100" }];
    const first = draft.episodes[0]!;
    first.shots[0]!.imageVersionId = "unused-alternative";
    first.reviews = [
      {
        id: "note",
        shotId: first.shots[0]!.id,
        kind: "VIDEO",
        decision: "REJECTED",
        versionId: "other",
        reason: "模糊",
        createdAt: stamp,
      },
    ];
    const entries = deliveryEntries(draft, saved);
    expect([...entries.values()].map(item => item.state)).toEqual([
      "CURRENT",
      "OUTDATED",
      "RUNNING",
      "UNKNOWN",
      "FAILED",
      "MISSING",
    ]);
    expect(deliveryLabel(entries.get("a"))).toBe("已导出 v3");
    expect(deliveryLabel(entries.get("b"))).toContain("需重新导出");
    first.shots[0]!.videoVersionId = "replacement";
    expect(deliveryEntries(draft, saved).get("a")?.state).toBe("OUTDATED");
    await loadDeliverySnapshots("project", ids, signal(), saved);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("tracks voice, scene, character, cut and background music without invalidating an unused narration preset", () => {
    const draft = season("a");
    const item = draft.episodes[0]!;
    const basis = () => deliveryBasis(draft, item);
    const initial = basis();
    draft.narrationVoice = "A";
    expect(basis()).toBe(initial);
    const changed = new Set([initial]);
    item.scenes[0]!.lines[0]!.kind = "NARRATION";
    changed.add(basis());
    draft.narrationVoice = "B";
    changed.add(basis());
    item.scenes[0]!.weather = "雪";
    changed.add(basis());
    item.shots[0]!.characterLooks = [{ characterId: "person", characterVersion: 4, lookId: "look" }];
    changed.add(basis());
    item.edit!.clips[0]!.durationMs = 3000;
    changed.add(basis());
    item.edit!.musicVersionId = "track";
    changed.add(basis());
    item.edit!.musicVolume = 0.45;
    changed.add(basis());
    item.edit!.smartMix = true;
    changed.add(basis());
    expect(changed.size).toBe(9);
  });

  it("keeps older formats downloadable but out of the current season package and playlist", async () => {
    const document = season("a", "b");
    fixtures(document);
    const format = { resolution: "1080P", burnCaptions: false } as const;
    server.use(
      http.get(operations, () =>
        HttpResponse.json([
          { ...receipt("a"), exportSettings: format },
          { ...receipt("b"), exportSettings: { ...format, resolution: "720P" } },
        ]),
      ),
    );
    const snapshots = await loadDeliverySnapshots("project", ["a", "b"], signal());
    expect(deliveryEntries(document, snapshots, format).get("a")?.state).toBe("CURRENT");
    expect(deliveryEntries(document, snapshots, format).get("b")).toMatchObject({
      state: "OUTDATED",
      operation: { resultAssetId: "asset-b" },
    });
    expect(deliveryEntries(document, snapshots, { ...format, burnCaptions: true }).get("a")?.state).toBe("OUTDATED");
    expect(deliveryEntries(document, snapshots).get("b")?.state).toBe("CURRENT");
  });

  it("shows only sidecar captions in the native player, retaining SRTs for burned-in exports", async () => {
    fixtures(season("a", "burned", "legacy", "silent"));
    const read = (id: string) => readDeliveryArchive("project", id, "video-" + id, "asset-" + id);
    const sidecar = await read("a");
    expect(sidecar.vtt).toBe("WEBVTT\n\n00:00:00.150 --> 00:00:00.850\n成片原始字幕\n\n");
    expect(sidecar.srt).toContain("00:00:00,150 --> 00:00:00,850");
    for (const id of ["burned", "legacy"]) {
      expect(await read(id)).toMatchObject({ vtt: null, srt: sidecar.srt });
    }
    expect(await read("silent")).toMatchObject({ vtt: null, srt: null, cues: [], shots: [{ versionId: "image" }] });
    expect(await read("burned")).toMatchObject({
      shots: [{ kind: "VIDEO", versionId: "image", startMs: 0, durationMs: 5000 }],
      cues: [{ startMs: 150, endMs: 850, text: "成片原始字幕" }],
    });
    expect((await read("legacy")).shots).toEqual([]);
  });

  it("does not accept mismatched archival metadata, or silently fall back to current captions", async () => {
    fixtures(season("a"));
    await expect(readDeliveryArchive("project", "a", "video-later", "asset-a")).rejects.toThrow();
    await expect(readDeliveryArchive("project", "a", "video-a", "asset-later")).rejects.toThrow();
    server.use(http.get(revision, () => HttpResponse.json({ version: 4, document: season("a") })));
    await expect(loadDeliverySnapshots("project", ["a"], signal())).rejects.toThrow("无法核对成片版本");
  });
});

describe("reviewing an exported episode", () => {
  const video = { videoVersionId: "moving", timelineStartMs: 0, durationMs: 1066 };
  const image = { videoVersionId: "image", timelineStartMs: 1066, durationMs: 2066 };

  it("maps the archived render order back to the cut even if the storyboard has a different order", () => {
    const item = episode("a");
    const shot = { ...newShot(null), title: "空站", videoVersionId: "moving" };
    const reordered = { ...item, shots: [...item.shots, shot] };
    const clips = assembleDramaClips(reordered).reverse();
    const edit = { ...reordered, edit: { ...reordered.edit, clips } };
    const marks = readFilmMarkers([video, image], 3133);
    expect(filmChapters(edit, marks).map(chapter => [chapter.title, chapter.startMs])).toEqual([
      ["空站", 0],
      ["=2+3", 1066],
    ]);
    expect(filmChapters(edit, [...marks].reverse())).toEqual([]);
    expect(filmChapters(edit, marks.slice(1))).toEqual([]);
    expect(readFilmMarkers([{ imageVersionId: "still", timelineStartMs: 0, durationMs: 3133 }], 3133)).toEqual([]);
    expect(filmChapters({ ...edit, shots: item.shots }, marks)).toEqual([]);
    expect(filmTime(103_916)).toBe("01:43");
  });

  it("checks a flagged interval against the archived shot without trusting malformed review data", () => {
    const clean = { ...video, pictureReview: { status: "CLEAR" } };
    const issue = { status: "BLACK", startMs: 100, endMs: 1800 };
    const markers = (review: unknown) => readFilmMarkers([clean, { ...image, pictureReview: review }], 3133);
    expect(markers(issue)[0]?.review?.status).toBe("CLEAR");
    expect(markers(issue)[1]?.review).toEqual(issue);
    for (const invalid of [
      null,
      {},
      { ...issue, startMs: -1 },
      { ...issue, endMs: 2400 },
      { ...issue, status: "other" },
    ]) {
      const checked = markers(invalid);
      expect(checked).toHaveLength(2);
      expect(checked[1]?.review).toBeUndefined();
    }
  });

  it("tolerates frame rounding but skips navigation for corrupt or non-contiguous chapter metadata", () => {
    expect(readFilmMarkers([video, image, { ...image, timelineStartMs: 3133 }], 5200)).toHaveLength(3);
    for (const value of [
      null,
      {},
      [video, null],
      [video, video],
      [video, { ...image, timelineStartMs: 1166 }],
      [video, { ...image, durationMs: 0 }],
      [{ ...video, imageVersionId: "other" }, image],
      [{ ...video, timelineStartMs: 1 }, image],
      [video, { ...image, durationMs: Infinity }],
      [{ ...video, durationMs: 1066.5 }, image],
    ]) {
      expect(readFilmMarkers(value, 3133)).toEqual([]);
    }
    expect(readFilmMarkers([video, image], 5000)).toEqual([]);
    expect(readFilmMarkers([video, image], undefined)).toEqual([]);
  });
});

describe("season package", () => {
  it("streams an actual ZIP with fixed MP4, PNG, archive SRT, interleaved script, safe shot sheet, manifest and costs", async () => {
    const request = fixtures(season("a", "silent"));
    server.use(
      http.get(project + "/usage", () =>
        HttpResponse.json([
          { taskId: "a", entryType: "SETTLEMENT", costStatus: "ESTIMATED", estimatedCost: "3.75", currency: "CNY" },
        ]),
      ),
    );
    const disk = captureDisk();
    expect(await downloadSeason(request)).toEqual(["EP02"]);
    expect(disk.picker).toHaveBeenCalledWith({ suggestedName: "雨夜.zip" });
    expect(disk.close).toHaveBeenCalledOnce();
    const files = unzip(disk.chunks);
    expect(files.size).toBe(11);
    expect(files.get("雨夜/EP01/EP01_v03_1080P.mp4")).toBe("MP4 asset-a");
    expect(files.get("雨夜/EP01/cover.png")).toBe("PNG asset-a");
    expect(files.get("雨夜/EP01/EP01_v03_1080P.srt")).toContain("00:00:00,150 --> 00:00:00,850\n成片原始字幕");
    expect(files.has("雨夜/EP02/EP02_v03_1080P.srt")).toBe(false);
    expect(files.get("雨夜/EP02/EP02_v03_1080P.mp4")).toBe("MP4 asset-silent");
    expect(files.get("雨夜/剧本/EP01.txt")).toContain("车停下\n小许 · 到站了\n车门打开");
    expect(files.get("雨夜/分镜表/EP01.csv")).toContain('"\'=2+3","镜头,向右"');
    expect(files.get("雨夜/交付清单.csv")).toContain("该成片没有已归档的字幕");
    expect(files.get("雨夜/全剧成本报告.csv")).toContain("统计范围");
    expect(files.get("雨夜/全剧成本报告.csv")).toContain('"CNY","","3.75"');
    expect(request.onProgress.mock.calls).toEqual([["EP01"], ["EP02"]]);
  });

  it("retains episode numbers in partial ZIPs, sanitizes path components and never packages stale results", async () => {
    const request = fixtures(season("a", "b", "c"));
    request.projectName = "../雨/夜";
    request.entries.set("a", { state: "OUTDATED", operation: receipt("a") });
    request.entries.set("b", { state: "MISSING" });
    const disk = captureDisk();
    await downloadSeason(request);
    expect(disk.picker).toHaveBeenCalledWith({ suggestedName: "_雨_夜_partial.zip" });
    const files = unzip(disk.chunks);
    expect(files.get("_雨_夜/EP03/EP03_v03_1080P.mp4")).toBe("MP4 asset-c");
    expect(request.onProgress.mock.calls).toEqual([["EP03"]]);
    request.entries.clear();
    await expect(downloadSeason(request)).rejects.toThrow("请先导出最新剪辑");
    expect(disk.picker).toHaveBeenCalledOnce();
  });

  it("aborts the file on private media errors and does not publish a partial result when canceled", async () => {
    const request = fixtures(season("a"));
    const disk = captureDisk();
    server.use(http.get(project + "/assets/asset-a/thumbnail", () => new HttpResponse(null, { status: 401 })));
    await expect(downloadSeason(request)).rejects.toThrow("无法读取归档视频或封面");
    expect(disk.abort).toHaveBeenCalledOnce();
    const controller = new AbortController();
    request.onProgress.mockImplementation(() => controller.abort());
    await expect(downloadSeason({ ...request, signal: controller.signal })).rejects.toMatchObject({
      name: "AbortError",
    });
    expect(disk.close).not.toHaveBeenCalled();
  });
});

function Overview({
  document,
  unsaved = false,
  primary = false,
}: {
  document: ComicDramaDocument;
  unsaved?: boolean;
  primary?: boolean;
}) {
  const delivery = useDramaDelivery("project", document);
  return (
    <ComicDramaDelivery
      projectId="project"
      projectName="测试"
      primary={primary}
      document={document}
      unsaved={unsaved}
      delivery={delivery}
    />
  );
}

describe("delivery controls", () => {
  it("packs the complete season from the final Next position and can retry without another render", async () => {
    const user = userEvent.setup();
    const document = season("a", "b");
    fixtures(document);
    const disk = captureDisk();
    server.use(
      http.get(project + "/assets/asset-b/thumbnail", () => new HttpResponse(null, { status: 401 }), { once: true }),
    );
    render(
      <QueryClientProvider client={createQueryClient()}>
        <Overview document={document} primary />
      </QueryClientProvider>,
    );
    await screen.findByText(/2 集已完成/);
    const download = screen.getByRole("button", { name: "打包整季 ZIP" });
    expect(download).toHaveClass("drama-next");
    await user.click(download);
    expect(await screen.findByRole("alert")).toHaveTextContent("EP02 · 打包失败");
    expect(disk.close).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "重试" }));
    await screen.findByText(/已打包 2 集/);
    expect(disk.close).toHaveBeenCalledOnce();
    expect(disk.picker).toHaveBeenLastCalledWith({ suggestedName: "测试.zip" });
  });

  it("recovers from receipt and packaging failures, makes partial selection explicit and supports Blob downloads", async () => {
    const user = userEvent.setup();
    const document = season("silent");
    fixtures(document);
    document.episodes.push(episode("unreleased"));
    server.use(
      http.get(revision, () => new HttpResponse(null, { status: 401 }), { once: true }),
      http.get(
        project + "/assets/asset-silent/content",
        () => new HttpResponse("sign-in page", { headers: { "Content-Type": "text/html" } }),
        { once: true },
      ),
    );
    vi.stubGlobal("Uint8Array", new TextEncoder().encode().constructor);
    const objectUrl = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:zip");
    const downloads: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      downloads.push(this.download);
    });
    const client = createQueryClient();
    const view = (unsaved: boolean) => (
      <QueryClientProvider client={client}>
        <Overview document={document} unsaved={unsaved} />
      </QueryClientProvider>
    );
    const { rerender } = render(view(true));
    await user.click(await screen.findByRole("button", { name: "重试读取" }));
    expect(await screen.findByRole("button", { name: "仅打包已就绪的 1 集" })).toBeDisabled();
    rerender(view(false));
    await user.click(screen.getByRole("button", { name: "仅打包已就绪的 1 集" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("EP01 · 打包失败");
    expect(downloads).toEqual([]);
    await user.click(screen.getByRole("button", { name: "重试" }));
    expect(await screen.findByText(/已打包 1 集/)).toHaveTextContent("没有归档字幕");
    expect(downloads).toEqual(["测试_partial.zip"]);
    expect(objectUrl.mock.calls[0]![0]).toMatchObject({ type: "application/zip" });
  });

  it("lets the user cancel an in-flight task metadata request and disables the button after a draft change", async () => {
    const user = userEvent.setup();
    const document = season("a");
    fixtures(document);
    const disk = captureDisk();
    server.use(
      http.get(project + "/tasks/a", async ({ request }) => {
        await new Promise<void>(resolve => request.signal.addEventListener("abort", () => resolve(), { once: true }));
        return HttpResponse.error();
      }),
    );
    const client = createQueryClient();
    const view = (document: ComicDramaDocument) => (
      <QueryClientProvider client={client}>
        <Overview document={document} />
      </QueryClientProvider>
    );
    const { rerender } = render(view(document));
    await user.click(await screen.findByRole("button", { name: "打包整季 ZIP" }));
    await screen.findByText(/正在打包 EP01/);
    await user.click(screen.getByRole("button", { name: "取消" }));
    expect(await screen.findByText("已取消打包")).toBeVisible();
    expect(disk.close).not.toHaveBeenCalled();
    rerender(view({ ...document, style: "黑白" }));
    expect(screen.getByRole("button", { name: "打包整季 ZIP" })).toBeDisabled();
    expect(screen.getByText("请先导出最新剪辑")).toBeVisible();
  });
});
