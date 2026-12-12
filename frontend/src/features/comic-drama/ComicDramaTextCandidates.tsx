import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useContext, useEffect, useRef, useState } from "react";
import {
  getComicDramaCandidate,
  getComicDramaChapterRevision,
  getComicDramaRevision,
  listComicDramaOperations,
  proposeComicDramaText,
  type ComicDramaDocument,
  type ComicDramaEpisode,
  type ComicDramaOperation,
  type ComicDramaProposalRequest,
  type ComicDramaSource,
  type ComicDramaWorkspace,
} from "@/shared/api/comicDrama";
import { t } from "@/shared/i18n";
import { createClientId } from "@/shared/lib/clientId";
import { Field, FieldLabel } from "@/shared/ui/primitives/field";
import { Input } from "@/shared/ui/primitives/input";
import { FilmStrip, LinkSimple } from "@/shared/ui/icons";
import { TaskStatusIcon } from "@/shared/ui/TaskStatusIcon";
import { Button } from "@/shared/ui/primitives/button";
import { Checkbox } from "@/shared/ui/primitives/checkbox";
import { Notice, Panel } from "@/shared/ui/PagePrimitives";
import { LoadingState } from "@/shared/ui/LoadingState";
import { Select } from "@/shared/ui/Select";
import { ComicDramaChapterProgressBadge, type ChapterProgressById } from "./ComicDramaChapterProgressBadge";
import { sourceScopeKey } from "./comicDramaDraft";
import type { ResolveDramaResource } from "./ComicDramaScript";
import { ComicDramaShotReview, type ShotReview } from "./ComicDramaShotReview";
import { ComicDramaReadOnly } from "./comicDramaReadOnly";
import { insertPlannedShots } from "./comicDramaAutoShots";
import { nextOperationCursor } from "./comicDramaOperationHistory";
import { comicDramaProposals, storyboardProposalIds } from "./comicDramaProposal";

type Props = {
  projectId: string;
  workspace: ComicDramaWorkspace;
  document: ComicDramaDocument;
  episode: ComicDramaEpisode | undefined;
  section: "story" | "script" | "shots" | "edit" | "references";
  sceneId: string | undefined;
  analysisSource?: ComicDramaSource;
  chapterProgress: ChapterProgressById;
  disabled: boolean;
  resolve: ResolveDramaResource;
  onShotsApplied: (shotId: string, sceneId: string | null) => void;
  onAdopt: (update: (document: ComicDramaDocument) => ComicDramaDocument) => void;
};

type AnalysisChoice = {
  key: string;
  chapterId: string;
  chapterVersion: number;
  title: string;
  source?: ComicDramaSource;
};

const TEXT_KIND = { story: "OUTLINE", script: "SCRIPT", shots: "STORYBOARD" } as const;
const HISTORY_BATCH = 12;
const TERMINAL = new Set(["SUCCEEDED", "FAILED", "CANCELED", "BLOCKED", "UNKNOWN"]);
const STATUS = {
  READY: "imageStudio.status.ready",
  RUNNING: "imageStudio.status.running",
  SUBMITTING: "imageStudio.status.submitting",
  WAITING_PROVIDER: "imageStudio.status.waiting",
  UNKNOWN: "imageStudio.status.unknown",
  BLOCKED: "imageStudio.status.blocked",
  SUCCEEDED: "imageStudio.status.succeeded",
  FAILED: "imageStudio.status.failed",
  CANCELED: "imageStudio.status.canceled",
} as const satisfies Record<ComicDramaOperation["status"], string>;

export function ComicDramaTextCandidates(props: Props) {
  if (props.section === "edit" || props.section === "references") return null;
  const kind = TEXT_KIND[props.section];
  if (kind !== "OUTLINE" && !props.episode) return null;
  return <TextCandidates key={`${kind}:${props.episode?.id ?? ""}:${props.sceneId ?? ""}`} {...props} kind={kind} />;
}

