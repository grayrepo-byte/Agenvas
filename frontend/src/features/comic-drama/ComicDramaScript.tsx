import { useContext, useState, type ReactNode } from "react";
import { Plus } from "@/shared/ui/icons";
import { useQuery } from "@tanstack/react-query";
import { characterQueryOptions } from "../characters/characterQueries";
import type { ComicDramaEpisode } from "@/shared/api/comicDrama";
import { t } from "@/shared/i18n";
import { Button } from "@/shared/ui/primitives/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/shared/ui/primitives/dialog";
import { FieldGroup } from "@/shared/ui/primitives/field";
import { EmptyState, Notice, Panel, StatusBadge } from "@/shared/ui/PagePrimitives";
import { Select } from "@/shared/ui/Select";
import { CollectionActions, DramaField, TextField } from "./ComicDramaControls";
import { DramaResourcePreview, type ChosenResource } from "./ComicDramaResourcePicker";
import { readContentText } from "@/shared/media/artifactContent";
import {
  appendSceneLine,
  moveItem,
  newScene,
  removeLine,
  removeScene,
  replaceById,
  replaceSceneScript,
  withLineKind,
  type DramaLine,
  type DramaScene,
} from "./comicDramaDraft";
import { orderedScriptRows, readPastedDramaScript } from "./comicDramaScriptImport";
import { ComicDramaReadOnly } from "./comicDramaReadOnly";

export type PickDramaResource = (kind: ChosenResource["kind"], choose: (resource: ChosenResource) => void) => void;
export type ResolveDramaResource = (versionId: string | null) => ChosenResource | undefined;
const LINE_KINDS = ["DIALOGUE", "NARRATION"] as const;
export const LINE_LABELS = { DIALOGUE: "comicDrama.dialogue", NARRATION: "comicDrama.narration" } as const;

export function audioBasis(line: DramaLine, narrationVoice: string) {
  return JSON.stringify([
    line.kind,
    line.speaker,
    line.text,
    line.voice || (line.kind === "NARRATION" ? narrationVoice : ""),
  ]);
}

