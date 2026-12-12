import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { CharacterProfile } from "@/shared/api/client";
import type { ComicDramaEpisode, ComicDramaReference, ComicDramaShot } from "@/shared/api/comicDrama";
import { t } from "@/shared/i18n";
import { Button } from "@/shared/ui/primitives/button";
import { Input } from "@/shared/ui/primitives/input";
import { Checkbox } from "@/shared/ui/primitives/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/shared/ui/primitives/dialog";
import { EmptyState, Notice } from "@/shared/ui/PagePrimitives";
import { LoadingState } from "@/shared/ui/LoadingState";
import { Select } from "@/shared/ui/Select";
import { characterQueryOptions } from "../characters/characterQueries";
import { DramaImageThumbnail } from "./ComicDramaResourcePicker";
import type { ResolveDramaResource } from "./ComicDramaScript";
import { planComicDramaShots } from "./comicDramaAutoShots";
import {
  createShotMatcher,
  MAX_EPISODE_SHOTS,
  MAX_SHOT_LOOKS,
  MAX_SHOT_REFERENCES,
  withShotMatches,
} from "./comicDramaMatching";

export type ShotReview = { mode: "AUTO" | "MATCH" } | { mode: "AI"; shots: ComicDramaShot[]; order: string[] };

const NO_CHARACTERS: CharacterProfile[] = [];
const TITLE = {
  AUTO: "comicDrama.planShots",
  MATCH: "comicDrama.matchAssets",
  AI: "comicDrama.reviewAiShots",
} as const;
const HINT = {
  AUTO: "comicDrama.planHint",
  MATCH: "comicDrama.matchHint",
  AI: "comicDrama.reviewAiHint",
} as const;
const KIND = {
  CHARACTER: "library.categories.character",
  SCENE: "library.categories.scene",
  PROP: "comicDrama.prop",
} as const;

type Props = {
  review: ShotReview;
  projectId: string;
  episode: ComicDramaEpisode;
  references: ComicDramaReference[];
  resolve: ResolveDramaResource;
  onClose: () => void;
  onApply: (shots: ComicDramaShot[], order: string[]) => void;
};

