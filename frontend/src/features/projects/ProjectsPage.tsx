import { Field, FieldGroup, FieldLabel, FieldTitle } from "../../shared/ui/primitives/field";
import {
  Archive,
  ArrowClockwise,
  ArrowUpRight,
  CheckCircle,
  FilmStrip,
  Folder,
  MagnifyingGlass,
  PencilSimple,
  Plus,
  Rows,
  SquaresFour,
  Trash,
  X,
} from "@/shared/ui/icons";
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useId, useRef, useState } from "react";
import { Link, useNavigate } from "react-router";
import {
  ApiError,
  HTTP_STATUS,
  archiveProject,
  createProject,
  deleteProject,
  getCurrentUser,
  listProjects,
  type CreateProjectRequest,
  type Project,
  updateProject,
} from "../../shared/api/client";
import { formatDate, t, useLocale } from "../../shared/i18n";
import { LoadingState } from "../../shared/ui/LoadingState";
import { Dialog as FormDialog } from "../../shared/ui/Dialog";
import { EmptyState, Notice } from "../../shared/ui/PagePrimitives";
import { useNavigationStore } from "../../shared/ui/navigationStore";
import { PageShell } from "../../shared/ui/PageShell";
import { StudioWave } from "../../shared/ui/StudioWave";
import { Button } from "../../shared/ui/primitives/button";
import { Checkbox } from "../../shared/ui/primitives/checkbox";
import { Input } from "../../shared/ui/primitives/input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "../../shared/ui/primitives/dialog";
import { ToggleGroup, ToggleGroupItem } from "../../shared/ui/primitives/toggle-group";
import "./ProjectsPage.css";

type CreationMode = "CANVAS" | "COMIC_DRAMA";
const COMIC_ASPECT = "PORTRAIT_9_16";
const PROJECT_PAGE_SIZE = 100;
const PROJECT_NAME_MAX_LENGTH = 120;
const ASPECTS = {
  LANDSCAPE_16_9: { label: "projects.landscapeRatio", ratio: "16:9" },
  PORTRAIT_9_16: { label: "projects.portraitRatio", ratio: "9:16" },
  SQUARE_1_1: { label: "projects.squareRatio", ratio: "1:1" },
} as const;
const ASPECT_OPTIONS = Object.keys(ASPECTS) as Project["aspectRatio"][];

