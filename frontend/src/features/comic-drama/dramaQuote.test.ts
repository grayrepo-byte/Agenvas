import { http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it } from "vitest";
import { quoteDramaProduction } from "@/shared/api/comicDrama";
import { server } from "@/test/server";

const path = "/api/v1/drama-studio/work/production/quote";
const input = {
  expectedVersion: 81,
  expectedProductionVersion: 94,
  visualCapabilityId: "film",
  audioCapabilityId: "speech",
  autoCast: true,
};
function quote(start: number, count: number, remaining: number) {
  return {
    items: Array.from({ length: count }, (_, index) => ({ kind: "VIDEO", targetId: String(index + start) })),
    token: "page-" + start,
    remaining,
    lookOptions: [],
    deferredVideos: 0,
    mock: false,
  };
}

describe("single approval for paged video production", () => {
  beforeEach(() =>
    server.use(http.get("/api/v1/auth/csrf", () => HttpResponse.json({ headerName: "X-XSRF-TOKEN", token: "test" }))),
  );
  it("collects all ordered prices, pins the settings and returns only the final authorization token", async () => {
    const requests: unknown[] = [];
    const progress: number[][] = [];
    const pages = [quote(0, 96, 103), quote(96, 96, 7), quote(192, 7, 0)];
    server.use(
      http.post(path, async ({ request }) => {
        requests.push(await request.json());
        return HttpResponse.json(pages[requests.length - 1]);
      }),
    );
    const result = await quoteDramaProduction("work", input, undefined, (read, total) => progress.push([read, total]));
    expect(result.token).toBe("page-192");
    expect(result.remaining).toBe(0);
    expect(result.items.map(item => item.targetId)).toEqual(Array.from({ length: 199 }, (_, index) => String(index)));
    expect(progress).toEqual([
      [96, 199],
      [192, 199],
    ]);
    expect(requests).toEqual([input, { ...input, afterToken: "page-0" }, { ...input, afterToken: "page-96" }]);
  });
  it("aborts when a user changes the workflow before the following page", async () => {
    let pages = 0;
    const cancel = new AbortController();
    server.use(
      http.post(path, () => {
        pages++;
        return HttpResponse.json(quote(0, 96, 13));
      }),
    );
    await expect(quoteDramaProduction("work", input, cancel.signal, () => cancel.abort())).rejects.toMatchObject({
      name: "AbortError",
    });
    expect(pages).toBe(1);
  });
  it.each([quote(0, 13, 0), quote(96, 10, 0), quote(96, 0, 13), quote(96, 14, -1)])(
    "rejects a repeated, truncated or invalid page",
    async page => {
      let calls = 0;
      server.use(http.post(path, () => HttpResponse.json(++calls === 1 ? quote(0, 96, 13) : page)));
      await expect(quoteDramaProduction("work", input)).rejects.toThrow("生成清单不完整");
      expect(calls).toBe(2);
    },
  );
});
