import { useContext, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { CharacterProfile } from "@/shared/api/client";
import type { ComicDramaDocument, ComicDramaEpisode, ComicDramaReference } from "@/shared/api/comicDrama";
import { t } from "@/shared/i18n";
import { createClientId } from "@/shared/lib/clientId";
import {
  ArrowsClockwise,
  ArrowUpRight,
  FilmStrip,
  MagnifyingGlass,
  PencilSimple,
  Plus,
  Trash,
  Users,
} from "@/shared/ui/icons";
import { LoadingState } from "@/shared/ui/LoadingState";
import { Badge } from "@/shared/ui/primitives/badge";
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
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/shared/ui/primitives/field";
import { Input } from "@/shared/ui/primitives/input";
import { ToggleGroup, ToggleGroupItem } from "@/shared/ui/primitives/toggle-group";
import { EmptyState, Notice, Panel } from "@/shared/ui/PagePrimitives";
import { Select } from "@/shared/ui/Select";
import { CharacterManagerDialog } from "../characters/CharacterManagerDialog";
import { characterQueryOptions } from "../characters/characterQueries";
import { DramaField, TextField } from "./ComicDramaControls";
import { ComicDramaCharacterLooks, type CharacterShotUse } from "./ComicDramaCharacterLooks";
import { DramaImageThumbnail, DramaResourcePreview, type ChosenResource } from "./ComicDramaResourcePicker";
import type { PickDramaResource, ResolveDramaResource } from "./ComicDramaScript";
import { ComicDramaReadOnly } from "./comicDramaReadOnly";
import { referenceTitlesByVersion } from "./comicDramaReferenceTitles";
import { missingScriptAssets } from "./comicDramaScriptAssets";
import { replaceById, type DramaUpdate } from "./comicDramaDraft";

const MAX_REFERENCES = 200;
const MAX_ALIASES = 10;
const MAX_ALIAS_LENGTH = 80;
const CATEGORIES = ["ALL", "CHARACTER", "SCENE", "PROP"] as const;
const LABELS = {
  ALL: "common.all",
  CHARACTER: "comicDrama.libraryCharacters",
  SCENE: "comicDrama.libraryScenes",
  PROP: "comicDrama.prop",
} as const;
const NEW_REFERENCE = { SCENE: "comicDrama.libraryAddScene", PROP: "comicDrama.libraryAddProp" } as const;
type ShotUse = { key: string; episodeId: string; shotId: string; title: string };
type OpenShot = (episodeId: string, shotId: string) => void;

// The same shot id can occur in several episodes. A selection always includes both identities.
function shotUsage(episodes: ComicDramaDocument["episodes"]) {
  const byVersion = new Map<string, ShotUse[]>();
  const byCharacter = new Map<string, (ShotUse & CharacterShotUse)[]>();
  for (const episode of episodes) {
    for (const shot of episode.shots) {
      const use = {
        key: `${episode.id}/${shot.id}`,
        episodeId: episode.id,
        shotId: shot.id,
        title: `${episode.title} · ${shot.title}`,
      };
      for (const versionId of shot.referenceVersionIds) {
        const entries = byVersion.get(versionId) ?? [];
        entries.push(use);
        byVersion.set(versionId, entries);
      }
      for (const current of shot.characterLooks ?? []) {
        const entries = byCharacter.get(current.characterId) ?? [];
        entries.push({ ...use, current });
        byCharacter.set(current.characterId, entries);
      }
    }
  }
  return { byVersion, byCharacter };
}

function ShotLinks({ title, shots, onOpenShot }: { title: string; shots: ShotUse[]; onOpenShot?: OpenShot }) {
  const [open, setOpen] = useState(false);
  if (!shots.length) return <span className="ui-muted">{t("comicDrama.libraryUnused")}</span>;
  return (
    <>
      <Button type="button" size="sm" variant="ghost" onClick={() => setOpen(true)}>
        <FilmStrip data-icon="inline-start" aria-hidden />
        {t("comicDrama.libraryUsage", { 0: shots.length })}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="app-page comic-drama-dialog" aria-describedby={undefined}>
          <DialogHeader>
            <DialogTitle>{t("comicDrama.referencesUsed", { 0: title })}</DialogTitle>
          </DialogHeader>
          <ul className="comic-drama-resources">
            {shots.map(shot => (
              <li key={shot.key}>
                {onOpenShot ? (
                  <Button
                    type="button"
                    size="content"
                    variant="ghost"
                    onClick={() => onOpenShot(shot.episodeId, shot.shotId)}
                  >
                    <span className="min-w-0 wrap-anywhere">{shot.title}</span>
                    <ArrowUpRight data-icon="inline-end" aria-hidden />
                  </Button>
                ) : (
                  shot.title
                )}
              </li>
            ))}
          </ul>
        </DialogContent>
      </Dialog>
    </>
  );
}

function ReferenceEditor({
  projectId,
  initial,
  creating,
  stale,
  resource,
  onApply,
  onClose,
}: {
  projectId: string;
  initial: ComicDramaReference;
  creating: boolean;
  stale: boolean;
  resource?: ChosenResource;
  onApply: (reference: ComicDramaReference) => void;
  onClose: () => void;
}) {
  const [kind, setKind] = useState(initial.kind);
  const [title, setTitle] = useState(initial.title);
  const [description, setDescription] = useState(initial.description ?? "");
  const [names, setNames] = useState(initial.aliases?.join(", ") ?? "");
  const aliases = [
    ...new Set(
      names
        .split(/[,，、;；\n]/u)
        .map(item => item.trim())
        .filter(Boolean),
    ),
  ];
  const invalid = aliases.length > MAX_ALIASES || aliases.some(item => item.length > MAX_ALIAS_LENGTH);
  return (
    <Dialog
      open
      onOpenChange={open => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="app-page comic-drama-dialog" aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>{t(creating ? NEW_REFERENCE[kind] : "comicDrama.libraryEdit")}</DialogTitle>
        </DialogHeader>
        {stale ? <Notice tone="warning">{t("comicDrama.reviewChanged")}</Notice> : null}
        {resource ? <DramaResourcePreview projectId={projectId} resource={resource} /> : null}
        <FieldGroup className="gap-4">
          <FieldGroup className="comic-drama-field-row comic-library-field-row">
            <TextField label={t("storyboard.field.title")} value={title} onChange={setTitle} maxLength={240} />
            <DramaField label={t("comicDrama.referenceKind")}>
              {id => (
                <Select
                  id={id}
                  value={kind}
                  onChange={event => setKind(event.target.value === "PROP" ? "PROP" : "SCENE")}
                >
                  <option value="SCENE">{t(LABELS.SCENE)}</option>
                  <option value="PROP">{t(LABELS.PROP)}</option>
                </Select>
              )}
            </DramaField>
          </FieldGroup>
          <Field data-invalid={invalid}>
            <FieldLabel htmlFor="comic-library-aliases">{t("comicDrama.libraryAliases")}</FieldLabel>
            <Input
              id="comic-library-aliases"
              value={names}
              onChange={event => setNames(event.target.value)}
              aria-invalid={invalid}
              aria-describedby="comic-library-alias-rules"
            />
            <FieldDescription id="comic-library-alias-rules">
              {t("comicDrama.libraryAliasHint", { 0: MAX_ALIASES, 1: MAX_ALIAS_LENGTH })}
            </FieldDescription>
          </Field>
          <TextField
            label={t("comicDrama.libraryDescription")}
            value={description}
            onChange={setDescription}
            multiline
            maxLength={1000}
          />
        </FieldGroup>
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button
            type="button"
            disabled={stale || !title.trim() || invalid}
            onClick={() => onApply({ ...initial, kind, title: title.trim(), description, aliases })}
          >
            {t(creating ? "comicDrama.libraryAdd" : "comicDrama.libraryApply")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function ComicDramaReferences({
  projectId,
  document,
  episode,
  onUpdate,
  onPick,
  resolve,
  onOpenShot,
}: {
  projectId: string;
  document: ComicDramaDocument;
  episode?: ComicDramaEpisode;
  onUpdate: (update: DramaUpdate) => void;
  onPick: PickDramaResource;
  resolve: ResolveDramaResource;
  onOpenShot?: OpenShot;
}) {
  const readOnly = useContext(ComicDramaReadOnly);
  const characters = useQuery(characterQueryOptions(projectId));
  const active = characters.data?.characters.filter(item => !item.archived) ?? [];
  const [category, setCategory] = useState<(typeof CATEGORIES)[number]>("ALL");
  const [query, setQuery] = useState("");
  const [managing, setManaging] = useState<{ initial?: CharacterProfile | string }>();
  const missing = useMemo(
    () =>
      episode && characters.data && !readOnly
        ? missingScriptAssets(episode, characters.data.characters, document.references)
        : [],
    [characters.data, document.references, episode, readOnly],
  );

  const [editor, setEditor] = useState<{ reference: ComicDramaReference; creating: boolean }>();
  const [removing, setRemoving] = useState<ComicDramaReference>();
  const [replacement, setReplacement] = useState<{
    reference: ComicDramaReference;
    next: ChosenResource;
    episodes: ComicDramaDocument["episodes"];
  }>();
  const [targets, setTargets] = useState<string[]>([]);
  const usages = useMemo(() => shotUsage(document.episodes), [document.episodes]);
  const referenceTitles = useMemo(() => referenceTitlesByVersion(document.references), [document.references]);
  const affected = replacement ? (usages.byVersion.get(replacement.reference.versionId) ?? []) : [];
  const sharedImage =
    replacement &&
    document.references.some(
      item => item.id !== replacement.reference.id && item.versionId === replacement.reference.versionId,
    );
  const counts = {
    ALL: active.length + document.references.length,
    CHARACTER: active.length,
    SCENE: document.references.filter(item => item.kind === "SCENE").length,
    PROP: document.references.filter(item => item.kind === "PROP").length,
  };
  const full = document.references.length >= MAX_REFERENCES;
  // Query refreshes can arrive while the user is editing a local dialog, before there is a workbench draft.
  const stale = (reference: ComicDramaReference) => !document.references.includes(reference);
  const replacementChanged =
    replacement && (stale(replacement.reference) || replacement.episodes !== document.episodes);
  const showCharacters = category === "ALL" || category === "CHARACTER";
  const normalized = query.trim().normalize("NFKC").toLowerCase();
  const matches = (value?: string) => value?.normalize("NFKC").toLowerCase().includes(normalized);
  const profiles = showCharacters
    ? active.filter(
        ({ content }) =>
          !normalized ||
          matches(content.name) ||
          matches(content.description) ||
          content.looks.some(look => matches(look.name)),
      )
    : [];
  const references = document.references.filter(
    item =>
      (category === "ALL" || item.kind === category) &&
      (!normalized || matches(item.title) || matches(item.description) || item.aliases?.some(matches)),
  );

  const suggestions = missing.filter(item => (category === "ALL" || item.kind === category) && matches(item.name));
  function createReference(kind: ComicDramaReference["kind"], suggestedTitle?: string) {
    onPick("IMAGE", resource => {
      const title = suggestedTitle ?? resource.title.replace(/\.(png|jpe?g|webp|avif|gif)$/iu, "").slice(0, 240);
      setEditor({ creating: true, reference: { id: createClientId(), title, kind, versionId: resource.versionId } });
    });
  }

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
      <Panel className="comic-library">
        <div className="comic-library-toolbar">
          <ToggleGroup
            type="single"
            size="sm"
            spacing={1}
            aria-label={t("comicDrama.referenceKind")}
            value={category}
            onValueChange={value => {
              const next = CATEGORIES.find(item => item === value);
              if (next) setCategory(next);
            }}
          >
            {CATEGORIES.map(value => (
              <ToggleGroupItem key={value} value={value}>
                {t(LABELS[value])} <span className="tabular-nums">{counts[value]}</span>
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
          <div className="ui-search-field" data-density="compact">
            <MagnifyingGlass aria-hidden />
            <Input
              type="search"
              variant="ghost"
              density="compact"
              aria-label={t("resources.search")}
              placeholder={t("comicDrama.librarySearch")}
              value={query}
              onChange={event => setQuery(event.target.value)}
            />
          </div>
          <div className="comic-drama-actions">
            <Button type="button" variant="outline" size="sm" disabled={readOnly} onClick={() => setManaging({})}>
              <Users data-icon="inline-start" aria-hidden />
              {t("character.manage")}
            </Button>
            {(["SCENE", "PROP"] as const).map(kind => (
              <Button
                type="button"
                key={kind}
                variant="outline"
                size="sm"
                disabled={readOnly || full}
                onClick={() => createReference(kind)}
              >
                <Plus data-icon="inline-start" aria-hidden />
                {t(NEW_REFERENCE[kind])}
              </Button>
            ))}
          </div>
        </div>
        {suggestions.length ? (
          <details className="comic-library-suggestions" open={counts.ALL === 0}>
            <summary>{t("comicDrama.scriptAssets", { 0: suggestions.length })}</summary>
            <div className="comic-drama-actions">
              {suggestions.slice(0, MAX_REFERENCES).map(({ kind, name }) => (
                <Button
                  key={kind + "/" + name}
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={kind !== "CHARACTER" && full}
                  onClick={() => (kind === "CHARACTER" ? setManaging({ initial: name }) : createReference(kind, name))}
                >
                  <Plus data-icon="inline-start" aria-hidden />
                  {t(LABELS[kind])} · <span className="truncate">{name}</span>
                </Button>
              ))}
            </div>
          </details>
        ) : null}
        {full ? <Notice tone="warning">{t("comicDrama.libraryLimit", { 0: MAX_REFERENCES })}</Notice> : null}
        {showCharacters && characters.isPending ? <LoadingState compact label={t("common.loading")} /> : null}
        {showCharacters && characters.error ? (
          <Notice tone="danger">
            <p>{characters.error.message}</p>
            <Button type="button" size="sm" variant="outline" onClick={() => void characters.refetch()}>
              {t("common.retryRead")}
            </Button>
          </Notice>
        ) : null}
        {!profiles.length && !references.length && (!showCharacters || characters.isSuccess) ? (
          <EmptyState
            placeholder={category === "CHARACTER" ? "character" : "references"}
            title={normalized ? t("resources.emptySearch") : t("comicDrama.noReferences")}
            description={!readOnly && !normalized ? t("comicDrama.libraryEmptyHint") : undefined}
          />
        ) : null}
        <ul className="comic-library-grid">
          {profiles.map(profile => {
            const shots = usages.byCharacter.get(profile.id) ?? [];
            return (
              <ComicDramaCharacterLooks
                key={profile.id}
                profile={profile}
                shots={shots}
                projectId={projectId}
                resolve={resolve}
                onUpdate={onUpdate}
              >
                <ShotLinks title={profile.content.name} shots={shots} onOpenShot={onOpenShot} />
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  disabled={readOnly}
                  aria-label={t("comicDrama.libraryEditItem", { 0: profile.content.name })}
                  onClick={() => setManaging({ initial: profile })}
                >
                  <PencilSimple aria-hidden />
                </Button>
              </ComicDramaCharacterLooks>
            );
          })}
          {references.map(reference => {
            const resource = resolve(reference.versionId);
            const shots = usages.byVersion.get(reference.versionId) ?? [];
            return (
              <li className="comic-library-item" key={reference.id}>
                <div className="comic-library-image">
                  <DramaImageThumbnail projectId={projectId} resource={resource} />
                </div>
                <div className="comic-library-body">
                  <div className="comic-library-title">
                    <Badge variant="secondary">{t(LABELS[reference.kind])}</Badge>
                    <strong title={reference.title}>{reference.title}</strong>
                    {resource ? <span className="ui-muted">v{resource.versionNo}</span> : null}
                  </div>
                  {reference.aliases?.length ? (
                    <p className="truncate ui-muted" title={reference.aliases.join(" · ")}>
                      {reference.aliases.join(" · ")}
                    </p>
                  ) : null}
                  {reference.description ? (
                    <p className="comic-library-description ui-muted" title={reference.description}>
                      {reference.description}
                    </p>
                  ) : null}
                  <div className="comic-library-footer">
                    <ShotLinks
                      title={referenceTitles.get(reference.versionId) ?? reference.title}
                      shots={shots}
                      onOpenShot={onOpenShot}
                    />
                    <div className="flex">
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        disabled={readOnly}
                        title={t("comicDrama.libraryEdit")}
                        aria-label={t("comicDrama.libraryEditItem", { 0: reference.title })}
                        onClick={() => setEditor({ reference, creating: false })}
                      >
                        <PencilSimple aria-hidden />
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        disabled={readOnly}
                        title={t("comicDrama.replaceReference")}
                        aria-label={t("comicDrama.libraryReplaceItem", { 0: reference.title })}
                        onClick={() =>
                          onPick("IMAGE", next => {
                            if (reference.versionId === next.versionId) return;
                            setTargets([]);
                            setReplacement({ reference, next, episodes: document.episodes });
                          })
                        }
                      >
                        <ArrowsClockwise aria-hidden />
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        disabled={readOnly}
                        title={t("storyboard.remove")}
                        aria-label={t("comicDrama.remove", { 0: reference.title })}
                        onClick={() => setRemoving(reference)}
                      >
                        <Trash aria-hidden />
                      </Button>
                    </div>
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      </Panel>
      <Panel title={t("comicDrama.settings")}>
        <FieldGroup className="comic-drama-field-row comic-library-field-row">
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
      {managing && !readOnly ? (
        <CharacterManagerDialog
          projectId={projectId}
          initialCharacter={managing.initial}
          onPickImage={choose => onPick("IMAGE", resource => choose(resource.versionId))}
          onClose={() => setManaging(undefined)}
        />
      ) : null}
      {editor && !readOnly ? (
        <ReferenceEditor
          projectId={projectId}
          initial={editor.reference}
          creating={editor.creating}
          stale={editor.creating ? full : stale(editor.reference)}
          resource={resolve(editor.reference.versionId)}
          onClose={() => setEditor(undefined)}
          onApply={reference => {
            onUpdate(value => ({
              ...value,
              references: editor.creating
                ? [...value.references, reference]
                : replaceById(value.references, reference.id, () => reference),
            }));
            if (category !== "ALL") setCategory(reference.kind);
            setQuery("");
            setEditor(undefined);
          }}
        />
      ) : null}
      {removing && !readOnly ? (
        <Dialog
          open
          onOpenChange={open => {
            if (!open) setRemoving(undefined);
          }}
        >
          <DialogContent className="app-page comic-drama-dialog">
            <DialogHeader>
              <DialogTitle>{t("comicDrama.remove", { 0: removing.title })}</DialogTitle>
              <DialogDescription>{t("comicDrama.libraryRemoveHint")}</DialogDescription>
            </DialogHeader>
            {stale(removing) ? <Notice tone="warning">{t("comicDrama.reviewChanged")}</Notice> : null}
            <DialogFooter>
              <Button type="button" variant="ghost" onClick={() => setRemoving(undefined)}>
                {t("common.cancel")}
              </Button>
              <Button
                type="button"
                variant="destructive"
                disabled={stale(removing)}
                onClick={() => {
                  onUpdate(value => ({
                    ...value,
                    references: value.references.filter(item => item.id !== removing.id),
                  }));
                  setRemoving(undefined);
                }}
              >
                {t("storyboard.remove")}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      ) : null}
      {replacement && !readOnly ? (
        <Dialog
          open
          onOpenChange={open => {
            if (!open) setReplacement(undefined);
          }}
        >
          <DialogContent className="app-page comic-drama-dialog">
            <DialogHeader>
              <DialogTitle>
                {sharedImage
                  ? t("comicDrama.libraryReplaceItem", { 0: replacement.reference.title })
                  : t("comicDrama.replaceReference")}
              </DialogTitle>
              <DialogDescription>{t("comicDrama.referenceImpact")}</DialogDescription>
            </DialogHeader>
            {replacementChanged ? <Notice tone="warning">{t("comicDrama.reviewChanged")}</Notice> : null}
            {sharedImage ? (
              <Notice tone="warning">
                {t("comicDrama.librarySharedImage", { 0: referenceTitles.get(replacement.reference.versionId) })}
              </Notice>
            ) : null}
            <DramaResourcePreview projectId={projectId} resource={replacement.next} />
            <FieldGroup>
              {affected.map(({ key, title }) => (
                <Field key={key} orientation="horizontal" className="comic-drama-checkbox">
                  <Checkbox
                    id={`comic-reference-${key}`}
                    checked={targets.includes(key)}
                    onCheckedChange={checked =>
                      setTargets(current =>
                        checked === true ? [...current, key] : current.filter(item => item !== key),
                      )
                    }
                  />
                  <FieldLabel htmlFor={`comic-reference-${key}`}>{title}</FieldLabel>
                </Field>
              ))}
            </FieldGroup>
            <DialogFooter>
              <Button type="button" variant="ghost" onClick={() => setReplacement(undefined)}>
                {t("common.cancel")}
              </Button>
              <Button type="button" disabled={replacementChanged} onClick={applyReplacement}>
                {t(targets.length ? "comicDrama.updateReferencesAndShots" : "comicDrama.updateReferenceOnly")}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      ) : null}
    </section>
  );
}
