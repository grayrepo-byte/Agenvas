import { useContext, useState } from "react";
import type {
  ComicDramaChapter,
  ComicDramaDocument,
  ComicDramaEpisode,
  DramaProduction,
} from "@/shared/api/comicDrama";
import { t } from "@/shared/i18n";
import { ArrowRight, BookOpen, CaretRight, Plus, SlidersHorizontal } from "@/shared/ui/icons";
import { ActivityIndicator } from "@/shared/ui/ActivityIndicator";
import { Button } from "@/shared/ui/primitives/button";
import { Input } from "@/shared/ui/primitives/input";
import { Textarea } from "@/shared/ui/primitives/textarea";
import { Select } from "@/shared/ui/Select";
import { NumberField, TextField } from "./ComicDramaControls";
import { episodeCode } from "./comicDramaDeliveryStatus";
import {
  MAX_CHAPTER_LENGTH,
  MAX_CHAPTER_COUNT,
  appendSceneLine,
  newChapter,
  newEpisode,
  newScene,
  replaceById,
  withLineKind,
  withScriptScenes,
  type DramaScene,
  type DramaUpdate,
} from "./comicDramaDraft";
import { ComicDramaReadOnly } from "./comicDramaReadOnly";
import { editableScriptRows, editActionRows } from "./comicDramaScriptImport";

type Write = (update: DramaUpdate) => void;
export type UpdateEpisode = (update: (episode: ComicDramaEpisode) => ComicDramaEpisode) => void;

/** Show only the creator's source and committed progress while the text task is in flight. */
export function PreparingText({
  flow,
  document,
  episode,
  queued,
}: {
  flow: DramaProduction;
  document: ComicDramaDocument;
  episode?: ComicDramaEpisode;
  queued: boolean;
}) {
  const outline = flow.stage === "OUTLINE";
  const board = flow.stage === "STORYBOARD";
  const scene = episode?.scenes[0];
  const planned = !queued && board && episode && flow.plannedShots;
  const count = episode
    ? Math.max(episode.scenes.length, Math.ceil(episode.targetSeconds / flow.settings.shotSeconds))
    : 0;
  const excerpt = outline
    ? document.chapters.find(item => item.text.trim())?.text
    : board
      ? scene?.action || scene?.lines[0]?.text || scene?.title
      : episode?.outline;
  const metadata = outline
    ? [
        t("drama.chapterCount", { count: document.chapters.length }),
        t("drama.epCount", { count: flow.settings.episodeCount }),
        t("drama.duration", { seconds: flow.settings.targetSeconds }),
      ]
    : episode
      ? [
          episodeCode(document.episodes.indexOf(episode) + 1),
          ...(board
            ? [
                t("drama.sceneCount", { count: episode.scenes.length }),
                t("drama.lineCount", {
                  count: episode.scenes.reduce((count, current) => count + current.lines.length, 0),
                }),
              ]
            : []),
          t("drama.duration", { seconds: episode.targetSeconds }),
        ]
      : [];
  return (
    <section className="drama-preparing" aria-live="polite">
      <ActivityIndicator variant="generation" illustrated animated={!queued} />
      <h2>
        {t(
          queued
            ? "drama.prepareQueued"
            : outline
              ? "drama.prepareOutline"
              : board
                ? "drama.prepareBoard"
                : "drama.prepareScript",
        )}
      </h2>
      {planned ? (
        <span className="drama-planned-shots">{t("drama.plannedShots", { done: planned, count })}</span>
      ) : null}
      <p>{t(!queued && flow.correcting ? "drama.correcting" : "drama.background")}</p>
      {excerpt?.trim() ? (
        <div className="drama-preparing-source">
          <div>
            <strong>{t(outline ? "drama.sourceExcerpt" : board ? "drama.scriptExcerpt" : "comicDrama.outline")}</strong>
            <span>{metadata.join(" · ")}</span>
          </div>
          <p>{Array.from(excerpt.trim().slice(0, 500)).slice(0, 240).join("")}</p>
        </div>
      ) : null}
    </section>
  );
}

