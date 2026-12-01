import { MagnifyingGlass, X } from "@/shared/ui/icons";
import { useState } from "react";
import type { CanvasItem } from "../../shared/api/client";
import { t, useLocale } from "../../shared/i18n";
import { Button } from "../../shared/ui/primitives/button";
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from "../../shared/ui/primitives/command";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "../../shared/ui/primitives/dialog";
import type { CanvasGroupModel } from "./canvasGroups";

export function CanvasNodeSearch({
  disabled,
  items,
  groups,
  onLocate,
}: {
  disabled: boolean;
  items: CanvasItem[];
  groups: CanvasGroupModel[];
  onLocate: (itemId: string) => void;
}) {
  useLocale();
  const [open, setOpen] = useState(false);
  const title = t("canvas.search.title");
  const queryLabel = t("canvas.search.query");
  const groupsById = open ? new Map(groups.map(group => [group.id, group])) : undefined;

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="ghost" size="icon-sm" aria-label={title} title={title} disabled={disabled}>
          <MagnifyingGlass aria-hidden="true" />
        </Button>
      </DialogTrigger>
      <DialogContent
        showCloseButton={false}
        onEscapeKeyDown={event => {
          if (event.isComposing || event.keyCode === 229) event.preventDefault();
        }}
      >
        <DialogHeader className="pr-8 text-left">
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription className="sr-only">{t("canvas.search.description")}</DialogDescription>
        </DialogHeader>
        {open ? (
          <Command label={queryLabel}>
            <CommandInput placeholder={queryLabel} />
            <CommandList label={title} className="max-h-[min(300px,55dvh)]">
              <CommandEmpty role="status">{t("canvas.search.empty")}</CommandEmpty>
              {items.map(item => {
                const typeLabel = item.characterNode
                  ? "canvas.search.character"
                  : item.artifact && NODE_TYPE_LABELS[item.artifact.kind];
                if (!typeLabel) return null;
                const type = t(typeLabel);
                const group = item.groupId ? groupsById?.get(item.groupId) : undefined;
                const groupLabel = group?.collapsed
                  ? t("canvas.search.collapsedGroup", { group: group.name })
                  : group?.name;
                return (
                  <CommandItem
                    key={item.id}
                    value={item.id}
                    keywords={group ? [item.title, type, group.name] : [item.title, type]}
                    className="items-start gap-1"
                    onSelect={() => {
                      setOpen(false);
                      onLocate(item.id);
                    }}
                  >
                    <span className="min-w-0 wrap-anywhere">
                      <span className="block">{item.title}</span>
                      <span className="block text-xs text-muted-foreground">
                        {groupLabel ? `${type} · ${groupLabel}` : type}
                      </span>
                    </span>
                  </CommandItem>
                );
              })}
            </CommandList>
          </Command>
        ) : null}
        <DialogClose asChild>
          <Button variant="ghost" size="icon-sm" className="absolute top-4 right-4" aria-label={t("common.close")}>
            <X aria-hidden="true" />
          </Button>
        </DialogClose>
      </DialogContent>
    </Dialog>
  );
}

const NODE_TYPE_LABELS = {
  TEXT: "common.text",
  IMAGE: "common.image",
  VIDEO: "common.video",
  AUDIO: "common.audio",
} as const;
