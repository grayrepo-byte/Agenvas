import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useBeforeUnload, useLocation, useParams, useSearchParams } from "react-router";
import { ArrowLeft, ArrowRight, FilmSlate, SlidersHorizontal } from "@/shared/ui/icons";
import { ApiError, getCurrentUser } from "@/shared/api/client";
import {
  getDramaSeries,
  getDramaProduction,
  type DramaSeries,
  type DramaProduction,
  getComicDrama,
  getComicDramaAnalysisProgress,
  getComicDramaRevision,
  listComicDramaRevisions,
  loadComicDramaSample,
  saveComicDrama,
  type SaveComicDramaRequest,
  type ComicDramaEpisode,
  type ComicDramaWorkspace,
} from "@/shared/api/comicDrama";
import { formatDate, t, useLocale } from "@/shared/i18n";
import { createClientId } from "@/shared/lib/clientId";
import { PageShell } from "@/shared/ui/PageShell";
import { EmptyState, Notice } from "@/shared/ui/PagePrimitives";
import { LoadingState } from "@/shared/ui/LoadingState";
import { Button } from "@/shared/ui/primitives/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/shared/ui/primitives/dialog";
import { Tabs, TabsContent } from "@/shared/ui/primitives/tabs";
import { characterQueryOptions } from "../characters/characterQueries";
import { ComicDramaEpisodeSources, ComicDramaStory } from "./ComicDramaStory";
import { ComicDramaScript, type PickDramaResource } from "./ComicDramaScript";
import { visualDirection, ALL_SHOTS, ComicDramaShots } from "./ComicDramaShots";
import { ComicDramaReferences } from "./ComicDramaReferences";
import { ComicDramaEdit } from "./ComicDramaEdit";
import { ComicDramaResourcePicker, type ChosenResource } from "./ComicDramaResourcePicker";
import { ComicDramaTextCandidates } from "./ComicDramaTextCandidates";
import { ComicDramaActivity } from "./ComicDramaActivity";
import { ComicDramaRecovery, DRAMA_AUTOSAVE_MS } from "./ComicDramaRecovery";
import { backupDraft, removeBackup } from "./comicDramaBackup";
import { ComicDramaSplit } from "./ComicDramaSplit";
import { ComicDramaProduction } from "./ComicDramaProduction";
import type { ProductionTarget } from "./comicDramaProgress";
import { ComicDramaMediaPanel } from "./ComicDramaMediaPanel";
import { ComicDramaReadOnly } from "./comicDramaReadOnly";
import { useComicDramaEvents } from "./useComicDramaEvents";
import { useDramaDeliveryLimits } from "./useDramaDeliveryLimits";
import { ComicDramaDelivery, useDramaDelivery } from "./ComicDramaDelivery";
import {
  compareEpisodeDraft,
  parseAnalysisScope,
  replaceById,
  useComicDramaDrafts,
  type DramaDraft,
  type DramaSource,
  type DramaUpdate,
} from "./comicDramaDraft";
import { moveNativeCaptions } from "./comicDramaTimeline";
import { batchCasting, DramaApproval, useDramaQuote } from "./DramaApproval";
import { DramaBoard } from "./DramaBoard";
import { DramaLiveBatch } from "./DramaLiveBatch";
import { DramaCasting } from "./DramaCasting";
import { DramaCut, DramaDeliveries } from "./DramaCut";
import { DramaMusic } from "./DramaMusic";
import { DramaGuide } from "./DramaGuide";
import { DramaRewrite } from "./DramaRewrite";
import { DramaFooter } from "./DramaFooter";
import { EditorBar, EpisodeRail, Steps } from "./DramaNavigation";
import { EpisodeOutline, Manuscript, PreparingText, Screenplay } from "./DramaWriting";
import {
  currentSection,
  productionEpisode,
  hasStageContent,
  isDeliveryLimit,
  deliveryLimitHint,
  productionProblem,
  stageFor,
  targetStage,
  STAGE_VIEWS,
  type Section,
} from "./dramaFlow";
import { STAGES, STAGE_LABELS, sampleStory } from "./dramaStudio";
import { episodeCover, readDramaResources } from "./dramaResources";
import { useDramaCommands } from "./useDramaCommands";
import "./ComicDramaPage.css";
import "./DramaStudio.css";
import "./DramaEditor.css";

export function ComicDramaPage() {
  useLocale();
  const { projectId } = useParams();
  return projectId ? <ComicDramaWorkspacePage key={projectId} projectId={projectId} /> : null;
}

function ComicDramaWorkspacePage({ projectId }: { projectId: string }) {
  const client = useQueryClient();
  const session = useQuery({ queryKey: ["auth", "me"], queryFn: getCurrentUser, retry: false });
  useComicDramaEvents(projectId, session.isSuccess);
  const project = useQuery({
    queryKey: ["comic-drama-series", projectId],
    queryFn: ({ signal }) => getDramaSeries(projectId, signal),
    enabled: session.isSuccess,
    retry: false,
  });
  const progress = useQuery({
    queryKey: ["comic-drama-production", projectId],
    queryFn: async ({ signal }) => {
      const result = await getDramaProduction(projectId, signal);
      const current = client.getQueryData<DramaProduction>(["comic-drama-production", projectId]);
      return current && current.version > result.version ? current : result;
    },
    enabled: session.isSuccess,
    retry: false,
    refetchInterval: query => (query.state.data?.status === "RUNNING" ? 1400 : false),
  });
  const workspace = useQuery({
    queryKey: ["comic-drama", projectId],
    queryFn: async ({ signal }) => {
      const result = await getComicDrama(projectId, signal);
      // A GET begun before a successful PUT can finish afterwards, especially on SSE reconnect.
      const current = client.getQueryData<ComicDramaWorkspace>(["comic-drama", projectId]);
      return current && current.version > result.version ? current : result;
    },
    enabled: session.isSuccess,
    retry: false,
  });
  const basis = progress.data?.basisVersion;
  useEffect(() => {
    // A newer checkpoint may overtake a large document in transit. Let the read finish and
    // compare its version before requesting another one. A failed read waits for an explicit retry.
    if (
      basis !== undefined &&
      workspace.data &&
      workspace.data.version < basis &&
      !workspace.isFetching &&
      !workspace.isError
    )
      void client.invalidateQueries({ queryKey: ["comic-drama", projectId], exact: true }, { cancelRefetch: false });
  }, [basis, client, projectId, workspace.data, workspace.isError, workspace.isFetching]);
  useEffect(() => {
    if (progress.data?.status !== "RUNNING") {
      void client.invalidateQueries({ queryKey: ["comic-drama-operations", projectId] });
      void client.invalidateQueries({ queryKey: ["drama-library"] });
    }
  }, [client, projectId, progress.data?.status]);
  const error = project.error ?? workspace.error ?? progress.error;
  const ready = workspace.data && session.data && project.data && progress.data;
  return (
    <PageShell title={t("comicDrama.title")}>
      <div className="comic-drama-page">
        {!error && !ready ? <LoadingState label={t("common.loading")} /> : null}
        {error ? (
          <Notice tone="danger" title={t("comicDrama.loadFailed")}>
            <p>{error.message}</p>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => void Promise.all([workspace.refetch(), project.refetch(), progress.refetch()])}
            >
              {t("common.retryRead")}
            </Button>
            <Button asChild variant="ghost">
              <Link to="/drama-studio">
                <ArrowLeft aria-hidden />
                {t("drama.back")}
              </Link>
            </Button>
          </Notice>
        ) : null}
        {workspace.data && session.data && project.data && progress.data ? (
          <ComicDramaEditor
            series={project.data}
            ownerId={session.data.id}
            saved={workspace.data}
            flow={progress.data}
          />
        ) : null}
      </div>
    </PageShell>
  );
}

