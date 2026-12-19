import { createContext, useContext, useLayoutEffect, type RefObject } from "react";

// Owned by the mounted project. Do not put prompt contents, selections or DOM nodes in this cache.
export const EditorScrollContext = createContext<{ itemId: string; offsets: Map<string, number> } | null>(null);
const MAX_OFFSETS = 128;

export function useEditorScroll(ref: RefObject<HTMLElement | null>, axis: "scrollTop" | "scrollLeft") {
  const scope = useContext(EditorScrollContext);
  const offsets = scope?.offsets;
  const key = scope ? scope.itemId + ":" + axis : undefined;
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element || !offsets || !key) return;
    const value = offsets.get(key);
    if (value !== undefined) element[axis] = value;
    return () => {
      const position = element[axis];
      offsets.delete(key);
      if (position <= 0) return;
      if (offsets.size >= MAX_OFFSETS) {
        const oldest = offsets.keys().next().value;
        if (oldest !== undefined) offsets.delete(oldest);
      }
      offsets.set(key, position);
    };
  }, [ref, offsets, key, axis]);
}
