import { useState } from "react";
import { QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it, vi } from "vitest";
import { createQueryClient } from "@/app/queryClient";
import { COMIC_DRAMA_OPERATION_PAGE_SIZE, type ComicDramaOperation } from "@/shared/api/comicDrama";
import { createClientId } from "@/shared/lib/clientId";
import { selectValue } from "@/test/controls";
import { server } from "@/test/server";
import { ALL_SHOTS, ComicDramaShots } from "./ComicDramaShots";
import { ComicDramaTextCandidates } from "./ComicDramaTextCandidates";
import { newEpisode, newLine, newScene, newShot } from "./comicDramaDraft";
import { mediaHistoryKey, useMediaHistory } from "./comicDramaOperationHistory";

const PROJECT = "/api/v1/projects/history";
const ADDRESS = `${PROJECT}/comic-drama`;
const line = { ...newLine(), text: "等你。" };
const scene = { ...newScene("车站"), lines: [line] };
const otherScene = newScene("站外");
const waiting = { ...newShot(scene.id), title: "等待" };
const speaking = { ...newShot(scene.id), title: "对白", lineIds: [line.id] };
const reaction = { ...newShot(otherScene.id), title: "回眸", lineIds: [line.id] };
const complete = { ...newShot(otherScene.id), title: "出发" };
const episode = { ...newEpisode(), scenes: [scene, otherScene], shots: [waiting, speaking, reaction, complete] };
const document = { chapters: [], episodes: [episode], style: "", narrationVoice: "", references: [] };

function operation(
  kind: ComicDramaOperation["kind"],
  targetId: string | null,
  status: ComicDramaOperation["status"] = "SUCCEEDED",
): ComicDramaOperation {
  return {
    id: createClientId(),
    kind,
    episodeId: episode.id,
    targetId,
    status,
    taskId: createClientId(),
    basisVersion: 1,
    resultVersionId: null,
    resultAssetId: null,
    errorCode: null,
    createdAt: "2026-12-12T00:00:00Z",
  };
}

function Shots() {
  const [filters, setFilters] = useState(ALL_SHOTS);
  return (
    <ComicDramaShots
      projectId="history"
      episode={episode}
      references={[]}
      style=""
      filters={filters}
      savedVersion={1}
      unsaved={false}
      onFilter={setFilters}
      onShot={vi.fn()}
      onUpdate={vi.fn()}
      onPick={vi.fn()}
      onImported={vi.fn()}
      onOpenEdit={vi.fn()}
      renderMedia={() => null}
      resolve={() => undefined}
    />
  );
}

