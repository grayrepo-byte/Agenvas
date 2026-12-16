import { QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it } from "vitest";
import { createQueryClient } from "../../app/queryClient";
import { setLocale, t } from "../../shared/i18n";
import type { KlingProfile, MediaCapability, MediaConnection, MediaSettings } from "../../shared/api/client";
import { clickControl, selectValue } from "../../test/controls";
import { server } from "../../test/server";
import { klingField, klingProfiles } from "../../test/klingProfiles";
import { definition as comfyDefinition, graph as comfyGraph } from "./comfyWorkflowFixture";
import { MediaSettingsPage } from "./MediaSettingsPage";
import { syntheticHttpTimeoutDefaults, syntheticHttpTimeouts } from "./mediaHttpTimeoutTestFixture";

const mockDefault = [
  { kind: "IMAGE_GENERATION", capabilityId: "mock-image", version: 0 },
  { kind: "VIDEO_GENERATION", capabilityId: "mock-video", version: 0 },
];

function mount() {
  const queryClient = createQueryClient();
  render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <MediaSettingsPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return queryClient;
}

function settingsFixture(
  connectionChanges: Partial<MediaConnection> = {},
  capabilityChanges: Partial<MediaCapability> = {},
): MediaSettings {
  return {
    httpTimeoutDefaults: syntheticHttpTimeoutDefaults,
    defaults: [
      { kind: "IMAGE_GENERATION", capabilityId: "portrait", version: 0 },
      { kind: "VIDEO_GENERATION", capabilityId: "mock-video", version: 0 },
    ],
    connections: [
      {
        id: "openai-1",
        name: "OpenAI",
        platform: "OPENAI",
        enabled: true,
        version: 1,
        connectionVersion: 1,
        origin: null,
        keyMask: "••••7890",
        connectivityStatus: "NOT_CHECKED",
        realGenerationTested: false,
        ...connectionChanges,
        capabilities: [
          {
            id: "portrait",
            name: "Portrait",
            enabled: true,
            version: 4,
            capabilityVersion: 2,
            adapterId: "OPENAI_GPT_IMAGE_2",
            kind: "IMAGE_GENERATION",
            minimumSeconds: 0,
            maximumSeconds: 0,
            maxReferenceAudios: 0,
            maxReferenceVideos: 0,
            maxReferenceImages: 1,
            supportedVideoInputModes: [],
            defaultVideoInputMode: null,
            supportsEndFrame: false,
            supportedImageAspectRatios: ["AUTO", "1:1"],
            supportedImageResolutions: ["1K", "2K", "4K"],
            supportedImageQualities: ["low", "medium", "high"],
            supportsTransparentBackground: true,
            supportsImageMask: true,
            mappingSha256: "a".repeat(64),
            settings: { quality: "high" },
            ...capabilityChanges,
          } as MediaCapability,
        ],
      },
    ],
  };
}

