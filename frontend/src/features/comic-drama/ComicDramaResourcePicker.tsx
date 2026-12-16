import { useRef, useState } from "react";
import { useInfiniteQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { MagnifyingGlass, UploadSimple } from "@/shared/ui/icons";
import {
  assetContentUrl,
  assetThumbnailUrl,
  createArtifact,
  listProjectResources,
  uploadAudioAsset,
  uploadImageAsset,
  uploadVideoAsset,
  type ResourceResult,
} from "@/shared/api/client";
import { t } from "@/shared/i18n";
import { createClientId } from "@/shared/lib/clientId";
import { MEDIA_FILE_ACCEPT } from "@/shared/mediaFiles";
import { Button } from "@/shared/ui/primitives/button";
import { Input } from "@/shared/ui/primitives/input";
import { EmptyState, Notice } from "@/shared/ui/PagePrimitives";
import { LoadingState } from "@/shared/ui/LoadingState";
import { MediaThumbnail } from "@/shared/ui/MediaThumbnail";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/shared/ui/primitives/dialog";
import { readContentText } from "@/shared/media/artifactContent";
import "./ComicDramaLibrary.css";

type MediaKind = Exclude<ResourceResult["kind"], "TEXT">;
const UPLOAD = { IMAGE: uploadImageAsset, AUDIO: uploadAudioAsset, VIDEO: uploadVideoAsset } satisfies Record<
  MediaKind,
  typeof uploadImageAsset
>;
export type UploadIntent = { file: File; kind: MediaKind; key: string; assetId?: string };
export type ChosenResource = Pick<ResourceResult, "versionId" | "kind" | "content" | "title" | "versionNo">;

export async function uploadDramaResource(projectId: string, intent: UploadIntent): Promise<ChosenResource> {
  // Keep the acknowledged asset and creation command when a later stage needs an explicit retry.
  intent.assetId ??= (await UPLOAD[intent.kind](projectId, intent.file)).id;
  const title = intent.file.name.slice(0, 120);
  const artifact = await createArtifact(
    projectId,
    {
      title,
      kind: intent.kind,
      content: { sourceType: "UPLOAD", assetId: intent.assetId },
    },
    intent.key,
  );
  const version = artifact.resourceDefaultVersion;
  if (!version) throw new Error(t("comicDrama.mediaUnavailable"));
  return {
    title,
    kind: intent.kind,
    versionId: version.id,
    content: version.content,
    versionNo: version.versionNo,
  };
}

export function resourceContentUrl(projectId: string, resource: ChosenResource) {
  const assetId = readContentText(resource.content, "assetId");
  return assetId ? assetContentUrl(projectId, assetId) : null;
}

export function DramaImageThumbnail({ projectId, resource }: { projectId: string; resource?: ChosenResource }) {
  const assetId = resource?.kind === "IMAGE" ? readContentText(resource.content, "assetId") : null;
  return <MediaThumbnail kind="image" src={assetId ? assetThumbnailUrl(projectId, assetId) : null} loading="lazy" />;
}

export function DramaResourcePreview({ projectId, resource }: { projectId: string; resource: ChosenResource }) {
  const src = resourceContentUrl(projectId, resource);
  if (!src) return null;
  if (resource.kind === "IMAGE")
    return <img className="comic-drama-resource-preview" src={src} alt={resource.title} loading="lazy" />;
  if (resource.kind === "VIDEO")
    return (
      <video
        className="comic-drama-resource-preview"
        src={src}
        controls
        preload="metadata"
        aria-label={resource.title}
      />
    );
  return <audio src={src} controls preload="metadata" aria-label={resource.title} />;
}

export function ComicDramaResourcePicker({
  projectId,
  kind,
  onChoose,
  onClose,
}: {
  projectId: string;
  kind: ResourceResult["kind"];
  onChoose: (resource: ChosenResource) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const queryClient = useQueryClient();
  const fileInput = useRef<HTMLInputElement>(null);
  const resources = useInfiniteQuery({
    queryKey: ["comic-drama-resources", projectId, kind, query],
    queryFn: ({ pageParam }) => listProjectResources(projectId, { kind, query, cursor: pageParam, limit: 30 }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: page => page.nextCursor ?? undefined,
  });
  const choose = (resource: ChosenResource) => {
    onChoose(resource);
    onClose();
  };
  const upload = useMutation({
    mutationFn: (intent: UploadIntent) => uploadDramaResource(projectId, intent),
    onSuccess: resource => {
      void queryClient.invalidateQueries({ queryKey: ["comic-drama-resources", projectId] });
      void queryClient.invalidateQueries({ queryKey: ["artifacts", projectId] });
      choose(resource);
    },
  });
  const items = resources.data?.pages.flatMap(page => page.items) ?? [];
  return (
    <Dialog
      open
      onOpenChange={open => {
        if (!open && !upload.isPending) onClose();
      }}
    >
      <DialogContent className="app-page comic-drama-dialog" aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>{t(kind === "TEXT" ? "storyboard.chooseSource" : "comicDrama.chooseAsset")}</DialogTitle>
        </DialogHeader>
        <div className="comic-drama-actions">
          <div className="ui-search-field min-w-0 flex-1">
            <MagnifyingGlass aria-hidden />
            <Input
              type="search"
              variant="ghost"
              aria-label={t("resources.search")}
              placeholder={t("resources.search")}
              value={query}
              onChange={event => setQuery(event.target.value)}
            />
          </div>
          {kind !== "TEXT" ? (
            <>
              <input
                type="file"
                hidden
                ref={fileInput}
                accept={MEDIA_FILE_ACCEPT[kind]}
                onChange={event => {
                  const file = event.currentTarget.files?.[0];
                  event.currentTarget.value = "";
                  if (file) upload.mutate({ file, kind, key: createClientId() });
                }}
              />
              <Button
                variant="outline"
                type="button"
                disabled={upload.isPending}
                onClick={() => fileInput.current?.click()}
              >
                <UploadSimple data-icon="inline-start" aria-hidden />
                {t("library.page.upload")}
              </Button>
            </>
          ) : null}
        </div>
        {upload.isPending ? <LoadingState compact label={t("common.loading")} /> : null}
        {upload.error ? (
          <Notice tone="danger">
            <p>{upload.error.message}</p>
            <Button
              size="sm"
              variant="outline"
              disabled={!upload.variables}
              onClick={() => {
                if (upload.variables) upload.mutate(upload.variables);
              }}
            >
              {t("common.retry")}
            </Button>
          </Notice>
        ) : null}
        {resources.isPending ? <LoadingState compact label={t("common.loading")} /> : null}
        {resources.error ? (
          <Notice tone="danger">
            <p>{resources.error.message}</p>
            <Button size="sm" variant="outline" onClick={() => void resources.refetch()}>
              {t("common.retryRead")}
            </Button>
          </Notice>
        ) : null}
        {resources.isSuccess && items.length === 0 ? <EmptyState title={t("resources.emptySearch")} /> : null}
        <ul className="comic-drama-resources" data-kind={kind}>
          {items.map(resource => (
            <li key={resource.versionId}>
              <Button
                variant="ghost"
                size={kind === "IMAGE" ? "content" : "default"}
                type="button"
                disabled={upload.isPending}
                onClick={() => choose(resource)}
              >
                {kind === "IMAGE" ? <DramaImageThumbnail projectId={projectId} resource={resource} /> : null}
                <span className="truncate">{resource.title}</span>
                <span>v{resource.versionNo}</span>
              </Button>
            </li>
          ))}
        </ul>
        {resources.hasNextPage ? (
          <Button
            type="button"
            variant="outline"
            disabled={resources.isFetchingNextPage}
            onClick={() => void resources.fetchNextPage()}
          >
            {t("resources.loadMore")}
          </Button>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
