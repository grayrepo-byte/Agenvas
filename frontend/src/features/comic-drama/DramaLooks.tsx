import { useState } from "react";
import type { CharacterProfile } from "@/shared/api/client";
import type { ComicDramaCharacterLook, ComicDramaDocument, DramaBatchQuote } from "@/shared/api/comicDrama";
import { t } from "@/shared/i18n";
import { Dialog } from "@/shared/ui/Dialog";
import { ArrowUpRight, Eye } from "@/shared/ui/icons";
import { Button } from "@/shared/ui/primitives/button";
import { Checkbox } from "@/shared/ui/primitives/checkbox";
import { FieldLabel } from "@/shared/ui/primitives/field";
import type { ResolveDramaResource } from "./ComicDramaScript";
import { DramaPinnedLook } from "./ComicDramaCharacterLooks";
import { episodeCode } from "./comicDramaDeliveryStatus";
import type { DramaUpdate } from "./comicDramaDraft";
import { Visual } from "./DramaPreview";

type Plan = DramaBatchQuote["lookOptions"][number];
export type ShotTarget = Plan["source"];
type OpenShot = (episode: string, shot: string) => void;

const shotKey = (target: ShotTarget) => target.episodeId + "/" + target.shotId;
const pinKey = (pin: ComicDramaCharacterLook) => [pin.characterId, pin.characterVersion, pin.lookId].join("/");

function locate(document: ComicDramaDocument, target: ShotTarget) {
  const i = document.episodes.findIndex(episode => episode.id === target.episodeId);
  const episode = document.episodes[i];
  const j = episode?.shots.findIndex(shot => shot.id === target.shotId) ?? -1;
  return {
    code: episodeCode(i + 1) + " / " + String(j + 1).padStart(2, "0"),
    title: episode?.shots[j]?.title,
  };
}

function Scope({ document, targets, open }: { document: ComicDramaDocument; targets: ShotTarget[]; open: OpenShot }) {
  return (
    <div className="drama-look-scope">
      {targets.map(target => {
        const { code, title } = locate(document, target);
        return (
          <Button
            key={shotKey(target)}
            type="button"
            size="sm"
            variant="ghost"
            onClick={() => open(target.episodeId, target.shotId)}
          >
            <span>{code}</span>
            <strong>{title}</strong>
            <ArrowUpRight aria-hidden />
          </Button>
        );
      })}
    </div>
  );
}

export function LookCandidates({
  document,
  options,
  selected,
  change,
  open,
  disabled,
}: {
  document: ComicDramaDocument;
  options: Plan[];
  selected: ShotTarget[];
  change: (sources: ShotTarget[]) => void;
  open: OpenShot;
  disabled: boolean;
}) {
  if (!options.length) return null;
  const active = selected.length > 0;
  const all = selected.length === options.length;
  return (
    <section className="drama-looks" data-active={active}>
      <div className="drama-look-intro">
        <FieldLabel>
          <Checkbox
            disabled={disabled}
            checked={all || (active ? "indeterminate" : false)}
            onCheckedChange={checked => change(checked === true ? options.map(plan => plan.source) : [])}
          />
          {t("drama.lookFirst")}
        </FieldLabel>
        {!active ? <strong>{options.map(plan => plan.name).join(" · ")}</strong> : null}
        <span>{t(active ? "drama.lookActive" : "drama.lookHint")}</span>
      </div>
      {active ? (
        <div className="drama-look-options">
          {options.map(plan => {
            const key = shotKey(plan.source);
            const chosen = selected.some(source => shotKey(source) === key);
            const { code, title } = locate(document, plan.source);
            return (
              <div className="drama-look-option" key={key} data-checked={chosen}>
                <div>
                  {options.length > 1 ? (
                    <FieldLabel>
                      <Checkbox
                        disabled={disabled}
                        checked={chosen}
                        onCheckedChange={checked =>
                          change(
                            checked === true
                              ? [...selected, plan.source]
                              : selected.filter(source => shotKey(source) !== key),
                          )
                        }
                      />
                      <strong>{plan.name}</strong>
                    </FieldLabel>
                  ) : (
                    <strong>{plan.name}</strong>
                  )}
                  <Button
                    size="sm"
                    type="button"
                    variant="ghost"
                    title={[t("drama.lookPreviewSource"), title].join(" · ")}
                    onClick={() => open(plan.source.episodeId, plan.source.shotId)}
                  >
                    {code} <span>{title}</span> <ArrowUpRight aria-hidden />
                  </Button>
                </div>
                <details>
                  <summary className="ui-focusable" title={t("drama.lookUse")}>
                    {t("drama.lookApply", { count: plan.targets.length })}
                  </summary>
                  <Scope document={document} targets={plan.targets} open={open} />
                </details>
              </div>
            );
          })}
        </div>
      ) : null}
    </section>
  );
}

