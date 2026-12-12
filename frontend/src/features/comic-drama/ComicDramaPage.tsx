import { useEffect, useMemo, useRef, useState } from "react";
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useBeforeUnload, useLocation, useParams, useSearchParams } from "react-router";
import {
  ArrowLeft,
  BookOpen,
  CheckCircle,
  ClockCounterClockwise,
  Cube,
  FileText,
  FilmStrip,
  FloppyDisk,
  PencilSimple,
  SquaresFour,
  Stack,
} from "@/shared/ui/icons";
import { ApiError, getCurrentUser, getProject, listProjectResources } from "@/shared/api/client";
import {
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
import { ActivityIndicator } from "@/shared/ui/ActivityIndicator";
import { LoadingState } from "@/shared/ui/LoadingState";
import { Button } from "@/shared/ui/primitives/button";
import { Select } from "@/shared/ui/Select";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/shared/ui/primitives/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/shared/ui/primitives/tabs";
import { characterQueryOptions } from "../characters/characterQueries";
import { ComicDramaEpisodeSources, ComicDramaStory } from "./ComicDramaStory";
import { ComicDramaScript, type PickDramaResource } from "./ComicDramaScript";
import { ALL_SHOTS, ComicDramaShots } from "./ComicDramaShots";
import { ComicDramaReferences } from "./ComicDramaReferences";
import { ComicDramaEdit } from "./ComicDramaEdit";
import { ComicDramaResourcePicker, type ChosenResource } from "./ComicDramaResourcePicker";
import { ComicDramaTextCandidates } from "./ComicDramaTextCandidates";
import { ComicDramaActivity } from "./ComicDramaActivity";
import { ComicDramaRecovery, DRAMA_AUTOSAVE_MS } from "./ComicDramaRecovery";
import { backupDraft, removeBackup } from "./comicDramaBackup";
import { ComicDramaSplit } from "./ComicDramaSplit";
import { ComicDramaProduction } from "./ComicDramaProduction";
import { ComicDramaMediaPanel } from "./ComicDramaMediaPanel";
import { ComicDramaReadOnly } from "./comicDramaReadOnly";
import { useComicDramaEvents } from "./useComicDramaEvents";
import { useDramaDeliveryLimits } from "./useDramaDeliveryLimits";
import {
  compareEpisodeDraft,
  newChapter,
  newEpisode,
  newLine,
  newScene,
  newShot,
  parseAnalysisScope,
  replaceById,
  useComicDramaDrafts,
  type DramaDraft,
  type DramaSource,
  type DramaUpdate,
} from "./comicDramaDraft";
import "./ComicDramaPage.css";

const SECTIONS = ["story", "script", "shots", "edit", "references"] as const;
type Section = (typeof SECTIONS)[number];
const PAGE_TABS = {
  story: { label: "comicDrama.story", icon: BookOpen },
  script: { label: "comicDrama.script", icon: FileText },
  shots: { label: "comicDrama.shots", icon: SquaresFour },
  edit: { label: "comicDrama.edit", icon: FilmStrip },
  references: { label: "comicDrama.references", icon: Cube },
} as const;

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
    queryKey: ["projects", projectId],
    queryFn: () => getProject(projectId),
    enabled: session.isSuccess,
    retry: false,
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
  const error = project.error ?? workspace.error;
  return (
    <PageShell
      title={t("comicDrama.title")}
      description={project.data?.name}
      actions={
        <Button asChild variant="outline">
          <Link to={`/projects/${projectId}`}>
            <ArrowLeft data-icon="inline-start" aria-hidden />
            {t("canvas.workspace.canvasTitle")}
          </Link>
        </Button>
      }
    >
      <div className="comic-drama-page">
        {!error && (workspace.isPending || project.isPending) ? <LoadingState label={t("common.loading")} /> : null}
        {error ? (
          <Notice tone="danger" title={t("comicDrama.loadFailed")}>
            <p>{error.message}</p>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => void Promise.all([workspace.refetch(), project.refetch()])}
            >
              {t("common.retryRead")}
            </Button>
          </Notice>
        ) : null}
        {workspace.data && session.data && project.data ? (
          <ComicDramaEditor
            projectId={projectId}
            ownerId={session.data.id}
            projectName={project.data.name}
            saved={workspace.data}
            archived={project.data.status === "ARCHIVED"}
          />
        ) : null}
      </div>
    </PageShell>
  );
}

