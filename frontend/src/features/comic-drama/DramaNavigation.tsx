import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router";
import {
  renameDramaSeries,
  type ComicDramaDocument,
  type ComicDramaEpisode,
  type DramaProduction,
  type DramaSeries,
} from "@/shared/api/comicDrama";
import { t } from "@/shared/i18n";
import { BrandLogo } from "@/shared/ui/BrandLogo";
import { ActivityIndicator } from "@/shared/ui/ActivityIndicator";
import { Dialog } from "@/shared/ui/Dialog";
import {
  ArrowLeft,
  CaretRight,
  Check,
  CheckCircle,
  ClockCounterClockwise,
  Cube,
  FloppyDisk,
  PencilSimple,
  Stack,
} from "@/shared/ui/icons";
import { Notice } from "@/shared/ui/PagePrimitives";
import { Select } from "@/shared/ui/Select";
import { Button } from "@/shared/ui/primitives/button";
import { Input } from "@/shared/ui/primitives/input";
import { Field, FieldLabel } from "@/shared/ui/primitives/field";
import { TabsList, TabsTrigger } from "@/shared/ui/primitives/tabs";
import { DRAMA_AUTOSAVE_MS } from "./ComicDramaRecovery";
import { episodeCode } from "./comicDramaDeliveryStatus";
import type { ResolveDramaResource } from "./ComicDramaScript";
import { Visual } from "./DramaPreview";
import { episodeCover } from "./dramaResources";
import { filmTime } from "./filmChapters";
import { STAGE_VIEWS, type Section } from "./dramaFlow";
import { stageReadiness } from "./dramaReadiness";
import { STAGE_LABELS, STAGES } from "./dramaStudio";

function Name({ series, disabled }: { series: DramaSeries; disabled: boolean }) {
  const [name, setName] = useState<string>();
  const client = useQueryClient();
  const rename = useMutation({
    mutationFn: () => renameDramaSeries(series.id, { expectedVersion: series.version, name: name?.trim() ?? "" }),
    onSuccess: updated => {
      client.setQueryData(["comic-drama-series", series.id], updated);
      void client.invalidateQueries({ queryKey: ["drama-library"] });
      setName(undefined);
    },
    onError: () => void client.invalidateQueries({ queryKey: ["comic-drama-series", series.id] }),
  });
  return (
    <>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="drama-series-title"
        disabled={disabled}
        title={series.name}
        onClick={() => {
          setName(series.name);
          rename.reset();
        }}
      >
        <span>{series.name}</span>
        {!disabled ? <PencilSimple aria-label={t("drama.rename")} /> : null}
      </Button>
      {name !== undefined ? (
        <Dialog
          compact
          title={t("drama.rename")}
          onClose={() => setName(undefined)}
          onSubmit={event => {
            event.preventDefault();
            if (!rename.isPending && name.trim()) rename.mutate();
          }}
          busy={rename.isPending}
          footer={
            <Button type="submit" disabled={!name.trim()} loading={rename.isPending}>
              {t("drama.save")}
            </Button>
          }
        >
          <Field>
            <FieldLabel htmlFor="drama-title">{t("drama.name")}</FieldLabel>
            <Input
              id="drama-title"
              autoFocus
              value={name}
              maxLength={120}
              required
              onChange={event => setName(event.target.value)}
            />
          </Field>
          {rename.error ? <Notice tone="danger">{rename.error.message}</Notice> : null}
        </Dialog>
      ) : null}
    </>
  );
}