export function Manuscript({ document, patch }: { document: ComicDramaDocument; patch: Write }) {
  const readOnly = useContext(ComicDramaReadOnly);
  const [chapterId, setChapterId] = useState<string>();
  const chapter = document.chapters.find(item => item.id === chapterId) ?? document.chapters[0];
  function change(values: Partial<Pick<ComicDramaChapter, "title" | "text">>) {
    patch(current => ({
      ...current,
      chapters: chapter
        ? replaceById(current.chapters, chapter.id, item => ({ ...item, ...values }))
        : [{ ...newChapter(t("drama.stageStory")), ...values }],
    }));
  }
  function addChapter() {
    const next = newChapter();
    patch(current => ({ ...current, chapters: [...current.chapters, next] }));
    setChapterId(next.id);
  }
  return (
    <div className="drama-writing-layout">
      <section className="drama-manuscript">
        <div className="drama-manuscript-heading">
          {document.chapters.length > 1 ? (
            <Select
              aria-label={t("drama.storyBody")}
              value={chapter?.id}
              onChange={event => setChapterId(event.target.value)}
            >
              {document.chapters.map((item, index) => (
                <option key={item.id} value={item.id}>
                  {index + 1}. {item.title}
                </option>
              ))}
            </Select>
          ) : (
            <BookOpen aria-hidden />
          )}
          <Input
            aria-label={t("drama.title")}
            value={chapter?.title ?? ""}
            placeholder={t("drama.title")}
            maxLength={240}
            readOnly={readOnly}
            onChange={event => change({ title: event.target.value })}
          />
          <Button
            variant="ghost"
            size="icon-sm"
            type="button"
            disabled={readOnly || document.chapters.length >= MAX_CHAPTER_COUNT}
            aria-label={t("comicDrama.newChapter")}
            title={t("comicDrama.newChapter")}
            onClick={addChapter}
          >
            <Plus aria-hidden />
          </Button>
        </div>
        <Textarea
          className="drama-story-page"
          variant="ghost"
          aria-label={t("drama.storyBody")}
          readOnly={readOnly}
          value={chapter?.text ?? ""}
          maxLength={MAX_CHAPTER_LENGTH}
          placeholder={t("drama.storyPlaceholder")}
          onChange={event => change({ text: event.target.value })}
        />
      </section>
      <aside className="drama-direction">
        <h3>
          <SlidersHorizontal aria-hidden />
          {t("drama.seriesDirection")}
        </h3>
        <TextField
          label={t("comicDrama.style")}
          multiline
          maxLength={2000}
          value={document.style}
          onChange={style => patch(current => ({ ...current, style }))}
        />
        <TextField
          label={t("comicDrama.narrativePreference")}
          multiline
          maxLength={2000}
          value={document.narrativePreference ?? ""}
          onChange={narrativePreference => patch(current => ({ ...current, narrativePreference }))}
        />
        <TextField
          label={t("comicDrama.narrationVoice")}
          maxLength={240}
          value={document.narrationVoice}
          onChange={narrationVoice => patch(current => ({ ...current, narrationVoice }))}
        />
      </aside>
    </div>
  );
}

export function EpisodeOutline({
  document,
  patch,
  duration,
  openScript,
}: {
  document: ComicDramaDocument;
  patch: Write;
  duration: number;
  openScript: (id: string) => void;
}) {
  const readOnly = useContext(ComicDramaReadOnly);
  return (
    <div className="drama-outlines">
      <details className="drama-continuity" open={document.continuity ? true : undefined}>
        <summary className="ui-focusable">
          <CaretRight aria-hidden />
          <strong>{t("drama.continuity")}</strong>
          <span>{t("drama.continuityTip")}</span>
        </summary>
        <Textarea
          value={document.continuity ?? ""}
          readOnly={readOnly}
          maxLength={2000}
          rows={3}
          aria-label={t("drama.continuity")}
          placeholder={t("drama.continuityPlaceholder")}
          onChange={event => {
            const continuity = event.target.value;
            patch(current => ({ ...current, continuity }));
          }}
        />
      </details>
      {document.episodes.map((episode, index) => {
        const update = (change: Partial<ComicDramaEpisode>) =>
          patch(current => ({
            ...current,
            episodes: replaceById(current.episodes, episode.id, item => ({ ...item, ...change })),
          }));
        return (
          <article className="drama-outline-row" key={episode.id} data-episode={episode.id}>
            <div className="drama-outline-id">
              <strong>{episodeCode(index + 1)}</strong>
              {episode.scenes.length ? (
                <Button size="xs" variant="ghost" onClick={() => openScript(episode.id)}>
                  {t("drama.stageScript")}
                  <ArrowRight aria-hidden />
                </Button>
              ) : null}
            </div>
            <div className="drama-outline-fields">
              <Input
                className="drama-inline-title"
                aria-label={t("drama.title")}
                value={episode.title}
                readOnly={readOnly}
                maxLength={240}
                onChange={event => update({ title: event.target.value })}
              />
              <Textarea
                aria-label={t("comicDrama.outline")}
                value={episode.outline}
                readOnly={readOnly}
                placeholder={t("comicDrama.outline")}
                maxLength={20000}
                rows={3}
                variant="ghost"
                onChange={event => update({ outline: event.target.value })}
              />
              <TextField
                label={t("comicDrama.handoff")}
                value={episode.handoff}
                multiline
                maxLength={20000}
                onChange={handoff => update({ handoff })}
              />
            </div>
            <NumberField
              label={t("comicDrama.targetSeconds")}
              value={episode.targetSeconds}
              min={1}
              max={3600}
              step={1}
              onChange={targetSeconds => update({ targetSeconds })}
            />
          </article>
        );
      })}
      {!readOnly && document.episodes.length < 100 ? (
        <Button
          className="drama-add"
          variant="outline"
          onClick={() =>
            patch(current => ({
              ...current,
              episodes: [
                ...current.episodes,
                { ...newEpisode(t("drama.episode", { number: current.episodes.length + 1 })), targetSeconds: duration },
              ],
            }))
          }
        >
          <Plus aria-hidden />
          {t("comicDrama.newEpisode")}
        </Button>
      ) : null}
    </div>
  );
}

