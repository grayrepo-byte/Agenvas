import { Plus, X } from "@/shared/ui/icons";
import { MediaThumbnail } from "@/shared/ui/MediaThumbnail";
import { UiArtwork } from "@/shared/ui/UiArtwork";
import { cn } from "cn";
import { Fragment, useEffect, useId, useRef, useState, type CSSProperties } from "react";
import { creatorInputMapping, type CreatorInputDefinition, type CreatorInputField } from "../../shared/creatorInputs";
import { t, useLocale } from "../../shared/i18n";
import { isAudioFile, isVideoFile, MEDIA_FILE_ACCEPT } from "../../shared/mediaFiles";
import { Dialog } from "../../shared/ui/Dialog";
import { Select } from "../../shared/ui/Select";
import { Button } from "../../shared/ui/primitives/button";
import { Empty, EmptyDescription, EmptyHeader } from "../../shared/ui/primitives/empty";
import { Field, FieldError, FieldGroup, FieldLabel } from "../../shared/ui/primitives/field";
import { Input } from "../../shared/ui/primitives/input";
import { CreatorNumberInput } from "../../shared/ui/CreatorNumberInput";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "../../shared/ui/primitives/table";
import { Textarea } from "../../shared/ui/primitives/textarea";
import {
  evaluateWorkflowFields,
  isWorkflowMediaField,
  workflowFieldValue,
  workflowNumericBounds,
  WORKFLOW_DEFAULT_MAX_LENGTH,
  type WorkflowChoice,
  type WorkflowValue,
} from "./workflowFields";
import { MediaReferenceSourceMenu, type MediaReferenceSource } from "./MediaReferenceSourceMenu";
import { activeWorkflowMediaFields } from "./workflowDraft";
import { workflowFieldHint, workflowFieldLabel } from "./workflowFieldPresentation";
import "./WorkflowDraftControls.css";

export type WorkflowMediaChoice = WorkflowChoice & { thumbnailUrl?: string | null; title?: string };
type WorkflowValuesProps = {
  definition: CreatorInputDefinition;
  values: Record<string, WorkflowValue>;
  prompt: string;
  composePrompt?: (local: string) => string;
  durationSeconds: number | null | undefined;
  disabled?: boolean;
  onChange: (key: string, value: WorkflowValue | undefined) => void;
};
export type WorkflowMediaInputsProps = WorkflowValuesProps & {
  choices: WorkflowMediaChoice[];
  canvasChoices?: WorkflowMediaChoice[];
  onUpload?: (field: CreatorInputField, file: File, options?: { requireEmptySlot: boolean }) => Promise<void>;
  onBusy?: (busy: boolean) => void;
  libraryDisabled?: boolean;
  catalogEnabled?: boolean;
  pickerOpen?: boolean;
  onChooseSource: (
    field: CreatorInputField | null,
    source: Exclude<MediaReferenceSource, "upload">,
    trigger: HTMLButtonElement,
  ) => void;
};
export type WorkflowParametersDialogProps = WorkflowValuesProps & {
  open: boolean;
  onOpenChange: (open: boolean) => void;
};

function MediaPreview({ choice, kind }: { choice?: WorkflowMediaChoice; kind: CreatorInputField["type"] }) {
  return (
    <MediaThumbnail
      kind={kind === "IMAGE" ? "image" : kind === "VIDEO" ? "video" : "audio"}
      src={choice?.thumbnailUrl ?? undefined}
      loading="lazy"
    />
  );
}