export function EditorBar({
  series,
  archived,
  dirty,
  disabled,
  saving,
  autoSave,
  save,
  history,
  progress,
  references,
  active,
  mock,
  sample,
}: {
  series: DramaSeries;
  archived: boolean;
  dirty: boolean;
  disabled: boolean;
  saving: boolean;
  autoSave: boolean;
  save: () => void;
  history: () => void;
  progress?: () => void;
  references: () => void;
  active: boolean;
  mock: boolean;
  sample: boolean;
}) {
  const SaveIcon = dirty ? PencilSimple : CheckCircle;
  const status = saving ? t("comicDrama.saving") : dirty ? t("common.unsavedChanges") : t("common.saved");
  return (
    <header className="drama-editor-bar">
      <Button variant="ghost" size="sm" className="drama-back" asChild>
        <Link to="/drama-studio" aria-label={t("drama.back")} title={t("drama.back")}>
          <ArrowLeft aria-hidden />
          <BrandLogo decorative variant="square" />
          <span>{t("comicDrama.menu")}</span>
        </Link>
      </Button>
      <CaretRight className="drama-bar-divider" aria-hidden />
      <Name series={series} disabled={archived} />
      {mock || sample ? (
        <span className="drama-demo-label" title={t(sample ? "drama.sampleNotice" : "drama.mockMore")}>
          <span>{t(sample ? "drama.sample" : "drama.mock")}</span>
          <span>{t(sample ? "drama.sampleShort" : "drama.mockShort")}</span>
        </span>
      ) : null}
      <div className="drama-bar-actions">
        {!archived ? (
          <span
            className="comic-drama-save-state"
            role="status"
            title={autoSave ? t("comicDrama.autosaveHint", { 0: DRAMA_AUTOSAVE_MS / 1000 }) : status}
          >
            {saving ? <ActivityIndicator /> : <SaveIcon aria-hidden size={16} />}
            <span>{status}</span>
          </span>
        ) : null}
        {dirty ? (
          <Button
            size="icon-sm"
            type="button"
            variant="outline"
            title={t("comicDrama.save")}
            aria-label={t("comicDrama.save")}
            disabled={disabled || saving}
            onClick={save}
          >
            <FloppyDisk aria-hidden />
          </Button>
        ) : null}
        <Button
          variant="ghost"
          size="icon-sm"
          type="button"
          title={t("comicDrama.revisions")}
          aria-label={t("comicDrama.revisions")}
          onClick={history}
        >
          <ClockCounterClockwise aria-hidden />
        </Button>
        <Button
          variant="ghost"
          size="sm"
          type="button"
          aria-label={t("comicDrama.references")}
          title={t("comicDrama.references")}
          aria-pressed={active}
          onClick={references}
        >
          <Cube aria-hidden />
          <span>{t("comicDrama.references")}</span>
        </Button>
        {progress ? (
          <Button
            variant="outline"
            size="sm"
            type="button"
            onClick={progress}
            aria-label={t("comicDrama.progress")}
            title={t("comicDrama.progress")}
          >
            <Stack aria-hidden />
            <span>{t("comicDrama.progress")}</span>
          </Button>
        ) : null}
      </div>
    </header>
  );
}

export function Steps({
  section,
  flow,
  doc,
  originalAudio,
  delivered,
}: {
  originalAudio: boolean;
  delivered: boolean;
  section: Section;
  flow: DramaProduction;
  doc: ComicDramaDocument;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const rail = ref.current;
    if (!rail) return;
    const center = () => {
      const selected = rail.querySelector<HTMLElement>("[data-state=active]");
      if (!selected || rail.scrollWidth <= rail.clientWidth) return;
      const item = selected.getBoundingClientRect();
      const strip = rail.getBoundingClientRect();
      rail.scrollLeft += item.left - strip.left + (item.width - strip.width) / 2;
    };
    center();
    const observer = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(center);
    observer?.observe(rail);
    return () => observer?.disconnect();
  }, [section]);
  const ready = useMemo(() => stageReadiness(doc, originalAudio, delivered), [doc, originalAudio, delivered]);
  return (
    <div className="drama-step-rail" ref={ref}>
      <TabsList variant="line" aria-label={t("drama.steps")}>
        {STAGES.map((stage, index) => {
          const running = flow.stage === stage && flow.status === "RUNNING";
          return (
            <TabsTrigger
              key={stage}
              value={STAGE_VIEWS[stage]}
              aria-label={t(STAGE_LABELS[stage])}
              data-ready={ready[stage]}
              data-running={running}
            >
              <span aria-hidden>
                {running ? (
                  <ActivityIndicator />
                ) : ready[stage] && section !== STAGE_VIEWS[stage] ? (
                  <Check weight="bold" aria-hidden />
                ) : (
                  index + 1
                )}
              </span>
              {t(STAGE_LABELS[stage])}
            </TabsTrigger>
          );
        })}
      </TabsList>
    </div>
  );
}