type Group = { pin: ComicDramaCharacterLook; targets: ShotTarget[] };

export function usedLooks(document: ComicDramaDocument, items: DramaBatchQuote["items"]) {
  const planned = new Set(
    items
      .filter(item => item.kind === "KEYFRAME" || item.kind === "VIDEO")
      .map(item => item.episodeId + "/" + item.targetId),
  );
  const groups = new Map<string, Group>();
  for (const episode of document.episodes) {
    for (const shot of episode.shots) {
      const target = { episodeId: episode.id, shotId: shot.id };
      if (!planned.has(shotKey(target))) continue;
      for (const pin of shot.characterLooks ?? []) {
        const key = pinKey(pin);
        const group: Group = groups.get(key) ?? { pin, targets: [] };
        group.targets.push(target);
        groups.set(key, group);
      }
    }
  }
  return groups;
}

/** Release only the exact pins the author reviewed. Other episodes, pinned versions and the source
 * picture stay available even if another batch also references the same character. */
export function releaseLook(document: ComicDramaDocument, { pin, targets }: Group): ComicDramaDocument {
  const scope = new Set(targets.map(shotKey));
  return {
    ...document,
    episodes: document.episodes.map(episode => ({
      ...episode,
      shots: episode.shots.map(shot =>
        scope.has(shotKey({ episodeId: episode.id, shotId: shot.id }))
          ? { ...shot, characterLooks: shot.characterLooks?.filter(other => pinKey(other) !== pinKey(pin)) }
          : shot,
      ),
    })),
  };
}

export function AppliedLooks({
  projectId,
  document,
  profiles,
  resolve,
  items,
  patch,
  open,
  disabled,
}: {
  projectId: string;
  document: ComicDramaDocument;
  profiles: CharacterProfile[];
  resolve: ResolveDramaResource;
  items: DramaBatchQuote["items"];
  patch: (update: DramaUpdate) => void;
  open: OpenShot;
  disabled: boolean;
}) {
  const [selected, setSelected] = useState("");
  const groups = usedLooks(document, items);
  if (!groups.size) return null;
  const active = groups.get(selected);
  const profile =
    active && profiles.find(row => row.id === active.pin.characterId && row.version === active.pin.characterVersion);
  const look = profile?.content.looks.find(item => item.id === active?.pin.lookId);
  const image = look?.views[0]?.versionId;
  return (
    <section className="drama-applied-looks">
      <h3>{t("drama.lookReview")}</h3>
      {Array.from(groups, ([key, group]) => (
        <Button key={key} type="button" size="content" variant="outline" onClick={() => setSelected(key)}>
          <DramaPinnedLook
            projectId={projectId}
            selection={group.pin}
            profile={profiles.find(row => row.id === group.pin.characterId)}
            resolve={resolve}
          />
          <span>{t("drama.lookApply", { count: group.targets.length })}</span>
          <Eye aria-hidden />
        </Button>
      ))}
      {active ? (
        <Dialog
          title={profile?.content.name ?? t("drama.lookReview")}
          description={t("drama.lookReleaseInfo")}
          className="drama-portrait-dialog"
          onClose={() => setSelected("")}
          onSubmit={event => {
            event.preventDefault();
            if (disabled) return;
            patch(current => releaseLook(current, active));
            setSelected("");
          }}
          footer={
            <>
              <Button variant="outline" type="submit" disabled={disabled}>
                {t("drama.lookRelease", { count: active.targets.length })}
              </Button>
              <Button type="button" onClick={() => setSelected("")}>
                {t("common.close")}
              </Button>
            </>
          }
        >
          <div className="drama-portrait-body">
            {image ? (
              <Visual
                title={profile?.content.name ?? ""}
                controls
                projectId={projectId}
                versionId={image}
                resolve={resolve}
              />
            ) : (
              <DramaPinnedLook projectId={projectId} selection={active.pin} profile={profile} resolve={resolve} />
            )}
            <Scope document={document} targets={active.targets} open={open} />
          </div>
        </Dialog>
      ) : null}
    </section>
  );
}
