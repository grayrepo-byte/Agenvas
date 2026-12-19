import { MediaThumbnail } from "@/shared/ui/MediaThumbnail";
import { useLayoutEffect, useRef, useState, type FormEvent, type KeyboardEvent as ReactKeyboardEvent } from "react";
import type { SaveMediaDraftRequest } from "../../shared/api/client";
import { t, useLocale } from "../../shared/i18n";
import { Command, CommandGroup, CommandItem, CommandList } from "../../shared/ui/primitives/command";
import { MENTION_MARKER } from "./mediaPrompt";
import { usePromptContentHeight } from "./usePromptContentHeight";

type DraftFields = Pick<SaveMediaDraftRequest, "mentions">;
export type PromptReference = SaveMediaDraftRequest["mediaInputs"][number] & {
  label: string;
  thumbnailUrl?: string;
  description?: string;
};
export function referenceThumbnailKind(role: PromptReference["role"]) {
  return role === "AUDIO_REFERENCE" ? "audio" : role === "VIDEO_REFERENCE" ? "video" : "image";
}
const MENTION_MENU_MIN_TOP = 30;
const MENTION_MENU_OFFSET = 8;
const MENTION_MENU_MARGIN = 16;
const MENTION_MENU_HEIGHT_LIMIT = 300;
const MENTION_MENU_WIDTH = 285;
const MIN_PROMPT_ROWS = 2;
const PROMPT_DELIMITERS = new RegExp(`(${MENTION_MARKER}|\n)`, "u");

function readPromptEditor(root: HTMLElement) {
  let prompt = "";
  const mentions: DraftFields["mentions"] = [];
  function visit(node: Node) {
    if (node.nodeType === Node.TEXT_NODE) {
      prompt += (node.textContent ?? "").replaceAll("\u00A0", " ");
      return;
    }
    if (!(node instanceof HTMLElement)) return;
    const versionId = node.dataset.mentionVersion;
    const role = node.dataset.mentionRole as DraftFields["mentions"][number]["role"] | undefined;
    if (versionId && role) {
      prompt += MENTION_MARKER;
      mentions.push({ versionId, role });
      return;
    }
    if (node instanceof HTMLBRElement) {
      prompt += "\n";
      return;
    }
    const block = node.tagName === "DIV" || node.tagName === "P";
    if (block && prompt && !prompt.endsWith("\n")) prompt += "\n";
    node.childNodes.forEach(visit);
  }
  root.childNodes.forEach(visit);
  return { prompt, mentions };
}

function mentionToken(reference: PromptReference) {
  const token = document.createElement("span");
  token.className = "media-draft-inline-mention";
  token.contentEditable = "false";
  token.dataset.mentionVersion = reference.versionId;
  token.dataset.mentionRole = reference.role;
  token.style.setProperty("--reference-color", reference.color);
  if (reference.thumbnailUrl) {
    const image = document.createElement("img");
    image.alt = "";
    image.draggable = false;
    image.addEventListener("error", () => image.remove(), { once: true });
    image.src = reference.thumbnailUrl;
    token.append(image);
  }
  const label = document.createElement("span");
  label.textContent = `@${reference.label}`;
  token.append(label);
  return token;
}

function renderPromptEditor(
  root: HTMLElement,
  prompt: string,
  mentions: DraftFields["mentions"],
  references: PromptReference[],
) {
  root.replaceChildren();
  let mentionIndex = 0;
  for (const fragment of prompt.split(PROMPT_DELIMITERS)) {
    if (fragment === MENTION_MARKER) {
      const mention = mentions[mentionIndex++];
      const reference =
        mention &&
        references.find(candidate => candidate.versionId === mention.versionId && candidate.role === mention.role);
      if (reference) root.append(mentionToken(reference));
    } else if (fragment === "\n") root.append(document.createElement("br"));
    else if (fragment) root.append(document.createTextNode(fragment));
  }
}