/** Project discovery and commands remain scoped to the authenticated owner. */
export function ProjectsPage() {
  useLocale();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const searchScopeId = useId();
  const view = useNavigationStore(state => state.projectView);
  const setView = useNavigationStore(state => state.setProjectView);
  const [mode, setMode] = useState<CreationMode | null>(null);
  // Keeping these drafts above the dialog preserves each entry across dismissals and locale changes.
  const [drafts, setDrafts] = useState({ CANVAS: "", COMIC_DRAMA: "" });
  const [includeArchived, setIncludeArchived] = useState(false);
  const [search, setSearch] = useState("");
  const name = mode ? drafts[mode] : "";
  const [aspectRatio, setAspectRatio] = useState<Project["aspectRatio"]>("LANDSCAPE_16_9");
  const currentUser = useQuery({ queryKey: ["auth", "me"], queryFn: getCurrentUser, retry: false });
  const projects = useInfiniteQuery({
    queryKey: ["projects", { includeArchived }],
    queryFn: ({ pageParam }) => listProjects({ includeArchived, limit: PROJECT_PAGE_SIZE, cursor: pageParam }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: page => page.nextCursor ?? undefined,
    enabled: currentUser.isSuccess,
    retry: false,
  });
  const create = useMutation({
    mutationFn: ({ input }: { input: CreateProjectRequest; mode: CreationMode }) => createProject(input),
    onSuccess: (project, { mode }) => {
      queryClient.setQueryData(["projects", project.id], project);
      // A list refresh must not hold up entry into the project just created.
      void queryClient.invalidateQueries({ queryKey: ["projects"], exact: false });
      navigate(`/projects/${project.id}${mode === "COMIC_DRAMA" ? "/comic-drama" : ""}`);
    },
  });
  const loadedProjects = projects.data?.pages.flatMap(page => page.items) ?? [];
  const query = search.trim().toLocaleLowerCase();
  const visibleProjects = loadedProjects.filter(project => project.name.toLocaleLowerCase().includes(query));
  const searchScope = projects.hasNextPage
    ? t("projects.searchMoreHint", { "0": loadedProjects.length })
    : t("projects.searchCompleteHint", { "0": loadedProjects.length });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!mode || create.isPending || !name.trim()) return;
    create.mutate({
      mode,
      input: { name: name.trim(), aspectRatio: mode === "COMIC_DRAMA" ? COMIC_ASPECT : aspectRatio },
    });
  }

  function closeCreation() {
    if (create.isPending) return;
    setMode(null);
    create.reset();
  }

  return (
    <PageShell
      title={t("common.project")}
      actions={
        <div className="projects-create-actions">
          <Button type="button" variant="outline" aria-haspopup="dialog" onClick={() => setMode("COMIC_DRAMA")}>
            <FilmStrip data-icon="inline-start" aria-hidden />
            {t("comicDrama.newProject")}
          </Button>
          <Button type="button" aria-haspopup="dialog" onClick={() => setMode("CANVAS")}>
            <Plus data-icon="inline-start" aria-hidden />
            {t("projects.newProject")}
          </Button>
        </div>
      }
    >
      <section className="projects-library" aria-label={t("projects.title")}>
        <div className="projects-toolbar">
          <label className="projects-search ui-search-field">
            <MagnifyingGlass size={17} aria-hidden="true" />
            <Input
              variant="ghost"
              aria-label={t("projects.search")}
              aria-describedby={query && projects.data ? searchScopeId : undefined}
              placeholder={t("projects.searchPlaceholder")}
              type="search"
              value={search}
              onChange={event => setSearch(event.target.value)}
            />
          </label>
          <div className="projects-count">
            <span>{t("projects.loadedCount", { "0": loadedProjects.length })}</span>
            {query ? <span>{t("projects.matchCount", { "0": visibleProjects.length })}</span> : null}
          </div>
          <div className="projects-filter-actions">
            <label className="projects-archive-filter">
              <Checkbox checked={includeArchived} onCheckedChange={event => setIncludeArchived(event === true)} />
              {t("projects.showArchived")}
            </label>
            <Button
              variant="ghost"
              size="icon"
              aria-label={t("projects.refresh")}
              title={t("projects.refresh")}
              disabled={projects.isFetching}
              aria-busy={projects.isFetching}
              onClick={() => void projects.refetch()}
              type="button"
            >
              <ArrowClockwise aria-hidden="true" />
            </Button>
            <ToggleGroup
              aria-label={t("projects.view")}
              type="single"
              variant="outline"
              size="sm"
              value={view}
              onValueChange={value => {
                if (value === "GRID" || value === "LIST") setView(value);
              }}
            >
              <ToggleGroupItem value="GRID" aria-label={t("projects.gridView")} title={t("projects.gridView")}>
                <SquaresFour aria-hidden />
              </ToggleGroupItem>
              <ToggleGroupItem value="LIST" aria-label={t("projects.listView")} title={t("projects.listView")}>
                <Rows aria-hidden />
              </ToggleGroupItem>
            </ToggleGroup>
          </div>
        </div>
        {query && projects.data ? (
          <p id={searchScopeId} className="projects-search-scope ui-muted" role="status">
            {searchScope}
          </p>
        ) : null}
        {projects.isPending ? <LoadingState label={t("common.projectLoading")} /> : null}
        {projects.error ? (
          <Notice title={t("projects.loadFailed")} tone="danger">
            <p>{errorMessage(projects.error)}</p>
            <Button
              variant="outline"
              disabled={projects.isFetching}
              aria-busy={projects.isFetching}
              onClick={() => void (projects.isFetchNextPageError ? projects.fetchNextPage() : projects.refetch())}
              type="button"
            >
              {t("common.retryRead")}
            </Button>
          </Notice>
        ) : null}
        {projects.isSuccess && loadedProjects.length === 0 ? (
          <EmptyState
            icon={
              <span className="projects-empty-icon">
                <StudioWave />
                <Folder weight="duotone" size={32} aria-hidden="true" />
              </span>
            }
            title={t("projects.emptyTitle")}
            action={
              <Button variant="outline" onClick={() => setMode("CANVAS")} aria-haspopup="dialog" type="button">
                <Plus size={15} aria-hidden="true" />
                {t("projects.newProject")}
              </Button>
            }
          />
        ) : null}
        {loadedProjects.length > 0 && visibleProjects.length === 0 ? (
          <EmptyState
            icon={<MagnifyingGlass size={28} aria-hidden="true" />}
            title={projects.hasNextPage ? t("projects.emptyLoadedSearch") : t("projects.emptySearch")}
            description={projects.hasNextPage ? t("projects.searchLoadMoreHint") : t("projects.searchScopeHint")}
            action={
              <Button variant="outline" onClick={() => setSearch("")} type="button">
                {t("projects.clearSearch")}
              </Button>
            }
          />
        ) : null}
        <div className="projects-grid" data-view={view}>
          {visibleProjects.map(project => (
            <ProjectCard key={project.id} project={project} />
          ))}
        </div>
        {projects.hasNextPage ? (
          <div className="projects-load-more">
            <Button
              variant="ghost"
              disabled={projects.isFetching}
              aria-busy={projects.isFetching}
              onClick={() => void projects.fetchNextPage()}
              type="button"
            >
              {projects.isFetchingNextPage ? t("projects.loading") : t("projects.loadMore")}
            </Button>
          </div>
        ) : null}
      </section>
      {mode ? (
        <FormDialog
          className="projects-create"
          title={mode === "COMIC_DRAMA" ? t("comicDrama.newProject") : t("projects.newProject")}
          onClose={closeCreation}
          onSubmit={submit}
          busy={create.isPending}
          footer={
            <>
              <Button variant="outline" type="button" disabled={create.isPending} onClick={closeCreation}>
                {t("common.cancel")}
              </Button>
              <Button disabled={create.isPending || !name.trim()} type="submit">
                {create.isPending
                  ? t("common.creating")
                  : mode === "COMIC_DRAMA"
                    ? t("comicDrama.newProject")
                    : t("projects.create")}
              </Button>
            </>
          }
        >
          <FieldGroup>
            <Field>
              <FieldLabel className="ui-field block">
                <span>{t("projects.name")}</span>
                <Input
                  autoFocus
                  disabled={create.isPending}
                  maxLength={PROJECT_NAME_MAX_LENGTH}
                  placeholder={t("projects.namePlaceholder")}
                  required
                  value={name}
                  onChange={event => setDrafts({ ...drafts, [mode]: event.target.value })}
                />
              </FieldLabel>
            </Field>
            {mode === "COMIC_DRAMA" ? (
              <div className="projects-comic-format">
                <ProjectFrame aspectRatio={COMIC_ASPECT} />
                <div>
                  <strong>{t(ASPECTS[COMIC_ASPECT].label)}</strong>
                  <p>{t("projects.comicFormat")}</p>
                </div>
              </div>
            ) : (
              <Field>
                <FieldTitle>{t("projects.aspectRatio")}</FieldTitle>
                <ToggleGroup
                  className="projects-aspects"
                  type="single"
                  variant="outline"
                  spacing={2}
                  value={aspectRatio}
                  aria-label={t("projects.aspectRatio")}
                  disabled={create.isPending}
                  onValueChange={value => {
                    const next = ASPECT_OPTIONS.find(aspect => aspect === value);
                    if (next) setAspectRatio(next);
                  }}
                >
                  {ASPECT_OPTIONS.map(value => (
                    <ToggleGroupItem key={value} value={value} aria-label={t(ASPECTS[value].label)}>
                      <ProjectFrame aspectRatio={value} />
                      <CheckCircle className="projects-aspect-check" weight="fill" aria-hidden />
                      <span className="projects-aspect-label">{t(ASPECTS[value].label)}</span>
                      <span className="projects-aspect-ratio">{ASPECTS[value].ratio}</span>
                    </ToggleGroupItem>
                  ))}
                </ToggleGroup>
              </Field>
            )}
            {create.error ? <Notice tone="danger">{errorMessage(create.error)}</Notice> : null}
          </FieldGroup>
        </FormDialog>
      ) : null}
    </PageShell>
  );
}

