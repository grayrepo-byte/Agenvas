import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "react-router";
import summer from "@/assets/comic-drama/summer.webp";
import courier from "@/assets/comic-drama/courier.webp";
import orbit from "@/assets/comic-drama/orbit.webp";
import tide from "@/assets/comic-drama/tide.webp";
import { assetThumbnailUrl, getCurrentUser } from "@/shared/api/client";
import {
  archiveDramaSeries,
  createDramaSeries,
  listDramaSeries,
  loadComicDramaSample,
  renameDramaSeries,
  type DramaSeries,
} from "@/shared/api/comicDrama";
import { formatDate, t, useLocale } from "@/shared/i18n";
import { createClientId } from "@/shared/lib/clientId";
import { Dialog } from "@/shared/ui/Dialog";
import {
  Archive,
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  CheckCircle,
  DotsThree,
  FileText,
  FilmSlate,
  MagnifyingGlass,
  PaintBrush,
  PencilSimple,
  Play,
  FilmStrip,
  VideoCamera,
  Plus,
  SlidersHorizontal,
  UploadSimple,
} from "@/shared/ui/icons";
import { MediaThumbnail } from "@/shared/ui/MediaThumbnail";
import { LoadingState } from "@/shared/ui/LoadingState";
import { Notice } from "@/shared/ui/PagePrimitives";
import { PageShell } from "@/shared/ui/PageShell";
import { Select } from "@/shared/ui/Select";
import { Button } from "@/shared/ui/primitives/button";
import { Checkbox } from "@/shared/ui/primitives/checkbox";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/shared/ui/primitives/dropdown-menu";
import { Field, FieldLabel } from "@/shared/ui/primitives/field";
import { Input } from "@/shared/ui/primitives/input";
import { Tabs, TabsList, TabsTrigger } from "@/shared/ui/primitives/tabs";
import { Textarea } from "@/shared/ui/primitives/textarea";
import { MAX_IMPORT_BYTES, MAX_MANUSCRIPT_LENGTH } from "./comicDramaDraft";
import {
  acknowledgeCreation,
  DEFAULT_COMPOSER,
  draftFingerprint,
  useDramaComposerStore,
  type ComposerDraft,
  type CreateIntent,
  type DraftInput,
} from "./dramaComposerDraft";
import { planScreenplay } from "./dramaScriptTiming";
import { DramaTrailer } from "./DramaTrailer";
import { DramaVideoSelect, useVideoCatalog } from "./DramaVideoSelect";
import {
  durationEstimate,
  modelUnavailable,
  pickVideoModel,
  selectVideoModel,
  seriesEstimate,
  videoWorkflow,
} from "./dramaModels";
import { DramaSettingsControls, ModeSelect } from "./DramaSettingsControls";
import {
  ART_STYLES,
  DEFAULT_SETTINGS,
  DramaInputError,
  newSeries,
  sampleStory,
  SAMPLE_SECONDS,
  STAGE_LABELS,
  STATUS_LABELS,
  type ArtStyle,
  type StoryInput,
} from "./dramaStudio";
import "./DramaStudio.css";
import "./ComicDramaGallery.css";

type ProductionStatus = DramaSeries["production"]["status"];
const statuses: readonly ProductionStatus[] = [
  "AWAITING_APPROVAL",
  "RUNNING",
  "REVIEW",
  "BLOCKED",
  "PAUSED",
  "COMPLETED",
  "IDLE",
];

const seeds = [
  {
    image: courier,
    title: "drama.seedCourier",
    prompt: "drama.seedCourierText",
    style: "period",
    label: "drama.seedCourierGenre",
  },
  {
    image: summer,
    title: "drama.seedSummer",
    prompt: "drama.seedSummerText",
    style: "romance",
    label: "drama.seedSummerGenre",
  },
] as const;

