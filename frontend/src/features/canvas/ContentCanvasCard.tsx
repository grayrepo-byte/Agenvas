import { CopySimple, LinkSimple, PencilSimple, Stack, TextT, X } from "@/shared/ui/icons";
import { PlaceholderIcon } from "@/shared/ui/PlaceholderIcon";
import type { MouseEvent, ReactNode } from "react";
import { useLayoutEffect, useRef, useState } from "react";
import type { Artifact, CanvasItem } from "../../shared/api/client";
import { t, useLocale } from "../../shared/i18n";
import { Button } from "../../shared/ui/primitives/button";
import { SaveToLibraryButton } from "../library/SaveToLibraryButton";
import { ArtifactCardFrame } from "./ArtifactCardFrame";
import { readContentText as readText } from "@/shared/media/artifactContent";
import "./ContentCanvasCard.css";
import { TextCanvasEditor, type TextCanvasEditorHandle, type TextEditingState } from "./TextCanvasEditor";
import { TextVersionPicker } from "./TextVersionPicker";
import { hasCurrentVersion } from "./versionedArtifact";

/**
 * Content bars and source chips adapted from Beautiful UI's ContextCards;
 * contextual action layout adapted from SelectionActions (MIT).
 * Copyright (c) 2026 Shane Levine. See beautiful-ui-LICENSE.txt.
 * Every field is persisted content; these cards do not simulate edits or generation.
 */
type ContentCanvasCardProps = {
  artifact: Artifact;
  item: CanvasItem;
  selected: boolean;
  toolbarVisible?: boolean;
  locked: boolean;
  overlapAction?: ReactNode;
  children: ReactNode;
  onEditStart?: () => void;
  onPendingBodyChange?: (itemId: string, pending: boolean) => void;
  onActiveBodyChange?: (itemId: string | null) => void;
  onDuplicate?: () => void;
};

/** 正文卡片只承载文字产物；图片与视频由 MediaCanvasCard 渲染。 */
const TEXT_PRESENTATION = {
  get label() {
    return t("common.text");
  },
  icon: TextT,
};

