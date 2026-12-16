import type { ComicDramaChapter, ComicDramaChapterProgress } from "@/shared/api/comicDrama";
import { t, type MessageKey } from "@/shared/i18n";
import { StatusBadge } from "@/shared/ui/PagePrimitives";
import { chapterDraftVersion } from "./comicDramaDraft";

export type ChapterProgressById = ReadonlyMap<string, ComicDramaChapterProgress>;

const STATUS_LABELS = {
  EMPTY: "comicDrama.chapterProgressEmpty",
  UNANALYZED: "comicDrama.chapterProgressUnanalyzed",
  PARTIAL: "comicDrama.aiChapterProgress",
  IN_PROGRESS: "comicDrama.chapterProgressRunning",
  FAILED: "comicDrama.chapterProgressFailed",
  COMPLETE: "comicDrama.chapterProgressComplete",
} as const satisfies Record<ComicDramaChapterProgress["status"], MessageKey>;

export function ComicDramaChapterProgressBadge({
  chapter,
  savedChapter,
  progress,
}: {
  chapter: ComicDramaChapter;
  savedChapter?: ComicDramaChapter;
  progress?: ComicDramaChapterProgress;
}) {
  if (
    !savedChapter ||
    chapter.version !== savedChapter.version ||
    chapterDraftVersion(chapter, savedChapter) !== savedChapter.version
  )
    return <StatusBadge>{t("comicDrama.chapterProgressUnsaved")}</StatusBadge>;
  if (!progress || progress.chapterVersion !== savedChapter.version) return null;
  const tone = progress.status === "COMPLETE" ? "success" : progress.status === "FAILED" ? "danger" : "neutral";
  return (
    <StatusBadge tone={tone}>
      {t(STATUS_LABELS[progress.status], { 0: progress.coveredUnits, 1: progress.totalUnits })}
    </StatusBadge>
  );
}