export function ComicDramaGallery() {
  useLocale();
  const client = useQueryClient();
  const navigate = useNavigate();
  const session = useQuery({ queryKey: ["auth", "me"], queryFn: getCurrentUser, retry: false });
  const owner = session.data?.id ?? "";
  const composer = useDramaComposerStore(state => state.owners[owner] ?? DEFAULT_COMPOSER);
  const login = useDramaComposerStore(state => state.session);
  const change = (update: (previous: ComposerDraft) => ComposerDraft) =>
    useDramaComposerStore.getState().change(owner, login, update);
  const { kind, drafts, settings: preferred = DEFAULT_SETTINGS } = composer;
  const [trailer, setTrailer] = useState(false);
  const catalog = useVideoCatalog(preferred.aspectRatio, !!owner);
  const candidates = catalog.data ?? [];
  const video = pickVideoModel(candidates, preferred.videoCapabilityId);
  const settings = selectVideoModel(preferred, video);
  const unavailable = !!preferred.videoCapabilityId && (!video || !!modelUnavailable(video));
  const setSettings = (settings: StoryInput["settings"]) => change(previous => ({ ...previous, settings }));
  const [problem, setProblem] = useState<string>();
  const [pending, setPending] = useState<{ kind: StoryInput["kind"]; draft: DraftInput }>();
  const [reading, setReading] = useState(false);
  const [includeArchived, setIncludeArchived] = useState(false);
  const [status, setStatus] = useState<ProductionStatus>();
  const [search, setSearch] = useState("");
  const [term, setTerm] = useState("");
  const keyword = search.trim();
  useEffect(() => {
    if (keyword === term) return;
    const timer = window.setTimeout(() => setTerm(keyword), keyword ? 220 : 0);
    return () => window.clearTimeout(timer);
  }, [keyword, term]);
  const textArea = useRef<HTMLTextAreaElement>(null);
  const file = useRef<HTMLInputElement>(null);
  const draft = drafts[kind];
  const scriptPlan = useMemo(
    () =>
      kind === "SCRIPT" && draft.text.trim() && draft.text.length <= MAX_MANUSCRIPT_LENGTH
        ? planScreenplay(draft.text, draft.title, {
            auto: !draft.fixedScriptTiming,
            shotSeconds: settings.shotSeconds,
            targetSeconds: settings.targetSeconds,
            originalAudio: settings.originalAudio,
          })
        : null,
    [
      draft.text,
      draft.title,
      draft.fixedScriptTiming,
      kind,
      settings.shotSeconds,
      settings.targetSeconds,
      settings.originalAudio,
    ],
  );
  const scriptCount = scriptPlan?.episodes.length ?? 0;
  const series = useInfiniteQuery({
    queryKey: ["drama-library", { includeArchived, term, status }],
    queryFn: ({ pageParam, signal }) => listDramaSeries(includeArchived, pageParam, signal, term, status),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: page => page.nextCursor ?? undefined,
    enabled: session.isSuccess,
    retry: false,
    refetchInterval: query =>
      query.state.data?.pages.some(page => page.items.some(item => item.production.status === "RUNNING"))
        ? 3500
        : // A running series outside the result set may become eligible for this filter.
          status
          ? 15000
          : false,
  });
  const create = useMutation({
    mutationFn: async ({ request, key, sample }: CreateIntent) => {
      const created = await createDramaSeries(request, key);
      if (sample) {
        const workspace = await loadComicDramaSample(
          created.id,
          { expectedVersion: 0, document: sample.document },
          sample.key,
        );
        client.setQueryData(["comic-drama", created.id], workspace);
      }
      return created;
    },
    onSuccess: (created, command) => {
      change(previous => acknowledgeCreation(previous, command));
      client.setQueryData(["comic-drama-series", created.id], created);
      void client.invalidateQueries({ queryKey: ["drama-library"] });
    },
  });
  const busy = create.isPending || reading;
  const estimate = scriptPlan
    ? durationEstimate(scriptPlan.seconds, scriptPlan.takes)
    : seriesEstimate(settings, kind === "SCRIPT" ? 1 : settings.episodeCount);

  function start(source: "DRAFT" | "SAMPLE" | "BLANK") {
    if (busy || (source === "DRAFT" && (unavailable || catalog.isPending))) return;
    setProblem(undefined);
    const channel = source === "DRAFT" ? kind : source;
    const fingerprint = source === "DRAFT" ? draftFingerprint(composer, kind) : source;
    let intent = composer.attempts[channel];
    try {
      // A lost response must not create two series or submit the same outline twice.
      if (intent?.fingerprint !== fingerprint) {
        const sample = source === "SAMPLE" ? { document: sampleStory(), key: createClientId() } : undefined;
        const request =
          source === "DRAFT"
            ? newSeries({ ...draft, kind, settings })
            : {
                name: sample ? t("drama.sampleName") : t("comicDrama.newProject"),
                settings: sample
                  ? { ...DEFAULT_SETTINGS, episodeCount: 2, targetSeconds: SAMPLE_SECONDS, originalAudio: true }
                  : settings,
                start: false,
              };
        intent = { fingerprint, command: { source: channel, request, sample, key: createClientId() } };
        change(previous => ({ ...previous, attempts: { ...previous.attempts, [channel]: intent } }));
      }
      // A navigation chosen while the response is pending takes precedence.
      create.mutate(intent.command, {
        onSuccess: (created, command) => navigate(`/drama-studio/${created.id}${command.sample ? "?view=shots" : ""}`),
      });
    } catch (error) {
      setProblem(error instanceof DramaInputError ? error.message : t("drama.badInput"));
    }
  }

  function update(patch: Partial<DraftInput>) {
    setProblem(undefined);
    change(current => ({ ...current, drafts: { ...current.drafts, [kind]: { ...current.drafts[kind], ...patch } } }));
  }

  function replace(next: DraftInput, target: StoryInput["kind"], confirmed = false) {
    if (!confirmed && drafts[target].text.trim() && drafts[target].text !== next.text) {
      setPending({ kind: target, draft: next });
      return;
    }
    setPending(undefined);
    setProblem(undefined);
    change(current => ({ ...current, kind: target, drafts: { ...current.drafts, [target]: next } }));
    requestAnimationFrame(() => {
      textArea.current?.focus({ preventScroll: true });
      textArea.current?.scrollIntoView({ block: "nearest" });
    });
  }

  async function readFile(selected?: File) {
    if (!selected) return;
    setReading(true);
    try {
      if (selected.size > MAX_IMPORT_BYTES || !/\.(txt|md|markdown)$/i.test(selected.name)) throw new RangeError();
      const text = new TextDecoder("utf-8", { fatal: true }).decode(await selected.arrayBuffer());
      if (!text.trim() || text.length > MAX_MANUSCRIPT_LENGTH || text.includes("\0")) throw new RangeError();
      replace({ ...draft, title: selected.name.replace(/\.[^.]+$/, "").slice(0, 120), text }, kind);
    } catch {
      setProblem(t("drama.files"));
    } finally {
      setReading(false);
    }
  }

  const all = series.data?.pages.flatMap(page => page.items) ?? [];
  // While the user is typing, only show local matches. Once the query settles the server
  // searches all pages in the current archive scope and owns both filtering and pagination.
  const searching = keyword !== term;
  const visible = searching
    ? all.filter(item => item.name.toLocaleLowerCase().includes(keyword.toLocaleLowerCase()))
    : all;
  // An empty active page can also mean all series have been archived.
  const archiveCheck = useQuery({
    queryKey: ["drama-library", "has-archive"],
    queryFn: ({ signal }) => listDramaSeries(true, undefined, signal),
    enabled: series.isSuccess && !all.length && !includeArchived && !keyword && !term && !status,
    retry: false,
  });
  const hasArchive = archiveCheck.data?.items.some(item => item.status === "ARCHIVED");
  const showLibrary =
    all.length > 0 || !!status || !!keyword || !!term || includeArchived || series.isError || series.isPending;
  return (
    <PageShell
      title={t("comicDrama.title")}
      actions={
        <div className="drama-library-actions">
          <Button variant="ghost" size="sm" disabled={busy} onClick={() => setTrailer(true)}>
            <Play aria-hidden weight="fill" />
            {t("drama.watchSample")}
          </Button>
          <Button variant="outline" size="sm" disabled={busy} onClick={() => start("BLANK")}>
            <Plus aria-hidden />
            {t("drama.blank")}
          </Button>
        </div>
      }
    >
      <div className="drama-gallery">
        <div className="drama-launch">
          <img className="drama-launch-art" src={tide} alt="" fetchPriority="high" />
          <form
            className="drama-composer"
            onSubmit={event => {
              event.preventDefault();
              start("DRAFT");
            }}
          >
            <div className="drama-composer-head">
              <Tabs
                value={kind}
                onValueChange={value => {
                  setProblem(undefined);
                  change(current => ({ ...current, kind: value === "SCRIPT" ? "SCRIPT" : "STORY" }));
                }}
              >
                <TabsList variant="line" aria-label={t("drama.story")}>
                  <TabsTrigger value="STORY" disabled={busy}>
                    <BookOpen aria-hidden />
                    {t("drama.story")}
                  </TabsTrigger>
                  <TabsTrigger value="SCRIPT" disabled={busy}>
                    <FileText aria-hidden />
                    {t("drama.screenplay")}
                  </TabsTrigger>
                </TabsList>
              </Tabs>
              <input
                hidden
                type="file"
                ref={file}
                accept=".md,.txt,.markdown"
                aria-label={t("drama.files")}
                onChange={event => {
                  void readFile(event.target.files?.[0]);
                  event.target.value = "";
                }}
              />
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={busy}
                loading={reading}
                title={t("drama.files")}
                onClick={() => file.current?.click()}
              >
                <UploadSimple aria-hidden />
                {t("drama.import")}
              </Button>
            </div>
            <div className="drama-story-input">
              <Textarea
                ref={textArea}
                rows={5}
                variant="ghost"
                readOnly={busy}
                value={draft.text}
                aria-label={kind === "STORY" ? t("drama.story") : t("drama.screenplay")}
                placeholder={kind === "STORY" ? t("drama.storyPlaceholder") : t("drama.scriptPlaceholder")}
                onChange={event => update({ text: event.target.value })}
                onKeyDown={event => {
                  if (
                    (event.ctrlKey || event.metaKey) &&
                    !event.nativeEvent.isComposing &&
                    event.key === "Enter" &&
                    draft.text.trim()
                  ) {
                    event.preventDefault();
                    start("DRAFT");
                  }
                }}
              />
              <div className="drama-composer-tools">
                <Select
                  value={draft.style}
                  density="compact"
                  variant="ghost"
                  icon={<PaintBrush aria-hidden />}
                  aria-label={t("drama.style")}
                  disabled={busy}
                  onChange={event => {
                    const style: ArtStyle = ART_STYLES.find(item => item.id === event.target.value)?.id ?? "cinema";
                    update({ style });
                  }}
                >
                  {ART_STYLES.map(style => (
                    <option key={style.id} value={style.id}>
                      {t(style.label)}
                    </option>
                  ))}
                </Select>
                <Select
                  aria-label={t("drama.aspectRatio")}
                  variant="ghost"
                  density="compact"
                  disabled={busy}
                  value={settings.aspectRatio}
                  onChange={event =>
                    setSettings({ ...settings, aspectRatio: event.target.value === "9:16" ? "9:16" : "16:9" })
                  }
                  icon={<span className="drama-format-icon" data-aspect={settings.aspectRatio} aria-hidden />}
                >
                  <option value="16:9">16:9</option>
                  <option value="9:16">9:16</option>
                </Select>
                <DramaSettingsControls
                  creating
                  summary
                  value={settings}
                  change={setSettings}
                  episodes={kind === "STORY"}
                  scriptTiming={
                    kind === "SCRIPT"
                      ? { auto: !draft.fixedScriptTiming, choose: fixedScriptTiming => update({ fixedScriptTiming }) }
                      : undefined
                  }
                  disabled={busy}
                >
                  <Field>
                    <FieldLabel htmlFor="series-name">{t("drama.name")}</FieldLabel>
                    <Input
                      id="series-name"
                      value={draft.title}
                      onChange={event => update({ title: event.target.value })}
                      maxLength={120}
                      placeholder={t("drama.namePlaceholder")}
                    />
                  </Field>
                </DramaSettingsControls>
              </div>
            </div>
            <div className="drama-model-row">
              <DramaVideoSelect
                compact
                models={candidates}
                modelId={settings.videoCapabilityId}
                loading={catalog.isPending}
                disabled={busy}
                change={id => setSettings(selectVideoModel(settings, pickVideoModel(candidates, id)))}
              />
              {!catalog.isPending && video && !modelUnavailable(video) ? (
                <span className="drama-model-route">{videoWorkflow(video)}</span>
              ) : null}
              {catalog.isError ? (
                <Button variant="ghost" size="sm" type="button" onClick={() => void catalog.refetch()}>
                  {t("common.retry")}
                </Button>
              ) : null}
              {!catalog.isPending && (!video || modelUnavailable(video)) ? (
                <Link to="/settings/media">
                  {t("drama.configureVideo")} <ArrowUpRight aria-hidden />
                </Link>
              ) : null}
            </div>
            <div className="drama-composer-cta">
              <ModeSelect value={settings} change={setSettings} disabled={busy} />
              <Button
                type="submit"
                size="lg"
                loading={create.isPending && !!create.variables?.request.start}
                disabled={busy || !draft.text.trim() || unavailable || catalog.isPending}
              >
                {video ? t("drama.create") : t("drama.writeFirst")}
                <ArrowRight aria-hidden />
              </Button>
            </div>
            <div className="drama-composer-note">
              <span className="drama-plan-count">
                <FilmStrip aria-hidden />
                {scriptCount > 1 ? (
                  <strong>
                    {t(
                      scriptCount !== (scriptPlan?.sourceCount ?? 0)
                        ? "drama.adaptedEpisodes"
                        : "drama.recognizedEpisodes",
                      { count: scriptCount },
                    )}
                  </strong>
                ) : null}
                <span>
                  {kind === "SCRIPT" && !draft.fixedScriptTiming && !scriptPlan
                    ? t("drama.scriptEstimate")
                    : t("drama.seriesEstimate", estimate)}
                </span>
              </span>
              <span>
                {catalog.isError
                  ? t("drama.modelLoadFailed")
                  : unavailable
                    ? t("drama.unavailableModel")
                    : !catalog.isPending && !video
                      ? t("drama.missingModelHint")
                      : video?.mock
                        ? t("drama.mockHint")
                        : t("drama.feeHint")}
              </span>
              {kind === "STORY" && draft.text.length > 2600 ? <span>{t("drama.longStory")}</span> : null}
            </div>
          </form>
          <div className="drama-feature">
            <span className="drama-feature-label">{t("drama.tideGenre")}</span>
            <h2>{t("drama.tideName")}</h2>
            <p>{t("drama.tideTagline")}</p>
            <div>
              <Button
                size="sm"
                variant="ghost"
                disabled={busy}
                aria-label={t("drama.tideAction")}
                onClick={() =>
                  replace({ title: t("drama.tideName"), style: "cinema", text: t("drama.tideStory") }, "STORY")
                }
              >
                {t("drama.useSeed")} <ArrowUpRight aria-hidden />
              </Button>
            </div>
          </div>
        </div>
        {problem || create.error ? <Notice tone="danger">{problem ?? create.error?.message}</Notice> : null}
        {!showLibrary && (hasArchive || archiveCheck.isError) ? (
          <Button variant="ghost" size="sm" onClick={() => setIncludeArchived(true)}>
            <Archive aria-hidden />
            {t("drama.hasArchived")}
          </Button>
        ) : null}
        {showLibrary ? (
          <section className="drama-shelf" aria-label={t("drama.mySeries")}>
            <div className="drama-shelf-heading">
              <h2>{t("drama.mySeries")}</h2>
              <div className="drama-shelf-filters">
                <Select
                  className="drama-filter-select"
                  aria-label={t("drama.filterStatus")}
                  variant="ghost"
                  density="compact"
                  icon={<SlidersHorizontal aria-hidden />}
                  value={status ?? ""}
                  onChange={event => setStatus(statuses.find(value => value === event.target.value))}
                >
                  <option value="">{t("drama.allStatuses")}</option>
                  {statuses.map(value => (
                    <option key={value} value={value}>
                      {t(STATUS_LABELS[value])}
                    </option>
                  ))}
                </Select>
                <FieldLabel>
                  <Checkbox checked={includeArchived} onCheckedChange={value => setIncludeArchived(value === true)} />
                  {t("drama.archived")}
                </FieldLabel>
                <div className="drama-search">
                  <MagnifyingGlass aria-hidden />
                  <Input
                    type="search"
                    maxLength={120}
                    value={search}
                    aria-label={t("drama.search")}
                    placeholder={t("drama.search")}
                    onChange={event => setSearch(event.target.value)}
                  />
                </div>
              </div>
            </div>
            {series.isPending || (searching && !visible.length) ? (
              <LoadingState compact label={t("common.loading")} />
            ) : null}
            {series.error ? (
              <Notice tone="danger">
                {series.error.message}
                <Button variant="outline" size="sm" onClick={() => void series.refetch()}>
                  {t("common.retry")}
                </Button>
              </Notice>
            ) : null}
            {visible.length ? (
              <div className="drama-series-grid">
                {visible.map(item => (
                  <SeriesCard key={item.id} item={item} />
                ))}
              </div>
            ) : null}
            {!searching && !series.isPending && !series.error && !visible.length ? (
              <div className="drama-filter-empty">
                <span className="ui-muted" role="status">
                  {t("drama.noMatch")}
                </span>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setSearch("");
                    setTerm("");
                    setStatus(undefined);
                    setIncludeArchived(false);
                  }}
                >
                  {t("drama.clearFilters")}
                </Button>
              </div>
            ) : null}
            {!searching && series.hasNextPage ? (
              <Button variant="outline" loading={series.isFetchingNextPage} onClick={() => void series.fetchNextPage()}>
                {t("drama.loadMore")}
              </Button>
            ) : null}
          </section>
        ) : null}
        <section className="drama-shelf drama-ideas" aria-label={t("drama.ideaShelf")}>
          <h2>{t("drama.ideaShelf")}</h2>
          <div className="drama-seeds">
            <Button
              variant="ghost"
              size="content"
              className="drama-seed drama-demo"
              disabled={busy}
              loading={create.isPending && !!create.variables?.sample}
              aria-label={t("drama.sampleOpen")}
              onClick={() => start("SAMPLE")}
            >
              <img src={orbit} alt="" loading="lazy" />
              <span className="drama-demo-flag">
                <VideoCamera aria-hidden />
                {t("drama.sample")}
              </span>
              <span className="drama-seed-caption">
                <strong>{t("drama.sampleName")}</strong>
                <span>{t("drama.sampleMeta")}</span>
              </span>
              <ArrowUpRight aria-hidden />
            </Button>
            {seeds.map(seed => (
              <Button
                key={seed.style}
                variant="ghost"
                size="content"
                className="drama-seed"
                disabled={busy}
                aria-label={`${t("drama.useSeed")} · ${t(seed.title)}`}
                onClick={() => replace({ title: t(seed.title), style: seed.style, text: t(seed.prompt) }, "STORY")}
              >
                <img src={seed.image} alt="" loading="lazy" />
                <span className="drama-seed-caption">
                  <strong>{t(seed.title)}</strong>
                  <span>{t(seed.label)}</span>
                </span>
                <ArrowUpRight aria-hidden />
              </Button>
            ))}
          </div>
        </section>
        {trailer ? (
          <DramaTrailer
            busy={busy}
            close={() => setTrailer(false)}
            open={() => {
              setTrailer(false);
              start("SAMPLE");
            }}
          />
        ) : null}
        {pending ? (
          <Dialog
            compact
            title={t("drama.replaceTitle")}
            onClose={() => setPending(undefined)}
            onSubmit={event => {
              event.preventDefault();
              replace(pending.draft, pending.kind, true);
            }}
            footer={
              <>
                <Button type="button" variant="outline" onClick={() => setPending(undefined)}>
                  {t("common.cancel")}
                </Button>
                <Button type="submit">{t("drama.replace")}</Button>
              </>
            }
          >
            <p>{t("drama.replaceBody")}</p>
          </Dialog>
        ) : null}
      </div>
    </PageShell>
  );
}

