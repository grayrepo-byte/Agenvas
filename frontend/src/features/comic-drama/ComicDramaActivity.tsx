import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router";
import { listComicDramaOperations, type ComicDramaDocument, type ComicDramaOperation } from "@/shared/api/comicDrama";
import { t } from "@/shared/i18n";
import { Button } from "@/shared/ui/primitives/button";
import { Notice } from "@/shared/ui/PagePrimitives";
import { sourceScopeKey, type DramaSource } from "./comicDramaDraft";

const ACTIVE = new Set(["READY", "RUNNING", "SUBMITTING", "WAITING_PROVIDER"]);
const VIEWS = {
  ANALYSIS: "story",
  OUTLINE: "story",
  SCRIPT: "script",
  STORYBOARD: "shots",
  EXPORT: "edit",
  KEYFRAME: "shots",
  VIDEO: "shots",
  DUBBING: "shots",
} as const;

/** Keep a path back to running jobs in other views and to the particular source being analyzed. */
export function ComicDramaActivity({
  projectId,
  document,
  episodeId,
  view,
}: {
  projectId: string;
  document: ComicDramaDocument;
  episodeId?: string;
  view: string;
}) {
  const operations = useQuery({
    queryKey: ["comic-drama-operations", projectId, "activity"],
    queryFn: () => listComicDramaOperations(projectId, { activeOnly: true }),
    refetchInterval: query => (query.state.data?.some(item => ACTIVE.has(item.status)) ? 2_500 : false),
  });
  const running =
    operations.data?.filter(
      item =>
        ACTIVE.has(item.status) &&
        (item.kind === "ANALYSIS" ||
          (item.episodeId !== null && item.episodeId !== episodeId) ||
          VIEWS[item.kind] !== view),
    ) ?? [];
  if (!running.length) return null;
  const visible = [
    ...running.filter(item => item.kind === "ANALYSIS"),
    ...running.filter(item => item.kind !== "ANALYSIS"),
  ];
  return (
    <Notice title={t("comicDrama.activityTitle", { "0": running.length })}>
      <div className="flex flex-wrap gap-2">
        {visible.slice(0, 5).map(item => {
          const scope = analysisScope(item);
          return (
            <Button key={item.id} asChild size="sm" variant="ghost">
              <Link to={`?${destination(item, document, scope, episodeId)}`}>
                {scope ? (
                  t("comicDrama.analysisRange", { 0: scope.chapterVersion, 1: scope.start + 1, 2: scope.end })
                ) : (
                  <>
                    {document.episodes.find(episode => episode.id === item.episodeId)?.title ?? t("comicDrama.story")}
                    {" · "}
                    {t(
                      VIEWS[item.kind] === "edit"
                        ? "comicDrama.edit"
                        : VIEWS[item.kind] === "script"
                          ? "comicDrama.script"
                          : VIEWS[item.kind] === "shots"
                            ? "comicDrama.shots"
                            : "comicDrama.story",
                    )}
                  </>
                )}
              </Link>
            </Button>
          );
        })}
      </div>
    </Notice>
  );
}

function analysisScope(operation: ComicDramaOperation): DramaSource | undefined {
  const { kind, targetId, chapterVersion, rangeStart, rangeEnd } = operation;
  if (kind !== "ANALYSIS" || !targetId || !chapterVersion || rangeStart == null || rangeEnd == null) return undefined;
  return { chapterId: targetId, chapterVersion, start: rangeStart, end: rangeEnd };
}

function destination(
  operation: ComicDramaOperation,
  document: ComicDramaDocument,
  scope: DramaSource | undefined,
  currentEpisode: string | undefined,
) {
  const params = new URLSearchParams({ view: VIEWS[operation.kind] });
  if (scope) params.set("analysis", sourceScopeKey(scope));
  const episodeId = operation.episodeId ?? (scope ? currentEpisode : undefined);
  if (episodeId) params.set("episode", episodeId);
  if (!operation.targetId) return params;
  const episode = document.episodes.find(item => item.id === operation.episodeId);
  if (operation.kind === "KEYFRAME" || operation.kind === "VIDEO") params.set("shot", operation.targetId);
  if (operation.kind === "SCRIPT" || operation.kind === "STORYBOARD") {
    const scene = episode?.scenes.find(
      item => item.id === operation.targetId || item.lines.some(line => line.id === operation.targetId),
    );
    if (scene) params.set("scene", scene.id);
  }
  if (operation.kind === "DUBBING") {
    const shot = episode?.shots.find(item => item.lineIds.some(line => line === operation.targetId));
    if (shot) params.set("shot", shot.id);
  }
  return params;
}