/** Each card owns its command state, so concurrent errors stay beside their target. */
function ProjectCard({ project }: { project: Project }) {
  useLocale();
  const queryClient = useQueryClient();
  const nameInput = useRef<HTMLInputElement>(null);
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(project.name);
  const [editVersion, setEditVersion] = useState(project.version);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteVersion, setDeleteVersion] = useState(project.version);
  const archived = project.status === "ARCHIVED";
  const rename = useMutation({
    mutationFn: (nextName: string) => updateProject(project.id, { expectedVersion: editVersion, name: nextName }),
    onSuccess: async () => {
      setEditing(false);
      await queryClient.invalidateQueries({ queryKey: ["projects"] });
    },
    onError: error => {
      // Refresh the server name/version while retaining the draft and its CAS baseline.
      if (error instanceof ApiError && error.status === HTTP_STATUS.CONFLICT) {
        void queryClient.invalidateQueries({ queryKey: ["projects"] });
      }
    },
  });
  const archive = useMutation({
    mutationFn: () => archiveProject(project),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["projects"] }),
  });
  const remove = useMutation({
    mutationFn: () => deleteProject(project.id, deleteVersion),
    onSuccess: async () => {
      setDeleteOpen(false);
      queryClient.removeQueries({ predicate: query => query.queryKey.includes(project.id) });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["projects"] }),
        queryClient.invalidateQueries({ queryKey: ["resources"] }),
      ]);
    },
  });
  const pending = rename.isPending || archive.isPending || remove.isPending;

  function startEditing() {
    setName(project.name);
    setEditVersion(project.version);
    rename.reset();
    setEditing(true);
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!name.trim() || pending || archived || project.version !== editVersion) return;
    rename.mutate(name.trim());
  }

  return (
    <article className="project-card" aria-label={project.name} data-archived={archived}>
      <div className="project-card-cover" aria-hidden="true">
        <ProjectFrame aspectRatio={project.aspectRatio} projectId={project.id} />
        {!archived && !editing ? <ArrowUpRight className="project-open-cue" aria-hidden /> : null}
      </div>
      <div className="project-card-body">
        <div className="project-card-heading">
          {editing ? (
            <span>{t(ASPECTS[project.aspectRatio].label)}</span>
          ) : (
            <h3>
              {archived ? (
                project.name
              ) : (
                <Link className="project-open" to={`/projects/${project.id}`} title={t("projects.openCanvas")}>
                  {project.name}
                </Link>
              )}
            </h3>
          )}
          {archived ? <span>{t("projects.archived")}</span> : null}
        </div>
        {editing ? (
          <form className="ui-form project-rename" onSubmit={submit} aria-busy={rename.isPending}>
            <Field>
              <FieldLabel className="ui-field block">
                <span>{t("projects.newName")}</span>
                <Input
                  ref={nameInput}
                  autoFocus
                  disabled={pending}
                  maxLength={PROJECT_NAME_MAX_LENGTH}
                  required
                  value={name}
                  onChange={event => setName(event.target.value)}
                />
              </FieldLabel>
            </Field>
            {rename.error ? <Notice tone="danger">{errorMessage(rename.error)}</Notice> : null}
            {project.version !== editVersion ? (
              <Notice tone="warning">
                <p>{t("projects.conflict")}</p>
                <p>{t("projects.latestName", { "0": project.name })}</p>
                <Button
                  variant="outline"
                  size="content"
                  disabled={pending}
                  type="button"
                  onClick={() => {
                    // Adopting the visible server version preserves input; saving is a separate action.
                    setEditVersion(project.version);
                    rename.reset();
                    nameInput.current?.focus({ preventScroll: true });
                  }}
                >
                  {t("projects.continueRename")}
                </Button>
              </Notice>
            ) : null}
            <div className="ui-form-actions">
              <Button disabled={pending || archived || !name.trim() || project.version !== editVersion} type="submit">
                {rename.isPending ? t("common.savingProgress") : t("projects.saveName")}
              </Button>
              <Button variant="ghost" disabled={pending} onClick={() => setEditing(false)} type="button">
                <X data-icon="inline-start" aria-hidden="true" />
                {t("common.cancel")}
              </Button>
            </div>
          </form>
        ) : (
          <p className="project-card-meta">
            <span>{t(ASPECTS[project.aspectRatio].label)}</span>
            <time dateTime={project.updatedAt}>
              {t("projects.updated", { "0": formatDate(project.updatedAt, { month: "short", day: "numeric" }) })}
            </time>
          </p>
        )}
        {!archived && !editing ? (
          <footer className="project-card-actions">
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={t("projects.renameNamed", { "0": project.name })}
              title={t("projects.renameNamed", { "0": project.name })}
              disabled={pending}
              onClick={startEditing}
              type="button"
            >
              <PencilSimple aria-hidden="true" />
            </Button>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={t("projects.archiveNamed", { "0": project.name })}
              title={t("projects.archiveNamed", { "0": project.name })}
              disabled={pending}
              onClick={() => archive.mutate()}
              type="button"
            >
              <Archive aria-hidden="true" />
            </Button>
          </footer>
        ) : null}
        {archived ? (
          <footer className="project-card-actions">
            <Dialog
              open={deleteOpen}
              onOpenChange={open => {
                if (!remove.isPending) setDeleteOpen(open);
              }}
            >
              <DialogTrigger asChild>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={pending}
                  aria-label={t("projects.deleteNamed", { "0": project.name })}
                  onClick={() => {
                    setDeleteVersion(project.version);
                    remove.reset();
                  }}
                  type="button"
                >
                  <Trash data-icon="inline-start" aria-hidden="true" />
                  {t("projects.delete")}
                </Button>
              </DialogTrigger>
              <DialogContent showCloseButton={false} aria-busy={remove.isPending}>
                <DialogHeader>
                  <DialogTitle>{t("projects.deleteTitle", { "0": project.name })}</DialogTitle>
                  <DialogDescription>{t("projects.deleteDescription")}</DialogDescription>
                </DialogHeader>
                {remove.error ? <Notice tone="danger">{errorMessage(remove.error)}</Notice> : null}
                {project.version !== deleteVersion ? (
                  <Notice tone="warning">{t("projects.deleteConflict")}</Notice>
                ) : null}
                <DialogFooter>
                  <Button
                    variant="outline"
                    disabled={remove.isPending}
                    onClick={() => setDeleteOpen(false)}
                    type="button"
                  >
                    {t("common.cancel")}
                  </Button>
                  <Button
                    variant="destructive"
                    disabled={pending || project.version !== deleteVersion}
                    onClick={() => {
                      if (!pending && project.version === deleteVersion) remove.mutate();
                    }}
                    type="button"
                  >
                    {remove.isPending ? t("projects.deleting") : t("projects.confirmDelete")}
                  </Button>
                </DialogFooter>
              </DialogContent>
            </Dialog>
          </footer>
        ) : null}
        {archive.error ? <Notice tone="danger">{errorMessage(archive.error)}</Notice> : null}
        {archive.isPending ? <LoadingState label={t("projects.archiving")} compact /> : null}
      </div>
    </article>
  );
}

/** 按已保存或选定的比例显示画幅。 */
function ProjectFrame({ aspectRatio, projectId }: { aspectRatio: Project["aspectRatio"]; projectId?: string }) {
  return (
    <span className="project-frame-study" aria-hidden="true">
      {projectId && <StudioWave identity={projectId} />}
      <span className="project-frame-outline" data-aspect={aspectRatio}>
        <span className="ui-frame-corners" />
      </span>
    </span>
  );
}

function errorMessage(error: Error): string {
  return error instanceof ApiError ? error.message : t("projects.actionFailed");
}
