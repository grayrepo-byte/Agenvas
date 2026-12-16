import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { DramaVideoSelect, useVideoCatalog } from "./DramaVideoSelect";
import { modelUnavailable, pickVideoModel, videoWorkflow } from "./dramaModels";
import type { CharacterProfile } from "@/shared/api/client";
import type { ResolveDramaResource } from "./ComicDramaScript";
import type { DramaUpdate } from "./comicDramaDraft";
import { LookCandidates, AppliedLooks, type ShotTarget } from "./DramaLooks";
import { Link } from "react-router";
import { getMediaSettings } from "@/shared/api/client";
import {
  quoteDramaProduction,
  type ComicDramaDocument,
  type ComicDramaEpisode,
  type DramaBatchQuote,
  type DramaProduction,
  type DramaQuoteRequest,
} from "@/shared/api/comicDrama";
import { t } from "@/shared/i18n";
import { getVoiceDisplayName, VOICES } from "@/shared/media/voiceCatalog";
import { Checkbox } from "@/shared/ui/primitives/checkbox";
import { Button } from "@/shared/ui/primitives/button";
import { Progress } from "@/shared/ui/primitives/progress";
import { Field, FieldLabel } from "@/shared/ui/primitives/field";
import { CaretRight, FilmStrip, ImageSquare, Microphone, SpeakerHigh } from "@/shared/ui/icons";
import { LoadingState } from "@/shared/ui/LoadingState";
import { Notice } from "@/shared/ui/PagePrimitives";
import { Select } from "@/shared/ui/Select";
import { batchCost, quotedPrice } from "./comicDramaMediaBatch";
import { InitialMusic, useInitialMusic } from "./DramaMusic";
import { useBatchView } from "./DramaBatchView";
import { episodeCode } from "./comicDramaDeliveryStatus";
import { Visual } from "./DramaPreview";