describe("Comic drama operation history", () => {
  it("reads older tasks only on demand, retries the interrupted page and matches all shots sharing the line", async () => {
    const user = userEvent.setup();
    const page = Array.from({ length: COMIC_DRAMA_OPERATION_PAGE_SIZE }, () => operation("KEYFRAME", complete.id));
    page[0] = operation("VIDEO", waiting.id, "FAILED");
    const older = [
      operation("DUBBING", line.id, "FAILED"),
      operation("VIDEO", waiting.id, "UNKNOWN"),
      operation("KEYFRAME", complete.id, "FAILED"),
    ];
    const cursors: (string | null)[] = [];
    server.use(
      http.get(`${PROJECT}/characters`, () => HttpResponse.json({ characters: [] })),
      http.get(`${ADDRESS}/operations`, ({ request }) => {
        const params = new URL(request.url).searchParams;
        if (params.get("episodeId") !== episode.id) return HttpResponse.json([]);
        const cursor = params.get("beforeOperationId");
        cursors.push(cursor);
        if (!cursor) return HttpResponse.json(page);
        return cursors.length === 2 ? HttpResponse.error() : HttpResponse.json(older);
      }),
    );
    render(
      <QueryClientProvider client={createQueryClient()}>
        <Shots />
      </QueryClientProvider>,
    );
    const board = within(screen.getByRole("region", { name: "分镜" }));
    const filter = board.getByRole("combobox", { name: "筛选镜头" });
    await selectValue(filter, "UNSELECTED");
    expect(cursors).toEqual([]);
    await selectValue(filter, "FAILED");
    const retry = await board.findByRole("button", { name: "重试读取" });
    expect(board.getByRole("button", { name: "1. 等待" })).toBeVisible();
    await user.click(retry);
    expect(await board.findByRole("button", { name: "2. 对白" })).toBeVisible();
    expect(board.getByRole("button", { name: "3. 回眸" })).toBeVisible();
    expect(board.queryByRole("button", { name: "4. 出发" })).toBeNull();
    await selectValue(board.getByRole("combobox", { name: "场次" }), otherScene.id);
    expect(board.queryByRole("button", { name: "2. 对白" })).toBeNull();
    expect(board.getByRole("button", { name: "3. 回眸" })).toBeVisible();
    expect(screen.getByText("配音 · 失败")).toBeVisible();
    await selectValue(board.getByRole("combobox", { name: "场次" }), "");
    await selectValue(filter, "UNKNOWN");
    expect(board.getByRole("button", { name: "1. 等待" })).toBeVisible();
    expect(board.queryByRole("button", { name: "2. 对白" })).toBeNull();
    expect(screen.getByText("视频 · 结果未知")).toBeVisible();
    expect(cursors).toEqual([null, page.at(-1)?.id, page.at(-1)?.id]);
  });

  it("shares one backfill between consumers and stops requesting old pages after switching episodes", async () => {
    const client = createQueryClient();
    const otherId = createClientId();
    const reads: string[] = [];
    let resume!: () => void;
    const paused = new Promise<void>(resolve => {
      resume = resolve;
    });
    const page = () => Array.from({ length: COMIC_DRAMA_OPERATION_PAGE_SIZE }, () => operation("VIDEO", waiting.id));
    server.use(
      http.get(`${ADDRESS}/operations`, async ({ request }) => {
        const params = new URL(request.url).searchParams;
        const id = params.get("episodeId")!;
        reads.push(id);
        if (id === otherId) return HttpResponse.json([]);
        if (params.has("beforeOperationId")) await paused;
        return HttpResponse.json(page());
      }),
    );
    function History({ id }: { id: string }) {
      const shots = useMediaHistory("history", id, { loadAll: true });
      const quickSelect = useMediaHistory("history", id, { loadAll: true, poll: true });
      return (
        <span>
          {shots.data?.pages.flat().length} / {quickSelect.data?.pages.flat().length}
        </span>
      );
    }
    const view = (id: string) => (
      <QueryClientProvider client={client}>
        <History id={id} />
      </QueryClientProvider>
    );
    const display = render(view(episode.id));
    await waitFor(() => expect(reads).toEqual([episode.id, episode.id]));
    display.rerender(view(otherId));
    await screen.findByText("0 / 0");
    await act(async () => resume());
    await waitFor(() => expect(client.isFetching({ queryKey: mediaHistoryKey("history", episode.id) })).toBe(0));
    expect(reads).toEqual([episode.id, episode.id, otherId]);
    expect(screen.getByText("0 / 0")).toBeVisible();
  });

  it("reveals all 12-item batches before requesting the next cursor and opens an earlier script candidate after retry", async () => {
    const user = userEvent.setup();
    const page = Array.from({ length: COMIC_DRAMA_OPERATION_PAGE_SIZE }, (_, index) => ({
      ...operation("SCRIPT", null),
      basisVersion: COMIC_DRAMA_OPERATION_PAGE_SIZE + 1 - index,
    }));
    const earlier = operation("SCRIPT", line.id);
    const cursors: (string | null)[] = [];
    const onAdopt = vi.fn();
    server.use(
      http.get(`${ADDRESS}/operations`, ({ request }) => {
        const params = new URL(request.url).searchParams;
        if (params.get("kind") !== "SCRIPT" || params.get("episodeId") !== episode.id) return HttpResponse.json([]);
        const cursor = params.get("beforeOperationId");
        cursors.push(cursor);
        if (!cursor) return HttpResponse.json(page);
        return cursors.length === 2 ? HttpResponse.error() : HttpResponse.json([earlier]);
      }),
      http.get(`${ADDRESS}/proposals/${earlier.id}`, () =>
        HttpResponse.json({ operation: earlier, text: JSON.stringify({ line: { text: "我在这里等你。" } }) }),
      ),
    );
    render(
      <QueryClientProvider client={createQueryClient()}>
        <ComicDramaTextCandidates
          projectId="history"
          workspace={{ version: 1, document }}
          document={document}
          episode={episode}
          section="script"
          sceneId={scene.id}
          chapterProgress={new Map()}
          disabled={false}
          onAdopt={onAdopt}
          onShotsApplied={vi.fn()}
          resolve={() => undefined}
        />
      </QueryClientProvider>,
    );
    const more = await screen.findByRole("button", { name: "查看更早候选" });
    for (const count of [12, 24, 36, 48, 60]) {
      expect(screen.getAllByRole("button", { name: /^基于版本/ })).toHaveLength(count);
      expect(cursors).toEqual([null]);
      await user.click(more);
    }
    await user.click(await screen.findByRole("button", { name: "重试读取" }));
    await user.click(await screen.findByRole("button", { name: /^基于版本 1 ·/ }));
    expect(await screen.findByText("我在这里等你。")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "查看更早候选" })).toBeNull();
    expect(cursors).toEqual([null, page.at(-1)?.id, page.at(-1)?.id]);
    expect(onAdopt).not.toHaveBeenCalled();
  });
});
