import { QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { http, HttpResponse } from "msw";
import { expect, it, vi } from "vitest";
import { createQueryClient } from "../../app/queryClient";
import { server } from "../../test/server";
import { LibraryPage } from "./LibraryPage";

it("uses server classification/search and exposes recycle restore with the current version", async () => {
  const requests: string[] = [];
  const restored: unknown[] = [];
  server.use(
    http.get("/api/v1/auth/me", () => HttpResponse.json({ id: "admin", loginName: "admin", role: "ADMIN" })),
    http.get("/api/v1/auth/csrf", () => HttpResponse.json({ headerName: "X-XSRF-TOKEN", token: "test" })),
    http.get("/api/v1/projects", () => HttpResponse.json({ items: [], nextCursor: null })),
    http.get("/api/v1/library/entries", ({ request }) => {
      requests.push(request.url);
      const trash = new URL(request.url).searchParams.get("trash") === "true";
      return HttpResponse.json({
        items: [
          {
            id: "entry",
            name: "旅馆",
            category: "SCENE",
            kind: "IMAGE",
            textContent: null,
            source: {},
            favorite: false,
            version: 4,
            trashedAt: trash ? "2026-10-01T00:00:00Z" : null,
            createdAt: "2026-10-01T00:00:00Z",
            updatedAt: "2026-10-01T00:00:00Z",
            hasThumbnail: false,
          },
        ],
        nextCursor: null,
        total: 1,
        categoryCounts: { SCENE: 1 },
      });
    }),
    http.post("/api/v1/library/entries/entry/restore", async ({ request }) => {
      restored.push(await request.json());
      return HttpResponse.json({});
    }),
  );
  render(
    <QueryClientProvider client={createQueryClient()}>
      <MemoryRouter>
        <LibraryPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  const user = userEvent.setup();
  await user.click(await screen.findByRole("radio", { name: "场景 (1)" }));
  expect(requests.some(url => new URL(url).searchParams.get("category") === "SCENE")).toBe(true);
  expect(requests.every(url => new URL(url).searchParams.get("mediaOnly") === "true")).toBe(true);
  await user.click(screen.getByRole("tab", { name: "回收站" }));
  await user.click(await screen.findByRole("button", { name: "查看 旅馆" }));
  await user.click(screen.getByRole("button", { name: "恢复资产" }));
  expect(restored).toEqual([{ expectedVersion: 4 }]);
});

it("removes the matching-asset count and keeps refresh with the filters", async () => {
  server.use(
    http.get("/api/v1/auth/me", () => HttpResponse.json({ id: "admin", loginName: "admin", role: "ADMIN" })),
    http.get("/api/v1/library/entries", () =>
      HttpResponse.json({ items: [], total: 0, nextCursor: null, categoryCounts: {} }),
    ),
  );
  render(
    <QueryClientProvider client={createQueryClient()}>
      <MemoryRouter>
        <LibraryPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  await screen.findByText("还没有资产");
  expect(screen.queryByText(/个匹配资产/)).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "刷新资产" }).closest(".library-filters")).toBeInTheDocument();
  expect(screen.getByRole("tab", { name: "全部资源" })).toBeInTheDocument();
});