export function useDramaQuote(
  projectId: string,
  version: number,
  progress: DramaProduction,
  document: ComicDramaDocument,
  enabled: boolean,
) {
  const [autoCast, setAutoCast] = useState(true);
  const [portraits, setPortraits] = useState<{ scope: string; sources: ShotTarget[] }>();
  const [trialChoice, setTrial] = useState<{ basis: string; target: ShotTarget | null }>();
  type Choice = Partial<Record<"IMAGE_GENERATION" | "VIDEO_GENERATION" | "AUDIO_GENERATION", string>>;
  const selectionScope = [projectId, progress.settings.videoCapabilityId, progress.settings.aspectRatio].join("/");
  const [selection, setSelection] = useState<{ scope: string; choices: Choice }>();
  // A previous quote must not override a new video model picked in production settings.
  const selected: Choice = selection?.scope === selectionScope ? selection.choices : {};
  const repairing = progress.problem === "DRAMA_SILENT_DIALOGUE";
  const models = useQuery({ queryKey: ["media-settings"], queryFn: getMediaSettings, enabled, retry: false });
  const capabilities = (models.data?.connections ?? [])
    .filter(connection => connection.enabled && connection.platform !== "LOCAL")
    .flatMap(connection => connection.capabilities.filter(item => item.enabled));
  function modelFor(kind: keyof typeof selected) {
    const choices = capabilities.filter(item => item.kind === kind);
    const preferred = models.data?.defaults.find(item => item.kind === kind)?.capabilityId;
    const id =
      choices.find(item => item.id === selected[kind])?.id ??
      choices.find(item => item.id === preferred)?.id ??
      choices[0]?.id;
    return {
      id,
      choices,
      change: (value: string) => setSelection({ scope: selectionScope, choices: { ...selected, [kind]: value } }),
    };
  }
  const catalog = useVideoCatalog(progress.settings.aspectRatio, enabled);
  const chosen = selected.VIDEO_GENERATION ?? progress.settings.videoCapabilityId;
  const current = pickVideoModel(catalog.data ?? [], chosen);
  const visual = { ...modelFor("VIDEO_GENERATION"), id: chosen ?? current?.id };
  const audio = modelFor("AUDIO_GENERATION");
  const frame = modelFor("IMAGE_GENERATION");
  const [page, setPage] = useState<{ key: string; read: number; total: number }>();
  const adapter = audio.choices.find(item => item.id === audio.id)?.adapterId;
  const supportsCasting = adapter === "VOLC_SEED_AUDIO_1" || adapter === "MOCK_AUDIO";
  // The choice only applies to this quote. In particular, never reuse it on the second
  // quote where the exact reference versions have become available.
  const scope = [projectId, version, progress.version, visual.id, progress.settings.aspectRatio].join("/");
  const basis = [projectId, version, progress.version].join("/");
  // Switching the provider or sampling options must never silently expand a one-shot quote.
  // Once the server adopts a prerequisite it remembers the shot even after closing the browser.
  const pendingTake = progress.trial && !progress.trial.videoVersionId ? progress.trial.target : undefined;
  const trialTake = (!repairing && (trialChoice?.basis === basis ? trialChoice.target : pendingTake)) || undefined;
  const lookSources = !trialTake && portraits?.scope === scope ? portraits.sources : [];
  const request: DramaQuoteRequest = {
    ...(lookSources.length ? { lookSources } : {}),
    ...(trialTake ? { trialTake } : {}),
    autoCast: supportsCasting && autoCast,
    expectedVersion: version,
    expectedProductionVersion: progress.version,
    visualCapabilityId: visual.id,
    audioCapabilityId: audio.id,
    keyframeCapabilityId: frame.id,
  };
  const key = JSON.stringify([projectId, request]);
  const quote = useQuery({
    queryKey: ["drama-batch-quote", projectId, request],
    queryFn: ({ signal }) =>
      quoteDramaProduction(projectId, request, signal, (read, total) => setPage({ key, read, total })),
    enabled: enabled && models.isSuccess && catalog.isSuccess,
    retry: false,
    staleTime: 0,
    refetchOnWindowFocus: true,
  });
  const ready =
    enabled && models.isSuccess && catalog.isSuccess && quote.isSuccess && !quote.isFetching && !quote.data.remaining;
  const ambiguous = quote.data?.items.some(item => item.mayDuplicate);
  const initialMusic = useInitialMusic(
    projectId,
    document,
    ready && !!quote.data?.items.length && !ambiguous && !lookSources.length && !trialTake,
  );
  const priced = quote.data?.items.filter(item => !item.mock);
  const demoOnly = Boolean(quote.data?.items.length && !priced?.length);
  const cost = priced && batchCost(priced.map(item => item.details));
  return {
    request,
    catalog,
    current,
    page: page?.key === key ? page : undefined,
    repairing,
    native: progress.settings.originalAudio && !repairing,
    initialMusic,
    supportsCasting,
    setAutoCast,
    lookSources,
    selectLooks: (sources: ShotTarget[]) => setPortraits({ scope, sources }),
    trialTake,
    trialResult: !trialTake && progress.trial?.videoVersionId ? progress.trial : undefined,
    chooseTrial: (target: ShotTarget | null) => {
      setPortraits(undefined);
      setTrial({ basis, target });
    },
    quote,
    visual,
    audio,
    frame,
    models,
    cost,
    ambiguous,
    demoOnly,
    approvedToken: ready && !ambiguous ? quote.data?.token : undefined,
  };
}

type Batch = ReturnType<typeof useDramaQuote>;
type BatchItem = DramaBatchQuote["items"][number];

/** Link the server's proposed casts to saved actors. IDs are scoped to an episode. */
export function batchCasting(document: ComicDramaDocument, items: BatchItem[]) {
  const roles = new Map<string, string>();
  if (!items.some(item => item.kind === "DUBBING")) return roles;
  const requested = new Map(
    items.filter(item => item.kind === "DUBBING").map(item => [`${item.episodeId}:${item.targetId}`, item]),
  );
  for (const episode of document.episodes) {
    for (const scene of episode.scenes) {
      for (const line of scene.lines) {
        if (line.kind !== "DIALOGUE" || !line.speaker.trim() || line.voice.trim()) continue;
        const item = requested.get(`${episode.id}:${line.id}`);
        if (item) roles.set(line.speaker.trim(), item.assignedVoice ?? "");
      }
    }
  }
  return roles;
}