export function ComicDramaScript({
  projectId,
  episode,
  narrationVoice,
  sceneId,
  sourceAction,
  onScene,
  onUpdate,
  onPick,
  resolve,
  onOpenShots,
}: {
  projectId: string;
  episode: ComicDramaEpisode;
  narrationVoice: string;
  sceneId?: string;
  sourceAction?: ReactNode;
  onScene: (id: string) => void;
  onUpdate: (update: (episode: ComicDramaEpisode) => ComicDramaEpisode) => void;
  onPick: PickDramaResource;
  resolve: ResolveDramaResource;
  onOpenShots: () => void;
}) {
  const readOnly = useContext(ComicDramaReadOnly);
  const [importing, setImporting] = useState(false);
  const scene = episode.scenes.find(item => item.id === sceneId) ?? episode.scenes[0];
  const characters = useQuery({
    ...characterQueryOptions(projectId),
    enabled: Boolean(scene),
  });
  const characterOptions = characters.data?.characters.filter(character => !character.archived) ?? [];
  const changeScenes = (update: (scenes: ComicDramaEpisode["scenes"]) => ComicDramaEpisode["scenes"]) =>
    onUpdate(value => ({ ...value, scenes: update(value.scenes) }));
  function addScene() {
    const created = newScene();
    changeScenes(scenes => [...scenes, created]);
    onScene(created.id);
  }
  return (
    <div className="comic-drama-columns">
      <Panel title={t("comicDrama.scenes")} className="comic-drama-index" actions={scene ? undefined : sourceAction}>
        <ol>
          {episode.scenes.map((item, index) => (
            <li key={item.id}>
              <Button
                type="button"
                variant={item.id === scene?.id ? "secondary" : "ghost"}
                aria-pressed={item.id === scene?.id}
                onClick={() => onScene(item.id)}
              >
                <span className="truncate">
                  {index + 1}. {item.title}
                </span>
              </Button>
              <CollectionActions
                item={item.title}
                index={index}
                length={episode.scenes.length}
                onMove={offset => changeScenes(items => moveItem(items, index, offset))}
                onRemove={() => onUpdate(value => removeScene(value, item))}
              />
            </li>
          ))}
        </ol>
        <Button type="button" variant="outline" disabled={readOnly} onClick={addScene}>
          <Plus data-icon="inline-start" aria-hidden />
          {t("comicDrama.newScene")}
        </Button>
        <Button type="button" variant="ghost" disabled={readOnly} onClick={() => setImporting(true)}>
          {t("comicDrama.importScript")}
        </Button>
      </Panel>
      {scene ? (
        <section className="comic-drama-stack">
          <Panel title={t("comicDrama.scene")} actions={sourceAction}>
            <FieldGroup>
              <TextField
                label={t("storyboard.field.title")}
                value={scene.title}
                maxLength={240}
                onChange={title => changeScenes(items => replaceById(items, scene.id, item => ({ ...item, title })))}
              />
              <div className="comic-drama-field-row">
                <TextField
                  label={t("comicDrama.location")}
                  value={scene.location}
                  maxLength={240}
                  onChange={location =>
                    changeScenes(items => replaceById(items, scene.id, item => ({ ...item, location })))
                  }
                />
                <TextField
                  label={t("comicDrama.sceneTime")}
                  value={scene.time}
                  maxLength={240}
                  onChange={time => changeScenes(items => replaceById(items, scene.id, item => ({ ...item, time })))}
                />
                <TextField
                  label={t("comicDrama.weather")}
                  value={scene.weather ?? ""}
                  maxLength={120}
                  onChange={weather =>
                    changeScenes(items => replaceById(items, scene.id, item => ({ ...item, weather })))
                  }
                />
              </div>
              <TextField
                label={t("comicDrama.action")}
                value={scene.action}
                multiline
                maxLength={20_000}
                onChange={action =>
                  changeScenes(items =>
                    replaceById(items, scene.id, item => replaceSceneScript(item, { ...item, action })),
                  )
                }
              />
            </FieldGroup>
          </Panel>
          <Panel
            title={t("comicDrama.lines")}
            actions={
              <Button
                type="button"
                variant="outline"
                disabled={readOnly}
                onClick={() => changeScenes(items => replaceById(items, scene.id, appendSceneLine))}
              >
                <Plus data-icon="inline-start" aria-hidden />
                {t("comicDrama.newLine")}
              </Button>
            }
          >
            <ol className="comic-drama-edit-list">
              {scene.lines.map((line, index) => {
                const chosen = resolve(line.audioVersionId);
                const changed = line.audioVersionId !== null && line.audioBasis !== audioBasis(line, narrationVoice);
                const patch = (fields: Partial<DramaLine>) =>
                  changeScenes(items =>
                    replaceById(items, scene.id, item => ({
                      ...item,
                      lines: replaceById(item.lines, line.id, entry => ({ ...entry, ...fields })),
                    })),
                  );
                return (
                  <li key={line.id} id={`comic-script-line-${line.id}`} className="comic-drama-stack">
                    <div className="comic-drama-row-heading">
                      <h3>
                        {index + 1}. {line.speaker || t(LINE_LABELS[line.kind])}
                      </h3>
                      {changed ? <StatusBadge tone="warning">{t("comicDrama.voiceNeedsReview")}</StatusBadge> : null}
                      <CollectionActions
                        item={line.speaker || t(LINE_LABELS[line.kind])}
                        index={index}
                        length={scene.lines.length}
                        onMove={offset =>
                          changeScenes(items =>
                            replaceById(items, scene.id, item => ({
                              ...item,
                              lines: moveItem(item.lines, index, offset),
                            })),
                          )
                        }
                        onRemove={() => onUpdate(value => removeLine(value, scene.id, line.id))}
                      />
                    </div>
                    <FieldGroup>
                      <div className="comic-drama-field-row">
                        <DramaField label={t("comicDrama.lineKind")}>
                          {id => (
                            <Select
                              id={id}
                              value={line.kind}
                              disabled={readOnly}
                              onChange={event => {
                                const kind = LINE_KINDS.find(item => item === event.target.value);
                                if (kind) patch(withLineKind(line, kind));
                              }}
                            >
                              {LINE_KINDS.map(kind => (
                                <option value={kind} key={kind}>
                                  {t(LINE_LABELS[kind])}
                                </option>
                              ))}
                            </Select>
                          )}
                        </DramaField>
                        <TextField
                          label={t("comicDrama.speaker")}
                          value={line.speaker}
                          onChange={speaker => patch({ speaker })}
                          maxLength={240}
                        />
                        <TextField
                          label={t("comicDrama.voice")}
                          value={line.voice}
                          onChange={voice => patch({ voice })}
                          maxLength={240}
                        />
                      </div>
                      {line.kind === "DIALOGUE" && characterOptions.length ? (
                        <DramaField label={t("comicDrama.characterReference")}>
                          {id => (
                            <Select
                              id={id}
                              value=""
                              disabled={readOnly}
                              onChange={event => {
                                const selected = characterOptions.find(
                                  character => character.id === event.target.value,
                                );
                                if (selected)
                                  patch({
                                    speaker: selected.content.name,
                                    voice: selected.content.voice?.speakerId ?? "",
                                  });
                              }}
                            >
                              <option value="">{t("comicDrama.chooseCharacter")}</option>
                              {characterOptions.map(character => (
                                <option key={character.id} value={character.id}>
                                  {character.content.name} · v{character.version}
                                </option>
                              ))}
                            </Select>
                          )}
                        </DramaField>
                      ) : null}
                      <TextField
                        label={t("comicDrama.lineText")}
                        value={line.text}
                        multiline
                        onChange={text => patch({ text })}
                        maxLength={4000}
                      />
                    </FieldGroup>
                    {chosen ? <DramaResourcePreview projectId={projectId} resource={chosen} /> : null}
                    <div className="comic-drama-actions">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={readOnly}
                        onClick={() =>
                          onPick("AUDIO", resource =>
                            patch({
                              audioVersionId: resource.versionId,
                              audioBasis: audioBasis(line, narrationVoice),
                            }),
                          )
                        }
                      >
                        {t(line.audioVersionId ? "comicDrama.replaceVoice" : "comicDrama.chooseVoice")}
                      </Button>
                      {line.audioVersionId ? (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          disabled={readOnly}
                          onClick={() => patch({ audioVersionId: null, audioBasis: null })}
                        >
                          {t("comicDrama.removeVoice")}
                        </Button>
                      ) : null}
                      {changed ? (
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          disabled={readOnly}
                          onClick={() => patch({ audioBasis: audioBasis(line, narrationVoice) })}
                        >
                          {t("comicDrama.keepVoice")}
                        </Button>
                      ) : null}
                    </div>
                  </li>
                );
              })}
            </ol>
          </Panel>
          <Button type="button" onClick={onOpenShots}>
            {t("comicDrama.openShots")}
          </Button>
        </section>
      ) : (
        <EmptyState
          title={t("comicDrama.noScenes")}
          action={
            <Button type="button" disabled={readOnly} onClick={addScene}>
              {t("comicDrama.newScene")}
            </Button>
          }
        />
      )}
      {importing && !readOnly ? (
        <ImportScript
          existingCount={episode.scenes.length}
          onPick={onPick}
          onClose={() => setImporting(false)}
          onAppend={scenes => {
            changeScenes(current => [...current, ...scenes]);
            if (scenes[0]) onScene(scenes[0].id);
            setImporting(false);
          }}
        />
      ) : null}
    </div>
  );
}

