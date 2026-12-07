import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { t } from "../../shared/i18n";
import { MediaPreviewDialog } from "./MediaPreviewDialog";

const IMAGE_URL = "/synthetic-preview.png";
const VIDEO_URL = "/synthetic-preview.webm";
const IMAGE_WIDTH = 2400;
const IMAGE_HEIGHT = 1600;
const VIEWPORT_WIDTH = 1024;
const VIEWPORT_HEIGHT = 640;
const GALLERY_SLIDES = [
  { src: IMAGE_URL, alt: "Slot 1", width: IMAGE_WIDTH, height: IMAGE_HEIGHT },
  { src: "/synthetic-third.png", alt: "Slot 3", width: IMAGE_WIDTH, height: IMAGE_HEIGHT },
] as const;

function PreviewHarness({
  kind = "image",
  gallery = false,
  hasPoster = true,
  onCanvasEvent = () => {},
  onClose = () => {},
}: {
  kind?: "image" | "video";
  gallery?: boolean;
  hasPoster?: boolean;
  onCanvasEvent?: () => void;
  onClose?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [index, setIndex] = useState(1);
  return (
    <div
      onKeyDown={onCanvasEvent}
      onKeyUp={onCanvasEvent}
      onPointerDown={onCanvasEvent}
      onMouseDown={onCanvasEvent}
      onWheel={onCanvasEvent}
      onClick={onCanvasEvent}
      onDoubleClick={onCanvasEvent}
    >
      <button onClick={() => setOpen(true)}>打开预览</button>
      {open ? (
        <MediaPreviewDialog
          kind={kind}
          title="合成素材"
          sourceUrl={kind === "image" ? IMAGE_URL : VIDEO_URL}
          posterSrc={kind === "video" && hasPoster ? IMAGE_URL : undefined}
          contentType={kind === "video" ? "video/webm" : undefined}
          width={IMAGE_WIDTH}
          height={IMAGE_HEIGHT}
          imageGallery={
            gallery
              ? {
                  slides: GALLERY_SLIDES,
                  index,
                  onIndexChange: setIndex,
                  positionLabel: index === 1 ? "03 / 04" : "01 / 04",
                }
              : undefined
          }
          onClose={() => {
            onClose();
            setOpen(false);
          }}
        />
      ) : null}
    </div>
  );
}

const fullscreenDescriptor = Object.getOwnPropertyDescriptor(document, "fullscreenEnabled");

beforeEach(() => {
  // jsdom 不计算布局，给真实预览组件提供固定视口尺寸。
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(VIEWPORT_WIDTH);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(VIEWPORT_HEIGHT);
  Object.defineProperty(document, "fullscreenEnabled", { configurable: true, value: true });
});

afterEach(() => {
  if (fullscreenDescriptor) Object.defineProperty(document, "fullscreenEnabled", fullscreenDescriptor);
  else Reflect.deleteProperty(document, "fullscreenEnabled");
  Reflect.deleteProperty(document, "fullscreenElement");
  Reflect.deleteProperty(HTMLElement.prototype, "requestFullscreen");
  Reflect.deleteProperty(document, "exitFullscreen");
});

async function openPreview() {
  const user = userEvent.setup();
  const trigger = screen.getByRole("button", { name: "打开预览" });
  await user.click(trigger);
  const dialog = await screen.findByRole("dialog");
  return { user, trigger, dialog };
}

describe("MediaPreviewDialog", () => {
  it("renders the real YARL image viewer with zoom and no single-slide navigation", async () => {
    render(<PreviewHarness />);
    const { user, dialog } = await openPreview();
    expect(dialog).toHaveAttribute("aria-label", "合成素材 的图片预览");
    expect(dialog).toHaveAttribute("aria-modal", "true");
    expect(dialog).toHaveClass("yarl__portal");
    expect(within(dialog).getByRole("img", { name: "合成素材" })).toHaveAttribute("src", IMAGE_URL);
    const loading = within(dialog).getByRole("status", { name: "正在加载预览" });
    expect(loading).toHaveClass("canvas-loading-state", "canvas-loading-state--compact");
    expect(loading).toHaveTextContent("正在加载预览");
    expect(dialog.querySelector(".media-preview-state img")).not.toBeInTheDocument();
    expect(dialog.querySelector(".yarl__navigation_prev,.yarl__navigation_next")).toBeNull();
    const zoomIn = within(dialog).getByRole("button", { name: "放大" });
    expect(zoomIn).toBeEnabled();
    expect(within(dialog).getByRole("button", { name: "缩小" })).toBeDisabled();
    await user.click(zoomIn);
    expect(within(dialog).getByRole("img").closest(".yarl__slide_wrapper")).toHaveStyle({
      transform: "scale(2) translateX(0px) translateY(0px)",
    });
    expect(within(dialog).getByRole("button", { name: "缩小" })).toBeEnabled();
  });

  it("navigates a finite gallery without losing focus or loading offscreen photos", async () => {
    render(<PreviewHarness gallery />);
    const { user, trigger, dialog } = await openPreview();
    const viewer = within(dialog);
    const previous = viewer.getByRole("button", { name: t("media.preview.previousImage") });
    const next = viewer.getByRole("button", { name: t("media.preview.nextImage") });
    const close = viewer.getByRole("button", { name: "关闭预览" });
    await waitFor(() => expect(close).toHaveFocus());
    expect(viewer.getByRole("img", { name: "Slot 3" })).toHaveAttribute("src", GALLERY_SLIDES[1].src);
    expect(dialog.querySelectorAll(".yarl__slide_image")).toHaveLength(1);
    expect(viewer.getByText("03 / 04")).toBeVisible();
    expect(next).toHaveAttribute("aria-disabled", "true");

    await user.click(previous);
    expect(viewer.getByRole("img", { name: "Slot 1" })).toHaveAttribute("src", IMAGE_URL);
    expect(viewer.getByText("01 / 04")).toBeVisible();
    expect(previous).toHaveAttribute("aria-disabled", "true");
    expect(previous).toHaveFocus();
    await user.keyboard("{ArrowLeft}");
    expect(viewer.getByText("01 / 04")).toBeVisible();
    await user.keyboard("{ArrowRight}");
    expect(viewer.getByText("03 / 04")).toBeVisible();
    expect(previous).toHaveFocus();
    expect(screen.getByRole("dialog")).toBe(dialog);

    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(trigger).toHaveFocus();
  });

  it("retries a failed image and keeps focus in the existing dialog", async () => {
    render(<PreviewHarness />);
    const { user, dialog } = await openPreview();
    expect(within(dialog).getByRole("status", { name: "正在加载预览" })).toBeInTheDocument();
    const image = within(dialog).getByRole("img", { name: "合成素材" });
    fireEvent.error(image);
    const error = within(dialog).getByRole("alert");
    expect(error).toHaveClass("media-preview-error");
    expect(error).toHaveTextContent("媒体加载失败，请重试");
    expect(error.querySelector("p > svg")).toHaveAttribute("aria-hidden", "true");
    expect(error.querySelector("img")).not.toBeInTheDocument();
    expect(within(dialog).queryByRole("status")).not.toBeInTheDocument();
    await user.click(within(error).getByRole("button", { name: "重试加载" }));
    expect(screen.getByRole("dialog")).toBe(dialog);
    expect(within(dialog).getByRole("button", { name: "关闭预览" })).toHaveFocus();
    const retriedImage = within(dialog).getByRole("img", { name: "合成素材" });
    expect(retriedImage).not.toBe(image);
    expect(retriedImage).toHaveAttribute("src", IMAGE_URL);
    expect(within(dialog).getByRole("status", { name: "正在加载预览" })).toBeInTheDocument();
    expect(within(dialog).queryByRole("alert")).not.toBeInTheDocument();
    fireEvent.load(retriedImage);
    await waitFor(() => expect(within(dialog).queryByRole("status")).not.toBeInTheDocument());
    expect(within(dialog).getByRole("img", { name: "合成素材" })).toBe(retriedImage);
  });

  it("uses shared review controls with metadata preload without autoplay", async () => {
    const play = vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();
    render(<PreviewHarness kind="video" />);
    const { dialog } = await openPreview();
    expect(dialog).toHaveAttribute("aria-label", "合成素材 的视频预览");
    const video = dialog.querySelector("video");
    expect(video).not.toHaveAttribute("controls");
    expect(video).toHaveAttribute("preload", "metadata");
    expect(video).toHaveAttribute("playsinline");
    expect(video).not.toHaveAttribute("autoplay");
    expect(video).toHaveAttribute("poster", IMAGE_URL);
    const loading = within(dialog).getByRole("status", { name: "正在加载预览" });
    expect(loading).toHaveClass("canvas-loading-state", "canvas-loading-state--compact");
    expect(loading.closest(".media-preview-loading")).toHaveAttribute("data-with-poster", "true");
    expect(dialog.querySelector(".media-preview-state img")).not.toBeInTheDocument();
    expect(video?.querySelector("source")).toHaveAttribute("src", VIDEO_URL);
    expect(video?.querySelector("source")).toHaveAttribute("type", "video/webm");
    expect(within(dialog).queryByRole("button", { name: "放大" })).not.toBeInTheDocument();
    expect(play).not.toHaveBeenCalled();
    Object.defineProperty(video, "duration", { configurable: true, value: 5 });
    fireEvent.loadedMetadata(video!);
    expect(within(dialog).getByRole("slider", { name: "审片进度" })).toHaveAttribute("data-slot", "range");
    expect(within(dialog).queryByRole("status")).not.toBeInTheDocument();
    expect(Number(video?.getAttribute("width")) / Number(video?.getAttribute("height"))).toBeCloseTo(
      IMAGE_WIDTH / IMAGE_HEIGHT,
    );
  });

  it("shows shared loading feedback for a posterless video until its metadata arrives", async () => {
    render(<PreviewHarness kind="video" hasPoster={false} />);
    const { dialog } = await openPreview();
    const video = dialog.querySelector("video")!;
    const loading = within(dialog).getByRole("status", { name: "正在加载预览" });
    const overlay = dialog.querySelector(".media-preview-loading");
    expect(overlay).toContainElement(loading);
    expect(overlay).not.toHaveAttribute("data-with-poster");
    expect(loading).toHaveClass("canvas-loading-state", "canvas-loading-state--compact");
    expect(overlay?.querySelector("img")).not.toBeInTheDocument();
    expect(video).not.toHaveAttribute("poster");
    expect(video.querySelector("source")).toHaveAttribute("src", VIDEO_URL);
    expect(within(dialog).queryByRole("alert")).not.toBeInTheDocument();

    fireEvent.loadedMetadata(video);
    expect(overlay).not.toBeInTheDocument();
    expect(within(dialog).queryByRole("status")).not.toBeInTheDocument();
    expect(dialog.querySelector("video")).toBe(video);
  });

  it("retries native video failures with a new player and the same precise source", async () => {
    render(<PreviewHarness kind="video" />);
    const { user, dialog } = await openPreview();
    const video = dialog.querySelector("video");
    fireEvent.error(video!);
    const error = within(dialog).getByRole("alert");
    expect(error).toHaveClass("media-preview-error");
    expect(error).toHaveTextContent("媒体加载失败，请重试");
    expect(error.querySelector("p > svg")).toHaveAttribute("aria-hidden", "true");
    expect(error.querySelector("img")).not.toBeInTheDocument();
    expect(within(dialog).queryByRole("status")).not.toBeInTheDocument();
    await user.click(within(error).getByRole("button", { name: "重试加载" }));
    const retriedVideo = dialog.querySelector("video");
    expect(retriedVideo).not.toBe(video);
    expect(retriedVideo?.querySelector("source")).toHaveAttribute("src", VIDEO_URL);
    expect(retriedVideo).not.toHaveAttribute("autoplay");
    expect(
      within(dialog).getByRole("status", { name: "正在加载预览" }).closest(".media-preview-loading"),
    ).toHaveAttribute("data-with-poster", "true");
    fireEvent.loadedMetadata(retriedVideo!);
    expect(within(dialog).queryByRole("alert")).not.toBeInTheDocument();
    expect(within(dialog).queryByRole("status")).not.toBeInTheDocument();
  });

  it("stops active video playback as closing starts", async () => {
    const pause = vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
    const onClose = vi.fn();
    render(<PreviewHarness kind="video" onClose={onClose} />);
    const { user, dialog } = await openPreview();
    const video = dialog.querySelector("video")!;
    Object.defineProperty(video, "paused", { configurable: true, value: false });
    fireEvent.play(video);
    expect(pause).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole("button", { name: "关闭预览" }));
    expect(pause).toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("contains keyboard and pointer events in the portal, cycles focus and restores the trigger", async () => {
    const onCanvasEvent = vi.fn();
    const documentKey = vi.fn();
    render(<PreviewHarness onCanvasEvent={onCanvasEvent} />);
    const { user, trigger, dialog } = await openPreview();
    onCanvasEvent.mockClear();
    const close = within(dialog).getByRole("button", { name: "关闭预览" });
    await waitFor(() => expect(close).toHaveFocus());
    document.addEventListener("keydown", documentKey);
    try {
      for (const key of ["Delete", "Backspace", " ", "v"]) fireEvent.keyDown(close, { key });
      fireEvent.keyUp(close, { key: "Delete" });
      const image = within(dialog).getByRole("img");
      fireEvent.pointerDown(image, { clientX: 0, clientY: 0 });
      fireEvent.mouseDown(image);
      fireEvent.wheel(image, { deltaY: 1 });
      fireEvent.click(image);
      fireEvent.doubleClick(image);
      expect(onCanvasEvent).not.toHaveBeenCalled();
      expect(documentKey).not.toHaveBeenCalled();
      await user.tab();
      expect(dialog.contains(document.activeElement)).toBe(true);
      await user.tab({ shift: true });
      expect(close).toHaveFocus();
      await user.keyboard("{Escape}");
      await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
      expect(trigger).toHaveFocus();
    } finally {
      document.removeEventListener("keydown", documentKey);
    }
  });

  it("uses the Fullscreen plugin on demand and offers an exit action", async () => {
    const request = vi.fn(function (this: HTMLElement) {
      Object.defineProperty(document, "fullscreenElement", { configurable: true, value: this });
      document.dispatchEvent(new Event("fullscreenchange"));
      return Promise.resolve();
    });
    const exit = vi.fn(() => {
      Object.defineProperty(document, "fullscreenElement", { configurable: true, value: null });
      document.dispatchEvent(new Event("fullscreenchange"));
      return Promise.resolve();
    });
    Object.defineProperty(HTMLElement.prototype, "requestFullscreen", { configurable: true, value: request });
    Object.defineProperty(document, "exitFullscreen", { configurable: true, value: exit });
    render(<PreviewHarness />);
    const { user, dialog } = await openPreview();
    expect(request).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole("button", { name: "进入全屏" }));
    expect(request).toHaveBeenCalledOnce();
    await user.click(within(dialog).getByRole("button", { name: "退出全屏" }));
    expect(exit).toHaveBeenCalledOnce();
    expect(within(dialog).getByRole("button", { name: "进入全屏" })).toBeInTheDocument();
  });
});