function CastSummary({ batch, roles, disabled }: { batch: Batch; roles: Map<string, string>; disabled: boolean }) {
  if (!batch.supportsCasting || !roles.size) return null;
  const auto = !!batch.request.autoCast;
  return (
    <div className="drama-auto-cast">
      <label>
        <Checkbox checked={auto} disabled={disabled} onCheckedChange={value => batch.setAutoCast(value === true)} />
        {t("drama.autoCast")}
      </label>
      <div>
        {Array.from(roles, ([name, id]) => {
          const preset = VOICES.find(voice => voice.id === id);
          return (
            <span key={name}>
              <strong>{name}</strong> {preset ? getVoiceDisplayName(preset) : id || t("drama.castDefault")}
            </span>
          );
        })}
      </div>
      <p>{auto ? t("drama.autoCastHelp") : t("drama.autoCastFallback")}</p>
    </div>
  );
}

function CostLine({
  item,
  code,
  episode,
  open,
  trial,
}: {
  item: BatchItem;
  trial?: (button: Element) => void;
  code: string;
  episode?: ComicDramaEpisode;
  open: (shot: string, line?: string) => void;
}) {
  const audio = item.kind === "DUBBING";
  const index =
    episode?.shots.findIndex(shot => (audio ? shot.lineIds.includes(item.targetId) : shot.id === item.targetId)) ?? -1;
  const shot = episode?.shots[index];
  const line = audio
    ? episode?.scenes.flatMap(scene => scene.lines).find(entry => entry.id === item.targetId)
    : undefined;
  const label = line
    ? [line.speaker.trim() || t("comicDrama.narration"), line.text].join(" · ")
    : shot
      ? [shot.framing, shot.title].filter(Boolean).join(" · ")
      : item.details.title;
  const price = quotedPrice(item.details);
  const seconds = item.kind === "VIDEO" ? item.details.durationSeconds : null;
  const take = seconds ? t("drama.duration", { seconds }) : "";
  const summary = [take, label || item.details.title].filter(Boolean).join(" · ");
  const Icon = item.kind === "DUBBING" ? SpeakerHigh : item.kind === "VIDEO" ? FilmStrip : ImageSquare;
  return (
    <details className="drama-cost-row">
      <summary className="ui-focusable">
        <CaretRight aria-hidden />
        <span title={episode?.title}>
          {code}
          {index >= 0 ? " / " + String(index + 1).padStart(2, "0") : ""}
        </span>
        <span className="drama-cost-kind">
          <Icon aria-hidden />
          {item.kind === "DUBBING"
            ? t("drama.dubbing")
            : item.kind === "VIDEO"
              ? t("drama.video")
              : t("drama.keyframe")}
        </span>
        <strong title={summary}>{summary}</strong>
        <span>{item.mock ? t("drama.demoFee") : price ? `${price.amount} ${price.unit}` : t("drama.noQuote")}</span>
      </summary>
      {seconds && shot && seconds * 1000 !== shot.durationMs ? (
        <p>{t("drama.quotedTake", { seconds, cut: shot.durationMs / 1000 })}</p>
      ) : null}
      <p>{item.details.prompt}</p>
      {item.mayDuplicate ? <Notice tone="warning">{t("drama.unknown")}</Notice> : null}
      {shot ? (
        <Button type="button" size="sm" variant="ghost" onClick={() => open(shot.id, line?.id)}>
          {item.mayDuplicate ? t("drama.reviewTask") : line ? t("drama.editLine") : t("drama.editShot")}
        </Button>
      ) : null}
      {trial && shot && !audio && !item.mayDuplicate ? (
        <Button type="button" size="sm" variant="ghost" onClick={event => trial(event.currentTarget)}>
          <FilmStrip aria-hidden />
          {t("drama.trialThis")}
        </Button>
      ) : null}
    </details>
  );
}

