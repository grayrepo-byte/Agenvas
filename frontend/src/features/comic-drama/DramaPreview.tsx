import { assetThumbnailUrl } from "@/shared/api/client";
import { readContentText } from "@/shared/media/artifactContent";
import { ImageSquare } from "@/shared/ui/icons";
import { resourceContentUrl } from "./ComicDramaResourcePicker";
import type { ResolveDramaResource } from "./ComicDramaScript";

export function Visual({
  projectId,
  versionId,
  title,
  resolve,
  controls = false,
}: {
  projectId: string;
  versionId: string | null;
  title: string;
  resolve: ResolveDramaResource;
  controls?: boolean;
}) {
  const resource = resolve(versionId);
  const assetId = resource && readContentText(resource.content, "assetId");
  if (!resource || !assetId || (resource.kind !== "IMAGE" && resource.kind !== "VIDEO"))
    return <ImageSquare weight="duotone" aria-hidden />;
  // Use archived posters to avoid a decoder and a range request for every item in a filmstrip.
  const poster = assetThumbnailUrl(projectId, assetId);
  if (!controls) return <img src={poster} loading="lazy" decoding="async" alt="" />;
  const src = resourceContentUrl(projectId, resource);
  if (!src) return <ImageSquare weight="duotone" aria-hidden />;
  return resource.kind === "VIDEO" ? (
    <video src={src} poster={poster} aria-label={title} controls preload="metadata" playsInline />
  ) : (
    <img src={src} loading="eager" alt={title} />
  );
}