function WorkflowMediaSlot({
  field,
  index,
  value,
  choices,
  canvasChoices,
  disabled,
  onChange,
  onUpload,
  onBusy,
  onChooseSource,
  libraryDisabled,
  catalogEnabled,
  pickerOpen,
}: {
  index: number;
  field: CreatorInputField;
  value: WorkflowValue | undefined;
  choices: WorkflowMediaChoice[];
  canvasChoices: WorkflowMediaChoice[];
  disabled: boolean;
  onChange: WorkflowValuesProps["onChange"];
  onUpload?: WorkflowMediaInputsProps["onUpload"];
  onBusy: (busy: boolean) => void;
  onChooseSource: WorkflowMediaInputsProps["onChooseSource"];
  libraryDisabled?: boolean;
  catalogEnabled?: boolean;
  pickerOpen?: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState("");
  // Choosing another source replaces a failed upload; cancelling a picker retains its retry.
  useEffect(() => {
    setFile(null);
    setError("");
  }, [value]);
  const fileInput = useRef<HTMLInputElement>(null);
  const labelId = useId();
  const label = workflowFieldLabel(field);
  const choice = [...choices, ...canvasChoices].find(item => item.id === value && item.kind === field.type);
  const hasValue = value !== undefined && value !== "";
  const unavailable = hasValue && (!choice || !choice.available);
  const locked = disabled || busy;
  async function upload(selected: File) {
    if (!onUpload || locked) return;
    setFile(selected);
    setBusy(true);
    setError("");
    onBusy(true);
    try {
      await onUpload(field, selected);
      setFile(null);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : t("media.runningHub.uploadFailed"));
    } finally {
      setBusy(false);
      onBusy(false);
    }
  }
  return (
    <Field
      className="workflow-media-slot"
      aria-labelledby={labelId}
      data-disabled={disabled}
      data-invalid={unavailable || !!error}
    >
      <div
        className={cn("workflow-media-tile-wrap media-draft-popover-anchor", hasValue && "media-draft-reference-chip")}
        style={hasValue ? ({ "--reference-color": "var(--ui-accent)" } as CSSProperties) : undefined}
      >
        <MediaReferenceSourceMenu
          label={t("media.workflow.chooseSlot", { "0": label })}
          className={cn(
            "workflow-media-tile",
            hasValue ? "workflow-media-filled-trigger" : "media-draft-reference-add",
          )}
          disabled={locked}
          invalid={unavailable || !!error}
          libraryDisabled={libraryDisabled}
          catalogDisabled={!catalogEnabled || field.type !== "IMAGE"}
          uploadDisabled={!onUpload}
          suspended={pickerOpen}
          title={`${label === field.label ? "" : `${label} · `}${workflowFieldHint(field)}${field.required ? " *" : ""}${choice ? ` · ${choice.label}` : hasValue ? ` · ${t("media.runningHub.savedVersionPending")}` : ""}`}
          onChoose={(source, trigger) => {
            if (source === "upload") fileInput.current?.click();
            else onChooseSource(field, source, trigger);
          }}
        >
          {hasValue ? <MediaPreview choice={choice} kind={field.type} /> : undefined}
        </MediaReferenceSourceMenu>
        {hasValue ? (
          <>
            <span className="media-draft-reference-index pointer-events-none" aria-hidden="true">
              {index + 1}
            </span>
            <Button
              type="button"
              variant="media-overlay"
              data-tone="danger"
              size="icon-sm"
              className="media-draft-reference-remove"
              disabled={locked}
              aria-label={t("media.workflow.clearSlot", { "0": label })}
              onClick={() => onChange(field.key, undefined)}
            >
              <X size={13} />
            </Button>
          </>
        ) : null}
      </div>
      <span className="sr-only" id={labelId}>
        {label}
        {field.required ? " *" : ""}
      </span>
      {onUpload ? (
        <Input
          ref={fileInput}
          type="file"
          className="media-draft-upload-input"
          aria-label={t("media.runningHub.uploadNamed", { "0": label })}
          tabIndex={-1}
          disabled={locked}
          accept={MEDIA_FILE_ACCEPT[field.type as keyof typeof MEDIA_FILE_ACCEPT]}
          onChange={event => {
            const selected = event.target.files?.[0];
            event.target.value = "";
            if (selected) void upload(selected);
          }}
        />
      ) : null}
      {unavailable ? (
        <span className="workflow-media-warning" title={t("media.runningHub.savedVersionPending")}>
          {label} · {t("media.workflow.unavailable")}
        </span>
      ) : null}
      {busy ? (
        <span role="status" className="workflow-media-status">
          {label} · {t("media.workflow.uploading")}
        </span>
      ) : null}
      {error ? (
        <FieldError className="workflow-media-error">
          {label} · {error}
          {file ? (
            <Button type="button" variant="ghost" disabled={locked} onClick={() => void upload(file)}>
              {t("media.retryUpload")}
            </Button>
          ) : null}
        </FieldError>
      ) : null}
    </Field>
  );
}

type WorkflowUploadAttempt = { field: CreatorInputField; file: File; value: WorkflowValue | undefined };