function ImportScript({
  existingCount,
  onPick,
  onAppend,
  onClose,
}: {
  existingCount: number;
  onPick: PickDramaResource;
  onAppend: (scenes: DramaScene[]) => void;
  onClose: () => void;
}) {
  const [input, setInput] = useState("");
  const [preview, setPreview] = useState<DramaScene[]>();
  const [invalid, setInvalid] = useState(false);
  function update(value: string) {
    setInput(value);
    setPreview(undefined);
    setInvalid(false);
  }
  function parse() {
    try {
      const scenes = readPastedDramaScript(input, t("comicDrama.newScene"));
      if (!scenes.length || existingCount + scenes.length > 100) throw new RangeError("Invalid imported scene count");
      setPreview(scenes);
      setInvalid(false);
    } catch {
      setInvalid(true);
      setPreview(undefined);
    }
  }

  return (
    <Dialog
      open
      onOpenChange={open => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="app-page comic-drama-dialog">
        <DialogHeader>
          <DialogTitle>{t("comicDrama.importScript")}</DialogTitle>
          <DialogDescription>{t("comicDrama.importScriptHint")}</DialogDescription>
        </DialogHeader>
        <TextField label={t("comicDrama.script")} value={input} onChange={update} multiline maxLength={200_000} />
        <div className="comic-drama-actions">
          <Button
            type="button"
            variant="outline"
            onClick={() => onPick("TEXT", resource => update(readContentText(resource.content, "text")))}
          >
            {t("storyboard.chooseSource")}
          </Button>
          <Button type="button" variant="outline" disabled={!input.trim()} onClick={parse}>
            {t("storyboard.validateImport")}
          </Button>
        </div>
        {invalid ? <Notice tone="danger">{t("comicDrama.importScriptInvalid")}</Notice> : null}
        {preview ? (
          <ol className="comic-drama-resources">
            {preview.map(scene => (
              <li key={scene.id}>
                <details>
                  <summary>
                    {scene.title} · {t("comicDrama.importScriptLines", { 0: scene.lines.length })}
                  </summary>
                  <p className="whitespace-pre-wrap">
                    {orderedScriptRows(scene)
                      .map(row =>
                        typeof row === "string" ? row : `${row.speaker || t(LINE_LABELS[row.kind])} · ${row.text}`,
                      )
                      .join("\n")}
                  </p>
                </details>
              </li>
            ))}
          </ol>
        ) : null}
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button
            type="button"
            disabled={!preview?.length}
            onClick={() => {
              if (preview) onAppend(preview);
            }}
          >
            {t("comicDrama.appendScenes")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
