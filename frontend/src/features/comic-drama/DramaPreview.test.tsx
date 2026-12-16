import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { DramaBoard } from "./DramaBoard";
import { newEpisode, newShot } from "./comicDramaDraft";
import { Visual } from "./DramaPreview";
import type { ResolveDramaResource } from "./ComicDramaScript";

const resolve: ResolveDramaResource = id =>
  id
    ? {
        versionId: id,
        title: "Departure",
        versionNo: 1,
        kind: "VIDEO",
        content: { sourceType: "UPLOAD", assetId: "file" },
      }
    : undefined;

it("uses archived video posters in lists and only loads full media in the selected player", () => {
  const props = { projectId: "series", versionId: "take", title: "Departure", resolve };
  const { container, rerender } = render(<Visual {...props} />);
  const url = "/api/v1/projects/series/assets/file";
  expect(container.querySelector("video")).toBeNull();
  expect(container.querySelector("img")).toHaveAttribute("src", url + "/thumbnail");
  expect(container.querySelector("img")).toHaveAttribute("loading", "lazy");
  rerender(<Visual {...props} controls />);
  expect(container.querySelector("video")).toHaveAttribute("poster", url + "/thumbnail");
  expect(container.querySelector("video")).toHaveAttribute("src", url + "/content");
  rerender(<Visual {...props} versionId={null} />);
  expect(container.querySelector("video,img")).toBeNull();
});

it("pauses the inline player on zoom and returns keyboard focus to the trigger on Escape", async () => {
  const user = userEvent.setup();
  const shot = { ...newShot(null), title: "渡口的灯", videoVersionId: "take" };
  const { container } = render(
    <DramaBoard
      projectId="series"
      episode={{ ...newEpisode(), shots: [shot] }}
      onShot={vi.fn()}
      resolve={resolve}
      update={vi.fn()}
      style=""
      narrationVoice=""
    />,
  );
  const player = container.querySelector("video");
  if (!player) throw new Error("The motion shot should be playable inline");
  const pause = vi.spyOn(player, "pause").mockImplementation(() => {});
  const trigger = screen.getByRole("button", { name: "放大画面" });
  trigger.focus();
  await user.keyboard(" ");
  expect(await screen.findByRole("dialog", { name: shot.title })).toBeVisible();
  expect(pause).toHaveBeenCalledOnce();
  await user.keyboard("{Escape}");
  await waitFor(() => expect(trigger).toHaveFocus());
  expect(screen.queryByRole("dialog")).toBeNull();
});