it.each(["我的资产", "回收站"])(
  "clears all restrictions in %s without changing sorting or leaving the tab",
  async tab => {
    const requests: URLSearchParams[] = [];
    server.use(
      http.get("/api/v1/auth/me", () => HttpResponse.json({ id: "admin", loginName: "admin", role: "ADMIN" })),
      http.get("/api/v1/library/entries", ({ request }) => {
        requests.push(new URL(request.url).searchParams);
        return HttpResponse.json({ items: [], total: 0, nextCursor: null, categoryCounts: {} });
      }),
    );
    render(
      <QueryClientProvider client={createQueryClient()}>
        <MemoryRouter>
          <LibraryPage />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    const user = userEvent.setup();
    await user.click(await screen.findByRole("tab", { name: tab }));
    const search = screen.getByRole("searchbox", { name: "搜索资产" });
    const favorite = screen.getByRole("button", { name: "只看收藏" });
    const sort = screen.getByRole("combobox", { name: "排序" });
    await user.click(sort);
    await user.click(screen.getByRole("option", { name: "名称" }));
    expect(screen.queryByRole("button", { name: "清除筛选" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("radio", { name: "场景 (0)" }));
    await user.click(screen.getByRole("combobox", { name: "媒体类型" }));
    await user.click(screen.getByRole("option", { name: "图片" }));
    await user.click(favorite);
    await user.type(search, "夜");
    await screen.findByText("没有匹配的资产");
    expect(favorite).toHaveAttribute("aria-pressed", "true");
    expect(Object.fromEntries(requests.at(-1)!)).toMatchObject({
      category: "SCENE",
      kind: "IMAGE",
      favorite: "true",
      sort: "NAME",
      query: "夜",
    });
    await user.click(screen.getByText("清除筛选"));
    expect(search).toHaveFocus();
    expect(search).toHaveValue("");
    expect(favorite).toHaveAttribute("aria-pressed", "false");
    expect(sort).toHaveTextContent("名称");
    expect(screen.getByRole("radio", { name: "全部" })).toBeChecked();
    expect(screen.getByRole("combobox", { name: "媒体类型" })).toHaveTextContent("全部类型");
    expect(screen.getByRole("tab", { name: tab })).toHaveAttribute("aria-selected", "true");
    expect(await screen.findByText(tab === "回收站" ? "回收站为空" : "还没有资产")).toBeVisible();
    expect(screen.queryByRole("button", { name: "清除筛选" })).not.toBeInTheDocument();
  },
);

it("distinguishes missing, failed and audio previews while hiding text in both asset-page lists", async () => {
  const requests: URL[] = [];
  const base = {
    category: "OTHER",
    source: {},
    favorite: false,
    version: 0,
    hasThumbnail: false,
    createdAt: "2026-10-04T00:00:00Z",
    updatedAt: "2026-10-04T00:00:00Z",
  };
  server.use(
    http.get("/api/v1/auth/me", () => HttpResponse.json({ id: "admin", loginName: "admin", role: "ADMIN" })),
    http.get("/api/v1/library/entries", ({ request }) => {
      requests.push(new URL(request.url));
      return HttpResponse.json({
        items: [
          { ...base, id: "image", name: "图片结果", kind: "IMAGE", hasThumbnail: true },
          { ...base, id: "video", name: "视频结果", kind: "VIDEO" },
          { ...base, id: "text", name: "文字结果", kind: "TEXT", textContent: { format: "PLAIN_TEXT", text: "文字" } },
          { ...base, id: "audio", name: "音频结果", kind: "AUDIO", hasThumbnail: true },
        ],
        total: 3,
        nextCursor: null,
        categoryCounts: { OTHER: 3 },
      });
    }),
  );
  render(
    <QueryClientProvider client={createQueryClient()}>
      <MemoryRouter>
        <LibraryPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  const user = userEvent.setup();
  for (const tab of ["我的资产", "回收站"]) {
    await user.click(await screen.findByRole("tab", { name: tab }));
    const image = await screen.findByRole("button", { name: "查看 图片结果" });
    fireEvent.error(within(image).getByAltText(""));
    expect(within(image).getByTitle("预览暂不可用")).toBeInTheDocument();
    const video = screen.getByRole("button", { name: "查看 视频结果" });
    expect(video.querySelector(".ui-placeholder-icon")).toBeInTheDocument();
    expect(within(video).queryByTitle("预览暂不可用")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "查看 文字结果" })).not.toBeInTheDocument();
    const audio = screen.getByRole("button", { name: "查看 音频结果" });
    expect(audio.querySelector("img")).toBeNull();
    expect(audio.querySelector(".library-card-preview svg")).toBeInTheDocument();
    await user.click(screen.getByRole("combobox", { name: "媒体类型" }));
    expect(screen.queryByRole("option", { name: "文字" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("option", { name: "音频" }));
    await waitFor(() =>
      expect(
        requests.some(
          request =>
            request.searchParams.get("kind") === "AUDIO" &&
            request.searchParams.get("trash") === String(tab === "回收站"),
        ),
      ).toBe(true),
    );
    await user.click(screen.getByRole("combobox", { name: "媒体类型" }));
    await user.click(screen.getByRole("option", { name: "全部类型" }));
  }
  expect(requests.every(request => request.searchParams.get("mediaOnly") === "true")).toBe(true);
});

it.each([
  { filename: "music.wav", type: "audio/wav", kind: "AUDIO" },
  { filename: "clip.mp4", type: "video/mp4", kind: "VIDEO" },
  { filename: "CLIP.MP4", type: "", kind: "VIDEO" },
  { filename: "clip.mp4", type: "application/octet-stream", kind: "VIDEO" },
])("submits $filename ($type) as $kind when saving an uploaded asset", async ({ filename, type, kind }) => {
  const kinds: FormDataEntryValue[] = [];
  server.use(
    http.get("/api/v1/auth/me", () => HttpResponse.json({ id: "admin", loginName: "admin", role: "ADMIN" })),
    http.get("/api/v1/auth/csrf", () => HttpResponse.json({ headerName: "X-XSRF-TOKEN", token: "test" })),
    http.get("/api/v1/library/entries", () =>
      HttpResponse.json({ items: [], total: 0, nextCursor: null, categoryCounts: {} }),
    ),
    http.get("/api/v1/library/commands/audio-command", () =>
      HttpResponse.json({ id: "audio-command", status: "SUCCEEDED", result: { entryId: "audio" } }),
    ),
  );
  // Inspect browser FormData before Node fetch serializes jsdom File objects, as in the canvas upload tests.
  const interceptedFetch = globalThis.fetch;
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    if (input === "/api/v1/library/uploads") {
      expect(init?.body).toBeInstanceOf(FormData);
      const form = init?.body as FormData;
      const kind = form.get("kind");
      if (kind) kinds.push(kind);
      expect(form.get("file")).toHaveProperty("name", filename);
      return HttpResponse.json(
        { id: "audio-command", status: "SUCCEEDED", result: { entryId: "audio" } },
        { status: 202 },
      );
    }
    return interceptedFetch(input, init);
  });
  render(
    <QueryClientProvider client={createQueryClient()}>
      <MemoryRouter>
        <LibraryPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  // A file chooser's accept list is a hint; browsers can provide absent or generic MIME metadata.
  const user = userEvent.setup({ applyAccept: false });
  await user.click(await screen.findByRole("button", { name: "上传资产" }));
  const file = screen.getByLabelText("资源文件");
  expect(file).toHaveAttribute("accept", expect.stringContaining("audio/wav"));
  await user.upload(file, new File(["synthetic media"], filename, { type }));
  const submit = screen.getByRole("button", { name: "上传并保存" });
  expect(submit).toBeEnabled();
  const form = submit.closest("form");
  if (!form) throw new Error("Upload form is missing");
  // jsdom does not connect user-event's FileList to native required validation.
  fireEvent.submit(form);
  await waitFor(() => expect(kinds).toEqual([kind]));
});

it("keeps complete character profiles in their own asset-page tab", async () => {
  let reads = 0;
  server.use(
    http.get("/api/v1/auth/me", () => HttpResponse.json({ id: "admin", loginName: "admin", role: "ADMIN" })),
    http.get("/api/v1/library/entries", () =>
      HttpResponse.json({ items: [], total: 0, nextCursor: null, categoryCounts: {} }),
    ),
    http.get("/api/v1/character-library/profiles", () => {
      reads++;
      return HttpResponse.json({ items: [], nextCursor: null });
    }),
  );
  render(
    <QueryClientProvider client={createQueryClient()}>
      <MemoryRouter>
        <LibraryPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  await userEvent.click(await screen.findByRole("tab", { name: "角色库" }));
  expect(await screen.findByText("完整角色档案与普通资产中的“角色”分类分开管理。")).toBeVisible();
  expect(screen.getByRole("button", { name: "新建库角色" })).toBeVisible();
  expect(reads).toBe(1);
});
