import { useState } from "react";
import { QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { createQueryClient } from "@/app/queryClient";
import {
  COMIC_DRAMA_OPERATION_PAGE_SIZE,
  type ComicDramaDocument,
  type ComicDramaOperation,
  type ComicDramaQuotedMedia,
} from "@/shared/api/comicDrama";
import type { components } from "@/shared/api/schema";
import { selectValue } from "@/test/controls";
import { server } from "@/test/server";
import { ComicDramaBudgetWarning, ComicDramaCosts } from "./ComicDramaCostCenter";
import {
  budgetStatus,
  costLabel,
  costReportCsv,
  csvCell,
  dramaCosts,
  loadDramaCosts,
  useDramaCosts,
} from "./comicDramaCosts";
import { newEpisode, newLine, newScene, newShot } from "./comicDramaDraft";
import { ComicDramaReadOnly } from "./comicDramaReadOnly";

type Usage = components["schemas"]["UsageEntry"];
const PROJECT = "/api/v1/projects/project";
const RECEIPTS = "/api/v1/drama-studio/project/operations";
const USAGE = PROJECT + "/usage";
const line = newLine();
const scene = { ...newScene("车站"), lines: [line] };
const shot = { ...newShot(scene.id), title: "进站", lineIds: [line.id] };
const second = { ...newShot(scene.id), title: "上车", lineIds: [line.id] };
const first = newEpisode("引子");
const next = { ...newEpisode("末班车"), scenes: [scene], shots: [shot, second] };
const draft: ComicDramaDocument = {
  style: "",
  narrationVoice: "",
  chapters: [],
  references: [],
  episodes: [first, next],
};
const date = "2026-10-21T00:00:00Z";
const budget = { episodeId: null, currency: "CNY", amount: "10" };
const quote: ComicDramaQuotedMedia["details"] = {
  title: "站台",
  prompt: "",
  capabilityId: "cap",
  capabilityVersion: 1,
  connectionVersion: 1,
  inputVersionIds: [],
  durationSeconds: null,
  estimatedCost: 2,
  currency: "CNY",
  priceUnknown: false,
};

function op(taskId: string, overrides: Partial<ComicDramaOperation> = {}): ComicDramaOperation {
  return {
    id: "receipt-" + taskId,
    taskId,
    kind: "KEYFRAME",
    episodeId: next.id,
    targetId: shot.id,
    basisVersion: 1,
    status: "SUCCEEDED",
    errorCode: null,
    resultVersionId: null,
    resultAssetId: null,
    createdAt: date,
    ...overrides,
  };
}

function charge(taskId: string, estimatedCost: string | null, overrides: Partial<Usage> = {}): Usage {
  return {
    id: "charge-" + taskId,
    taskId,
    operationKey: "private-" + taskId,
    entryType: "SETTLEMENT",
    runId: null,
    quantity: {
      imageCount: 1,
      videoCount: 0,
      videoSeconds: "0",
      llmRequestCount: 0,
      inputTokens: null,
      outputTokens: null,
    },
    costStatus: estimatedCost === null ? "UNKNOWN" : "ESTIMATED",
    costSource: "ADMIN_CONFIGURED",
    currency: "CNY",
    estimatedCost,
    actualCost: null,
    providerConfigVersion: 1,
    workflowVersion: null,
    modelId: null,
    createdAt: date,
    ...overrides,
  };
}

describe("Comic drama production cost attribution", () => {
  it("counts one charge per task, prioritizes settlements, separates currencies and excludes other project activity", () => {
    const report = dramaCosts(
      draft,
      [
        op("redo", { modelId: "pinned" }),
        op("unsettled", { kind: "VIDEO", status: "UNKNOWN" }),
        op("cancel", { targetId: second.id, status: "CANCELED" }),
        op("base", { id: "another receipt" }),
        op("base"),
      ],
      [
        charge("unrelated", "999"),
        charge("other", "100", { taskId: null }),
        charge("cancel", "88", { entryType: "RELEASE" }),
        charge("base", "999999999999.999999", { modelId: "provider" }),
        charge("cancel", "88", { entryType: "RESERVATION" }),
        charge("base", "77", { entryType: "RESERVATION" }),
        charge("redo", "5", { entryType: "RESERVATION" }),
        charge("redo", "4", { costStatus: "KNOWN", actualCost: "0.000001" }),
        charge("unsettled", "3.1234", { entryType: "RESERVATION", currency: "USD" }),
      ],
    );
    expect(report.total).toMatchObject({ tasks: 4, released: 1, reworks: 1, uncertain: 1, unknown: 0 });
    expect(report.total.amounts.get("CNY")).toEqual({ actual: 1n, estimated: 999999999999999999n, rework: 1n });
    expect(report.total.amounts.get("USD")).toEqual({ reserved: 3123400n });
    expect(costLabel(report.total)).toBe("1000000000000 CNY + 3.1234 USD");
    expect(report.models.get("model/provider")?.tasks).toBe(1);
    expect(report.models.get("model/pinned")?.amounts.get("CNY")?.rework).toBe(1n);
    expect(costLabel(report.shots.get(next.id)?.get(second.id))).toBe("0");
    expect(costLabel(report.episodes.get(first.id))).toBe("—");
  });

  it("maps moved shots and shared dialogue to the first edit placement, retaining removed and non-episode work", () => {
    const split = {
      ...next,
      edit: {
        clips: [
          {
            shotId: second.id,
            kind: "VIDEO" as const,
            versionId: "image",
            startMs: 0,
            durationMs: 4000,
            keepAudio: false,
          },
        ],
        musicVersionId: null,
        musicVolume: 0.5,
        captions: [],
      },
    };
    const report = dramaCosts(
      { ...draft, episodes: [first, split] },
      [
        op("after"),
        op("before", { episodeId: first.id }),
        op("spoken", { kind: "DUBBING", episodeId: first.id, targetId: line.id }),
        op("gone", { episodeId: "removed", targetId: "gone" }),
        op("deleted", { targetId: "missing" }),
        op("outline", { kind: "OUTLINE", episodeId: null, targetId: null }),
      ],
      ["after", "before", "spoken", "gone", "deleted", "outline"].map((id, i) => charge(id, String(i + 1))),
    );
    expect(report.total.tasks).toBe(6);
    expect(report.episodes.get(first.id)?.tasks).toBe(0);
    expect(report.episodes.get(next.id)).toMatchObject({ tasks: 4, reworks: 1 });
    const shots = report.shots.get(next.id)!;
    expect(shots.get(shot.id)?.amounts.get("CNY")).toEqual({ estimated: 3000000n, rework: 1000000n });
    expect(costLabel(shots.get(second.id))).toBe("3 CNY");
    expect(costLabel(shots.get("general"))).toBe("5 CNY");
    expect(costLabel(report.episodes.get("removed"))).toBe("4 CNY");
    expect(costLabel(report.episodes.get("general"))).toBe("6 CNY");
    expect(costLabel(report.total)).toBe("21 CNY");
  });

  it("never treats missing, malformed or unpriced costs as zero and exports safe, separate report lines", () => {
    const report = dramaCosts(
      { ...draft, budgets: [budget] },
      [op("missing"), op("bad"), op("unknown"), op("local", { kind: "EXPORT", targetId: null }), op("paid")],
      [
        charge("bad", "1e2"),
        charge("unknown", null, { modelId: "\u200B=untrusted" }),
        charge("local", "0.000000", {
          currency: null,
          actualCost: "0.000000",
          costSource: "LOCAL_NO_COST",
          costStatus: "KNOWN",
        }),
        charge("paid", "1.2", { workflowVersion: "provider:" + "a".repeat(64) }),
      ],
    );
    expect(report.total).toMatchObject({ local: 1, unknown: 3, reworkUnknown: 3 });
    expect(costLabel(report.total)).toBe("1.2 CNY · 3 项费用未知");
    expect(budgetStatus(report, budget)).toMatchObject({ state: "incomplete", unknown: 3 });
    expect(costLabel(report.models.get("model/\u200B=untrusted"))).toBe("1 项费用未知");
    const csv = costReportCsv(report);
    expect(csv.startsWith("\uFEFF")).toBe(true);
    expect(csv).toContain('"1.2","","10"\r\n');
    expect(csv).toContain("provider · aaaaaaaa");
    expect(csv).toContain("'\u200B=untrusted");
    expect(csv).not.toContain("private-");
    expect(csv).not.toContain(shot.id);
    expect(csvCell('  ＠foo,"line"\nbar')).toBe('"\'  ＠foo,""line"" bar"');
  });

  it("compares the correct scope and currency at exact thresholds, without committing projected spend", () => {
    const report = dramaCosts(
      draft,
      [op("base"), op("prior", { episodeId: first.id, targetId: null, kind: "SCRIPT" })],
      [charge("base", "6"), charge("prior", "2", { entryType: "RESERVATION" })],
    );
    const current = { ...budget, episodeId: next.id };
    expect(budgetStatus(report, current, [{ ...quote, currency: "USD" }])).toMatchObject({
      used: 6000000n,
      state: "ok",
    });
    expect(budgetStatus(report, current, [quote])).toMatchObject({ used: 8000000n, state: "near" });
    expect(budgetStatus(report, budget, [quote])).toMatchObject({ used: 10000000n, state: "reached" });
    expect(
      budgetStatus(report, budget, [quote, { ...quote, estimatedCost: 0.000001 }, { ...quote, priceUnknown: true }]),
    ).toMatchObject({ used: 10000001n, state: "exceeded", unknown: 1 });
    expect(budgetStatus(report, budget)).toMatchObject({ used: 8000000n, state: "near" });
  });
});

describe("Comic drama cost centre", () => {
  it("joins all project receipt pages to a single ledger read and detects broken cursors and cancellation", async () => {
    const page = Array.from({ length: COMIC_DRAMA_OPERATION_PAGE_SIZE }, (_, i) => op(String(i)));
    const cursors: (string | null)[] = [];
    let ledgerReads = 0;
    server.use(
      http.get(RECEIPTS, ({ request }) => {
        const params = new URL(request.url).searchParams;
        const cursor = params.get("beforeOperationId");
        cursors.push(cursor);
        return HttpResponse.json(cursor ? [op("earlier")] : page);
      }),
      http.get(USAGE, () => {
        ledgerReads++;
        return HttpResponse.json([charge("earlier", "10")]);
      }),
    );
    const report = await loadDramaCosts("project", draft);
    expect(report.total.tasks).toBe(COMIC_DRAMA_OPERATION_PAGE_SIZE + 1);
    expect(report.total.amounts.get("CNY")).toEqual({ estimated: 10000000n });
    expect(cursors).toEqual([null, page.at(-1)?.id]);
    server.use(http.get(RECEIPTS, () => HttpResponse.json(page)));
    await expect(loadDramaCosts("project", draft)).rejects.toThrow("无法核对");
    await expect(loadDramaCosts("project", draft, AbortSignal.abort())).rejects.toMatchObject({ name: "AbortError" });
    expect(ledgerReads).toBe(1);
  });

  it("edits budget rules in the draft, filters shots and models and recovers a failed ledger read", async () => {
    let reads = 0;
    server.use(
      http.get(RECEIPTS, () => HttpResponse.json([op("base", { modelId: "image-3" })])),
      http.get(USAGE, () => (++reads === 1 ? HttpResponse.error() : HttpResponse.json([charge("base", "8")]))),
    );
    function Workbench() {
      const [document, setDocument] = useState(draft);
      const query = useDramaCosts("project", document);
      return <ComicDramaCosts query={query} document={document} onUpdate={setDocument} />;
    }
    render(
      <QueryClientProvider client={createQueryClient()}>
        <Workbench />
      </QueryClientProvider>,
    );
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "重试读取" }));
    const breakdown = await screen.findByRole("combobox", { name: "费用明细" });
    expect(screen.getByRole("table")).toHaveTextContent("2. 末班车");
    await selectValue(breakdown, "shots");
    await selectValue(screen.getByRole("combobox", { name: "查看该集镜头费用" }), next.id);
    expect(within(screen.getByRole("table")).getByText("1. 进站")).toBeVisible();
    await selectValue(breakdown, "models");
    expect(screen.getByRole("table")).toHaveTextContent("image-3");
    await selectValue(screen.getByRole("combobox", { name: "预算范围" }), next.id);
    const amount = screen.getByRole("textbox", { name: "预算金额" });
    await user.type(amount, "8.1234567");
    expect(screen.getByRole("button", { name: "设置预算" })).toBeDisabled();
    await user.clear(amount);
    await user.type(amount, "10");
    await user.click(screen.getByRole("button", { name: "设置预算" }));
    expect(screen.getByText("接近预算")).toBeVisible();
    await user.clear(amount);
    await user.type(amount, "7");
    await user.click(screen.getByRole("button", { name: "更新预算" }));
    expect(screen.getByText("预计超支")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "移除2. 末班车的 CNY 预算" }));
    expect(screen.queryByText("预计超支")).toBeNull();
    expect(reads).toBe(2);
  });

  it("limits quote warnings to applicable budgets, and hides editing controls for read-only projects", async () => {
    let reads = 0;
    server.use(
      http.get(RECEIPTS, () => {
        reads++;
        return HttpResponse.json([op("base")]);
      }),
      http.get(USAGE, () => HttpResponse.json([charge("base", "8")])),
    );
    const document = { ...draft, budgets: [{ ...budget, episodeId: next.id }] };
    const client = createQueryClient();
    const preview = (episodeId: string) => (
      <QueryClientProvider client={client}>
        <ComicDramaBudgetWarning projectId="project" document={document} episodeId={episodeId} details={[quote]} />
      </QueryClientProvider>
    );
    const { rerender } = render(preview(first.id));
    expect(reads).toBe(0);
    rerender(preview(next.id));
    expect(await screen.findByText("已达预算")).toBeVisible();
    expect(screen.getByText("10 / 10 CNY")).toBeVisible();
    function ReadOnly() {
      const query = useDramaCosts("project", document);
      return (
        <ComicDramaReadOnly value={true}>
          <ComicDramaCosts
            query={query}
            document={document}
            onUpdate={() => {
              throw new Error("read only");
            }}
          />
        </ComicDramaReadOnly>
      );
    }
    rerender(
      <QueryClientProvider client={client}>
        <ReadOnly />
      </QueryClientProvider>,
    );
    expect(await screen.findByText("8 / 10 CNY")).toBeVisible();
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryByRole("button", { name: /移除/ })).toBeNull();
  });
});