function targetControl(target: ProductionTarget) {
  if (target.view === "script" && target.line)
    return document.getElementById(`comic-script-line-${target.line}`)?.querySelector("textarea");
  if (target.view === "shots" && target.line) return document.getElementById(`comic-line-${target.line}`);
  if (target.view === "shots" && target.shot) return document.getElementById(`comic-shot-${target.shot}`);
  if (target.view === "edit" && target.shot)
    return (
      document.getElementById(`comic-clip-title-${target.shot}`) ??
      document.getElementById(`comic-clip-sync-${target.shot}`)
    );
}

function ComicDramaEditor({
  series,
  ownerId,
  saved,
  flow,
}: {
  series: DramaSeries;
  ownerId: string;
  saved: ComicDramaWorkspace;
  flow: DramaProduction;
}) {
  const projectId = series.id;
  const projectName = series.name;
  const archived = series.status === "ARCHIVED";
  const running = flow.status === "RUNNING";
  const syncing = flow.basisVersion > saved.version;
  const queryClient = useQueryClient();
  const key = `${ownerId}/${projectId}`;
  const locationKey = `agenvas.drama-studio.location.v1/${key}`;
  const [initialLocation] = useState(() => {
    try {
      const last = new URLSearchParams(localStorage.getItem(locationKey) ?? "");
      return !running && last.get("revision") === String(flow.version) ? last.toString() : "";
    } catch {
      return "";
    }
  });
  const [params, setParams] = useSearchParams(initialLocation);
  const [shotFilters, setShotFilters] = useState(ALL_SHOTS);
  const [history, setHistory] = useState(false);
  const [production, setProduction] = useState(false);
  const destination = useRef<{ id: string; target: ProductionTarget } | undefined>(undefined);
  const [analysisSource, setAnalysisSource] = useState<DramaSource>();
  const location = useLocation();
  const linkedSource = useMemo(
    () => parseAnalysisScope(new URLSearchParams(location.search).get("analysis")),
    [location],
  );
  const [comparison, setComparison] = useState<ComicDramaWorkspace>();
  const [picked, setPicked] = useState<Record<string, ChosenResource>>({});
  const [picker, setPicker] = useState<{ kind: ChosenResource["kind"]; choose: (resource: ChosenResource) => void }>();
  const exampleIntent = useRef<{ request: SaveComicDramaRequest; commandKey: string } | undefined>(undefined);
  const localDraft = useComicDramaDrafts(state => state.drafts[key]);
  const draft = archived ? undefined : localDraft;
  const workspace = draft?.base ?? saved;
  const current = draft?.document ?? saved.document;
  const section = currentSection(params.get("view"), flow, current);
  const advanced = params.get("advanced") === "1" || Boolean(linkedSource);
  const detailSection =
    section === "media" ? "shots" : section === "outline" ? "story" : section === "export" ? "edit" : section;
  const showDetails = advanced || section === "references";
  const scroll = useRef<HTMLDivElement>(null);
  const activeEpisode = productionEpisode(section, current, flow);
  const episode =
    current.episodes.find(item => item.id === params.get("episode")) ?? activeEpisode ?? current.episodes[0];
  const sceneId = params.get("scene") ?? undefined;
  const shotId = params.get("shot") ?? undefined;
  const limitIndex =
    flow.status === "BLOCKED" && isDeliveryLimit(flow.problem)
      ? current.episodes.findIndex(ep => ep.id === flow.episodeId)
      : -1;
  const { data: limits } = useDramaDeliveryLimits(projectId, {
    enabled:
      limitIndex >= 0 ||
      (showDetails && (detailSection === "shots" || detailSection === "edit") && !!episode?.shots.length),
  });

  // An episode may have been open as an unsaved split. Its old targets only become
  // visible to the history endpoint after this revision has reached the server.
  useEffect(() => {
    void queryClient.invalidateQueries({ queryKey: ["comic-drama-operations", projectId, "media-history"] });
  }, [queryClient, projectId, saved.version]);

  useBeforeUnload(event => {
    if (draft) {
      event.preventDefault();
      event.returnValue = "";
    }
  });
  const readAnalysisProgress = showDetails && detailSection === "story" && saved.document.chapters.length > 0;
  const chapterProgress = useQuery({
    queryKey: ["comic-drama-operations", projectId, "ANALYSIS", "progress", saved.version],
    queryFn: ({ signal }) => getComicDramaAnalysisProgress(projectId, signal),
    enabled: readAnalysisProgress,
    refetchInterval: query => (query.state.data?.some(progress => progress.status === "IN_PROGRESS") ? 2500 : false),
    retry: false,
  });
  const progressByChapter = useMemo(
    () => new Map(chapterProgress.data?.map(progress => [progress.chapterId, progress])),
    [chapterProgress.data],
  );
  const includeLooks =
    (showDetails && (detailSection === "references" || detailSection === "script" || detailSection === "shots")) ||
    (section === "media" &&
      flow.status === "AWAITING_APPROVAL" &&
      current.episodes.some(ep => ep.shots.some(shot => !!shot.characterLooks?.length)));
  const characters = useQuery({ ...characterQueryOptions(projectId), enabled: includeLooks });
  const live =
    running &&
    flow.stage === "MEDIA" &&
    section === "media" &&
    !showDetails &&
    flow.basisVersion === saved.version &&
    !draft &&
    flow.mediaProgress.length > 0;
  const coverIds = includeLooks
    ? (characters.data?.characters.flatMap(profile =>
        profile.archived ? [] : profile.content.looks.flatMap(look => look.views[0]?.versionId ?? []),
      ) ?? [])
    : [];
  // Adopting a generated result changes the draft before its first save. Read that exact
  // version immediately, without rescanning the catalogue for each text or timing edit.
  const resourceIds = [
    ...new Set(
      [
        ...current.references.map(item => item.versionId),
        ...coverIds,
        ...current.episodes.map(episodeCover),
        flow.trial?.videoVersionId,
        ...(episode?.scenes.flatMap(scene => scene.lines.map(line => line.audioVersionId)) ?? []),
        ...(episode?.shots.flatMap(shot => [shot.imageVersionId, shot.videoVersionId, ...shot.referenceVersionIds]) ??
          []),
        ...(episode?.edit?.clips.map(clip => clip.versionId) ?? []),
        episode?.edit?.musicVersionId,
      ].filter((id): id is string => !!id && !picked[id]),
    ),
  ].sort();
  const batchVersion = live ? flow.basisVersion : undefined;
  const resources = useQuery<Record<string, ChosenResource>>({
    queryKey: ["comic-drama-resource-index", projectId, resourceIds, batchVersion],
    placeholderData: previous => previous,
    enabled: section !== "story" && resourceIds.length > 0,
    queryFn: ({ signal }) => readDramaResources(queryClient, projectId, resourceIds, batchVersion, signal),
  });
  const resolve = (id: string | null) => (id ? (picked[id] ?? resources.data?.[id]) : undefined);
  function recordWorkspace(result: ComicDramaWorkspace) {
    queryClient.setQueryData<ComicDramaWorkspace>(["comic-drama", projectId], previous =>
      !previous || previous.version <= result.version ? result : previous,
    );
    void queryClient.invalidateQueries({ queryKey: ["comic-drama", projectId, "revisions"] });
  }
  const [cleanupFailed, setCleanupFailed] = useState(false);
  const lastSave = useRef<{ slot: string; result: ComicDramaWorkspace } | null>(null);
  function clearBackup(snapshot: DramaDraft) {
    if (typeof indexedDB === "undefined") return;
    void removeBackup(snapshot.slot).catch(() => setCleanupFailed(true));
  }
  const save = useMutation({
    mutationFn: ({ snapshot }: { snapshot: DramaDraft; automatic: boolean }) =>
      saveComicDrama(projectId, { expectedVersion: snapshot.base.version, document: snapshot.document }),
    onSuccess: (result, { snapshot }) => {
      recordWorkspace(result);
      useComicDramaDrafts.getState().acknowledge(key, snapshot, result);
      lastSave.current = { slot: snapshot.slot, result };
      const active = useComicDramaDrafts.getState().drafts[key];
      if (active?.slot !== snapshot.slot) clearBackup(snapshot);
      else if (active.base === result) {
        // The editor may already have unmounted. Persist the advanced base even then.
        void backupDraft(key, active).catch(() => setCleanupFailed(true));
      }
      setComparison(undefined);
    },
    onError: error => {
      if (error instanceof ApiError && error.status === 409) {
        void queryClient.invalidateQueries({ queryKey: ["comic-drama", projectId], exact: true });
      }
    },
  });
  const example = useMutation({
    mutationFn: ({ request, commandKey }: NonNullable<typeof exampleIntent.current>) =>
      loadComicDramaSample(projectId, request, commandKey),
    onSuccess: result => {
      recordWorkspace(result);
      exampleIntent.current = undefined;
      select("story", result.document.episodes[0]?.id);
    },
  });
  const blockingSave = save.isPending && !save.variables.automatic;
  const pendingSave = useRef<Promise<ComicDramaWorkspace> | undefined>(undefined);
  const { mutateAsync: saveSnapshot, isPending: saving, isError: saveFailed } = save;
  const writeSnapshot = useCallback(
    (input: { snapshot: DramaDraft; automatic: boolean }) => {
      const sent = saveSnapshot(input);
      pendingSave.current = sent;
      const release = () => {
        if (pendingSave.current === sent) pendingSave.current = undefined;
      };
      void sent.then(release, release);
      return sent;
    },
    [saveSnapshot],
  );
  const submitSave = useCallback(
    (input: { snapshot: DramaDraft; automatic: boolean }) => {
      if (!pendingSave.current) void writeSnapshot(input).catch(() => undefined);
    },
    [writeSnapshot],
  );
  async function flush() {
    const acknowledged = pendingSave.current ? await pendingSave.current : undefined;
    const latest = useComicDramaDrafts.getState().drafts[key];
    return latest ? await writeSnapshot({ snapshot: latest, automatic: false }) : (acknowledged ?? saved);
  }
  function follow(reviewStage?: DramaProduction["stage"], focus?: { episodeId: string; shotId: string }) {
    // Stay on the shot being reviewed when moving from storyboard to media to cut.
    // A running writer, a new approval or a manual return to progress should follow the queue.
    const next = new URLSearchParams();
    if (focus) {
      next.set("episode", focus.episodeId);
      next.set("shot", focus.shotId);
    } else if (
      episode &&
      (section === "shots" || section === "media") &&
      (reviewStage === "MEDIA" || reviewStage === "EDIT" || reviewStage === "STORYBOARD")
    ) {
      next.set("episode", episode.id);
      if (shotId && episode.shots.some(shot => shot.id === shotId)) next.set("shot", shotId);
    }
    setParams(next, { replace: true });
    setShotFilters(ALL_SHOTS);
    setAnalysisSource(undefined);
    try {
      localStorage.removeItem(locationKey);
    } catch {
      /* Optional last location. */
    }
  }
  const command = useDramaCommands({ projectId, flow, saved, flush, follow });
  const busy = command.controls.isPending;
  // Only the automated delivery has a shared season format. Manual exports can choose per-episode settings.
  const deliveryFormat =
    flow.stage === "EXPORT" ||
    command.settings.resolution !== flow.settings.resolution ||
    command.settings.burnCaptions !== flow.settings.burnCaptions
      ? command.settings
      : undefined;
  const writable = !archived && !running && !syncing && !busy && !blockingSave && !example.isPending;
  const needsApproval = section === "media" && flow.status === "AWAITING_APPROVAL" && !advanced;
  const batch = useDramaQuote(
    projectId,
    saved.version,
    flow,
    current,
    needsApproval && !archived && !draft && flow.basisVersion === saved.version && !command.changed,
  );
  const patch = (update: DramaUpdate, manual = false) => {
    if (!writable) return;
    // A resource picker can retain its callback beyond the save that cleared this branch.
    // Reuse only our own acknowledgement, never an unrelated server snapshot.
    const accepted = lastSave.current;
    const base = accepted && accepted.slot === draft?.slot ? accepted.result : saved;
    useComicDramaDrafts.getState().change(key, base, update, manual);
  };
  const updateEpisode = (update: (episode: ComicDramaEpisode) => ComicDramaEpisode) => {
    if (episode)
      patch(document => ({
        ...document,
        episodes: replaceById(document.episodes, episode.id, current => moveNativeCaptions(current, update(current))),
      }));
  };
  const select = (
    view: Section,
    id = episode?.id,
    entity?: { scene?: string | null; shot?: string | null; details?: boolean },
  ) => {
    const next = new URLSearchParams(params);
    next.set("view", view);
    if (entity?.details) next.set("advanced", "1");
    if (id) next.set("episode", id);
    else next.delete("episode");
    if (id !== episode?.id) {
      next.delete("scene");
      next.delete("shot");
    }
    if (view !== section || id !== episode?.id) {
      next.delete("analysis");
      setAnalysisSource(undefined);
      setShotFilters(ALL_SHOTS);
    }
    for (const field of ["scene", "shot"] as const) {
      const value = entity?.[field];
      if (value === null) next.delete(field);
      else if (value) next.set(field, value);
    }
    setParams(next, { replace: true });
    // Keep this location pointer independent of the scoped IndexedDB recovery document.
    const remembered = new URLSearchParams({ revision: String(flow.version) });
    for (const key of ["view", "episode", "scene", "shot", "advanced"]) {
      const value = next.get(key);
      if (value) remembered.set(key, value);
    }
    try {
      localStorage.setItem(locationKey, remembered.toString());
    } catch {
      /* Browser storage permission is optional. */
    }
  };
  const openShot = (episodeId: string, id: string) => {
    const shot = current.episodes.find(item => item.id === episodeId)?.shots.find(item => item.id === id);
    if (shot) {
      setShotFilters(ALL_SHOTS);
      select("shots", episodeId, { shot: shot.id, scene: shot.sceneId });
    }
  };
  const pick: PickDramaResource = (kind, choose) => {
    if (writable) setPicker({ kind, choose });
  };
  const versionConflict = Boolean(draft && saved.version > draft.base.version);

  useEffect(() => {
    if (!draft || draft.manual || !writable || saving || saveFailed || versionConflict || comparison || picker) return;
    const timer = window.setTimeout(() => submitSave({ snapshot: draft, automatic: true }), DRAMA_AUTOSAVE_MS);
    return () => window.clearTimeout(timer);
  }, [draft, writable, saving, saveFailed, versionConflict, comparison, picker, submitSave]);
  const comparingLatest = versionConflict && comparison?.version === saved.version;
  const changes = comparingLatest && draft ? compareEpisodeDraft(draft, saved) : undefined;
  const sourceAction =
    episode?.sources.length && (section === "script" || section === "shots") ? (
      <ComicDramaEpisodeSources
        projectId={projectId}
        episode={episode}
        chapters={current.chapters}
        savedChapters={workspace.document.chapters}
      />
    ) : undefined;

  const selectedId = episode?.id;
  useEffect(() => {
    if (scroll.current) scroll.current.scrollTop = 0;
  }, [section, selectedId, showDetails]);
  // Closing the dialog and committing the router transition can be separate renders.
  // Focusing from the dialog cleanup would target the previous stage on slower devices.
  useEffect(() => {
    const desired = destination.current;
    if (
      !desired ||
      production ||
      (!showDetails && section !== "script") ||
      desired.id !== selectedId ||
      desired.target.view !== section
    )
      return;
    const { target } = desired;
    if ((target.scene && target.scene !== sceneId) || (target.shot && target.shot !== shotId)) return;
    const handle = requestAnimationFrame(() => {
      destination.current = undefined;
      const focus =
        targetControl(target) ?? document.querySelector<HTMLElement>(".drama-step-rail [role=tab][aria-selected=true]");
      focus?.focus({ preventScroll: true });
      focus?.scrollIntoView({ block: "center", inline: "nearest" });
    });
    return () => cancelAnimationFrame(handle);
  }, [production, section, selectedId, showDetails, sceneId, shotId]);
  const activeStage = stageFor(section);
  const target = targetStage(section, current, flow);
  const title =
    section === "references"
      ? t("comicDrama.references")
      : needsApproval
        ? t("drama.quote")
        : live
          ? t("drama.liveBatch")
          : t(STAGE_LABELS[activeStage]);
  const hasContent = hasStageContent(section, current, episode?.id);
  const fullSeries = section === "story" || section === "outline" || section === "export" || needsApproval || live;
  const showEpisodes = !!episode && (!fullSeries || showDetails);
  const showDelivery = section === "export" && !showDetails && hasContent && !!episode;
  const delivery = useDramaDelivery(projectId, current, deliveryFormat, showDelivery);
  const downloadInFooter =
    showDelivery &&
    flow.status === "COMPLETED" &&
    !archived &&
    !draft &&
    !command.changed &&
    flow.basisVersion === saved.version &&
    current.episodes.every(ep => delivery.data?.get(ep.id)?.state === "CURRENT");

  const changeDetails = () => {
    const next = new URLSearchParams(params);
    next.delete("analysis");
    if (advanced) next.delete("advanced");
    else next.set("advanced", "1");
    setParams(next, { replace: true });
  };
  const editor = (
    <Tabs
      className="drama-editor"
      data-aspect={command.settings.aspectRatio}
      value={section}
      activationMode="manual"
      onValueChange={value => {
        const stage = STAGES.find(item => STAGE_VIEWS[item] === value);
        if (stage) select(STAGE_VIEWS[stage]);
      }}
    >
      <EditorBar
        series={series}
        archived={archived}
        dirty={!!draft}
        disabled={!writable || versionConflict}
        saving={saving}
        autoSave={!draft?.manual && !versionConflict && !saveFailed}
        save={() => draft && submitSave({ snapshot: draft, automatic: false })}
        history={() => setHistory(true)}
        progress={episode ? () => setProduction(true) : undefined}
        references={() => (section === "references" ? follow() : select("references"))}
        active={section === "references"}
        mock={flow.mock}
        sample={series.sample}
      />
      <Steps
        section={section}
        doc={current}
        flow={flow}
        originalAudio={command.settings.originalAudio}
        delivered={flow.status === "COMPLETED" && !draft && flow.basisVersion === saved.version && !command.changed}
      />
      <div className="drama-workspace">
        {showEpisodes && episode ? (
          <EpisodeRail
            projectId={projectId}
            list={current.episodes}
            current={episode}
            select={id => select(section, id)}
            resolve={resolve}
            flow={flow}
            activeId={activeEpisode?.id}
          />
        ) : null}
        <div className="drama-stage-scroll" ref={scroll}>
          <div className="drama-stage" data-stage={section} data-advanced={showDetails}>
            <div className="drama-stage-header">
              <div>
                <h1>{title}</h1>
                {!fullSeries && episode ? (
                  <>
                    <span>
                      {t("drama.episode", { number: current.episodes.indexOf(episode) + 1 })} · {episode.title}
                    </span>
                    {section === "shots" && episode.shots.length ? (
                      <span className="drama-shot-summary">
                        {t("drama.shotCount", { count: episode.shots.length })} ·{" "}
                        {t("drama.duration", {
                          seconds:
                            Math.round(episode.shots.reduce((total, shot) => total + shot.durationMs, 0) / 100) / 10,
                        })}
                      </span>
                    ) : null}
                  </>
                ) : section === "outline" && current.episodes.length ? (
                  <span>{t("drama.epCount", { count: current.episodes.length })}</span>
                ) : null}
              </div>
              <div className="drama-stage-tools">
                {!archived && !advanced && !live && episode && (section === "shots" || section === "media") ? (
                  <DramaGuide document={current} disabled={!writable || versionConflict} patch={patch} />
                ) : null}
                {!archived && !advanced && !live && episode && section === "media" ? (
                  <DramaMusic
                    toolbar
                    key={episode.id}
                    projectId={projectId}
                    document={current}
                    episode={episode}
                    patch={patch}
                    resolve={resolve}
                    disabled={!writable || versionConflict}
                  />
                ) : null}
                {!archived && !advanced && !live && episode && (section === "script" || section === "media") ? (
                  <DramaCasting
                    suggestions={
                      needsApproval && batch.request.autoCast && batch.quote.data
                        ? batchCasting(current, batch.quote.data.items)
                        : undefined
                    }
                    projectId={projectId}
                    document={current}
                    disabled={!writable || versionConflict}
                    patch={patch}
                  />
                ) : null}
                {!archived &&
                !advanced &&
                hasContent &&
                episode &&
                (section === "script" ||
                  (section === "shots" && !!episode.shots.length) ||
                  (section === "outline" && current.chapters.some(chapter => chapter.text.trim()))) ? (
                  <DramaRewrite
                    key={section + episode.id + (shotId ?? "")}
                    projectId={projectId}
                    shotId={shotId}
                    resolve={resolve}
                    stage={activeStage}
                    episode={episode}
                    disabled={!writable || versionConflict}
                    command={command}
                    mock={flow.mock}
                  />
                ) : null}
                {section === "references" ? (
                  <Button type="button" variant="outline" size="sm" onClick={() => follow()}>
                    <ArrowLeft aria-hidden />
                    {t("drama.simple")}
                  </Button>
                ) : (
                  <Button
                    type="button"
                    variant={advanced ? "secondary" : "ghost"}
                    size="sm"
                    className="drama-toggle-details"
                    aria-label={t(advanced ? "drama.simple" : "drama.advanced")}
                    aria-pressed={advanced}
                    onClick={changeDetails}
                  >
                    <SlidersHorizontal aria-hidden />
                    <span>{t(advanced ? "drama.simple" : "drama.advanced")}</span>
                  </Button>
                )}
              </div>
            </div>
            {command.controls.error && !save.error ? (
              <Notice tone="danger">{command.controls.error.message}</Notice>
            ) : null}
            {syncing ? <LoadingState compact label={t("drama.progressCheck")} /> : null}
            {flow.status === "BLOCKED" ? (
              <Notice tone="warning" title={t("drama.blocked")}>
                <p title={flow.problem ?? undefined}>
                  {(limitIndex >= 0 && deliveryLimitHint(flow.problem, limitIndex + 1, limits)) ||
                    productionProblem(flow.problem)}
                </p>
                {limitIndex >= 0 && (!showDetails || detailSection !== "shots" || episode?.id !== flow.episodeId) ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => select("shots", current.episodes[limitIndex]?.id, { details: true })}
                  >
                    {t("drama.adjustEpisode", { number: limitIndex + 1 })}
                  </Button>
                ) : null}
                {flow.stage === "EXPORT" && section !== "edit" && flow.problem?.startsWith("VIDEO_COMPOSITION_") ? (
                  <Button variant="outline" size="sm" onClick={() => select("edit", flow.episodeId ?? episode?.id)}>
                    {t("comicDrama.openEdit")}
                  </Button>
                ) : null}
                {limitIndex < 0 && STAGE_VIEWS[flow.stage] !== section ? (
                  <Button variant="outline" size="sm" onClick={() => follow()}>
                    {t("drama.returnToStage")}
                  </Button>
                ) : null}
              </Notice>
            ) : null}
            {flow.status === "PAUSED" ? <Notice title={t("drama.paused")}>{t("drama.pauseHint")}</Notice> : null}
            {!archived ? (
              <ComicDramaRecovery
                scope={key}
                projectId={projectId}
                saved={saved}
                draft={draft}
                busy={saving || !writable}
                onRecover={save.reset}
              />
            ) : null}
            {cleanupFailed ? <Notice tone="warning">{t("comicDrama.cleanupFailed")}</Notice> : null}
            {draft?.manual && !versionConflict ? <Notice>{t("comicDrama.manualDraft")}</Notice> : null}
            {save.error ? (
              <Notice tone="danger" title={t("storyboard.saveFailed")}>
                <p>{save.error.message}</p>
              </Notice>
            ) : null}
            {versionConflict ? (
              <Notice tone="warning" title={t("common.versionConflict")}>
                <Button type="button" variant="outline" size="sm" onClick={() => setComparison(saved)}>
                  {t("comicDrama.compareSaved")}
                </Button>
              </Notice>
            ) : null}
            {archived ? <Notice tone="warning">{t("comicDrama.archived")}</Notice> : null}
            {showDetails && !running ? (
              <ComicDramaActivity
                projectId={projectId}
                document={current}
                episodeId={episode?.id}
                view={detailSection}
              />
            ) : null}
            {readAnalysisProgress && chapterProgress.isPending ? (
              <LoadingState compact label={t("comicDrama.chapterProgressLoading")} />
            ) : null}
            {readAnalysisProgress && chapterProgress.error ? (
              <Notice tone="danger" title={t("comicDrama.chapterProgressUnavailable")}>
                <p>{chapterProgress.error.message}</p>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={chapterProgress.isFetching}
                  onClick={() => void chapterProgress.refetch()}
                >
                  {t("common.retryRead")}
                </Button>
              </Notice>
            ) : null}
            {resources.error ? (
              <Notice tone="danger">
                <p>{resources.error.message}</p>
                <Button type="button" variant="outline" size="sm" onClick={() => void resources.refetch()}>
                  {t("common.retryRead")}
                </Button>
              </Notice>
            ) : null}
            {showDetails &&
            !archived &&
            episode &&
            episode.shots.length > 1 &&
            limits &&
            (detailSection === "edit" || detailSection === "shots") ? (
              <ComicDramaSplit
                key={episode.id}
                episode={episode}
                limits={limits}
                episodeCount={current.episodes.length}
                narrationVoice={current.narrationVoice}
                disabled={!writable || saving || versionConflict}
                onApply={parts => {
                  patch(
                    document => ({
                      ...document,
                      episodes: document.episodes.flatMap(item => (item.id === episode.id ? parts : [item])),
                    }),
                    true,
                  );
                  select(section, episode.id, { shot: null, scene: null });
                  setShotFilters(ALL_SHOTS);
                }}
              />
            ) : null}
            <TabsContent value={section} className="drama-stage-panel">
              {showDetails ? (
                <Tabs value={detailSection} inert={blockingSave || example.isPending} className="comic-drama-content">
                  {example.error ? <Notice tone="danger">{example.error.message}</Notice> : null}
                  {example.isPending ? <LoadingState compact label={t("common.loading")} /> : null}
                  <ComicDramaTextCandidates
                    projectId={projectId}
                    workspace={workspace}
                    document={current}
                    episode={episode}
                    section={detailSection}
                    sceneId={sceneId}
                    analysisSource={linkedSource ?? analysisSource}
                    chapterProgress={progressByChapter}
                    disabled={!writable || !!draft}
                    onAdopt={patch}
                    resolve={resolve}
                    onShotsApplied={(shot, scene) => {
                      setShotFilters(ALL_SHOTS);
                      select("shots", episode?.id, { shot, scene });
                    }}
                  />
                  <TabsContent value="story">
                    <ComicDramaStory
                      projectId={projectId}
                      document={current}
                      savedDocument={workspace.document}
                      currentEpisode={episode}
                      chapterProgress={progressByChapter}
                      onEpisode={id => select("story", id)}
                      onOpenScript={id => select("script", id)}
                      onAnalyzeSource={source => {
                        setAnalysisSource({ ...source });
                        if (params.has("analysis")) {
                          const next = new URLSearchParams(params);
                          next.delete("analysis");
                          setParams(next, { replace: true });
                        }
                      }}
                      onUpdate={patch}
                      exampleEnabled={!draft && writable}
                      onExample={() => {
                        if (!writable || draft) return;
                        exampleIntent.current ??= {
                          request: {
                            expectedVersion: saved.version,
                            document: { ...saved.document, ...sampleStory() },
                          },
                          commandKey: createClientId(),
                        };
                        example.mutate(exampleIntent.current);
                      }}
                    />
                  </TabsContent>
                  <TabsContent value="script">
                    {episode ? (
                      <ComicDramaScript
                        key={episode.id}
                        projectId={projectId}
                        episode={episode}
                        narrationVoice={current.narrationVoice}
                        sceneId={sceneId}
                        sourceAction={sourceAction}
                        onScene={id => select("script", episode.id, { scene: id })}
                        onUpdate={updateEpisode}
                        onPick={pick}
                        resolve={resolve}
                        onOpenShots={() => select("shots")}
                      />
                    ) : (
                      <NoEpisode onBack={() => select("story")} />
                    )}
                  </TabsContent>
                  <TabsContent value="shots">
                    {episode ? (
                      <div className="comic-drama-stack">
                        {limits && episode.shots.length > limits.maxShots ? (
                          <Notice tone="warning" title={t("comicDrama.deliveryOverBudget")}>
                            {t("comicDrama.deliveryShots", { 0: episode.shots.length, 1: limits.maxShots })} ·{" "}
                            {t("comicDrama.deliveryReduceShots", { 0: episode.shots.length - limits.maxShots })}
                          </Notice>
                        ) : null}
                        <ComicDramaShots
                          key={episode.id}
                          projectId={projectId}
                          episode={episode}
                          style={visualDirection(current)}
                          references={current.references}
                          shotId={shotId}
                          sceneId={sceneId}
                          filters={shotFilters}
                          onFilter={setShotFilters}
                          sourceAction={sourceAction}
                          onShot={(shot, scene) => select("shots", episode.id, { shot, scene })}
                          onUpdate={updateEpisode}
                          onPick={pick}
                          resolve={resolve}
                          onOpenReferences={() => select("references")}
                          onOpenEdit={id => select("edit", episode.id, { shot: id })}
                          renderMedia={activeShotId => (
                            <ComicDramaMediaPanel
                              key={episode.id}
                              projectId={projectId}
                              ownerId={ownerId}
                              workspace={workspace}
                              document={current}
                              episode={episode}
                              shotId={activeShotId}
                              disabled={!writable || !!draft}
                              resolve={resolve}
                              saving={!writable && !archived}
                              onAdopt={patch}
                            />
                          )}
                        />
                      </div>
                    ) : (
                      <NoEpisode onBack={() => select("story")} />
                    )}
                  </TabsContent>
                  <TabsContent value="edit">
                    {episode ? (
                      <ComicDramaEdit
                        aspectRatio={command.settings.aspectRatio}
                        initialResolution={command.settings.resolution}
                        initialBurn={command.settings.burnCaptions}
                        episodeNumber={current.episodes.indexOf(episode) + 1}
                        key={episode.id}
                        projectId={projectId}
                        ownerId={ownerId}
                        episode={episode}
                        style={visualDirection(current)}
                        narrationVoice={current.narrationVoice}
                        savedVersion={saved.version}
                        unsaved={!!draft}
                        shotId={shotId}
                        onUpdate={updateEpisode}
                        onPick={pick}
                        resolve={resolve}
                        onShot={id => openShot(episode.id, id)}
                      />
                    ) : (
                      <NoEpisode onBack={() => select("story")} />
                    )}
                  </TabsContent>
                  <TabsContent value="references">
                    <ComicDramaReferences
                      projectId={projectId}
                      document={current}
                      episode={episode}
                      onOpenShot={openShot}
                      onUpdate={patch}
                      onPick={pick}
                      resolve={resolve}
                    />
                  </TabsContent>
                </Tabs>
              ) : needsApproval ? (
                command.changed || flow.basisVersion !== saved.version || draft ? (
                  <Notice>{t(command.changed ? "drama.newSettings" : "drama.refreshAfterEdit")}</Notice>
                ) : (
                  <DramaApproval
                    batch={batch}
                    projectId={projectId}
                    profiles={characters.data?.characters ?? []}
                    resolve={resolve}
                    patch={patch}
                    document={current}
                    unsaved={!!draft}
                    disabled={!writable}
                    open={(id, shot, review, line) => {
                      if (line && !review) {
                        const scene = current.episodes
                          .find(item => item.id === id)
                          ?.scenes.find(entry => entry.lines.some(voice => voice.id === line))?.id;
                        destination.current = { id, target: { view: "script", scene, line } };
                        select("script", id, { scene, shot });
                        return;
                      }
                      const scene = current.episodes
                        .find(item => item.id === id)
                        ?.shots.find(item => item.id === shot)?.sceneId;
                      const next = new URLSearchParams({ view: "shots", episode: id, shot });
                      if (scene) next.set("scene", scene);
                      if (review) {
                        next.set("advanced", "1");
                        destination.current = { id, target: { view: "shots", scene, shot, line } };
                      }
                      setShotFilters(ALL_SHOTS);
                      setParams(next, { replace: true });
                    }}
                  />
                )
              ) : live ? (
                <DramaLiveBatch projectId={projectId} progress={flow} document={current} />
              ) : !hasContent &&
                running &&
                flow.stage === activeStage &&
                (section === "outline" || section === "script" || section === "shots") ? (
                <PreparingText
                  flow={flow}
                  document={current}
                  episode={episode}
                  queued={!!activeEpisode && activeEpisode.id !== episode?.id}
                />
              ) : !hasContent ? (
                <div className="drama-waiting-stage">
                  {running || syncing ? (
                    <LoadingState label={t("drama.waiting", { stage: t(STAGE_LABELS[flow.stage]) })} />
                  ) : (
                    <>
                      <FilmSlate weight="duotone" aria-hidden />
                      <h2>{t("drama.waitingStage")}</h2>
                    </>
                  )}
                  <p>{running ? t("drama.background") : t("drama.fillMissing")}</p>
                  {!running && !syncing ? (
                    <span>
                      {t("drama.goToNext", { stage: t(STAGE_LABELS[target]) })}
                      <ArrowRight aria-hidden />
                    </span>
                  ) : null}
                </div>
              ) : section === "story" ? (
                <Manuscript document={current} patch={patch} />
              ) : section === "outline" ? (
                <EpisodeOutline
                  document={current}
                  patch={patch}
                  duration={command.settings.targetSeconds}
                  openScript={id => select("script", id)}
                />
              ) : section === "script" && episode ? (
                <Screenplay key={episode.id} episode={episode} update={updateEpisode} />
              ) : (section === "shots" || section === "media") && episode ? (
                <DramaBoard
                  key={episode.id}
                  projectId={projectId}
                  episode={episode}
                  shotId={shotId}
                  onShot={(shot, scene) => select(section, episode.id, { shot, scene })}
                  resolve={resolve}
                  update={updateEpisode}
                  style={visualDirection(current)}
                  narrationVoice={current.narrationVoice}
                  media={section === "media"}
                />
              ) : section === "edit" && episode ? (
                <DramaCut
                  key={episode.id}
                  projectId={projectId}
                  document={current}
                  episode={episode}
                  update={updateEpisode}
                  patchDocument={patch}
                  resolve={resolve}
                  shotId={shotId}
                  onShot={shot => select("edit", episode.id, { shot })}
                  openShot={id => openShot(episode.id, id)}
                  aspectRatio={command.settings.aspectRatio}
                  resolution={command.settings.resolution}
                />
              ) : section === "export" && episode ? (
                <DramaDeliveries
                  delivery={delivery}
                  downloadInFooter={downloadInFooter}
                  ownerId={ownerId}
                  projectId={projectId}
                  projectName={projectName}
                  document={current}
                  episode={episode}
                  rendering={
                    running &&
                    flow.stage === "EXPORT" &&
                    (flow.episodeId
                      ? episode.id === flow.episodeId
                      : current.episodes[flow.completed]?.id === episode.id)
                  }
                  unsaved={!!draft}
                  resolve={resolve}
                  onEdit={shot => select("edit", episode.id, { shot })}
                  onEpisode={id => select("export", id)}
                />
              ) : null}
            </TabsContent>
          </div>
        </div>
      </div>
      {!archived ? (
        <DramaFooter
          download={
            downloadInFooter ? (
              <ComicDramaDelivery
                production={flow}
                primary
                onReview={id => select("export", id)}
                document={current}
                projectId={projectId}
                projectName={projectName}
                delivery={delivery}
                unsaved={false}
              />
            ) : null
          }
          command={command}
          flow={flow}
          document={current}
          section={section}
          target={target}
          disabled={!running && (syncing || versionConflict || blockingSave || example.isPending)}
          unsaved={!!draft}
          basisChanged={flow.basisVersion !== saved.version}
          follow={() => follow()}
          batch={batch}
          inspectingOtherEpisode={!!activeEpisode && episode?.id !== activeEpisode.id}
          approvalVisible={needsApproval}
        />
      ) : null}
      {picker && writable ? (
        <ComicDramaResourcePicker
          projectId={projectId}
          kind={picker.kind}
          onClose={() => setPicker(undefined)}
          onChoose={resource => {
            setPicked(value => ({ ...value, [resource.versionId]: resource }));
            picker.choose(resource);
          }}
        />
      ) : null}
      {production && episode ? (
        <ComicDramaProduction
          format={deliveryFormat}
          projectName={projectName}
          onUpdate={patch}
          projectId={projectId}
          document={current}
          episodeId={episode.id}
          unsaved={!!draft}
          onClose={() => setProduction(false)}
          onOpen={(id, target) => {
            destination.current = { id, target };
            setProduction(false);
            setShotFilters(ALL_SHOTS);
            select(target.view, id, { scene: target.scene ?? null, shot: target.shot ?? null, details: true });
          }}
        />
      ) : null}
      {history ? (
        <RevisionHistory
          projectId={projectId}
          onClose={() => setHistory(false)}
          onCompare={revision => {
            setComparison(revision);
            setHistory(false);
          }}
        />
      ) : null}
      {comparison ? (
        <Dialog
          open
          onOpenChange={open => {
            if (!open) setComparison(undefined);
          }}
        >
          <DialogContent className="app-page comic-drama-dialog" aria-describedby={undefined}>
            <DialogHeader>
              <DialogTitle>
                {t("comicDrama.compareSaved")} · v{comparison.version}
              </DialogTitle>
            </DialogHeader>
            {versionConflict && !comparingLatest ? (
              <Notice tone="warning">
                <Button variant="outline" size="sm" type="button" onClick={() => setComparison(saved)}>
                  {t("comicDrama.compareLatest", { 0: saved.version })}
                </Button>
              </Notice>
            ) : null}
            {comparingLatest ? (
              <Notice tone={changes?.merged ? "info" : "warning"}>
                {changes?.merged ? (
                  <>
                    <p>{t("comicDrama.mergeLocal", { 0: changes.local.join(" · ") })}</p>
                    {changes.remote.length ? (
                      <p>{t("comicDrama.mergeSaved", { 0: changes.remote.join(" · ") })}</p>
                    ) : null}
                    <p>{t("comicDrama.mergeHint", { 0: saved.version })}</p>
                  </>
                ) : changes?.overlaps.length ? (
                  t("comicDrama.mergeOverlap", { 0: changes.overlaps.join(" · ") })
                ) : (
                  t("comicDrama.mergeUnavailable")
                )}
              </Notice>
            ) : null}
            <div className="comic-drama-field-row comic-drama-diff">
              <section>
                <h3>{t("comicDrama.currentDraft")}</h3>
                <pre>{JSON.stringify(current, null, 2)}</pre>
              </section>
              <section>
                <h3>{t("comicDrama.savedVersion")}</h3>
                <pre>{JSON.stringify(comparison.document, null, 2)}</pre>
              </section>
            </div>
            <DialogFooter>
              <Button type="button" variant="ghost" onClick={() => setComparison(undefined)}>
                {t("common.cancel")}
              </Button>
              {versionConflict ? (
                <>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={!comparingLatest || !writable || saving}
                    onClick={() => {
                      if (draft) clearBackup(draft);
                      useComicDramaDrafts.getState().discard(key);
                      save.reset();
                      setComparison(undefined);
                    }}
                  >
                    {t("comicDrama.discardDraft")}
                  </Button>
                  {draft && changes?.merged ? (
                    <Button
                      type="button"
                      disabled={!writable || saving}
                      onClick={() => {
                        useComicDramaDrafts.getState().rebase(key, draft, saved);
                        save.reset();
                        setComparison(undefined);
                      }}
                    >
                      {t("comicDrama.mergeDraft")}
                    </Button>
                  ) : null}
                </>
              ) : (
                <Button
                  type="button"
                  disabled={!writable || saving}
                  onClick={() => {
                    patch(() => comparison.document, true);
                    setComparison(undefined);
                  }}
                >
                  {t("comicDrama.restoreDraft")}
                </Button>
              )}
            </DialogFooter>
          </DialogContent>
        </Dialog>
      ) : null}
    </Tabs>
  );
  return <ComicDramaReadOnly value={!writable}>{editor}</ComicDramaReadOnly>;
}

