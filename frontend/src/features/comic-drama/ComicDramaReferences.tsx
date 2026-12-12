import { useContext, useState } from "react";
import type { ComicDramaDocument, ComicDramaReference } from "@/shared/api/comicDrama";
import { t } from "@/shared/i18n";
import { createClientId } from "@/shared/lib/clientId";
import { Button } from "@/shared/ui/primitives/button";
import { Checkbox } from "@/shared/ui/primitives/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/shared/ui/primitives/dialog";
import { Field, FieldGroup, FieldLabel } from "@/shared/ui/primitives/field";
import { EmptyState, Panel } from "@/shared/ui/PagePrimitives";
import { Select } from "@/shared/ui/Select";
import { DramaField, TextField } from "./ComicDramaControls";
import { ComicDramaCharacterLooks } from "./ComicDramaCharacterLooks";
import { DramaResourcePreview, type ChosenResource } from "./ComicDramaResourcePicker";
import type { PickDramaResource, ResolveDramaResource } from "./ComicDramaScript";
import { ComicDramaReadOnly } from "./comicDramaReadOnly";
import { replaceById, type DramaUpdate } from "./comicDramaDraft";

export function ComicDramaReferences({
  projectId,
  document,
  onUpdate,
  onPick,
  resolve,
}: {
  projectId: string;
  document: ComicDramaDocument;
  onUpdate: (update: DramaUpdate) => void;
  onPick: PickDramaResource;
  resolve: ResolveDramaResource;
}) {
  const readOnly = useContext(ComicDramaReadOnly);
  const [replacement, setReplacement] = useState<{ reference: ComicDramaReference; next: ChosenResource }>();
  const [targets, setTargets] = useState<string[]>([]);
  const updateReference = (id: string, patch: Partial<ComicDramaReference>) =>
    onUpdate(value => ({
      ...value,
      references: replaceById(value.references, id, reference => ({ ...reference, ...patch })),
    }));

  const affected = replacement
    ? document.episodes.flatMap(episode =>
        episode.shots.flatMap(shot =>
          shot.referenceVersionIds.includes(replacement.reference.versionId)
            ? [{ key: `${episode.id}/${shot.id}`, episode, shot }]
            : [],
        ),
      )
    : [];

  function applyReplacement() {
    if (!replacement) return;
    const { reference, next } = replacement;
    const selected = new Set(targets);
    onUpdate(value => ({
      ...value,
      references: replaceById(value.references, reference.id, item => ({ ...item, versionId: next.versionId })),
      episodes: value.episodes.map(episode => ({
        ...episode,
        shots: episode.shots.map(shot =>
          selected.has(`${episode.id}/${shot.id}`)
            ? {
                ...shot,
                referenceVersionIds: [
                  ...new Set(shot.referenceVersionIds.map(id => (id === reference.versionId ? next.versionId : id))),
                ],
              }
            : shot,
        ),
      })),
    }));
    setReplacement(undefined);
  }
  return (
    <section className="comic-drama-stack">
      <Panel title={t("comicDrama.settings")}>
        <FieldGroup className="comic-drama-field-row">
          <TextField
            label={t("comicDrama.style")}
            value={document.style}
            onChange={style => onUpdate(value => ({ ...value, style }))}
            maxLength={2000}
          />
          <TextField
            label={t("comicDrama.narrationVoice")}
            value={document.narrationVoice}
            onChange={narrationVoice => onUpdate(value => ({ ...value, narrationVoice }))}
            maxLength={240}
          />
        </FieldGroup>
        <TextField
          label={t("comicDrama.narrativePreference")}
          value={document.narrativePreference ?? ""}
          onChange={narrativePreference => onUpdate(value => ({ ...value, narrativePreference }))}
          maxLength={2000}
          multiline
        />
      </Panel>
      <ComicDramaCharacterLooks projectId={projectId} document={document} onUpdate={onUpdate} />
      <Panel
        title={t("comicDrama.sharedReferences")}
        actions={
          <Button
            type="button"
            variant="outline"
            disabled={readOnly}
            onClick={() =>
              onPick("IMAGE", resource =>
                onUpdate(value => ({
                  ...value,
                  references: [
                    ...value.references,
                    { id: createClientId(), title: resource.title, kind: "SCENE", versionId: resource.versionId },
                  ],
                })),
              )
            }
          >
            {t("storyboard.chooseReference")}
          </Button>
        }
      >
        {document.references.length ? (
          <ul className="comic-drama-edit-list">
            {document.references.map(reference => {
              const resource = resolve(reference.versionId);
              const used = document.episodes.flatMap(episode =>
                episode.shots.filter(shot => shot.referenceVersionIds.includes(reference.versionId)),
              );
              return (
                <li className="comic-drama-stack" key={reference.id}>
                  {resource ? <DramaResourcePreview projectId={projectId} resource={resource} /> : null}
                  <FieldGroup className="comic-drama-field-row">
                    <TextField
                      label={t("storyboard.field.title")}
                      value={reference.title}
                      onChange={title => updateReference(reference.id, { title })}
                      maxLength={240}
                    />
                    <DramaField label={t("comicDrama.referenceKind")}>
                      {id => (
                        <Select
                          id={id}
                          value={reference.kind}
                          disabled={readOnly}
                          onChange={event =>
                            updateReference(reference.id, {
                              kind: event.target.value === "PROP" ? "PROP" : "SCENE",
                            })
                          }
                        >
                          <option value="SCENE">{t("comicDrama.scene")}</option>
                          <option value="PROP">{t("comicDrama.prop")}</option>
                        </Select>
                      )}
                    </DramaField>
                  </FieldGroup>
                  {used.length ? (
                    <p className="ui-muted">
                      {t("comicDrama.referencesUsed", { 0: used.map(shot => shot.title).join(", ") })}
                    </p>
                  ) : null}
                  <div className="comic-drama-actions">
                    <Button
                      type="button"
                      variant="outline"
                      disabled={readOnly}
                      onClick={() =>
                        onPick("IMAGE", next => {
                          if (reference.versionId === next.versionId) return;
                          setTargets([]);
                          setReplacement({ reference, next });
                        })
                      }
                    >
                      {t("comicDrama.replaceReference")}
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      disabled={readOnly}
                      onClick={() =>
                        onUpdate(value => ({
                          ...value,
                          references: value.references.filter(item => item.id !== reference.id),
                        }))
                      }
                    >
                      {t("storyboard.remove")}
                    </Button>
                  </div>
                </li>
              );
            })}
          </ul>
        ) : (
          <EmptyState title={t("comicDrama.noReferences")} />
        )}
      </Panel>
      {replacement && !readOnly ? (
        <Dialog
          open
          onOpenChange={open => {
            if (!open) setReplacement(undefined);
          }}
        >
          <DialogContent className="app-page comic-drama-dialog">
            <DialogHeader>
              <DialogTitle>{t("comicDrama.replaceReference")}</DialogTitle>
              <DialogDescription>{t("comicDrama.referenceImpact")}</DialogDescription>
            </DialogHeader>
            <DramaResourcePreview projectId={projectId} resource={replacement.next} />
            <FieldGroup>
              {affected.map(({ key, episode, shot }) => (
                <Field key={key} orientation="horizontal" className="comic-drama-checkbox">
                  <Checkbox
                    id={`comic-reference-${shot.id}`}
                    checked={targets.includes(key)}
                    onCheckedChange={checked =>
                      setTargets(current =>
                        checked === true ? [...current, key] : current.filter(item => item !== key),
                      )
                    }
                  />
                  <FieldLabel htmlFor={`comic-reference-${shot.id}`}>
                    {episode.title} · {shot.title}
                  </FieldLabel>
                </Field>
              ))}
            </FieldGroup>
            <DialogFooter>
              <Button type="button" variant="ghost" onClick={() => setReplacement(undefined)}>
                {t("common.cancel")}
              </Button>
              <Button type="button" onClick={applyReplacement}>
                {t(targets.length ? "comicDrama.updateReferencesAndShots" : "comicDrama.updateReferenceOnly")}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      ) : null}
    </section>
  );
}
