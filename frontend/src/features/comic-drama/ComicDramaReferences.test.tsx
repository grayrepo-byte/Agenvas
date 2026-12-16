import { useState } from "react";
import { QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it, vi } from "vitest";
import { createQueryClient } from "@/app/queryClient";
import type { ComicDramaDocument } from "@/shared/api/comicDrama";
import { server } from "@/test/server";
import { ComicDramaReferences } from "./ComicDramaReferences";
import { ComicDramaResourcePicker, type ChosenResource } from "./ComicDramaResourcePicker";
import { newEpisode, newShot } from "./comicDramaDraft";
import { ComicDramaReadOnly } from "./comicDramaReadOnly";

const PROJECT = "drama-references";
const BASE = `/api/v1/projects/${PROJECT}`;
const picture: ChosenResource = {
  kind: "IMAGE",
  title: "铜铃.png",
  versionId: "bell-v2",
  versionNo: 2,
  content: { sourceType: "UPLOAD", assetId: "bell-file" },
};

function setup(readOnly = false, extra: ComicDramaDocument["references"] = []) {
  const shot = { ...newShot(null), title: "站台", referenceVersionIds: ["station-v1"] };
  const first = { ...newEpisode("抵达"), shots: [shot] };
  const second = {
    ...newEpisode("告别"),
    shots: [{ ...shot, referenceVersionIds: ["station-v1", picture.versionId] }],
  };
  const initial: ComicDramaDocument = {
    chapters: [],
    episodes: [first, second],
    narrationVoice: "",
    style: "",
    references: [{ id: "station", title: "火车站", kind: "SCENE", versionId: "station-v1" }, ...extra],
  };
  const updates: ComicDramaDocument[] = [];
  const onOpenShot = vi.fn();
  server.use(
    http.get(`${BASE}/characters`, () => HttpResponse.json({ characters: [], bindings: [] })),
    http.get(`${BASE}/resources`, () => HttpResponse.json({ items: [picture], nextCursor: null })),
    http.get(`${BASE}/canvas`, () => HttpResponse.json({ items: [] })),
    http.get(`${BASE}/character-library/links`, () => HttpResponse.json({ items: [] })),
  );
  function Editor() {
    const [document, setDocument] = useState(initial);
    const [picker, setPicker] = useState<(resource: ChosenResource) => void>();
    return (
      <ComicDramaReadOnly value={readOnly}>
        <ComicDramaReferences
          projectId={PROJECT}
          document={document}
          resolve={id => (id === picture.versionId ? picture : undefined)}
          onPick={(kind, choose) => {
            expect(kind).toBe("IMAGE");
            setPicker(() => choose);
          }}
          onUpdate={update => {
            const next = update(document);
            updates.push(next);
            setDocument(next);
          }}
          onOpenShot={onOpenShot}
        />
        {picker ? (
          <ComicDramaResourcePicker
            projectId={PROJECT}
            kind="IMAGE"
            onChoose={picker}
            onClose={() => setPicker(undefined)}
          />
        ) : null}
      </ComicDramaReadOnly>
    );
  }
  render(
    <QueryClientProvider client={createQueryClient()}>
      <Editor />
    </QueryClientProvider>,
  );
  return { user: userEvent.setup(), initial, updates, onOpenShot };
}