describe("MediaSettingsPage", () => {
  it("localizes the exact installed local-processor name while retaining renamed services", async () => {
    setLocale("en");
    const fixture = settingsFixture(
      { id: "00000000-0000-4000-8000-000000000201", platform: "LOCAL", name: "本地图片处理" },
      { id: "00000000-0000-4000-8000-000000000202", adapterId: "LOCAL_IMAGE_PROCESSOR", name: "本地图片处理" },
    );
    fixture.connections[0]!.capabilities.push({
      ...fixture.connections[0]!.capabilities[0]!,
      id: "00000000-0000-4000-8000-000000000206",
      adapterId: "LOCAL_AUDIO_TRIMMER",
      name: "本地音频裁剪",
      kind: "AUDIO_GENERATION",
    });
    fixture.connections.push({
      ...fixture.connections[0]!,
      id: "custom-local",
      name: "我命名的处理服务",
      capabilities: [],
    });
    server.use(
      http.get("/api/v1/auth/me", () => HttpResponse.json({ id: "admin", role: "ADMIN" })),
      http.get("/api/v1/settings/media-connections", () => HttpResponse.json(fixture)),
    );
    mount();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("tab", { name: "Media connections" }));
    const connections = within(screen.getByRole("tabpanel", { name: "Media connections" }));
    expect(connections.getByText("Local image processing")).toBeInTheDocument();
    expect(connections.getByText("我命名的处理服务")).toBeInTheDocument();
    expect(connections.queryByText("本地图片处理")).not.toBeInTheDocument();
    await user.click(screen.getByRole("tab", { name: "Published capabilities" }));
    const capabilities = within(screen.getByRole("tabpanel", { name: "Published capabilities" }));
    expect(capabilities.getAllByText("Local image processing")).toHaveLength(3);
    expect(capabilities.queryByText("本地图片处理")).not.toBeInTheDocument();
    expect(capabilities.getByText("Local audio trimming")).toBeInTheDocument();
    expect(capabilities.queryByText("本地音频裁剪")).not.toBeInTheDocument();
  });

  beforeEach(() =>
    server.use(http.get("/api/v1/settings/kling/profiles", () => HttpResponse.json({ profiles: klingProfiles }))),
  );
  it.each(["https://api-singapore.klingai.com", "https://api-beijing.klingai.com"])(
    "creates a Kling connection at %s and keeps its draft after a failed save",
    async origin => {
      const writes: { body: unknown; key: string | null }[] = [];
      const fixture = settingsFixture({ name: "可灵连接", platform: "KLING", origin });
      fixture.connections[0]!.capabilities = [];
      server.use(
        http.get("/api/v1/auth/me", () => HttpResponse.json({ id: "admin", role: "ADMIN" })),
        http.get("/api/v1/settings/media-connections", () =>
          HttpResponse.json({
            connections: [],
            httpTimeoutDefaults: syntheticHttpTimeoutDefaults,
            defaults: mockDefault,
          }),
        ),
        http.get("/api/v1/auth/csrf", () => HttpResponse.json({ headerName: "X-XSRF-TOKEN", token: "test" })),
        http.post("/api/v1/settings/media-connections", async ({ request }) => {
          writes.push({ body: await request.json(), key: request.headers.get("Idempotency-Key") });
          return writes.length === 1
            ? HttpResponse.json({ detail: "连接暂不可用" }, { status: 503 })
            : HttpResponse.json(fixture);
        }),
      );
      mount();
      const user = userEvent.setup();
      await user.click(await screen.findByRole("button", { name: "添加连接" }));
      const dialog = screen.getByRole("dialog");
      await selectValue(within(dialog).getByRole("combobox", { name: "平台" }), "KLING");
      const address = within(dialog).getByRole("textbox", { name: t("settings.mediaSettings.baseUrl") });
      expect(address).toHaveValue("");
      await user.type(address, origin);
      await user.type(within(dialog).getByRole("textbox", { name: "连接名称" }), "可灵连接");
      await user.type(within(dialog).getByLabelText("API Key"), "synthetic-kling-key");
      await user.click(within(dialog).getByRole("button", { name: "添加连接" }));
      await waitFor(() => expect(writes).toHaveLength(1));
      await waitFor(() => expect(within(dialog).getByRole("button", { name: "添加连接" })).toBeEnabled());
      expect(within(dialog).getByRole("textbox", { name: "连接名称" })).toHaveValue("可灵连接");
      expect(address).toHaveValue(origin);
      expect(within(dialog).getByLabelText("API Key")).toHaveValue("synthetic-kling-key");
      await user.click(within(dialog).getByRole("button", { name: "添加连接" }));
      await waitFor(() => expect(writes).toHaveLength(2));
      expect(writes[0]?.body).toEqual({ name: "可灵连接", platform: "KLING", origin, apiKey: "synthetic-kling-key" });
      expect(writes[1]).toEqual(writes[0]);
      expect(writes[0]?.key).toBeTruthy();
      await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
      expect(document.body).not.toHaveTextContent("synthetic-kling-key");
    },
  );

  it.each([
    { adapterId: "KLING_IMAGE_3", model: "kling-v3", resolution: "2K", kind: "IMAGE_GENERATION" as const },
    { adapterId: "KLING_VIDEO_3", model: "kling-3.0", resolution: "2160p", kind: "VIDEO_GENERATION" as const },
  ])(
    "edits legacy $adapterId with supported defaults and its pinned fixed model",
    async ({ adapterId, model, resolution, kind }) => {
      const fixture = settingsFixture({
        name: "可灵连接",
        platform: "KLING",
        origin: "https://api-singapore.klingai.com",
      });
      fixture.connections[0]!.capabilities = [{ ...fixture.connections[0]!.capabilities[0]!, adapterId, kind }];
      const writes: unknown[] = [];
      server.use(
        http.get("/api/v1/auth/me", () => HttpResponse.json({ id: "admin", role: "ADMIN" })),
        http.get("/api/v1/settings/media-connections", () => HttpResponse.json(fixture)),
        http.get("/api/v1/auth/csrf", () => HttpResponse.json({ headerName: "X-XSRF-TOKEN", token: "test" })),
        http.put("/api/v1/settings/media-connections/openai-1/capabilities/portrait", async ({ request }) => {
          writes.push(await request.json());
          return HttpResponse.json(fixture);
        }),
      );
      mount();
      const user = userEvent.setup();
      await user.click(await screen.findByRole("tab", { name: "已发布能力" }));
      await user.click(await screen.findByRole("button", { name: "编辑能力参数" }));
      const dialog = screen.getByRole("dialog");
      await selectValue(within(dialog).getByRole("combobox", { name: "固定适配器" }), adapterId);
      expect(within(dialog).getByRole("textbox", { name: "固定模型" })).toHaveValue(model);
      expect(within(dialog).queryByRole("combobox", { name: "模型选项" })).not.toBeInTheDocument();
      await user.clear(within(dialog).getByRole("textbox", { name: "能力名称" }));
      await user.type(within(dialog).getByRole("textbox", { name: "能力名称" }), "可灵创作");
      await user.click(within(dialog).getByRole("tab", { name: "默认参数" }));
      const resolutionControl = within(dialog).getByRole("combobox", { name: "默认分辨率" });
      if (kind === "IMAGE_GENERATION") {
        await user.click(resolutionControl);
        expect(screen.queryByRole("option", { name: "4K" })).not.toBeInTheDocument();
        await user.keyboard("{Escape}");
        expect(within(dialog).queryByRole("combobox", { name: "默认背景" })).not.toBeInTheDocument();
      }
      await selectValue(resolutionControl, resolution);
      if (kind === "VIDEO_GENERATION") {
        const seconds = within(dialog).getByRole("spinbutton", { name: "默认视频时长（秒）" });
        expect(seconds).toHaveAttribute("min", "3");
        expect(seconds).toHaveAttribute("max", "15");
        await user.type(seconds, "6");
        await user.click(within(dialog).getByRole("tab", { name: "估算价格" }));
        await user.type(within(dialog).getByRole("spinbutton", { name: "4K 单位价格" }), "0.3");
      }
      await user.click(within(dialog).getByRole("button", { name: "保存能力" }));
      await waitFor(() =>
        expect(writes).toEqual([
          {
            expectedVersion: 4,
            enabled: true,
            name: "可灵创作",
            adapterId,
            settings:
              kind === "IMAGE_GENERATION"
                ? {
                    defaultParameters: { aspectRatio: "AUTO", resolution: "2K", generationCount: 1 },
                  }
                : {
                    defaultParameters: { aspectRatio: "AUTO", videoResolution: "2160p" },
                    defaultDurationSeconds: 6,
                    pricingByResolution: { "2160p": { amount: "0.3", currency: "CNY", unit: "SECOND" } },
                  },
          },
        ]),
      );
    },
  );

  it.each(klingProfiles)("publishes native Kling $model $operation from its compiled catalog", async profile => {
    const fixture = settingsFixture({ name: "可灵连接", platform: "KLING", capabilities: [] });
    const writes: unknown[] = [];
    server.use(
      http.get("/api/v1/auth/me", () => HttpResponse.json({ id: "admin", role: "ADMIN" })),
      http.get("/api/v1/settings/media-connections", () => HttpResponse.json(fixture)),
      http.get("/api/v1/auth/csrf", () => HttpResponse.json({ headerName: "X-XSRF-TOKEN", token: "test" })),
      http.post("/api/v1/settings/media-connections/openai-1/capabilities", async ({ request }) => {
        writes.push(await request.json());
        return HttpResponse.json(fixture);
      }),
    );
    mount();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("tab", { name: "媒体连接" }));
    await user.click(await screen.findByRole("button", { name: "发布能力" }));
    const dialog = screen.getByRole("dialog");
    await selectValue(within(dialog).getByRole("combobox", { name: "固定适配器" }), profile.adapterId);
    const operation = await within(dialog).findByRole("combobox", { name: "生成操作" });
    if (operation.getAttribute("value") !== profile.operation) await selectValue(operation, profile.operation);
    if (profile.model !== null)
      await selectValue(within(dialog).getByRole("combobox", { name: "可灵模型" }), profile.model);
    else expect(within(dialog).queryByRole("combobox", { name: "可灵模型" })).not.toBeInTheDocument();
    await user.type(within(dialog).getByRole("textbox", { name: "新能力名称" }), "完整可灵能力");
    await user.click(within(dialog).getByRole("tab", { name: "默认参数" }));
    expect(within(dialog).queryByRole("combobox", { name: "默认分辨率" })).not.toBeInTheDocument();
    const dynamicValues: Record<string, string | number | boolean> = {};
    if (profile.inputs.some(field => field.key === "n")) {
      const count = within(dialog).getByRole("spinbutton", { name: "Image count" });
      expect(count).toHaveAttribute("min", "1");
      expect(count).toHaveAttribute("max", "9");
      await user.clear(count);
      await user.type(count, "9");
      dynamicValues.n = 9;
    }
    if (profile.operation === "EXPAND") {
      const expansion = within(dialog).getByRole("spinbutton", { name: "up expansion" });
      expect(expansion).toHaveAttribute("step", "0.1");
      await user.clear(expansion);
      await user.type(expansion, "0.4");
      dynamicValues.up_expansion_ratio = 0.4;
    }
    await user.click(within(dialog).getByRole("button", { name: "发布能力" }));
    await waitFor(() =>
      expect(writes).toEqual([
        {
          name: "完整可灵能力",
          adapterId: profile.adapterId,
          settings: {
            httpTimeouts: syntheticHttpTimeouts,
            model: profile.model ?? "",
            operation: profile.operation,
            ...(Object.keys(dynamicValues).length ? { defaultParameters: { dynamicValues } } : {}),
          },
        },
      ]),
    );
  });

  it("retains native Kling model/default drafts and the create key when publication fails", async () => {
    const fixture = settingsFixture({ platform: "KLING", capabilities: [] });
    const writes: { body: unknown; key: string | null }[] = [];
    server.use(
      http.get("/api/v1/auth/me", () => HttpResponse.json({ id: "admin", role: "ADMIN" })),
      http.get("/api/v1/settings/media-connections", () => HttpResponse.json(fixture)),
      http.get("/api/v1/auth/csrf", () => HttpResponse.json({ headerName: "X-XSRF-TOKEN", token: "test" })),
      http.post("/api/v1/settings/media-connections/openai-1/capabilities", async ({ request }) => {
        writes.push({ body: await request.json(), key: request.headers.get("Idempotency-Key") });
        return writes.length === 1
          ? HttpResponse.json({ detail: "发布失败" }, { status: 503 })
          : HttpResponse.json(fixture);
      }),
    );
    mount();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("tab", { name: "媒体连接" }));
    await user.click(await screen.findByRole("button", { name: "发布能力" }));
    const dialog = screen.getByRole("dialog");
    await within(dialog).findByRole("combobox", { name: "生成操作" });
    await selectValue(within(dialog).getByRole("combobox", { name: "可灵模型" }), "kling-v3-omni");
    await user.type(within(dialog).getByRole("textbox", { name: "新能力名称" }), "连续系列");
    await user.click(within(dialog).getByRole("tab", { name: "默认参数" }));
    await selectValue(within(dialog).getByRole("combobox", { name: "Result type" }), "1");
    await selectValue(within(dialog).getByRole("combobox", { name: "Series amount" }), "7");
    await user.click(within(dialog).getByRole("button", { name: "发布能力" }));
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(within(dialog).getByRole("combobox", { name: "Series amount" })).toHaveTextContent("9");
    await waitFor(() => expect(within(dialog).getByRole("button", { name: "发布能力" })).toBeEnabled());
    await user.click(within(dialog).getByRole("button", { name: "发布能力" }));
    await waitFor(() => expect(writes).toHaveLength(2));
    expect(writes[0]).toEqual(writes[1]);
    expect(writes[0]?.body).toMatchObject({
      settings: {
        model: "kling-v3-omni",
        operation: "GENERATE",
        defaultParameters: { dynamicValues: { result_type: "series", series_amount: 9 } },
      },
    });
  });

  it("waits for a verified Kling profile and preserves the capability name across a catalog retry", async () => {
    const fixture = settingsFixture({ platform: "KLING", capabilities: [] });
    let reads = 0;
    server.use(
      http.get("/api/v1/auth/me", () => HttpResponse.json({ id: "admin", role: "ADMIN" })),
      http.get("/api/v1/settings/media-connections", () => HttpResponse.json(fixture)),
      http.get("/api/v1/settings/kling/profiles", () =>
        ++reads === 1
          ? HttpResponse.json({ detail: "目录暂不可用" }, { status: 503 })
          : HttpResponse.json({ profiles: klingProfiles }),
      ),
    );
    mount();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("tab", { name: "媒体连接" }));
    await user.click(await screen.findByRole("button", { name: "发布能力" }));
    const dialog = screen.getByRole("dialog");
    await user.type(within(dialog).getByRole("textbox", { name: "新能力名称" }), "保留的能力名称");
    await within(dialog).findByRole("alert");
    expect(within(dialog).getByRole("button", { name: "发布能力" })).toBeDisabled();
    await user.click(within(dialog).getByRole("button", { name: "重试" }));
    await within(dialog).findByRole("combobox", { name: "可灵模型" });
    expect(within(dialog).getByRole("textbox", { name: "新能力名称" })).toHaveValue("保留的能力名称");
    expect(within(dialog).getByRole("button", { name: "发布能力" })).toBeEnabled();
    expect(reads).toBe(2);
  });

  it.each(["GENERATE", "MOTION_CONTROL"] as const)(
    "publishes Kling $operation with catalog combination limits rather than selectable slot counts",
    async operation => {
      const source = klingProfiles.find(
        profile =>
          profile.model === (operation === "GENERATE" ? "kling-3.0-omni" : "kling-3.0") &&
          profile.operation === operation,
      )!;
      const profile: KlingProfile = {
        ...source,
        inputLimits: { maxReferenceImages: operation === "GENERATE" ? 7 : 1, maxReferenceVideos: 1 },
        inputs:
          operation === "GENERATE"
            ? [
                ...source.inputs,
                ...Array.from({ length: 7 }, (_, index) =>
                  klingField(`image_${index + 1}`, `Reference image ${index + 1}`, "IMAGE"),
                ),
                klingField("feature_video", "Feature video", "VIDEO"),
                klingField("base_video", "Base video", "VIDEO"),
              ]
            : source.inputs,
      };
      const fixture = settingsFixture({ platform: "KLING", capabilities: [] });
      const writes: unknown[] = [];
      server.use(
        http.get("/api/v1/auth/me", () => HttpResponse.json({ id: "admin", role: "ADMIN" })),
        http.get("/api/v1/settings/media-connections", () => HttpResponse.json(fixture)),
        http.get("/api/v1/settings/kling/profiles", () => HttpResponse.json({ profiles: [profile] })),
        http.get("/api/v1/auth/csrf", () => HttpResponse.json({ headerName: "X-XSRF-TOKEN", token: "test" })),
        http.post("/api/v1/settings/media-connections/openai-1/capabilities", async ({ request }) => {
          writes.push(await request.json());
          return HttpResponse.json(fixture);
        }),
      );
      mount();
      const user = userEvent.setup();
      await user.click(await screen.findByRole("tab", { name: "媒体连接" }));
      await user.click(await screen.findByRole("button", { name: "发布能力" }));
      const dialog = screen.getByRole("dialog");
      await selectValue(within(dialog).getByRole("combobox", { name: "固定适配器" }), "KLING_VIDEO");
      await within(dialog).findByRole("combobox", { name: "可灵模型" });
      await user.type(within(dialog).getByRole("textbox", { name: "新能力名称" }), "组合限制");
      await user.click(within(dialog).getByRole("tab", { name: "输入限制" }));
      const images = within(dialog).getByRole("spinbutton", { name: "最多参考图数量" });
      const videos = within(dialog).getByRole("spinbutton", { name: "最多参考视频数" });
      expect(images).toHaveAttribute("max", String(profile.inputLimits!.maxReferenceImages));
      expect(videos).toHaveAttribute("max", "1");
      if (operation === "MOTION_CONTROL") {
        expect(within(dialog).queryByRole("spinbutton", { name: "最短视频时长（秒）" })).not.toBeInTheDocument();
        expect(within(dialog).queryByRole("spinbutton", { name: "最长视频时长（秒）" })).not.toBeInTheDocument();
      }
      await user.type(images, String(profile.inputLimits!.maxReferenceImages));
      await user.type(videos, "1");
      await user.click(within(dialog).getByRole("button", { name: "发布能力" }));
      await waitFor(() =>
        expect(writes).toEqual([
          {
            name: "组合限制",
            adapterId: "KLING_VIDEO",
            settings: {
              httpTimeouts: syntheticHttpTimeouts,
              model: profile.model,
              operation,
              maxReferenceImages: profile.inputLimits!.maxReferenceImages,
              maxReferenceVideos: 1,
            },
          },
        ]),
      );
    },
  );

  it.each([
    { initialOrigin: null, origin: "https://api-singapore.klingai.com" },
    { initialOrigin: "https://api-singapore.klingai.com", origin: "https://api-beijing.klingai.com" },
    { initialOrigin: "https://api-beijing.klingai.com", origin: "https://api-beijing.klingai.com" },
  ])(
    "saves Kling connection at $origin from $initialOrigin without replacing the existing API key",
    async ({ initialOrigin, origin }) => {
      const fixture = settingsFixture({ platform: "KLING", origin: initialOrigin });
      fixture.connections[0]!.capabilities = [];
      const writes: unknown[] = [];
      server.use(
        http.get("/api/v1/auth/me", () => HttpResponse.json({ id: "admin", role: "ADMIN" })),
        http.get("/api/v1/settings/media-connections", () => HttpResponse.json(fixture)),
        http.get("/api/v1/auth/csrf", () => HttpResponse.json({ headerName: "X-XSRF-TOKEN", token: "test" })),
        http.put("/api/v1/settings/media-connections/openai-1", async ({ request }) => {
          writes.push(await request.json());
          return HttpResponse.json(fixture);
        }),
      );
      mount();
      const user = userEvent.setup();
      await user.click(await screen.findByRole("tab", { name: "媒体连接" }));
      await user.click(await screen.findByRole("button", { name: "编辑连接" }));
      const dialog = screen.getByRole("dialog");
      const address = within(dialog).getByRole("textbox", { name: t("settings.mediaSettings.baseUrl") });
      expect(address).toHaveValue(initialOrigin ?? "");
      await user.clear(address);
      await user.type(address, origin);
      await user.click(within(dialog).getByRole("button", { name: "保存连接" }));
      await waitFor(() =>
        expect(writes).toEqual([{ expectedVersion: 1, name: "OpenAI", enabled: true, origin, apiKey: null }]),
      );
    },
  );

  it("publishes H3 with a fixed model, 2K default and per-type reference limits", async () => {
    const fixture = settingsFixture({ platform: "MINIMAX", origin: "https://api.minimax.cn" });
    fixture.connections[0]!.capabilities = [];
    const posted: unknown[] = [];
    server.use(
      http.get("/api/v1/auth/me", () => HttpResponse.json({ id: "admin", role: "ADMIN" })),
      http.get("/api/v1/settings/media-connections", () => HttpResponse.json(fixture)),
      http.get("/api/v1/auth/csrf", () => HttpResponse.json({ headerName: "X-XSRF-TOKEN", token: "test" })),
      http.post("/api/v1/settings/media-connections/openai-1/capabilities", async ({ request }) => {
        posted.push(await request.json());
        return HttpResponse.json(fixture);
      }),
    );
    mount();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("tab", { name: "媒体连接" }));
    await user.click(await screen.findByRole("button", { name: "发布能力" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByRole("textbox", { name: "固定模型" })).toHaveValue("MiniMax-H3");
    await user.type(within(dialog).getByRole("textbox", { name: "新能力名称" }), "MiniMax H3 2K");
    await user.click(within(dialog).getByRole("tab", { name: "默认参数" }));
    await selectValue(within(dialog).getByRole("combobox", { name: "默认分辨率" }), "1440p");
    await user.type(within(dialog).getByRole("spinbutton", { name: "默认视频时长（秒）" }), "6");
    await user.click(within(dialog).getByRole("tab", { name: "输入限制" }));
    await user.type(within(dialog).getByRole("spinbutton", { name: "最多参考视频数" }), "2");
    await user.type(within(dialog).getByRole("spinbutton", { name: "最多参考音频数量" }), "1");
    await user.click(within(dialog).getByRole("tab", { name: "估算价格" }));
    await user.type(within(dialog).getByRole("spinbutton", { name: "2K 单位价格" }), "0.3");
    await user.click(within(dialog).getByRole("button", { name: "发布能力" }));
    await waitFor(() =>
      expect(posted).toEqual([
        {
          name: "MiniMax H3 2K",
          adapterId: "MINIMAX_H3",
          settings: {
            httpTimeouts: syntheticHttpTimeouts,
            defaultParameters: { aspectRatio: "AUTO", videoResolution: "1440p" },
            defaultDurationSeconds: 6,
            maxReferenceVideos: 2,
            maxReferenceAudios: 1,
            pricingByResolution: { "1440p": { amount: "0.3", currency: "CNY", unit: "SECOND" } },
          },
        },
      ]),
    );
  });

  it("creates an official MiniMax connection with the selected regional endpoint", async () => {
    const posted: unknown[] = [];
    server.use(
      http.get("/api/v1/auth/me", () => HttpResponse.json({ id: "admin", role: "ADMIN" })),
      http.get("/api/v1/settings/media-connections", () =>
        HttpResponse.json({
          connections: [],
          httpTimeoutDefaults: syntheticHttpTimeoutDefaults,
          defaults: mockDefault,
        }),
      ),
      http.get("/api/v1/auth/csrf", () => HttpResponse.json({ headerName: "X-XSRF-TOKEN", token: "test" })),
      http.post("/api/v1/settings/media-connections", async ({ request }) => {
        posted.push(await request.json());
        return HttpResponse.json(settingsFixture({ platform: "MINIMAX", capabilities: [] }));
      }),
    );
    mount();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "添加连接" }));
    const dialog = screen.getByRole("dialog");
    await selectValue(within(dialog).getByRole("combobox", { name: "平台" }), "MINIMAX");
    const address = within(dialog).getByRole("textbox", { name: "MiniMax API 地址" });
    expect(address).toHaveValue("");
    await user.type(address, "https://api.minimax.io");
    await user.type(within(dialog).getByRole("textbox", { name: "连接名称" }), "MiniMax");
    await user.type(within(dialog).getByLabelText("API Key"), "synthetic-h3-key");
    await user.click(within(dialog).getByRole("button", { name: "添加连接" }));
    await waitFor(() =>
      expect(posted).toEqual([
        { name: "MiniMax", platform: "MINIMAX", origin: "https://api.minimax.io", apiKey: "synthetic-h3-key" },
      ]),
    );
  });

  it("shows platform-specific address guidance without submitting the connection", async () => {
    const requests: string[] = [];
    server.use(
      http.get("/api/v1/auth/me", () => HttpResponse.json({ id: "admin", role: "ADMIN" })),
      http.get("/api/v1/settings/media-connections", () =>
        HttpResponse.json({
          connections: [],
          httpTimeoutDefaults: syntheticHttpTimeoutDefaults,
          defaults: mockDefault,
        }),
      ),
      http.post("/api/v1/settings/media-connections", () => {
        requests.push("create");
        return HttpResponse.json(settingsFixture());
      }),
    );
    mount();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "添加连接" }));
    const dialog = screen.getByRole("dialog");
    const platforms = [
      ["COMFYUI", "ComfyUI HTTP 或 HTTPS 基地址", "ComfyUI 地址"],
      ["OPENAI", "系统不会自动补 /v1", "API Base URL（留空使用官方地址）"],
      ["GOOGLE", "服务商要求 /v1beta 时需显式填写", "API Base URL（留空使用官方地址）"],
      ["RUNNINGHUB", "不要添加 /v1、/openapi/v2", "RunningHub API 地址"],
      ["ARK", "已包含 /api/v3", "固定 API 地址"],
      ["VOLCENGINE", "固定 TTS 地址", "固定 API 地址"],
      ["AUTODL", "分组为 ComfyUI 的 Token", "固定 API 地址"],
    ] as const;
    for (const [platform, hint, label] of platforms) {
      await selectValue(within(dialog).getByRole("combobox", { name: "平台" }), platform);
      expect(within(dialog).getByRole("textbox", { name: label })).toBeInTheDocument();
      const help = within(dialog).getByRole("button", { name: "地址填写说明" });
      await user.hover(help);
      expect(await screen.findByRole("tooltip")).toHaveTextContent(hint);
      if (["COMFYUI", "OPENAI", "GOOGLE", "RUNNINGHUB"].includes(platform))
        expect(screen.getByRole("tooltip")).toHaveTextContent("明文传输");
      await user.keyboard("{Escape}");
      await waitFor(() => expect(screen.queryByRole("tooltip")).not.toBeInTheDocument());
    }
    const help = within(dialog).getByRole("button", { name: "地址填写说明" });
    await user.pointer([
      { keys: "[TouchA>]", target: help },
      { keys: "[/TouchA]", target: help },
    ]);
    expect(await screen.findByRole("tooltip")).toHaveTextContent("AutoDL");
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("tooltip")).not.toBeInTheDocument());
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(requests).toEqual([]);
  });

  it("submits a complete remote ComfyUI URL without a separate API key", async () => {
    const posted: unknown[] = [];
    const endpoint = "https://comfy.example.com/proxy/synthetic-key";
    server.use(
      http.get("/api/v1/auth/me", () => HttpResponse.json({ id: "admin", role: "ADMIN" })),
      http.get("/api/v1/settings/media-connections", () =>
        HttpResponse.json({
          connections: [],
          httpTimeoutDefaults: syntheticHttpTimeoutDefaults,
          defaults: mockDefault,
        }),
      ),
      http.get("/api/v1/auth/csrf", () => HttpResponse.json({ headerName: "X-XSRF-TOKEN", token: "test" })),
      http.post("/api/v1/settings/media-connections", async ({ request }) => {
        posted.push(await request.json());
        return HttpResponse.json(
          settingsFixture({
            platform: "COMFYUI",
            origin: "https://comfy.example.com/[configured-path]",
            capabilities: [],
          }),
        );
      }),
    );
    mount();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "添加连接" }));
    const dialog = screen.getByRole("dialog");
    await user.type(within(dialog).getByRole("textbox", { name: "连接名称" }), "Remote Comfy");
    await selectValue(within(dialog).getByRole("combobox", { name: "平台" }), "COMFYUI");
    expect(within(dialog).getByRole("textbox", { name: "ComfyUI 地址" })).toHaveAttribute(
      "placeholder",
      "服务器可访问的 ComfyUI 地址",
    );
    expect(
      within(dialog).getByText(
        "Docker 内的 127.0.0.1 指向容器自身。可使用下方本机发现，或填写服务器可访问的 ComfyUI 地址。",
      ),
    ).toBeVisible();
    await user.type(within(dialog).getByRole("textbox", { name: "ComfyUI 地址" }), endpoint);
    expect(within(dialog).queryByLabelText("API Key")).not.toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "添加连接" }));
    await waitFor(() =>
      expect(posted).toEqual([{ name: "Remote Comfy", platform: "COMFYUI", origin: endpoint, apiKey: null }]),
    );
  });

  it("preserves the saved ComfyUI endpoint when editing its redacted address", async () => {
    const posted: unknown[] = [];
    const origin = "https://comfy.example.com/[configured-path]";
    const fixture = settingsFixture({ platform: "COMFYUI", origin, capabilities: [] });
    server.use(
      http.get("/api/v1/auth/me", () => HttpResponse.json({ id: "admin", role: "ADMIN" })),
      http.get("/api/v1/settings/media-connections", () => HttpResponse.json(fixture)),
      http.get("/api/v1/auth/csrf", () => HttpResponse.json({ headerName: "X-XSRF-TOKEN", token: "test" })),
      http.put("/api/v1/settings/media-connections/openai-1", async ({ request }) => {
        posted.push(await request.json());
        return HttpResponse.json(fixture);
      }),
    );
    mount();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("tab", { name: "媒体连接" }));
    await user.click(await screen.findByRole("button", { name: "编辑连接" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByRole("textbox", { name: "ComfyUI 地址" })).toHaveValue(origin);
    await user.click(within(dialog).getByRole("button", { name: "保存连接" }));
    await waitFor(() =>
      expect(posted).toEqual([{ expectedVersion: 1, name: "OpenAI", enabled: true, origin, apiKey: null }]),
    );
  });

  it("lets administrators configure a RunningHub HTTPS origin outside the official domains", async () => {
    const posted: unknown[] = [];
    const fixture = settingsFixture({
      platform: "RUNNINGHUB",
      name: "RunningHub",
      origin: "https://custom-api.example.com",
      capabilities: [],
    });
    server.use(
      http.get("/api/v1/auth/me", () => HttpResponse.json({ id: "admin", role: "ADMIN" })),
      http.get("/api/v1/settings/media-connections", () =>
        HttpResponse.json({
          connections: [],
          httpTimeoutDefaults: syntheticHttpTimeoutDefaults,
          defaults: mockDefault,
        }),
      ),
      http.get("/api/v1/auth/csrf", () => HttpResponse.json({ headerName: "X-XSRF-TOKEN", token: "test" })),
      http.post("/api/v1/settings/media-connections", async ({ request }) => {
        posted.push(await request.json());
        return HttpResponse.json(fixture);
      }),
    );
    mount();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "添加连接" }));
    const dialog = screen.getByRole("dialog");
    await user.type(within(dialog).getByRole("textbox", { name: "连接名称" }), "RunningHub");
    await selectValue(within(dialog).getByRole("combobox", { name: "平台" }), "RUNNINGHUB");
    await user.type(
      within(dialog).getByRole("textbox", { name: "RunningHub API 地址" }),
      "https://custom-api.example.com",
    );
    await user.type(within(dialog).getByLabelText("API Key"), "fixture-key");
    await user.click(within(dialog).getByRole("button", { name: "添加连接" }));
    await waitFor(() =>
      expect(posted).toEqual([
        { name: "RunningHub", platform: "RUNNINGHUB", origin: "https://custom-api.example.com", apiKey: "fixture-key" },
      ]),
    );
  });
  it("imports a RunningHub app, previews its fields and publishes on explicit submit without a review option", async () => {
    const fixture = settingsFixture({
      platform: "RUNNINGHUB",
      name: "RunningHub",
      origin: "https://www.runninghub.ai",
      capabilities: [],
    });
    const published: unknown[] = [];
    const definition = {
      schemaVersion: 1,
      protocolVersion: "V2",
      targetType: "AI_APP",
      targetId: "123",
      usePersonalQueue: false,
      addMetadata: false,
      fields: [
        {
          key: "style",
          label: "创作风格",
          type: "SELECT",
          nodeId: "1",
          fieldName: "style",
          required: true,
          advanced: false,
          defaultValue: "photo",
          options: [
            { label: "写实", value: "photo" },
            { label: "插画", value: "illustration" },
          ],
        },
        {
          key: "strength",
          label: "强度",
          type: "NUMBER",
          nodeId: "2",
          fieldName: "strength",
          required: false,
          advanced: false,
          defaultValue: 1,
        },
      ],
      fixedBindings: [{ nodeId: "2", fieldName: "seed", value: 8 }],
      outputs: [{ kind: "IMAGE", primary: true, maxCount: 1 }],
    };
    server.use(
      http.get("/api/v1/auth/me", () => HttpResponse.json({ id: "admin", role: "ADMIN" })),
      http.get("/api/v1/settings/media-connections", () => HttpResponse.json(fixture)),
      http.get("/api/v1/auth/csrf", () => HttpResponse.json({ headerName: "X-XSRF-TOKEN", token: "test" })),
      http.post("/api/v1/settings/media-connections/openai-1/runninghub/preview", async ({ request }) => {
        expect(await request.json()).toEqual({ targetType: "AI_APP", targetId: "123", kind: "IMAGE_GENERATION" });
        return HttpResponse.json({
          definition,
          warnings: ["确认字段后发布"],
          recommendedFieldKeys: [],
          targetName: "远程应用名称",
        });
      }),
      http.post("/api/v1/settings/media-connections/openai-1/capabilities", async ({ request }) => {
        published.push(await request.json());
        return HttpResponse.json(fixture);
      }),
    );
    mount();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("tab", { name: "媒体连接" }));
    await user.click(await screen.findByRole("button", { name: "发布能力" }));
    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveClass("runninghub-capability-dialog");
    await user.type(within(dialog).getByRole("textbox", { name: "新能力名称" }), "背景应用");
    await selectValue(within(dialog).getByRole("combobox", { name: "目标类型" }), "AI_APP");
    await user.type(within(dialog).getByRole("textbox", { name: "真实目标 ID" }), "123");
    await user.click(within(dialog).getByRole("button", { name: "自动发现参数" }));
    await within(dialog).findByText("确认字段后发布");
    expect(within(dialog).getByRole("textbox", { name: "新能力名称" })).toHaveValue("背景应用");
    await clickControl(within(dialog).getByRole("button", { name: "选择节点" }));
    await clickControl(screen.getByRole("menuitem", { name: "全选节点" }));
    await user.keyboard("{Escape}");
    const importedField = within(dialog).getByRole("row", { name: "创作风格" });
    await user.click(within(importedField).getByRole("checkbox", { name: "暴露参数 · 创作风格" }));
    expect(importedField).toBeVisible();
    expect(within(dialog).getByRole("button", { name: "选择节点" })).toHaveAttribute(
      "title",
      "节点 1 · 创作风格 · 节点 2 · 强度",
    );
    await user.click(within(importedField).getByRole("button", { name: "更多设置" }));
    expect(within(importedField).getByRole("textbox", { name: "节点字段" })).toHaveValue("style");
    expect(within(importedField).getByRole("combobox", { name: "默认值" })).toHaveValue("0");
    await clickControl(within(dialog).getByRole("button", { name: "选择节点" }));
    expect(screen.getByRole("menuitemcheckbox", { name: "节点 1 · 创作风格" })).toHaveAttribute("aria-checked", "true");
    await clickControl(screen.getByRole("menuitemcheckbox", { name: "节点 2 · 强度" }));
    await user.keyboard("{Escape}");
    await user.click(within(dialog).getByText("创作者表单预览 · 离线"));
    expect(await within(dialog).findByRole("combobox", { name: "创作风格 *" })).toHaveValue("0");
    expect(within(dialog).queryByRole("spinbutton", { name: "强度" })).not.toBeInTheDocument();
    await user.click(within(dialog).getByRole("combobox", { name: "创作风格 *" }));
    expect(screen.getByRole("option", { name: "写实" })).toBeInTheDocument();
    await user.keyboard("{Escape}");
    expect(
      within(dialog).queryByRole("checkbox", { name: "已核对开放字段、素材格式与输出映射" }),
    ).not.toBeInTheDocument();
    expect(published).toEqual([]);
    await user.click(within(dialog).getByRole("button", { name: "发布能力" }));
    await waitFor(() =>
      expect(published).toEqual([
        {
          name: "背景应用",
          adapterId: "RUNNINGHUB_IMAGE",
          settings: {
            httpTimeouts: syntheticHttpTimeouts,
            runningHub: { ...definition, fields: [definition.fields[0]], fixedBindings: [] },
          },
        },
      ]),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it.each(["AI_APP", "WORKFLOW"] as const)(
    "excludes unchecked RunningHub %s nodes from the saved capability and reopening",
    async targetType => {
      const definition: NonNullable<MediaCapability["settings"]["runningHub"]> = {
        schemaVersion: 1,
        protocolVersion: "V2",
        targetType,
        targetId: "123",
        usePersonalQueue: false,
        addMetadata: false,
        fields: [
          {
            key: "prompt",
            label: "提示词",
            type: "STRING",
            nodeId: "1",
            fieldName: "text",
            required: false,
            advanced: false,
          },
          {
            key: "strength",
            label: "强度",
            type: "NUMBER",
            nodeId: "2",
            fieldName: "strength",
            defaultValue: 1,
            required: false,
            advanced: false,
          },
        ],
        fixedBindings: [{ nodeId: "2", fieldName: "seed", value: 8 }],
        outputs: [{ nodeId: "2", kind: "IMAGE", primary: true, maxCount: 1 }],
        nodeOptions: [{ nodeId: "2", label: "输出图片" }],
        importSource:
          targetType === "WORKFLOW"
            ? { "2": { inputs: { strength: 1, seed: 8 } } }
            : [{ nodeId: "2", fieldName: "strength", fieldValue: 1 }],
      };
      const savedDefinition = { ...definition, fields: [definition.fields[0]!], fixedBindings: [] };
      let fixture = settingsFixture(
        { platform: "RUNNINGHUB", name: "RunningHub" },
        {
          adapterId: "RUNNINGHUB_IMAGE",
          settings: { runningHub: definition },
        },
      );
      const writes: unknown[] = [];
      server.use(
        http.get("/api/v1/auth/me", () => HttpResponse.json({ id: "admin", role: "ADMIN" })),
        http.get("/api/v1/settings/media-connections", () => HttpResponse.json(fixture)),
        http.get("/api/v1/auth/csrf", () => HttpResponse.json({ headerName: "X-XSRF-TOKEN", token: "test" })),
        http.put("/api/v1/settings/media-connections/openai-1/capabilities/portrait", async ({ request }) => {
          writes.push(await request.json());
          fixture = settingsFixture(
            { platform: "RUNNINGHUB", name: "RunningHub" },
            {
              adapterId: "RUNNINGHUB_IMAGE",
              settings: { runningHub: savedDefinition },
              version: 5,
              capabilityVersion: 3,
            },
          );
          return HttpResponse.json(fixture);
        }),
      );
      mount();
      const user = userEvent.setup();
      await user.click(await screen.findByRole("tab", { name: "已发布能力" }));
      await user.click(await screen.findByRole("button", { name: "编辑能力参数" }));
      const dialog = screen.getByRole("dialog");
      await clickControl(within(dialog).getByRole("button", { name: "选择节点" }));
      await clickControl(screen.getByRole("menuitemcheckbox", { name: "节点 2 · 强度" }));
      await user.keyboard("{Escape}");
      expect(within(dialog).queryByRole("row", { name: "强度" })).not.toBeInTheDocument();
      await user.click(within(dialog).getByText("创作者表单预览 · 离线"));
      expect(within(dialog).queryByRole("spinbutton", { name: "强度" })).not.toBeInTheDocument();
      await user.click(within(dialog).getByRole("button", { name: "保存能力" }));
      await waitFor(() =>
        expect(writes).toEqual([
          {
            expectedVersion: 4,
            name: "Portrait",
            enabled: true,
            adapterId: "RUNNINGHUB_IMAGE",
            settings: { runningHub: savedDefinition },
          },
        ]),
      );
      await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
      await user.click(screen.getByRole("button", { name: "编辑能力参数" }));
      const reopened = screen.getByRole("dialog");
      expect(within(reopened).getByRole("row", { name: "提示词" })).toBeVisible();
      expect(within(reopened).queryByRole("row", { name: "强度" })).not.toBeInTheDocument();
      expect(within(reopened).getByRole("combobox", { name: "输出节点" })).toHaveTextContent("节点 2 · 输出图片");
    },
  );

  it("clears all RunningHub mappings without validating unchecked drafts and retains the selection across failed saves", async () => {
    const definition: NonNullable<MediaCapability["settings"]["runningHub"]> = {
      schemaVersion: 1,
      protocolVersion: "V2",
      targetType: "WORKFLOW",
      targetId: "123",
      usePersonalQueue: false,
      addMetadata: false,
      fields: [
        {
          key: "strength",
          label: "强度",
          type: "NUMBER",
          nodeId: "2",
          fieldName: "strength",
          defaultValue: 1,
          required: false,
          advanced: false,
        },
      ],
      fixedBindings: [{ nodeId: "2", fieldName: "seed", value: 8 }],
      outputs: [{ nodeId: "2", kind: "IMAGE", primary: true, maxCount: 1 }],
    };
    const fixture = settingsFixture(
      { platform: "RUNNINGHUB" },
      { adapterId: "RUNNINGHUB_IMAGE", settings: { runningHub: definition } },
    );
    const writes: unknown[] = [];
    server.use(
      http.get("/api/v1/auth/me", () => HttpResponse.json({ id: "admin", role: "ADMIN" })),
      http.get("/api/v1/settings/media-connections", () => HttpResponse.json(fixture)),
      http.get("/api/v1/auth/csrf", () => HttpResponse.json({ headerName: "X-XSRF-TOKEN", token: "test" })),
      http.put("/api/v1/settings/media-connections/openai-1/capabilities/portrait", async ({ request }) => {
        writes.push(await request.json());
        return writes.length === 1
          ? HttpResponse.json(
              { detail: "Unavailable", code: "SYNTHETIC_FAILURE", status: 503 },
              {
                status: 503,
                headers: { "Content-Type": "application/problem+json" },
              },
            )
          : HttpResponse.json(fixture);
      }),
    );
    mount();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("tab", { name: "已发布能力" }));
    await user.click(await screen.findByRole("button", { name: "编辑能力参数" }));
    const dialog = screen.getByRole("dialog");
    const input = within(within(dialog).getByRole("row", { name: "强度" })).getByRole("textbox", { name: "默认值" });
    fireEvent.change(input, { target: { value: "invalid" } });
    fireEvent.blur(input);
    await user.click(within(dialog).getByRole("button", { name: "编辑参数 · 固定字段 · seed" }));
    const fixed = within(dialog).getByRole("textbox", { name: "固定值（JSON 标量）" });
    fireEvent.change(fixed, { target: { value: "invalid" } });
    fireEvent.blur(fixed);
    async function choose(action: string) {
      await clickControl(within(dialog).getByRole("button", { name: "选择节点" }));
      await clickControl(screen.getByRole("menuitem", { name: action }));
      await user.keyboard("{Escape}");
    }
    await choose("清空选择");
    expect(input).not.toBeInTheDocument();
    expect(fixed).not.toBeInTheDocument();
    fireEvent.change(within(dialog).getByRole("textbox", { name: "真实目标 ID" }), { target: { value: "321" } });
    const save = within(dialog).getByRole("button", { name: "保存能力" });
    await user.click(save);
    expect(await within(dialog).findByText("Unavailable")).toBeInTheDocument();
    expect(writes).toEqual([
      {
        expectedVersion: 4,
        name: "Portrait",
        enabled: true,
        adapterId: "RUNNINGHUB_IMAGE",
        settings: { runningHub: { ...definition, targetId: "321", fields: [], fixedBindings: [] } },
      },
    ]);
    await choose("全选节点");
    await user.click(within(dialog).getByRole("button", { name: "编辑参数 · 强度" }));
    const restoredInput = within(within(dialog).getByRole("row", { name: "强度" })).getByRole("textbox", {
      name: "默认值",
    });
    expect(restoredInput).toHaveValue("invalid");
    expect(restoredInput).toBeEnabled();
    await user.click(within(dialog).getByRole("button", { name: "编辑参数 · 固定字段 · seed" }));
    const restoredFixed = within(dialog).getByRole("textbox", { name: "固定值（JSON 标量）" });
    expect(restoredFixed).toHaveValue("invalid");
    expect(restoredFixed).toBeEnabled();
    await choose("清空选择");
    await user.click(save);
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(writes).toHaveLength(2);
    expect(writes[1]).toEqual(writes[0]);
  });

  it.each([
    { targetType: "AI_APP" as const, targetName: "合成绘图应用" },
    { targetType: "WORKFLOW" as const, targetName: "合成绘图工作流" },
    { targetType: "WORKFLOW" as const, targetName: null },
  ])(
    "autofills an empty capability name from $targetType discovery when its name is available ($targetName)",
    async ({ targetType, targetName }) => {
      const definition = {
        schemaVersion: 1,
        protocolVersion: "V2",
        targetType,
        targetId: "123",
        usePersonalQueue: false,
        addMetadata: false,
        fields: [
          {
            key: "prompt",
            label: "创作提示",
            type: "STRING",
            source: "PROMPT",
            nodeId: "1",
            fieldName: "text",
            required: false,
            advanced: false,
          },
        ],
        outputs: [{ kind: "IMAGE", primary: true, maxCount: 1 }],
      };
      const fixture = settingsFixture({ platform: "RUNNINGHUB", capabilities: [] });
      const writes: unknown[] = [];
      server.use(
        http.get("/api/v1/auth/me", () => HttpResponse.json({ id: "admin", role: "ADMIN" })),
        http.get("/api/v1/settings/media-connections", () => HttpResponse.json(fixture)),
        http.get("/api/v1/auth/csrf", () => HttpResponse.json({ headerName: "X-XSRF-TOKEN", token: "test" })),
        http.post("/api/v1/settings/media-connections/openai-1/runninghub/preview", async ({ request }) => {
          expect(await request.json()).toEqual({ targetType, targetId: "123", kind: "IMAGE_GENERATION" });
          return HttpResponse.json({ definition, warnings: [], recommendedFieldKeys: ["prompt"], targetName });
        }),
        http.post("/api/v1/settings/media-connections/openai-1/capabilities", async ({ request }) => {
          writes.push(await request.json());
          return HttpResponse.json(fixture);
        }),
      );
      mount();
      const user = userEvent.setup();
      await user.click(await screen.findByRole("tab", { name: "媒体连接" }));
      await user.click(await screen.findByRole("button", { name: "发布能力" }));
      const dialog = screen.getByRole("dialog");
      const name = within(dialog).getByRole("textbox", { name: "新能力名称" });
      expect(name).toHaveValue("");
      await selectValue(within(dialog).getByRole("combobox", { name: "目标类型" }), targetType);
      await user.type(within(dialog).getByRole("textbox", { name: "真实目标 ID" }), "123");
      await user.click(within(dialog).getByRole("button", { name: "自动发现参数" }));
      await within(dialog).findByRole("row", { name: "创作提示" });
      expect(name).toHaveValue(targetName ?? "");
      if (!targetName) await user.type(name, "手动命名");
      await user.click(within(dialog).getByRole("button", { name: "发布能力" }));
      await waitFor(() =>
        expect(writes).toEqual([
          {
            name: targetName ?? "手动命名",
            adapterId: "RUNNINGHUB_IMAGE",
            settings: {
              httpTimeouts: syntheticHttpTimeouts,
              runningHub: definition,
            },
          },
        ]),
      );
    },
  );

  it("preserves a capability name typed while automatic discovery is still pending", async () => {
    const fixture = settingsFixture({ platform: "RUNNINGHUB", capabilities: [] });
    const discovery = { requested: false, release: () => {} };
    const responseGate = new Promise<void>(resolve => {
      discovery.release = resolve;
    });
    server.use(
      http.get("/api/v1/auth/me", () => HttpResponse.json({ id: "admin", role: "ADMIN" })),
      http.get("/api/v1/settings/media-connections", () => HttpResponse.json(fixture)),
      http.get("/api/v1/auth/csrf", () => HttpResponse.json({ headerName: "X-XSRF-TOKEN", token: "test" })),
      http.post("/api/v1/settings/media-connections/openai-1/runninghub/preview", async () => {
        discovery.requested = true;
        await responseGate;
        return HttpResponse.json({
          definition: {
            schemaVersion: 1,
            protocolVersion: "V2",
            targetType: "WORKFLOW",
            targetId: "123",
            usePersonalQueue: false,
            addMetadata: false,
            fields: [
              {
                key: "prompt",
                label: "创作提示",
                type: "STRING",
                source: "PROMPT",
                nodeId: "1",
                fieldName: "text",
                required: false,
                advanced: false,
              },
            ],
            outputs: [{ kind: "IMAGE", primary: true, maxCount: 1 }],
          },
          warnings: [],
          recommendedFieldKeys: ["prompt"],
          targetName: "远程工作流名称",
        });
      }),
    );
    try {
      mount();
      const user = userEvent.setup();
      await user.click(await screen.findByRole("tab", { name: "媒体连接" }));
      await user.click(await screen.findByRole("button", { name: "发布能力" }));
      const dialog = screen.getByRole("dialog");
      await user.type(within(dialog).getByRole("textbox", { name: "真实目标 ID" }), "123");
      await user.click(within(dialog).getByRole("button", { name: "自动发现参数" }));
      await waitFor(() => expect(discovery.requested).toBe(true));
      const name = within(dialog).getByRole("textbox", { name: "新能力名称" });
      expect(name).toBeEnabled();
      expect(within(dialog).getByRole("button", { name: "发布能力" })).toBeDisabled();
      expect(within(dialog).getByRole("button", { name: "关闭窗口" })).toBeDisabled();
      expect(within(dialog).getByRole("combobox", { name: "主输出类型" })).toBeDisabled();
      await user.type(name, "请求期间手动命名");
      discovery.release();
      await within(dialog).findByRole("row", { name: "创作提示" });
      expect(name).toHaveValue("请求期间手动命名");
    } finally {
      discovery.release();
    }
  });

  it("publishes suggested creation inputs and preserves field choices after a save failure", async () => {
    const definition: NonNullable<MediaCapability["settings"]["runningHub"]> = {
      schemaVersion: 1,
      protocolVersion: "V2",
      targetType: "WORKFLOW",
      targetId: "123",
      usePersonalQueue: false,
      addMetadata: false,
      fields: [
        {
          key: "prompt",
          label: "场景提示",
          type: "STRING",
          source: "PROMPT",
          nodeId: "1",
          fieldName: "text",
          defaultValue: "scene",
          required: false,
          advanced: false,
        },
        {
          key: "seed",
          label: "随机种子",
          type: "INTEGER",
          nodeId: "1",
          fieldName: "seed",
          defaultValue: 42,
          required: false,
          advanced: false,
        },
        {
          key: "image",
          label: "参考图片",
          type: "IMAGE",
          nodeId: "2",
          fieldName: "image",
          required: false,
          advanced: false,
        },
        {
          key: "ratio",
          label: "画幅",
          type: "SELECT",
          source: "PARAMETER",
          nodeId: "3",
          fieldName: "aspect_ratio",
          defaultValue: "16:9",
          options: [
            { label: "横屏", value: "16:9" },
            { label: "竖屏", value: "9:16" },
          ],
          required: false,
          advanced: false,
        },
      ],
      outputs: [{ kind: "IMAGE", primary: true, maxCount: 1 }],
    };
    const fixture = settingsFixture({ platform: "RUNNINGHUB", capabilities: [] });
    const writes: unknown[] = [];
    server.use(
      http.get("/api/v1/auth/me", () => HttpResponse.json({ id: "admin", role: "ADMIN" })),
      http.get("/api/v1/settings/media-connections", () => HttpResponse.json(fixture)),
      http.get("/api/v1/auth/csrf", () => HttpResponse.json({ headerName: "X-XSRF-TOKEN", token: "test" })),
      http.post("/api/v1/settings/media-connections/openai-1/runninghub/preview", () =>
        HttpResponse.json({ definition, warnings: [], recommendedFieldKeys: ["prompt", "image", "ratio"] }),
      ),
      http.post("/api/v1/settings/media-connections/openai-1/capabilities", async ({ request }) => {
        writes.push(await request.json());
        return writes.length === 1
          ? HttpResponse.json({ detail: "合成保存失败" }, { status: 503 })
          : HttpResponse.json(fixture);
      }),
    );
    mount();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("tab", { name: "媒体连接" }));
    await user.click(await screen.findByRole("button", { name: "发布能力" }));
    const dialog = screen.getByRole("dialog");
    await user.type(within(dialog).getByRole("textbox", { name: "新能力名称" }), "智能工作流");
    await user.type(within(dialog).getByRole("textbox", { name: "真实目标 ID" }), "123");
    await user.click(within(dialog).getByRole("button", { name: "自动发现参数" }));
    await user.click(await within(dialog).findByRole("button", { name: "编辑参数 · 随机种子" }));
    const seed = within(dialog).getByRole("row", { name: "随机种子" });
    expect(within(seed).getByRole("checkbox", { name: "暴露参数 · 随机种子" })).not.toBeChecked();
    await user.click(within(dialog).getByText("创作者表单预览 · 离线"));
    expect(within(dialog).queryByRole("spinbutton", { name: "随机种子" })).not.toBeInTheDocument();
    expect(within(dialog).getByRole("combobox", { name: "画幅" })).toHaveValue("0");
    const publish = within(dialog).getByRole("button", { name: "发布能力" });
    await user.click(publish);
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0]).toEqual({
      name: "智能工作流",
      adapterId: "RUNNINGHUB_IMAGE",
      settings: {
        httpTimeouts: syntheticHttpTimeouts,
        runningHub: { ...definition, fields: [definition.fields[0], definition.fields[2], definition.fields[3]] },
      },
    });
    await waitFor(() => expect(publish).toBeEnabled());
    expect(within(seed).getByRole("checkbox", { name: "暴露参数 · 随机种子" })).not.toBeChecked();
    await user.click(publish);
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(writes).toHaveLength(2);
    expect(writes[1]).toEqual(writes[0]);
  });

  it("requires repairing a RunningHub visibility condition when its parent node is unchecked", async () => {
    const definition: NonNullable<MediaCapability["settings"]["runningHub"]> = {
      schemaVersion: 1,
      protocolVersion: "V2",
      targetType: "WORKFLOW",
      targetId: "123",
      usePersonalQueue: false,
      addMetadata: false,
      fields: [
        {
          key: "mode",
          label: "模式",
          type: "BOOLEAN",
          nodeId: "1",
          fieldName: "mode",
          defaultValue: true,
          required: false,
          advanced: false,
        },
        {
          key: "strength",
          label: "强度",
          type: "NUMBER",
          nodeId: "2",
          fieldName: "strength",
          defaultValue: 1,
          required: false,
          advanced: false,
          enabledWhen: { field: "mode", value: true },
        },
      ],
      outputs: [{ kind: "IMAGE", primary: true, maxCount: 1 }],
    };
    const fixture = settingsFixture(
      { platform: "RUNNINGHUB" },
      { adapterId: "RUNNINGHUB_IMAGE", settings: { runningHub: definition } },
    );
    const writes: unknown[] = [];
    server.use(
      http.get("/api/v1/auth/me", () => HttpResponse.json({ id: "admin", role: "ADMIN" })),
      http.get("/api/v1/settings/media-connections", () => HttpResponse.json(fixture)),
      http.get("/api/v1/auth/csrf", () => HttpResponse.json({ headerName: "X-XSRF-TOKEN", token: "test" })),
      http.put("/api/v1/settings/media-connections/openai-1/capabilities/portrait", async ({ request }) => {
        writes.push(await request.json());
        return HttpResponse.json(fixture);
      }),
    );
    mount();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("tab", { name: "已发布能力" }));
    await user.click(await screen.findByRole("button", { name: "编辑能力参数" }));
    const dialog = screen.getByRole("dialog");
    await clickControl(within(dialog).getByRole("button", { name: "选择节点" }));
    await clickControl(screen.getByRole("menuitemcheckbox", { name: "节点 1 · 模式" }));
    await user.keyboard("{Escape}");
    await user.click(within(dialog).getByRole("button", { name: "保存能力" }));
    expect(
      await within(dialog).findByText("“强度”的显示条件引用了未暴露的字段，请勾选该字段及其节点或修改显示条件。"),
    ).toBeInTheDocument();
    expect(writes).toEqual([]);
    await user.click(
      within(within(dialog).getByRole("row", { name: "强度" })).getByRole("button", { name: "更多设置" }),
    );
    await selectValue(within(dialog).getByRole("combobox", { name: "显示条件" }), "");
    await user.click(within(dialog).getByRole("button", { name: "保存能力" }));
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0]).toEqual({
      expectedVersion: 4,
      name: "Portrait",
      enabled: true,
      adapterId: "RUNNINGHUB_IMAGE",
      settings: { runningHub: { ...definition, fields: [{ ...definition.fields[1], enabledWhen: null }] } },
    });
  });

  it("validates and saves an edited workflow on explicit submit, preserving failed drafts until an explicit retry", async () => {
    const definition: NonNullable<MediaCapability["settings"]["runningHub"]> = {
      schemaVersion: 1,
      protocolVersion: "V2",
      targetType: "WORKFLOW",
      targetId: "123",
      usePersonalQueue: false,
      addMetadata: false,
      fields: [],
      outputs: [{ kind: "IMAGE", primary: true, maxCount: 1 }],
    };
    const fixture = settingsFixture(
      { platform: "RUNNINGHUB", name: "RunningHub" },
      {
        adapterId: "RUNNINGHUB_IMAGE",
        settings: { runningHub: definition },
      },
    );
    const writes: unknown[] = [];
    server.use(
      http.get("/api/v1/auth/me", () => HttpResponse.json({ id: "admin", role: "ADMIN" })),
      http.get("/api/v1/settings/media-connections", () => HttpResponse.json(fixture)),
      http.get("/api/v1/auth/csrf", () => HttpResponse.json({ headerName: "X-XSRF-TOKEN", token: "test" })),
      http.put("/api/v1/settings/media-connections/openai-1/capabilities/portrait", async ({ request }) => {
        writes.push(await request.json());
        return writes.length === 1
          ? HttpResponse.json(
              { title: "Unavailable", detail: "Unavailable", code: "SYNTHETIC_FAILURE", status: 503 },
              {
                status: 503,
                headers: { "Content-Type": "application/problem+json" },
              },
            )
          : HttpResponse.json(fixture);
      }),
    );
    mount();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("tab", { name: "已发布能力" }));
    await user.click(await screen.findByRole("button", { name: "编辑能力参数" }));
    const dialog = screen.getByRole("dialog");
    const name = within(dialog).getByRole("textbox", { name: "能力名称" });
    await user.clear(name);
    await user.type(name, "Updated workflow");
    const target = within(dialog).getByRole("textbox", { name: "真实目标 ID" });
    await user.clear(target);
    await user.type(target, "invalid");
    expect(
      within(dialog).queryByRole("checkbox", { name: "已核对开放字段、素材格式与输出映射" }),
    ).not.toBeInTheDocument();
    const save = within(dialog).getByRole("button", { name: "保存能力" });
    await user.click(save);
    expect(target).toBeInvalid();
    expect(writes).toEqual([]);

    await user.clear(target);
    await user.type(target, "321");
    expect(writes).toEqual([]);
    await user.click(save);
    expect(await within(dialog).findByText("Unavailable")).toBeInTheDocument();
    expect(screen.getByRole("dialog")).toBe(dialog);
    expect(name).toHaveValue("Updated workflow");
    expect(target).toHaveValue("321");
    expect(writes).toEqual([
      {
        expectedVersion: 4,
        name: "Updated workflow",
        enabled: true,
        adapterId: "RUNNINGHUB_IMAGE",
        settings: { runningHub: { ...definition, targetId: "321" } },
      },
    ]);

    expect(writes).toHaveLength(1);
    await user.click(save);
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(writes).toHaveLength(2);
    expect(writes[1]).toEqual(writes[0]);
  });

  it.each(["AI_APP", "WORKFLOW"] as const)(
    "edits saved RunningHub %s mappings and reopens the saved values without rediscovery",
    async targetType => {
      const definition: NonNullable<MediaCapability["settings"]["runningHub"]> = {
        schemaVersion: 1,
        protocolVersion: "V2",
        targetType,
        targetId: "123",
        usePersonalQueue: false,
        addMetadata: false,
        fields: [
          {
            key: "prompt",
            label: "画面提示",
            nodeId: "10",
            fieldName: "text",
            type: "STRING",
            source: "PROMPT",
            defaultValue: "合成提示",
            required: false,
            advanced: false,
          },
          {
            key: "seconds",
            label: "视频时长",
            nodeId: "20",
            fieldName: "seconds",
            type: "INTEGER",
            source: "DURATION_SECONDS",
            defaultValue: 4,
            required: false,
            advanced: false,
          },
          {
            key: "video",
            label: "来源视频",
            nodeId: "20",
            fieldName: "video",
            type: "VIDEO",
            source: "PARAMETER",
            resourceFormat: "FILE_NAME",
            required: true,
            advanced: false,
          },
        ],
        fixedBindings: [{ nodeId: "30", fieldName: "enabled", value: false, encoding: "NATIVE" }],
        outputs: [
          { nodeId: "99", kind: "VIDEO", primary: true, maxCount: 2 },
          { nodeId: "100", kind: "AUDIO", primary: false, maxCount: 1 },
        ],
        nodeOptions: [
          { nodeId: "99", label: "原视频输出" },
          { nodeId: "101", label: "新视频输出" },
        ],
        importSource:
          targetType === "WORKFLOW"
            ? { "99": { class_type: "SaveVideo", inputs: { video: ["20", 0] } } }
            : [{ nodeId: "10", fieldName: "text", fieldType: "STRING", fieldValue: "合成提示" }],
      };
      const savedDefinition = {
        ...definition,
        fields: definition.fields.map(field =>
          field.key === "prompt" ? { ...field, defaultValue: "修改后的合成提示" } : field,
        ),
        outputs: definition.outputs.map(output => (output.primary ? { ...output, nodeId: "101" } : output)),
      };
      let fixture = settingsFixture(
        { platform: "RUNNINGHUB", name: "RunningHub" },
        {
          adapterId: "RUNNINGHUB_VIDEO",
          kind: "VIDEO_GENERATION",
          settings: { runningHub: definition },
        },
      );
      const writes: unknown[] = [];
      const discoveryRequests: unknown[] = [];
      server.use(
        http.get("/api/v1/auth/me", () => HttpResponse.json({ id: "admin", role: "ADMIN" })),
        http.get("/api/v1/settings/media-connections", () => HttpResponse.json(fixture)),
        http.get("/api/v1/auth/csrf", () => HttpResponse.json({ headerName: "X-XSRF-TOKEN", token: "test" })),
        http.post("/api/v1/settings/media-connections/openai-1/runninghub/preview", async ({ request }) => {
          discoveryRequests.push(await request.json());
          return HttpResponse.json({ definition, warnings: [], recommendedFieldKeys: [] });
        }),
        http.put("/api/v1/settings/media-connections/openai-1/capabilities/portrait", async ({ request }) => {
          writes.push(await request.json());
          fixture = settingsFixture(
            { platform: "RUNNINGHUB", name: "RunningHub" },
            {
              adapterId: "RUNNINGHUB_VIDEO",
              kind: "VIDEO_GENERATION",
              version: 5,
              capabilityVersion: 3,
              settings: { runningHub: savedDefinition },
            },
          );
          return HttpResponse.json(fixture);
        }),
      );
      mount();
      const user = userEvent.setup();
      await user.click(await screen.findByRole("tab", { name: "已发布能力" }));
      await user.click(await screen.findByRole("button", { name: "编辑能力参数" }));
      const dialog = screen.getByRole("dialog");
      expect(within(dialog).getByRole("combobox", { name: "目标类型" })).toHaveValue(targetType);
      expect(within(dialog).getByRole("textbox", { name: "真实目标 ID" })).toHaveValue("123");
      expect(within(dialog).getByRole("button", { name: "选择节点" })).toHaveAttribute(
        "title",
        "节点 10 · 画面提示 · 节点 20 · 视频时长 · 节点 30",
      );
      const prompt = within(dialog).getByRole("row", { name: "画面提示" });
      expect(prompt).toBeVisible();
      await user.click(within(prompt).getByRole("button", { name: "更多设置" }));
      expect(within(prompt).getByRole("textbox", { name: "节点 ID" })).toHaveValue("10");
      expect(within(prompt).getByRole("textbox", { name: "节点字段" })).toHaveValue("text");
      expect(within(prompt).getByRole("combobox", { name: "输入来源" })).toHaveValue("PROMPT");
      const promptDefault = within(prompt).getByRole("textbox", { name: "默认值" });
      expect(promptDefault).toHaveValue("合成提示");
      await user.click(within(dialog).getByRole("button", { name: "编辑参数 · 视频时长" }));
      const duration = within(dialog).getByRole("row", { name: "视频时长" });
      expect(within(duration).getByRole("combobox", { name: "输入来源" })).toHaveValue("DURATION_SECONDS");
      expect(within(duration).getByRole("textbox", { name: "默认值" })).toHaveValue("4");
      await user.click(within(dialog).getByRole("button", { name: "编辑参数 · 来源视频" }));
      const video = within(dialog).getByRole("row", { name: "来源视频" });
      expect(within(video).getByRole("combobox", { name: "上传后的引用格式" })).toHaveValue("FILE_NAME");
      await user.click(within(dialog).getByRole("button", { name: "编辑参数 · 固定字段 · enabled" }));
      expect(within(dialog).getByRole("textbox", { name: "固定节点 ID" })).toHaveValue("30");
      expect(within(dialog).getByRole("textbox", { name: "固定字段" })).toHaveValue("enabled");
      expect(within(dialog).getByRole("textbox", { name: "固定值（JSON 标量）" })).toHaveValue("false");
      const outputs = within(dialog).getByRole("table", { name: "输出映射" });
      expect(
        within(outputs)
          .getAllByRole("combobox", { name: "输出节点" })
          .map(input => (input as HTMLInputElement).value),
      ).toEqual(["99", "100"]);
      expect(
        within(outputs)
          .getAllByRole("combobox", { name: "媒体类型" })
          .map(input => (input as HTMLInputElement).value),
      ).toEqual(["VIDEO", "AUDIO"]);
      expect(
        within(outputs)
          .getAllByRole("spinbutton", { name: "最多结果数" })
          .map(input => (input as HTMLInputElement).value),
      ).toEqual(["2", "1"]);
      expect(discoveryRequests).toEqual([]);

      await user.click(within(dialog).getByRole("button", { name: "编辑参数 · 画面提示" }));
      const editablePrompt = within(within(dialog).getByRole("row", { name: "画面提示" })).getByRole("textbox", {
        name: "默认值",
      });
      await user.clear(editablePrompt);
      await user.type(editablePrompt, "修改后的合成提示");
      await selectValue(within(outputs).getAllByRole("combobox", { name: "输出节点" })[0]!, "101");
      await user.click(within(dialog).getByRole("button", { name: "保存能力" }));
      await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
      expect(writes).toEqual([
        {
          expectedVersion: 4,
          name: "Portrait",
          enabled: true,
          adapterId: "RUNNINGHUB_VIDEO",
          settings: { runningHub: savedDefinition },
        },
      ]);
      await user.click(screen.getByRole("button", { name: "编辑能力参数" }));
      const reopened = screen.getByRole("dialog");
      await user.click(within(reopened).getByText("导入 / 已保存的 JSON"));
      expect(
        JSON.parse(
          (
            within(reopened).getByRole("textbox", {
              name: "nodeInfoList 或 ComfyUI API-format JSON",
            }) as HTMLTextAreaElement
          ).value,
        ),
      ).toEqual(definition.importSource);
      expect(within(reopened).getByRole("button", { name: "选择节点" })).toHaveAttribute(
        "title",
        "节点 10 · 画面提示 · 节点 20 · 视频时长 · 节点 30",
      );
      expect(
        within(within(reopened).getByRole("row", { name: "画面提示" })).getByRole("textbox", { name: "默认值" }),
      ).toHaveValue("修改后的合成提示");
      await user.click(within(reopened).getByRole("button", { name: "编辑参数 · 固定字段 · enabled" }));
      expect(within(reopened).getByRole("textbox", { name: "固定值（JSON 标量）" })).toHaveValue("false");
      expect(within(reopened).getAllByRole("combobox", { name: "输出节点" })[0]).toHaveTextContent(
        "节点 101 · 新视频输出",
      );
      await clickControl(within(reopened).getAllByRole("combobox", { name: "输出节点" })[0]!);
      expect(screen.getByRole("option", { name: "节点 99 · 原视频输出" })).toBeInTheDocument();
      await user.keyboard("{Escape}");
      expect(discoveryRequests).toEqual([]);
    },
  );

  it.each(["VIDEO", "AUDIO"] as const)(
    "saves a changed %s primary output and preserves the workflow fields",
    async kind => {
      const definition: NonNullable<MediaCapability["settings"]["runningHub"]> = {
        schemaVersion: 1,
        protocolVersion: "V2",
        targetType: "WORKFLOW",
        targetId: "123",
        usePersonalQueue: false,
        addMetadata: false,
        fields: [
          {
            key: "prompt",
            label: "提示词",
            nodeId: "1",
            fieldName: "text",
            type: "STRING",
            source: "PROMPT",
            required: false,
            advanced: false,
          },
        ],
        outputs: [{ nodeId: "8", kind: "IMAGE", primary: true, maxCount: 1 }],
      };
      let fixture = settingsFixture(
        { platform: "RUNNINGHUB", name: "RunningHub" },
        {
          adapterId: "RUNNINGHUB_IMAGE",
          settings: { runningHub: definition, pricing: { amount: "0.125", currency: "CNY", unit: "IMAGE" } },
        },
      );
      const updatedDefinition = { ...definition, outputs: [{ ...definition.outputs[0]!, kind }] };
      const writes: unknown[] = [];
      server.use(
        http.get("/api/v1/auth/me", () => HttpResponse.json({ id: "admin", role: "ADMIN" })),
        http.get("/api/v1/settings/media-connections", () => HttpResponse.json(fixture)),
        http.get("/api/v1/auth/csrf", () => HttpResponse.json({ headerName: "X-XSRF-TOKEN", token: "test" })),
        http.put("/api/v1/settings/media-connections/openai-1/capabilities/portrait", async ({ request }) => {
          writes.push(await request.json());
          fixture = settingsFixture(
            { platform: "RUNNINGHUB", name: "RunningHub" },
            {
              adapterId: `RUNNINGHUB_${kind}`,
              kind: `${kind}_GENERATION`,
              version: 5,
              capabilityVersion: 3,
              settings: { runningHub: updatedDefinition },
            },
          );
          fixture.defaults[0]!.capabilityId = null;
          return HttpResponse.json(fixture);
        }),
      );
      mount();
      const user = userEvent.setup();
      await user.click(await screen.findByRole("tab", { name: "已发布能力" }));
      await user.click(await screen.findByRole("button", { name: "编辑能力参数" }));
      const dialog = screen.getByRole("dialog");
      const outputs = within(dialog).getByRole("table", { name: "输出映射" });
      const target = within(dialog).getByRole("textbox", { name: "真实目标 ID" });
      const save = within(dialog).getByRole("button", { name: "保存能力" });
      await user.clear(target);
      await user.click(save);
      expect(writes).toEqual([]);
      await selectValue(within(dialog).getByRole("combobox", { name: "主输出类型" }), `RUNNINGHUB_${kind}`);
      expect(within(outputs).getByRole("combobox", { name: "媒体类型" })).toHaveValue(kind);
      await user.type(target, "123");
      await selectValue(within(outputs).getByRole("combobox", { name: "媒体类型" }), "IMAGE");
      await selectValue(within(outputs).getByRole("combobox", { name: "媒体类型" }), kind);
      expect(within(dialog).getByRole("combobox", { name: "主输出类型" })).toHaveValue(`RUNNINGHUB_${kind}`);
      expect(within(dialog).getByRole("spinbutton", { name: "单位价格" })).toHaveValue(null);
      expect(writes).toEqual([]);
      await user.click(save);
      await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
      expect(writes).toEqual([
        {
          expectedVersion: 4,
          name: "Portrait",
          enabled: true,
          adapterId: `RUNNINGHUB_${kind}`,
          settings: { runningHub: updatedDefinition },
        },
      ]);
      await user.click(screen.getByRole("button", { name: "编辑能力参数" }));
      expect(
        within(screen.getByRole("table", { name: "输出映射" })).getByRole("combobox", { name: "媒体类型" }),
      ).toHaveValue(kind);
    },
  );

  it("preserves connection and capability drafts after background updates until each explicit reload", async () => {
    let settings = settingsFixture();
    const writes: unknown[] = [];
    server.use(
      http.get("/api/v1/auth/me", () => HttpResponse.json({ id: "admin", role: "ADMIN" })),
      http.get("/api/v1/settings/media-connections", () => HttpResponse.json(settings)),
      http.get("/api/v1/auth/csrf", () => HttpResponse.json({ headerName: "X-XSRF-TOKEN", token: "test" })),
      http.put("/api/v1/settings/media-connections/openai-1", async ({ request }) => {
        writes.push(await request.json());
        return HttpResponse.json(settings);
      }),
    );
    const queryClient = mount();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("tab", { name: "媒体连接" }));
    await user.click(await screen.findByRole("button", { name: "编辑连接" }));
    let dialog = screen.getByRole("dialog");
    const connectionName = within(dialog).getByRole("textbox", { name: "连接名称" });
    await user.clear(connectionName);
    await user.type(connectionName, "Connection draft");
    await user.type(within(dialog).getByLabelText("替换 API Key（留空则不修改）"), "new-key-draft");
    await user.click(within(dialog).getByRole("button", { name: "取消" }));
    await user.click(await screen.findByRole("tab", { name: "已发布能力" }));
    await user.click(screen.getByRole("button", { name: "编辑能力参数" }));
    dialog = screen.getByRole("dialog");
    const name = within(dialog).getByRole("textbox", { name: "能力名称" });
    await user.clear(name);
    await user.type(name, "Capability draft");
    settings = settingsFixture(
      { version: 2, name: "Remote connection" },
      {
        version: 5,
        name: "Remote capability",
        settings: { quality: "low" },
      },
    );
    await act(() => queryClient.invalidateQueries({ queryKey: ["settings", "media"] }));
    await waitFor(() => expect(within(dialog).getByRole("button", { name: "保存能力" })).toBeDisabled());
    expect(name).toHaveValue("Capability draft");
    await user.click(within(dialog).getByRole("button", { name: "载入最新版本" }));
    expect(name).toHaveValue("Remote capability");
    expect(within(dialog).getByRole("combobox", { name: "GPT Image 2 质量" })).toHaveValue("low");
    await user.click(within(dialog).getByRole("button", { name: "取消" }));
    await user.click(screen.getByRole("tab", { name: "媒体连接" }));
    await user.click(screen.getByRole("button", { name: "编辑连接" }));
    dialog = screen.getByRole("dialog");
    expect(within(dialog).getByRole("textbox", { name: "连接名称" })).toHaveValue("Connection draft");
    expect(within(dialog).getByLabelText("替换 API Key（留空则不修改）")).toHaveValue("new-key-draft");
    expect(within(dialog).getByRole("button", { name: "保存连接" })).toBeDisabled();
    await user.click(within(dialog).getByRole("button", { name: "保存连接" }));
    expect(writes).toEqual([]);
    await user.click(within(dialog).getByRole("button", { name: "载入最新版本" }));
    expect(within(dialog).getByRole("textbox", { name: "连接名称" })).toHaveValue("Remote connection");
    expect(within(dialog).getByLabelText("替换 API Key（留空则不修改）")).toHaveValue("");
    await user.click(within(dialog).getByRole("button", { name: "保存连接" }));
    await waitFor(() =>
      expect(writes).toEqual([
        {
          expectedVersion: 2,
          name: "Remote connection",
          enabled: true,
          origin: null,
          apiKey: null,
        },
      ]),
    );
  });

  it("advances the saved capability baseline without exposing concurrency controls", async () => {
    let settings = settingsFixture();
    const writes: unknown[] = [];
    server.use(
      http.get("/api/v1/auth/me", () => HttpResponse.json({ id: "admin", role: "ADMIN" })),
      http.get("/api/v1/settings/media-connections", () => HttpResponse.json(settings)),
      http.get("/api/v1/auth/csrf", () => HttpResponse.json({ headerName: "X-XSRF-TOKEN", token: "test" })),
      http.put("/api/v1/settings/media-connections/openai-1/capabilities/portrait", async ({ request }) => {
        writes.push(await request.json());
        settings = settingsFixture({}, { version: 5, name: "Updated portrait" });
        return HttpResponse.json(settings);
      }),
    );
    mount();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("tab", { name: "已发布能力" }));
    await user.click(await screen.findByText("编辑能力参数"));
    const name = screen.getByRole("textbox", { name: "能力名称" });
    await user.clear(name);
    await user.type(name, "Updated portrait");
    await user.click(screen.getByRole("button", { name: "保存能力" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    await user.click(screen.getByRole("button", { name: "编辑能力参数" }));
    const savedName = screen.getByRole("textbox", { name: "能力名称" });
    expect(savedName).toHaveValue("Updated portrait");
    await user.clear(savedName);
    await user.type(savedName, "Next unsaved name");
    expect(savedName).toHaveValue("Next unsaved name");
    expect(writes).toEqual([
      {
        expectedVersion: 4,
        name: "Updated portrait",
        enabled: true,
        adapterId: "OPENAI_GPT_IMAGE_2",
        settings: { model: "", quality: "high" },
      },
    ]);
    expect(screen.queryByText(/全局并发/)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "载入最新版本" })).not.toBeInTheDocument();
  });

  it("sets the first configured default and edits a capability in a tabbed dialog", async () => {
    let defaultSelection: unknown;
    const settings: MediaSettings = {
      httpTimeoutDefaults: syntheticHttpTimeoutDefaults,
      defaults: [
        { kind: "IMAGE_GENERATION", capabilityId: null, version: 2 },
        { kind: "VIDEO_GENERATION", capabilityId: null, version: 0 },
      ],
      connections: [
        {
          id: "openai-1",
          name: "OpenAI",
          platform: "OPENAI",
          enabled: true,
          version: 1,
          connectionVersion: 1,
          origin: null,
          keyMask: "••••7890",
          connectivityStatus: "NOT_CHECKED",
          realGenerationTested: false,
          capabilities: [
            {
              id: "portrait",
              name: "Portrait",
              enabled: true,
              version: 4,
              capabilityVersion: 2,
              adapterId: "OPENAI_GPT_IMAGE_2",
              kind: "IMAGE_GENERATION",
              minimumSeconds: 0,
              maximumSeconds: 0,
              maxReferenceAudios: 0,
              maxReferenceVideos: 0,
              maxReferenceImages: 1,
              supportedVideoInputModes: [],
              defaultVideoInputMode: null,
              supportsEndFrame: false,
              supportedImageAspectRatios: ["AUTO", "1:1"],
              supportedImageResolutions: ["1K", "2K", "4K"],
              supportedImageQualities: ["low", "medium", "high"],
              supportsTransparentBackground: true,
              supportsImageMask: true,
              mappingSha256: "a".repeat(64),
              settings: { quality: "high" },
            },
          ],
        },
      ],
    };
    server.use(
      http.get("/api/v1/auth/me", () => HttpResponse.json({ id: "admin", role: "ADMIN" })),
      http.get("/api/v1/settings/media-connections", () => HttpResponse.json(settings)),
      http.get("/api/v1/auth/csrf", () => HttpResponse.json({ headerName: "X-XSRF-TOKEN", token: "test" })),
      http.put("/api/v1/settings/media-defaults/IMAGE_GENERATION", async ({ request }) => {
        defaultSelection = await request.json();
        return HttpResponse.json({
          ...settings,
          httpTimeoutDefaults: syntheticHttpTimeoutDefaults,
          defaults: [{ kind: "IMAGE_GENERATION", capabilityId: "portrait", version: 3 }, settings.defaults[1]],
        });
      }),
    );
    mount();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("tab", { name: "已发布能力" }));
    const heading = await within(screen.getByRole("table", { name: "已发布能力" })).findByText("Portrait");
    const row = heading.closest("tr");
    if (!row) throw new Error("Missing capability row");
    expect(within(row).queryByText(/全局并发/)).not.toBeInTheDocument();
    await user.click(within(row).getByRole("button", { name: "更多操作：Portrait" }));
    await user.click(screen.getByRole("menuitem", { name: "设为默认" }));
    await waitFor(() => expect(defaultSelection).toEqual({ expectedVersion: 2, capabilityId: "portrait" }));
    await user.click(within(row).getByRole("button", { name: "更多操作：Portrait" }));
    expect(screen.getByRole("menuitem", { name: "设为默认" })).toHaveAttribute("aria-disabled", "true");
    await user.keyboard("{Escape}");
    await user.click(within(row).getByText("编辑能力参数"));
    expect(within(screen.getByRole("dialog")).getByRole("combobox", { name: "GPT Image 2 质量" })).toHaveValue("high");
  });

  it("offers a retry when media settings fail to load", async () => {
    let reads = 0;
    server.use(
      http.get("/api/v1/auth/me", () => HttpResponse.json({ id: "admin", role: "ADMIN" })),
      http.get("/api/v1/settings/media-connections", () => {
        reads += 1;
        return reads === 1
          ? HttpResponse.json({ detail: "Unavailable", status: 503 }, { status: 503 })
          : HttpResponse.json({
              connections: [],
              httpTimeoutDefaults: syntheticHttpTimeoutDefaults,
              defaults: mockDefault,
            });
      }),
    );
    mount();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "重新读取" }));
    await user.click(await screen.findByRole("tab", { name: "媒体连接" }));
    expect(await screen.findByText("尚无媒体连接")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("keeps a new key in memory and shows the masked, untested connection", async () => {
    const posted: unknown[] = [];
    let release: (() => void) | undefined;
    const pending = new Promise<void>(resolve => {
      release = resolve;
    });
    server.use(
      http.get("/api/v1/auth/me", () => HttpResponse.json({ id: "admin", loginName: "admin", role: "ADMIN" })),
      http.get("/api/v1/settings/media-connections", () =>
        HttpResponse.json({
          connections: [],
          httpTimeoutDefaults: syntheticHttpTimeoutDefaults,
          defaults: mockDefault,
        }),
      ),
      http.get("/api/v1/auth/csrf", () => HttpResponse.json({ headerName: "X-XSRF-TOKEN", token: "test" })),
      http.post("/api/v1/settings/media-connections", async ({ request }) => {
        posted.push(await request.json());
        await pending;
        return HttpResponse.json({
          httpTimeoutDefaults: syntheticHttpTimeoutDefaults,
          defaults: mockDefault,
          connections: [
            {
              id: "conn-1",
              name: "OpenAI main",
              platform: "OPENAI",
              enabled: true,
              version: 0,
              connectionVersion: 1,
              origin: null,
              keyMask: "••••7890",
              connectivityStatus: "NOT_CHECKED",
              realGenerationTested: false,
              capabilities: [],
            },
          ],
        });
      }),
    );
    mount();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("tab", { name: "媒体连接" }));
    expect(await screen.findByText("尚无媒体连接")).toBeInTheDocument();
    await user.click(
      within(screen.getByRole("tabpanel", { name: "媒体连接" })).getByRole("button", { name: "添加连接" }),
    );
    await user.type(screen.getByRole("textbox", { name: "连接名称" }), "OpenAI main");
    await selectValue(screen.getByRole("combobox", { name: "平台" }), "OPENAI");
    const key = screen.getByLabelText("API Key") as HTMLInputElement;
    await user.type(key, "provider-secret-7890");
    await user.type(
      screen.getByRole("textbox", { name: "API Base URL（留空使用官方地址）" }),
      "https://gateway.example.com/proxy/v1",
    );
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "添加连接" }));
    const pendingButton = screen.getByRole("button", { name: "正在保存…" });
    expect(pendingButton).toBeDisabled();
    expect(pendingButton).toHaveAttribute("aria-busy", "true");
    await user.keyboard("{Escape}");
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    release?.();
    expect(await screen.findByText("••••7890")).toBeInTheDocument();
    expect(screen.queryByText(/未实测/)).not.toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(document.body).not.toHaveTextContent("provider-secret-7890");
    expect(window.localStorage.getItem("mediaApiKey")).toBeNull();
    expect(posted).toEqual([
      {
        name: "OpenAI main",
        platform: "OPENAI",
        origin: "https://gateway.example.com/proxy/v1",
        apiKey: "provider-secret-7890",
      },
    ]);
  });

  it("saves an updated OpenAI base URL on the versioned connection", async () => {
    let submitted: unknown;
    server.use(
      http.get("/api/v1/auth/me", () => HttpResponse.json({ id: "admin", role: "ADMIN" })),
      http.get("/api/v1/settings/media-connections", () =>
        HttpResponse.json({
          httpTimeoutDefaults: syntheticHttpTimeoutDefaults,
          defaults: mockDefault,
          connections: [
            {
              id: "openai-1",
              name: "OpenAI",
              platform: "OPENAI",
              enabled: true,
              version: 2,
              connectionVersion: 1,
              origin: null,
              keyMask: "••••7890",
              connectivityStatus: "NOT_CHECKED",
              realGenerationTested: false,
              capabilities: [],
            },
          ],
        }),
      ),
      http.get("/api/v1/auth/csrf", () => HttpResponse.json({ headerName: "X-XSRF-TOKEN", token: "test" })),
      http.put("/api/v1/settings/media-connections/openai-1", async ({ request }) => {
        submitted = await request.json();
        return HttpResponse.json({
          httpTimeoutDefaults: syntheticHttpTimeoutDefaults,
          defaults: mockDefault,
          connections: [],
        });
      }),
    );
    mount();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("tab", { name: "媒体连接" }));
    await user.click(await screen.findByRole("button", { name: "编辑连接" }));
    await user.type(
      screen.getByRole("textbox", { name: "API Base URL（留空使用官方地址）" }),
      "https://gateway.example.com/v1",
    );
    await user.click(screen.getByRole("button", { name: "保存连接" }));
    await waitFor(() =>
      expect(submitted).toMatchObject({ expectedVersion: 2, origin: "https://gateway.example.com/v1", apiKey: null }),
    );
  });

  it("keeps a draft after a version conflict and reloads the server version", async () => {
    let reads = 0;
    const writes: unknown[] = [];
    server.use(
      http.get("/api/v1/auth/me", () => HttpResponse.json({ id: "admin", loginName: "admin", role: "ADMIN" })),
      http.get("/api/v1/settings/media-connections", () => {
        reads += 1;
        return HttpResponse.json({
          httpTimeoutDefaults: syntheticHttpTimeoutDefaults,
          defaults: mockDefault,
          connections: [
            {
              id: "conn-2",
              name: "Local Comfy",
              platform: "COMFYUI",
              enabled: true,
              version: reads === 1 ? 0 : 1,
              connectionVersion: 1,
              origin: "http://127.0.0.1:8188",
              keyMask: null,
              connectivityStatus: "NOT_CHECKED",
              realGenerationTested: false,
              capabilities: [],
            },
          ],
        });
      }),
      http.get("/api/v1/auth/csrf", () => HttpResponse.json({ headerName: "X-XSRF-TOKEN", token: "test" })),
      http.put("/api/v1/settings/media-connections/conn-2", async ({ request }) => {
        writes.push(await request.json());
        return HttpResponse.json(
          {
            title: "冲突",
            detail: "版本过期",
            code: "MEDIA_CAPABILITY_CONFLICT",
            status: 409,
          },
          { status: 409 },
        );
      }),
    );
    mount();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("tab", { name: "媒体连接" }));
    await user.click(await screen.findByRole("button", { name: "编辑连接" }));
    const name = screen.getByRole("textbox", { name: "连接名称" });
    if (!name) throw new Error("Missing saved connection editor");
    await user.clear(name);
    await user.type(name, "My draft");
    await user.click(screen.getByRole("button", { name: "保存连接" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("当前草稿已保留");
    expect(name).toHaveValue("My draft");
    await waitFor(() => expect(reads).toBeGreaterThan(1));
    await waitFor(() => expect(screen.getByRole("button", { name: "保存连接" })).toBeDisabled());
    expect(writes).toHaveLength(1);
    expect(writes[0]).toMatchObject({ expectedVersion: 0, name: "My draft" });
    await user.click(screen.getByRole("button", { name: "载入最新版本" }));
    expect(name).toHaveValue("Local Comfy");
    await user.click(screen.getByRole("button", { name: "保存连接" }));
    await waitFor(() => expect(writes).toHaveLength(2));
    expect(writes[1]).toMatchObject({ expectedVersion: 1, name: "Local Comfy" });
  });

  it("publishes an imported ComfyUI graph on explicit submit with valid mappings, defaults and pricing", async () => {
    let submitted: unknown;
    server.use(
      http.get("/api/v1/auth/me", () => HttpResponse.json({ id: "admin", role: "ADMIN" })),
      http.get("/api/v1/settings/media-connections", () =>
        HttpResponse.json({
          httpTimeoutDefaults: syntheticHttpTimeoutDefaults,
          defaults: mockDefault,
          connections: [
            {
              id: "comfy-1",
              name: "ComfyUI",
              platform: "COMFYUI",
              enabled: true,
              version: 0,
              connectionVersion: 1,
              origin: "http://127.0.0.1:8188",
              keyMask: null,
              connectivityStatus: "NOT_CHECKED",
              realGenerationTested: false,
              capabilities: [],
            },
          ],
        }),
      ),
      http.get("/api/v1/auth/csrf", () => HttpResponse.json({ headerName: "X-XSRF-TOKEN", token: "test" })),
      http.post("/api/v1/settings/media-connections/comfy-1/capabilities", async ({ request }) => {
        submitted = await request.json();
        return HttpResponse.json({
          httpTimeoutDefaults: syntheticHttpTimeoutDefaults,
          defaults: mockDefault,
          connections: [],
        });
      }),
    );
    server.use(
      http.post("/api/v1/settings/media-connections/comfy-1/comfyui/preview", () => HttpResponse.json(comfyGraph)),
    );
    mount();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("tab", { name: "媒体连接" }));
    await user.click(await screen.findByRole("button", { name: "发布能力" }));
    await user.type(screen.getByRole("textbox", { name: "新能力名称" }), "Wan video");
    await selectValue(screen.getByRole("combobox", { name: "主输出类型" }), "COMFY_VIDEO_V1");
    await user.upload(
      screen.getByLabelText("选择 API JSON 文件"),
      new File([JSON.stringify(comfyGraph)], "workflow.json", { type: "application/json" }),
    );
    await waitFor(() => expect(screen.getByRole("button", { name: "解析工作流" })).toBeEnabled());
    await user.click(screen.getByRole("button", { name: "解析工作流" }));
    await screen.findByRole("button", { name: /#11.*CustomTextEncoder/ });
    await selectValue(screen.getByRole("combobox", { name: "text 的参数来源" }), "PROMPT");
    await user.click(screen.getByRole("button", { name: /#14.*CustomGenerator/ }));
    await selectValue(screen.getByRole("combobox", { name: "seconds 的参数来源" }), "DURATION_SECONDS");
    await selectValue(screen.getByRole("combobox", { name: "结果节点" }), "99");
    await selectValue(screen.getByRole("combobox", { name: "结果字段" }), "videos");
    const publish = within(screen.getByRole("dialog")).getByRole("button", { name: "发布能力" });
    expect(publish).toBeEnabled();
    expect(screen.queryByLabelText("基础宽度（像素）")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("基础高度（像素）")).not.toBeInTheDocument();
    expect(submitted).toBeUndefined();
    const minimum = screen.getByLabelText("工作流最短时长（秒）");
    await user.clear(minimum);
    await user.type(minimum, "3");
    expect(publish).toBeEnabled();
    await user.click(screen.getByRole("button", { name: "检查发布配置" }));
    expect(screen.queryByRole("checkbox", { name: "已核对节点映射、结果节点与估算价格" })).not.toBeInTheDocument();
    await user.type(screen.getByRole("spinbutton", { name: "默认视频时长（秒）" }), "4");
    expect(publish).toBeEnabled();
    await user.type(screen.getByRole("spinbutton", { name: "单位价格" }), "1.25");
    expect(publish).toBeEnabled();
    expect(submitted).toBeUndefined();
    await user.click(publish);
    await waitFor(() =>
      expect(submitted).toEqual({
        name: "Wan video",
        adapterId: "COMFY_VIDEO_V1",
        settings: {
          httpTimeouts: syntheticHttpTimeouts,
          comfyWorkflow: { ...comfyDefinition, minimumSeconds: 3 },
          defaultDurationSeconds: 4,
          pricing: { amount: "1.25", currency: "CNY", unit: "SECOND" },
        },
      }),
    );
  });

  it("saves an edited ComfyUI workflow without repeated confirmation while blocking invalid mappings", async () => {
    const fixture = settingsFixture(
      { platform: "COMFYUI", name: "ComfyUI", origin: "http://127.0.0.1:8188" },
      {
        adapterId: "COMFY_VIDEO_V1",
        kind: "VIDEO_GENERATION",
        settings: { comfyWorkflow: comfyDefinition },
      },
    );
    const writes: unknown[] = [];
    server.use(
      http.get("/api/v1/auth/me", () => HttpResponse.json({ id: "admin", role: "ADMIN" })),
      http.get("/api/v1/settings/media-connections", () => HttpResponse.json(fixture)),
      http.get("/api/v1/auth/csrf", () => HttpResponse.json({ headerName: "X-XSRF-TOKEN", token: "test" })),
      http.put("/api/v1/settings/media-connections/openai-1/capabilities/portrait", async ({ request }) => {
        writes.push(await request.json());
        return HttpResponse.json(fixture);
      }),
    );
    mount();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("tab", { name: "已发布能力" }));
    await user.click(await screen.findByRole("button", { name: "编辑能力参数" }));
    const dialog = screen.getByRole("dialog");
    const save = within(dialog).getByRole("button", { name: "保存能力" });
    expect(save).toBeEnabled();
    await user.click(within(dialog).getByRole("button", { name: /#14.*CustomGenerator/ }));
    const steps = within(dialog).getByLabelText("steps 的固定值");
    await user.clear(steps);
    await user.type(steps, "30");
    expect(save).toBeEnabled();
    const seconds = within(dialog).getByRole("combobox", { name: "seconds 的参数来源" });
    await selectValue(seconds, "FIXED");
    expect(save).toBeDisabled();
    expect(writes).toEqual([]);
    await selectValue(seconds, "DURATION_SECONDS");
    expect(save).toBeEnabled();
    await user.click(within(dialog).getByRole("button", { name: "检查发布配置" }));
    expect(
      within(dialog).queryByRole("checkbox", { name: "已核对节点映射、结果节点与估算价格" }),
    ).not.toBeInTheDocument();
    await user.type(within(dialog).getByRole("spinbutton", { name: "单位价格" }), "1.25");
    expect(save).toBeEnabled();
    expect(writes).toEqual([]);
    await user.click(save);
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(writes).toEqual([
      {
        expectedVersion: 4,
        name: "Portrait",
        enabled: true,
        adapterId: "COMFY_VIDEO_V1",
        settings: {
          comfyWorkflow: {
            ...comfyDefinition,
            graph: {
              ...comfyGraph,
              "14": { ...comfyGraph["14"]!, inputs: { ...comfyGraph["14"]!.inputs, steps: 30 } },
            },
          },
          pricing: { amount: "1.25", currency: "CNY", unit: "SECOND" },
        },
      },
    ]);
  });

  it.each(
    (["zh", "en", "ja", "ru"] as const).flatMap(locale =>
      ["gpt-image-2.5-flare", "gpt-image-2.5-sunburst"].map(model => [locale, model] as const),
    ),
  )("publishes the 2.5 shortcut in %s: %s", async (locale, model) => {
    setLocale(locale);
    const fixture = settingsFixture();
    fixture.connections[0]!.capabilities = [];
    let submitted: unknown;
    server.use(
      http.get("/api/v1/auth/me", () => HttpResponse.json({ id: "admin", role: "ADMIN" })),
      http.get("/api/v1/settings/media-connections", () => HttpResponse.json(fixture)),
      http.get("/api/v1/auth/csrf", () => HttpResponse.json({ headerName: "X-XSRF-TOKEN", token: "test" })),
      http.post("/api/v1/settings/media-connections/openai-1/capabilities", async ({ request }) => {
        submitted = await request.json();
        return HttpResponse.json(fixture);
      }),
    );
    mount();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("tab", { name: t("settings.mediaSettings.connections") }));
    await user.click(await screen.findByRole("button", { name: t("settings.mediaSettings.publishCapability") }));
    const dialog = within(screen.getByRole("dialog"));
    await user.type(
      dialog.getByRole("textbox", { name: t("settings.mediaSettings.newCapabilityName") }),
      "2.5 shortcut",
    );
    const choice = dialog.getByRole("combobox", { name: t("settings.mediaSettings.modelOptions") });
    await selectValue(choice, model);
    expect(choice).toHaveTextContent(model.endsWith("flare") ? "GPT Image 2.5 Flare" : "GPT Image 2.5 Sunburst");
    await selectValue(dialog.getByRole("combobox", { name: t("settings.mediaSettings.imageQuality") }), "max");
    expect(dialog.getByRole("combobox", { name: t("settings.openAi.moderation") })).toHaveValue("auto");
    expect(dialog.getByText(t("settings.openAi.moderationHint"))).toBeInTheDocument();
    expect(dialog.queryByRole("combobox", { name: t("settings.openAi.outputFormat") })).not.toBeInTheDocument();
    await user.click(dialog.getByRole("button", { name: t("settings.mediaSettings.publishCapability") }));
    await waitFor(() =>
      expect(submitted).toMatchObject({
        adapterId: "OPENAI_GPT_IMAGE_2",
        settings: {
          httpTimeouts: syntheticHttpTimeouts,
          model,
          quality: "max",
          tokenPricing: {
            currency: "USD",
            textInputPerMillion: "5",
            imageInputPerMillion: "8",
            imageOutputPerMillion: "30",
          },
        },
      }),
    );
  });

  it.each(["gpt-image-2.5-flare-2026-09-08", "gpt-image-2.5-sunburst-2026-09-08", "my-compatible-image"])(
    "preserves saved custom model %s and its administrator rates",
    async model => {
      const tokenPricing = {
        currency: "CNY" as const,
        textInputPerMillion: "1",
        imageInputPerMillion: "2",
        imageOutputPerMillion: "3",
      };
      const quality = model.startsWith("gpt-image-2.5-") ? "max" : "high";
      const fixture = settingsFixture({}, { settings: { model, quality, tokenPricing } });
      let submitted: unknown;
      server.use(
        http.get("/api/v1/auth/me", () => HttpResponse.json({ id: "admin", role: "ADMIN" })),
        http.get("/api/v1/settings/media-connections", () => HttpResponse.json(fixture)),
        http.get("/api/v1/auth/csrf", () => HttpResponse.json({ headerName: "X-XSRF-TOKEN", token: "test" })),
        http.put("/api/v1/settings/media-connections/openai-1/capabilities/portrait", async ({ request }) => {
          submitted = await request.json();
          return HttpResponse.json(fixture);
        }),
      );
      mount();
      const user = userEvent.setup();
      await user.click(await screen.findByRole("button", { name: "编辑能力参数" }));
      expect(screen.getByRole("combobox", { name: "模型选项" })).toHaveValue("custom");
      expect(screen.getByRole("textbox", { name: t("settings.mediaSettings.modelName") })).toHaveValue(model);
      await user.click(screen.getByRole("button", { name: "保存能力" }));
      await waitFor(() => expect(submitted).toMatchObject({ settings: { model, quality, tokenPricing } }));
    },
  );

  it.each(["auto", "low"] as const)("saves and reloads explicit OpenAI moderation %s", async moderation => {
    let fixture = settingsFixture({}, { settings: { model: "gpt-image-2.5-sunburst", quality: "high" } });
    let submitted: Record<string, unknown> | undefined;
    server.use(
      http.get("/api/v1/auth/me", () => HttpResponse.json({ id: "admin", role: "ADMIN" })),
      http.get("/api/v1/settings/media-connections", () => HttpResponse.json(fixture)),
      http.get("/api/v1/auth/csrf", () => HttpResponse.json({ headerName: "X-XSRF-TOKEN", token: "test" })),
      http.put("/api/v1/settings/media-connections/openai-1/capabilities/portrait", async ({ request }) => {
        submitted = (await request.json()) as Record<string, unknown>;
        fixture = settingsFixture(
          {},
          { version: 5, capabilityVersion: 3, settings: submitted.settings as MediaCapability["settings"] },
        );
        return HttpResponse.json(fixture);
      }),
    );
    mount();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "编辑能力参数" }));
    expect(screen.getByRole("combobox", { name: "内容审核" })).toHaveValue("auto");
    expect(screen.getByText("auto 使用标准内容审核；low 的过滤较宽松，但内容审核仍然生效。")).toBeInTheDocument();
    await selectValue(screen.getByRole("combobox", { name: "内容审核" }), "low");
    if (moderation === "auto") await selectValue(screen.getByRole("combobox", { name: "内容审核" }), "auto");
    await user.click(screen.getByRole("button", { name: "保存能力" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(submitted).toMatchObject({ expectedVersion: 4, settings: { model: "gpt-image-2.5-sunburst", moderation } });
    await user.click(screen.getByRole("button", { name: "编辑能力参数" }));
    expect(screen.getByRole("combobox", { name: "内容审核" })).toHaveValue(moderation);
    expect(screen.getByRole("combobox", { name: "模型选项" })).toHaveValue("gpt-image-2.5-sunburst");
    expect(screen.getByRole("textbox", { name: t("settings.mediaSettings.modelName") })).toHaveValue(
      "gpt-image-2.5-sunburst",
    );
  });

  it.each(["gpt-image-2.6-flare", "gpt-image-2.6-sunburst"])(
    "publishes %s with GIF controls and official token rates",
    async model => {
      let submitted: unknown;
      const fixture = settingsFixture();
      fixture.connections[0]!.capabilities = [];
      server.use(
        http.get("/api/v1/auth/me", () => HttpResponse.json({ id: "admin", role: "ADMIN" })),
        http.get("/api/v1/settings/media-connections", () => HttpResponse.json(fixture)),
        http.get("/api/v1/auth/csrf", () => HttpResponse.json({ headerName: "X-XSRF-TOKEN", token: "test" })),
        http.post("/api/v1/settings/media-connections/openai-1/capabilities", async ({ request }) => {
          submitted = await request.json();
          return HttpResponse.json(fixture);
        }),
      );
      mount();
      const user = userEvent.setup();
      await user.click(await screen.findByRole("tab", { name: "媒体连接" }));
      await user.click(await screen.findByRole("button", { name: "发布能力" }));
      const dialog = within(screen.getByRole("dialog"));
      await user.type(dialog.getByRole("textbox", { name: "新能力名称" }), "Looping illustration");
      await selectValue(dialog.getByRole("combobox", { name: "模型选项" }), model);
      await selectValue(dialog.getByRole("combobox", { name: "GPT Image 2 质量" }), "xhigh");
      await selectValue(dialog.getByRole("combobox", { name: "输出格式" }), "gif");
      await selectValue(dialog.getByRole("combobox", { name: "图像复杂度" }), "medium");
      await user.clear(dialog.getByRole("spinbutton", { name: "GIF 帧数" }));
      await user.type(dialog.getByRole("spinbutton", { name: "GIF 帧数" }), "4");
      await user.click(dialog.getByRole("button", { name: "发布能力" }));
      await waitFor(() =>
        expect(submitted).toEqual({
          name: "Looping illustration",
          adapterId: "OPENAI_GPT_IMAGE_2",
          settings: {
            httpTimeouts: syntheticHttpTimeouts,
            model,
            quality: "xhigh",
            outputFormat: "gif",
            frameCount: 4,
            frameDurationMs: 200,
            complexity: "medium",
            maxReferenceImages: 0,
            defaultParameters: { aspectRatio: "AUTO", resolution: "1K", transparentBackground: false },
            tokenPricing: {
              currency: "USD",
              textInputPerMillion: "5",
              imageInputPerMillion: "8",
              imageOutputPerMillion: "30",
            },
          },
        }),
      );
    },
  );

  it("publishes GPT Image 2 with editable official Standard token defaults and an allowed quality", async () => {
    let submitted: unknown;
    server.use(
      http.get("/api/v1/auth/me", () => HttpResponse.json({ id: "admin", role: "ADMIN" })),
      http.get("/api/v1/settings/media-connections", () =>
        HttpResponse.json({
          httpTimeoutDefaults: syntheticHttpTimeoutDefaults,
          defaults: mockDefault,
          connections: [
            {
              id: "openai-1",
              name: "OpenAI",
              platform: "OPENAI",
              enabled: true,
              version: 0,
              connectionVersion: 1,
              origin: null,
              keyMask: "••••7890",
              connectivityStatus: "NOT_CHECKED",
              realGenerationTested: false,
              capabilities: [],
            },
          ],
        }),
      ),
      http.get("/api/v1/auth/csrf", () => HttpResponse.json({ headerName: "X-XSRF-TOKEN", token: "test" })),
      http.post("/api/v1/settings/media-connections/openai-1/capabilities", async ({ request }) => {
        submitted = await request.json();
        return HttpResponse.json({
          httpTimeoutDefaults: syntheticHttpTimeoutDefaults,
          defaults: mockDefault,
          connections: [],
        });
      }),
    );
    mount();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("tab", { name: "媒体连接" }));
    await user.click(await screen.findByRole("button", { name: "发布能力" }));
    await user.type(screen.getByRole("textbox", { name: "新能力名称" }), "Portrait image");
    expect(screen.getByRole("combobox", { name: "固定适配器" })).toHaveValue("OPENAI_GPT_IMAGE_2");
    await selectValue(screen.getByRole("combobox", { name: "GPT Image 2 质量" }), "high");
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "发布能力" }));
    await waitFor(() =>
      expect(submitted).toEqual({
        name: "Portrait image",
        adapterId: "OPENAI_GPT_IMAGE_2",
        settings: {
          httpTimeouts: syntheticHttpTimeouts,
          model: "",
          quality: "high",
          tokenPricing: {
            currency: "USD",
            textInputPerMillion: "5",
            imageInputPerMillion: "8",
            imageOutputPerMillion: "30",
          },
        },
      }),
    );
  });

  it("saves a Google API address without clearing the existing credential", async () => {
    const settings = settingsFixture(
      { id: "google-1", name: "Google", platform: "GOOGLE", origin: "https://gateway.example.com" },
      { adapterId: "GOOGLE_NANO_BANANA_2", settings: { model: "custom-image" } },
    );
    let submitted: unknown;
    server.use(
      http.get("/api/v1/auth/me", () => HttpResponse.json({ id: "admin", role: "ADMIN" })),
      http.get("/api/v1/settings/media-connections", () => HttpResponse.json(settings)),
      http.get("/api/v1/auth/csrf", () => HttpResponse.json({ headerName: "X-XSRF-TOKEN", token: "test" })),
      http.put("/api/v1/settings/media-connections/google-1", async ({ request }) => {
        submitted = await request.json();
        return HttpResponse.json({
          ...settings,
          connections: settings.connections.map(connection => ({
            ...connection,
            origin: "https://new-gateway.example.com/proxy/v1beta/",
          })),
        });
      }),
    );
    mount();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("tab", { name: "媒体连接" }));
    await user.click(await screen.findByRole("button", { name: "编辑连接" }));
    const region = screen.getByRole("dialog");
    const origin = within(region).getByRole("textbox", { name: "API Base URL（留空使用官方地址）" });
    expect(origin).toHaveValue("https://gateway.example.com");
    const help = within(region).getByRole("note", { name: "Nano Banana 接口配置说明" });
    expect(help).toHaveTextContent("当前接口格式：Gemini v1（默认）");
    expect(help).toHaveTextContent("https://grsai.dakka.com.cn/v1beta");
    expect(help).toHaveTextContent("nano-banana-2-lite");
    expect(help).toHaveTextContent("/v1/draw/nano-banana");
    expect(origin).toHaveAttribute("aria-describedby", help.id);
    await user.clear(origin);
    await user.type(origin, "https://new-gateway.example.com/proxy/v1beta/");
    expect(help).toHaveTextContent("当前接口格式：Gemini v1beta（兼容）");
    await user.click(within(region).getByRole("button", { name: "保存连接" }));
    await waitFor(() =>
      expect(submitted).toEqual({
        expectedVersion: 1,
        name: "Google",
        enabled: true,
        origin: "https://new-gateway.example.com/proxy/v1beta/",
        apiKey: null,
      }),
    );
    expect(
      await screen.findByTitle("https://new-gateway.example.com/proxy/v1beta/ · Gemini v1beta（兼容）"),
    ).toBeInTheDocument();
    await user.click(await screen.findByRole("tab", { name: "已发布能力" }));
    await user.click(screen.getByRole("button", { name: "编辑能力参数" }));
    expect(within(screen.getByRole("dialog")).getByText(/与模型名分开配置/)).toBeInTheDocument();
  });

  it("clears untouched official defaults after canceling publication and changing the connection to a proxy", async () => {
    let settings = settingsFixture();
    settings.connections[0]!.capabilities = [];
    server.use(
      http.get("/api/v1/auth/me", () => HttpResponse.json({ id: "admin", role: "ADMIN" })),
      http.get("/api/v1/settings/media-connections", () => HttpResponse.json(settings)),
      http.get("/api/v1/auth/csrf", () => HttpResponse.json({ headerName: "X-XSRF-TOKEN", token: "test" })),
      http.put("/api/v1/settings/media-connections/openai-1", () => {
        settings = {
          ...settings,
          connections: [
            { ...settings.connections[0]!, version: 2, connectionVersion: 2, origin: "https://proxy.example.com/v1" },
          ],
        };
        return HttpResponse.json(settings);
      }),
    );
    mount();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("tab", { name: "媒体连接" }));
    await user.click(await screen.findByRole("button", { name: "发布能力" }));
    await user.click(screen.getByRole("tab", { name: "估算价格" }));
    expect(within(screen.getByRole("dialog")).getByRole("spinbutton", { name: "图片输出 / 百万 Token" })).toHaveValue(
      30,
    );
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "取消" }));
    await user.click(screen.getByRole("button", { name: "编辑连接" }));
    const connectionDialog = within(screen.getByRole("dialog"));
    await user.type(
      connectionDialog.getByRole("textbox", { name: "API Base URL（留空使用官方地址）" }),
      "https://proxy.example.com/v1",
    );
    await user.click(connectionDialog.getByRole("button", { name: "保存连接" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    await user.click(screen.getByRole("button", { name: "发布能力" }));
    await user.click(screen.getByRole("tab", { name: "估算价格" }));
    expect(within(screen.getByRole("dialog")).getByRole("spinbutton", { name: "图片输出 / 百万 Token" })).toHaveValue(
      null,
    );
    expect(
      within(screen.getByRole("dialog")).queryByRole("link", { name: "OpenAI 官方价格来源" }),
    ).not.toBeInTheDocument();
  });

  it("switches OpenAI pricing to separate token rates and persists the selected mode", async () => {
    const settings = settingsFixture(
      {},
      { settings: { model: "gpt-image-2", pricing: { amount: "1", currency: "USD", unit: "IMAGE" } } },
    );
    let submitted: unknown;
    server.use(
      http.get("/api/v1/auth/me", () => HttpResponse.json({ id: "admin", role: "ADMIN" })),
      http.get("/api/v1/settings/media-connections", () => HttpResponse.json(settings)),
      http.get("/api/v1/auth/csrf", () => HttpResponse.json({ headerName: "X-XSRF-TOKEN", token: "test" })),
      http.put("/api/v1/settings/media-connections/openai-1/capabilities/portrait", async ({ request }) => {
        submitted = await request.json();
        return HttpResponse.json(settings);
      }),
    );
    mount();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("tab", { name: "已发布能力" }));
    await user.click(await screen.findByText("编辑能力参数"));
    await user.click(screen.getByRole("tab", { name: "估算价格" }));
    const dialog = within(screen.getByRole("dialog"));
    await selectValue(dialog.getByRole("combobox", { name: "计费方式" }), "TOKEN");
    expect(dialog.queryByRole("spinbutton", { name: "单位价格" })).not.toBeInTheDocument();
    expect(dialog.getByRole("spinbutton", { name: "文本输入 / 百万 Token" })).toHaveValue(5);
    expect(dialog.getByRole("spinbutton", { name: "图片输入 / 百万 Token" })).toHaveValue(8);
    expect(dialog.getByRole("spinbutton", { name: "图片输出 / 百万 Token" })).toHaveValue(30);
    expect(dialog.getByRole("link", { name: "OpenAI 官方价格来源" })).toHaveAttribute(
      "href",
      expect.stringContaining("developers.openai.com"),
    );
    await user.clear(dialog.getByRole("spinbutton", { name: "图片输出 / 百万 Token" }));
    await user.type(dialog.getByRole("spinbutton", { name: "图片输出 / 百万 Token" }), "31");
    await user.click(dialog.getByRole("button", { name: "保存能力" }));
    await waitFor(() =>
      expect(submitted).toMatchObject({
        settings: {
          model: "gpt-image-2",
          tokenPricing: {
            currency: "USD",
            textInputPerMillion: "5",
            imageInputPerMillion: "8",
            imageOutputPerMillion: "31",
          },
        },
      }),
    );
    expect((submitted as { settings: MediaCapability["settings"] }).settings.pricing).toBeUndefined();
  });

  it("persists defaults, price and reference limits while preserving the configured model", async () => {
    const settings = settingsFixture(
      {},
      {
        settings: {
          model: "gateway-image",
          quality: "high",
          defaultParameters: { aspectRatio: "16:9", resolution: "2K", generationCount: 2 },
          maxReferenceImages: 3,
          pricing: { amount: "0.125", currency: "USD", unit: "IMAGE" },
        },
      },
    );
    let submitted: unknown;
    server.use(
      http.get("/api/v1/auth/me", () => HttpResponse.json({ id: "admin", role: "ADMIN" })),
      http.get("/api/v1/settings/media-connections", () => HttpResponse.json(settings)),
      http.get("/api/v1/auth/csrf", () => HttpResponse.json({ headerName: "X-XSRF-TOKEN", token: "test" })),
      http.put("/api/v1/settings/media-connections/openai-1/capabilities/portrait", async ({ request }) => {
        submitted = await request.json();
        return HttpResponse.json(settings);
      }),
    );
    mount();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("tab", { name: "已发布能力" }));
    await user.click(await screen.findByText("编辑能力参数"));
    const dialog = screen.getByRole("dialog");
    await user.click(screen.getByRole("tab", { name: "估算价格" }));
    expect(within(dialog).getByRole("spinbutton", { name: "单位价格" })).toHaveValue(0.125);
    await user.click(screen.getByRole("tab", { name: "默认参数" }));
    expect(within(dialog).getByRole("combobox", { name: "默认分辨率" })).toHaveValue("2K");
    await selectValue(within(dialog).getByRole("combobox", { name: "默认分辨率" }), "4K");
    await user.click(within(dialog).getByRole("button", { name: "保存能力" }));
    await waitFor(() =>
      expect(submitted).toMatchObject({
        settings: {
          model: "gateway-image",
          quality: "high",
          defaultParameters: { aspectRatio: "16:9", resolution: "4K", generationCount: 2 },
          maxReferenceImages: 3,
          pricing: { amount: "0.125", currency: "USD", unit: "IMAGE" },
        },
      }),
    );
  });

  it("saves explicit zero prices and reference limits with an opaque image default", async () => {
    const settings = settingsFixture(
      {},
      {
        settings: {
          model: "gateway-image",
          quality: "high",
          defaultParameters: { aspectRatio: "16:9", resolution: "2K", transparentBackground: true, generationCount: 2 },
          maxReferenceImages: 3,
          pricing: { amount: "0.125", currency: "CNY", unit: "IMAGE" },
        },
      },
    );
    let submitted: unknown;
    server.use(
      http.get("/api/v1/auth/me", () => HttpResponse.json({ id: "admin", role: "ADMIN" })),
      http.get("/api/v1/settings/media-connections", () => HttpResponse.json(settings)),
      http.get("/api/v1/auth/csrf", () => HttpResponse.json({ headerName: "X-XSRF-TOKEN", token: "test" })),
      http.put("/api/v1/settings/media-connections/openai-1/capabilities/portrait", async ({ request }) => {
        submitted = await request.json();
        return HttpResponse.json(settings);
      }),
    );
    mount();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("tab", { name: "已发布能力" }));
    await user.click(await screen.findByText("编辑能力参数"));
    const dialog = screen.getByRole("dialog");
    await user.click(within(dialog).getByRole("tab", { name: "默认参数" }));
    await selectValue(within(dialog).getByRole("combobox", { name: "默认背景" }), "opaque");
    await user.click(within(dialog).getByRole("tab", { name: "输入限制" }));
    const references = within(dialog).getByRole("spinbutton", { name: "最多参考图数量" });
    await user.clear(references);
    await user.type(references, "0");
    await user.click(within(dialog).getByRole("tab", { name: "估算价格" }));
    const amount = within(dialog).getByRole("spinbutton", { name: "单位价格" });
    await user.clear(amount);
    await user.type(amount, "0");
    await user.click(within(dialog).getByRole("button", { name: "保存能力" }));
    await waitFor(() =>
      expect(submitted).toEqual({
        expectedVersion: 4,
        name: "Portrait",
        enabled: true,
        adapterId: "OPENAI_GPT_IMAGE_2",
        settings: {
          model: "gateway-image",
          quality: "high",
          defaultParameters: {
            aspectRatio: "16:9",
            resolution: "2K",
            quality: "high",
            transparentBackground: false,
            generationCount: 2,
          },
          maxReferenceImages: 0,
          pricing: { amount: "0", currency: "CNY", unit: "IMAGE" },
        },
      }),
    );
  });

  it("publishes the fixed Nano Banana 2 image capability", async () => {
    let submitted: unknown;
    server.use(
      http.get("/api/v1/auth/me", () => HttpResponse.json({ id: "admin", role: "ADMIN" })),
      http.get("/api/v1/settings/media-connections", () =>
        HttpResponse.json({
          httpTimeoutDefaults: syntheticHttpTimeoutDefaults,
          defaults: mockDefault,
          connections: [
            {
              id: "google-1",
              name: "Google Gemini",
              platform: "GOOGLE",
              enabled: true,
              version: 0,
              connectionVersion: 1,
              origin: null,
              keyMask: "••••7890",
              connectivityStatus: "NOT_CHECKED",
              realGenerationTested: false,
              capabilities: [],
            },
          ],
        }),
      ),
      http.get("/api/v1/auth/csrf", () => HttpResponse.json({ headerName: "X-XSRF-TOKEN", token: "test" })),
      http.post("/api/v1/settings/media-connections/google-1/capabilities", async ({ request }) => {
        submitted = await request.json();
        return HttpResponse.json({
          httpTimeoutDefaults: syntheticHttpTimeoutDefaults,
          defaults: mockDefault,
          connections: [],
        });
      }),
    );
    mount();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("tab", { name: "媒体连接" }));
    await user.click(await screen.findByRole("button", { name: "发布能力" }));
    await user.type(screen.getByRole("textbox", { name: "新能力名称" }), "Nano Banana 2");
    expect(screen.getByRole("combobox", { name: "固定适配器" })).toHaveValue("GOOGLE_NANO_BANANA_2");
    await user.click(screen.getByRole("combobox", { name: "固定适配器" }));
    expect(screen.getByRole("option", { name: "Nano Banana 2 · Google Gemini" })).toHaveAttribute(
      "data-value",
      "GOOGLE_NANO_BANANA_2",
    );
    await user.keyboard("{Escape}");
    expect(screen.getByText("Google Gemini", { selector: "strong" })).toBeInTheDocument();
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "发布能力" }));
    await waitFor(() =>
      expect(submitted).toEqual({
        name: "Nano Banana 2",
        adapterId: "GOOGLE_NANO_BANANA_2",
        settings: {
          httpTimeouts: syntheticHttpTimeouts,
          model: "",
        },
      }),
    );
  });

  it("separates the settings tabs and preserves a capability draft after closing and switching tabs", async () => {
    server.use(
      http.get("/api/v1/auth/me", () => HttpResponse.json({ id: "admin", role: "ADMIN" })),
      http.get("/api/v1/settings/media-connections", () => HttpResponse.json(settingsFixture())),
    );
    mount();
    const user = userEvent.setup();
    const connectionsTab = await screen.findByRole("tab", { name: "媒体连接" });
    const capabilitiesTab = screen.getByRole("tab", { name: "已发布能力" });
    expect(screen.getAllByRole("tab")).toHaveLength(2);
    expect(capabilitiesTab).toHaveAttribute("aria-selected", "true");
    expect(screen.getAllByRole("tabpanel")).toHaveLength(1);
    expect(screen.getByRole("table", { name: "已发布能力" })).toBeInTheDocument();
    expect(screen.queryByRole("table", { name: "媒体连接" })).not.toBeInTheDocument();
    capabilitiesTab.focus();
    await user.keyboard("{ArrowRight}");
    expect(connectionsTab).toHaveFocus();
    expect(connectionsTab).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("table", { name: "媒体连接" })).toBeInTheDocument();
    expect(screen.queryByRole("table", { name: "已发布能力" })).not.toBeInTheDocument();
    await user.keyboard("{ArrowLeft}");
    expect(capabilitiesTab).toHaveFocus();
    expect(capabilitiesTab).toHaveAttribute("aria-selected", "true");
    expect(screen.getAllByRole("tabpanel")).toHaveLength(1);
    expect(screen.queryByRole("table", { name: "媒体连接" })).not.toBeInTheDocument();
    expect(screen.getByRole("table", { name: "已发布能力" })).toBeInTheDocument();
    const edit = screen.getByRole("button", { name: "编辑能力参数" });
    expect(screen.queryByRole("textbox", { name: "能力名称" })).not.toBeInTheDocument();
    await user.click(edit);
    const name = screen.getByRole("textbox", { name: "能力名称" });
    await user.clear(name);
    await user.type(name, "Unsaved portrait");
    await user.click(screen.getByRole("tab", { name: "默认参数" }));
    expect(screen.queryByRole("textbox", { name: "能力名称" })).not.toBeInTheDocument();
    const resolution = screen.getByRole("combobox", { name: "默认分辨率" });
    await user.click(resolution);
    expect(screen.getByRole("listbox").closest("[role=dialog]")).toBeNull();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(edit).toHaveFocus();
    await user.click(connectionsTab);
    expect(screen.getByRole("table", { name: "媒体连接" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "编辑能力参数" })).not.toBeInTheDocument();
    await user.click(capabilitiesTab);
    await user.click(edit);
    expect(screen.getByRole("textbox", { name: "能力名称" })).toHaveValue("Unsaved portrait");
    const saveButton = screen.getByRole("button", { name: "保存能力" });
    saveButton.focus();
    await user.keyboard("{Tab}");
    expect(screen.getByRole("button", { name: "关闭窗口" })).toHaveFocus();
    await user.keyboard("{Shift>}{Tab}{/Shift}");
    expect(saveButton).toHaveFocus();
    const modelTab = screen.getByRole("tab", { name: "模型配置" });
    await user.click(modelTab);
    await user.keyboard("{ArrowDown}");
    expect(screen.getByRole("tab", { name: "默认参数" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tab", { name: "默认参数" })).toHaveFocus();
  });

  it("requires importing and reviewing a ComfyUI workflow before publishing", async () => {
    const settings = settingsFixture({ platform: "COMFYUI", capabilities: [] });
    // The fixture adds its capability after connection overrides; remove it explicitly.
    settings.connections[0]!.capabilities = [];
    let writes = 0;
    server.use(
      http.get("/api/v1/auth/me", () => HttpResponse.json({ id: "admin", role: "ADMIN" })),
      http.get("/api/v1/settings/media-connections", () => HttpResponse.json(settings)),
      http.post("/api/v1/settings/media-connections/openai-1/capabilities", () => {
        writes += 1;
        return HttpResponse.json(settings);
      }),
    );
    mount();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("tab", { name: "媒体连接" }));
    await user.click(await screen.findByRole("button", { name: "发布能力" }));
    await user.type(screen.getByRole("textbox", { name: "新能力名称" }), "Incomplete model");
    expect(screen.getByRole("button", { name: "2. 节点与参数映射" })).toBeDisabled();
    expect(within(screen.getByRole("dialog")).getByRole("button", { name: "发布能力" })).toBeDisabled();
    expect(screen.getByLabelText("API JSON 内容")).toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: "Checkpoint 文件名" })).not.toBeInTheDocument();
    expect(writes).toBe(0);
  });

  it("creates a Google connection with the configured API address", async () => {
    let submitted: unknown;
    server.use(
      http.get("/api/v1/auth/me", () => HttpResponse.json({ id: "admin", role: "ADMIN" })),
      http.get("/api/v1/settings/media-connections", () =>
        HttpResponse.json({
          connections: [],
          httpTimeoutDefaults: syntheticHttpTimeoutDefaults,
          defaults: mockDefault,
        }),
      ),
      http.get("/api/v1/auth/csrf", () => HttpResponse.json({ headerName: "X-XSRF-TOKEN", token: "test" })),
      http.post("/api/v1/settings/media-connections", async ({ request }) => {
        submitted = await request.json();
        return HttpResponse.json({
          connections: [],
          httpTimeoutDefaults: syntheticHttpTimeoutDefaults,
          defaults: mockDefault,
        });
      }),
    );
    mount();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "添加连接" }));
    await selectValue(screen.getByRole("combobox", { name: "平台" }), "GOOGLE");
    expect(screen.getByRole("note", { name: "Nano Banana 接口配置说明" })).toHaveTextContent(
      "当前接口格式：Gemini v1（默认）",
    );
    await user.type(screen.getByRole("textbox", { name: "连接名称" }), "Google gateway");
    await user.type(
      screen.getByRole("textbox", { name: "API Base URL（留空使用官方地址）" }),
      "https://gemini.example.com",
    );
    await user.type(screen.getByLabelText("API Key"), "mock-key");
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "添加连接" }));
    await waitFor(() =>
      expect(submitted).toEqual({
        name: "Google gateway",
        platform: "GOOGLE",
        origin: "https://gemini.example.com",
        apiKey: "mock-key",
      }),
    );
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("creates an AutoDL token connection and publishes a versioned H3 workflow", async () => {
    let config: MediaSettings = { connections: [], httpTimeoutDefaults: syntheticHttpTimeoutDefaults, defaults: [] };
    const connectionWrites: unknown[] = [];
    const capabilityWrites: unknown[] = [];
    server.use(
      http.get("/api/v1/auth/me", () => HttpResponse.json({ id: "admin", role: "ADMIN" })),
      http.get("/api/v1/settings/media-connections", () => HttpResponse.json(config)),
      http.get("/api/v1/auth/csrf", () => HttpResponse.json({ headerName: "X-XSRF-TOKEN", token: "fake" })),
      http.post("/api/v1/settings/media-connections", async ({ request }) => {
        connectionWrites.push(await request.json());
        config = settingsFixture({ platform: "AUTODL", name: "AutoDL", origin: null });
        config.connections[0]!.capabilities = [];
        return HttpResponse.json(config);
      }),
      http.post("/api/v1/settings/media-connections/openai-1/capabilities", async ({ request }) => {
        capabilityWrites.push(await request.json());
        return HttpResponse.json(config);
      }),
    );
    mount();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "添加连接" }));
    await user.type(screen.getByRole("textbox", { name: "连接名称" }), "AutoDL");
    await selectValue(screen.getByRole("combobox", { name: "平台" }), "AUTODL");
    expect(screen.getByText(/分组为 ComfyUI 的 Token/, { selector: "p.ui-muted" })).toBeInTheDocument();
    await user.type(screen.getByLabelText("API Key"), "fake-autodl-key");
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "添加连接" }));
    await waitFor(() =>
      expect(connectionWrites).toEqual([
        { name: "AutoDL", platform: "AUTODL", origin: null, apiKey: "fake-autodl-key" },
      ]),
    );
    await user.click(await screen.findByRole("tab", { name: "媒体连接" }));
    await user.click(await screen.findByRole("button", { name: "发布能力" }));
    await user.type(screen.getByRole("textbox", { name: "新能力名称" }), "H3 mixed");
    expect(screen.getByRole("combobox", { name: "AutoDL 工作流" })).toHaveValue("minimax_h3_z0903");
    const resolutions = screen.getByRole("group", { name: "可选视频分辨率" });
    await user.click(within(resolutions).getByRole("button", { name: "1088p" }));
    await user.click(within(resolutions).getByRole("button", { name: "1440p" }));
    await selectValue(screen.getByRole("combobox", { name: "默认分辨率" }), "480p");
    await user.type(screen.getByRole("spinbutton", { name: "随机种子（留空使用工作流默认）" }), "123");
    await user.click(screen.getByRole("tab", { name: "估算价格" }));
    await user.type(screen.getByRole("spinbutton", { name: "480p 单位价格" }), "0.1");
    await user.type(screen.getByRole("spinbutton", { name: "768p 单位价格" }), "0.3");
    await user.click(screen.getByRole("tab", { name: "输入限制" }));
    expect(screen.getByRole("spinbutton", { name: "最多参考图数量" })).toHaveAttribute("max", "6");
    expect(screen.getByRole("spinbutton", { name: "最多参考音频数量" })).toHaveAttribute("min", "1");
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "发布能力" }));
    await waitFor(() =>
      expect(capabilityWrites).toEqual([
        {
          name: "H3 mixed",
          adapterId: "AUTODL_COMFY_VIDEO",
          settings: {
            httpTimeouts: syntheticHttpTimeouts,
            workflowId: "minimax_h3_z0903",
            videoResolution: "480p",
            videoResolutions: ["480p", "768p"],
            pricingByResolution: {
              "480p": { amount: "0.1", currency: "CNY", unit: "SECOND" },
              "768p": { amount: "0.3", currency: "CNY", unit: "SECOND" },
            },
            seed: 123,
          },
        },
      ]),
    );
    expect(window.localStorage.getItem("mediaApiKey")).toBeNull();
  });

  it("publishes an imported AutoDL target with its complete local definition and tier price", async () => {
    const fixture = settingsFixture({ platform: "AUTODL", name: "AutoDL", origin: null, capabilities: [] });
    const definition: NonNullable<MediaCapability["settings"]["workflowDefinition"]> = {
      schemaVersion: 1,
      id: "future_video_v1",
      label: "Future video",
      minimumSeconds: 1,
      maximumSeconds: 20,
      promptLimit: 10000,
      mode: "TEXT",
      imageFields: [],
      audioFields: [],
      minimumImages: 0,
      minimumAudios: 0,
      resolutions: ["720p横(1280*720)", "720p竖(720*1280)"],
      defaultResolution: "720p",
      supportsSeed: false,
    };
    const published: unknown[] = [];
    server.use(
      http.get("/api/v1/auth/me", () => HttpResponse.json({ id: "admin", role: "ADMIN" })),
      http.get("/api/v1/settings/media-connections", () => HttpResponse.json(fixture)),
      http.get("/api/v1/auth/csrf", () => HttpResponse.json({ headerName: "X-XSRF-TOKEN", token: "fake" })),
      http.get("/api/v1/settings/autodl-workflows", () =>
        HttpResponse.json({ items: [{ id: definition.id, label: definition.label }] }),
      ),
      http.post("/api/v1/settings/autodl-workflows/preview", () => HttpResponse.json(definition)),
      http.post("/api/v1/settings/media-connections/openai-1/capabilities", async ({ request }) => {
        published.push(await request.json());
        return HttpResponse.json(fixture);
      }),
    );
    mount();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("tab", { name: "媒体连接" }));
    await user.click(await screen.findByRole("button", { name: "发布能力" }));
    await user.type(screen.getByRole("textbox", { name: "新能力名称" }), "Future video");
    await user.click(screen.getByRole("button", { name: "刷新官方工作流目录" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "刷新官方工作流目录" })).toBeEnabled());
    await selectValue(screen.getByRole("combobox", { name: "AutoDL 工作流" }), definition.id);
    expect(await screen.findByRole("textbox", { name: "工作流 ID" })).toHaveValue(definition.id);
    expect(published).toEqual([]);
    await user.click(screen.getByRole("tab", { name: "估算价格" }));
    await user.type(screen.getByRole("spinbutton", { name: "720p 单位价格" }), "0.2");
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "发布能力" }));
    await waitFor(() =>
      expect(published).toEqual([
        {
          name: "Future video",
          adapterId: "AUTODL_COMFY_VIDEO",
          settings: {
            httpTimeouts: syntheticHttpTimeouts,
            workflowId: definition.id,
            workflowDefinition: definition,
            videoResolution: "720p",
            videoResolutions: ["720p"],
            pricingByResolution: { "720p": { amount: "0.2", currency: "CNY", unit: "SECOND" } },
          },
        },
      ]),
    );
  });
});

