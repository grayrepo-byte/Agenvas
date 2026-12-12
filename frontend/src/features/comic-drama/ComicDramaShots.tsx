import { useContext, useMemo, useRef, useState, type ReactNode } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Plus } from "@/shared/ui/icons";
import { getStoryboard, type CharacterProfile } from "@/shared/api/client";
import {
  importComicDramaStoryboard,
  type ComicDramaCharacterLook,
  type ComicDramaEpisode,
  type ComicDramaReference,
  type ComicDramaWorkspace,
} from "@/shared/api/comicDrama";
import { t } from "@/shared/i18n";
import { Button } from "@/shared/ui/primitives/button";
import { Checkbox } from "@/shared/ui/primitives/checkbox";
import { Field, FieldGroup, FieldLabel } from "@/shared/ui/primitives/field";
import { EmptyState, Notice, Panel, StatusBadge } from "@/shared/ui/PagePrimitives";
import { Select } from "@/shared/ui/Select";
import { LoadingState } from "@/shared/ui/LoadingState";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/shared/ui/primitives/dialog";
import { createClientId } from "@/shared/lib/clientId";
import { CollectionActions, DramaField, NumberField, TextField } from "./ComicDramaControls";
import { DramaPinnedLook } from "./ComicDramaCharacterLooks";
import { characterQueryOptions } from "../characters/characterQueries";
import {
  createShotMatcher,
  MAX_SHOT_LOOKS,
  MAX_SHOT_REFERENCES,
  MAX_EPISODE_SHOTS,
  withShotMatches,
} from "./comicDramaMatching";
import { DramaImageThumbnail, DramaResourcePreview } from "./ComicDramaResourcePicker";
import { ComicDramaReadOnly } from "./comicDramaReadOnly";
import { referenceTitlesByVersion } from "./comicDramaReferenceTitles";
import { mediaIssues, useMediaHistory } from "./comicDramaOperationHistory";
import type { PickDramaResource, ResolveDramaResource } from "./ComicDramaScript";
import { moveItem, newShot, replaceById, type DramaShot } from "./comicDramaDraft";

const FILTERS = ["ALL", "UNSELECTED", "REVIEW", "READY", "FAILED", "UNKNOWN"] as const;
export type ShotFilters = { status: (typeof FILTERS)[number]; scene: string };
export const ALL_SHOTS: ShotFilters = { status: "ALL", scene: "" };
const FILTER_LABELS = {
  ALL: "comicDrama.allShots",
  UNSELECTED: "comicDrama.unselectedShots",
  REVIEW: "comicDrama.reviewShots",
  READY: "comicDrama.readyShots",
  FAILED: "comicDrama.taskFAILED",
  UNKNOWN: "comicDrama.taskUNKNOWN",
} as const;

export function appearanceBasis(shot: DramaShot, episode: ComicDramaEpisode, style: string) {
  const scene = episode.scenes.find(item => item.id === shot.sceneId);
  return JSON.stringify([
    style,
    shot.title,
    shot.description,
    shot.framing,
    shot.referenceVersionIds,
    scene ? [scene.title, scene.location, scene.time, scene.action, ...(scene.weather ? [scene.weather] : [])] : [],
    shot.characterLooks?.map(look => [look.characterId, look.characterVersion, look.lookId]) ?? [],
  ]);
}

export function visualNeedsReview(shot: DramaShot, episode: ComicDramaEpisode, style: string, kind: "IMAGE" | "VIDEO") {
  const basis = appearanceBasis(shot, episode, style);
  return kind === "IMAGE"
    ? !!shot.imageVersionId && shot.appearanceBasis !== basis
    : !!shot.videoVersionId && (shot.videoAppearanceBasis !== basis || generatedVideoDialogueChanged(shot, episode));
}

