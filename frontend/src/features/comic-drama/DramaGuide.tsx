import { useState } from "react";
import type { ComicDramaDocument } from "@/shared/api/comicDrama";
import { t } from "@/shared/i18n";
import { Dialog } from "@/shared/ui/Dialog";
import { PaintBrush } from "@/shared/ui/icons";
import { Notice } from "@/shared/ui/PagePrimitives";
import { Button } from "@/shared/ui/primitives/button";
import { Field, FieldLabel } from "@/shared/ui/primitives/field";
import { Textarea } from "@/shared/ui/primitives/textarea";
import type { DramaUpdate } from "./comicDramaDraft";

type Guide = { style: string; continuity: string };

export function DramaGuide({
  document,
  patch,
  disabled,
}: {
  document: ComicDramaDocument;
  patch: (update: DramaUpdate) => void;
  disabled: boolean;
}) {
  const [draft, setDraft] = useState<{ original: Guide; value: Guide }>();
  const original = { style: document.style, continuity: document.continuity ?? "" };
  const conflict =
    draft && (original.style !== draft.original.style || original.continuity !== draft.original.continuity);
  const changed = draft && (original.style !== draft.value.style || original.continuity !== draft.value.continuity);
  return (
    <>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="drama-guide"
        title={t("drama.guideTitle")}
        aria-label={t("drama.guideTitle")}
        disabled={disabled}
        onClick={() => setDraft({ original, value: original })}
      >
        <PaintBrush aria-hidden />
        <span>{t("drama.guideTitle")}</span>
      </Button>
      {draft ? (
        <Dialog
          title={t("drama.guideTitle")}
          description={t("drama.guideHint")}
          onClose={() => setDraft(undefined)}
          onSubmit={event => {
            event.preventDefault();
            if (disabled || conflict || !changed) return;
            patch(current => ({ ...current, ...draft.value }));
            setDraft(undefined);
          }}
          footer={
            <>
              <Button type="button" variant="outline" onClick={() => setDraft(undefined)}>
                {t("common.cancel")}
              </Button>
              <Button type="submit" disabled={disabled || conflict || !changed}>
                {t("drama.guideApply")}
              </Button>
            </>
          }
        >
          <Field>
            <FieldLabel htmlFor="drama-guide-style">{t("comicDrama.style")}</FieldLabel>
            <Textarea
              id="drama-guide-style"
              rows={3}
              maxLength={2000}
              value={draft.value.style}
              onChange={event => setDraft({ ...draft, value: { ...draft.value, style: event.target.value } })}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor="drama-guide-continuity">{t("drama.continuity")}</FieldLabel>
            <Textarea
              id="drama-guide-continuity"
              rows={7}
              maxLength={2000}
              value={draft.value.continuity}
              placeholder={t("drama.continuityPlaceholder")}
              onChange={event => setDraft({ ...draft, value: { ...draft.value, continuity: event.target.value } })}
            />
          </Field>
          {conflict ? <Notice tone="warning">{t("drama.guideConflict")}</Notice> : null}
        </Dialog>
      ) : null}
    </>
  );
}
