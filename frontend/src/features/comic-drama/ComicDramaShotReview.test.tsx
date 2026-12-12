import { QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it, vi } from "vitest";
import { createQueryClient } from "@/app/queryClient";
import { selectValue } from "@/test/controls";
import { server } from "@/test/server";
import { ComicDramaShotReview, type ShotReview } from "./ComicDramaShotReview";
import { newEpisode, newLine, newScene, newShot } from "./comicDramaDraft";

const scene = { ...newScene("初遇"), action: "林汐撑开旧伞。" };
const second = { ...newScene("分别"), lines: [{ ...newLine(), text: "再见。", speaker: "林汐" }] };
const episode = { ...newEpisode(), targetSeconds: 12, scenes: [scene, second] };

async function setup(review: ShotReview) {
  const user = userEvent.setup();
  const onApply = vi.fn();
  const onClose = vi.fn();
  server.use(http.get("/api/v1/projects/review/characters", () => HttpResponse.json({ characters: [] })));
  render(
    <QueryClientProvider client={createQueryClient()}>
      <ComicDramaShotReview
        episode={episode}
        projectId="review"
        references={[{ id: "umbrella", kind: "PROP", title: "红伞", aliases: ["旧伞"], versionId: "umbrella-v1" }]}
        review={review}
        resolve={() => undefined}
        onApply={onApply}
        onClose={onClose}
      />
    </QueryClientProvider>,
  );
  const dialog = within(await screen.findByRole("dialog"));
  await dialog.findByRole("checkbox", { name: /全选镜头/ });
  return { user, dialog, onApply, onClose };
}

describe("Review proposed shots", () => {
  it("keeps edits and opt-outs across scene filters, applying only the visible scope", async () => {
    const { user, dialog, onApply } = await setup({ mode: "AUTO" });
    const filter = dialog.getByRole("combobox", { name: "选择场次" });
    await user.click(dialog.getByRole("checkbox", { name: /红伞/ }));
    fireEvent.change(dialog.getAllByRole("spinbutton")[0]!, { target: { value: "3.125" } });
    fireEvent.change(dialog.getAllByRole("textbox", { name: "景别" })[0]!, { target: { value: "特写" } });
    await selectValue(filter, second.id);
    await user.click(dialog.getByRole("checkbox", { name: "全选镜头" }));
    await selectValue(filter, "");
    expect(dialog.getByRole("checkbox", { name: "全选镜头" })).toBePartiallyChecked();
    expect(dialog.getByRole("status")).toHaveTextContent("还有 1 句台词未分镜");
    await selectValue(filter, scene.id);
    expect(dialog.getByRole("checkbox", { name: /红伞/ })).not.toBeChecked();
    expect(dialog.getByRole("spinbutton")).toHaveValue(3.125);
    expect(dialog.getByRole("textbox", { name: "景别" })).toHaveValue("特写");
    expect(dialog.getByRole("status")).toHaveTextContent("全集预计 3.125 秒 / 目标 12 秒");
    await user.click(dialog.getByRole("button", { name: "添加 1 个镜头" }));
    expect(onApply).toHaveBeenCalledWith(
      [
        expect.objectContaining({
          sceneId: scene.id,
          durationMs: 3125,
          framing: "特写",
          referenceVersionIds: [],
        }),
      ],
      expect.any(Array),
    );
  });

  it("allows millisecond timing, blocks invalid edits and cancels without changing an AI shot", async () => {
    const shot = { ...newShot(scene.id), durationMs: 1875 };
    const { user, dialog, onApply, onClose } = await setup({ mode: "AI", shots: [shot], order: [shot.id] });
    const duration = dialog.getByRole("spinbutton");
    const add = dialog.getByRole("button", { name: "添加 1 个镜头" });
    expect(duration).toHaveValue(1.875);
    for (const value of ["", "0", "0.001", "3.2345", "3601"]) {
      fireEvent.change(duration, { target: { value } });
      expect(add).toBeDisabled();
      expect(duration).toHaveAttribute("aria-invalid", "true");
    }
    fireEvent.change(duration, { target: { value: "3.5" } });
    expect(add).toBeEnabled();
    await user.click(dialog.getByRole("button", { name: "取消" }));
    expect(onClose).toHaveBeenCalledOnce();
    expect(onApply).not.toHaveBeenCalled();
    expect(shot.durationMs).toBe(1875);
  });
});
