import { useEffect, useState } from "react";
import poster from "@/assets/comic-drama/orbit.webp";
import trailer from "@/assets/comic-drama/orbit-trailer.mp4";
import { localeName, t, useLocale } from "@/shared/i18n";
import { encodeSubtitleFile } from "@/shared/media/subtitleExchange";
import { Dialog } from "@/shared/ui/Dialog";
import { ArrowRight } from "@/shared/ui/icons";
import { Button } from "@/shared/ui/primitives/button";

/** Watching the local example does not create a project or submit any generation task. */
export function DramaTrailer({ busy, open, close }: { busy: boolean; open: () => void; close: () => void }) {
  const language = useLocale();
  const [captions, setCaptions] = useState<string>();
  useEffect(() => {
    const lines = [
      t("comicDrama.exampleNarration"),
      t("comicDrama.exampleDialogue"),
      t("drama.sampleNarrationTwo"),
      t("drama.sampleDialogueTwo"),
    ];
    const cues = [420, 20420, 30420, 50420].map((startMs, index) => ({
      startMs,
      endMs: startMs + 4000,
      text: lines[index] ?? "",
    }));
    const vtt = encodeSubtitleFile(cues, 60_000, "VTT");
    const href = URL.createObjectURL(new Blob([vtt], { type: "text/vtt" }));
    setCaptions(href);
    return () => URL.revokeObjectURL(href);
  }, [language]);
  return (
    <Dialog
      className="drama-trailer"
      busy={busy}
      title={t("drama.sampleName")}
      description={t("drama.sampleMeta")}
      onSubmit={event => {
        event.preventDefault();
        open();
      }}
      onClose={close}
      footer={
        <>
          <span>{t("drama.sampleNotice")}</span>
          <Button type="submit" loading={busy}>
            {t("drama.editSample")}
            <ArrowRight aria-hidden />
          </Button>
        </>
      }
    >
      <video
        key={language}
        controls
        playsInline
        autoPlay
        poster={poster}
        src={trailer}
        aria-label={t("drama.sampleName")}
      >
        {captions ? (
          <track kind="captions" default srcLang={language} label={localeName(language)} src={captions} />
        ) : null}
      </video>
    </Dialog>
  );
}