export function PromptMentionEditor({
  id,
  label,
  placeholder,
  prompt,
  mentions,
  references,
  maxLength,
  readOnly = false,
  onChange,
}: {
  id: string;
  label: string;
  placeholder: string;
  prompt: string;
  mentions: DraftFields["mentions"];
  references: PromptReference[];
  maxLength: number;
  readOnly?: boolean;
  onChange: (prompt: string, mentions: DraftFields["mentions"]) => void;
}) {
  useLocale();
  const editorRef = useRef<HTMLDivElement>(null);
  const revealCaret = useRef(false);
  const listRef = useRef<HTMLDivElement>(null);
  const triggerRange = useRef<Range | null>(null);
  const presentationRef = useRef("");
  const [menu, setMenu] = useState<{
    left: number;
    top: number;
    selected: number;
    upward?: boolean;
    maxHeight?: number;
  } | null>(null);

  useLayoutEffect(() => {
    const editor = editorRef.current;
    if (!editor) return;
    const current = readPromptEditor(editor);
    const presentation = references
      .map(reference =>
        [reference.versionId, reference.role, reference.label, reference.thumbnailUrl, reference.color].join(":"),
      )
      .join("|");
    if (current.prompt !== prompt || JSON.stringify(current.mentions) !== JSON.stringify(mentions)) {
      renderPromptEditor(editor, prompt, mentions, references);
    } else if (presentationRef.current !== presentation && mentions.length) {
      // A reorder only renumbers tokens. Keep surrounding text nodes, caret and native undo intact.
      editor.querySelectorAll<HTMLElement>("[data-mention-version]").forEach(token => {
        const reference = references.find(
          item => item.versionId === token.dataset.mentionVersion && item.role === token.dataset.mentionRole,
        );
        if (reference) token.replaceWith(mentionToken(reference));
      });
    }
    presentationRef.current = presentation;
  }, [prompt, mentions, references]);

  const inlineLayout = mentions.length
    ? JSON.stringify(
        mentions.map(mention => {
          const ref = references.find(item => item.versionId === mention.versionId && item.role === mention.role);
          return ref && [ref.label, Boolean(ref.thumbnailUrl)];
        }),
      )
    : "";
  usePromptContentHeight(editorRef, prompt, MIN_PROMPT_ROWS, inlineLayout);
  // Content measurement restores the pre-edit scroll offset. Reveal the caret
  // after a local edit, without moving the canvas or interrupting manual review.
  useLayoutEffect(() => {
    if (!revealCaret.current) return;
    revealCaret.current = false;
    const editor = editorRef.current;
    if (!editor || document.activeElement !== editor || editor.scrollHeight <= editor.clientHeight) return;
    const selection = window.getSelection();
    const range = selection?.rangeCount ? selection.getRangeAt(0) : null;
    if (!range?.collapsed || !editor.contains(range.startContainer) || !range.getBoundingClientRect) return;
    const caret = range.getBoundingClientRect();
    if (!caret.height) return;
    const bounds = editor.getBoundingClientRect();
    const inset = parseFloat(getComputedStyle(editor).paddingBlockStart) || 0;
    if (caret.bottom > bounds.bottom - inset) editor.scrollTop += Math.ceil(caret.bottom - bounds.bottom + inset);
    else if (caret.top < bounds.top + inset) editor.scrollTop -= Math.ceil(bounds.top + inset - caret.top);
  });

  useLayoutEffect(() => {
    if (readOnly) {
      triggerRange.current = null;
      setMenu(null);
    }
  }, [readOnly]);

  // Typing stays in the prompt. cmdk cannot scroll on these external arrow events.
  useLayoutEffect(() => {
    const list = listRef.current;
    if (!menu || !list) return;
    const item = list.querySelectorAll<HTMLElement>('[role="option"]')[menu.selected];
    if (!item) return;
    const viewport = list.getBoundingClientRect();
    const selected = item.getBoundingClientRect();
    if (selected.bottom > viewport.bottom) list.scrollTop += Math.ceil(selected.bottom - viewport.bottom);
    else if (selected.top < viewport.top) list.scrollTop -= Math.ceil(viewport.top - selected.top);
  }, [menu]);

  function dismissMenu() {
    triggerRange.current = null;
    setMenu(null);
  }

  function update(event: FormEvent<HTMLDivElement>) {
    if (readOnly) return;
    const editor = event.currentTarget;
    const value = readPromptEditor(editor);
    if (value.prompt.length > maxLength) {
      renderPromptEditor(editor, prompt, mentions, references);
      return;
    }
    revealCaret.current = true;
    onChange(value.prompt, value.mentions);
    const selection = window.getSelection();
    const range = selection?.rangeCount ? selection.getRangeAt(0) : null;
    const container = range?.startContainer;
    const offset = range?.startOffset ?? 0;
    if (
      references.length &&
      range?.collapsed &&
      container?.nodeType === Node.TEXT_NODE &&
      (container.textContent ?? "").slice(offset - 1, offset) === "@"
    ) {
      triggerRange.current = range.cloneRange();
      // Workspace menus escape the scrolling editor into its screen-sized overlay.
      const overlay = editor.closest(".workspace-media-editor");
      const editorBounds = editor.getBoundingClientRect();
      const bounds = overlay?.getBoundingClientRect() ?? editorBounds;
      const caret = typeof range.getBoundingClientRect === "function" ? range.getBoundingClientRect() : editorBounds;
      let top = Math.max(MENTION_MENU_MIN_TOP, caret.bottom - bounds.top + MENTION_MENU_OFFSET);
      let upward = false;
      let maxHeight: number | undefined;
      if (overlay) {
        const canvas = editor.closest(".react-flow")?.getBoundingClientRect();
        const viewportTop = canvas?.height ? canvas.top : 0;
        const viewportBottom = canvas?.height ? canvas.bottom : window.innerHeight;
        const below = Math.max(0, viewportBottom - MENTION_MENU_MARGIN - caret.bottom - MENTION_MENU_OFFSET);
        const above = Math.max(0, caret.top - viewportTop - MENTION_MENU_MARGIN - MENTION_MENU_OFFSET);
        // Only the suggestion menu changes direction; the editor stays anchored below the node.
        upward = below < MENTION_MENU_HEIGHT_LIMIT && above > below;
        maxHeight = Math.min(MENTION_MENU_HEIGHT_LIMIT, upward ? above : below);
        top = upward ? caret.top - bounds.top - MENTION_MENU_OFFSET : caret.bottom - bounds.top + MENTION_MENU_OFFSET;
      }
      const left = overlay
        ? Math.min(caret.left, window.innerWidth - MENTION_MENU_MARGIN - MENTION_MENU_WIDTH) - bounds.left
        : caret.left - bounds.left;
      setMenu({ left: Math.max(0, left), top, selected: 0, upward, maxHeight });
    } else {
      triggerRange.current = null;
      setMenu(null);
    }
  }

  function insert(reference: PromptReference) {
    if (readOnly) return;
    const editor = editorRef.current;
    const range = triggerRange.current;
    if (!editor || !range) return;
    const container = range.startContainer;
    if (
      !editor.contains(container) ||
      container.nodeType !== Node.TEXT_NODE ||
      container.textContent?.[range.startOffset - 1] !== "@"
    ) {
      dismissMenu();
      return;
    }
    range.setStart(container, range.startOffset - 1);
    range.deleteContents();
    const token = mentionToken(reference);
    range.insertNode(token);
    range.setStartAfter(token);
    range.collapse(true);
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
    editor.focus();
    const value = readPromptEditor(editor);
    revealCaret.current = true;
    onChange(value.prompt, value.mentions);
    triggerRange.current = null;
    setMenu(null);
  }

  function onKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (readOnly || event.nativeEvent.isComposing) return;
    if (!menu) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      dismissMenu();
      return;
    }
    if (["ArrowLeft", "ArrowRight", "Home", "End", "Tab"].includes(event.key)) {
      dismissMenu();
      return;
    }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const delta = event.key === "ArrowDown" ? 1 : -1;
      setMenu({ ...menu, selected: (menu.selected + delta + references.length) % references.length });
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      const reference = references[menu.selected];
      if (reference) insert(reference);
    }
  }

  return (
    <div className="media-draft-prompt-shell">
      <label className="media-draft-prompt-label" htmlFor={id}>
        {label}
      </label>
      <div
        ref={editorRef}
        id={id}
        className="media-draft-prompt ui-multiline"
        role="textbox"
        aria-label={label}
        aria-multiline="true"
        aria-readonly={readOnly}
        contentEditable={!readOnly}
        suppressContentEditableWarning
        data-placeholder={placeholder}
        onInput={update}
        onBlur={event => {
          if (menu && !listRef.current?.contains(event.relatedTarget)) dismissMenu();
        }}
        onPointerDown={() => {
          if (menu) dismissMenu();
        }}
        onKeyDown={onKeyDown}
      />
      {menu && !readOnly ? (
        <Command
          shouldFilter={false}
          value={references[menu.selected]?.versionId ?? ""}
          className="media-draft-mention-menu"
          aria-label={t("media.mentions.imageReferences")}
          style={{
            left: menu.left,
            width: MENTION_MENU_WIDTH,
            top: menu.top,
            maxHeight: menu.maxHeight,
            transform: menu.upward ? "translateY(-100%)" : undefined,
          }}
        >
          <CommandList ref={listRef} label={t("media.mentions.imageReferences")}>
            <CommandGroup>
              {references.map((reference, index) => (
                <CommandItem
                  key={reference.versionId}
                  value={reference.versionId}
                  role="option"
                  aria-selected={index === menu.selected}
                  aria-label={`${reference.label} ${reference.description ?? reference.versionId}`}
                  onMouseDown={event => event.preventDefault()}
                  onSelect={() => insert(reference)}
                >
                  <span className="media-draft-mention-thumbnail">
                    <MediaThumbnail kind={referenceThumbnailKind(reference.role)} src={reference.thumbnailUrl} />
                  </span>
                  <span>{reference.label}</span>
                  {reference.description ? (
                    <span className="media-draft-mention-description" title={reference.description}>
                      {reference.description}
                    </span>
                  ) : null}
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      ) : null}
    </div>
  );
}