function SeriesCard({ item }: { item: DramaSeries }) {
  const client = useQueryClient();
  const [dialog, setDialog] = useState<"rename" | "archive">();
  const [name, setName] = useState(item.name);
  const production = item.production;
  const archived = item.status === "ARCHIVED";
  const progress =
    production.status === "RUNNING" && production.total > 0 ? ` ${production.completed}/${production.total}` : "";
  const statusLabel = archived
    ? t("projects.archived")
    : production.status === "IDLE" || production.status === "COMPLETED"
      ? t(STATUS_LABELS[production.status])
      : `${t(STAGE_LABELS[production.stage])} · ${t(STATUS_LABELS[production.status])}${progress}`;
  const save = useMutation({
    mutationFn: () =>
      dialog === "archive"
        ? archiveDramaSeries(item.id, { expectedVersion: item.version })
        : renameDramaSeries(item.id, { expectedVersion: item.version, name: name.trim() }),
    onSuccess: result => {
      client.setQueryData(["comic-drama-series", result.id], result);
      void client.invalidateQueries({ queryKey: ["drama-library"] });
      setDialog(undefined);
    },
    onError: () => void client.invalidateQueries({ queryKey: ["drama-library"] }),
  });
  function open(next: "rename" | "archive") {
    setName(item.name);
    save.reset();
    setDialog(next);
  }
  return (
    <article className="drama-series-card">
      <Link to={`/drama-studio/${item.id}`} className="drama-series-link ui-focusable">
        <div className="drama-series-cover">
          {item.coverAssetId ? (
            <MediaThumbnail kind="video" src={assetThumbnailUrl(item.id, item.coverAssetId)} loading="lazy" />
          ) : (
            <FilmSlate weight="duotone" aria-hidden />
          )}
        </div>
        <div className="drama-series-details">
          <h3 title={item.name}>{item.name}</h3>
          <span>
            {t("drama.epCount", { count: item.episodeCount })} · {t("drama.shotCount", { count: item.shotCount })}
          </span>
          <div className="drama-series-progress" data-status={archived ? "ARCHIVED" : production.status}>
            {production.status === "COMPLETED" && !archived ? (
              <CheckCircle weight="fill" aria-hidden />
            ) : (
              <i aria-hidden />
            )}
            <span title={statusLabel}>{statusLabel}</span>
          </div>
          <time dateTime={item.updatedAt}>
            {formatDate(item.updatedAt, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}
          </time>
        </div>
      </Link>
      {!archived ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="icon-sm"
              className="drama-card-menu"
              aria-label={t("drama.more", { name: item.name })}
            >
              <DotsThree weight="bold" aria-hidden />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={() => open("rename")}>
              <PencilSimple aria-hidden />
              {t("drama.rename")}
            </DropdownMenuItem>
            <DropdownMenuItem disabled={production.status === "RUNNING"} onSelect={() => open("archive")}>
              <Archive aria-hidden />
              {t("drama.archive")}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
      {dialog ? (
        <Dialog
          compact
          title={dialog === "archive" ? t("drama.archiveTitle", { name: item.name }) : t("drama.rename")}
          onClose={() => setDialog(undefined)}
          busy={save.isPending}
          onSubmit={event => {
            event.preventDefault();
            if (!save.isPending) save.mutate();
          }}
          footer={
            <>
              <Button type="button" variant="outline" disabled={save.isPending} onClick={() => setDialog(undefined)}>
                {t("common.cancel")}
              </Button>
              <Button type="submit" loading={save.isPending} disabled={dialog === "rename" && !name.trim()}>
                {dialog === "archive" ? t("drama.archive") : t("drama.save")}
              </Button>
            </>
          }
        >
          {dialog === "rename" ? (
            <Field>
              <FieldLabel htmlFor={`rename-${item.id}`}>{t("drama.name")}</FieldLabel>
              <Input
                id={`rename-${item.id}`}
                autoFocus
                value={name}
                maxLength={120}
                required
                onChange={event => setName(event.target.value)}
              />
            </Field>
          ) : (
            <p>{t("drama.archiveDetail")}</p>
          )}
          {save.error ? <Notice tone="danger">{save.error.message}</Notice> : null}
        </Dialog>
      ) : null}
    </article>
  );
}
