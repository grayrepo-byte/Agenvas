import { ArrowsOutSimple, ImageSquare, MagnifyingGlass, MusicNotes, Video } from "@/shared/ui/icons";
import { LoadingState } from "@/shared/ui/LoadingState";
import { MediaThumbnail } from "@/shared/ui/MediaThumbnail";
import { EmptyState } from "@/shared/ui/PagePrimitives";
import { useInfiniteQuery } from "@tanstack/react-query";
import { useId, useRef, useState } from "react";
import { Link } from "react-router";
import { assetContentUrl, assetThumbnailUrl, listResources, type ResourceResult } from "../../shared/api/client";
import { getFormatLocale, t, useLocale } from "../../shared/i18n";
import { Dialog } from "../../shared/ui/Dialog";
import { Select } from "../../shared/ui/Select";
import { Button } from "../../shared/ui/primitives/button";
import { Field, FieldGroup, FieldLabel } from "../../shared/ui/primitives/field";
import { Input } from "../../shared/ui/primitives/input";
import { LibraryFilterActions, LibraryNoMatches } from "./LibraryFilters";
import { KIND_LABELS, MAX_LIBRARY_NAME_LENGTH, MEDIA_ASSET_KINDS } from "./libraryLabels";
import "./Library.css";

type MediaKind = (typeof MEDIA_ASSET_KINDS)[number];

function mediaId(resource: ResourceResult): string | undefined {
  return "assetId" in resource.content ? resource.content.assetId : undefined;
}

