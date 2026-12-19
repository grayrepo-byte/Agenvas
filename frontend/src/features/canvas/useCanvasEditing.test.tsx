import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import type { PropsWithChildren } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  getCanvasEditor,
  listCanvasItems,
  type Canvas,
  type CanvasEditReplayRequest,
  type CanvasEditRequest,
  type CanvasEditResponse,
  type CanvasEditorState,
  type CanvasItem,
} from "../../shared/api/client";
import { t } from "../../shared/i18n";
import { server } from "../../test/server";
import { useCanvasStore } from "./canvasStore";
import { canvasItemPresentation, useCanvasEditing } from "./useCanvasEditing";
import { useCanvasLayoutSave } from "./useCanvasLayoutSave";

const PROJECT = "editing-project";
const URL = `/api/v1/projects/${PROJECT}/canvas/edits`;
const item: CanvasItem = {
  id: "item",
  subjectType: "ARTIFACT",
  subjectId: "artifact",
  title: "Title",
  x: 20,
  y: 40,
  width: 280,
  height: 180,
  zIndex: 0,
  groupId: null,
  locked: false,
  selectedVersionId: null,
  selectedVersion: null,
  version: 3,
  artifact: {
    id: "artifact",
    projectId: PROJECT,
    kind: "TEXT",
    title: "Title",
    version: 1,
    resourceDefaultVersionId: null,
    resourceDefaultVersion: null,
    createdAt: "2026-10-23T00:00:00Z",
    updatedAt: "2026-10-23T00:00:00Z",
  },
};
const response = (request: CanvasEditRequest, items: CanvasItem[] = [item]): CanvasEditResponse => ({
  items,
  groups: [],
  receipt: { id: request.commandId, operation: request.operation, revision: 0, state: "APPLIED" },
});
const display = () => ({
  operation: "DISPLAY" as const,
  itemChanges: [{ ...canvasItemPresentation(item), title: "Renamed" }],
});

function setup() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const wrapper = ({ children }: PropsWithChildren) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return { client, wrapper };
}
function gate() {
  let release = () => {};
  const promise = new Promise<void>(resolve => {
    release = resolve;
  });
  return { promise, release };
}

beforeEach(() => {
  // LAN HTTP exposes getRandomValues but no randomUUID.
  vi.stubGlobal("crypto", { getRandomValues: crypto.getRandomValues.bind(crypto) });
  useCanvasStore.setState({ drafts: {}, selectedIds: [], mediaDraftRecoveries: {}, saveState: "saved" });
  server.use(
    http.get("/api/v1/auth/csrf", () => HttpResponse.json({ headerName: "X-XSRF-TOKEN", token: "synthetic" })),
  );
});
afterEach(() => vi.unstubAllGlobals());

