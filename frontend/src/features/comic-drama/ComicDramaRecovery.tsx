import { useEffect, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { getComicDramaRevision, type ComicDramaWorkspace } from "@/shared/api/comicDrama";
import { createClientId } from "@/shared/lib/clientId";
import { formatDate, t } from "@/shared/i18n";
import { Button } from "@/shared/ui/primitives/button";
import { Notice } from "@/shared/ui/PagePrimitives";
import { backupDraft, readBackups, removeBackup, type RecoveryCopy } from "./comicDramaBackup";
import { useComicDramaDrafts, type DramaDraft } from "./comicDramaDraft";

export const DRAMA_AUTOSAVE_MS = 5000;

export function ComicDramaRecovery({
  scope,
  projectId,
  saved,
  draft,
  busy,
  onRecover,
}: {
  scope: string;
  projectId: string;
  saved: ComicDramaWorkspace;
  draft?: DramaDraft;
  busy: boolean;
  onRecover: () => void;
}) {
  const [failed, setFailed] = useState(false);
  const [dismissed, setDismissed] = useState<string[]>([]);
  const [changed, setChanged] = useState(false);
  const copies = useQuery({
    queryKey: ["comic-drama-recovery", scope],
    queryFn: () => readBackups(scope),
    retry: false,
    staleTime: Infinity,
    gcTime: 0,
  });
  useEffect(() => {
    if (!draft) return;
    const own = copies.data?.find(copy => copy.id === draft.slot);
    if (own) {
      setDismissed(current => (current.includes(own.stamp) ? current : [...current, own.stamp]));
    }
    let active = true;
    void backupDraft(scope, draft).then(
      () => {
        if (active) setFailed(false);
      },
      () => {
        if (active) setFailed(true);
      },
    );
    return () => {
      active = false;
    };
  }, [scope, draft, copies.data]);

  const action = useMutation({
    mutationFn: async ({ copy, restore }: { copy: RecoveryCopy; restore: boolean }) => {
      setChanged(false);
      if (restore) {
        const base =
          copy.baseVersion === saved.version
            ? saved
            : copy.baseVersion === 0
              ? { version: 0, document: { style: "", narrationVoice: "", chapters: [], episodes: [], references: [] } }
              : await getComicDramaRevision(projectId, copy.baseVersion);
        const branch = { slot: createClientId(), base, document: copy.document, manual: true };
        const store = useComicDramaDrafts.getState();
        if (store.drafts[scope]) return;
        // Refetch after loading the base. The old tab may have saved, changed or
        // discarded the branch while this recovery prompt was open.
        const fresh = await copies.refetch({ throwOnError: true });
        if (!fresh.data?.some(item => item.id === copy.id && item.stamp === copy.stamp)) {
          setChanged(true);
          return;
        }
        if (useComicDramaDrafts.getState().drafts[scope]) return;
        store.recover(scope, branch);
        onRecover();
        // Never drop the only durable copy before its replacement is committed.
        await backupDraft(scope, branch);
      }
      if (!(await removeBackup(copy.id, copy))) {
        setChanged(true);
        await copies.refetch();
        return;
      }
      setDismissed(current => [...current, copy.stamp]);
    },
  });
  const available = copies.data?.filter(copy => !dismissed.includes(copy.stamp) && copy.id !== draft?.slot);
  if (copies.error || failed)
    return (
      <Notice tone="warning">
        {t("comicDrama.backupUnavailable")}
        {copies.error && typeof indexedDB !== "undefined" ? (
          <Button type="button" size="sm" variant="outline" onClick={() => void copies.refetch()}>
            {t("common.retryRead")}
          </Button>
        ) : null}
      </Notice>
    );
  if (draft) return null;
  if (!available?.length) return changed ? <Notice>{t("comicDrama.backupChanged")}</Notice> : null;
  return (
    <Notice title={t("comicDrama.backupFound")} tone="warning">
      <p>{t(changed ? "comicDrama.backupChanged" : "comicDrama.backupExplain")}</p>
      {available.map(copy => (
        <div className="comic-drama-actions" key={copy.id}>
          <span>
            {formatDate(new Date(copy.updated))} · v{copy.baseVersion} · {copy.document.episodes[0]?.title}
          </span>
          <Button
            type="button"
            size="sm"
            disabled={busy || action.isPending}
            onClick={() => action.mutate({ copy, restore: true })}
          >
            {t("comicDrama.backupRecover")}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={busy || action.isPending}
            onClick={() => action.mutate({ copy, restore: false })}
          >
            {t("comicDrama.backupDiscard")}
          </Button>
        </div>
      ))}
      {action.error ? <span role="alert">{action.error.message}</span> : null}
    </Notice>
  );
}