describe("capability deletion", () => {
  function serve(settings: MediaSettings) {
    server.use(
      http.get("/api/v1/auth/csrf", () => HttpResponse.json({ token: "synthetic-csrf", headerName: "X-CSRF-TOKEN" })),
      http.get("/api/v1/auth/me", () => HttpResponse.json({ id: "admin", role: "ADMIN" })),
      http.get("/api/v1/settings/media-connections", () => HttpResponse.json(settings)),
    );
  }

  it("cancels without deleting and confirms with the displayed version", async () => {
    const settings = settingsFixture();
    serve(settings);
    const versions: string[] = [];
    server.use(
      http.delete("/api/v1/settings/media-connections/openai-1/capabilities/portrait", ({ request }) => {
        versions.push(new URL(request.url).searchParams.get("expectedVersion")!);
        return HttpResponse.json({
          ...settings,
          connections: [{ ...settings.connections[0], capabilities: [] }],
          httpTimeoutDefaults: syntheticHttpTimeoutDefaults,
          defaults: settings.defaults.map(item =>
            item.capabilityId === "portrait" ? { ...item, capabilityId: null, version: 1 } : item,
          ),
        });
      }),
    );
    const user = userEvent.setup();
    const client = mount();
    client.setQueryData(["media-functions"], []);
    await user.click(await screen.findByRole("tab", { name: "已发布能力" }));
    await user.click(await screen.findByRole("button", { name: "更多操作：Portrait" }));
    await user.click(screen.getByRole("menuitem", { name: "删除能力" }));
    expect(screen.getByRole("dialog")).toHaveTextContent("历史结果和已受理任务保留");
    expect(versions).toEqual([]);
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "取消" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(versions).toEqual([]);
    await user.click(screen.getByRole("button", { name: "更多操作：Portrait" }));
    await user.click(screen.getByRole("menuitem", { name: "删除能力" }));
    await user.click(screen.getByRole("button", { name: "确认删除" }));
    await waitFor(() => expect(screen.queryByText("Portrait")).not.toBeInTheDocument());
    expect(versions).toEqual(["4"]);
    expect(client.getQueryState(["media-functions"])?.isInvalidated).toBe(true);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("prevents repeated deletion and closing while the request is pending", async () => {
    serve(settingsFixture());
    let finish: (() => void) | undefined;
    const pending = new Promise<void>(resolve => {
      finish = resolve;
    });
    let attempts = 0;
    server.use(
      http.delete("/api/v1/settings/media-connections/openai-1/capabilities/portrait", async () => {
        attempts += 1;
        await pending;
        return HttpResponse.json(
          { title: "删除失败", detail: "请重试", code: "INTERNAL_ERROR" },
          { status: 500, headers: { "Content-Type": "application/problem+json" } },
        );
      }),
    );
    const user = userEvent.setup();
    mount();
    await user.click(await screen.findByRole("tab", { name: "已发布能力" }));
    await user.click(await screen.findByRole("button", { name: "更多操作：Portrait" }));
    await user.click(screen.getByRole("menuitem", { name: "删除能力" }));
    await user.click(screen.getByRole("button", { name: "确认删除" }));
    await waitFor(() => expect(attempts).toBe(1));
    const pendingButton = screen.getByRole("button", { name: "正在删除…" });
    expect(pendingButton).toBeDisabled();
    expect(pendingButton).toHaveAttribute("aria-busy", "true");
    expect(within(screen.getByRole("dialog")).getByRole("button", { name: "取消" })).toBeDisabled();
    await user.keyboard("{Escape}");
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    finish?.();
    await screen.findByText("请重试");
    expect(screen.getByRole("button", { name: "确认删除" })).toBeEnabled();
    expect(attempts).toBe(1);
  });

  it("allows deleting a disabled capability on a disabled connection", async () => {
    serve(settingsFixture({ enabled: false }, { enabled: false }));
    mount();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("tab", { name: "已发布能力" }));
    await user.click(await screen.findByRole("button", { name: "更多操作：Portrait" }));
    expect(screen.getByRole("menuitem", { name: "删除能力" })).not.toHaveAttribute("aria-disabled", "true");
  });

  it("retains the confirmation and capability when deletion fails, then allows retry", async () => {
    const settings = settingsFixture();
    serve(settings);
    let attempts = 0;
    server.use(
      http.delete("/api/v1/settings/media-connections/openai-1/capabilities/portrait", () => {
        attempts += 1;
        return HttpResponse.json(
          { title: "删除失败", detail: "请重试", code: "INTERNAL_ERROR" },
          { status: 500, headers: { "Content-Type": "application/problem+json" } },
        );
      }),
    );
    const user = userEvent.setup();
    mount();
    await user.click(await screen.findByRole("tab", { name: "已发布能力" }));
    await user.click(await screen.findByRole("button", { name: "更多操作：Portrait" }));
    await user.click(screen.getByRole("menuitem", { name: "删除能力" }));
    await user.click(screen.getByRole("button", { name: "确认删除" }));
    expect(
      await within(screen.getByRole("dialog", { name: "删除能力 · Portrait" })).findByText(/请重试/),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "确认删除" }));
    await waitFor(() => expect(attempts).toBe(2));
    await waitFor(() => expect(screen.getByRole("button", { name: "取消" })).toBeEnabled());
    await user.click(screen.getByRole("button", { name: "取消" }));
    expect(within(screen.getByRole("table", { name: "已发布能力" })).getByText("Portrait")).toBeVisible();
  });

  it("requires loading the new version after a concurrent edit", async () => {
    let settings = settingsFixture();
    serve(settings);
    const versions: string[] = [];
    server.use(
      http.get("/api/v1/settings/media-connections", () => HttpResponse.json(settings)),
      http.delete("/api/v1/settings/media-connections/openai-1/capabilities/portrait", ({ request }) => {
        versions.push(new URL(request.url).searchParams.get("expectedVersion")!);
        settings = settingsFixture({}, { version: 5 });
        return HttpResponse.json(
          { title: "配置冲突", detail: "能力已修改", code: "MEDIA_CAPABILITY_CONFLICT" },
          { status: 409 },
        );
      }),
    );
    const user = userEvent.setup();
    mount();
    await user.click(await screen.findByRole("tab", { name: "已发布能力" }));
    await user.click(await screen.findByRole("button", { name: "更多操作：Portrait" }));
    await user.click(screen.getByRole("menuitem", { name: "删除能力" }));
    await user.click(screen.getByRole("button", { name: "确认删除" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "确认删除" })).toBeDisabled());
    await user.click(screen.getByRole("button", { name: /载入最新/ }));
    expect(screen.getByRole("button", { name: "确认删除" })).toBeEnabled();
    await user.click(screen.getByRole("button", { name: "确认删除" }));
    await waitFor(() => expect(versions).toEqual(["4", "5"]));
  });

  it("does not offer deletion for built-in local capabilities", async () => {
    serve(settingsFixture({ platform: "LOCAL" }, { adapterId: "LOCAL_IMAGE_PROCESSOR" }));
    mount();
    await clickControl(await screen.findByRole("tab", { name: "已发布能力" }));
    await within(screen.getByRole("table", { name: "已发布能力" })).findByText("Portrait");
    expect(screen.queryByRole("button", { name: "更多操作：Portrait" })).not.toBeInTheDocument();
  });
});