export function ComicDramaShotReview(props: Props) {
  const { review, projectId, episode, onClose } = props;
  const characters = useQuery(characterQueryOptions(projectId));
  const [sceneId, setSceneId] = useState("");
  const [source] = useState(episode);
  // A background workspace refresh must never silently retarget an open review.
  const stale = source !== episode;
  return (
    <Dialog
      open
      onOpenChange={open => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="app-page comic-drama-dialog comic-drama-shot-review">
        <DialogHeader>
          <DialogTitle>
            {t(TITLE[review.mode])} · {episode.title}
          </DialogTitle>
          <DialogDescription>{t(HINT[review.mode])}</DialogDescription>
        </DialogHeader>
        {stale ? (
          <Notice tone="warning">{t("comicDrama.reviewChanged")}</Notice>
        ) : (
          <>
            {review.mode !== "AI" && episode.scenes.length > 1 ? (
              <Select
                aria-label={t("comicDrama.planScope")}
                value={sceneId}
                onChange={event => setSceneId(event.target.value)}
              >
                <option value="">{t("comicDrama.allScenes")}</option>
                {episode.scenes.map((scene, index) => (
                  <option key={scene.id} value={scene.id}>
                    {index + 1}. {scene.title}
                  </option>
                ))}
              </Select>
            ) : null}
            {characters.error ? (
              <Notice tone="danger">
                {characters.error.message}
                <Button type="button" variant="outline" size="sm" onClick={() => void characters.refetch()}>
                  {t("common.retryRead")}
                </Button>
              </Notice>
            ) : null}
            {characters.isPending ? (
              <LoadingState compact label={t("common.loading")} />
            ) : (
              <ShotChoices {...props} sceneId={sceneId} characters={characters.data?.characters ?? NO_CHARACTERS} />
            )}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

type Timing = { framing: string; seconds: string };

function validDuration(seconds: string) {
  const ms = Number(seconds) * 1000;
  return ms >= 100 && ms <= 3_600_000 && Math.abs(ms - Math.round(ms)) < 1e-6;
}

function ShotChoices({
  review,
  episode,
  projectId,
  references,
  sceneId,
  characters,
  resolve,
  onApply,
  onClose,
}: Props & { sceneId: string; characters: CharacterProfile[] }) {
  const matching = review.mode === "MATCH";
  // Keep the proposed identities and the versions shown to the user fixed while they make edits.
  const [plan] = useState(() => {
    const board =
      review.mode === "AI"
        ? review
        : review.mode === "MATCH"
          ? { shots: episode.shots, order: [] }
          : planComicDramaShots(
              episode,
              episode.scenes.map(scene => scene.id),
            );
    return { ...board, match: createShotMatcher(episode, characters, references), references, characters };
  });
  // The scene picker filters the same proposal. Preserve manual choices, including deselections,
  // while the user moves between one scene and the episode.
  const scoped = useMemo(() => {
    const shots = sceneId ? plan.shots.filter(shot => shot.sceneId === sceneId) : plan.shots;
    const rows = shots.slice(0, MAX_EPISODE_SHOTS).flatMap((shot, index) => {
      const matches = plan.match(shot);
      if (matching && !matches.length) return [];
      return [{ shot, matches, number: matching ? episode.shots.indexOf(shot) + 1 : index + 1 }];
    });
    return { rows, total: shots.length };
  }, [episode, sceneId, plan, matching]);
  const [timings, setTimings] = useState<Record<string, Timing>>({});
  const [excluded, setExcluded] = useState<Set<string>>(new Set());
  const [overrides, setOverrides] = useState<Record<string, string[]>>({});
  const scenes = useMemo(() => new Map(episode.scenes.map(scene => [scene.id, scene])), [episode]);
  const lines = useMemo(
    () => new Map(episode.scenes.flatMap(scene => scene.lines.map(line => [line.id, line] as const))),
    [episode],
  );
  const rows = scoped.rows.map(row => {
    const ids = overrides[row.shot.id];
    const selected = row.matches.filter(match => (ids ? ids.includes(match.id) : match.suggested));
    const timing = timings[row.shot.id] ?? { framing: row.shot.framing, seconds: String(row.shot.durationMs / 1000) };
    const invalid = !validDuration(timing.seconds);
    const next = withShotMatches(
      matching
        ? row.shot
        : {
            ...row.shot,
            framing: timing.framing,
            durationMs: invalid ? row.shot.durationMs : Math.round(Number(timing.seconds) * 1000),
          },
      selected,
    );
    const overflow =
      next.referenceVersionIds.length > MAX_SHOT_REFERENCES || (next.characterLooks?.length ?? 0) > MAX_SHOT_LOOKS;
    return { ...row, selected, next, overflow, timing, invalid, enabled: !excluded.has(row.shot.id) };
  });
  const chosen = rows.filter(row => row.enabled && (!matching || row.selected.length > 0));
  const limit = !matching && chosen.length + episode.shots.length > MAX_EPISODE_SHOTS;
  const changed = plan.references !== references || plan.characters !== characters;
  const selectedCount = chosen.reduce((sum, row) => sum + row.selected.length, 0);
  const duration = chosen.reduce((sum, row) => sum + row.next.durationMs, 0);
  const totalMs = duration + episode.shots.reduce((sum, shot) => sum + shot.durationMs, 0);
  const enabledCount = rows.filter(row => row.enabled).length;
  const invalid = !matching && chosen.some(row => row.invalid);
  const covered = new Set([...episode.shots, ...chosen.map(row => row.shot)].flatMap(shot => shot.lineIds));
  const remaining = Array.from(lines.values()).filter(line => line.text.trim() && !covered.has(line.id)).length;
  return (
    <>
      {rows.length ? (
        <div className="comic-drama-review-summary">
          <label className="comic-drama-check-label">
            <Checkbox
              checked={enabledCount === rows.length ? true : enabledCount === 0 ? false : "indeterminate"}
              onCheckedChange={checked => {
                const next = new Set(excluded);
                for (const { shot } of rows) {
                  if (checked === true) next.delete(shot.id);
                  else next.add(shot.id);
                }
                setExcluded(next);
              }}
            />
            {t("comicDrama.planSelectAll")}
          </label>
          <div role="status" className="comic-drama-plan-counts">
            {invalid
              ? t("comicDrama.planInvalidDuration")
              : t("comicDrama.planSummary", {
                  0: chosen.length,
                  1: selectedCount,
                  2: duration / 1000,
                })}
            {!matching && !invalid ? (
              <span className="ui-muted">
                {t("comicDrama.planTotal", { 0: totalMs / 1000, 1: episode.targetSeconds })}
                {remaining ? " · " + t("comicDrama.planRemaining", { 0: remaining }) : ""}
              </span>
            ) : null}
          </div>
        </div>
      ) : null}
      <div className="comic-drama-review-body" key={sceneId}>
        {!rows.length ? <EmptyState title={t(matching ? "comicDrama.matchEmpty" : "comicDrama.planEmpty")} /> : null}
        {scoped.total > MAX_EPISODE_SHOTS ? (
          <Notice tone="warning">{t("comicDrama.planPartial", { 0: scoped.total, 1: MAX_EPISODE_SHOTS })}</Notice>
        ) : null}
        {rows.map(({ shot, number, matches, selected, enabled, overflow, timing, invalid }) => (
          <article className="comic-drama-review-row" key={shot.id}>
            <div className="comic-drama-row-heading">
              <label className="comic-drama-check-label">
                <Checkbox
                  checked={enabled}
                  onCheckedChange={checked => {
                    const next = new Set(excluded);
                    if (checked === true) next.delete(shot.id);
                    else next.add(shot.id);
                    setExcluded(next);
                  }}
                />
                <strong>
                  {number}. {shot.title}
                </strong>
              </label>
              <span className="ui-muted">{shot.sceneId && scenes.get(shot.sceneId)?.title}</span>
            </div>
            {!matching ? (
              <div className="comic-drama-shot-timing">
                <label>
                  {t("comicDrama.framing")}
                  <Input
                    density="compact"
                    disabled={!enabled}
                    value={timing.framing}
                    maxLength={240}
                    onChange={event =>
                      setTimings({ ...timings, [shot.id]: { ...timing, framing: event.target.value } })
                    }
                  />
                </label>
                <label>
                  {t("media.editor.durationSeconds")}
                  <Input
                    density="compact"
                    type="number"
                    inputMode="decimal"
                    min={0.1}
                    max={3600}
                    step={0.001}
                    disabled={!enabled}
                    aria-invalid={enabled && invalid}
                    value={timing.seconds}
                    onChange={event =>
                      setTimings({ ...timings, [shot.id]: { ...timing, seconds: event.target.value } })
                    }
                  />
                </label>
              </div>
            ) : (
              <p className="ui-muted">
                {[shot.framing, t("agent.approval.seconds", { 0: shot.durationMs / 1000 })].filter(Boolean).join(" · ")}
              </p>
            )}
            {shot.description && shot.description !== shot.title ? <p>{shot.description}</p> : null}
            {shot.lineIds.map(id => {
              const line = lines.get(id);
              return line ? (
                <p className="ui-muted" key={id}>
                  {line.speaker || t(line.kind === "NARRATION" ? "comicDrama.narration" : "comicDrama.dialogue")} ·{" "}
                  {line.text}
                </p>
              ) : null;
            })}
            {matches.length ? (
              <div className="comic-drama-actions">
                {matches.map(match => {
                  const resource = resolve(match.thumbnailId);
                  const version = match.kind === "CHARACTER" ? match.selection.characterVersion : resource?.versionNo;
                  return (
                    <label key={match.id} className="comic-drama-match">
                      <Checkbox
                        disabled={!enabled}
                        checked={selected.includes(match)}
                        onCheckedChange={checked => {
                          const keep = selected.filter(
                            item =>
                              item !== match &&
                              !(
                                checked === true &&
                                match.kind === "CHARACTER" &&
                                item.kind === "CHARACTER" &&
                                item.selection.characterId === match.selection.characterId
                              ),
                          );
                          if (checked === true) keep.push(match);
                          setOverrides({ ...overrides, [shot.id]: keep.map(item => item.id) });
                        }}
                      />
                      <span className="comic-drama-match-image">
                        <DramaImageThumbnail projectId={projectId} resource={resource} />
                      </span>
                      <span>
                        <small className="ui-muted">
                          {t(KIND[match.kind])}
                          {version ? ` · v${version}` : ""}
                        </small>
                        {match.label}
                      </span>
                    </label>
                  );
                })}
              </div>
            ) : null}
            {overflow && enabled ? (
              <Notice tone="warning">
                {t("comicDrama.matchLimit", { 0: MAX_SHOT_LOOKS, 1: MAX_SHOT_REFERENCES })}
              </Notice>
            ) : null}
          </article>
        ))}
      </div>
      {changed ? <Notice tone="warning">{t("comicDrama.reviewChanged")}</Notice> : null}
      {limit ? (
        <Notice tone="warning">
          {t("comicDrama.planLimit", { 0: MAX_EPISODE_SHOTS, 1: MAX_EPISODE_SHOTS - episode.shots.length })}
        </Notice>
      ) : null}
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={onClose}>
          {t("common.cancel")}
        </Button>
        <Button
          type="button"
          disabled={changed || invalid || !chosen.length || limit || chosen.some(row => row.overflow)}
          onClick={() =>
            onApply(
              chosen.map(row => row.next),
              plan.order,
            )
          }
        >
          {t(matching ? "comicDrama.applyMatches" : "comicDrama.applyShots", { 0: chosen.length })}
        </Button>
      </DialogFooter>
    </>
  );
}
