import {
  ArrowUpRight,
  ImageSquare,
  MagnifyingGlass,
  MagnifyingGlassMinus,
  MusicNotes,
  TextT,
  User,
  VideoCamera,
  X,
} from "@/shared/ui/icons";
import { useRef, useState } from "react";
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
import { canvasGroupNodeId, type CanvasGroupModel } from "./canvasGroups";

export function CanvasNodeSearch({
  disabled,
  items,
  groups,
  groupIdForItem,
  groupsLoading,
  onRetryGroups,
  onLocate,
}: {
  disabled: boolean;
  items: CanvasItem[];
  groups: CanvasGroupModel[];
  groupIdForItem: (item: CanvasItem) => CanvasItem["groupId"];
  groupsLoading: boolean;
  onRetryGroups: () => void;
  onLocate: (targetId: string) => void;
}) {
  useLocale();
  const [open, setOpen] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const title = t("canvas.search.title");
  const queryLabel = t("canvas.search.query");
  const groupsById = open ? new Map(groups.map(group => [group.id, group])) : undefined;
  const entries = open
    ? items.map(item => {
        const groupId = groupIdForItem(item);
        const group = groupId ? groupsById?.get(groupId) : undefined;
        return { item, group, unresolvedGroup: Boolean(groupId && !group) };
      })
    : [];
  const hasUnresolvedGroups = entries.some(entry => entry.unresolvedGroup);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="ghost" size="sm" className="max-sm:w-8 max-sm:px-0" aria-label={title} disabled={disabled}>
          <MagnifyingGlass aria-hidden="true" data-icon="inline-start" />
          <span className="max-sm:hidden">{title}</span>
        </Button>
      </DialogTrigger>
      <DialogContent
        className="canvas-node-search gap-0 overflow-hidden p-0 sm:max-w-xl"
        showCloseButton={false}
        onEscapeKeyDown={event => {
          if (event.isComposing || event.keyCode === 229) event.preventDefault();
        }}
      >
        <DialogHeader className="px-5 pt-4 pb-3 pr-14 text-left">
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription className="sr-only">{t("canvas.search.description")}</DialogDescription>
        </DialogHeader>
        {open ? (
          <Command label={queryLabel} className="h-auto min-h-0 rounded-none px-3">
            <CommandInput ref={input} placeholder={queryLabel} className="min-w-0" />
            <CommandList label={title} className="mt-2 min-h-0 max-h-[22rem] pb-2">
              {!hasUnresolvedGroups ? (
                <CommandEmpty
                  role="status"
                  className="flex flex-col items-center gap-2 py-8 text-sm text-muted-foreground"
                >
                  <MagnifyingGlassMinus aria-hidden="true" className="size-6" />
                  {t(items.length ? "canvas.search.empty" : "canvas.search.emptyCanvas")}
                </CommandEmpty>
              ) : null}
              {entries.map(({ item, group, unresolvedGroup }) => {
                const presentation = item.characterNode
                  ? { label: "canvas.search.character" as const, icon: User }
                  : item.artifact && NODE_TYPES[item.artifact.kind];
                if (!presentation) return null;
                const { label, icon: TypeIcon } = presentation;
                const type = t(label);
                const keywords = group ? [item.title, type, group.name] : [item.title, type];
                const groupLabel = group?.collapsed
                  ? t("canvas.search.collapsedGroup", { group: group.name })
                  : group?.name;
                // cmdk 只在注册选项时索引关键词，分组返回后重新注册该选项。
                return (
                  <CommandItem
                    key={JSON.stringify([item.id, unresolvedGroup, ...keywords])}
                    value={item.id}
                    keywords={keywords}
                    disabled={unresolvedGroup}
                    className="group cursor-pointer px-2 py-2"
                    onSelect={() => {
                      if (unresolvedGroup) return;
                      onLocate(group?.collapsed ? canvasGroupNodeId(group.id) : item.id);
                      setOpen(false);
                    }}
                  >
                    <span
                      aria-hidden="true"
                      className="grid size-9 shrink-0 place-items-center rounded-md bg-[var(--ui-surface-raised)]"
                    >
                      <TypeIcon className="size-5 text-[var(--ui-text-secondary)] group-data-[selected=true]:text-[var(--ui-accent-text)]" />
                    </span>
                    <span className="min-w-0 flex-1 wrap-anywhere">
                      <span className="block font-medium">{item.title}</span>
                      <span className="block text-xs text-muted-foreground">
                        {groupLabel ? `${type} · ${groupLabel}` : type}
                      </span>
                    </span>
                    <ArrowUpRight
                      aria-hidden="true"
                      className="size-4 text-[var(--ui-accent-text)] opacity-0 group-data-[selected=true]:opacity-100"
                    />
                  </CommandItem>
                );
              })}
            </CommandList>
          </Command>
        ) : null}
        <div>
          {hasUnresolvedGroups ? (
            <div className="flex flex-wrap items-center justify-between gap-2 px-5 pb-3 text-sm text-muted-foreground">
              <p role="status">
                {t(groupsLoading ? "canvas.search.groupsLoading" : "canvas.search.groupsUnavailable")}
              </p>
              {groupsLoading ? null : (
                <Button
                  variant="ghost"
                  size="sm"
                  type="button"
                  onClick={() => {
                    input.current?.focus();
                    onRetryGroups();
                  }}
                >
                  {t("common.retryRead")}
                </Button>
              )}
            </div>
          ) : null}
          <div className="flex flex-wrap gap-x-4 gap-y-1 border-t px-5 py-2.5 text-xs text-muted-foreground [@media(pointer:coarse)]:hidden [&_kbd]:rounded-sm [&_kbd]:border [&_kbd]:bg-[var(--ui-surface-raised)] [&_kbd]:px-1 [&_kbd]:text-foreground">
            <span>
              <kbd>↑</kbd> <kbd>↓</kbd> {t("canvas.search.browse")}
            </span>
            <span>
              <kbd>Enter</kbd> {t("canvas.feedback.locate")}
            </span>
            <span>
              <kbd>Esc</kbd> {t("common.close")}
            </span>
          </div>
        </div>
        <DialogClose asChild>
          <Button variant="ghost" size="icon-sm" className="absolute top-2.5 right-3" aria-label={t("common.close")}>
            <X aria-hidden="true" />
          </Button>
        </DialogClose>
      </DialogContent>
    </Dialog>
  );
}

const NODE_TYPES = {
  TEXT: { label: "common.text", icon: TextT },
  IMAGE: { label: "common.image", icon: ImageSquare },
  VIDEO: { label: "common.video", icon: VideoCamera },
  AUDIO: { label: "common.audio", icon: MusicNotes },
} as const;
