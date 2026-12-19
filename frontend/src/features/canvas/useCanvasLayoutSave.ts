import { useCallback, useEffect, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ApiError, HTTP_STATUS, type Canvas, type CanvasCommand, type CanvasItem } from "../../shared/api/client";
import { useCanvasStore, type LayoutDraft } from "./canvasStore";
import { persistableNodeSize } from "./imageNodeLayout";
import { canvasItemPresentation, type CanvasEditExecutor } from "./useCanvasEditing";
import { saveCanvasCommands } from "./canvasAcknowledgement";

/** The existing canvas command API accepts at most 100 commands per transaction. */
const CANVAS_LAYOUT_BATCH_SIZE = 100;

type LayoutPatch = Pick<CanvasItem, "x" | "y" | "width" | "height" | "groupId">;
type LayoutUpdate = { item: CanvasItem; patch: Partial<LayoutPatch> };
type LayoutInput = LayoutUpdate | LayoutUpdate[];
type NodeSize = Pick<CanvasItem, "width" | "height">;
type LayoutCommand = Extract<CanvasCommand, { type: "UPDATE_LAYOUT" }>;
type LayoutSubmission = {
  input: LayoutInput;
  commands: LayoutCommand[];
  submitted: { itemId: string; draft: LayoutDraft | undefined }[];
};

function batches(frozen: LayoutSubmission) {
  const updates = Array.isArray(frozen.input) ? frozen.input : [frozen.input];
  const result: LayoutSubmission[] = [];
  for (let start = 0; start < updates.length; start += CANVAS_LAYOUT_BATCH_SIZE) {
    const end = start + CANVAS_LAYOUT_BATCH_SIZE;
    result.push({
      input: updates.slice(start, end),
      commands: frozen.commands.slice(start, end),
      submitted: frozen.submitted.slice(start, end),
    });
  }
  return result;
}

/** Advance only our own predecessor's CAS version. A retry response may include unrelated,
 * newer edits. Never adopt those versions or silently overwrite their presentation. */
function acknowledgeGesture(queue: LayoutSubmission[], saved: Canvas) {
  const head = queue.shift();
  if (!head || !queue.length) return;
  const versions = new Map(saved.items.map(item => [item.id, item.version]));
  const accepted = new Map<string, number>();
  for (const command of head.commands) {
    if (versions.get(command.itemId) === command.expectedVersion + 1)
      accepted.set(command.itemId, command.expectedVersion);
  }
  for (const next of queue) {
    for (const command of next.commands) {
      if (accepted.get(command.itemId) === command.expectedVersion) command.expectedVersion++;
    }
  }
}

