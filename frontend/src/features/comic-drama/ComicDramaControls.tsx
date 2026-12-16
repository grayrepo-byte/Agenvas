import { useContext, useId, type ReactNode } from "react";
import { CaretDown, CaretUp, Trash } from "@/shared/ui/icons";
import { t } from "@/shared/i18n";
import { Button } from "@/shared/ui/primitives/button";
import { Field, FieldLabel } from "@/shared/ui/primitives/field";
import { Input } from "@/shared/ui/primitives/input";
import { Textarea } from "@/shared/ui/primitives/textarea";
import { ComicDramaReadOnly } from "./comicDramaReadOnly";

export function DramaField({ label, children }: { label: string; children: (id: string) => ReactNode }) {
  const id = useId();
  return (
    <Field>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      {children(id)}
    </Field>
  );
}

export function TextField({
  label,
  value,
  onChange,
  multiline = false,
  maxLength,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  multiline?: boolean;
  maxLength?: number;
}) {
  const readOnly = useContext(ComicDramaReadOnly);
  return (
    <DramaField label={label}>
      {id =>
        multiline ? (
          <Textarea
            id={id}
            value={value}
            readOnly={readOnly}
            maxLength={maxLength}
            rows={4}
            onChange={event => onChange(event.target.value)}
          />
        ) : (
          <Input
            id={id}
            value={value}
            readOnly={readOnly}
            maxLength={maxLength}
            onChange={event => onChange(event.target.value)}
          />
        )
      }
    </DramaField>
  );
}

export function NumberField({
  label,
  value,
  min,
  max,
  step,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (value: number) => void;
}) {
  const readOnly = useContext(ComicDramaReadOnly);
  return (
    <DramaField label={label}>
      {id => (
        <Input
          id={id}
          type="number"
          value={value}
          readOnly={readOnly}
          min={min}
          max={max}
          step={step}
          onChange={event => {
            if (Number.isFinite(event.target.valueAsNumber)) onChange(event.target.valueAsNumber);
          }}
        />
      )}
    </DramaField>
  );
}

export function CollectionActions({
  item,
  index,
  length,
  onMove,
  onRemove,
}: {
  item: string;
  index: number;
  length: number;
  onMove: (offset: number) => void;
  onRemove: () => void;
}) {
  const readOnly = useContext(ComicDramaReadOnly);
  return (
    <div className="comic-drama-actions">
      <Button
        variant="ghost"
        size="icon-sm"
        type="button"
        disabled={readOnly || index <= 0}
        aria-label={t("comicDrama.moveUp", { 0: item })}
        title={t("comicDrama.moveUp", { 0: item })}
        onClick={() => onMove(-1)}
      >
        <CaretUp aria-hidden />
      </Button>
      <Button
        variant="ghost"
        size="icon-sm"
        type="button"
        disabled={readOnly || index >= length - 1}
        aria-label={t("comicDrama.moveDown", { 0: item })}
        title={t("comicDrama.moveDown", { 0: item })}
        onClick={() => onMove(1)}
      >
        <CaretDown aria-hidden />
      </Button>
      <Button
        variant="ghost"
        size="icon-sm"
        type="button"
        disabled={readOnly}
        aria-label={t("comicDrama.remove", { 0: item })}
        title={t("comicDrama.remove", { 0: item })}
        onClick={onRemove}
      >
        <Trash aria-hidden />
      </Button>
    </div>
  );
}
