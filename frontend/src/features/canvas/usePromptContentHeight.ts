import { useCallback, useLayoutEffect, type RefObject } from "react";

import { useEditorScroll } from "./useEditorScroll";

/** Size the prompt's flex basis from its rendered contents, including wrapping and mention chips.
 * minimumRows defines its natural minimum; the panel owns the available-height limit.
 * Measuring never moves the caret or rebuilds text.
 */
export function usePromptContentHeight(
  ref: RefObject<HTMLElement | null>,
  text: string,
  minimumRows = 1,
  inlineLayout = "",
) {
  const measure = useCallback(() => {
    const editor = ref.current;
    const shell = editor?.closest<HTMLElement>(".media-draft-prompt-shell");
    if (!editor || !shell) return;
    const scrollTop = editor.scrollTop;
    const height = editor.style.height;
    // A natural-height measurement also lets the panel shrink after text is deleted.
    editor.style.height = "auto";
    const style = getComputedStyle(editor);
    const lineHeight = parseFloat(style.lineHeight) || 0;
    const padding = (parseFloat(style.paddingTop) || 0) + (parseFloat(style.paddingBottom) || 0);
    const minimumHeight = Math.ceil(lineHeight * minimumRows + padding);
    shell.style.setProperty("--prompt-min-height", `${minimumHeight}px`);
    const contentHeight = Math.ceil(Math.max(editor.scrollHeight, minimumHeight));
    shell.style.setProperty("--prompt-content-height", `${contentHeight}px`);
    editor.style.height = height;
    editor.scrollTop = scrollTop;
  }, [minimumRows, ref]);

  // Run after the editor's own layout effect has applied external text or mention changes.
  // Inline labels can change wrapping without changing the prompt. Menu navigation,
  // parameter changes and save receipts do not need a synchronous reflow.
  useLayoutEffect(measure, [measure, text, inlineLayout]);
  useEditorScroll(ref, "scrollTop");
  useLayoutEffect(() => {
    const editor = ref.current;
    if (!editor) return;
    let width = editor.clientWidth;
    const observer = new ResizeObserver(() => {
      if (editor.clientWidth === width) return;
      width = editor.clientWidth;
      measure();
    });
    observer.observe(editor);
    return () => observer.disconnect();
  }, [measure, ref]);
}
