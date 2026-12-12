import {
  ArrowsOutSimple,
  BookmarkSimple,
  Buildings,
  Cube,
  FileText,
  ImageSquare,
  Images,
  MagnifyingGlass,
  MusicNotes,
  PersonSimple,
  Trash,
  Video,
  type Icon,
} from "@/shared/ui/icons";
import { useInfiniteQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useId, useRef, useState } from "react";
import {
  libraryThumbnailUrl,
  listLibraryEntries,
  updateLibraryEntry,
  type Artifact,
  type LibraryCategory,
  type LibraryEntry,
  type LibrarySort,
} from "../../shared/api/client";
import { getFormatLocale, t, useLocale } from "../../shared/i18n";
import { cn } from "../../shared/lib/utils";
import { LoadingState } from "../../shared/ui/LoadingState";
import { MediaThumbnail } from "../../shared/ui/MediaThumbnail";
import { EmptyState, Notice } from "../../shared/ui/PagePrimitives";
import { PlaceholderIcon } from "../../shared/ui/PlaceholderIcon";
import { Button } from "../../shared/ui/primitives/button";
import { Input } from "../../shared/ui/primitives/input";
import { Select } from "../../shared/ui/Select";
import { Field, FieldGroup, FieldLabel } from "../../shared/ui/primitives/field";
import { Toggle } from "../../shared/ui/primitives/toggle";
import { ToggleGroup, ToggleGroupItem } from "../../shared/ui/primitives/toggle-group";
import { LibraryFilterActions, LibraryNoMatches } from "./LibraryFilters";
import "./Library.css";
import { CATEGORY_LABELS, KIND_LABELS, MAX_LIBRARY_NAME_LENGTH, MEDIA_ASSET_KINDS } from "./libraryLabels";

const CATEGORY_ICONS: Record<LibraryCategory, Icon> = {
  CHARACTER: PersonSimple,
  SCENE: Buildings,
  PROP: Cube,
  OTHER: Images,
};
const KIND_ICONS: Record<Artifact["kind"], Icon> = {
  TEXT: FileText,
  IMAGE: ImageSquare,
  VIDEO: Video,
  AUDIO: MusicNotes,
};
const THUMBNAIL_KIND = { IMAGE: "image", VIDEO: "video", AUDIO: "audio" } as const;