export function Screenplay({ episode, update }: { episode: ComicDramaEpisode; update: UpdateEpisode }) {
  const readOnly = useContext(ComicDramaReadOnly);
  function patchScene(id: string, edit: (scene: DramaScene) => DramaScene) {
    update(current => withScriptScenes(current, replaceById(current.scenes, id, edit)));
  }
  return (
    <div className="drama-screenplay">
      {episode.scenes.map((scene, index) => (
        <article key={scene.id} className="drama-scene" data-scene={scene.id}>
          <div className="drama-scene-heading">
            <span>{t("drama.scene", { number: String(index + 1).padStart(2, "0") })}</span>
            <Input
              className="drama-inline-title"
              aria-label={t("drama.title")}
              maxLength={240}
              value={scene.title}
              readOnly={readOnly}
              onChange={event => patchScene(scene.id, current => ({ ...current, title: event.target.value }))}
            />
            <Input
              aria-label={t("comicDrama.location")}
              placeholder={t("comicDrama.location")}
              readOnly={readOnly}
              maxLength={240}
              value={scene.location}
              onChange={event => patchScene(scene.id, current => ({ ...current, location: event.target.value }))}
            />
            <Input
              aria-label={t("comicDrama.sceneTime")}
              placeholder={t("comicDrama.sceneTime")}
              readOnly={readOnly}
              maxLength={240}
              value={scene.time}
              onChange={event => patchScene(scene.id, current => ({ ...current, time: event.target.value }))}
            />
          </div>
          <div className="drama-script-lines">
            {editableScriptRows(scene).map(line => {
              if ("slot" in line)
                return (
                  <div key={`action-${line.slot}`} className="drama-script-beat">
                    <span aria-hidden>{t("drama.actionBeat")}</span>
                    <Textarea
                      className="drama-scene-action"
                      variant="ghost"
                      readOnly={readOnly}
                      maxLength={20_000 - scene.action.length + line.text.length}
                      rows={1}
                      aria-label={t("comicDrama.action")}
                      placeholder={t("comicDrama.action")}
                      value={line.text}
                      onChange={event => {
                        const value = event.target.value;
                        patchScene(scene.id, current => editActionRows(current, line.slot, value));
                      }}
                    />
                  </div>
                );
              const patchLine = (values: Partial<typeof line>) =>
                patchScene(scene.id, current => ({
                  ...current,
                  lines: replaceById(current.lines, line.id, item => ({ ...item, ...values })),
                }));
              return (
                <div
                  className="drama-script-line"
                  id={`comic-script-line-${line.id}`}
                  key={line.id}
                  data-kind={line.kind}
                >
                  <Select
                    aria-label={t("comicDrama.lineKind")}
                    value={line.kind}
                    disabled={readOnly}
                    density="compact"
                    variant="ghost"
                    onChange={event =>
                      patchLine(withLineKind(line, event.target.value === "DIALOGUE" ? "DIALOGUE" : "NARRATION"))
                    }
                  >
                    <option value="DIALOGUE">{t("comicDrama.dialogue")}</option>
                    <option value="NARRATION">{t("comicDrama.narration")}</option>
                  </Select>
                  {line.kind === "DIALOGUE" ? (
                    <Input
                      value={line.speaker}
                      placeholder={t("comicDrama.speaker")}
                      aria-label={t("comicDrama.speaker")}
                      maxLength={240}
                      readOnly={readOnly}
                      onChange={event => patchLine({ speaker: event.target.value })}
                    />
                  ) : null}
                  <Textarea
                    variant="ghost"
                    value={line.text}
                    rows={1}
                    aria-label={t("comicDrama.lineText")}
                    placeholder={t("comicDrama.lineText")}
                    readOnly={readOnly}
                    maxLength={20000}
                    onChange={event => patchLine({ text: event.target.value })}
                  />
                </div>
              );
            })}
          </div>
          {!readOnly ? (
            <Button
              variant="ghost"
              size="sm"
              disabled={scene.lines.length >= 200}
              onClick={() => patchScene(scene.id, appendSceneLine)}
            >
              <Plus aria-hidden />
              {t("comicDrama.newLine")}
            </Button>
          ) : null}
        </article>
      ))}
      {!readOnly ? (
        <Button
          className="drama-add"
          variant="outline"
          disabled={episode.scenes.length >= 200}
          onClick={() => update(current => withScriptScenes(current, [...current.scenes, newScene()]))}
        >
          <Plus aria-hidden />
          {t("comicDrama.newScene")}
        </Button>
      ) : null}
    </div>
  );
}