export function videoDialogueBasis(shot: DramaShot, episode: ComicDramaEpisode) {
  const lines = new Map(episode.scenes.flatMap(scene => scene.lines.map(line => [line.id, line])));
  return JSON.stringify(
    shot.lineIds.flatMap(id => {
      const line = lines.get(id);
      return line ? [[id, line.kind, line.speaker, line.text]] : [];
    }),
  );
}

function generatedVideoDialogueChanged(shot: DramaShot, episode: ComicDramaEpisode) {
  return (
    typeof shot.generatedVideoDialogueBasis === "string" &&
    shot.generatedVideoDialogueBasis !== videoDialogueBasis(shot, episode)
  );
}

function CharacterLooks({
  characters,
  onChoose,
}: {
  characters: CharacterProfile[];
  onChoose: (selection: ComicDramaCharacterLook) => void;
}) {
  const [characterId, setCharacterId] = useState("");
  const character = characters.find(item => item.id === characterId);
  return (
    <div className="comic-drama-field-row">
      <DramaField label={t("comicDrama.characterReference")}>
        {id => (
          <Select id={id} value={characterId} onChange={event => setCharacterId(event.target.value)}>
            <option value="">{t("comicDrama.chooseCharacter")}</option>
            {characters.map(item => (
              <option key={item.id} value={item.id}>
                {item.content.name} · v{item.version}
              </option>
            ))}
          </Select>
        )}
      </DramaField>
      {character ? (
        <DramaField label={t("comicDrama.look")}>
          {id => (
            <Select
              id={id}
              value=""
              onChange={event => {
                const look = character.content.looks.find(item => item.id === event.target.value);
                if (look?.views.length)
                  onChoose({ characterId: character.id, characterVersion: character.version, lookId: look.id });
              }}
            >
              <option value="">{t("comicDrama.chooseLook")}</option>
              {character.content.looks.map(item => (
                <option disabled={item.views.length === 0} key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </Select>
          )}
        </DramaField>
      ) : null}
    </div>
  );
}

function ImportStoryboard({
  projectId,
  episodeId,
  expectedVersion,
  onImport,
  onClose,
}: {
  projectId: string;
  episodeId: string;
  expectedVersion: number;
  onImport: (workspace: ComicDramaWorkspace) => void;
  onClose: () => void;
}) {
  const board = useQuery({
    queryKey: ["storyboard", projectId],
    queryFn: () => getStoryboard(projectId),
    retry: false,
  });
  const intent = useRef<{ key: string; expectedVersion: number; storyboardVersion: number } | undefined>(undefined);
  const importBoard = useMutation({
    mutationFn: ({ key, expectedVersion, storyboardVersion }: NonNullable<typeof intent.current>) =>
      importComicDramaStoryboard(projectId, episodeId, { expectedVersion, storyboardVersion }, key),
    onSuccess: workspace => {
      onImport(workspace);
      onClose();
    },
  });
  return (
    <Dialog
      open
      onOpenChange={open => {
        if (!open && !importBoard.isPending) onClose();
      }}
    >
      <DialogContent className="app-page comic-drama-dialog" aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>{t("comicDrama.importStoryboard")}</DialogTitle>
        </DialogHeader>
        {board.isPending ? <LoadingState compact label={t("common.loading")} /> : null}
        {board.error ? (
          <Notice tone="danger">
            <p>{board.error.message}</p>
            <Button variant="outline" size="sm" onClick={() => void board.refetch()}>
              {t("common.retryRead")}
            </Button>
          </Notice>
        ) : null}
        {importBoard.error ? <Notice tone="danger">{importBoard.error.message}</Notice> : null}
        {board.data?.shots.length === 0 ? <EmptyState title={t("comicDrama.noShots")} /> : null}
        <ol className="comic-drama-resources">
          {board.data?.shots.map(shot => (
            <li key={shot.id}>
              {shot.code} · {shot.title || shot.description}
            </li>
          ))}
        </ol>
        <DialogFooter>
          <Button
            type="button"
            disabled={!board.data?.shots.length || importBoard.isPending}
            onClick={() => {
              if (!board.data) return;
              intent.current ??= { key: createClientId(), expectedVersion, storyboardVersion: board.data.version };
              importBoard.mutate(intent.current);
            }}
          >
            {t(importBoard.error ? "common.retry" : "comicDrama.copyShots")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function ComicDramaShots({
  projectId,
  episode,
  style,
  references,
  shotId,
  sceneId,
  filters,
  onFilter,
  sourceAction,
  savedVersion,
  unsaved,
  onShot,
  onUpdate,
  onPick,
  resolve,
  onOpenEdit,
  onOpenReferences,
  onImported,
  renderMedia,
}: {
  projectId: string;
  episode: ComicDramaEpisode;
  style: string;
  references: ComicDramaReference[];
  shotId?: string;
  sceneId?: string;
  filters: ShotFilters;
  onFilter: (filters: ShotFilters) => void;
  sourceAction?: ReactNode;
  savedVersion: number;
  unsaved: boolean;
  onShot: (id: string | null, sceneId?: string | null) => void;
  onUpdate: (update: (episode: ComicDramaEpisode) => ComicDramaEpisode) => void;
  onPick: PickDramaResource;
  resolve: ResolveDramaResource;
  onOpenReferences?: () => void;
  onOpenEdit: (shotId: string) => void;
  onImported: (workspace: ComicDramaWorkspace) => void;
  renderMedia: (shotId?: string) => ReactNode;
}) {
  const readOnly = useContext(ComicDramaReadOnly);
  const { status: filter, scene: sceneFilter } = filters;
  const [importing, setImporting] = useState(false);
  const characters = useQuery(characterQueryOptions(projectId));
  const byTask = filter === "FAILED" || filter === "UNKNOWN";
  const operations = useMediaHistory(projectId, episode.id, { enabled: byTask, loadAll: byTask });
  const historyPending = byTask && !operations.error && (operations.isPending || operations.hasNextPage);
  const issues = useMemo(
    () => (byTask && operations.data ? mediaIssues(operations.data.pages) : undefined),
    [byTask, operations.data],
  );
  const scene = episode.scenes.find(item => item.id === sceneId) ?? episode.scenes[0];
  const needsReview = (shot: DramaShot) =>
    visualNeedsReview(shot, episode, style, "IMAGE") || visualNeedsReview(shot, episode, style, "VIDEO");
  const filteredShots = ({ status, scene }: ShotFilters) =>
    episode.shots.filter(shot => {
      if (scene && shot.sceneId !== scene) return false;
      if (status === "FAILED" || status === "UNKNOWN") {
        const targets = issues?.[status];
        return (
          targets &&
          (targets.has(`KEYFRAME/${shot.id}`) ||
            targets.has(`VIDEO/${shot.id}`) ||
            shot.lineIds.some(id => targets.has(`DUBBING/${id}`)))
        );
      }
      if (status === "REVIEW") return needsReview(shot);
      if (status === "UNSELECTED") return !shot.imageVersionId && !shot.videoVersionId;
      if (status === "READY") return Boolean((shot.imageVersionId || shot.videoVersionId) && !needsReview(shot));
      return true;
    });
  const visibleShots = filteredShots(filters);
  const shot = visibleShots.find(item => item.id === shotId) ?? (historyPending ? undefined : visibleShots[0]);
  const matchingTasks = byTask ? issues?.[filter] : undefined;
  function changeFilters(next: ShotFilters) {
    onFilter(next);
    // Keep the current shot while later pages may still contain a matching task.
    if ((next.status === "FAILED" || next.status === "UNKNOWN") && (!issues || operations.hasNextPage)) return;
    const choices = filteredShots(next);
    const nextShot = choices.find(item => item.id === shotId) ?? choices[0];
    // Browsing a filter moves the shot cursor, but preserves the script's scene selection.
    if (nextShot?.id !== shotId) onShot(nextShot?.id ?? null);
  }
  const reviewShot = shot && needsReview(shot);
  const lines = episode.scenes.flatMap(item => item.lines);
  const changeShots = (update: (shots: DramaShot[]) => DramaShot[]) =>
    onUpdate(value => ({ ...value, shots: update(value.shots) }));
  const patchShot = (fields: Partial<DramaShot>) => {
    if (shot) changeShots(items => replaceById(items, shot.id, item => ({ ...item, ...fields })));
  };
  function addShot() {
    const item = newShot(sceneFilter || (shot ? shot.sceneId : (scene?.id ?? null)));
    changeShots(items => [...items, item]);
    onFilter({ ...filters, status: "ALL" });
    onShot(item.id, item.sceneId);
  }
  const referenceTitles = referenceTitlesByVersion(references);
  const activeCharacters = characters.data?.characters.filter(item => !item.archived) ?? [];
  const suggestions = shot ? createShotMatcher(episode, activeCharacters, references)(shot) : [];
  function applyLook(selection: ComicDramaCharacterLook) {
    const prior = shot?.characterLooks ?? [];
    if (prior.length >= MAX_SHOT_LOOKS || prior.some(item => item.characterId === selection.characterId)) return;
    patchShot({ characterLooks: [...prior, selection] });
  }
  const storyboard = (
    <div className="comic-drama-columns">
      <Panel title={t("comicDrama.shots")} className="comic-drama-index" actions={shot ? undefined : sourceAction}>
        <Select
          aria-label={t("comicDrama.filterShots")}
          value={filter}
          onChange={event => {
            const selected = FILTERS.find(item => item === event.target.value);
            if (selected) changeFilters({ ...filters, status: selected });
          }}
        >
          {FILTERS.map(value => (
            <option key={value} value={value}>
              {t(FILTER_LABELS[value])}
            </option>
          ))}
        </Select>
        {historyPending ? <LoadingState compact label={t("comicDrama.historyLoading")} /> : null}
        {byTask && operations.error ? (
          <Notice tone="danger">
            <p>{operations.error.message}</p>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={operations.isFetching}
              onClick={() =>
                void (operations.isFetchNextPageError
                  ? operations.fetchNextPage({ cancelRefetch: false })
                  : operations.refetch())
              }
            >
              {t("common.retryRead")}
            </Button>
          </Notice>
        ) : null}
        {episode.scenes.length > 1 ? (
          <Select
            aria-label={t("comicDrama.scene")}
            value={sceneFilter}
            onChange={event => changeFilters({ ...filters, scene: event.target.value })}
          >
            <option value="">{t("comicDrama.allScenes")}</option>
            {episode.scenes.map(item => (
              <option value={item.id} key={item.id}>
                {item.title}
              </option>
            ))}
          </Select>
        ) : null}
        <ol>
          {visibleShots.map(item => {
            const index = episode.shots.findIndex(entry => entry.id === item.id);
            return (
              <li key={item.id}>
                <Button
                  type="button"
                  variant={item.id === shot?.id ? "secondary" : "ghost"}
                  id={`comic-shot-${item.id}`}
                  aria-pressed={item.id === shot?.id}
                  onClick={() => onShot(item.id, item.sceneId)}
                >
                  <span className="truncate">
                    {index + 1}. {item.title}
                  </span>
                </Button>
                <CollectionActions
                  item={item.title}
                  index={index}
                  length={episode.shots.length}
                  onMove={offset => changeShots(items => moveItem(items, index, offset))}
                  onRemove={() => changeShots(items => items.filter(entry => entry.id !== item.id))}
                />
              </li>
            );
          })}
        </ol>
        <div className="comic-drama-actions">
          <Button
            type="button"
            variant="outline"
            disabled={readOnly || episode.shots.length >= MAX_EPISODE_SHOTS}
            onClick={addShot}
          >
            <Plus data-icon="inline-start" aria-hidden />
            {t("comicDrama.newShot")}
          </Button>
          <Button
            type="button"
            variant="ghost"
            disabled={readOnly || unsaved || savedVersion === 0}
            onClick={() => setImporting(true)}
          >
            {t("comicDrama.importStoryboard")}
          </Button>
        </div>
      </Panel>
      {shot ? (
        <section className="comic-drama-stack">
          <Panel
            title={t("comicDrama.shot")}
            actions={
              reviewShot || sourceAction || matchingTasks ? (
                <>
                  {matchingTasks?.has(`KEYFRAME/${shot.id}`) ? (
                    <StatusBadge tone="warning">
                      {t("comicDrama.mediaKeyframe")} · {t(FILTER_LABELS[filter])}
                    </StatusBadge>
                  ) : null}
                  {matchingTasks?.has(`VIDEO/${shot.id}`) ? (
                    <StatusBadge tone="warning">
                      {t("comicDrama.mediaVideo")} · {t(FILTER_LABELS[filter])}
                    </StatusBadge>
                  ) : null}
                  {reviewShot ? <StatusBadge tone="warning">{t("comicDrama.reviewShots")}</StatusBadge> : null}
                  {sourceAction}
                </>
              ) : undefined
            }
          >
            <FieldGroup>
              <TextField
                label={t("storyboard.field.title")}
                value={shot.title}
                maxLength={240}
                onChange={title => patchShot({ title })}
              />
              <div className="comic-drama-field-row">
                <DramaField label={t("comicDrama.scene")}>
                  {id => (
                    <Select
                      id={id}
                      value={shot.sceneId ?? ""}
                      disabled={readOnly}
                      onChange={event => {
                        const sceneId = event.target.value || null;
                        patchShot({ sceneId });
                        onFilter(ALL_SHOTS);
                        onShot(shot.id, sceneId);
                      }}
                    >
                      <option value="">{t("comicDrama.noScene")}</option>
                      {episode.scenes.map(item => (
                        <option value={item.id} key={item.id}>
                          {item.title}
                        </option>
                      ))}
                    </Select>
                  )}
                </DramaField>
                <TextField
                  label={t("comicDrama.framing")}
                  value={shot.framing}
                  maxLength={240}
                  onChange={framing => patchShot({ framing })}
                />
                <NumberField
                  label={t("comicDrama.durationMs")}
                  value={shot.durationMs}
                  min={100}
                  max={3_600_000}
                  step={100}
                  onChange={durationMs => patchShot({ durationMs })}
                />
              </div>
              <TextField
                label={t("comicDrama.shotDescription")}
                value={shot.description}
                multiline
                maxLength={20_000}
                onChange={description => patchShot({ description })}
              />
              {lines.length ? (
                <div className="comic-drama-stack">
                  <h3>{t("comicDrama.lines")}</h3>
                  {lines.map(line => (
                    <Field key={line.id} orientation="horizontal" className="comic-drama-checkbox">
                      <Checkbox
                        id={`comic-line-${line.id}`}
                        checked={shot.lineIds.includes(line.id)}
                        disabled={readOnly}
                        onCheckedChange={checked =>
                          patchShot({
                            lineIds:
                              checked === true ? [...shot.lineIds, line.id] : shot.lineIds.filter(id => id !== line.id),
                          })
                        }
                      />
                      <FieldLabel htmlFor={`comic-line-${line.id}`}>
                        {line.speaker && `${line.speaker} · `}
                        {line.text}
                      </FieldLabel>
                      {matchingTasks?.has(`DUBBING/${line.id}`) && shot.lineIds.includes(line.id) ? (
                        <StatusBadge tone="warning">
                          {t("comicDrama.mediaDubbing")} · {t(FILTER_LABELS[filter])}
                        </StatusBadge>
                      ) : null}
                    </Field>
                  ))}
                </div>
              ) : null}
            </FieldGroup>
          </Panel>
          <Panel
            title={t("comicDrama.references")}
            actions={
              onOpenReferences ? (
                <Button variant="outline" size="sm" type="button" onClick={onOpenReferences}>
                  {t("comicDrama.manageAssets")}
                </Button>
              ) : undefined
            }
          >
            {characters.error ? (
              <Notice tone="danger">
                {characters.error.message}
                <Button size="sm" type="button" variant="outline" onClick={() => void characters.refetch()}>
                  {t("common.retryRead")}
                </Button>
              </Notice>
            ) : null}
            {!readOnly && suggestions.length ? (
              <div className="comic-drama-stack">
                <h3>{t("comicDrama.referenceSuggestions")}</h3>
                <div className="comic-drama-actions">
                  {suggestions.map(candidate => (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      key={candidate.id}
                      onClick={() => patchShot(withShotMatches(shot, [candidate]))}
                      disabled={
                        candidate.kind === "CHARACTER"
                          ? (shot.characterLooks?.length ?? 0) >= MAX_SHOT_LOOKS
                          : shot.referenceVersionIds.length >= MAX_SHOT_REFERENCES
                      }
                    >
                      <Plus data-icon="inline-start" aria-hidden />
                      {candidate.label}
                    </Button>
                  ))}
                </div>
              </div>
            ) : null}
            {!readOnly && activeCharacters.length > 0 && (shot.characterLooks?.length ?? 0) < MAX_SHOT_LOOKS ? (
              <CharacterLooks
                characters={activeCharacters.filter(
                  character => !shot.characterLooks?.some(look => look.characterId === character.id),
                )}
                onChoose={applyLook}
              />
            ) : null}
            {shot.characterLooks?.length ? (
              <ul className="comic-drama-reference-tags">
                {shot.characterLooks.map(look => (
                  <li key={look.characterId}>
                    <DramaPinnedLook
                      projectId={projectId}
                      selection={look}
                      resolve={resolve}
                      profile={activeCharacters.find(item => item.id === look.characterId)}
                    />
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={readOnly}
                      onClick={() =>
                        patchShot({
                          characterLooks: shot.characterLooks?.filter(item => item.characterId !== look.characterId),
                        })
                      }
                    >
                      {t("storyboard.remove")}
                    </Button>
                  </li>
                ))}
              </ul>
            ) : null}
            {!readOnly && references.length ? (
              <DramaField label={t("comicDrama.sharedReferences")}>
                {id => (
                  <Select
                    id={id}
                    value=""
                    disabled={shot.referenceVersionIds.length >= MAX_SHOT_REFERENCES}
                    onChange={event => {
                      const found = references.find(item => item.id === event.target.value);
                      if (found && !shot.referenceVersionIds.includes(found.versionId))
                        patchShot({ referenceVersionIds: [...shot.referenceVersionIds, found.versionId] });
                    }}
                  >
                    <option value="">{t("comicDrama.chooseAsset")}</option>
                    {references.map(reference => (
                      <option
                        value={reference.id}
                        key={reference.id}
                        disabled={shot.referenceVersionIds.includes(reference.versionId)}
                      >
                        {t(reference.kind === "SCENE" ? "library.categories.scene" : "comicDrama.prop")} ·{" "}
                        {reference.title}
                      </option>
                    ))}
                  </Select>
                )}
              </DramaField>
            ) : null}
            <ul className="comic-drama-reference-tags">
              {shot.referenceVersionIds.map(id => (
                <li key={id}>
                  {resolve(id)?.kind === "IMAGE" ? (
                    <span className="comic-drama-match-image">
                      <DramaImageThumbnail projectId={projectId} resource={resolve(id)} />
                    </span>
                  ) : null}
                  <span>{referenceTitles.get(id) ?? resolve(id)?.title ?? t("comicDrama.referenceVersion")}</span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={readOnly}
                    onClick={() =>
                      patchShot({ referenceVersionIds: shot.referenceVersionIds.filter(item => item !== id) })
                    }
                  >
                    {t("storyboard.remove")}
                  </Button>
                </li>
              ))}
            </ul>
            <Button
              variant="outline"
              type="button"
              size="sm"
              disabled={readOnly || shot.referenceVersionIds.length >= MAX_SHOT_REFERENCES}
              onClick={() =>
                onPick("IMAGE", resource => {
                  if (!shot.referenceVersionIds.includes(resource.versionId))
                    patchShot({ referenceVersionIds: [...shot.referenceVersionIds, resource.versionId] });
                })
              }
            >
              {t("storyboard.chooseReference")}
            </Button>
          </Panel>
          <Panel title={t("comicDrama.selectedVisual")}>
            <div className="comic-drama-field-row">
              {(["IMAGE", "VIDEO"] as const).map(kind => {
                const field = kind === "IMAGE" ? "imageVersionId" : "videoVersionId";
                const approval = kind === "IMAGE" ? "appearanceBasis" : "videoAppearanceBasis";
                const resource = resolve(shot[field]);
                const changedDialogue = kind === "VIDEO" && generatedVideoDialogueChanged(shot, episode);
                return (
                  <div className="comic-drama-stack" key={kind}>
                    <Button
                      type="button"
                      variant="outline"
                      disabled={readOnly}
                      onClick={() =>
                        onPick(kind, chosen =>
                          patchShot({
                            [field]: chosen.versionId,
                            [approval]: appearanceBasis(shot, episode, style),
                            ...(kind === "VIDEO"
                              ? {
                                  videoDialogueBasis: videoDialogueBasis(shot, episode),
                                  generatedVideoDialogueBasis:
                                    chosen.versionId === shot.videoVersionId &&
                                    typeof shot.generatedVideoDialogueBasis === "string"
                                      ? videoDialogueBasis(shot, episode)
                                      : null,
                                }
                              : {}),
                          }),
                        )
                      }
                    >
                      {t(kind === "IMAGE" ? "comicDrama.chooseKeyframe" : "comicDrama.chooseVideo")}
                    </Button>
                    {resource ? <DramaResourcePreview projectId={projectId} resource={resource} /> : null}
                    {changedDialogue ? (
                      <p className="ui-muted">{t("comicDrama.generatedVideoDialogueChanged")}</p>
                    ) : null}
                    {visualNeedsReview(shot, episode, style, kind) ? (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={readOnly}
                        onClick={() =>
                          patchShot({
                            [approval]: appearanceBasis(shot, episode, style),
                            ...(changedDialogue
                              ? { generatedVideoDialogueBasis: videoDialogueBasis(shot, episode) }
                              : {}),
                          })
                        }
                      >
                        {t(kind === "IMAGE" ? "comicDrama.keepKeyframe" : "comicDrama.keepVideo")}
                      </Button>
                    ) : null}
                    {shot[field] ? (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={readOnly}
                        onClick={() =>
                          patchShot({
                            [field]: null,
                            ...(kind === "VIDEO"
                              ? { generatedVideoDialogueBasis: null, videoDialogueBasis: null }
                              : {}),
                          })
                        }
                      >
                        {t("storyboard.remove")}
                      </Button>
                    ) : null}
                  </div>
                );
              })}
            </div>
          </Panel>
          <Button type="button" onClick={() => onOpenEdit(shot.id)}>
            {t("comicDrama.openEdit")}
          </Button>
        </section>
      ) : historyPending || (byTask && operations.error) ? null : (
        <EmptyState
          title={t(episode.shots.length ? "resources.emptySearch" : "comicDrama.noShots")}
          action={
            <Button type="button" disabled={readOnly || episode.shots.length >= MAX_EPISODE_SHOTS} onClick={addShot}>
              {t("comicDrama.newShot")}
            </Button>
          }
        />
      )}
      {importing && !readOnly ? (
        <ImportStoryboard
          projectId={projectId}
          episodeId={episode.id}
          expectedVersion={savedVersion}
          onClose={() => setImporting(false)}
          onImport={result => {
            onImported(result);
            onFilter(ALL_SHOTS);
          }}
        />
      ) : null}
    </div>
  );
  return (
    <>
      {storyboard}
      {renderMedia(shot?.id)}
    </>
  );
}