export function EpisodeRail({
  projectId,
  list,
  current,
  select,
  resolve,
  flow,
  activeId,
}: {
  projectId: string;
  list: ComicDramaEpisode[];
  current: ComicDramaEpisode;
  select: (episode: string) => void;
  resolve: ResolveDramaResource;
  flow: DramaProduction;
  activeId?: string;
}) {
  const rail = useRef<HTMLElement>(null);
  const [search, setSearch] = useState("");
  const filtering = list.length > 10;
  const term = filtering ? search.trim().toLocaleLowerCase() : "";
  const results = list
    .map((ep, index) => ({ ep, index }))
    .filter(
      ({ ep, index }) =>
        !term ||
        (Number(term) > 0 && Number(term) === index + 1) ||
        episodeCode(index + 1)
          .toLocaleLowerCase()
          .includes(term) ||
        ep.title.toLocaleLowerCase().includes(term),
    );
  useEffect(() => {
    const strip = rail.current;
    const item = strip?.querySelector<HTMLElement>('button[aria-pressed="true"]');
    if (!strip || !item || !item.offsetHeight || strip.scrollHeight <= strip.clientHeight) return;
    const bounds = strip.getBoundingClientRect();
    const selected = item.getBoundingClientRect();
    if (selected.bottom > bounds.bottom) strip.scrollTop += selected.bottom - bounds.bottom + 8;
    else if (selected.top < bounds.top) strip.scrollTop -= bounds.top - selected.top + 8;
  }, [current.id, term]);
  return (
    <aside className="drama-episodes" ref={rail}>
      <div className="drama-episode-heading">
        <h2>{t("comicDrama.episodes")}</h2>
        <span>{list.length}</span>
      </div>
      <Select aria-label={t("comicDrama.episodes")} value={current.id} onChange={event => select(event.target.value)}>
        {list.map((item, index) => (
          <option key={item.id} value={item.id}>
            {index + 1}. {item.title}
          </option>
        ))}
      </Select>
      {filtering ? (
        <div className="drama-episode-filter">
          <Input
            type="search"
            aria-label={t("drama.episodeFilter")}
            placeholder={t("drama.episodeFilter")}
            value={search}
            onChange={event => setSearch(event.target.value)}
          />
        </div>
      ) : null}
      <ol>
        {!results.length ? (
          <li className="ui-muted" role="status">
            {t("drama.episodeNotFound")}
          </li>
        ) : null}
        {results.map(({ ep, index }) => {
          const cover = episodeCover(ep);
          return (
            <li key={ep.id}>
              <Button
                variant="ghost"
                type="button"
                size="content"
                aria-pressed={ep.id === current.id}
                onClick={() => {
                  setSearch("");
                  select(ep.id);
                }}
              >
                {cover ? (
                  <span className="drama-episode-cover">
                    <Visual title={ep.title} versionId={cover} projectId={projectId} resolve={resolve} />
                  </span>
                ) : null}
                <span className="drama-episode-info" data-draft={!cover}>
                  <span>{episodeCode(index + 1)}</span>
                  <strong title={ep.title}>{ep.title}</strong>
                  {!cover ? <time>{filmTime(ep.targetSeconds * 1000)}</time> : null}
                  <span>
                    {flow.status === "RUNNING" && (activeId ?? flow.episodeId) === ep.id
                      ? t("drama.running")
                      : ep.shots.length
                        ? t("drama.episodeDetails", { count: ep.shots.length })
                        : t(ep.scenes.length ? "drama.pendingShots" : "drama.pendingScript")}
                  </span>
                </span>
              </Button>
            </li>
          );
        })}
      </ol>
    </aside>
  );
}
