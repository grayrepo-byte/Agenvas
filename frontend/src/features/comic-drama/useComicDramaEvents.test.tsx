import { QueryClientProvider, QueryObserver } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import type { PropsWithChildren } from "react";
import { http, HttpResponse } from "msw";
import { assert, afterEach, describe, expect, it, vi } from "vitest";
import { createQueryClient } from "@/app/queryClient";
import { server } from "@/test/server";
import { useComicDramaEvents } from "./useComicDramaEvents";

const id = "series-id";

class Stream extends EventTarget {
  static connections: Stream[] = [];
  readonly close = vi.fn();
  constructor(readonly url: string) {
    super();
    Stream.connections.push(this);
  }
  send(seq: number, type: string, version: number) {
    this.dispatchEvent(
      new MessageEvent(type, {
        lastEventId: String(seq),
        data: JSON.stringify({
          projectId: id,
          seq,
          type,
          schemaVersion: 1,
          eventId: String(seq),
          aggregateId: id,
          aggregateVersion: version,
          payload: {},
          occurredAt: "2026-10-12T00:00:00Z",
        }),
      }),
    );
  }
}

function setup() {
  vi.stubGlobal("EventSource", Stream);
  let cursor = 4;
  const snapshot = vi.fn(() => HttpResponse.json({ eventSeq: cursor }));
  server.use(http.get(`/api/v1/drama-studio/${id}/info`, snapshot));
  const client = createQueryClient();
  const invalidations = vi.spyOn(client, "invalidateQueries");
  const wrapper = ({ children }: PropsWithChildren) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const hook = renderHook(() => useComicDramaEvents(id, true), { wrapper });
  return {
    snapshot,
    invalidations,
    client,
    hook,
    at: (seq: number) => {
      cursor = seq;
    },
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  Stream.connections = [];
});

describe("series events", () => {
  it("separates progress and document revisions sharing an aggregate id and ignores replayed events", async () => {
    const { invalidations, hook } = setup();
    await waitFor(() => expect(Stream.connections).toHaveLength(1));
    const stream = Stream.connections[0];
    assert.isDefined(stream);
    expect(stream.url).toBe(`/api/v1/projects/${id}/events?after=4`);
    invalidations.mockClear();
    stream.send(5, "comic_drama.production", 18);
    stream.send(6, "comic_drama.changed", 3);
    stream.send(6, "comic_drama.changed", 3);
    stream.send(7, "comic_drama.production", 17);
    stream.send(8, "task.status.changed", 1);
    expect(invalidations.mock.calls.map(([filters]) => filters?.queryKey)).toEqual([
      ["comic-drama-production", id],
      ["comic-drama", id],
      ["comic-drama-operations", id],
    ]);
    hook.unmount();
    stream.send(9, "comic_drama.changed", 4);
    expect(stream.close).toHaveBeenCalledOnce();
    expect(invalidations).toHaveBeenCalledTimes(3);
  });
  it("finishes a large in-flight read and folds a burst of saves into one final refresh", async () => {
    const { client, hook } = setup();
    await waitFor(() => expect(Stream.connections).toHaveLength(1));
    const stream = Stream.connections[0];
    assert.isDefined(stream);
    const queryKey = ["comic-drama", id];
    const canceled = vi.fn();
    let finish: (value: number) => void;
    const loading = new Promise<number>(resolve => {
      finish = resolve;
    });
    let calls = 0;
    client.setQueryData(queryKey, 1);
    const observer = new QueryObserver(client, {
      queryKey,
      queryFn: ({ signal }) => {
        signal.addEventListener("abort", canceled);
        return ++calls === 1 ? loading : Promise.resolve(20);
      },
    });
    const stop = observer.subscribe(() => {});
    for (let n = 5; n <= 23; n++) stream.send(n, "comic_drama.changed", n - 3);
    expect(calls).toBe(1);
    finish!(2);
    await waitFor(() => expect(client.getQueryData(queryKey)).toBe(20));
    expect(calls).toBe(2);
    expect(canceled).not.toHaveBeenCalled();
    stop();
    hook.unmount();
  });
  it("recovers gaps and expired cursors from the series anchor, without a canvas snapshot", async () => {
    const { snapshot, invalidations, at } = setup();
    await waitFor(() => expect(Stream.connections).toHaveLength(1));
    const first = Stream.connections[0];
    assert.isDefined(first);
    invalidations.mockClear();
    at(11);
    first.send(7, "comic_drama.changed", 2);
    await waitFor(() => expect(Stream.connections).toHaveLength(2));
    const second = Stream.connections[1];
    assert.isDefined(second);
    expect(first.close).toHaveBeenCalledOnce();
    expect(second.url).toMatch(/after=11$/);
    expect(invalidations).toHaveBeenCalledWith({ queryKey: ["comic-drama-production", id] }, { cancelRefetch: false });
    expect(invalidations).toHaveBeenCalledWith({ queryKey: ["comic-drama", id] }, { cancelRefetch: false });
    invalidations.mockClear();
    first.send(12, "comic_drama.production", 7);
    expect(invalidations).not.toHaveBeenCalled();
    at(19);
    second.dispatchEvent(new Event("cursor-expired"));
    await waitFor(() => expect(Stream.connections).toHaveLength(3));
    const third = Stream.connections[2];
    assert.isDefined(third);
    expect(third.url).toMatch(/after=19$/);
    expect(snapshot).toHaveBeenCalledTimes(3);
    invalidations.mockClear();
    third.send(20, "comic_drama.changed", 3);
    expect(invalidations).toHaveBeenCalledExactlyOnceWith({ queryKey: ["comic-drama", id] }, { cancelRefetch: false });
  });
});