/** Text edits in place; the persisted content is shown as written. */
export function ContentCanvasCard({
  artifact,
  item,
  selected,
  toolbarVisible,
  overlapAction,
  locked,
  children,
  onEditStart,
  onPendingBodyChange,
  onActiveBodyChange,
  onDuplicate,
}: ContentCanvasCardProps) {
  useLocale();
  const [editingText, setEditingText] = useState(false);
  const editorRef = useRef<HTMLTextAreaElement>(null);
  const editorControlsRef = useRef<TextCanvasEditorHandle>(null);
  const [editingState, setEditingState] = useState<TextEditingState | null>(null);
  const pendingBody = Boolean(editingState?.dirty || editingState?.busy);
  const keepEditor = editingText || pendingBody;
  useLayoutEffect(() => {
    if (!pendingBody || !onPendingBodyChange) return;
    onPendingBodyChange(item.id, true);
    return () => onPendingBodyChange(item.id, false);
  }, [pendingBody, item.id, onPendingBodyChange]);
  // Deselecting releases the body for dragging. Keep dirty editors mounted so
  // the native undo stack, selection and save guard survive a trip to another card.
  useLayoutEffect(() => {
    if (!selected) setEditingText(false);
  }, [selected]);
  useLayoutEffect(() => {
    if (!keepEditor || !selected) return;
    onActiveBodyChange?.(item.id);
    return () => onActiveBodyChange?.(null);
  }, [keepEditor, selected, item.id, onActiveBodyChange]);
  useLayoutEffect(() => {
    if (editingText) editorRef.current?.focus({ preventScroll: true });
  }, [editingText]);
  const displayedArtifact = keepEditor && editingState ? editingState.artifact : artifact;
  const content = displayedArtifact.resourceDefaultVersion?.content;
  const { label, icon: Icon } = TEXT_PRESENTATION;
  const text = readText(content, "text");
  const isMarkdown = readText(content, "format") === "MARKDOWN";
  const header = isMarkdown ? "Markdown" : t("text.card.body");
  const references = displayedArtifact.resourceDefaultVersion?.inputReferences.length ?? 0;
  const emptyText = !text.trim();

  function beginEditing(event: MouseEvent<HTMLElement>) {
    event.stopPropagation();
    if (!hasCurrentVersion(artifact)) return;
    onEditStart?.();
    setEditingText(true);
    editorRef.current?.focus();
  }

  return (
    <ArtifactCardFrame
      title={item.title}
      titleIcon={<Icon size={16} />}
      kindLabel={label}
      selected={selected}
      locked={locked}
      toolbarVisible={toolbarVisible}
      overlapAction={overlapAction}
      toolbarStage={emptyText || editingState?.dirty ? "draft" : "result"}
      editableTitle={{ projectId: artifact.projectId, item }}
      className="content-canvas-card"
      toolbar={
        <>
          {hasCurrentVersion(displayedArtifact) ? (
            <TextVersionPicker artifact={displayedArtifact} disabled={pendingBody} />
          ) : (
            <span className="text-card-count">
              <Stack size={12} aria-hidden />
              {artifact.resourceDefaultVersion
                ? `v${artifact.resourceDefaultVersion.versionNo}`
                : t("text.card.noVersion")}
            </span>
          )}
          {!keepEditor ? (
            <SaveToLibraryButton projectId={artifact.projectId} itemId={item.id} disabled={emptyText} />
          ) : null}
          {onDuplicate ? (
            <Button variant="ghost" type="button" disabled={Boolean(editingState?.busy)} onClick={onDuplicate}>
              <CopySimple data-icon="inline-start" />
              {t("canvas.edit.duplicate")}
            </Button>
          ) : null}
          <Button
            variant="ghost"
            type="button"
            disabled={!hasCurrentVersion(artifact) || Boolean(editingState?.busy)}
            aria-pressed={editingText}
            className={editingText ? "is-open" : undefined}
            onClick={event => {
              if (editingText) editorControlsRef.current?.requestExit();
              else beginEditing(event);
            }}
          >
            {editingText ? <X size={17} aria-hidden /> : <PencilSimple size={17} aria-hidden />}
            {editingText ? t("text.editor.exit") : t("text.card.edit")}
          </Button>
        </>
      }
    >
      {children}
      {hasCurrentVersion(artifact) && keepEditor ? (
        <TextCanvasEditor
          artifact={artifact}
          onResume={editingText ? undefined : beginEditing}
          canvasItemId={item.id}
          locked={locked}
          ref={editorControlsRef}
          editorRef={editorRef}
          onEditingStateChange={setEditingState}
          onDone={() => {
            setEditingText(false);
            setEditingState(null);
          }}
        />
      ) : (
        <>
          {isMarkdown || references > 0 ? (
            <div className="content-card-bar">
              <h3 title={header}>{header}</h3>
              {references > 0 ? (
                <span className="content-card-chip">
                  <LinkSimple size={12} aria-hidden />
                  {t("text.card.referenceCount", { "0": references })}
                </span>
              ) : null}
            </div>
          ) : null}
          {emptyText ? (
            <div className="content-card-empty nowheel" onDoubleClick={beginEditing}>
              <PlaceholderIcon kind="text" />
              <span>{t("text.card.emptyHint")}</span>
            </div>
          ) : (
            <div
              className="content-card-body nowheel"
              tabIndex={0}
              role="region"
              aria-label={t("text.card.bodyLabel", { "0": label })}
              onDoubleClick={beginEditing}
            >
              {/* Reading and editing have separate gestures. Only the actual editor owns text selection. */}
              <p className="content-card-text">{text}</p>
            </div>
          )}
        </>
      )}
    </ArtifactCardFrame>
  );
}
