import type { ReactNode } from "react";
import { t } from "../../shared/i18n";
import { ArrowsClockwise, Eraser, MagnifyingGlass } from "../../shared/ui/icons";
import { EmptyState } from "../../shared/ui/PagePrimitives";
import { Button } from "../../shared/ui/primitives/button";

/** The page and the exact-version directory can clear their filters independently of refresh. */
export function LibraryFilterActions({
  children,
  onClear,
  onRefresh,
  refreshing,
  refreshDisabled,
  refreshLabel,
}: {
  children?: ReactNode;
  onClear?: () => void;
  onRefresh: () => void;
  refreshing: boolean;
  refreshDisabled: boolean;
  refreshLabel: string;
}) {
  return (
    <div className="library-filter-actions">
      {onClear ? (
        <Button
          size="icon-sm"
          variant="ghost"
          type="button"
          aria-label={t("common.clearFilters")}
          title={t("common.clearFilters")}
          onClick={onClear}
        >
          <Eraser aria-hidden />
        </Button>
      ) : null}
      {children}
      <Button
        size="icon-sm"
        variant="ghost"
        type="button"
        aria-label={refreshLabel}
        loading={refreshing}
        title={refreshLabel}
        disabled={refreshDisabled}
        onClick={onRefresh}
      >
        <ArrowsClockwise aria-hidden />
      </Button>
    </div>
  );
}

export function LibraryNoMatches({ title, onClear }: { title: string; onClear: () => void }) {
  return (
    <EmptyState
      icon={<MagnifyingGlass size={24} />}
      title={title}
      action={
        <Button size="sm" variant="outline" type="button" onClick={onClear}>
          <Eraser data-icon="inline-start" aria-hidden />
          {t("common.clearFilters")}
        </Button>
      }
    />
  );
}
