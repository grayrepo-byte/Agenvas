import { useContext, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { getCharacterRevision } from "@/shared/api/characterNodes";
import type { CharacterProfile } from "@/shared/api/client";
import type { ComicDramaCharacterLook } from "@/shared/api/comicDrama";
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
import { Badge } from "@/shared/ui/primitives/badge";
import { Notice } from "@/shared/ui/PagePrimitives";
import { PlaceholderIcon } from "@/shared/ui/PlaceholderIcon";
import { DramaImageThumbnail } from "./ComicDramaResourcePicker";
import type { ResolveDramaResource } from "./ComicDramaScript";
import { Select } from "@/shared/ui/Select";
import { CharacterReferenceImage } from "../characters/CharacterReferencePicker";
import { DramaField } from "./ComicDramaControls";
import type { DramaUpdate } from "./comicDramaDraft";
import { ComicDramaReadOnly } from "./comicDramaReadOnly";

export function DramaPinnedLook({
  projectId,
  selection,
  profile,
  resolve,
}: {
  projectId: string;
  selection: ComicDramaCharacterLook;
  profile: CharacterProfile | undefined;
  resolve?: ResolveDramaResource;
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
  const versionId = look?.views[0]?.versionId;
  return (
    <span className="inline-flex items-center gap-2">
      {versionId && resolve?.(versionId) ? (
        <span className="comic-drama-match-image">
          <DramaImageThumbnail projectId={projectId} resource={resolve(versionId)} />
        </span>
      ) : null}
      <span>
        {exact?.content.name ?? profile?.content.name ?? t("comicDrama.characterReference")}
        {look && look.name !== exact?.content.name ? ` · ${look.name}` : ""} · v{selection.characterVersion}
      </span>
    </span>
  );
}

export type CharacterShotUse = { key: string; title: string; current: ComicDramaCharacterLook };

export function ComicDramaCharacterLooks({
  projectId,
  profile,
  shots,
  resolve,
  onUpdate,
  children,
}: {
  projectId: string;
  profile: CharacterProfile;
  shots: CharacterShotUse[];
  resolve: ResolveDramaResource;
  onUpdate: (update: DramaUpdate) => void;
  children: ReactNode;
}) {
  const readOnly = useContext(ComicDramaReadOnly);
  const [replacing, setReplacing] = useState(false);
  const [previewId, setPreviewId] = useState("");
  const { name, description, looks } = profile.content;
  const preview = looks.find(item => item.id === previewId) ?? looks.find(item => item.views.length) ?? looks[0];
  const image = preview?.views[0];

  return (
    <li className="comic-library-item">
      <div className="comic-library-image">
        {image ? (
          <DramaImageThumbnail projectId={projectId} resource={resolve(image.versionId)} />
        ) : (
          <PlaceholderIcon kind="character" />
        )}
      </div>
      <div className="comic-library-body">
        <div className="comic-library-title">
          <Badge variant="secondary">{t("comicDrama.libraryCharacters")}</Badge>
          <strong title={name}>{name}</strong>
          <span className="ui-muted">v{profile.version}</span>
        </div>
        {description ? (
          <p className="comic-library-description ui-muted" title={description}>
            {description}
          </p>
        ) : null}
        {looks.length > 1 ? (
          <Select
            aria-label={t("comicDrama.libraryPreviewLook", { 0: name })}
            value={preview?.id}
            onChange={event => setPreviewId(event.target.value)}
          >
            {looks.map(look => (
              <option key={look.id} value={look.id}>
                {look.name}
              </option>
            ))}
          </Select>
        ) : preview ? (
          <span className="truncate">{preview.name}</span>
        ) : null}
        {!image ? <p className="ui-muted">{t("comicDrama.libraryMissingLook")}</p> : null}
        <div className="comic-library-footer">
          {children}
          {shots.length && looks.some(look => look.views.length) ? (
            <Button type="button" variant="outline" size="sm" disabled={readOnly} onClick={() => setReplacing(true)}>
              {t("comicDrama.changeCharacterLook")}
            </Button>
          ) : null}
        </div>
      </div>
      {replacing && !readOnly ? (
        <ReplaceLook
          projectId={projectId}
          profile={profile}
          shots={shots}
          onClose={() => setReplacing(false)}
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
                          look.characterId === profile.id
                            ? { characterId: profile.id, characterVersion: profile.version, lookId }
                            : look,
                        ),
                      }
                    : shot,
                ),
              })),
            }));
            setReplacing(false);
          }}
        />
      ) : null}
    </li>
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
  shots: CharacterShotUse[];
  onClose: () => void;
  onApply: (lookId: string, targets: Set<string>) => void;
}) {
  const [lookId, setLookId] = useState("");
  const [targets, setTargets] = useState<string[]>([]);
  const [basis] = useState({ profile, shots });
  const changed = profile !== basis.profile || shots !== basis.shots;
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
        {changed ? <Notice tone="warning">{t("comicDrama.reviewChanged")}</Notice> : null}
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
          <Button
            type="button"
            disabled={changed || !look || !targets.length}
            onClick={() => onApply(lookId, new Set(targets))}
          >
            {t("comicDrama.updateReferencesAndShots")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
