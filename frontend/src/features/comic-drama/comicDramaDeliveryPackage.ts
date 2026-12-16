import { makeZip } from "client-zip";
import { assetContentUrl, assetThumbnailUrl } from "@/shared/api/client";
import type { ComicDramaDocument, ComicDramaEpisode } from "@/shared/api/comicDrama";
import { t } from "@/shared/i18n";
import { costReportCsv, csvCell, loadDramaCosts } from "./comicDramaCosts";
import { deliveryStem, episodeCode, readDeliveryArchive, type DeliveryEntry } from "./comicDramaDeliveryStatus";
import { orderedScriptRows } from "./comicDramaScriptImport";

type SeasonRequest = {
  projectId: string;
  projectName?: string;
  document: ComicDramaDocument;
  entries: Map<string, DeliveryEntry>;
  signal: AbortSignal;
  onProgress: (code: string) => void;
};

type ZipPart = { name: string; input: string | Response };

function projectFilename(name?: string) {
  const title = Array.from(name ?? "")
    .slice(0, 48)
    .join("")
    .replace(/[\p{Cc}\p{Cf}\\/:*?"<>|]/gu, "_")
    .trim()
    .replace(/^\.+|[. ]+$/gu, "");
  return !title || /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/iu.test(title) ? "Agenvas" : title;
}

function scriptText(episode: ComicDramaEpisode) {
  const lines = [episode.title];
  episode.scenes.forEach((scene, index) => {
    lines.push(
      "",
      [`${index + 1}. ${scene.title}`, scene.location, scene.time, scene.weather].filter(Boolean).join(" · "),
    );
    for (const row of orderedScriptRows(scene)) {
      if (typeof row === "string") lines.push(row);
      else
        lines.push(
          `${row.speaker || t(row.kind === "NARRATION" ? "comicDrama.narration" : "comicDrama.dialogue")} · ${row.text}`,
        );
    }
  });
  return lines.join("\n") + "\n";
}

// Quote every CSV field. Spreadsheets also interpret formulas inside quotes.
function csv(rows: (string | number)[][]) {
  return "\uFEFF" + rows.map(row => row.map(csvCell).join(",")).join("\r\n") + "\r\n";
}

function storyboard(episode: ComicDramaEpisode) {
  const scenes = new Map(episode.scenes.map(scene => [scene.id, scene.title]));
  const lines = new Map(episode.scenes.flatMap(scene => scene.lines.map(line => [line.id, line] as const)));
  const clips = new Map(episode.edit?.clips.map((clip, index) => [clip.shotId, { clip, index }] as const));
  return csv([
    [
      t("comicDrama.shot"),
      t("comicDrama.scene"),
      t("storyboard.field.title"),
      t("comicDrama.shotDescription"),
      t("comicDrama.framing"),
      t("comicDrama.lines"),
      t("comicDrama.seasonClipNumber"),
      t("comicDrama.clipStart"),
      t("drama.clipSpeed"),
      t("comicDrama.durationMs"),
    ],
    ...episode.shots.map((shot, index) => {
      const edit = clips.get(shot.id);
      return [
        index + 1,
        (shot.sceneId && scenes.get(shot.sceneId)) || "",
        shot.title,
        shot.description,
        shot.framing,
        shot.lineIds
          .flatMap(id => {
            const line = lines.get(id);
            return line ? [[line.speaker, line.text].filter(Boolean).join(" · ")] : [];
          })
          .join("\n"),
        edit ? edit.index + 1 : "",
        edit?.clip.startMs ?? "",
        edit ? (edit.clip.speed ?? 1) : "",
        edit?.clip.durationMs ?? shot.durationMs,
      ];
    }),
  ]);
}

async function media(url: string, type: string, signal: AbortSignal) {
  const response = await fetch(url, { credentials: "same-origin", redirect: "error", signal });
  if (
    response.status !== 200 ||
    !response.body ||
    response.headers.get("Content-Type")?.split(";")[0] !== type ||
    response.headers.get("Content-Length") === "0"
  ) {
    // A proxy or service worker may still be reading a copy of this body.
    void response.body?.cancel().catch(() => undefined);
    throw new Error(t("comicDrama.seasonAssetFailed"));
  }
  return response;
}

/** Keep file paths independent of creative text. Each item's video, cover and
 * subtitle track come from the same immutable operation, including after a rename. */
async function* seasonFiles(
  request: SeasonRequest,
  root: string,
  costs: string,
  silent: string[],
): AsyncGenerator<ZipPart> {
  const { projectId, document, signal, entries, onProgress } = request;
  const manifest: string[][] = [
    [t("comicDrama.episodes"), t("storyboard.field.title"), t("comicDrama.seasonFile"), "SRT"],
  ];
  for (const [index, episode] of document.episodes.entries()) {
    signal.throwIfAborted();
    const entry = entries.get(episode.id);
    if (entry?.state !== "CURRENT") continue;
    const code = episodeCode(index + 1);
    onProgress(code);
    const { taskId, resultVersionId, resultAssetId, basisVersion } = entry.operation;
    const archive = await readDeliveryArchive(projectId, taskId, resultVersionId, resultAssetId, signal);
    const stem = deliveryStem(index + 1, basisVersion, archive.resolution);
    const folder = `${root}/${code}`;
    yield {
      name: `${folder}/${stem}.mp4`,
      input: await media(assetContentUrl(projectId, resultAssetId), "video/mp4", signal),
    };
    signal.throwIfAborted();
    if (archive.srt) yield { name: `${folder}/${stem}.srt`, input: archive.srt };
    else silent.push(code);
    yield {
      name: `${folder}/cover.png`,
      input: await media(assetThumbnailUrl(projectId, resultAssetId), "image/png", signal),
    };
    signal.throwIfAborted();
    yield { name: `${root}/${t("comicDrama.script")}/${code}.txt`, input: scriptText(episode) };
    yield { name: `${root}/${t("comicDrama.seasonStoryboard")}/${code}.csv`, input: storyboard(episode) };
    manifest.push([
      code,
      episode.title,
      `${stem}.mp4`,
      archive.srt ? `${stem}.srt` : t("comicDrama.noArchivedCaptions"),
    ]);
  }
  signal.throwIfAborted();
  yield { name: `${root}/${t("comicDrama.seasonManifest")}.csv`, input: csv(manifest) };
  yield { name: `${root}/${t("comicDrama.seasonCosts")}.csv`, input: costs };
}

type SaveWindow = Window & {
  showSaveFilePicker?: (options: { suggestedName: string }) => Promise<FileSystemFileHandle>;
};

/** Prefer a direct ZIP64 stream to disk. Browsers without a picker can still
 * use their normal Blob download. A canceled or failed archive is never published. */
export async function downloadSeason(request: SeasonRequest) {
  const { document: script, projectId, entries, signal } = request;
  const ready = script.episodes.filter(episode => entries.get(episode.id)?.state === "CURRENT");
  if (!ready.length) throw new Error(t("comicDrama.seasonEmpty"));
  const root = projectFilename(request.projectName);
  const name = ready.length === script.episodes.length ? `${root}.zip` : `${root}_partial.zip`;
  signal.throwIfAborted();
  const file = await (window as SaveWindow).showSaveFilePicker?.({ suggestedName: name });
  signal.throwIfAborted();
  const costs = costReportCsv(await loadDramaCosts(projectId, script, signal));
  signal.throwIfAborted();
  const silent: string[] = [];
  const files = seasonFiles(request, root, costs, silent);
  if (file) {
    const writer = await file.createWritable();
    await makeZip(files).pipeTo(writer, { signal });
  } else {
    const blob = await new Response(makeZip(files), { headers: { "Content-Type": "application/zip" } }).blob();
    signal.throwIfAborted();
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = name;
    document.body.append(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 0);
  }
  return silent;
}
