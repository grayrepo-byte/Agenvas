import { useContext, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { BookOpen, Plus, UploadSimple } from "@/shared/ui/icons";
import {
  getComicDramaChapterRevision,
  type ComicDramaChapter,
  type ComicDramaDocument,
  type ComicDramaEpisode,
} from "@/shared/api/comicDrama";
import { t } from "@/shared/i18n";
import { LoadingState } from "@/shared/ui/LoadingState";
import { EmptyState, Notice, Panel, StatusBadge } from "@/shared/ui/PagePrimitives";
import { Button } from "@/shared/ui/primitives/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/shared/ui/primitives/dialog";
import { FieldGroup } from "@/shared/ui/primitives/field";
import { Textarea } from "@/shared/ui/primitives/textarea";
import { readContentText } from "@/shared/media/artifactContent";
import { CollectionActions, DramaField, NumberField, TextField } from "./ComicDramaControls";
import { ComicDramaChapterProgressBadge, type ChapterProgressById } from "./ComicDramaChapterProgressBadge";
import { ComicDramaResourcePicker } from "./ComicDramaResourcePicker";
import { ComicDramaReadOnly } from "./comicDramaReadOnly";
import {
  chapterDraftVersion,
  moveItem,
  newChapter,
  newEpisode,
  replaceById,
  sourceScopeKey,
  splitImportedStory,
  MAX_CHAPTER_COUNT,
  MAX_CHAPTER_LENGTH,
  MAX_MANUSCRIPT_LENGTH,
  MAX_IMPORT_BYTES,
  type DramaSource,
  type DramaUpdate,
} from "./comicDramaDraft";

const TITLE_MAX = 240;

type ChapterRange = Pick<DramaSource, "start" | "end">;
type SourceUpgrade = { episodeId: string; index: number; source: DramaSource; latest: ComicDramaChapter };

function sameSource(left: DramaSource | undefined, right: DramaSource) {
  return (
    left?.chapterId === right.chapterId &&
    left.chapterVersion === right.chapterVersion &&
    left.start === right.start &&
    left.end === right.end
  );
}

function splitsSurrogatePair(text: string, offset: number) {
  const before = text.charCodeAt(offset - 1);
  const after = text.charCodeAt(offset);
  return before >= 0xd800 && before <= 0xdbff && after >= 0xdc00 && after <= 0xdfff;
}

function isValidRange(text: string, range: ChapterRange) {
  return (
    range.start >= 0 &&
    range.end > range.start &&
    range.end <= text.length &&
    !splitsSurrogatePair(text, range.start) &&
    !splitsSurrogatePair(text, range.end)
  );
}

function useHistoricalChapter(projectId: string, source: DramaSource, enabled: boolean) {
  return useQuery({
    queryKey: ["comic-drama", projectId, "chapter", source.chapterId, source.chapterVersion],
    queryFn: () => getComicDramaChapterRevision(projectId, source.chapterId, source.chapterVersion),
    enabled,
    retry: false,
  });
}

export function DramaSourceRange({
  projectId,
  chapter,
  source,
  draft = false,
}: {
  projectId: string;
  chapter: ComicDramaChapter | undefined;
  source: DramaSource;
  draft?: boolean;
}) {
  const current = chapter?.version === source.chapterVersion ? chapter : undefined;
  const historical = useHistoricalChapter(projectId, source, !current && source.chapterVersion > 0);
  const actual = current ?? historical.data;
  return (
    <div className="comic-drama-source-range">
      <span>
        {actual?.title ?? t("comicDrama.chapter")}
        {source.chapterVersion > 0 ? ` · v${source.chapterVersion}` : ""}
        {" · "}
        {source.start + 1}–{source.end}
      </span>
      {draft ? <StatusBadge>{t("comicDrama.sourceDraft")}</StatusBadge> : null}
      {!current && chapter ? <StatusBadge tone="warning">{t("comicDrama.olderSource")}</StatusBadge> : null}
      {actual ? <blockquote>{actual.text.slice(source.start, source.end)}</blockquote> : null}
      {!actual && historical.isFetching ? <LoadingState compact label={t("common.versionLoading")} /> : null}
      {historical.error ? (
        <Notice tone="danger">
          <p>{historical.error.message}</p>
          <Button type="button" variant="outline" size="sm" onClick={() => void historical.refetch()}>
            {t("common.retryRead")}
          </Button>
        </Notice>
      ) : null}
    </div>
  );
}

function citationChapter(source: DramaSource, chapter?: ComicDramaChapter, saved?: ComicDramaChapter) {
  // A local chapter edit may already carry a proposed next version. Saved citations keep
  // reading the saved text even while that edit is in progress.
  if (
    chapter &&
    saved?.version !== source.chapterVersion &&
    chapterDraftVersion(chapter, saved) === source.chapterVersion
  ) {
    return { chapter: { ...chapter, version: source.chapterVersion }, draft: true };
  }
  return { chapter: saved };
}

export function ComicDramaEpisodeSources({
  projectId,
  episode,
  chapters,
  savedChapters,
}: {
  projectId: string;
  episode: ComicDramaEpisode;
  chapters: ComicDramaChapter[];
  savedChapters: ComicDramaChapter[];
}) {
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button type="button" variant="outline" size="sm">
          <BookOpen data-icon="inline-start" aria-hidden />
          {t("comicDrama.sources")}
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[85dvh] overflow-y-auto" showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>{t("comicDrama.sources")}</DialogTitle>
          <DialogDescription>{episode.title}</DialogDescription>
        </DialogHeader>
        <ol className="comic-drama-stack">
          {episode.sources.map(source => (
            <li key={sourceScopeKey(source)}>
              <DramaSourceRange
                projectId={projectId}
                source={source}
                {...citationChapter(
                  source,
                  chapters.find(chapter => chapter.id === source.chapterId),
                  savedChapters.find(chapter => chapter.id === source.chapterId),
                )}
              />
            </li>
          ))}
        </ol>
        <DialogFooter>
          <DialogClose asChild>
            <Button type="button" variant="outline">
              {t("common.close")}
            </Button>
          </DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function SourceUpgradeDialog({
  projectId,
  upgrade,
  sources,
  onClose,
  onApply,
}: {
  projectId: string;
  upgrade: SourceUpgrade;
  sources: DramaSource[];
  onClose: () => void;
  onApply: (replacement: DramaSource) => void;
}) {
  const historical = useHistoricalChapter(projectId, upgrade.source, true);
  const [range, setRange] = useState<ChapterRange>();
  const { latest, source } = upgrade;
  const hasValidRange = !!range && isValidRange(latest.text, range);
  const replacement =
    hasValidRange && range ? { chapterId: latest.id, chapterVersion: latest.version, ...range } : undefined;
  const duplicate =
    replacement && sources.some((item, index) => index !== upgrade.index && sameSource(item, replacement));
  return (
    <Dialog
      open
      onOpenChange={open => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="app-page comic-drama-dialog">
        <DialogHeader>
          <DialogTitle>{t("comicDrama.sourceUpgradeReview")}</DialogTitle>
          <DialogDescription>{t("comicDrama.sourceUpgradeHint")}</DialogDescription>
        </DialogHeader>
        <div className="comic-drama-field-row comic-drama-diff">
          <section>
            <h3>
              {t("comicDrama.sourceUpgradeOld", { 0: source.chapterVersion, 1: source.start + 1, 2: source.end })}
            </h3>
            {historical.data ? <pre>{historical.data.text.slice(source.start, source.end)}</pre> : null}
            {historical.isPending ? <LoadingState compact label={t("common.versionLoading")} /> : null}
            {historical.error ? (
              <Notice tone="danger">
                <p>{historical.error.message}</p>
                <Button type="button" size="sm" variant="outline" onClick={() => void historical.refetch()}>
                  {t("common.retryRead")}
                </Button>
              </Notice>
            ) : null}
          </section>
          <section className="comic-drama-stack">
            <DramaField label={t("comicDrama.sourceUpgradeLatest", { 0: latest.version })}>
              {id => (
                <Textarea
                  id={id}
                  className="comic-drama-source-editor"
                  readOnly
                  rows={8}
                  value={latest.text}
                  onSelect={event =>
                    setRange({ start: event.currentTarget.selectionStart, end: event.currentTarget.selectionEnd })
                  }
                />
              )}
            </DramaField>
            <div className="comic-drama-actions">
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={!latest.text.length}
                onClick={() => setRange({ start: 0, end: latest.text.length })}
              >
                {t("comicDrama.sourceUpgradeWhole")}
              </Button>
              {replacement ? (
                <output aria-live="polite">
                  {t("comicDrama.sourceUpgradeRange", { 0: replacement.start + 1, 1: replacement.end })}
                </output>
              ) : null}
            </div>
            {replacement ? <pre>{latest.text.slice(replacement.start, replacement.end)}</pre> : null}
            {range && range.start < range.end && !replacement ? (
              <Notice tone="warning">{t("comicDrama.sourceUpgradeInvalid")}</Notice>
            ) : null}
            {duplicate ? <Notice tone="warning">{t("comicDrama.sourceUpgradeDuplicate")}</Notice> : null}
          </section>
        </div>
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button
            type="button"
            disabled={!historical.isSuccess || !replacement || duplicate}
            onClick={() => {
              if (replacement) onApply(replacement);
            }}
          >
            {t("comicDrama.sourceUpgradeApply")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function ComicDramaStory({
  projectId,
  document,
  savedDocument,
  currentEpisode,
  chapterProgress,
  onEpisode,
  onOpenScript,
  onAnalyzeSource,
  onUpdate,
  exampleEnabled,
  onExample,
}: {
  projectId: string;
  document: ComicDramaDocument;
  savedDocument: ComicDramaDocument;
  currentEpisode?: ComicDramaEpisode;
  chapterProgress: ChapterProgressById;
  onEpisode: (id: string) => void;
  onOpenScript: (id: string) => void;
  onAnalyzeSource: (source: DramaSource) => void;
  onUpdate: (update: DramaUpdate) => void;
  exampleEnabled: boolean;
  onExample: () => void;
}) {
  const readOnly = useContext(ComicDramaReadOnly);
  const [selectedId, setSelectedId] = useState<string>();
  const [range, setRange] = useState({ start: 0, end: 0 });
  const [paste, setPaste] = useState("");
  const [sourcePicker, setSourcePicker] = useState(false);
  const [importError, setImportError] = useState(false);
  const [sourceUpgrade, setSourceUpgrade] = useState<SourceUpgrade>();
  const file = useRef<HTMLInputElement>(null);
  const chapter = document.chapters.find(item => item.id === selectedId) ?? document.chapters[0];
  const chapterIndex = document.chapters.findIndex(item => item.id === chapter?.id);
  const previous = document.chapters[chapterIndex - 1];
  const savedChapter = savedDocument.chapters.find(item => item.id === chapter?.id);
  const chapterVersion = chapter ? chapterDraftVersion(chapter, savedChapter) : 0;
  const affectedEpisodes = savedChapter
    ? document.episodes.filter(episode =>
        episode.sources.some(
          source => source.chapterId === savedChapter.id && source.chapterVersion < savedChapter.version,
        ),
      )
    : [];
  const previousEpisode = document.episodes[document.episodes.findIndex(item => item.id === currentEpisode?.id) - 1];
  const savedEpisode = savedDocument.episodes.find(item => item.id === currentEpisode?.id);

  function changeChapters(update: (chapters: ComicDramaChapter[]) => ComicDramaChapter[]) {
    onUpdate(value => ({ ...value, chapters: update(value.chapters) }));
  }
  function appendStory(text: string, title: string, sourceId?: string) {
    const chapters = splitImportedStory(text, title, sourceId);
    if (
      !chapters[0] ||
      chapters.length + document.chapters.length > MAX_CHAPTER_COUNT ||
      text.includes("\0") ||
      [...document.chapters, ...chapters].reduce((sum, item) => sum + item.text.length, 0) > MAX_MANUSCRIPT_LENGTH ||
      chapters.some(item => item.title.length > TITLE_MAX)
    ) {
      setImportError(true);
      return;
    }
    changeChapters(current => [...current, ...chapters]);
    setImportError(false);
    setSelectedId(chapters[0].id);
    setRange({ start: 0, end: 0 });
    setPaste("");
  }
  function openFile(selected: File) {
    if (selected.size > MAX_IMPORT_BYTES) {
      setImportError(true);
      return;
    }
    void selected
      .arrayBuffer()
      .then(content => {
        appendStory(
          new TextDecoder("utf-8", { fatal: true }).decode(content),
          selected.name.replace(/\.txt$/i, "").slice(0, TITLE_MAX),
        );
      })
      .catch(() => setImportError(true));
  }
  function removeChapter(id: string) {
    const saved = savedDocument.chapters.find(item => item.id === id);
    onUpdate(value => ({
      ...value,
      chapters: value.chapters.filter(item => item.id !== id),
      episodes: value.episodes.map(episode => ({
        ...episode,
        sources: episode.sources.filter(
          source => source.chapterId !== id || Boolean(saved && source.chapterVersion <= saved.version),
        ),
      })),
    }));
  }
  function addSource() {
    if (!chapter || !currentEpisode || !chapter.text.length) return;
    const source = {
      chapterId: chapter.id,
      chapterVersion,
      start: range.start < range.end ? range.start : 0,
      end: range.start < range.end ? range.end : chapter.text.length,
    };
    if (!isValidRange(chapter.text, source)) return;
    onUpdate(value => ({
      ...value,
      episodes: replaceById(value.episodes, currentEpisode.id, episode => {
        if (episode.sources.some(item => sameSource(item, source))) return episode;
        return { ...episode, sources: [...episode.sources, source] };
      }),
    }));
  }

  function applyUpgrade(replacement: DramaSource) {
    if (!sourceUpgrade) return;
    const { episodeId, index, source, latest } = sourceUpgrade;
    if (savedDocument.chapters.find(chapter => chapter.id === latest.id)?.version !== latest.version) return;
    onUpdate(value => ({
      ...value,
      episodes: replaceById(value.episodes, episodeId, episode => {
        if (!sameSource(episode.sources[index], source) || episode.sources.some(item => sameSource(item, replacement)))
          return episode;
        return {
          ...episode,
          sources: episode.sources.map((item, position) => (position === index ? replacement : item)),
        };
      }),
    }));
    setSourceUpgrade(undefined);
  }

  function splitEpisode(index: number) {
    if (!currentEpisode || index < 1 || index >= currentEpisode.sources.length || episodeInProduction(currentEpisode))
      return;
    const created = {
      ...newEpisode(),
      sources: currentEpisode.sources.slice(index),
      handoff: currentEpisode.handoff,
      targetSeconds: currentEpisode.targetSeconds,
    };
    onUpdate(value => ({
      ...value,
      episodes: value.episodes.flatMap(item =>
        item.id === currentEpisode.id
          ? [{ ...item, sources: item.sources.slice(0, index), handoff: "" }, created]
          : [item],
      ),
    }));
    onEpisode(created.id);
  }

  function mergeEpisode() {
    if (
      !currentEpisode ||
      !previousEpisode ||
      episodeInProduction(currentEpisode) ||
      episodeInProduction(previousEpisode)
    )
      return;
    onUpdate(value => ({
      ...value,
      episodes: replaceById(
        value.episodes.filter(item => item.id !== currentEpisode.id),
        previousEpisode.id,
        item => ({
          ...item,
          outline: [item.outline, currentEpisode.outline].filter(Boolean).join("\n\n"),
          handoff: currentEpisode.handoff,
          targetSeconds: Math.min(3600, item.targetSeconds + currentEpisode.targetSeconds),
          sources: [...item.sources, ...currentEpisode.sources],
        }),
      ),
    }));
    onEpisode(previousEpisode.id);
  }

  return (
    <div className="comic-drama-columns">
      <Panel title={t("comicDrama.chapters")} className="comic-drama-index">
        {document.chapters.length ? (
          <ol>
            {document.chapters.map((item, index) => (
              <li key={item.id}>
                <Button
                  type="button"
                  size="content"
                  ripple
                  title={item.title}
                  variant={item.id === chapter?.id ? "secondary" : "ghost"}
                  aria-pressed={item.id === chapter?.id}
                  onClick={() => {
                    setSelectedId(item.id);
                    setRange({ start: 0, end: 0 });
                  }}
                >
                  <span className="flex min-w-0 flex-col items-start gap-1">
                    <span className="max-w-full truncate">
                      {index + 1}. {item.title}
                    </span>
                    <ComicDramaChapterProgressBadge
                      chapter={item}
                      savedChapter={savedDocument.chapters.find(chapter => chapter.id === item.id)}
                      progress={chapterProgress.get(item.id)}
                    />
                  </span>
                </Button>
                <CollectionActions
                  item={item.title}
                  index={index}
                  length={document.chapters.length}
                  onMove={offset => changeChapters(items => moveItem(items, index, offset))}
                  onRemove={() => removeChapter(item.id)}
                />
              </li>
            ))}
          </ol>
        ) : null}
        <Button
          type="button"
          variant="outline"
          disabled={readOnly}
          onClick={() => {
            const item = newChapter();
            changeChapters(chapters => [...chapters, item]);
            setSelectedId(item.id);
            setRange({ start: 0, end: 0 });
          }}
        >
          <Plus data-icon="inline-start" aria-hidden />
          {t("comicDrama.newChapter")}
        </Button>
      </Panel>
      <section className="comic-drama-stack">
        {!readOnly ? (
          <Panel
            title={t("comicDrama.importStory")}
            actions={
              !document.chapters.length && !document.episodes.length ? (
                <Button type="button" variant="outline" disabled={!exampleEnabled} onClick={onExample}>
                  {t("comicDrama.openExample")}
                </Button>
              ) : undefined
            }
          >
            <FieldGroup>
              <TextField
                label={t("comicDrama.storyText")}
                value={paste}
                onChange={setPaste}
                multiline
                maxLength={MAX_MANUSCRIPT_LENGTH}
              />
              <div className="comic-drama-actions">
                <Button
                  type="button"
                  disabled={!paste.trim()}
                  onClick={() => appendStory(paste, t("comicDrama.newChapter"))}
                >
                  {t("comicDrama.splitStory")}
                </Button>
                <input
                  type="file"
                  ref={file}
                  hidden
                  accept=".txt,text/plain"
                  onChange={event => {
                    const selected = event.currentTarget.files?.[0];
                    event.currentTarget.value = "";
                    if (selected) openFile(selected);
                  }}
                />
                <Button type="button" variant="outline" onClick={() => file.current?.click()}>
                  <UploadSimple data-icon="inline-start" aria-hidden />
                  {t("comicDrama.importText")}
                </Button>
                <Button type="button" variant="outline" onClick={() => setSourcePicker(true)}>
                  {t("storyboard.chooseSource")}
                </Button>
              </div>
            </FieldGroup>
            {importError ? <Notice tone="danger">{t("comicDrama.importTextError")}</Notice> : null}
          </Panel>
        ) : null}
        {chapter ? (
          <Panel title={t("comicDrama.chapter")}>
            <FieldGroup>
              <TextField
                label={t("storyboard.field.title")}
                value={chapter.title}
                maxLength={TITLE_MAX}
                onChange={title =>
                  changeChapters(items => replaceById(items, chapter.id, item => ({ ...item, title })))
                }
              />
              <DramaField label={t("comicDrama.storyText")}>
                {id => (
                  <Textarea
                    id={id}
                    className="comic-drama-source-editor"
                    rows={8}
                    maxLength={MAX_CHAPTER_LENGTH}
                    value={chapter.text}
                    readOnly={readOnly}
                    onChange={event => {
                      const { value, selectionStart, selectionEnd } = event.currentTarget;
                      setRange({ start: selectionStart, end: selectionEnd });
                      changeChapters(items => replaceById(items, chapter.id, item => ({ ...item, text: value })));
                    }}
                    onSelect={event =>
                      setRange({ start: event.currentTarget.selectionStart, end: event.currentTarget.selectionEnd })
                    }
                  />
                )}
              </DramaField>
            </FieldGroup>
            {savedChapter && affectedEpisodes.length ? (
              <Notice tone="warning" title={t("comicDrama.sourceUpgradeAffected", { 0: savedChapter.version })}>
                <div className="comic-drama-actions">
                  {affectedEpisodes.map(episode => (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      aria-current={episode.id === currentEpisode?.id ? "true" : undefined}
                      key={episode.id}
                      onClick={() => onEpisode(episode.id)}
                    >
                      {episode.title}
                    </Button>
                  ))}
                </div>
              </Notice>
            ) : null}
            <div className="comic-drama-actions">
              <Button
                type="button"
                variant="outline"
                disabled={
                  readOnly ||
                  !currentEpisode ||
                  !chapter.text.length ||
                  (range.start < range.end && !isValidRange(chapter.text, range))
                }
                onClick={addSource}
              >
                {t(range.start < range.end ? "comicDrama.addSelection" : "comicDrama.addChapterSource")}
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={
                  readOnly ||
                  range.start <= 0 ||
                  range.start >= chapter.text.length ||
                  splitsSurrogatePair(chapter.text, range.start)
                }
                onClick={() => {
                  const moved = newChapter(
                    t("comicDrama.newChapter"),
                    chapter.text.slice(range.start),
                    chapter.sourceVersionId,
                  );
                  changeChapters(items =>
                    items.flatMap(item =>
                      item.id === chapter.id ? [{ ...item, text: item.text.slice(0, range.start) }, moved] : [item],
                    ),
                  );
                  setSelectedId(moved.id);
                  setRange({ start: 0, end: 0 });
                }}
              >
                {t("comicDrama.splitAtCursor")}
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={readOnly || !previous || previous.text.length + chapter.text.length + 2 > MAX_CHAPTER_LENGTH}
                onClick={() => {
                  if (!previous) return;
                  changeChapters(items =>
                    items.map(item =>
                      item.id === previous.id
                        ? {
                            ...item,
                            text: `${item.text}\n\n${chapter.text}`,
                            sourceVersionId:
                              item.sourceVersionId === chapter.sourceVersionId ? item.sourceVersionId : null,
                          }
                        : item,
                    ),
                  );
                  removeChapter(chapter.id);
                  setSelectedId(previous.id);
                  setRange({ start: 0, end: 0 });
                }}
              >
                {t("comicDrama.mergeChapter")}
              </Button>
            </div>
          </Panel>
        ) : (
          <EmptyState icon={<BookOpen aria-hidden />} title={t("comicDrama.noChapters")} />
        )}
        <Panel
          title={t("comicDrama.episodes")}
          actions={
            <Button
              type="button"
              variant="outline"
              disabled={readOnly}
              onClick={() => {
                const episode = newEpisode();
                onUpdate(value => ({ ...value, episodes: [...value.episodes, episode] }));
                onEpisode(episode.id);
              }}
            >
              <Plus data-icon="inline-start" aria-hidden />
              {t("comicDrama.newEpisode")}
            </Button>
          }
        >
          <ol className="comic-drama-episode-list">
            {document.episodes.map((episode, index) => (
              <li key={episode.id}>
                <Button
                  type="button"
                  variant={currentEpisode?.id === episode.id ? "secondary" : "ghost"}
                  aria-pressed={currentEpisode?.id === episode.id}
                  onClick={() => onEpisode(episode.id)}
                >
                  <span className="truncate">
                    {index + 1}. {episode.title}
                  </span>
                </Button>
                <CollectionActions
                  item={episode.title}
                  index={index}
                  length={document.episodes.length}
                  onMove={offset =>
                    onUpdate(value => ({ ...value, episodes: moveItem(value.episodes, index, offset) }))
                  }
                  onRemove={() =>
                    onUpdate(value => ({ ...value, episodes: value.episodes.filter(item => item.id !== episode.id) }))
                  }
                />
              </li>
            ))}
          </ol>
          {currentEpisode ? (
            <FieldGroup className="comic-drama-episode-fields">
              <TextField
                label={t("storyboard.field.title")}
                value={currentEpisode.title}
                maxLength={TITLE_MAX}
                onChange={title =>
                  onUpdate(value => ({
                    ...value,
                    episodes: replaceById(value.episodes, currentEpisode.id, item => ({ ...item, title })),
                  }))
                }
              />
              <TextField
                label={t("comicDrama.outline")}
                value={currentEpisode.outline}
                multiline
                maxLength={20_000}
                onChange={outline =>
                  onUpdate(value => ({
                    ...value,
                    episodes: replaceById(value.episodes, currentEpisode.id, item => ({ ...item, outline })),
                  }))
                }
              />
              <TextField
                label={t("comicDrama.handoff")}
                value={currentEpisode.handoff}
                multiline
                maxLength={20_000}
                onChange={handoff =>
                  onUpdate(value => ({
                    ...value,
                    episodes: replaceById(value.episodes, currentEpisode.id, item => ({ ...item, handoff })),
                  }))
                }
              />
              <NumberField
                label={t("comicDrama.targetSeconds")}
                value={currentEpisode.targetSeconds}
                min={1}
                max={3600}
                onChange={targetSeconds =>
                  onUpdate(value => ({
                    ...value,
                    episodes: replaceById(value.episodes, currentEpisode.id, item => ({ ...item, targetSeconds })),
                  }))
                }
              />
              {currentEpisode.sources.length ? (
                <section className="comic-drama-stack">
                  <h3>{t("comicDrama.sources")}</h3>
                  {currentEpisode.sources.map((source, index) => {
                    const item = document.chapters.find(chapter => chapter.id === source.chapterId);
                    const saved = savedDocument.chapters.find(chapter => chapter.id === source.chapterId);
                    return (
                      <div className="comic-drama-source" key={sourceScopeKey(source)}>
                        <DramaSourceRange
                          projectId={projectId}
                          source={source}
                          {...citationChapter(source, item, saved)}
                        />
                        {savedEpisode?.sources.some(item => sameSource(item, source)) ? (
                          <Button type="button" variant="ghost" size="sm" onClick={() => onAnalyzeSource(source)}>
                            {t("comicDrama.sourceUpgradeAnalyze")}
                          </Button>
                        ) : null}
                        {item && saved && saved.version > source.chapterVersion ? (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={readOnly}
                            onClick={() =>
                              setSourceUpgrade({ episodeId: currentEpisode.id, index, source, latest: saved })
                            }
                          >
                            {t("comicDrama.sourceUpgradeReview")}
                          </Button>
                        ) : null}
                        {index > 0 && !episodeInProduction(currentEpisode) ? (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={readOnly}
                            onClick={() => splitEpisode(index)}
                          >
                            {t("comicDrama.splitEpisodeHere")}
                          </Button>
                        ) : null}
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          disabled={readOnly}
                          onClick={() =>
                            onUpdate(value => ({
                              ...value,
                              episodes: replaceById(value.episodes, currentEpisode.id, item => ({
                                ...item,
                                sources: item.sources.filter((_, i) => i !== index),
                              })),
                            }))
                          }
                        >
                          {t("storyboard.remove")}
                        </Button>
                      </div>
                    );
                  })}
                </section>
              ) : null}
              <div className="comic-drama-actions">
                <Button type="button" onClick={() => onOpenScript(currentEpisode.id)}>
                  {t("comicDrama.openScript")}
                </Button>
                {previousEpisode && !episodeInProduction(currentEpisode) && !episodeInProduction(previousEpisode) ? (
                  <Button type="button" variant="outline" disabled={readOnly} onClick={mergeEpisode}>
                    {t("comicDrama.mergeEpisode")}
                  </Button>
                ) : null}
              </div>
            </FieldGroup>
          ) : null}
        </Panel>
      </section>
      {sourcePicker && !readOnly ? (
        <ComicDramaResourcePicker
          projectId={projectId}
          kind="TEXT"
          onClose={() => setSourcePicker(false)}
          onChoose={resource =>
            appendStory(readContentText(resource.content, "text"), resource.title, resource.versionId)
          }
        />
      ) : null}
      {sourceUpgrade && !readOnly ? (
        <SourceUpgradeDialog
          projectId={projectId}
          upgrade={sourceUpgrade}
          sources={document.episodes.find(episode => episode.id === sourceUpgrade.episodeId)?.sources ?? []}
          onApply={applyUpgrade}
          onClose={() => setSourceUpgrade(undefined)}
        />
      ) : null}
    </div>
  );
}

function episodeInProduction(episode: ComicDramaEpisode) {
  return Boolean(episode.scenes.length || episode.shots.length || episode.edit);
}