/** Every exact result remains browsable, including versions which are no longer selected on a card. */
export function ResourceBrowser() {
  useLocale();
  const id = useId();
  const searchRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState<MediaKind | undefined>();
  const [selected, setSelected] = useState<ResourceResult | null>(null);
  const filters = { query, kind };
  const list = useInfiniteQuery({
    queryKey: ["resources", filters],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => listResources({ ...filters, cursor: pageParam }),
    getNextPageParam: page => page.nextCursor ?? undefined,
    retry: false,
  });
  const items =
    list.data?.pages
      .flatMap(page => page.items)
      .filter(resource => MEDIA_ASSET_KINDS.some(kind => kind === resource.kind)) ?? [];
  const hasFilters = Boolean(query || kind);
  const clearFilters = () => {
    setQuery("");
    setKind(undefined);
    searchRef.current?.focus();
  };
  return (
    <section className="library-browser library-browser--resources" aria-label={t("resources.title")}>
      <p className="library-resource-description">{t("resources.description")}</p>
      <FieldGroup className="library-filters">
        <Field className="library-search-field">
          <FieldLabel className="sr-only" htmlFor={`${id}-search`}>
            {t("resources.search")}
          </FieldLabel>
          <div className="ui-search-field" data-density="compact">
            <MagnifyingGlass aria-hidden />
            <Input
              ref={searchRef}
              variant="ghost"
              density="compact"
              id={`${id}-search`}
              type="search"
              maxLength={MAX_LIBRARY_NAME_LENGTH}
              value={query}
              placeholder={t("resources.searchPlaceholder")}
              onChange={event => setQuery(event.target.value)}
            />
          </div>
        </Field>
        <Field className="library-select-field">
          <FieldLabel className="sr-only" htmlFor={`${id}-kind`}>
            {t("media.kind")}
          </FieldLabel>
          <Select
            density="compact"
            id={`${id}-kind`}
            value={kind ?? ""}
            onChange={event => setKind(event.target.value ? (event.target.value as MediaKind) : undefined)}
          >
            <option value="">{t("common.allKinds")}</option>
            {MEDIA_ASSET_KINDS.map(value => (
              <option key={value} value={value}>
                {KIND_LABELS[value]}
              </option>
            ))}
          </Select>
        </Field>
        <LibraryFilterActions
          onClear={hasFilters ? clearFilters : undefined}
          onRefresh={() => void list.refetch()}
          refreshing={list.isRefetching}
          refreshDisabled={list.isFetching}
          refreshLabel={t("resources.refresh")}
        />
      </FieldGroup>
      {list.isPending ? (
        <div className="library-loading">
          <LoadingState compact label={t("resources.loading")} />
        </div>
      ) : null}
      {list.error ? (
        <div role="alert">
          {list.error.message}
          <Button
            size="sm"
            variant="outline"
            type="button"
            disabled={list.isFetching}
            onClick={() => {
              if (list.isFetchNextPageError) void list.fetchNextPage();
              else void list.refetch();
            }}
          >
            {t("resources.retry")}
          </Button>
        </div>
      ) : null}
      <div className="library-grid">
        {items.map(resource => {
          const assetId = mediaId(resource);
          const KindIcon = resource.kind === "AUDIO" ? MusicNotes : resource.kind === "IMAGE" ? ImageSquare : Video;
          return (
            <article className="library-card" data-kind={resource.kind} key={resource.versionId}>
              <Button
                variant="ghost"
                size="content"
                type="button"
                aria-haspopup="dialog"
                aria-label={t("resources.view", { "0": resource.title, "1": resource.versionNo })}
                onClick={() => setSelected(resource)}
              >
                <div className="library-card-preview">
                  <MediaThumbnail
                    kind={resource.kind === "AUDIO" ? "audio" : resource.kind === "VIDEO" ? "video" : "image"}
                    src={
                      assetId && resource.kind !== "AUDIO" ? assetThumbnailUrl(resource.projectId, assetId) : undefined
                    }
                    loading="lazy"
                  />
                  <span className="library-card-kind">
                    <KindIcon size={12} aria-hidden />
                    {KIND_LABELS[resource.kind]} · v{resource.versionNo}
                  </span>
                </div>
                <div className="library-card-copy">
                  <strong title={resource.title}>{resource.title}</strong>
                  <ArrowsOutSimple aria-hidden />
                  <div className="library-card-meta">
                    <span title={resource.projectName}>{resource.projectName}</span>
                  </div>
                  <div className="library-card-meta">
                    <time dateTime={resource.createdAt}>
                      {new Date(resource.createdAt).toLocaleString(getFormatLocale())}
                    </time>
                  </div>
                </div>
              </Button>
            </article>
          );
        })}
      </div>
      {list.isSuccess && !items.length ? (
        hasFilters ? (
          <LibraryNoMatches title={t("resources.emptySearch")} onClear={clearFilters} />
        ) : (
          <EmptyState placeholder="assets" title={t("resources.empty")} description={t("resources.emptyHint")} />
        )
      ) : null}
      {list.hasNextPage ? (
        <Button
          size="sm"
          variant="outline"
          className="library-load-more"
          type="button"
          disabled={list.isFetching}
          loading={list.isFetchingNextPage}
          onClick={() => void list.fetchNextPage()}
        >
          {list.isFetchingNextPage ? t("common.loading") : t("resources.loadMore")}
        </Button>
      ) : null}
      {selected ? <ResourceDetail resource={selected} onClose={() => setSelected(null)} /> : null}
    </section>
  );
}

function ResourceDetail({ resource, onClose }: { resource: ResourceResult; onClose: () => void }) {
  const assetId = mediaId(resource);
  const contentUrl = assetId ? assetContentUrl(resource.projectId, assetId) : undefined;
  return (
    <Dialog
      className="library-resource-dialog"
      title={resource.title}
      description={`${resource.projectName} · ${KIND_LABELS[resource.kind]} · v${resource.versionNo}`}
      onClose={onClose}
      onSubmit={event => event.preventDefault()}
      footer={
        <>
          <Button variant="outline" asChild>
            <Link to={`/projects/${resource.projectId}`}>{t("resources.openProject")}</Link>
          </Button>
          <Button asChild>
            <a href={contentUrl} download={resource.title}>
              {t("resources.download")}
            </a>
          </Button>
        </>
      }
    >
      <div className="library-detail-media">
        {resource.kind === "AUDIO" ? (
          <audio className="library-resource-player" controls preload="none" src={contentUrl} />
        ) : resource.kind === "IMAGE" ? (
          <img className="library-save-preview" src={contentUrl} alt={resource.title} />
        ) : (
          <video className="library-save-preview" controls preload="metadata" src={contentUrl} />
        )}
      </div>
    </Dialog>
  );
}