describe("MediaSettingsPage catalog workflow", () => {
  function serveCatalog() {
    const fixture = settingsFixture();
    server.use(
      http.get("/api/v1/auth/me", () => HttpResponse.json({ id: "admin", role: "ADMIN" })),
      http.get("/api/v1/settings/media-connections", () => HttpResponse.json(fixture)),
    );
    return fixture;
  }

  it("publishes directly from the capability catalog through an explicit connection choice", async () => {
    serveCatalog();
    mount();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("tab", { name: "已发布能力" }));
    await user.click(screen.getByRole("button", { name: "发布新能力" }));
    const picker = screen.getByRole("dialog", { name: "选择发布到哪个连接" });
    await user.click(within(picker).getByRole("button", { name: /OpenAI/ }));
    const editor = await screen.findByRole("dialog", { name: "发布新能力" });
    expect(within(editor).getByRole("textbox", { name: "新能力名称" })).toHaveValue("");
    expect(within(editor).getByRole("button", { name: "发布能力" })).toBeEnabled();
    expect(within(editor).getByRole("tab", { name: "模型配置" })).toHaveAttribute("aria-selected", "true");
  });

  it("filters names, status and media type without discarding a closed capability draft", async () => {
    serveCatalog();
    mount();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("tab", { name: "已发布能力" }));
    await user.click(screen.getByRole("button", { name: "编辑能力参数" }));
    const editor = screen.getByRole("dialog");
    const name = within(editor).getByRole("textbox", { name: "能力名称" });
    await user.clear(name);
    await user.type(name, "Local unsaved draft");
    await user.click(within(editor).getByRole("button", { name: "取消" }));
    const search = screen.getByRole("textbox", { name: "搜索连接与能力" });
    await user.type(search, "missing model");
    expect(
      within(screen.getByRole("tabpanel", { name: "已发布能力" })).getByText("没有匹配的配置"),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "编辑能力参数" })).not.toBeInTheDocument();
    await user.clear(search);
    await user.type(search, "portrait");
    expect(screen.getByRole("button", { name: "编辑能力参数" })).toBeInTheDocument();
    await selectValue(screen.getByRole("combobox", { name: "筛选配置状态" }), "disabled");
    expect(
      within(screen.getByRole("tabpanel", { name: "已发布能力" })).getByText("没有匹配的配置"),
    ).toBeInTheDocument();
    await selectValue(screen.getByRole("combobox", { name: "筛选配置状态" }), "all");
    await selectValue(screen.getByRole("combobox", { name: "全部类型" }), "VIDEO_GENERATION");
    const catalog = screen.getByRole("tabpanel", { name: "已发布能力" });
    expect(within(catalog).getByText("没有匹配的配置")).toBeVisible();
    expect(screen.queryByRole("button", { name: "编辑能力参数" })).not.toBeInTheDocument();
    await selectValue(screen.getByRole("combobox", { name: "全部类型" }), "IMAGE_GENERATION");
    expect(screen.getByRole("button", { name: "编辑能力参数" })).toBeVisible();
    await selectValue(screen.getByRole("combobox", { name: "全部类型" }), "local");
    await user.click(within(catalog).getByRole("button", { name: "清除筛选" }));
    expect(search).toHaveValue("");
    expect(screen.getByRole("combobox", { name: "全部类型" })).toHaveValue("all");
    await user.click(screen.getByRole("button", { name: "编辑能力参数" }));
    expect(within(screen.getByRole("dialog")).getByRole("textbox", { name: "能力名称" })).toHaveValue(
      "Local unsaved draft",
    );
  });
});