/** A single add entry assigns uploads to the first available slot of their media type. */
function WorkflowMediaAdd({
  fields,
  emptyFields,
  props,
  onBusy,
}: {
  fields: CreatorInputField[];
  emptyFields: CreatorInputField[];
  props: WorkflowMediaInputsProps;
  onBusy: (field: CreatorInputField, busy: boolean) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState<WorkflowUploadAttempt | null>(null);
  const [error, setError] = useState("");
  const latestProps = useRef(props);
  latestProps.current = props;
  const fileInput = useRef<HTMLInputElement>(null);
  const labelId = useId();
  const value = attempt
    ? workflowFieldValue(attempt.field, props.values, props.prompt, props.durationSeconds)
    : undefined;
  // Keep the file after a concurrent slot claim or a later removal so it can use a freed slot.
  // A new value selected after failure replaces the retry; closing its picker does not.
  useEffect(() => {
    if (!attempt || busy || value === attempt.value) return;
    if (value !== undefined && value !== "") {
      setAttempt(null);
      setError("");
    } else setAttempt({ ...attempt, value });
  }, [attempt, busy, value]);
  const locked = !!props.disabled || busy;
  const retryLocked = locked || !attempt || !fields.some(field => field.type === attempt.field.type);
  async function upload(selected: WorkflowUploadAttempt) {
    if (!props.onUpload || locked) return;
    setAttempt(selected);
    setBusy(true);
    setError("");
    onBusy(selected.field, true);
    try {
      await props.onUpload(selected.field, selected.file, { requireEmptySlot: true });
      setAttempt(null);
    } catch (failure) {
      const current = latestProps.current;
      setAttempt({
        ...selected,
        value: workflowFieldValue(selected.field, current.values, current.prompt, current.durationSeconds),
      });
      setError(failure instanceof Error ? failure.message : t("media.runningHub.uploadFailed"));
    } finally {
      setBusy(false);
      onBusy(selected.field, false);
    }
  }
  function uploadSelection(file: File) {
    const kind = isAudioFile(file) ? "AUDIO" : isVideoFile(file) ? "VIDEO" : "IMAGE";
    const field = emptyFields.find(candidate => candidate.type === kind);
    if (field)
      void upload({ field, file, value: workflowFieldValue(field, props.values, props.prompt, props.durationSeconds) });
    else {
      setAttempt(null);
      setError(t("media.editor.invalidMixedInputs"));
    }
  }
  const accept = [
    ...new Set(emptyFields.map(field => MEDIA_FILE_ACCEPT[field.type as keyof typeof MEDIA_FILE_ACCEPT])),
  ].join(",");
  return (
    <Field
      className="workflow-media-add"
      aria-labelledby={labelId}
      data-disabled={props.disabled}
      data-invalid={!!error}
    >
      <MediaReferenceSourceMenu
        label={t("media.editor.addVideoMediaInput")}
        catalogDisabled
        disabled={locked || !emptyFields.length}
        invalid={!!error}
        libraryDisabled={props.libraryDisabled}
        uploadDisabled={!props.onUpload}
        suspended={props.pickerOpen}
        onChoose={(source, trigger) => {
          if (source === "upload") fileInput.current?.click();
          else props.onChooseSource(null, source, trigger);
        }}
      >
        <UiArtwork kind="references" />
        <Plus className="workflow-media-add-indicator" aria-hidden />
      </MediaReferenceSourceMenu>
      <span className="sr-only" id={labelId}>
        {t("media.editor.addVideoMediaInput")}
      </span>
      {props.onUpload ? (
        <Input
          ref={fileInput}
          type="file"
          className="media-draft-upload-input"
          aria-label={t("media.editor.chooseLocalAllMedia")}
          tabIndex={-1}
          disabled={locked || !emptyFields.length}
          accept={accept}
          onChange={event => {
            const selected = event.target.files?.[0];
            event.target.value = "";
            if (selected) uploadSelection(selected);
          }}
        />
      ) : null}
      {busy && attempt ? (
        <span role="status" className="workflow-media-status">
          {workflowFieldLabel(attempt.field)} · {t("media.workflow.uploading")}
        </span>
      ) : null}
      {error ? (
        <FieldError className="workflow-media-error">
          {attempt ? `${workflowFieldLabel(attempt.field)} · ` : ""}
          {error}
          {attempt ? (
            <Button type="button" variant="ghost" disabled={retryLocked} onClick={() => void upload(attempt)}>
              {t("media.retryUpload")}
            </Button>
          ) : null}
        </FieldError>
      ) : null}
    </Field>
  );
}

/** Keep exact named assignments; only selected inputs occupy tiles beside the shared add entry. */
export function WorkflowMediaInputs(props: WorkflowMediaInputsProps) {
  useLocale();
  const uploads = useRef(new Set<string>());
  const fields = activeWorkflowMediaFields(
    props.definition,
    props.values,
    props.prompt,
    props.durationSeconds,
    props.composePrompt,
  );
  if (!fields.length) return null;
  const selectedFields = fields.filter(field => {
    const value = workflowFieldValue(field, props.values, props.prompt, props.durationSeconds);
    return value !== undefined && value !== "";
  });
  const emptyFields = fields.filter(field => !selectedFields.includes(field));
  const declaredFields = props.definition.fields.filter(isWorkflowMediaField);
  function uploadBusy(field: CreatorInputField, busy: boolean) {
    if (busy) uploads.current.add(field.key);
    else uploads.current.delete(field.key);
    props.onBusy?.(uploads.current.size > 0);
  }
  function slot(field: CreatorInputField, index: number) {
    return (
      <WorkflowMediaSlot
        key={field.key}
        field={field}
        index={index}
        value={workflowFieldValue(field, props.values, props.prompt, props.durationSeconds)}
        choices={props.choices}
        canvasChoices={props.canvasChoices ?? []}
        disabled={props.disabled ?? false}
        onChange={props.onChange}
        onUpload={props.onUpload}
        onChooseSource={props.onChooseSource}
        libraryDisabled={props.libraryDisabled}
        catalogEnabled={props.catalogEnabled}
        pickerOpen={props.pickerOpen}
        onBusy={busy => uploadBusy(field, busy)}
      />
    );
  }
  return (
    <div className="media-draft-reference-row workflow-media-inputs" aria-label={t("media.workflow.mediaInputs")}>
      <WorkflowMediaAdd fields={fields} emptyFields={emptyFields} props={props} onBusy={uploadBusy} />
      <FieldGroup
        className={cn(
          "media-draft-reference-list workflow-media-list",
          !selectedFields.length && "workflow-media-list-empty",
        )}
      >
        {selectedFields.map(field => slot(field, declaredFields.indexOf(field)))}
      </FieldGroup>
    </div>
  );
}

function WorkflowParameterControl({
  field,
  value,
  disabled,
  onChange,
}: {
  field: CreatorInputField;
  value: WorkflowValue | undefined;
  disabled: boolean;
  onChange: WorkflowValuesProps["onChange"];
}) {
  const label = `${workflowFieldLabel(field)}${field.required ? " *" : ""}`;
  const id = useId();
  let control;
  if (field.type === "SELECT")
    control = (
      <Select
        id={id}
        value={value === undefined ? "" : String(field.options?.findIndex(option => option.value === value) ?? -1)}
        disabled={disabled}
        aria-label={label}
        onChange={event =>
          onChange(
            field.key,
            event.target.value === "" ? undefined : field.options?.[Number(event.target.value)]?.value,
          )
        }
      >
        <option value="">{t("media.runningHub.selectPlaceholder")}</option>
        {field.options?.map((option, index) => (
          <option key={index} value={index}>
            {option.label}
          </option>
        ))}
      </Select>
    );
  else if (field.type === "BOOLEAN")
    control = (
      <Select
        id={id}
        value={value === undefined ? "" : String(value)}
        disabled={disabled}
        aria-label={label}
        onChange={event => onChange(field.key, event.target.value === "" ? undefined : event.target.value === "true")}
      >
        <option value="">{t("media.runningHub.useDefault")}</option>
        <option value="true">{t("common.enabled")}</option>
        <option value="false">{t("common.disabled")}</option>
      </Select>
    );
  else if (field.type === "STRING")
    control = (
      <Textarea
        id={id}
        rows={2}
        maxLength={field.maxLength ?? WORKFLOW_DEFAULT_MAX_LENGTH}
        disabled={disabled}
        aria-label={label}
        value={value === undefined ? "" : String(value)}
        onChange={event => onChange(field.key, event.target.value)}
      />
    );
  else {
    const { minimum, maximum } = workflowNumericBounds(field);
    control = (
      <CreatorNumberInput
        id={id}
        min={minimum}
        max={maximum}
        step={field.step ?? (field.type === "INTEGER" ? 1 : "any")}
        disabled={disabled}
        aria-label={label}
        value={value === undefined ? undefined : Number(value)}
        onValueChange={next => onChange(field.key, next)}
      />
    );
  }
  return (
    <Field data-disabled={disabled}>
      <FieldLabel className="sr-only" htmlFor={id}>
        {label}
      </FieldLabel>
      {control}
    </Field>
  );
}

function parameterConstraints(field: CreatorInputField) {
  const { minimum, maximum } = workflowNumericBounds(field);
  if (field.type === "STRING")
    return t("media.workflow.maxLength", { "0": field.maxLength ?? WORKFLOW_DEFAULT_MAX_LENGTH });
  if (field.type === "INTEGER" || field.type === "NUMBER")
    return [
      field.type === "INTEGER" ? t("media.workflow.integer") : t("media.workflow.number"),
      minimum !== undefined ? t("media.workflow.minimum", { "0": minimum }) : "",
      maximum !== undefined ? t("media.workflow.maximum", { "0": maximum }) : "",
    ]
      .filter(Boolean)
      .join(" · ");
  return field.type === "BOOLEAN" ? t("media.workflow.boolean") : t("media.workflow.select");
}

/** Edits persist through the draft's existing onChange path; closing needs no second save. */
export function WorkflowParameterFields({ disabled = false, ...props }: WorkflowValuesProps) {
  useLocale();
  const fields = evaluateWorkflowFields(
    props.definition,
    props.values,
    props.prompt,
    props.durationSeconds,
    props.composePrompt,
  ).activeFields.filter(field => !isWorkflowMediaField(field) && field.source !== "PROMPT");
  return fields.length ? (
    <Table className="workflow-parameters-table">
      <TableHeader>
        <TableRow>
          <TableHead>{t("media.workflow.parameter")}</TableHead>
          <TableHead>{t("media.workflow.value")}</TableHead>
          <TableHead>{t("media.workflow.constraints")}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {fields.map((field, index) => (
          <Fragment key={field.key}>
            {field.group?.trim() && field.group.trim() !== fields[index - 1]?.group?.trim() ? (
              <TableRow>
                <TableHead colSpan={3} scope="colgroup">
                  {field.group.trim()}
                </TableHead>
              </TableRow>
            ) : null}
            <TableRow>
              <TableCell>
                <strong title={workflowFieldHint(field)}>
                  {workflowFieldLabel(field)}
                  {field.required ? " *" : ""}
                </strong>
              </TableCell>
              <TableCell>
                <WorkflowParameterControl
                  field={field}
                  value={workflowFieldValue(field, props.values, props.prompt, props.durationSeconds)}
                  disabled={disabled}
                  onChange={props.onChange}
                />
              </TableCell>
              <TableCell>
                <span>{parameterConstraints(field)}</span>
                {!creatorInputMapping(field) && field.description ? (
                  <p className="ui-muted">{field.description}</p>
                ) : null}
              </TableCell>
            </TableRow>
          </Fragment>
        ))}
      </TableBody>
    </Table>
  ) : (
    <Empty>
      <EmptyHeader>
        <EmptyDescription>{t("media.workflow.noParameters")}</EmptyDescription>
      </EmptyHeader>
    </Empty>
  );
}

/** Declared provider inputs share controls with workflows without exposing transport details. */
export function WorkflowParametersDialog({
  open,
  onOpenChange,
  disabled = false,
  ...props
}: WorkflowParametersDialogProps) {
  useLocale();
  if (!open) return null;
  return (
    <Dialog
      className="workflow-parameters-dialog nodrag nowheel nopan"
      title={t("media.workflow.extendedParameters")}
      description={disabled ? t("media.workflow.readOnlyParameters") : t("media.workflow.parametersHint")}
      onClose={() => onOpenChange(false)}
      onSubmit={event => {
        event.preventDefault();
        onOpenChange(false);
      }}
      footer={
        <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
          {t("common.close")}
        </Button>
      }
    >
      <WorkflowParameterFields {...props} disabled={disabled} />
    </Dialog>
  );
}
