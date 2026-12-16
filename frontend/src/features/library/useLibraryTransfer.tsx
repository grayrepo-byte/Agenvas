import { createClientId } from "../../shared/lib/clientId";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef } from "react";
import {
  HTTP_STATUS,
  ApiError,
  getLibraryCommand,
  retryLibraryCommand,
  type LibraryCommand,
} from "../../shared/api/client";
import { t, useLocale } from "../../shared/i18n";
import { LoadingState } from "../../shared/ui/LoadingState";
import { Button } from "../../shared/ui/primitives/button";

const POLL_INTERVAL_MS = 1000;
const REQUEST_TIMEOUT_STATUS = 408;
/** A lost HTTP response replays the fixed payload and key, never a fresh copy operation. */
export function useLibraryTransfer<T extends object>(
  submit: (input: T & { commandKey: string }) => Promise<LibraryCommand>,
) {
  const intent = useRef<(T & { commandKey: string }) | null>(null);
  const client = useQueryClient();
  const send = useMutation({
    mutationFn: (input: T) => {
      intent.current ??= { ...input, commandKey: createClientId() };
      return submit(intent.current);
    },
    onError: error => {
      if (
        error instanceof ApiError &&
        error.status < HTTP_STATUS.INTERNAL_SERVER_ERROR &&
        error.status !== REQUEST_TIMEOUT_STATUS
      )
        intent.current = null;
    },
  });
  const id = send.data?.id;
  const command = useQuery({
    queryKey: ["library-command", id],
    queryFn: () => getLibraryCommand(id!),
    enabled: Boolean(id),
    initialData: send.data,
    retry: false,
    staleTime: 0,
    refetchInterval: query =>
      query.state.data?.status === "SUCCEEDED" || query.state.data?.status === "FAILED" ? false : POLL_INTERVAL_MS,
  });
  const retry = useMutation({
    mutationFn: (commandId: string) => retryLibraryCommand(commandId),
    onSuccess: async (saved, commandId) => {
      const key = ["library-command", commandId] as const;
      const known = client.getQueryData<LibraryCommand>(key);
      await client.cancelQueries({ queryKey: key, exact: true });
      // FAILED may legitimately retry as ACCEPTED. Only SUCCEEDED is immutable;
      // a delayed acceptance must not undo a success already observed by polling.
      client.setQueryData<LibraryCommand>(key, current =>
        current?.status === "SUCCEEDED" ? current : known?.status === "SUCCEEDED" ? known : saved,
      );
    },
  });
  const working =
    send.isPending || retry.isPending || command.data?.status === "ACCEPTED" || command.data?.status === "ARCHIVING";
  return {
    start: send.mutate,
    working,
    frozen: Boolean(intent.current),
    data: command.data,
    error: send.error ?? command.error ?? retry.error,
    retry: () => {
      if (id && command.data?.status === "FAILED" && !send.error && !command.error && !retry.error) retry.mutate(id);
      // After a lost retry acknowledgement, verify the durable command first. Repeating
      // the retry POST against stale FAILED data can only conflict with accepted work.
      else
        void command.refetch().then(result => {
          if (result.isSuccess) retry.reset();
        });
    },
    retrying: retry.isPending || command.isFetching,
    resubmit: intent.current
      ? () => {
          if (intent.current) send.mutate(intent.current);
        }
      : undefined,
    reset: () => {
      intent.current = null;
      send.reset();
      retry.reset();
    },
  };
}
export function TransferState({
  transfer,
  success,
}: {
  transfer: {
    working: boolean;
    data?: LibraryCommand;
    error: Error | null;
    retry: () => void;
    retrying: boolean;
    resubmit?: () => void;
  };
  success?: string;
}) {
  useLocale();
  if (transfer.error)
    return (
      <div role="alert">
        {t("common.inputPreserved", { "0": transfer.error.message })}
        {transfer.data ? (
          <Button variant="ghost" type="button" disabled={transfer.retrying} onClick={transfer.retry}>
            {t("library.transfer.verifyResult")}
          </Button>
        ) : transfer.resubmit ? (
          <Button variant="ghost" type="button" disabled={transfer.working} onClick={transfer.resubmit}>
            {t("library.transfer.retryCommand")}
          </Button>
        ) : null}
      </div>
    );
  if (transfer.data?.status === "FAILED")
    return (
      <div role="alert">
        {transfer.data.errorDetail}
        {[
          "VERSION_CONFLICT",
          "PROVIDER_UNSUPPORTED_INPUT",
          "VALIDATION_ERROR",
          "LIBRARY_REFERENCE_INVALID",
          "ARTIFACT_ORIGIN_INVALID",
        ].includes(transfer.data.errorCode ?? "") ? (
          <p>{t("library.transfer.staleDraftHint")}</p>
        ) : (
          <Button variant="ghost" type="button" disabled={transfer.retrying} onClick={transfer.retry}>
            {t("library.transfer.retryTransfer")}
          </Button>
        )}
      </div>
    );
  if (transfer.data?.status === "SUCCEEDED") return <p role="status">{success ?? t("common.succeeded")}</p>;
  return transfer.working ? <LoadingState compact label={t("library.transfer.transferring")} /> : null;
}
