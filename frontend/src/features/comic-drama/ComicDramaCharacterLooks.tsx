import { useContext, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { getCharacterRevision } from "@/shared/api/characterNodes";
import { listCharacters, type CharacterProfile } from "@/shared/api/client";
import type { ComicDramaCharacterLook, ComicDramaDocument } from "@/shared/api/comicDrama";
import { t } from "@/shared/i18n";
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
import { LoadingState } from "@/shared/ui/LoadingState";
import { EmptyState, Notice, Panel } from "@/shared/ui/PagePrimitives";
import { Select } from "@/shared/ui/Select";
import { CharacterReferenceImage } from "../characters/CharacterReferencePicker";
import { DramaField } from "./ComicDramaControls";
import type { DramaUpdate } from "./comicDramaDraft";
import { ComicDramaReadOnly } from "./comicDramaReadOnly";

export function DramaPinnedLook({
  projectId,
  selection,
  profile,
}: {
  projectId: string;
  selection: ComicDramaCharacterLook;
  profile: CharacterProfile | undefined;
}) {
  const current = profile?.version === selection.characterVersion ? profile : undefined;
  const pinned = useQuery({
    queryKey: ["project-character-revision", projectId, selection.characterId, selection.characterVersion],
    queryFn: () => getCharacterRevision(projectId, selection.characterId, selection.characterVersion),
    enabled: !current,
    retry: false,
  });
  const exact = current ?? pinned.data;
  const look = exact?.content.looks.find(item => item.id === selection.lookId);
  return (
    <span>
      {exact?.content.name ?? profile?.content.name ?? t("comicDrama.characterReference")}
      {look ? ` · ${look.name}` : ""} · v{selection.characterVersion}
    </span>
  );
}

export function ComicDramaCharacterLooks({
  projectId,
  document,
  onUpdate,
}: {
  projectId: string;
  document: ComicDramaDocument;
  onUpdate: (update: DramaUpdate) => void;
}) {
  const readOnly = useContext(ComicDramaReadOnly);
  const characters = useQuery({
    queryKey: ["characters", projectId],
    queryFn: () => listCharacters(projectId),
    retry: false,
  });
  const active = characters.data?.characters.filter(item => !item.archived) ?? [];
  const [replacement, setReplacement] = useState<CharacterProfile>();

  function affected(characterId: string) {
    return document.episodes.flatMap(episode =>
      episode.shots.flatMap(shot => {
        const current = shot.characterLooks?.find(look => look.characterId === characterId);
        return current ? [{ key: `${episode.id}/${shot.id}`, title: `${episode.title} · ${shot.title}`, current }] : [];
      }),
    );
  }

  return (
    <Panel title={t("character.title")}>
      {characters.isPending ? <LoadingState compact label={t("common.loading")} /> : null}
      {characters.error ? (
        <Notice tone="danger">
          <p>{characters.error.message}</p>
          <Button type="button" size="sm" variant="outline" onClick={() => void characters.refetch()}>
            {t("common.retryRead")}
          </Button>
        </Notice>
      ) : null}
      {characters.isSuccess && !active.length ? <EmptyState title={t("character.empty")} /> : null}
      <ul className="comic-drama-edit-list">
        {active.map(profile => {
          const used = affected(profile.id);
          return (
            <li className="comic-drama-stack" key={profile.id}>
              <div className="comic-drama-row-heading">
                <strong>
                  {profile.content.name} · v{profile.version}
                </strong>
                {used.length && profile.content.looks.some(look => look.views.length > 0) ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={readOnly}
                    onClick={() => setReplacement(profile)}
                  >
                    {t("comicDrama.changeCharacterLook")}
                  </Button>
                ) : null}
              </div>
              <p className="ui-muted">{profile.content.looks.map(look => look.name).join(" · ")}</p>
              {used.length ? (
                <p className="ui-muted">
                  {t("comicDrama.referencesUsed", { 0: used.map(item => item.title).join(", ") })}
                </p>
              ) : null}
            </li>
          );
        })}
      </ul>
      {replacement && !readOnly ? (
        <ReplaceLook
          projectId={projectId}
          profile={replacement}
          shots={affected(replacement.id)}
          onClose={() => setReplacement(undefined)}
          onApply={(lookId, targets) => {
            onUpdate(value => ({
              ...value,
              episodes: value.episodes.map(episode => ({
                ...episode,
                shots: episode.shots.map(shot =>
                  targets.has(`${episode.id}/${shot.id}`)
                    ? {
                        ...shot,
                        characterLooks: shot.characterLooks?.map(look =>
                          look.characterId === replacement.id
                            ? { characterId: replacement.id, characterVersion: replacement.version, lookId }
                            : look,
                        ),
                      }
                    : shot,
                ),
              })),
            }));
            setReplacement(undefined);
          }}
        />
      ) : null}
    </Panel>
  );
}

function ReplaceLook({
  projectId,
  profile,
  shots,
  onClose,
  onApply,
}: {
  projectId: string;
  profile: CharacterProfile;
  shots: { key: string; title: string; current: ComicDramaCharacterLook }[];
  onClose: () => void;
  onApply: (lookId: string, targets: Set<string>) => void;
}) {
  const [lookId, setLookId] = useState("");
  const [targets, setTargets] = useState<string[]>([]);
  const look = profile.content.looks.find(item => item.id === lookId);
  const affected = look
    ? shots.filter(({ current }) => current.lookId !== look.id || current.characterVersion !== profile.version)
    : [];
  return (
    <Dialog
      open
      onOpenChange={open => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="app-page comic-drama-dialog">
        <DialogHeader>
          <DialogTitle>
            {t("comicDrama.changeCharacterLook")} · {profile.content.name}
          </DialogTitle>
          <DialogDescription>{t("comicDrama.referenceImpact")}</DialogDescription>
        </DialogHeader>
        <DramaField label={t("comicDrama.chooseLook")}>
          {id => (
            <Select
              id={id}
              value={lookId}
              onChange={event => {
                setLookId(event.target.value);
                setTargets([]);
              }}
            >
              <option value="">{t("comicDrama.chooseLook")}</option>
              {profile.content.looks
                .filter(item => item.views.length)
                .map(item => (
                  <option value={item.id} key={item.id}>
                    {item.name}
                  </option>
                ))}
            </Select>
          )}
        </DramaField>
        {look?.views[0] ? (
          <div className="w-32">
            <CharacterReferenceImage projectId={projectId} versionId={look.views[0].versionId} alt={look.name} />
          </div>
        ) : null}
        <FieldGroup>
          {affected.map(({ key, title, current }) => (
            <Field key={key} orientation="horizontal" className="comic-drama-checkbox">
              <Checkbox
                id={`comic-look-${key}`}
                checked={targets.includes(key)}
                onCheckedChange={checked =>
                  setTargets(value => (checked === true ? [...value, key] : value.filter(item => item !== key)))
                }
              />
              <FieldLabel htmlFor={`comic-look-${key}`}>
                {title} · <DramaPinnedLook projectId={projectId} selection={current} profile={profile} />
              </FieldLabel>
            </Field>
          ))}
        </FieldGroup>
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button type="button" disabled={!look || !targets.length} onClick={() => onApply(lookId, new Set(targets))}>
            {t("comicDrama.updateReferencesAndShots")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