function ComicDramaEditor({
  projectId,
  ownerId,
  projectName,
  saved,
  archived,
}: {
  projectId: string;
  ownerId: string;
  projectName: string;
  saved: ComicDramaWorkspace;
  archived: boolean;
}) {
  const queryClient = useQueryClient();
  const key = `${ownerId}/${projectId}`;
  const locationKey = `agenvas.comic-drama.location.v1/${key}`;
  const [initialLocation] = useState(() => {
    try {
      return localStorage.getItem(locationKey) ?? "";
    } catch {
      return "";
    }
  });
  const [params, setParams] = useSearchParams(initialLocation);
  const [shotFilters, setShotFilters] = useState(ALL_SHOTS);
  const [history, setHistory] = useState(false);
  const [production, setProduction] = useState(false);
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
  const section = SECTIONS.find(item => item === params.get("view")) ?? "story";
  const episode = current.episodes.find(item => item.id === params.get("episode")) ?? current.episodes[0];
  const sceneId = params.get("scene") ?? undefined;
  const shotId = params.get("shot") ?? undefined;
  const { data: limits } = useDramaDeliveryLimits(projectId, {
    enabled: (section === "shots" || section === "edit") && !!episode?.shots.length,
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
  const readAnalysisProgress = section === "story" && saved.document.chapters.length > 0;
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
  const includeLooks = section === "references" || section === "script" || section === "shots";
  const characters = useQuery({ ...characterQueryOptions(projectId), enabled: includeLooks });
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
        ...(episode?.scenes.flatMap(scene => scene.lines.map(line => line.audioVersionId)) ?? []),
        ...(episode?.shots.flatMap(shot => [shot.imageVersionId, shot.videoVersionId, ...shot.referenceVersionIds]) ??
          []),
        ...(episode?.edit?.clips.map(clip => clip.versionId) ?? []),
        episode?.edit?.musicVersionId,
      ].filter((id): id is string => !!id && !picked[id]),
    ),
  ].sort();
  const resources = useQuery({
    queryKey: ["comic-drama-resource-index", projectId, resourceIds],
    enabled: section !== "story" && resourceIds.length > 0,
    queryFn: async ({ signal }) => {
      const needed = new Set(resourceIds);
      const result: Record<string, ChosenResource> = {};
      let cursor: string | undefined;
      while (needed.size > 0 && !signal.aborted) {
        const page = await listProjectResources(projectId, { cursor, limit: 100 });
        for (const item of page.items) {
          if (needed.delete(item.versionId)) result[item.versionId] = item;
        }
        cursor = page.nextCursor ?? undefined;
        if (!cursor) break;
      }
      return result;
    },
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
  const writable = !archived && !blockingSave && !example.isPending;
  const patch = (update: DramaUpdate, manual = false) => {
    if (!writable) return;
    // A resource picker can retain its callback beyond the save that cleared this branch.
    // Reuse only our own acknowledgement, never an unrelated server snapshot.
    const accepted = lastSave.current;
    const base = accepted && accepted.slot === draft?.slot ? accepted.result : saved;
    useComicDramaDrafts.getState().change(key, base, update, manual);
  };
  const updateEpisode = (update: (episode: ComicDramaEpisode) => ComicDramaEpisode) => {
    if (episode) patch(document => ({ ...document, episodes: replaceById(document.episodes, episode.id, update) }));
  };
  const select = (view: Section, id = episode?.id, entity?: { scene?: string | null; shot?: string | null }) => {
    const next = new URLSearchParams(params);
    next.set("view", view);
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
    const remembered = new URLSearchParams();
    for (const key of ["view", "episode", "scene", "shot"]) {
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
  const { mutate: submitSave, isPending: saving, isError: saveFailed } = save;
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

  const SaveIcon = draft ? PencilSimple : CheckCircle;
  const editor = (
    <Tabs
      value={section}
      onValueChange={value => {
        const section = SECTIONS.find(item => item === value);
        if (section) select(section);
      }}
    >
      <div className="comic-drama-toolbar">
        <TabsList variant="line" aria-label={t("comicDrama.title")}>
          {SECTIONS.map(item => {
            const { label, icon: Icon } = PAGE_TABS[item];
            return (
              <TabsTrigger key={item} value={item}>
                <Icon aria-hidden />
                {t(label)}
              </TabsTrigger>
            );
          })}
        </TabsList>
        <div className="comic-drama-actions">
          {current.episodes.length ? (
            <Button type="button" variant="ghost" onClick={() => setProduction(true)}>
              <Stack data-icon="inline-start" aria-hidden />
              {t("comicDrama.progress")}
            </Button>
          ) : null}
          {current.episodes.length ? (
            <Select
              aria-label={t("comicDrama.episodes")}
              value={episode?.id ?? ""}
              onChange={event => select(section, event.target.value)}
            >
              {current.episodes.map((item, index) => (
                <option key={item.id} value={item.id}>
                  {index + 1}. {item.title}
                </option>
              ))}
            </Select>
          ) : null}
          <Button
            type="button"
            variant="ghost"
            size="icon"
            title={t("comicDrama.revisions")}
            aria-label={t("comicDrama.revisions")}
            onClick={() => setHistory(true)}
          >
            <ClockCounterClockwise aria-hidden />
          </Button>
          <span
            className="comic-drama-save-state"
            role="status"
            title={
              archived || draft?.manual || versionConflict || saveFailed
                ? undefined
                : t("comicDrama.autosaveHint", { 0: DRAMA_AUTOSAVE_MS / 1000 })
            }
          >
            {save.isPending ? <ActivityIndicator /> : <SaveIcon size={16} aria-hidden />}
            {save.isPending ? t("comicDrama.saving") : draft ? t("common.unsavedChanges") : t("common.saved")}
          </span>
          <Button
            type="button"
            disabled={!draft || !writable || saving || versionConflict}
            onClick={() => draft && submitSave({ snapshot: draft, automatic: false })}
          >
            <FloppyDisk data-icon="inline-start" aria-hidden />
            {t("comicDrama.save")}
          </Button>
        </div>
      </div>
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
      <ComicDramaActivity projectId={projectId} document={current} episodeId={episode?.id} view={section} />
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
      {!archived && episode && episode.shots.length > 1 && limits && (section === "edit" || section === "shots") ? (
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
      <div inert={blockingSave || example.isPending} className="comic-drama-content">
        {example.error ? <Notice tone="danger">{example.error.message}</Notice> : null}
        {example.isPending ? <LoadingState compact label={t("common.loading")} /> : null}
        <ComicDramaTextCandidates
          projectId={projectId}
          workspace={workspace}
          document={current}
          episode={episode}
          section={section}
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
                request: { expectedVersion: saved.version, document: { ...saved.document, ...sampleStory() } },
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
                style={current.style}
                references={current.references}
                shotId={shotId}
                sceneId={sceneId}
                filters={shotFilters}
                onFilter={setShotFilters}
                sourceAction={sourceAction}
                savedVersion={saved.version}
                unsaved={!!draft}
                onShot={(shot, scene) => select("shots", episode.id, { shot, scene })}
                onUpdate={updateEpisode}
                onPick={pick}
                resolve={resolve}
                onOpenReferences={() => select("references")}
                onOpenEdit={id => select("edit", episode.id, { shot: id })}
                onImported={recordWorkspace}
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
              episodeNumber={current.episodes.indexOf(episode) + 1}
              key={episode.id}
              projectId={projectId}
              ownerId={ownerId}
              episode={episode}
              style={current.style}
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
      </div>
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
          projectName={projectName}
          onUpdate={patch}
          projectId={projectId}
          document={current}
          episodeId={episode.id}
          unsaved={!!draft}
          onClose={() => setProduction(false)}
          onOpen={(id, target) => {
            setProduction(false);
            setShotFilters(ALL_SHOTS);
            select(target.view, id, { scene: target.scene ?? null, shot: target.shot ?? null });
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
  return <ComicDramaReadOnly value={archived || blockingSave}>{editor}</ComicDramaReadOnly>;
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

function sampleStory() {
  const chapterOne = newChapter(t("comicDrama.exampleOne"), t("comicDrama.exampleOneText"));
  const chapterTwo = newChapter(t("comicDrama.exampleTwo"), t("comicDrama.exampleTwoText"));
  const episode = newEpisode(chapterOne.title);
  const second = newEpisode(chapterTwo.title);
  const scene = newScene(chapterOne.title);
  const narrator = { ...newLine(), kind: "NARRATION" as const, text: t("comicDrama.exampleNarration") };
  const dialogue = { ...newLine(), speaker: t("comicDrama.exampleSpeaker"), text: t("comicDrama.exampleDialogue") };
  const shots = Array.from({ length: 6 }, (_, index) => ({
    ...newShot(scene.id),
    durationMs: 6500,
    title: `${t("comicDrama.shot")} ${index + 1}`,
    description: (index < 3 ? chapterOne : chapterTwo).text,
    lineIds: index === 0 ? [narrator.id] : index === 2 ? [dialogue.id] : [],
  }));
  return {
    chapters: [chapterOne, chapterTwo],
    episodes: [
      {
        ...episode,
        outline: chapterOne.text,
        sources: [
          { chapterId: chapterOne.id, chapterVersion: chapterOne.version, start: 0, end: chapterOne.text.length },
        ],
        scenes: [{ ...scene, action: chapterOne.text, lines: [narrator, dialogue] }],
        shots,
      },
      {
        ...second,
        outline: chapterTwo.text,
        sources: [
          { chapterId: chapterTwo.id, chapterVersion: chapterTwo.version, start: 0, end: chapterTwo.text.length },
        ],
      },
    ],
  };
}