function NoEpisode({ onBack }: { onBack: () => void }) {
  return (
    <EmptyState
      title={t("comicDrama.noEpisodes")}
      action={
        <Button type="button" onClick={onBack}>
          {t("comicDrama.story")}
        </Button>
      }
    />
  );
}

function RevisionHistory({
  projectId,
  onClose,
  onCompare,
}: {
  projectId: string;
  onClose: () => void;
  onCompare: (revision: ComicDramaWorkspace) => void;
}) {
  const history = useInfiniteQuery({
    queryKey: ["comic-drama", projectId, "revisions"],
    queryFn: ({ pageParam }) => listComicDramaRevisions(projectId, pageParam),
    initialPageParam: undefined as number | undefined,
    getNextPageParam: page => (page.length > 0 ? page.at(-1)?.version : undefined),
  });
  const revision = useMutation({
    mutationFn: (version: number) => getComicDramaRevision(projectId, version),
    onSuccess: onCompare,
  });
  return (
    <Dialog
      open
      onOpenChange={open => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="app-page comic-drama-dialog" aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>{t("comicDrama.revisions")}</DialogTitle>
        </DialogHeader>
        {history.isPending ? <LoadingState compact label={t("common.loading")} /> : null}
        {history.error ? (
          <Notice tone="danger">
            <p>{history.error.message}</p>
            <Button variant="outline" size="sm" onClick={() => void history.refetch()}>
              {t("common.retryRead")}
            </Button>
          </Notice>
        ) : null}
        {revision.error ? <Notice tone="danger">{revision.error.message}</Notice> : null}
        {history.data?.pages[0]?.length === 0 ? <EmptyState title={t("comicDrama.noRevisions")} /> : null}
        <ol className="comic-drama-resources">
          {history.data?.pages.flatMap(page =>
            page.map(item => (
              <li key={item.version}>
                <Button
                  type="button"
                  variant="outline"
                  disabled={revision.isPending}
                  onClick={() => revision.mutate(item.version)}
                >
                  v{item.version} · {formatDate(item.createdAt)}
                </Button>
              </li>
            )),
          )}
        </ol>
        {history.hasNextPage ? (
          <Button
            size="sm"
            type="button"
            disabled={history.isFetchingNextPage}
            variant="outline"
            onClick={() => void history.fetchNextPage()}
          >
            {t("resources.loadMore")}
          </Button>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
