import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import { HttpResponse, http } from "msw";
import type { PropsWithChildren } from "react";
import { describe, expect, it } from "vitest";
import type { DramaMediaIndex } from "@/shared/api/comicDrama";
import { server } from "@/test/server";
import { readMediaIndex, useMediaIndex } from "./dramaMediaIndex";

const path = "/api/v1/drama-studio/work/production/media-index";
function jobs(from: number, to: number, finished = 0): DramaMediaIndex["items"] {
  return Array.from({ length: to - from }, (_, i) => {
    const n = i + from;
    return {
      episodeId: "ep" + Math.floor(n / 60),
      targetId: "shot" + n,
      kind: "VIDEO",
      operationId: n <= finished ? "op" + n : null,
      resultVersionId: n < finished ? "v" + n : null,
      problem: null,
    };
  });
}
function setup() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const controller = new AbortController();
  const wrapper = ({ children }: PropsWithChildren) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return { client, controller, wrapper };
}

describe("approved series progress", () => {
  it("keeps a complete 60-shot episode across execution pages and fetches only new sealed results on reconnect", async () => {
    const requests: string[] = [];
    const { wrapper } = setup();
    server.use(
      http.get(path, ({ request }) => {
        const query = new URL(request.url).searchParams;
        requests.push(query.toString());
        const has = query.has("settledFrom");
        return HttpResponse.json({
          runVersion: 17,
          settled: has ? 192 : 0,
          items: has ? jobs(0, 192, 192) : jobs(0, 240, 83),
        });
      }),
    );
    const view = (offset: number, done: number) => ({
      mediaRunVersion: 17,
      mediaOffset: offset,
      total: 240,
      mediaProgress: jobs(offset, Math.min(240, offset + 96), done),
    });
    const { result, rerender } = renderHook(props => useMediaIndex("work", props), {
      wrapper,
      initialProps: view(0, 88),
    });
    await waitFor(() => expect(result.current.batch).toHaveLength(240));
    expect(result.current.batch.filter(t => t.episodeId === "ep1")).toHaveLength(60);
    expect(result.current.batch.filter(t => t.resultVersionId)).toHaveLength(88);
    rerender(view(0, 93));
    expect(result.current.batch.filter(t => t.resultVersionId)).toHaveLength(93);
    rerender(view(192, 200));
    await waitFor(() => expect(result.current.batch.filter(t => t.resultVersionId)).toHaveLength(200));
    expect(result.current.batch[95]?.resultVersionId).toBe("v95");
    expect(result.current.batch[192]?.resultVersionId).toBe("v192");
    expect(requests).toEqual(["runVersion=17", "runVersion=17&settledFrom=0"]);
  });

  it("rejects missing, misaddressed and stale receipts and never caches them across authorizations", async () => {
    const { client, controller } = setup();
    const read = (offset: number, run = 7) => readMediaIndex(client, "work", run, offset, 120, controller.signal);
    let items = jobs(0, 120);
    server.use(
      http.get(path, () => HttpResponse.json({ runVersion: 7, settled: items.length === 120 ? 0 : 96, items })),
    );
    const initial = await read(0);
    items = jobs(0, 94, 94);
    await expect(read(96)).rejects.toThrow();
    items = jobs(0, 96, 92);
    await expect(read(96)).rejects.toThrow();
    items = jobs(0, 96, 96).reverse();
    await expect(read(96)).rejects.toThrow();
    await expect(read(0, 8)).rejects.toThrow();
    items.reverse();
    expect((await read(96)).items[95]?.resultVersionId).toBe("v95");
    expect(initial.items[95]?.resultVersionId).toBeNull();
  });
});