describe("canvas editing receipts over HTTP", () => {
  it.each([false, true])(
    "checks layout drafts only in the current project before undo/redo (current draft: %s)",
    async currentProject => {
      const directions: string[] = [];
      server.use(
        http.post(URL, async ({ request }) => HttpResponse.json(response((await request.json()) as CanvasEditRequest))),
        http.post(`${URL}/:receiptId/replay`, async ({ params, request }) => {
          const input = (await request.json()) as CanvasEditReplayRequest;
          directions.push(input.direction);
          return HttpResponse.json({
            items: [item],
            groups: [],
            receipt: {
              id: params.receiptId,
              operation: "DISPLAY",
              revision: directions.length,
              state: input.direction === "UNDO" ? "UNDONE" : "APPLIED",
            },
          });
        }),
      );
      const { wrapper } = setup();
      const { result } = renderHook(() => useCanvasEditing(PROJECT), { wrapper });
      await act(async () => {
        await result.current.execute(display());
      });
      const draftId = currentProject ? item.id : "item-in-another-project";
      act(() => useCanvasStore.getState().updateDraft(draftId, { x: 500 }));
      const draft = useCanvasStore.getState().drafts[draftId];
      if (currentProject) {
        await act(async () => {
          await expect(result.current.replay("UNDO")).rejects.toThrow(t("canvas.edit.draftsPending"));
        });
        expect(directions).toEqual([]);
      } else {
        await act(async () => {
          await result.current.replay("UNDO");
        });
        expect(result.current.canRedo).toBe(true);
        await act(async () => {
          await result.current.replay("REDO");
        });
        expect(directions).toEqual(["UNDO", "REDO"]);
      }
      expect(useCanvasStore.getState().drafts[draftId]).toBe(draft);
    },
  );
  it("keeps pending feedback for a title edit and its undo", async () => {
    const pendingEdit = gate();
    const pendingUndo = gate();
    server.use(
      http.post(URL, async ({ request }) => {
        const input = (await request.json()) as CanvasEditRequest;
        await pendingEdit.promise;
        return HttpResponse.json(response(input));
      }),
      http.post(`${URL}/:receiptId/replay`, async ({ params }) => {
        await pendingUndo.promise;
        return HttpResponse.json({
          items: [item],
          groups: [],
          receipt: {
            id: params.receiptId,
            operation: "DISPLAY",
            revision: 1,
            state: "UNDONE",
          },
        });
      }),
    );
    const { wrapper } = setup();
    const { result } = renderHook(() => useCanvasEditing(PROJECT), { wrapper });
    let saving: Promise<unknown> | undefined;
    try {
      act(() => {
        saving = result.current.execute(display());
      });
      expect(result.current.busy).toBe(true);
      expect(result.current.showPendingNotice).toBe(true);
      await act(async () => {
        pendingEdit.release();
        await saving;
      });
      expect(result.current.busy).toBe(false);
      expect(result.current.showPendingNotice).toBe(false);
      act(() => {
        saving = result.current.replay("UNDO");
      });
      expect(result.current.busy).toBe(true);
      expect(result.current.showPendingNotice).toBe(true);
      await act(async () => {
        pendingUndo.release();
        await saving;
      });
      expect(result.current.showPendingNotice).toBe(false);
    } finally {
      pendingEdit.release();
      pendingUndo.release();
      await saving;
    }
  });

  it.each(["retry", "discard"] as const)("pauses a burst of gestures on failure until explicit %s", async action => {
    const requests: CanvasEditRequest[] = [];
    const pending = gate();
    server.use(
      http.post(URL, async ({ request }) => {
        const input = (await request.json()) as CanvasEditRequest;
        requests.push(input);
        if (requests.length === 1) {
          await pending.promise;
          return HttpResponse.error();
        }
        const change = input.itemChanges![0]!;
        return HttpResponse.json(response(input, [{ ...item, ...change, version: change.expectedVersion + 1 }]));
      }),
    );
    const { wrapper, client } = setup();
    const { result } = renderHook(
      () => {
        const editing = useCanvasEditing(PROJECT);
        return { editing, layout: useCanvasLayoutSave(PROJECT, current => current, editing.execute) };
      },
      { wrapper },
    );
    act(() => {
      for (const x of [100, 200, 300]) {
        const patch = { x, groupId: "group" };
        useCanvasStore.getState().updateDraft(item.id, patch);
        result.current.layout.saveGesture({ item, patch });
      }
    });
    await waitFor(() => expect(requests).toHaveLength(1));
    const canReload = () => window.dispatchEvent(new Event("beforeunload", { cancelable: true }));
    expect(canReload()).toBe(false);
    pending.release();
    await waitFor(() => expect(result.current.layout.pausedBatches).toBe(3));
    expect(requests).toHaveLength(1);
    expect(canReload()).toBe(false);
    expect(useCanvasStore.getState().drafts[item.id]).toMatchObject({ x: 300 });
    if (action === "retry") {
      await act(async () => result.current.layout.resumeAfterRetry(await result.current.editing.retry()));
      await waitFor(() => expect(requests).toHaveLength(4));
      await waitFor(() => expect(result.current.layout.isPending).toBe(false));
      expect(requests[0]).toEqual(requests[1]);
      expect(requests.slice(1).map(input => input.itemChanges?.[0])).toEqual(
        [100, 200, 300].map((x, index) => expect.objectContaining({ x, expectedVersion: 3 + index, groupId: "group" })),
      );
      expect(client.getQueryData<Canvas>(["canvas", PROJECT])?.items[0]).toMatchObject({ version: 6, x: 300 });
      expect(result.current.editing.canUndo).toBe(true);
    } else {
      act(() => {
        result.current.editing.discardPending();
        result.current.layout.discardFailed();
      });
      expect(requests).toHaveLength(1);
      expect(result.current.editing.canUndo).toBe(false);
    }
    expect(result.current.layout.pausedBatches).toBe(0);
    expect(canReload()).toBe(true);
    expect(useCanvasStore.getState().drafts[item.id]).toBeUndefined();
    expect(useCanvasStore.getState().saveState).toBe("saved");
  });

  it("retries a grouped drop with frozen membership and position, then undoes both together", async () => {
    const requests: CanvasEditRequest[] = [];
    server.use(
      http.post(URL, async ({ request }) => {
        const input = (await request.json()) as CanvasEditRequest;
        requests.push(input);
        return requests.length === 1
          ? HttpResponse.error()
          : HttpResponse.json(response(input, [{ ...item, ...input.itemChanges![0], version: 4 }]));
      }),
      http.post(`${URL}/:receiptId/replay`, ({ params }) =>
        HttpResponse.json({
          items: [{ ...item, version: 5 }],
          groups: [],
          receipt: { id: params.receiptId, operation: "DISPLAY", revision: 1, state: "UNDONE" },
        }),
      ),
    );
    const { wrapper, client } = setup();
    const { result } = renderHook(
      () => {
        const editing = useCanvasEditing(PROJECT);
        const layout = useCanvasLayoutSave(PROJECT, current => current, editing.execute);
        return { editing, layout };
      },
      { wrapper },
    );
    const patch = { x: 400, y: 300, groupId: "target-group" };
    act(() => useCanvasStore.getState().updateDraft(item.id, patch));
    await act(async () => {
      await expect(result.current.layout.mutateAsync({ item, patch })).rejects.toThrow();
    });
    expect(useCanvasStore.getState().drafts[item.id]).toMatchObject(patch);
    expect(result.current.editing.canUndo).toBe(false);
    await act(async () => {
      await result.current.editing.retry();
    });
    expect(requests[1]).toEqual(requests[0]);
    expect(requests[1]?.itemChanges?.[0]).toMatchObject(patch);
    expect(useCanvasStore.getState().drafts[item.id]).toBeUndefined();
    expect(client.getQueryData<Canvas>(["canvas", PROJECT])?.items[0]).toMatchObject(patch);
    await act(async () => {
      await result.current.editing.replay("UNDO");
    });
    expect(client.getQueryData<Canvas>(["canvas", PROJECT])?.items[0]).toMatchObject({ x: 20, y: 40, groupId: null });
    expect(result.current.editing.canUndo).toBe(false);
    expect(result.current.editing.canRedo).toBe(true);
  });

  it("retries a committed duplicate with the same command and target IDs and records it once", async () => {
    const requests: CanvasEditRequest[] = [];
    const replayRequests: CanvasEditReplayRequest[] = [];
    let accepted: CanvasEditResponse | undefined;
    server.use(
      http.post(URL, async ({ request }) => {
        const input = (await request.json()) as CanvasEditRequest;
        requests.push(input);
        accepted ??= response(input, [item, { ...item, id: input.copies![0]!.targetItemId }]);
        return requests.length === 1 ? HttpResponse.error() : HttpResponse.json(accepted);
      }),
      http.post(`${URL}/:receiptId/replay`, async ({ request }) => {
        const input = (await request.json()) as CanvasEditReplayRequest;
        replayRequests.push(input);
        return HttpResponse.json({ ...accepted!, receipt: { ...accepted!.receipt, revision: 1, state: "UNDONE" } });
      }),
    );
    const { wrapper } = setup();
    const { result } = renderHook(() => useCanvasEditing(PROJECT), { wrapper });
    const onAccepted = vi.fn();
    await act(async () => {
      await expect(
        result.current.execute(
          {
            operation: "DUPLICATE",
            copies: [
              {
                sourceItemId: item.id,
                targetItemId: "stable-target",
                expectedSourceVersion: 3,
                expectedSourceContentVersion: null,
                x: 52,
                y: 72,
                width: 280,
                height: 180,
                zIndex: 1,
                groupId: null,
              },
            ],
          },
          onAccepted,
        ),
      ).rejects.toThrow();
    });
    expect(result.current.error).toBeInstanceOf(Error);
    expect(result.current.canUndo).toBe(false);
    expect(onAccepted).not.toHaveBeenCalled();
    await act(async () => {
      await result.current.retry();
    });
    expect(requests).toHaveLength(2);
    expect(requests[1]).toEqual(requests[0]);
    expect(requests[1]?.copies?.[0]?.targetItemId).toBe("stable-target");
    expect(onAccepted).toHaveBeenCalledTimes(1);
    expect(result.current.canUndo).toBe(true);
    await act(async () => {
      await result.current.retry();
    });
    expect(requests).toHaveLength(2);
    await act(async () => {
      await result.current.replay("UNDO");
    });
    expect(result.current.canUndo).toBe(false);
    expect(result.current.canRedo).toBe(true);
    await act(async () => {
      await result.current.replay("UNDO");
    });
    expect(replayRequests).toHaveLength(1);
  });

  it("keeps a conflicted undo on its stack, retries the identical intent, and uses the acknowledged revision for redo", async () => {
    const replays: { receiptId: string; input: CanvasEditReplayRequest }[] = [];
    let receiptId = "";
    server.use(
      http.post(URL, async ({ request }) => {
        const input = (await request.json()) as CanvasEditRequest;
        receiptId = input.commandId;
        return HttpResponse.json(response(input));
      }),
      http.post(`${URL}/:receiptId/replay`, async ({ request, params }) => {
        const input = (await request.json()) as CanvasEditReplayRequest;
        replays.push({ receiptId: String(params.receiptId), input });
        if (replays.length === 1)
          return HttpResponse.json(
            { code: "CANVAS_EDIT_CONFLICT", detail: "Changed elsewhere" },
            { status: 409, headers: { "Content-Type": "application/problem+json" } },
          );
        return HttpResponse.json({
          items: [item],
          groups: [],
          receipt: {
            id: params.receiptId,
            operation: "DISPLAY",
            revision: input.expectedRevision + 1,
            state: input.direction === "UNDO" ? "UNDONE" : "APPLIED",
          },
        });
      }),
    );
    const { wrapper } = setup();
    const { result } = renderHook(() => useCanvasEditing(PROJECT), { wrapper });
    await act(async () => {
      await result.current.execute(display());
    });
    await act(async () => {
      await expect(result.current.replay("UNDO")).rejects.toThrow("Changed elsewhere");
    });
    expect(result.current.canUndo).toBe(false); // The error gates the unchanged stack until retry/discard.
    expect(result.current.canRedo).toBe(false);
    expect(useCanvasStore.getState().saveState).toBe("conflict");
    await act(async () => {
      await result.current.retry();
    });
    expect(replays[1]).toEqual(replays[0]);
    expect(replays[1]?.input.expectedRevision).toBe(0);
    expect(result.current.canRedo).toBe(true);
    await act(async () => {
      await result.current.replay("REDO");
    });
    expect(replays[2]).toMatchObject({ receiptId, input: { direction: "REDO", expectedRevision: 1 } });
    expect(replays[2]?.input.commandId).not.toBe(replays[1]?.input.commandId);
    await act(async () => {
      await result.current.replay("UNDO");
    });
    expect(replays[3]?.input).toMatchObject({ direction: "UNDO", expectedRevision: 2 });
    await act(async () => {
      await result.current.execute(display());
    });
    expect(result.current.canRedo).toBe(false);
    expect(result.current.canUndo).toBe(true);
  });

  it("gates new commands after a failure until the pending intent is explicitly discarded", async () => {
    const requests: CanvasEditRequest[] = [];
    server.use(
      http.post(URL, async ({ request }) => {
        const input = (await request.json()) as CanvasEditRequest;
        requests.push(input);
        return requests.length === 1 ? HttpResponse.error() : HttpResponse.json(response(input));
      }),
    );
    const { wrapper } = setup();
    const { result } = renderHook(() => useCanvasEditing(PROJECT), { wrapper });
    await act(async () => {
      await expect(result.current.execute(display())).rejects.toThrow();
    });
    await act(async () => {
      await expect(result.current.execute(display())).rejects.toThrow("画布编辑失败");
    });
    expect(requests).toHaveLength(1);
    act(() => result.current.discardPending());
    await act(async () => {
      await result.current.execute(display());
    });
    expect(requests).toHaveLength(2);
    expect(requests[1]?.commandId).not.toBe(requests[0]?.commandId);
    expect(result.current.canUndo).toBe(true);
  });

  it("acknowledges only the submitted layout draft while keeping a later equal-valued edit and newer cache version", async () => {
    const pending = gate();
    const requests: CanvasEditRequest[] = [];
    server.use(
      http.post(URL, async ({ request }) => {
        const input = (await request.json()) as CanvasEditRequest;
        requests.push(input);
        await pending.promise;
        return HttpResponse.json(response(input, [{ ...item, ...input.itemChanges![0], version: 4 }]));
      }),
    );
    const { wrapper, client } = setup();
    const { result } = renderHook(
      () => {
        const editing = useCanvasEditing(PROJECT);
        const layout = useCanvasLayoutSave(
          PROJECT,
          (current, patch) => ({ width: patch.width ?? current.width, height: patch.height ?? current.height }),
          editing.execute,
        );
        return { editing, layout };
      },
      { wrapper },
    );
    const patch = { x: 100, y: 120 };
    useCanvasStore.getState().updateDraft(item.id, patch);
    const original = useCanvasStore.getState().drafts[item.id];
    let saving: Promise<Canvas> | undefined;
    act(() => {
      saving = result.current.layout.mutateAsync({ item, patch });
    });
    try {
      await waitFor(() => expect(requests).toHaveLength(1));
      expect(result.current.editing.busy).toBe(true);
      expect(result.current.editing.showPendingNotice).toBe(false);
      act(() => {
        useCanvasStore.getState().updateDraft(item.id, patch);
        client.setQueryData<Canvas>(["canvas", PROJECT], { items: [{ ...item, x: 900, version: 5 }] });
      });
      const later = useCanvasStore.getState().drafts[item.id];
      expect(later).toEqual(original);
      expect(later).not.toBe(original);
      await act(async () => {
        pending.release();
        await saving;
      });
      expect(useCanvasStore.getState().drafts[item.id]).toBe(later);
      expect(useCanvasStore.getState().saveState).not.toBe("saved");
      expect(client.getQueryData<Canvas>(["canvas", PROJECT])?.items[0]).toMatchObject({ version: 5, x: 900 });
      expect(result.current.editing.canUndo).toBe(true);
    } finally {
      pending.release();
      await saving;
    }
  });

  it.each(["adds", "removes"] as const)(
    "keeps newer canvas membership when a second editor %s a card and group",
    async change => {
      const delayed = gate();
      const added = change === "adds";
      const other = { ...item, id: "other-item", groupId: "other-group" };
      const group = { id: "other-group", projectId: PROJECT, name: "Other group", collapsed: false, version: 1 };
      const before: CanvasEditorState = { items: added ? [item] : [item, other], groups: added ? [] : [group] };
      const edited = { ...item, x: 120, version: 4 };
      const latest: CanvasEditorState = {
        items: added ? [{ ...edited, x: 900, version: 5 }, other] : [{ ...edited, x: 900, version: 5 }],
        groups: added ? [group] : [],
      };
      let authoritative = before;
      let sent = false;
      const reads: string[] = [];
      const canvasKey = ["canvas", PROJECT];
      const editorKey = ["canvas-editor", PROJECT];
      server.use(
        http.get(`/api/v1/projects/${PROJECT}/canvas/items`, () => {
          reads.push("canvas");
          return HttpResponse.json({ items: authoritative.items });
        }),
        http.get(`/api/v1/projects/${PROJECT}/canvas/editor`, () => {
          reads.push("editor");
          return HttpResponse.json(authoritative);
        }),
        http.post(URL, async ({ request }) => {
          const input = (await request.json()) as CanvasEditRequest;
          sent = true;
          await delayed.promise;
          return HttpResponse.json({ ...response(input, added ? [edited] : [edited, other]), groups: before.groups });
        }),
      );
      const { wrapper, client } = setup();
      client.setQueryData<Canvas>(canvasKey, { items: before.items });
      client.setQueryData<CanvasEditorState>(editorKey, before);
      const { result } = renderHook(
        () => {
          useQuery({ queryKey: canvasKey, queryFn: () => listCanvasItems(PROJECT), staleTime: Infinity });
          useQuery({ queryKey: editorKey, queryFn: () => getCanvasEditor(PROJECT), staleTime: Infinity });
          const editing = useCanvasEditing(PROJECT);
          return useCanvasLayoutSave(PROJECT, current => current, editing.execute);
        },
        { wrapper },
      );
      const received: Canvas[] = [];
      let saving: Promise<Canvas> | undefined;
      let unsubscribe: (() => void) | undefined;
      try {
        act(() => {
          saving = result.current.mutateAsync({ item, patch: { x: 120 } });
        });
        await waitFor(() => expect(sent).toBe(true));
        authoritative = latest;
        await act(async () => {
          await client.refetchQueries();
        });
        reads.length = 0;
        unsubscribe = client.getQueryCache().subscribe(event => {
          if (event.type === "updated" && event.action.type === "success" && event.query.queryKey[1] === PROJECT)
            received.push(event.query.state.data as Canvas);
        });
        await act(async () => {
          delayed.release();
          await saving;
        });
        expect(client.getQueryData<Canvas>(canvasKey)?.items).toEqual(latest.items);
        expect(client.getQueryData<CanvasEditorState>(editorKey)).toEqual(latest);
        expect(received.every(projection => projection.items.some(member => member.id === other.id) === added)).toBe(
          true,
        );
        expect(reads).toEqual(expect.arrayContaining(["canvas", "editor"]));
      } finally {
        unsubscribe?.();
        delayed.release();
        await saving;
      }
    },
  );
});
