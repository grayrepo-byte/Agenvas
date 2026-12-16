import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import type { ComicDramaDocument } from "@/shared/api/comicDrama";
import { newEpisode } from "./comicDramaDraft";
import { useBatchView } from "./DramaBatchView";

const episodes = [newEpisode("发车"), newEpisode("离站")];
const series: ComicDramaDocument = { style: "", narrationVoice: "", chapters: [], references: [], episodes };
function Inspector({ firstDone = false, live = true }: { firstDone?: boolean; live?: boolean }) {
  const { picker, visible } = useBatchView(
    series,
    episodes.map((ep, i) => ({
      episodeId: ep.id,
      operationId: ep.id,
      title: ep.title,
      resultVersionId: i === 0 && firstDone ? "finished" : null,
    })),
    live,
  );
  return (
    <>
      {picker}
      <output>{visible.map(item => item.title).join(",")}</output>
    </>
  );
}

describe("episode inspection during a batch", () => {
  it("inspects a whole two-hour order in bounded groups without changing the approved count", async () => {
    const user = userEvent.setup();
    function Season({ size }: { size: number }) {
      const document = {
        ...series,
        episodes: Array.from({ length: 24 }, (_, i) => ({ ...newEpisode("第" + (i + 1) + "集"), id: "e" + i })),
      };
      const items = Array.from({ length: size }, (_, index) => ({
        episodeId: "e" + Math.floor(index / 61),
        number: index + 1,
      }));
      const { picker, visible } = useBatchView(document, items, false);
      return (
        <>
          {picker}
          <output>
            {visible[0]?.number}~{visible.at(-1)?.number}
          </output>
        </>
      );
    }
    const { rerender } = render(<Season size={1464} />);
    expect(screen.getByRole("status")).toHaveTextContent("1~48");
    expect(screen.getByRole("button", { name: "上一组任务" })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "下一组任务" }));
    expect(screen.getByRole("status")).toHaveTextContent("49~96");
    await user.click(screen.getByRole("combobox", { name: "任务范围" }));
    await user.click(screen.getByRole("option", { name: /1441–1464/ }));
    expect(screen.getByRole("button", { name: "下一组任务" })).toBeDisabled();
    expect(screen.getByRole("status")).toHaveTextContent("1441~1464");
    await user.click(screen.getByRole("combobox", { name: "查看剧集" }));
    await user.click(screen.getByRole("option", { name: /EP24 .*第24集/ }));
    expect(screen.getByRole("status")).toHaveTextContent("1404~1451");
    expect(screen.getByText(/确认时将提交本批全部 1464 项/)).toBeVisible();
    await user.click(screen.getByRole("button", { name: "下一组任务" }));
    expect(screen.getByRole("status")).toHaveTextContent("1452~1464");
    rerender(<Season size={24} />);
    expect(screen.getByRole("status")).toHaveTextContent("1~24");
    expect(screen.queryByRole("combobox", { name: "任务范围" })).toBeNull();
  });

  it("follows the earliest active episode until explicitly pinned and can reopen the full batch", async () => {
    const user = userEvent.setup();
    const { rerender } = render(<Inspector />);
    expect(screen.getByRole("status")).toHaveTextContent("发车");
    rerender(<Inspector firstDone />);
    expect(screen.getByRole("status")).toHaveTextContent("离站");
    await user.click(screen.getByRole("combobox", { name: "查看剧集" }));
    await user.click(screen.getByRole("option", { name: /EP01 .*发车/ }));
    expect(screen.getByRole("status")).toHaveTextContent("发车");
    await user.click(screen.getByRole("combobox", { name: "查看剧集" }));
    await user.click(screen.getByRole("option", { name: "全部剧集" }));
    expect(screen.getByRole("status")).toHaveTextContent("发车,离站");
  });
  it("defaults to the whole quote and distinguishes inspection from what is submitted", async () => {
    const user = userEvent.setup();
    render(<Inspector live={false} />);
    expect(screen.getByRole("status")).toHaveTextContent("发车,离站");
    await user.click(screen.getByRole("combobox", { name: "查看剧集" }));
    await user.click(screen.getByRole("option", { name: /EP02 .*离站/ }));
    expect(screen.getByRole("status")).toHaveTextContent("离站");
    expect(screen.getByText(/确认时将提交本批全部 2 项/)).toBeVisible();
  });
});
