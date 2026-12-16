import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { createQueryClient } from "@/app/queryClient";
import { createClientId } from "@/shared/lib/clientId";
import { server } from "@/test/server";
import { newEpisode, newShot } from "./comicDramaDraft";
import { EMPTY_EDIT } from "./comicDramaTimeline";
import { episodeCover, readDramaResources } from "./dramaResources";

const project = "series";

describe("pinned series resources", () => {
  it("uses the opening clip and falls back to a picture or a video poster before assembly", () => {
    const blank = newEpisode("月下");
    expect(episodeCover(blank)).toBeNull();
    const video = { ...newShot(null), videoVersionId: "recording" };
    const still = { ...newShot(null), imageVersionId: "still" };
    const opening = {
      shotId: video.id,
      kind: "VIDEO" as const,
      versionId: "recording",
      startMs: 0,
      durationMs: 3000,
      keepAudio: false,
    };
    expect(episodeCover({ ...blank, shots: [video] })).toBe("recording");
    expect(episodeCover({ ...blank, shots: [still] })).toBe("still");
    expect(episodeCover({ ...blank, shots: [still, video] })).toBe("recording");
    expect(episodeCover({ ...blank, shots: [still, video], edit: { ...EMPTY_EDIT, clips: [opening] } })).toBe(
      "recording",
    );
  });

  it("reads at most 100 exact inputs per request, only requesting new versions during a batch", async () => {
    const queries: string[][] = [];
    const client = createQueryClient();
    const ids = Array.from({ length: 205 }, createClientId);
    const controller = new AbortController();
    server.use(
      http.get("/api/v1/projects/:id/resources", ({ request, params }) => {
        const query = new URL(request.url).searchParams;
        const versions = query.get("versionIds")?.split(",") ?? [];
        expect(query.get("limit")).toBe("100");
        expect(query.has("cursor")).toBe(false);
        queries.push(versions);
        return HttpResponse.json({
          items: [
            ...versions.map(versionId => ({ versionId, projectId: params.id })),
            { versionId: "not-requested", projectId: params.id },
          ],
          nextCursor: null,
        });
      }),
    );
    const read = (inputs: string[], checkpoint?: number, scope = project) =>
      readDramaResources(client, scope, inputs, checkpoint, controller.signal);
    const initial = await read([...ids, ...ids], 12);
    expect(Object.keys(initial)).toEqual(ids);
    expect(queries.map(items => items.length)).toEqual([100, 100, 5]);
    expect(queries.flat()).toEqual(ids);
    const update = createClientId();
    expect(Object.keys(await read([...ids, update], 12))).toEqual([...ids, update]);
    expect(queries.at(-1)).toEqual([update]);
    await read(ids.slice(0, 3), 13);
    await read(ids.slice(0, 4), 12, "other-project");
    await read(ids.slice(0, 5));
    expect(queries.map(items => items.length)).toEqual([100, 100, 5, 1, 3, 4, 5]);
    controller.abort();
    await expect(read(ids)).rejects.toMatchObject({ name: "AbortError" });
    client.clear();
  });
});
