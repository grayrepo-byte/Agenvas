import { WarningCircle } from "@/shared/ui/icons";
import { useState } from "react";
import { t, useLocale } from "../i18n";
import { PlaceholderIcon } from "./PlaceholderIcon";
import "./MediaThumbnail.css";

/** The surrounding reference label names the media; this thumbnail is decorative. */
export function MediaThumbnail({
  kind,
  src,
  loading,
}: {
  kind: "image" | "video" | "audio";
  src?: string | null;
  loading?: "lazy" | "eager";
}) {
  useLocale();
  const [failedSource, setFailedSource] = useState<string | null>(null);
  if (failedSource && failedSource !== src) setFailedSource(null);
  const failed = failedSource !== null && failedSource === src;
  const showImage = !!src && !failed;

  return (
    <span
      className="media-thumbnail"
      aria-hidden="true"
      data-placeholder={showImage ? undefined : ""}
      title={failed ? t("media.card.previewUnavailable") : undefined}
    >
      {showImage ? (
        <img
          key={src}
          className="media-thumbnail-image"
          src={src}
          alt=""
          decoding="async"
          loading={loading}
          draggable={false}
          onError={() => setFailedSource(src)}
        />
      ) : (
        <>
          <PlaceholderIcon kind={kind} />
          {failed ? <WarningCircle className="media-thumbnail-warning" /> : null}
        </>
      )}
    </span>
  );
}
