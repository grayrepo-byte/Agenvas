import { useState } from "react";
import type { ComicDramaEpisode, DramaStage } from "@/shared/api/comicDrama";
import { t } from "@/shared/i18n";
import { Dialog } from "@/shared/ui/Dialog";
import { ArrowClockwise } from "@/shared/ui/icons";
import { Notice } from "@/shared/ui/PagePrimitives";
import { Button } from "@/shared/ui/primitives/button";
import { Field, FieldLabel } from "@/shared/ui/primitives/field";
import { Textarea } from "@/shared/ui/primitives/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/shared/ui/primitives/toggle-group";
import type { ResolveDramaResource } from "./ComicDramaScript";
import { Visual } from "./DramaPreview";
import { DramaSettingsControls } from "./DramaSettingsControls";
import { STAGE_LABELS } from "./dramaStudio";
import type { useDramaCommands } from "./useDramaCommands";

export function DramaRewrite({
  stage,
  episode,
  projectId,
  shotId,
  resolve,
  disabled,
  command,
  mock,
}: {
  stage: DramaStage;
  episode: ComicDramaEpisode;
  projectId: string;
  shotId?: string;
  resolve: ResolveDramaResource;
  disabled: boolean;
  command: ReturnType<typeof useDramaCommands>;
  mock: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [instruction, setInstruction] = useState("");
  const [wholeEpisode, setWholeEpisode] = useState(false);
  const selected =
    stage === "STORYBOARD" ? (episode.shots.find(shot => shot.id === shotId) ?? episode.shots[0]) : undefined;
  const shot = selected && !(wholeEpisode && episode.scenes.length) ? selected : undefined;
  const required = !!shot && !instruction.trim();
  const still = shot?.imageVersionId;
  const { controls, settings, change } = command;
  const title = t("drama.rewriteStage", { stage: t(STAGE_LABELS[stage]) });
  return (
    <>
      <Button
        type="button"
        size="sm"
        variant="ghost"
        disabled={disabled}
        className="drama-rewrite"
        title={title}
        aria-label={title}
        onClick={() => {
          controls.reset();
          setWholeEpisode(false);
          setOpen(true);
        }}
      >
        <ArrowClockwise aria-hidden />
        <span>{t("drama.regenerate")}</span>
      </Button>
      {open ? (
        <Dialog
          title={title}
          className="drama-rewrite-dialog"
          compact
          busy={controls.isPending}
          onClose={() => setOpen(false)}
          description={
            shot
              ? t("drama.rewriteFocus")
              : stage === "OUTLINE"
                ? t("drama.rewriteStory")
                : t(stage === "SCRIPT" ? "drama.rewriteScript" : "drama.rewriteBoard", { title: episode.title })
          }
          onSubmit={event => {
            event.preventDefault();
            if (disabled || required || controls.isPending) return;
            controls.mutate(
              {
                action: "REWRITE",
                stage,
                rewrite: {
                  episodeId: stage === "OUTLINE" ? undefined : episode.id,
                  shotId: shot?.id,
                  instruction: instruction.trim(),
                },
              },
              {
                onSuccess: () => {
                  setOpen(false);
                  setInstruction("");
                },
              },
            );
          }}
          footer={
            <>
              <Button type="button" variant="outline" onClick={() => setOpen(false)} disabled={controls.isPending}>
                {t("common.cancel")}
              </Button>
              <Button type="submit" disabled={disabled || required} loading={controls.isPending}>
                {t(shot ? "drama.rewriteOneAction" : "drama.regenerate")}
              </Button>
            </>
          }
        >
          {selected && episode.scenes.length ? (
            <ToggleGroup
              className="drama-rewrite-scope"
              type="single"
              variant="outline"
              value={wholeEpisode ? "episode" : "shot"}
              aria-label={t("drama.rewriteScope")}
              disabled={controls.isPending}
              onValueChange={value => {
                if (value) setWholeEpisode(value === "episode");
              }}
            >
              <ToggleGroupItem value="shot">
                {t("drama.rewriteOne", { number: String(episode.shots.indexOf(selected) + 1).padStart(2, "0") })}
              </ToggleGroupItem>
              <ToggleGroupItem value="episode">{t("drama.rewriteWhole")}</ToggleGroupItem>
            </ToggleGroup>
          ) : null}
          {shot ? (
            <div className="drama-rewrite-target">
              {still ? <Visual title={shot.title} versionId={still} projectId={projectId} resolve={resolve} /> : null}
              <div>
                <strong>{shot.title || t("comicDrama.shot")}</strong>
                {shot.description ? <p>{shot.description}</p> : null}
              </div>
            </div>
          ) : null}
          {stage === "OUTLINE" ? (
            <DramaSettingsControls value={settings} change={change} disabled={disabled} summary />
          ) : null}
          <Field>
            <FieldLabel htmlFor="drama-rewrite-brief">
              {t(shot ? "drama.rewriteOneBrief" : "drama.rewriteBrief")}
            </FieldLabel>
            <Textarea
              id="drama-rewrite-brief"
              required={!!shot}
              disabled={controls.isPending}
              value={instruction}
              onChange={event => setInstruction(event.target.value)}
              rows={3}
              maxLength={360}
              placeholder={t(shot ? "drama.rewriteOneExample" : "drama.rewriteExample")}
            />
          </Field>
          <p className="ui-muted">{t("drama.rewriteSafe")}</p>
          {shot ? (
            <p className="ui-muted">{t("drama.rewriteOfflineShot")}</p>
          ) : mock ? (
            <Notice>{t("drama.rewriteOffline")}</Notice>
          ) : null}
          {controls.error ? <Notice tone="danger">{controls.error.message}</Notice> : null}
        </Dialog>
      ) : null}
    </>
  );
}