function TextCandidates({
  projectId,
  workspace,
  document,
  episode,
  analysisSource,
  chapterProgress,
  disabled,
  onAdopt,
  onShotsApplied,
  resolve,
  kind,
}: Props & { kind: ComicDramaProposalRequest["kind"] }) {
  const readOnly = useContext(ComicDramaReadOnly);
  const client = useQueryClient();
  const [instruction, setInstruction] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [expanded, setExpanded] = useState<string>();
  const [visibleCount, setVisibleCount] = useState(HISTORY_BATCH);
  const [indices, setIndices] = useState<number[]>([]);
  const [attempt, setAttempt] = useState<{ key: string; request: ComicDramaProposalRequest }>();
  const [analysisId, setAnalysisId] = useState<string>();
  const [analysisScope, setAnalysisScope] = useState<string>();
  const analysisPanel = useRef<HTMLDetailsElement>(null);
  const [scriptTarget, setScriptTarget] = useState("");
  const [boardTarget, setBoardTarget] = useState("");
  const [review, setReview] = useState<ShotReview>();
  const chapterChoices = workspace.document.chapters
    .filter(chapter => chapter.text.length > 0)
    .map(chapter => ({
      key: `${chapter.id}:${chapter.version}`,
      chapterId: chapter.id,
      chapterVersion: chapter.version,
      title: t("comicDrama.sourceUpgradeChapterVersion", { 0: chapter.title, 1: chapter.version }),
    }));
  const sourceChoices =
    workspace.document.episodes
      .find(item => item.id === episode?.id)
      ?.sources.map((source, index) => ({
        key: sourceScopeKey(source),
        chapterId: source.chapterId,
        chapterVersion: source.chapterVersion,
        title: t("comicDrama.sourceUpgradeAnalysisOption", {
          0: index + 1,
          1: source.chapterVersion,
          2: source.start + 1,
          3: source.end,
        }),
        source,
      })) ?? [];
  const choices: AnalysisChoice[] = [...chapterChoices, ...sourceChoices];
  const requestedScope = analysisSource && sourceScopeKey(analysisSource);
  if (analysisSource && requestedScope && !choices.some(item => item.key === requestedScope)) {
    choices.push({
      key: requestedScope,
      chapterId: analysisSource.chapterId,
      chapterVersion: analysisSource.chapterVersion,
      title: t("comicDrama.analysisRange", {
        0: analysisSource.chapterVersion,
        1: analysisSource.start + 1,
        2: analysisSource.end,
      }),
      source: analysisSource,
    });
  }
  const scope = choices.find(item => item.key === (analysisScope ?? requestedScope)) ?? choices[0];
  const scopeSource = scope?.source;
  const currentChapter = workspace.document.chapters.find(
    chapter => chapter.id === scope?.chapterId && chapter.version === scope.chapterVersion,
  );
  const historicalChapter = useQuery({
    queryKey: ["comic-drama", projectId, "chapter", scope?.chapterId, scope?.chapterVersion],
    queryFn: () => getComicDramaChapterRevision(projectId, scope!.chapterId, scope!.chapterVersion),
    enabled: kind === "OUTLINE" && !!scope && !currentChapter,
    retry: false,
  });
  const analyzedChapter = currentChapter ?? historicalChapter.data;
  useEffect(() => {
    if (!requestedScope || kind !== "OUTLINE" || !analysisPanel.current) return;
    setAnalysisScope(requestedScope);
    setAnalysisId(undefined);
    analysisPanel.current.open = true;
    analysisPanel.current.focus();
  }, [analysisSource, kind, requestedScope]);
  const episodeId = kind === "OUTLINE" ? undefined : episode?.id;
  const queryKey = ["comic-drama-operations", projectId, kind, episodeId] as const;
  const operations = useInfiniteQuery({
    queryKey,
    queryFn: ({ pageParam }) => listComicDramaOperations(projectId, { kind, episodeId, beforeOperationId: pageParam }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: nextOperationCursor,
    refetchInterval: query =>
      query.state.data?.pages.some(page => page.some(operation => !TERMINAL.has(operation.status))) ? 1800 : false,
    retry: false,
  });
  const history = operations.data?.pages.flat() ?? [];
  async function showOlderCandidates() {
    if (history.length <= visibleCount) {
      const result = await operations.fetchNextPage({ cancelRefetch: false });
      if (!result.isSuccess) return;
    }
    setVisibleCount(current => current + HISTORY_BATCH);
  }
  const analyses = useQuery({
    queryKey: [
      "comic-drama-operations",
      projectId,
      "ANALYSIS",
      scope?.chapterId,
      scope?.chapterVersion,
      scopeSource?.start,
      scopeSource?.end,
    ],
    queryFn: () =>
      listComicDramaOperations(projectId, {
        kind: "ANALYSIS",
        targetId: scope?.chapterId,
        chapterVersion: scope?.chapterVersion,
        rangeStart: scopeSource?.start,
        rangeEnd: scopeSource?.end,
      }),
    enabled: kind === "OUTLINE" && workspace.version > 0 && Boolean(scope),
    refetchInterval: query => (query.state.data?.some(operation => !TERMINAL.has(operation.status)) ? 1800 : false),
  });
  const analysis = useQuery({
    queryKey: ["comic-drama-candidate", projectId, analysisId],
    queryFn: () => getComicDramaCandidate(projectId, analysisId!),
    enabled: analysisId !== undefined,
  });
  const submit = useMutation({
    mutationFn: (intent: NonNullable<typeof attempt>) => proposeComicDramaText(projectId, intent.request, intent.key),
    onSuccess: result => {
      setAttempt(undefined);
      if (result.kind === "ANALYSIS") {
        setAnalysisId(undefined);
        void client.invalidateQueries({ queryKey: ["comic-drama-operations", projectId, "ANALYSIS"] });
      } else {
        setExpanded(result.id);
      }
      setIndices([]);
      void client.invalidateQueries({ queryKey });
      void client.invalidateQueries({ queryKey: ["comic-drama-operations", projectId, "activity"] });
    },
  });
  const active =
    history.find(operation => !TERMINAL.has(operation.status)) ??
    analyses.data?.find(operation => !TERMINAL.has(operation.status));
  const selectedOperation = history.find(operation => operation.id === expanded);
  const candidate = useQuery({
    queryKey: ["comic-drama-candidate", projectId, expanded],
    queryFn: () => getComicDramaCandidate(projectId, expanded!),
    enabled: selectedOperation?.status === "SUCCEEDED",
  });
  const basisVersion = candidate.data?.operation.basisVersion;
  const basis = useQuery({
    queryKey: ["comic-drama-revision", projectId, basisVersion],
    queryFn: () => getComicDramaRevision(projectId, basisVersion!),
    enabled: basisVersion !== undefined && basisVersion !== workspace.version,
  });
  const basisDocument = basisVersion === workspace.version ? workspace.document : basis.data?.document;
  const preview =
    selectedOperation?.status === "SUCCEEDED" && candidate.data && basisDocument
      ? (() => {
          try {
            const proposals = comicDramaProposals(
              candidate.data.text ?? "",
              candidate.data.operation,
              basisDocument,
              document,
            );
            return { proposals, invalid: false };
          } catch {
            return { proposals: [], invalid: true };
          }
        })()
      : undefined;

  function generate() {
    if (readOnly) return;
    const intent = attempt ?? {
      key: createClientId(),
      request: {
        expectedVersion: workspace.version,
        kind,
        episodeId: kind === "OUTLINE" ? null : episode?.id,
        targetId: kind === "OUTLINE" ? null : kind === "SCRIPT" ? scriptTarget || null : boardTarget || null,
        chapterIds: kind === "OUTLINE" ? selected : [],
        instruction,
      },
    };
    setAttempt(intent);
    submit.mutate(intent);
  }

  function analyze(chapterId: string, chapterVersion: number, start: number, rangeEnd?: number) {
    if (readOnly) return;
    const intent = {
      key: createClientId(),
      request: {
        expectedVersion: workspace.version,
        kind: "ANALYSIS" as const,
        targetId: chapterId,
        chapterVersion,
        offset: start,
        rangeEnd,
      },
    };
    setAttempt(intent);
    submit.mutate(intent);
  }

  return (
    <Panel
      title={t(kind === "STORYBOARD" ? "comicDrama.shotPlanner" : "comicDrama.aiTitle")}
      actions={
        episode && kind !== "OUTLINE" ? (
          <>
            {kind === "STORYBOARD" ? (
              <Button
                type="button"
                variant="outline"
                disabled={readOnly || !episode.shots.length}
                onClick={() => setReview({ mode: "MATCH" })}
              >
                <LinkSimple data-icon="inline-start" aria-hidden />
                {t("comicDrama.matchAssets")}
              </Button>
            ) : null}
            <Button
              type="button"
              disabled={readOnly || !episode.scenes.length}
              onClick={() => setReview({ mode: "AUTO" })}
            >
              <FilmStrip data-icon="inline-start" aria-hidden />
              {t("comicDrama.planShots")}
            </Button>
          </>
        ) : undefined
      }
    >
      <div className="flex flex-wrap items-end gap-3">
        {kind === "STORYBOARD" && episode?.scenes.length ? (
          <Field className="min-w-44 flex-1">
            <FieldLabel htmlFor="comic-drama-board-target">{t("comicDrama.aiScope")}</FieldLabel>
            <Select
              id="comic-drama-board-target"
              value={boardTarget}
              disabled={readOnly || Boolean(attempt)}
              onChange={event => setBoardTarget(event.target.value)}
            >
              <option value="">{t("comicDrama.aiEntireEpisode")}</option>
              {episode.scenes.map((scene, index) => (
                <option key={scene.id} value={scene.id}>
                  {index + 1}. {scene.title}
                </option>
              ))}
            </Select>
          </Field>
        ) : null}
        {kind === "SCRIPT" && episode?.scenes.length ? (
          <Field className="min-w-44 flex-1">
            <FieldLabel htmlFor="comic-drama-script-target">{t("comicDrama.aiTarget")}</FieldLabel>
            <Select
              id="comic-drama-script-target"
              value={scriptTarget}
              disabled={readOnly || Boolean(attempt)}
              onChange={event => setScriptTarget(event.target.value)}
            >
              <option value="">{t("comicDrama.aiEntireEpisode")}</option>
              {episode.scenes.map(scene => (
                <optgroup key={scene.id} label={scene.title}>
                  <option value={scene.id}>{scene.title}</option>
                  {scene.lines.map(line => (
                    <option key={line.id} value={line.id}>
                      {line.text.slice(0, 90)}
                    </option>
                  ))}
                </optgroup>
              ))}
            </Select>
          </Field>
        ) : null}
        <Field className="min-w-44 flex-1">
          <FieldLabel htmlFor={`comic-drama-direction-${kind}`}>{t("comicDrama.aiInstruction")}</FieldLabel>
          <Input
            id={`comic-drama-direction-${kind}`}
            readOnly={readOnly}
            disabled={Boolean(attempt) || submit.isPending}
            maxLength={1000}
            value={instruction}
            onChange={event => setInstruction(event.target.value)}
          />
        </Field>
        <Button
          variant="outline"
          type="button"
          disabled={
            readOnly ||
            submit.isPending ||
            Boolean(active) ||
            (!attempt && (disabled || !workspace.version || (kind === "STORYBOARD" && !episode?.scenes.length)))
          }
          loading={submit.isPending}
          onClick={generate}
        >
          {t(attempt ? "comicDrama.aiRetry" : kind === "STORYBOARD" ? "comicDrama.aiShots" : "comicDrama.aiGenerate")}
        </Button>
        {attempt && !submit.isPending ? (
          <Button variant="ghost" type="button" onClick={() => setAttempt(undefined)}>
            {t("common.cancel")}
          </Button>
        ) : null}
      </div>
      {kind === "OUTLINE" && document.chapters.length ? (
        <ul className="mt-3 flex flex-wrap gap-3">
          {document.chapters.map(chapter => {
            const savedChapter = workspace.document.chapters.find(item => item.id === chapter.id);
            return (
              <li key={chapter.id} className="flex min-w-0 flex-wrap items-center gap-2">
                {savedChapter && workspace.document.chapters.length > 1 ? (
                  <label className="flex min-w-0 items-center gap-2">
                    <Checkbox
                      disabled={readOnly || Boolean(attempt)}
                      checked={selected.includes(chapter.id)}
                      onCheckedChange={checked =>
                        setSelected(current =>
                          checked === true ? [...current, chapter.id] : current.filter(id => id !== chapter.id),
                        )
                      }
                    />
                    <span className="min-w-0 break-words">{chapter.title}</span>
                  </label>
                ) : (
                  <span className="min-w-0 break-words">{chapter.title}</span>
                )}
                <ComicDramaChapterProgressBadge
                  chapter={chapter}
                  savedChapter={savedChapter}
                  progress={chapterProgress.get(chapter.id)}
                />
              </li>
            );
          })}
        </ul>
      ) : null}
      {kind === "OUTLINE" && choices.length ? (
        <details className="mt-3" ref={analysisPanel} tabIndex={-1}>
          <summary>{t("comicDrama.aiChapterAnalysis")}</summary>
          <Select
            className="mt-2"
            aria-label={t("comicDrama.chapter")}
            value={scope?.key ?? ""}
            disabled={Boolean(attempt)}
            onChange={event => {
              setAnalysisScope(event.target.value);
              setAnalysisId(undefined);
            }}
          >
            {choices.map(choice => (
              <option key={choice.key} value={choice.key}>
                {choice.title}
              </option>
            ))}
          </Select>
          {scopeSource && analyzedChapter ? (
            <div className="comic-drama-source-range mt-2">
              <p>
                {t("comicDrama.sourceUpgradeAnalysisScope", { 0: analyzedChapter.title, 1: analyzedChapter.version })}
              </p>
              <blockquote className="comic-drama-source-preview">
                {analyzedChapter.text.slice(scopeSource.start, scopeSource.end)}
              </blockquote>
            </div>
          ) : null}
          {!analyzedChapter && historicalChapter.isPending ? (
            <LoadingState compact label={t("common.versionLoading")} />
          ) : null}
          {historicalChapter.error || analyses.error ? (
            <Notice tone="danger">
              <p>{(historicalChapter.error ?? analyses.error)?.message}</p>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => {
                  if (historicalChapter.error) void historicalChapter.refetch();
                  if (analyses.error) void analyses.refetch();
                }}
              >
                {t("common.retryRead")}
              </Button>
            </Notice>
          ) : null}
          <div className="mt-2 grid gap-2">
            {analyzedChapter
              ? (() => {
                  const chapter = analyzedChapter;
                  const matching =
                    analyses.data?.filter(
                      operation => operation.targetId === chapter.id && operation.chapterVersion === chapter.version,
                    ) ?? [];
                  const completed = matching.filter(item => item.analysisUsable);
                  const start = scopeSource?.start ?? 0;
                  const end = scopeSource?.end ?? chapter.text.length;
                  let next = start;
                  for (const range of [...completed].sort(
                    (left, right) => (left.rangeStart ?? 0) - (right.rangeStart ?? 0),
                  )) {
                    if (
                      range.rangeStart != null &&
                      range.rangeStart <= next &&
                      range.rangeEnd != null &&
                      range.rangeEnd > next
                    )
                      next = Math.min(end, range.rangeEnd);
                  }
                  const latest = matching[0];
                  return (
                    <div className="flex flex-wrap items-center gap-2">
                      <span>
                        {chapter.title} · {t("comicDrama.aiChapterProgress", { "0": next - start, "1": end - start })}
                      </span>
                      {latest?.errorCode ? <span>{latest.errorCode}</span> : null}
                      {latest?.status === "SUCCEEDED" && !latest.analysisUsable ? (
                        <span>{t("comicDrama.aiInvalid")}</span>
                      ) : null}
                      {next < end ? (
                        <Button
                          size="sm"
                          variant="outline"
                          type="button"
                          disabled={
                            readOnly ||
                            disabled ||
                            Boolean(active) ||
                            submit.isPending ||
                            Boolean(attempt) ||
                            !analyses.isSuccess
                          }
                          onClick={() => analyze(chapter.id, chapter.version, next, scopeSource?.end)}
                        >
                          {t("comicDrama.aiAnalyzeNext")}
                        </Button>
                      ) : null}
                      {completed[0] ? (
                        <Button type="button" size="sm" variant="ghost" onClick={() => setAnalysisId(completed[0]?.id)}>
                          {t("comicDrama.aiCandidateText")}
                        </Button>
                      ) : null}
                    </div>
                  );
                })()
              : null}
          </div>
          {analysis.data?.text ? (
            <pre className="max-h-60 overflow-auto whitespace-pre-wrap">{analysis.data.text}</pre>
          ) : null}
        </details>
      ) : null}
      {active ? (
        <p className="comic-drama-task-status ui-muted mt-3" role="status">
          <TaskStatusIcon status={active.status} animated />
          {t(active.status === "READY" ? STATUS.READY : "comicDrama.aiWorking")}
        </p>
      ) : null}
      {submit.error ? <Notice tone="danger">{submit.error.message}</Notice> : null}
      {operations.isPending || operations.isFetchingNextPage || candidate.isLoading || basis.isLoading ? (
        <LoadingState compact label={t("common.loading")} />
      ) : null}
      {operations.error || basis.error || candidate.error ? (
        <Notice tone="danger">
          <p>{(operations.error ?? basis.error ?? candidate.error)?.message}</p>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={operations.isFetching || basis.isFetching || candidate.isFetching}
            onClick={() => {
              if (operations.isFetchNextPageError) void showOlderCandidates();
              else if (operations.error) void operations.refetch();
              else if (basis.error) void basis.refetch();
              else void candidate.refetch();
            }}
          >
            {t("common.retryRead")}
          </Button>
        </Notice>
      ) : null}
      <div className="mt-3 flex flex-wrap gap-2">
        {history.slice(0, visibleCount).map(operation => (
          <Button
            key={operation.id}
            type="button"
            size="sm"
            variant="outline"
            aria-pressed={expanded === operation.id}
            onClick={() => {
              setExpanded(operation.id);
              setIndices([]);
            }}
          >
            {t("comicDrama.aiVersion", { "0": operation.basisVersion })} · {t(STATUS[operation.status])}
          </Button>
        ))}
        {history.length > visibleCount || (operations.hasNextPage && !operations.isFetchNextPageError) ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={history.length <= visibleCount && operations.isFetching}
            onClick={() => void showOlderCandidates()}
          >
            {t("comicDrama.historyCandidates")}
          </Button>
        ) : null}
      </div>
      {selectedOperation?.errorCode ? <Notice tone="danger">{selectedOperation.errorCode}</Notice> : null}
      {preview ? (
        <div className="mt-3 grid gap-3">
          {candidate.data?.mock ? (
            <Notice tone="warning">
              {t(kind === "STORYBOARD" ? "comicDrama.mockStoryboard" : "comicDrama.aiMock")}
            </Notice>
          ) : null}
          {preview.invalid && !(kind === "STORYBOARD" && candidate.data?.mock) ? (
            <Notice tone="warning">{t("comicDrama.aiInvalid")}</Notice>
          ) : null}
          {!preview.invalid && !preview.proposals.length ? (
            <Notice tone="warning">{t("comicDrama.aiStale")}</Notice>
          ) : null}
          {kind === "STORYBOARD" && preview.proposals.length ? (
            <Button
              type="button"
              disabled={readOnly}
              onClick={() => {
                if (!candidate.data) return;
                setReview({
                  mode: "AI",
                  shots: preview.proposals.flatMap(item => item.shot ?? []),
                  order: storyboardProposalIds(candidate.data.operation.id),
                });
              }}
            >
              {t("comicDrama.reviewAiShots")} · {preview.proposals.length}
            </Button>
          ) : null}
          {kind !== "STORYBOARD" &&
            preview.proposals.map((proposal, index) => (
              <div key={`${index}:${proposal.label}`} className="grid gap-1">
                <label className="flex items-center gap-2">
                  <Checkbox
                    checked={indices.includes(index)}
                    disabled={readOnly}
                    onCheckedChange={checked =>
                      setIndices(current =>
                        checked === true ? [...current, index] : current.filter(value => value !== index),
                      )
                    }
                  />
                  {proposal.label}
                </label>
                <details>
                  <summary>{t("comicDrama.aiCandidateText")}</summary>
                  {proposal.previous !== undefined ? (
                    <p className="whitespace-pre-wrap ui-muted line-through">{proposal.previous}</p>
                  ) : null}
                  <p className="whitespace-pre-wrap">{proposal.detail}</p>
                </details>
              </div>
            ))}
          {candidate.data?.text ? (
            <details>
              <summary>{t("comicDrama.aiCandidateText")}</summary>
              <pre className="mt-2 max-h-72 overflow-auto whitespace-pre-wrap">{candidate.data.text}</pre>
            </details>
          ) : null}
          {kind !== "STORYBOARD" ? (
            <div>
              <Button
                type="button"
                disabled={readOnly || !indices.length}
                onClick={() => {
                  onAdopt(current =>
                    preview.proposals.reduce(
                      (result, proposal, index) => (indices.includes(index) ? proposal.apply(result) : result),
                      current,
                    ),
                  );
                  setIndices([]);
                  setExpanded(undefined);
                }}
              >
                {t("comicDrama.aiApply")}
              </Button>
            </div>
          ) : null}
        </div>
      ) : null}
      {review && episode && !readOnly ? (
        <ComicDramaShotReview
          review={review}
          projectId={projectId}
          episode={episode}
          references={document.references}
          resolve={resolve}
          onClose={() => setReview(undefined)}
          onApply={(shots, order) => {
            const first = shots[0];
            if (!first) return;
            const selected = new Map(shots.map(item => [item.id, item]));
            onAdopt(current => ({
              ...current,
              episodes: current.episodes.map(item =>
                item.id !== episode.id
                  ? item
                  : {
                      ...item,
                      shots:
                        review.mode === "MATCH"
                          ? item.shots.map(shot => selected.get(shot.id) ?? shot)
                          : insertPlannedShots(item, shots, order),
                    },
              ),
            }));
            setReview(undefined);
            if (review.mode === "AI") setExpanded(undefined);
            onShotsApplied(first.id, first.sceneId);
          }}
        />
      ) : null}
    </Panel>
  );
}
