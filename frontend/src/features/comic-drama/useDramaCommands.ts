import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import {
  controlDramaProduction,
  type ComicDramaWorkspace,
  type DramaControl,
  type DramaProduction,
  type DramaSettings,
  type DramaStage,
} from "@/shared/api/comicDrama";
import { createClientId } from "@/shared/lib/clientId";
import type { useDramaQuote } from "./DramaApproval";

type Command =
  | { action: "NEXT"; stage: DramaStage }
  | { action: "REWRITE"; stage: DramaStage; rewrite: NonNullable<DramaControl["rewrite"]> }
  | { action: "APPROVE"; batch: ReturnType<typeof useDramaQuote> }
  | { action: "PAUSE" | "RESUME" };

type SettingsDraft = { version: number; value: DramaSettings };

export function useDramaCommands({
  projectId,
  flow,
  saved,
  flush,
  follow,
}: {
  projectId: string;
  flow: DramaProduction;
  saved: ComicDramaWorkspace;
  flush: () => Promise<ComicDramaWorkspace>;
  follow: (reviewStage?: DramaStage, focus?: { episodeId: string; shotId: string }) => void;
}) {
  const client = useQueryClient();
  const [draft, setDraft] = useState<SettingsDraft>();
  const settings = draft?.version === flow.version ? draft.value : flow.settings;
  const changed = (Object.keys(flow.settings) as (keyof DramaSettings)[]).some(
    key => flow.settings[key] !== settings[key],
  );
  const intent = useRef<{ hash: string; key: string } | undefined>(undefined);
  const controls = useMutation({
    mutationFn: async (command: Command) => {
      // The screen stays read-only during this barrier. An autosave may itself have been based on
      // an older edit, so wait for it and then save only the remaining local draft before advancing.
      const snapshot = command.action === "NEXT" || command.action === "REWRITE" ? await flush() : saved;
      // Resolve a local recording before submitting any generation. An import failure leaves the
      // quote untouched. Server-side approval still verifies both versions and the entire batch.
      const initialMusicVersionId =
        command.action === "APPROVE" ? await command.batch.initialMusic.prepare() : undefined;
      const request: DramaControl = {
        action: command.action,
        expectedVersion: snapshot.version,
        expectedProductionVersion: flow.version,
        ...(command.action === "NEXT" ? { stage: command.stage, settings } : {}),
        ...(command.action === "REWRITE" ? { stage: command.stage, settings, rewrite: command.rewrite } : {}),
        ...(command.action === "APPROVE"
          ? { ...command.batch.request, quoteToken: command.batch.approvedToken, initialMusicVersionId }
          : {}),
      };
      const hash = JSON.stringify(request);
      if (intent.current?.hash !== hash) intent.current = { hash, key: createClientId() };
      return controlDramaProduction(projectId, request, intent.current.key);
    },
    onSuccess: (result, command) => {
      intent.current = undefined;
      setDraft(undefined);
      client.setQueryData<DramaProduction>(["comic-drama-production", projectId], previous =>
        previous && previous.version > result.version ? previous : result,
      );
      // A targeted retake returns to this exact shot after its progress view. A full batch
      // continues following the server, including approvals that cover multiple episodes.
      const single =
        command.action === "APPROVE" && settings.mode === "GUIDED" && result.mediaProgress.length === 1
          ? result.mediaProgress[0]
          : undefined;
      const target =
        single?.kind === "DUBBING"
          ? saved.document.episodes
              .find(ep => ep.id === single.episodeId)
              ?.shots.find(shot => shot.lineIds.includes(single.targetId))?.id
          : single?.targetId;
      if (single && target) follow("MEDIA", { episodeId: single.episodeId, shotId: target });
      else if (command.action === "REWRITE" && command.rewrite.shotId) follow("STORYBOARD");
      else follow(command.action === "NEXT" && settings.mode === "GUIDED" ? command.stage : undefined);
    },
    onSettled: () => {
      for (const key of ["comic-drama-production", "comic-drama", "comic-drama-series", "comic-drama-operations"]) {
        void client.invalidateQueries({ queryKey: [key, projectId] }, { cancelRefetch: false });
      }
      void client.invalidateQueries({ queryKey: ["drama-library"] });
      void client.invalidateQueries({ queryKey: ["drama-batch-quote", projectId] });
    },
  });
  return {
    settings,
    changed,
    controls,
    change: (value: DramaSettings) => setDraft({ version: flow.version, value }),
  };
}
