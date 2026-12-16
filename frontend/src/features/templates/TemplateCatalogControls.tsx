import { useId, useState, type ComponentProps } from "react";
import { t, useLocale } from "../../shared/i18n";
import { ArrowsOutSimple, FileText, MagnifyingGlass, WarningCircle } from "../../shared/ui/icons";
import { Button } from "../../shared/ui/primitives/button";
import { Input } from "../../shared/ui/primitives/input";

export function TemplateSearch(
  props: Pick<ComponentProps<typeof Input>, "value" | "disabled" | "onChange" | "maxLength">,
) {
  useLocale();
  return (
    <div className="ui-search-field">
      <MagnifyingGlass aria-hidden />
      <Input
        type="search"
        variant="ghost"
        aria-label={t("templates.search")}
        placeholder={t("templates.search")}
        {...props}
      />
    </div>
  );
}

/** Local and external covers share a prompt fallback. A failed cover never hides the template. */
export function TemplateCard({
  name,
  caption,
  cover,
  coverAttempt,
  prompt,
  disabled,
  onClick,
}: {
  name: string;
  caption: string;
  cover?: string | null;
  coverAttempt: number;
  prompt: string;
  disabled: boolean;
  onClick: () => void;
}) {
  useLocale();
  const failureId = useId();
  // Retry a failed URL only on manual refresh, keeping the button and loaded images mounted.
  const [failedCover, setFailedCover] = useState<{ url: string; attempt: number }>();
  const failed = !!cover && failedCover?.url === cover && failedCover.attempt === coverAttempt;
  return (
    <Button
      type="button"
      variant="outline"
      size="content"
      className="media-template-card"
      aria-haspopup="dialog"
      aria-label={name}
      aria-describedby={failed ? failureId : undefined}
      disabled={disabled}
      onClick={onClick}
    >
      {cover && !failed ? (
        <img
          key={cover}
          src={cover}
          alt=""
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          onError={() => setFailedCover({ url: cover, attempt: coverAttempt })}
        />
      ) : (
        <span className="media-template-card-prompt">
          {failed ? (
            <span id={failureId} className="media-template-cover-error">
              <WarningCircle aria-hidden />
              {t("media.card.previewUnavailable")}
            </span>
          ) : (
            <FileText aria-hidden />
          )}
          <span className="media-template-prompt-excerpt">{prompt}</span>
        </span>
      )}
      <span className="media-template-card-label">
        <strong title={name}>{name}</strong>
        <small title={caption}>{caption}</small>
        <ArrowsOutSimple aria-hidden />
      </span>
    </Button>
  );
}