/** One server-filtered browser is shared by the page, canvas drawer and reference picker. */
export function LibraryBrowser({
  trash = false,
  kinds,
  onPick,
  disabled = false,
  pickAction = "VIEW",
  mediaOnly = false,
  presentation = "picker",
}: {
  mediaOnly?: boolean;
  trash?: boolean;
  kinds?: Artifact["kind"][];
  onPick: (entry: LibraryEntry) => void;
  disabled?: boolean;
  pickAction?: "VIEW" | "CANVAS" | "REFERENCE";
  /** The standalone page has denser cards; canvas and reference pickers keep their own presentation. */
  presentation?: "page" | "picker";
}) {
  useLocale();
  const filterId = useId();
  const searchRef = useRef<HTMLInputElement>(null);
  const [category, setCategory] = useState<LibraryCategory | undefined>();
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState<Artifact["kind"] | undefined>(kinds?.[0]);
  const [favorite, setFavorite] = useState(false);
  const [sort, setSort] = useState<LibrarySort>("SAVED");
  const filters = { trash, category, query, kind, favorite, sort, mediaOnly };
  const availableKinds = mediaOnly ? MEDIA_ASSET_KINDS : (kinds ?? (Object.keys(KIND_LABELS) as Artifact["kind"][]));
  const list = useInfiniteQuery({
    queryKey: ["library", filters],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => listLibraryEntries({ ...filters, cursor: pageParam }),
    getNextPageParam: page => page.nextCursor ?? undefined,
    retry: false,
  });
  const client = useQueryClient();
  const toggleFavorite = useMutation({
    mutationFn: (entry: LibraryEntry) =>
      updateLibraryEntry(entry.id, {
        expectedVersion: entry.version,
        name: entry.name,
        category: entry.category,
        favorite: !entry.favorite,
      }),
    onSuccess: () => client.invalidateQueries({ queryKey: ["library"] }),
  });
  const counts = list.data?.pages[0]?.categoryCounts ?? {};
  const page = presentation === "page";
  const referencePicker = pickAction === "REFERENCE";
  const defaultKind = page || referencePicker ? kinds?.[0] : undefined;
  const hasFilters = Boolean(query || (kind && kind !== defaultKind) || category || favorite);
  const clearFilters = () => {
    // Sorting changes the order, not which entries match.
    setQuery("");
    setCategory(undefined);
    setKind(defaultKind);
    setFavorite(false);
    searchRef.current?.focus();
  };
  const showEmptyPlaceholder = list.isSuccess && !trash && !hasFilters;
  const emptyTitle = trash
    ? t("library.browser.trashEmpty")
    : hasFilters
      ? t("library.browser.emptySearch")
      : t("library.browser.emptyKind", { "0": category ? CATEGORY_LABELS[category] : "" });
  const retryRead = () => {
    if (list.isFetchNextPageError) void list.fetchNextPage();
    else void list.refetch();
  };
  const searchInput = (
    <Input
      ref={searchRef}
      density="compact"
      variant={page ? "ghost" : "default"}
      id={`${filterId}-search`}
      type="search"
      maxLength={MAX_LIBRARY_NAME_LENGTH}
      value={query}
      placeholder={t("library.browser.nameSearch")}
      onChange={event => setQuery(event.target.value)}
    />
  );
  return (
    <section className={cn("library-browser", page && "library-browser--page")} aria-label={t("library.browser.list")}>
      <div className="library-controls">
        <ToggleGroup
          size="sm"
          type="single"
          variant={page ? "default" : "outline"}
          spacing={2}
          className="library-categories"
          aria-label={t("library.browser.categoryFilter")}
          value={category ?? "ALL"}
          onValueChange={value => {
            if (value) setCategory(value === "ALL" ? undefined : (value as LibraryCategory));
          }}
        >
          <ToggleGroupItem value="ALL">
            {page ? <Images data-icon="inline-start" aria-hidden /> : null}
            {t("common.all")}
          </ToggleGroupItem>
          {Object.entries(CATEGORY_LABELS).map(([key, label]) => {
            const CategoryIcon = CATEGORY_ICONS[key as LibraryCategory];
            return (
              <ToggleGroupItem key={key} value={key} aria-label={`${label} (${counts[key] ?? 0})`}>
                {page ? (
                  <>
                    <CategoryIcon data-icon="inline-start" aria-hidden />
                    {label}
                    <span className="library-category-count" aria-hidden>
                      {counts[key] ?? 0}
                    </span>
                  </>
                ) : (
                  <>
                    {label} ({counts[key] ?? 0})
                  </>
                )}
              </ToggleGroupItem>
            );
          })}
        </ToggleGroup>
        <FieldGroup className="library-filters">
          <Field className="library-search-field">
            <FieldLabel className={page ? "sr-only" : undefined} htmlFor={`${filterId}-search`}>
              {t("library.browser.search")}
            </FieldLabel>
            {page ? (
              <div className="ui-search-field" data-density="compact">
                <MagnifyingGlass aria-hidden />
                {searchInput}
              </div>
            ) : (
              searchInput
            )}
          </Field>
          <Field className="library-select-field">
            <FieldLabel className={page ? "sr-only" : undefined} htmlFor={`${filterId}-kind`}>
              {t("media.kind")}
            </FieldLabel>
            <Select
              density="compact"
              id={`${filterId}-kind`}
              value={kind ?? ""}
              onChange={event => setKind(event.target.value ? (event.target.value as Artifact["kind"]) : undefined)}
            >
              {!kinds ? <option value="">{t("common.allKinds")}</option> : null}
              {availableKinds.map(value => (
                <option key={value} value={value}>
                  {KIND_LABELS[value]}
                </option>
              ))}
            </Select>
          </Field>
          <Field className="library-select-field">
            <FieldLabel className={page ? "sr-only" : undefined} htmlFor={`${filterId}-sort`}>
              {t("library.browser.sort")}
            </FieldLabel>
            <Select
              density="compact"
              id={`${filterId}-sort`}
              value={sort}
              onChange={event => setSort(event.target.value as LibrarySort)}
            >
              <option value="SAVED">{t("library.browser.recentSaved")}</option>
              <option value="NAME">{t("common.name")}</option>
              <option value="UPDATED">{t("library.browser.recentModified")}</option>
            </Select>
          </Field>
          {page ? (
            <LibraryFilterActions
              onClear={hasFilters ? clearFilters : undefined}
              onRefresh={() => void list.refetch()}
              refreshing={list.isRefetching}
              refreshDisabled={list.isFetching}
              refreshLabel={t("library.browser.refresh")}
            >
              <Toggle
                size="sm"
                variant="outline"
                pressed={favorite}
                onPressedChange={setFavorite}
                aria-label={t("library.browser.favoritesOnly")}
                title={t("library.browser.favoritesOnly")}
              >
                <BookmarkSimple data-icon="inline-start" aria-hidden weight={favorite ? "fill" : "regular"} />
                <span>{t("library.browser.favoritesOnly")}</span>
              </Toggle>
            </LibraryFilterActions>
          ) : (
            <div className="library-filter-actions">
              <Button
                size="sm"
                variant="outline"
                type="button"
                aria-pressed={favorite}
                onClick={() => setFavorite(!favorite)}
              >
                <BookmarkSimple data-icon="inline-start" />
                {t("library.browser.favoritesOnly")}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                type="button"
                disabled={list.isFetching}
                onClick={() => void list.refetch()}
              >
                {t("library.browser.refresh")}
              </Button>
            </div>
          )}
        </FieldGroup>
      </div>
      {toggleFavorite.error ? (
        page ? (
          <Notice tone="danger">{t("library.browser.staleAssetsHint", { "0": toggleFavorite.error.message })}</Notice>
        ) : (
          <p role="alert">{t("library.browser.staleAssetsHint", { "0": toggleFavorite.error.message })}</p>
        )
      ) : null}
      {list.isPending ? (
        <div className={page ? "library-loading" : undefined}>
          <LoadingState compact label={t("library.browser.loading")} />
        </div>
      ) : null}
      {list.error ? (
        page ? (
          <Notice tone="danger">
            <p>{list.error.message}</p>
            <Button size="sm" variant="outline" type="button" disabled={list.isFetching} onClick={retryRead}>
              {t("library.browser.retry")}
            </Button>
          </Notice>
        ) : (
          <div role="alert">
            {list.error.message}
            <Button variant="ghost" type="button" onClick={retryRead}>
              {t("library.browser.retry")}
            </Button>
          </div>
        )
      ) : null}
      <div className="library-grid">
        {list.data?.pages
          .flatMap(page => page.items)
          .filter(entry => !mediaOnly || MEDIA_ASSET_KINDS.some(kind => kind === entry.kind))
          .map(entry => {
            const KindIcon = KIND_ICONS[entry.kind];
            return (
              <article className="library-card" data-kind={page ? entry.kind : undefined} key={entry.id}>
                <Button
                  variant="ghost"
                  size={page ? "content" : undefined}
                  type="button"
                  aria-haspopup={page ? "dialog" : undefined}
                  aria-label={
                    pickAction === "CANVAS"
                      ? t("library.browser.placeNamed", { "0": entry.name })
                      : pickAction === "REFERENCE"
                        ? t("library.browser.referenceNamed", { "0": entry.name })
                        : t("library.browser.viewNamed", { "0": entry.name })
                  }
                  disabled={disabled}
                  onClick={() => onPick(entry)}
                >
                  <div className="library-card-preview">
                    {(page || referencePicker) && entry.kind !== "TEXT" ? (
                      <MediaThumbnail
                        kind={THUMBNAIL_KIND[entry.kind]}
                        src={entry.kind !== "AUDIO" && entry.hasThumbnail ? libraryThumbnailUrl(entry.id) : undefined}
                        loading="lazy"
                      />
                    ) : entry.kind === "AUDIO" ? (
                      <MusicNotes size={40} />
                    ) : entry.hasThumbnail ? (
                      <img loading="lazy" src={libraryThumbnailUrl(entry.id)} alt="" />
                    ) : entry.kind === "TEXT" ? (
                      <p>{String(entry.textContent?.text ?? "").slice(0, 180)}</p>
                    ) : (
                      <Video size={40} />
                    )}
                    {page ? (
                      <>
                        <span className="library-card-kind">
                          <KindIcon size={12} aria-hidden />
                          {KIND_LABELS[entry.kind]}
                        </span>
                        {entry.durationMs ? (
                          <span className="library-card-duration">
                            {new Intl.NumberFormat(getFormatLocale(), {
                              style: "unit",
                              unit: "second",
                              unitDisplay: "short",
                              minimumFractionDigits: 1,
                              maximumFractionDigits: 1,
                            }).format(entry.durationMs / 1000)}
                          </span>
                        ) : null}
                      </>
                    ) : null}
                  </div>
                  {page ? (
                    <div className="library-card-copy">
                      <strong title={entry.name}>{entry.name}</strong>
                      <ArrowsOutSimple aria-hidden />
                      <div className="library-card-meta">
                        <span>{CATEGORY_LABELS[entry.category]}</span>
                        <time dateTime={entry.createdAt}>
                          {new Date(entry.createdAt).toLocaleDateString(getFormatLocale())}
                        </time>
                      </div>
                    </div>
                  ) : (
                    <>
                      <strong>{entry.name}</strong>
                      <small>
                        {CATEGORY_LABELS[entry.category]} · {KIND_LABELS[entry.kind]}
                        {entry.durationMs
                          ? t("library.browser.durationSuffix", { "0": (entry.durationMs / 1000).toFixed(1) })
                          : ""}
                        {entry.favorite ? t("library.browser.favoriteSuffix") : ""}
                      </small>
                      <time dateTime={entry.createdAt}>
                        {new Date(entry.createdAt).toLocaleDateString(getFormatLocale())}
                      </time>
                    </>
                  )}
                </Button>
                <Button
                  variant="media-overlay"
                  size="icon-lg"
                  type="button"
                  className="library-favorite"
                  aria-label={`${entry.favorite ? t("library.browser.unfavorite") : t("library.browser.favorite")} ${entry.name}`}
                  aria-pressed={entry.favorite}
                  disabled={toggleFavorite.isPending || disabled}
                  onClick={() => toggleFavorite.mutate(entry)}
                >
                  <BookmarkSimple size={17} weight={entry.favorite ? "fill" : "regular"} />
                </Button>
              </article>
            );
          })}
      </div>
      {list.data?.pages[0]?.total === 0 ? (
        page && hasFilters ? (
          <LibraryNoMatches title={t("library.browser.emptySearch")} onClear={clearFilters} />
        ) : page ? (
          <EmptyState
            placeholder={showEmptyPlaceholder ? "assets" : undefined}
            icon={<Trash size={24} />}
            title={emptyTitle}
            description={trash ? undefined : t("library.browser.saveHint")}
          />
        ) : (
          <div className="library-empty">
            {referencePicker && showEmptyPlaceholder ? (
              <PlaceholderIcon kind="references" />
            ) : (
              <FileText size={24} aria-hidden="true" />
            )}
            <p>{emptyTitle}</p>
            <p>{t("library.browser.saveHint")}</p>
          </div>
        )
      ) : null}
      {list.hasNextPage ? (
        <Button
          size="sm"
          variant="ghost"
          className={page ? "library-load-more" : undefined}
          type="button"
          disabled={list.isFetching}
          loading={list.isFetchingNextPage}
          onClick={() => void list.fetchNextPage()}
        >
          {list.isFetchingNextPage ? t("common.loading") : t("library.browser.loadMore")}
        </Button>
      ) : null}
    </section>
  );
}