it("retains unparsed RunningHub JSON when closing and reopening a publishing session", async () => {
  const fixture = settingsFixture({ platform: "RUNNINGHUB" });
  server.use(
    http.get("/api/v1/auth/me", () => HttpResponse.json({ id: "admin", role: "ADMIN" })),
    http.get("/api/v1/settings/media-connections", () => HttpResponse.json(fixture)),
  );
  mount();
  const user = userEvent.setup();
  await user.click(await screen.findByRole("tab", { name: "媒体连接" }));
  await user.click(await screen.findByRole("button", { name: "发布能力" }));
  await user.click(screen.getByText("导入 / 已保存的 JSON"));
  await user.type(
    screen.getByRole("textbox", { name: "nodeInfoList 或 ComfyUI API-format JSON" }),
    "unfinished JSON draft",
  );
  await user.click(screen.getByRole("button", { name: "取消" }));
  await user.click(screen.getByRole("button", { name: "发布能力" }));
  await user.click(screen.getByText("导入 / 已保存的 JSON"));
  expect(screen.getByRole("textbox", { name: "nodeInfoList 或 ComfyUI API-format JSON" })).toHaveValue(
    "unfinished JSON draft",
  );
});

it.each([false, true])("fills ComfyUI explicitly without saving or losing the draft (editing=%s)", async editing => {
  const writes: unknown[] = [];
  const fixture = settingsFixture({ platform: "COMFYUI", origin: "http://192.168.1.2:8188", capabilities: [] });
  server.use(
    http.get("/api/v1/auth/me", () => HttpResponse.json({ id: "admin", role: "ADMIN" })),
    http.get("/api/v1/settings/media-connections", () =>
      HttpResponse.json(
        editing
          ? fixture
          : { connections: [], httpTimeoutDefaults: syntheticHttpTimeoutDefaults, defaults: mockDefault },
      ),
    ),
    http.get("/api/v1/auth/csrf", () => HttpResponse.json({ headerName: "X-XSRF-TOKEN", token: "test" })),
    http.post("/api/v1/settings/local-services/discover", async ({ request }) => {
      expect(await request.json()).toEqual({ service: "COMFYUI" });
      return HttpResponse.json({
        service: "COMFYUI",
        runtime: "CONTAINER",
        status: "FOUND",
        endpoint: "http://192.168.65.254:8188",
      });
    }),
    http.post("/api/v1/settings/media-connections", async ({ request }) => {
      writes.push(await request.json());
      return new HttpResponse(null, { status: 500 });
    }),
    http.put("/api/v1/settings/media-connections/openai-1", async ({ request }) => {
      writes.push(await request.json());
      return new HttpResponse(null, { status: 500 });
    }),
  );
  mount();
  const user = userEvent.setup();
  if (editing) {
    await user.click(await screen.findByRole("tab", { name: "媒体连接" }));
    await user.click(await screen.findByRole("button", { name: "编辑连接" }));
  } else {
    await user.click(await screen.findByRole("button", { name: "添加连接" }));
  }
  const dialog = screen.getByRole("dialog");
  const name = within(dialog).getByRole("textbox", { name: "连接名称" });
  await user.clear(name);
  await user.type(name, "Draft Comfy");
  const origin = within(dialog).getByRole("textbox", { name: "ComfyUI 地址" });
  expect(origin).toHaveAccessibleDescription(
    "Docker 内的 127.0.0.1 指向容器自身。可使用下方本机发现，或填写服务器可访问的 ComfyUI 地址。",
  );
  await user.clear(origin);
  await user.type(origin, "http://192.168.1.3:8188");
  await user.click(within(dialog).getByRole("button", { name: "查找本机 ComfyUI" }));
  expect(within(dialog).getByRole("button", { name: editing ? "保存连接" : "添加连接" })).toBeInTheDocument();
  const fill = await within(dialog).findByRole("button", { name: "填入地址" });
  expect(origin).toHaveValue("http://192.168.1.3:8188");
  await user.click(fill);
  expect(origin).toHaveValue("http://192.168.65.254:8188");
  expect(name).toHaveValue("Draft Comfy");
  expect(writes).toEqual([]);
});