export function DramaApproval({
  batch,
  document,
  projectId,
  profiles,
  resolve,
  patch,
  unsaved,
  disabled,
  open,
}: {
  batch: Batch;
  document: ComicDramaDocument;
  projectId: string;
  profiles: CharacterProfile[];
  resolve: ResolveDramaResource;
  patch: (update: DramaUpdate) => void;
  unsaved: boolean;
  disabled: boolean;
  open: (episodeId: string, shotId: string, review: boolean, lineId?: string) => void;
}) {
  const { quote, visual, audio, frame, models, cost } = batch;
  const episodes = new Map(
    document.episodes.map((item, index) => [item.id, { code: episodeCode(index + 1), episode: item }]),
  );
  const items = quote.data?.items ?? [];
  const view = useBatchView(document, items);
  const voices = items.filter(item => item.kind === "DUBBING").length;
  const error = models.error ?? batch.catalog.error ?? quote.error;
  const frames = items.filter(item => item.kind === "KEYFRAME").length;
  const showImage = !batch.repairing && (frames > 0 || !!error || (!quote.data && !!batch.current?.requiredImages));
  const showVoice = voices > 0 || (!batch.native && (!quote.data || !!error));
  const target = batch.trialTake ?? batch.trialResult?.target;
  const take = target && episodes.get(target.episodeId);
  const index = take?.episode.shots.findIndex(shot => shot.id === target?.shotId) ?? -1;
  const subject = take?.episode.shots[index];
  const canTrial =
    !disabled &&
    !batch.repairing &&
    !batch.lookSources.length &&
    !batch.trialTake &&
    !batch.ambiguous &&
    items.length > 1;
  const firstTake = canTrial && view.visible.find(item => item.kind === "VIDEO" || item.kind === "KEYFRAME");
  function priceTrial(item: BatchItem, button?: Element) {
    if (!canTrial || (item.kind !== "KEYFRAME" && item.kind !== "VIDEO")) return;
    button?.closest(".drama-stage-scroll")?.scrollTo({ top: 0 });
    batch.chooseTrial({ episodeId: item.episodeId, shotId: item.targetId });
  }
  return (
    <section className="drama-approval" aria-label={t("drama.quote")}>
      {batch.repairing ? <Notice tone="warning">{t("drama.repairDialogue")}</Notice> : null}
      {target && subject && take ? (
        <section className="drama-trial" aria-label={t("drama.trial")}>
          {batch.trialResult?.videoVersionId ? (
            <div className="drama-trial-player">
              <Visual
                projectId={projectId}
                versionId={batch.trialResult.videoVersionId}
                title={subject.title}
                resolve={resolve}
                controls
              />
            </div>
          ) : null}
          <div>
            <span>{batch.trialResult ? t("drama.trialReady") : t("drama.trial")}</span>
            <h3>
              {take.code} / {String(index + 1).padStart(2, "0")} · {subject.title}
            </h3>
            <p>{batch.trialResult ? t("drama.trialResult") : t("drama.trialHint")}</p>
          </div>
          {batch.trialTake ? (
            <Button
              disabled={disabled}
              type="button"
              variant="outline"
              size="sm"
              onClick={() => batch.chooseTrial(null)}
            >
              {t("drama.trialExit")}
            </Button>
          ) : (
            <Button
              disabled={disabled}
              type="button"
              variant="outline"
              size="sm"
              onClick={() => open(target.episodeId, target.shotId, false)}
            >
              {t("drama.editShot")}
            </Button>
          )}
        </section>
      ) : null}
      <div
        className="drama-price-summary"
        data-motion={showImage && showVoice}
        data-models={Number(!batch.repairing) + Number(showImage) + Number(showVoice && !batch.lookSources.length)}
        data-portraits={!!batch.lookSources.length}
      >
        <div>
          <span>{t("drama.price")}</span>
          <strong>
            {batch.demoOnly
              ? t("drama.demoFree")
              : cost?.totals.join(" + ") || (cost?.unknown ? t("drama.unknownPrice", { count: cost.unknown }) : "—")}
          </strong>
          {cost?.unknown && cost.totals.length ? <span>{t("drama.unknownPrice", { count: cost.unknown })}</span> : null}
        </div>
        {!batch.repairing ? (
          <Field>
            <FieldLabel>{t("drama.videoModel")}</FieldLabel>
            <DramaVideoSelect
              models={batch.catalog.data ?? []}
              modelId={visual.id}
              loading={batch.catalog.isPending}
              disabled={disabled}
              change={visual.change}
            />
          </Field>
        ) : null}
        {(
          [
            ["drama.frameModel", showImage ? frame : undefined, ImageSquare],
            ["drama.voiceModel", showVoice ? audio : undefined, Microphone],
          ] as const
        ).map(
          ([key, model, Icon]) =>
            model &&
            (!batch.lookSources.length || key !== "drama.voiceModel") && (
              <Field key={key}>
                <FieldLabel>{t(key)}</FieldLabel>
                <Select
                  icon={<Icon aria-hidden />}
                  aria-label={t(key)}
                  value={model.id ?? ""}
                  disabled={disabled || !model.choices.length}
                  onChange={event => model.change(event.target.value)}
                >
                  {!model.id ? <option value="">{t("drama.defaultModel")}</option> : null}
                  {model.choices.map(choice => (
                    <option value={choice.id} key={choice.id}>
                      {choice.name}
                    </option>
                  ))}
                </Select>
              </Field>
            ),
        )}
      </div>
      {batch.current && !batch.repairing ? (
        <div className="drama-model-summary">
          <span>
            {batch.current.connection} · {modelUnavailable(batch.current) || videoWorkflow(batch.current)}
          </span>
          {quote.data ? (
            <strong>{t("drama.mediaBreakdown", { videos: items.length - voices - frames, frames, voices })}</strong>
          ) : null}
        </div>
      ) : null}
      {batch.native && batch.current?.nativeAudio === "REQUIRES_1080P" ? <Notice>{t("drama.nativeHd")}</Notice> : null}
      {unsaved ? (
        <Notice>{t("drama.draftChanged")}</Notice>
      ) : error ? (
        <Notice tone="danger">
          {error.message}
          {batch.lookSources.length ? (
            <Button type="button" variant="outline" size="sm" onClick={() => batch.selectLooks([])}>
              {t("drama.lookReset")}
            </Button>
          ) : null}
          <Button
            variant="outline"
            size="sm"
            onClick={() =>
              models.error
                ? void models.refetch()
                : batch.catalog.error
                  ? void batch.catalog.refetch()
                  : void quote.refetch()
            }
          >
            {t("common.retry")}
          </Button>
          <Button variant="link" size="sm" asChild>
            <Link to="/settings/media" target="_blank" rel="noopener noreferrer">
              {t("ui.pageShell.mediaSettings")}
            </Link>
          </Button>
        </Notice>
      ) : quote.isFetching && batch.page ? (
        <div className="drama-price-progress" role="status">
          <Progress value={(100 * batch.page.read) / batch.page.total} aria-label={t("drama.pendingPrice")} />
          {t("drama.readingBatch", { done: batch.page.read, total: batch.page.total })}
        </div>
      ) : quote.isFetching || models.isPending || batch.catalog.isPending ? (
        <LoadingState compact label={t("drama.pendingPrice")} />
      ) : null}
      {batch.ambiguous ? <Notice tone="warning">{t("drama.unknown")}</Notice> : null}
      {quote.data && !unsaved && !error && !quote.isFetching ? (
        <>
          <LookCandidates
            document={document}
            options={quote.data.lookOptions ?? []}
            selected={batch.lookSources}
            change={batch.selectLooks}
            disabled={disabled}
            open={(ep, shot) => open(ep, shot, false)}
          />
          <AppliedLooks
            projectId={projectId}
            document={document}
            items={items}
            profiles={profiles}
            resolve={resolve}
            patch={patch}
            open={(ep, shot) => open(ep, shot, true)}
            disabled={disabled}
          />
          <CastSummary batch={batch} roles={batchCasting(document, items)} disabled={disabled} />
          <InitialMusic music={batch.initialMusic} disabled={disabled} />
          <div className="drama-quote-intro">
            <div>
              <h3>{t("drama.requestList")}</h3>
              <span>{t("drama.chargeCount", { count: items.length })}</span>
              {firstTake ? (
                <Button
                  type="button"
                  className="drama-try-one"
                  size="sm"
                  variant="outline"
                  onClick={event => priceTrial(firstTake, event.currentTarget)}
                >
                  <FilmStrip aria-hidden />
                  {t("drama.trial")}
                </Button>
              ) : null}
            </div>
            <p>
              {batch.trialTake ? t("drama.trialConfirm") : t("drama.quoteHint")}{" "}
              {quote.data.mock ? t("drama.mockPlan") : null}
            </p>
            {quote.data.deferredVideos ? <p>{t("drama.frameFirst", { count: quote.data.deferredVideos })}</p> : null}
          </div>
          {view.picker}
          <div className="drama-quote-list">
            {view.visible.map(item => (
              <CostLine
                key={`${item.episodeId}-${item.kind}-${item.targetId}`}
                item={item}
                code={episodes.get(item.episodeId)?.code ?? ""}
                trial={canTrial ? button => priceTrial(item, button) : undefined}
                episode={episodes.get(item.episodeId)?.episode}
                open={(shot, line) => open(item.episodeId, shot, item.mayDuplicate, line)}
              />
            ))}
            {!items.length ? <p>{t("drama.noCharge")}</p> : null}
          </div>
        </>
      ) : null}
    </section>
  );
}
