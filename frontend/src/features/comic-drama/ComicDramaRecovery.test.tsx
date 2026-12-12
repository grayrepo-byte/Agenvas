import { QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createQueryClient } from "@/app/queryClient";
import { server } from "@/test/server";
import { ComicDramaRecovery } from "./ComicDramaRecovery";
import { backupDraft, readBackups, removeBackup, type RecoveryCopy } from "./comicDramaBackup";
import { newEpisode, useComicDramaDrafts } from "./comicDramaDraft";

vi.mock("./comicDramaBackup", () => ({ backupDraft: vi.fn(), readBackups: vi.fn(), removeBackup: vi.fn() }));

const scope = "creator/series";
const saved = {
  version: 8,
  document: { style: "rain", narrationVoice: "", chapters: [], episodes: [newEpisode("桥")], references: [] },
};
const copy: RecoveryCopy = {
  id: "slot",
  scope,
  updated: 1234567,
  stamp: "first",
  baseVersion: 8,
  document: { ...saved.document, style: "sand" },
};
function open() {
  const onRecover = vi.fn();
  render(
    <QueryClientProvider client={createQueryClient()}>
      <ComicDramaRecovery scope={scope} projectId="series" saved={saved} busy={false} onRecover={onRecover} />
    </QueryClientProvider>,
  );
  return onRecover;
}
afterEach(() => {
  vi.resetAllMocks();
  useComicDramaDrafts.getState().discard(scope);
});
describe("local draft recovery", () => {
  it("checks the current branch again and never restores stale text from a second window", async () => {
    vi.mocked(readBackups)
      .mockResolvedValueOnce([copy])
      .mockResolvedValue([{ ...copy, stamp: "newer", document: { ...copy.document, style: "night" } }]);
    vi.mocked(backupDraft).mockResolvedValue();
    vi.mocked(removeBackup).mockResolvedValue(true);
    const onRecover = open();
    fireEvent.click(await screen.findByRole("button", { name: "恢复草稿" }));
    await screen.findByText(/其他窗口已更新/);
    expect(onRecover).not.toHaveBeenCalled();
    expect(removeBackup).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "恢复草稿" }));
    await waitFor(() => expect(onRecover).toHaveBeenCalledOnce());
    expect(useComicDramaDrafts.getState().drafts[scope]).toMatchObject({
      base: saved,
      manual: true,
      document: { style: "night" },
    });
    expect(backupDraft).toHaveBeenCalledWith(
      scope,
      expect.objectContaining({ slot: expect.not.stringMatching(/^slot$/) }),
    );
    expect(removeBackup).toHaveBeenCalledWith("slot", expect.objectContaining({ stamp: "newer" }));
  });
  it("reads the exact historical base and keeps the old backup if the replacement could not be written", async () => {
    const base = { version: 4, document: { ...saved.document, style: "day" } };
    server.use(http.get("/api/v1/projects/series/comic-drama/revisions/4", () => HttpResponse.json(base)));
    vi.mocked(readBackups).mockResolvedValue([{ ...copy, baseVersion: 4 }]);
    vi.mocked(backupDraft).mockRejectedValue(new Error("quota"));
    const onRecover = open();
    fireEvent.click(await screen.findByRole("button", { name: "恢复草稿" }));
    await screen.findByText("quota");
    expect(onRecover).toHaveBeenCalledOnce();
    expect(useComicDramaDrafts.getState().drafts[scope]).toMatchObject({ base, manual: true, document: copy.document });
    expect(removeBackup).not.toHaveBeenCalled();
  });
  it("discards only the displayed local stamp and never changes the server document", async () => {
    vi.mocked(readBackups).mockResolvedValue([copy]);
    vi.mocked(removeBackup).mockResolvedValue(true);
    const onRecover = open();
    fireEvent.click(await screen.findByRole("button", { name: "删除本机副本" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: "恢复草稿" })).not.toBeInTheDocument());
    expect(removeBackup).toHaveBeenCalledWith(copy.id, copy);
    expect(onRecover).not.toHaveBeenCalled();
    expect(backupDraft).not.toHaveBeenCalled();
  });
});