describe("comic drama shared assets", () => {
  it("creates a named prop from a project image, validates aliases and searches by category and alias", async () => {
    const { user, updates } = setup();
    await user.click(screen.getByRole("button", { name: "新建道具" }));
    const result = await screen.findByRole("button", { name: /铜铃.png/ });
    expect(result.querySelector("img")).toHaveAttribute("src", `${BASE}/assets/bell-file/thumbnail`);
    await user.click(result);
    const dialog = within(await screen.findByRole("dialog", { name: "新建道具" }));
    expect(dialog.getByRole("textbox", { name: "标题" })).toHaveValue("铜铃");
    const aliases = dialog.getByRole("textbox", { name: "别名" });
    fireEvent.change(aliases, { target: { value: "铃".repeat(81) } });
    const save = dialog.getByRole("button", { name: "添加到共用素材" });
    expect(save).toBeDisabled();
    expect(aliases).toHaveAttribute("aria-invalid", "true");
    fireEvent.change(aliases, { target: { value: "铃铛， 古铃、  铃铛" } });
    await user.type(dialog.getByRole("textbox", { name: "视觉设定" }), "带划痕的黄铜");
    expect(updates).toHaveLength(0);
    await user.click(save);
    expect(updates[0]?.references[1]).toMatchObject({
      title: "铜铃",
      kind: "PROP",
      versionId: "bell-v2",
      aliases: ["铃铛", "古铃"],
      description: "带划痕的黄铜",
    });
    await user.click(screen.getByRole("radio", { name: /道具 1/ }));
    expect(screen.queryByText("火车站")).toBeNull();
    const search = screen.getByRole("searchbox", { name: "搜索资源" });
    await user.type(search, "古铃");
    expect(screen.getByText("铜铃")).toBeVisible();
    await user.type(search, "架");
    expect(screen.getByText("没有匹配的资源")).toBeVisible();
    await user.clear(search);
    await user.click(screen.getByRole("button", { name: "编辑 铜铃" }));
    const title = screen.getByRole("textbox", { name: "标题" });
    await user.clear(title);
    await user.type(title, "黄铜铃");
    await user.click(screen.getByRole("button", { name: "应用修改" }));
    expect(updates[1]?.references[1]).toEqual({ ...updates[0]?.references[1], title: "黄铜铃" });
  });

  it("updates only explicitly checked shots, deduplicates references and keeps pinned images on removal", async () => {
    const { user, updates, initial } = setup();
    await user.click(screen.getByRole("button", { name: "更换 火车站 的参考图" }));
    await user.click(await screen.findByRole("button", { name: /铜铃.png/ }));
    const dialog = within(await screen.findByRole("dialog", { name: "更换参考" }));
    expect(dialog.getByRole("checkbox", { name: "抵达 · 站台" })).not.toBeChecked();
    await user.click(dialog.getByRole("checkbox", { name: "告别 · 站台" }));
    await user.click(dialog.getByRole("button", { name: "更换参考并更新所选镜头" }));
    expect(updates[0]?.episodes[0]).toEqual(initial.episodes[0]);
    expect(updates[0]?.episodes[1]?.shots[0]?.referenceVersionIds).toEqual(["bell-v2"]);
    expect(updates[0]?.references[0]?.versionId).toBe("bell-v2");
    await user.click(screen.getByRole("button", { name: "移除 火车站" }));
    expect(updates).toHaveLength(1);
    await user.click(screen.getByRole("button", { name: "移除" }));
    expect(updates[1]?.references).toEqual([]);
    expect(updates[1]?.episodes).toEqual(updates[0]?.episodes);
  });

  it("explains shared image ownership even when filtering and changes only the chosen item and shots", async () => {
    const sign = { id: "sign", title: "站牌", kind: "PROP" as const, versionId: "station-v1" };
    const { user, updates, initial } = setup(false, [sign]);
    await user.click(screen.getByRole("radio", { name: /场景 1/ }));
    expect(screen.queryByText("站牌")).toBeNull();
    await user.click(screen.getByRole("button", { name: "更换 火车站 的参考图" }));
    await user.click(await screen.findByRole("button", { name: /铜铃.png/ }));
    const dialog = within(await screen.findByRole("dialog", { name: "更换 火车站 的参考图" }));
    expect(dialog.getByText(/火车站 \/ 站牌/)).toBeVisible();
    expect(dialog.getByRole("checkbox", { name: "告别 · 站台" })).not.toBeChecked();
    await user.click(dialog.getByRole("checkbox", { name: "抵达 · 站台" }));
    await user.click(dialog.getByRole("button", { name: "更换参考并更新所选镜头" }));
    expect(updates[0]?.references).toEqual([{ ...initial.references[0], versionId: picture.versionId }, sign]);
    expect(updates[0]?.episodes[0]?.shots[0]?.referenceVersionIds).toEqual([picture.versionId]);
    expect(updates[0]?.episodes[1]).toEqual(initial.episodes[1]);
  });

  it("keeps usage navigation available while preventing mutations in archived projects", async () => {
    const { user, initial, onOpenShot, updates } = setup(true);
    for (const name of ["新建场景", "新建道具", "管理项目角色", "编辑 火车站", "移除 火车站", "更换 火车站 的参考图"]) {
      expect(screen.getByRole("button", { name })).toBeDisabled();
    }
    await user.click(screen.getByRole("button", { name: "2 个镜头" }));
    await user.click(screen.getByRole("button", { name: "告别 · 站台" }));
    expect(onOpenShot).toHaveBeenCalledWith(initial.episodes[1]?.id, initial.episodes[1]?.shots[0]?.id);
    expect(updates).toHaveLength(0);
  });

  it("opens the existing character manager directly without creating a workbench edit", async () => {
    const { user, updates } = setup();
    await user.click(screen.getByRole("button", { name: "管理项目角色" }));
    await user.click(await screen.findByRole("button", { name: "新建角色" }));
    expect(screen.getByRole("textbox", { name: "角色名称" })).toBeVisible();
    expect(updates).toHaveLength(0);
  });
});
