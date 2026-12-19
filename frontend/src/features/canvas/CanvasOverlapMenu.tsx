import { useRef } from "react";
import { t, useLocale } from "../../shared/i18n";
import { ImageSquare, LockSimple, MusicNotes, Stack, TextT, UserCircle, VideoCamera } from "../../shared/ui/icons";
import { Button } from "../../shared/ui/primitives/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "../../shared/ui/primitives/dropdown-menu";
import type { CanvasItem } from "../../shared/api/client";
import { readContentText } from "../../shared/media/artifactContent";
import { MediaVersionThumbnail } from "./MediaVersionPicker";

type OverlappingCard = { item: CanvasItem; kindLabel: string };
const icons = { TEXT: TextT, IMAGE: ImageSquare, AUDIO: MusicNotes, VIDEO: VideoCamera };

/** A single entry on the focused toolbar, including for cards entirely behind the active card. */
export function CanvasOverlapMenu({
  cards,
  activeId,
  onPick,
}: {
  cards: OverlappingCard[];
  activeId: string;
  onPick: (id: string) => HTMLElement | undefined;
}) {
  useLocale();
  const destination = useRef<HTMLElement | undefined>(undefined);
  const label = t("canvas.overlap.choose", { count: cards.length });
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" variant="ghost" size="sm" aria-label={label} title={label}>
          <Stack data-icon="inline-start" />
          {cards.length}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        className="nodrag nopan nokey nowheel canvas-overlap-menu"
        align="start"
        // Portalled menu events still bubble through the old React Flow node.
        onClick={event => event.stopPropagation()}
        onDoubleClick={event => event.stopPropagation()}
        onKeyDown={event => event.stopPropagation()}
        aria-label={label}
        onCloseAutoFocus={event => {
          // The old toolbar unmounts on switch. Escape still returns to its original button.
          if (!destination.current) return;
          event.preventDefault();
          destination.current.focus({ preventScroll: true });
        }}
      >
        <DropdownMenuLabel>{t("canvas.overlap.title")}</DropdownMenuLabel>
        <DropdownMenuRadioGroup
          value={activeId}
          onValueChange={id => {
            if (id === activeId) return;
            destination.current = onPick(id);
          }}
        >
          <OverlapRows cards={cards} />
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

// Radix mounts this subtree only on open, so selecting a dense stack does no preview work.
function OverlapRows({ cards }: { cards: OverlappingCard[] }) {
  return cards.map(({ item, kindLabel }, index) => {
    const Icon = item.artifact ? icons[item.artifact.kind] : UserCircle;
    const assetId = readContentText(item.selectedVersion?.content, "assetId");
    const preview =
      item.artifact?.kind === "TEXT"
        ? readContentText(item.artifact.resourceDefaultVersion?.content, "text").trim().slice(0, 80)
        : "";
    return (
      <DropdownMenuRadioItem
        key={item.id}
        value={item.id}
        textValue={item.title}
        title={preview ? `${item.title}\n${preview}` : item.title}
        className={item.artifact ? `canvas-kind-${item.artifact.kind}` : undefined}
      >
        {assetId && item.artifact && (item.artifact.kind === "IMAGE" || item.artifact.kind === "VIDEO") ? (
          <MediaVersionThumbnail projectId={item.artifact.projectId} assetId={assetId} kind={item.artifact.kind} />
        ) : (
          <Icon aria-hidden className="canvas-overlap-icon" />
        )}
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="flex min-w-0 items-center gap-2">
            <span className="truncate">{item.title}</span>
            {item.locked && <LockSimple aria-label={t("canvas.card.locked")} />}
            <span className="canvas-overlap-kind">{kindLabel}</span>
            <span className="canvas-overlap-number">{index + 1}</span>
          </span>
          {preview && <span className="canvas-overlap-preview truncate">{preview}</span>}
        </span>
      </DropdownMenuRadioItem>
    );
  });
}