it("keeps the current ComfyUI graph when an old output type's preview finishes", async () => {
  const fixture = settingsFixture({
    id: "comfy-1",
    name: "ComfyUI",
    platform: "COMFYUI",
    origin: "http://127.0.0.1:8188",
  });
  fixture.connections[0]!.capabilities = [];
  let previews = 0,
    releaseFirst = () => {};
  const first = new Promise<void>(resolve => {
    releaseFirst = resolve;
  });
  server.use(
    http.get("/api/v1/auth/me", () => HttpResponse.json({ id: "admin", role: "ADMIN" })),
    http.get("/api/v1/settings/media-connections", () => HttpResponse.json(fixture)),
    http.get("/api/v1/auth/csrf", () => HttpResponse.json({ headerName: "X-XSRF-TOKEN", token: "synthetic" })),
    http.post("/api/v1/settings/media-connections/comfy-1/comfyui/preview", async () => {
      if (++previews === 1) await first;
      return HttpResponse.json(comfyGraph);
    }),
  );
  const client = mount(),
    user = userEvent.setup();
  await user.click(await screen.findByRole("tab", { name: "媒体连接" }));
  await user.click(await screen.findByRole("button", { name: "发布能力" }));
  await selectValue(screen.getByRole("combobox", { name: "主输出类型" }), "COMFY_IMAGE_V1");
  await user.upload(
    screen.getByLabelText("选择 API JSON 文件"),
    new File([JSON.stringify(comfyGraph)], "old.json", { type: "application/json" }),
  );
  await user.click(screen.getByRole("button", { name: "解析工作流" }));
  await waitFor(() => expect(previews).toBe(1));
  try {
    await selectValue(screen.getByRole("combobox", { name: "主输出类型" }), "COMFY_VIDEO_V1");
    await user.upload(
      screen.getByLabelText("选择 API JSON 文件"),
      new File([JSON.stringify(comfyGraph)], "current.json", { type: "application/json" }),
    );
    await user.click(screen.getByRole("button", { name: "解析工作流" }));
    await user.click(await screen.findByRole("button", { name: /#14.*CustomGenerator/ }));
    fireEvent.change(screen.getByLabelText("steps 的固定值"), { target: { value: "77" } });
    expect(screen.getByLabelText("steps 的固定值")).toHaveValue(77);
  } finally {
    await act(async () => releaseFirst());
  }
  await waitFor(() => expect(client.isMutating()).toBe(0));
  expect(screen.getByRole("combobox", { name: "主输出类型" })).toHaveValue("COMFY_VIDEO_V1");
  expect(screen.getByLabelText("steps 的固定值")).toHaveValue(77);
  expect(previews).toBe(2);
});

it("keeps an explicitly reloaded ComfyUI baseline when its previous preview finishes", async () => {
  const fixture = settingsFixture(
    { platform: "COMFYUI", name: "ComfyUI", origin: "http://127.0.0.1:8188" },
    {
      adapterId: "COMFY_VIDEO_V1",
      kind: "VIDEO_GENERATION",
      settings: { comfyWorkflow: comfyDefinition },
    },
  );
  const latest = structuredClone(fixture),
    capability = latest.connections[0]!.capabilities[0]!;
  capability.version = 5;
  capability.settings.comfyWorkflow!.graph["14"]!.inputs.steps = 32;
  let reads = 0,
    previews = 0,
    release = () => {};
  const pending = new Promise<void>(resolve => {
    release = resolve;
  });
  server.use(
    http.get("/api/v1/auth/me", () => HttpResponse.json({ id: "admin", role: "ADMIN" })),
    http.get("/api/v1/settings/media-connections", () => HttpResponse.json(++reads === 1 ? fixture : latest)),
    http.get("/api/v1/auth/csrf", () => HttpResponse.json({ headerName: "X-XSRF-TOKEN", token: "synthetic" })),
    http.post("/api/v1/settings/media-connections/openai-1/comfyui/preview", async () => {
      previews++;
      await pending;
      return HttpResponse.json(comfyGraph);
    }),
  );
  const client = mount(),
    user = userEvent.setup();
  await user.click(await screen.findByRole("tab", { name: "已发布能力" }));
  await user.click(await screen.findByRole("button", { name: "编辑能力参数" }));
  await user.click(screen.getByRole("button", { name: "1. 导入工作流" }));
  await user.click(screen.getByRole("button", { name: "替换工作流并重新映射" }));
  await waitFor(() => expect(previews).toBe(1));
  try {
    await act(async () => {
      await client.refetchQueries({ queryKey: ["settings", "media"], exact: true });
    });
    await user.click(await screen.findByRole("button", { name: "载入最新版本" }));
  } finally {
    await act(async () => release());
  }
  await waitFor(() => expect(client.isMutating()).toBe(0));
  await user.click(screen.getByRole("button", { name: "2. 节点与参数映射" }));
  await user.click(screen.getByRole("button", { name: /#14.*CustomGenerator/ }));
  expect(screen.getByLabelText("steps 的固定值")).toHaveValue(32);
  await user.click(screen.getByRole("button", { name: "1. 导入工作流" }));
  expect(JSON.parse((screen.getByLabelText("API JSON 内容") as HTMLTextAreaElement).value)["14"].inputs.steps).toBe(32);
});