/** Save frozen layout commands; later edits remain drafts until their own request is acknowledged. */
export function useCanvasLayoutSave(
  projectId: string,
  effectiveNodeSize: (item: CanvasItem, patch: Partial<LayoutPatch>) => NodeSize,
  execute?: CanvasEditExecutor,
) {
  const queryClient = useQueryClient();
  const prepare = useCallback(
    (input: LayoutInput): LayoutSubmission => {
      const updates = Array.isArray(input) ? input : [input];
      // Freeze the command and its acknowledgement token before React Query awaits onMutate.
      // updateDraft replaces objects, so identity also distinguishes later edits with equal values.
      const submitted = updates.map(({ item }) => ({
        itemId: item.id,
        draft: useCanvasStore.getState().drafts[item.id],
      }));
      const commands = updates.map(({ item, patch }, index): LayoutCommand => {
        const draft = submitted[index]?.draft;
        return {
          type: "UPDATE_LAYOUT",
          itemId: item.id,
          expectedVersion: item.version,
          x: patch.x ?? draft?.x ?? item.x,
          y: patch.y ?? draft?.y ?? item.y,
          ...persistableNodeSize(effectiveNodeSize(item, patch)),
          zIndex: item.zIndex,
          groupId:
            patch.groupId !== undefined ? patch.groupId : draft?.groupId !== undefined ? draft.groupId : item.groupId,
        };
      });
      return { input, commands, submitted };
    },
    [effectiveNodeSize],
  );
  const mutation = useMutation<Canvas, Error, LayoutSubmission>({
    retry: false,
    mutationFn: async ({ commands, input, submitted }) => {
      if (!execute) return saveCanvasCommands(queryClient, projectId, commands);
      const updates = Array.isArray(input) ? input : [input];
      const result = await execute(
        {
          operation: "DISPLAY",
          itemChanges: commands.map((command, index) => {
            const item = updates[index]!.item;
            return {
              ...canvasItemPresentation(item),
              expectedVersion: command.expectedVersion,
              x: command.x,
              y: command.y,
              width: command.width,
              height: command.height,
              zIndex: command.zIndex,
              groupId: command.groupId,
            };
          }),
        },
        () => {
          useCanvasStore.getState().clearSubmittedDrafts(submitted);
        },
        { showPendingNotice: false },
      );
      return { items: result.items };
    },
    onMutate: () => useCanvasStore.getState().setSaveState("saving"),
    onError: error =>
      useCanvasStore
        .getState()
        .setSaveState(error instanceof ApiError && error.status === HTTP_STATUS.CONFLICT ? "conflict" : "failed"),
    onSuccess: (_, { submitted }) => {
      if (!execute) useCanvasStore.getState().clearSubmittedDrafts(submitted);
      // A newer draft can already have failed with 409 while this older response was delayed.
      // Keep its status as well as its input instead of declaring it saved by the old response.
      if (Object.keys(useCanvasStore.getState().drafts).length === 0) {
        useCanvasStore.getState().setSaveState("saved");
      }
    },
  });
  const { mutateAsync: submitAsync, reset } = mutation;
  const mutateAsync = useCallback((input: LayoutInput) => submitAsync(prepare(input)), [prepare, submitAsync]);
  const saveInBatches = useCallback(
    async (updates: LayoutUpdate[]) => {
      for (const batch of batches(prepare(updates))) await submitAsync(batch);
    },
    [prepare, submitAsync],
  );

  // Gestures stay responsive while their predecessors save. Each release still has its own
  // receipt for undo. A failed head stays frozen until explicit retry or discard.
  const gestures = useRef<LayoutSubmission[]>([]);
  const [savingGestures, setSavingGestures] = useState(false);
  const [pausedBatches, setPausedBatches] = useState(0);
  // A browser reload loses the in-memory queue, including blocked followers. Check the
  // live queue as well, since the final acknowledgement may precede effect cleanup.
  useEffect(() => {
    if (!savingGestures && !pausedBatches) return;
    const warn = (event: BeforeUnloadEvent) => {
      if (!gestures.current.length) return;
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [savingGestures, pausedBatches]);
  const drain = useCallback(async () => {
    setSavingGestures(true);
    try {
      while (gestures.current.length) {
        const saved = await submitAsync(gestures.current[0]!);
        acknowledgeGesture(gestures.current, saved);
      }
    } catch {
      // The mutation owns the error notice. Never send followers past a failed command.
      setPausedBatches(gestures.current.length);
    } finally {
      setSavingGestures(false);
    }
  }, [submitAsync]);
  const saveGesture = useCallback(
    (input: LayoutInput) => {
      const idle = gestures.current.length === 0;
      gestures.current.push(...batches(prepare(input)));
      if (idle && gestures.current.length) void drain();
      else {
        const total = gestures.current.length;
        setPausedBatches(count => (count ? total : 0));
      }
    },
    [prepare, drain],
  );
  return {
    isPending: mutation.isPending || savingGestures,
    savingGestures,
    pausedBatches,
    error: mutation.error,
    variables: mutation.variables?.input,
    saveGesture,
    mutateAsync,
    saveInBatches,
    resumeAfterRetry: (saved: Canvas | undefined) => {
      reset();
      setPausedBatches(0);
      if (saved && gestures.current.length) {
        acknowledgeGesture(gestures.current, saved);
        if (gestures.current.length) void drain();
      }
    },
    discardFailed: () => {
      setPausedBatches(0);
      const pending = gestures.current.splice(0);
      const state = useCanvasStore.getState();
      state.clearSubmittedDrafts(
        pending.length ? pending.flatMap(entry => entry.submitted) : (mutation.variables?.submitted ?? []),
      );
      if (!Object.keys(useCanvasStore.getState().drafts).length) state.setSaveState("saved");
      reset();
    },
  };
}
