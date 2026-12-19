import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { CanvasViewportControls } from "./CanvasViewportControls";
import { canvasViewportEase } from "./canvasViewportMotion";

const viewport = vi.hoisted(() => ({ transform: [0, 0, 0.67], minZoom: 0.25, maxZoom: 2 }));
const flow = vi.hoisted(() => ({
  zoomTo: vi.fn(),
  fitView: vi.fn(),
  getNodes: vi.fn(() => [
    { id: "visible", style: {} },
    { id: "collapsed-child", style: { visibility: "hidden" } },
  ]),
}));
vi.mock("@xyflow/react", () => ({
  useReactFlow: () => flow,
  useStore: (selector: (state: typeof viewport) => unknown) => selector(viewport),
  MiniMap: () => <div role="img" aria-label="导航概览" />,
}));
beforeEach(() => {
  vi.clearAllMocks();
  viewport.transform = [0, 0, 0.67];
});
afterEach(() => vi.unstubAllGlobals());

it("shows the actual zoom, resets it, fits the canvas, and opens/closes the overview", async () => {
  const user = userEvent.setup();
  render(<CanvasViewportControls hasNodes />);
  const reset = screen.getByRole("button", { name: "回到 100%" });
  expect(reset).toHaveTextContent("67%");
  expect(reset).toHaveAttribute("aria-description", "当前缩放 67%");
  await user.click(screen.getByRole("button", { name: "回到 100%" }));
  expect(flow.zoomTo).toHaveBeenCalledWith(1, { duration: 220, ease: canvasViewportEase, interpolate: "linear" });
  await user.click(screen.getByRole("button", { name: "适应画布" }));
  expect(flow.fitView).toHaveBeenCalledWith({
    padding: 0.2,
    maxZoom: 1,
    duration: 360,
    ease: canvasViewportEase,
    interpolate: "linear",
    nodes: [{ id: "visible" }],
  });
  const overview = screen.getByRole("button", { name: "画布缩略图" });
  expect(overview).toHaveAttribute("aria-pressed", "false");
  await user.click(overview);
  expect(overview).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByRole("img", { name: "导航概览" })).toBeVisible();
  await user.click(overview);
  expect(screen.queryByRole("img", { name: "导航概览" })).not.toBeInTheDocument();
});

it("respects zoom limits and disables navigation that needs nodes on an empty canvas", async () => {
  viewport.transform = [0, 0, 0.25];
  const view = render(<CanvasViewportControls hasNodes={false} />);
  expect(screen.getByRole("button", { name: "缩小画布" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "适应画布" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "画布缩略图" })).toBeDisabled();
  viewport.transform = [0, 0, 2];
  view.rerender(<CanvasViewportControls hasNodes />);
  expect(screen.getByRole("button", { name: "放大画布" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "缩小画布" })).toBeEnabled();
});

it("uses immediate viewport changes when the system requests reduced motion", async () => {
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => ({ matches: true })),
  );
  const user = userEvent.setup();
  render(<CanvasViewportControls hasNodes />);
  await user.click(screen.getByRole("button", { name: "放大画布" }));
  expect(flow.zoomTo).toHaveBeenLastCalledWith(0.67 * 1.2, {
    duration: 0,
    ease: canvasViewportEase,
    interpolate: "linear",
  });
  await user.click(screen.getByRole("button", { name: "缩小画布" }));
  expect(flow.zoomTo).toHaveBeenLastCalledWith(0.67 / 1.2, {
    duration: 0,
    ease: canvasViewportEase,
    interpolate: "linear",
  });
  await user.click(screen.getByRole("button", { name: "适应画布" }));
  expect(flow.fitView).toHaveBeenCalledWith({
    padding: 0.2,
    maxZoom: 1,
    duration: 0,
    ease: canvasViewportEase,
    interpolate: "linear",
    nodes: [{ id: "visible" }],
  });
});

it("suspends the overview while the editor occupies its space and restores it afterward", async () => {
  const user = userEvent.setup();
  const view = render(<CanvasViewportControls hasNodes />);
  const overview = screen.getByRole("button", { name: "画布缩略图" });
  await user.click(overview);
  view.rerender(<CanvasViewportControls hasNodes editorOpen />);
  expect(overview).toBeDisabled();
  expect(overview).toHaveAttribute("aria-pressed", "false");
  expect(screen.queryByRole("img", { name: "导航概览" })).not.toBeInTheDocument();
  view.rerender(<CanvasViewportControls hasNodes />);
  expect(overview).toBeEnabled();
  expect(overview).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByRole("img", { name: "导航概览" })).toBeVisible();
});

it("opens keyboard help even on an empty canvas and returns focus on Escape", async () => {
  const user = userEvent.setup();
  render(<CanvasViewportControls hasNodes={false} />);
  const help = screen.getByRole("button", { name: "画布快捷键" });
  expect(help).toHaveAttribute("aria-expanded", "false");
  await user.click(help);
  const shortcuts = await screen.findByRole("dialog", { name: "画布快捷键" });
  expect(shortcuts).toHaveTextContent("按住并拖动画布");
  expect(shortcuts).toHaveTextContent("全选节点");
  expect(shortcuts).toHaveTextContent("不撤销生成");
  await user.keyboard("{Escape}");
  expect(shortcuts).not.toBeInTheDocument();
  expect(help).toHaveFocus();
});

it("accumulates zoom clicks for one editor and resets the anchor when switching cards", () => {
  viewport.transform = [0, 0, 1];
  const apply = vi.fn();
  const view = render(<CanvasViewportControls hasNodes />);
  const zoom = screen.getByRole("button", { name: "放大画布" });
  fireEvent.click(zoom);
  fireEvent.click(zoom);
  expect(flow.zoomTo).toHaveBeenLastCalledWith(1.44, expect.anything());
  view.rerender(<CanvasViewportControls hasNodes editorOpen editorZoom={{ itemId: "a", apply }} />);
  for (let i = 0; i < 4; i++) fireEvent.click(zoom);
  expect(apply.mock.calls.map(([z]) => z)).toEqual([1.2, 1.44, 1.728, 2]);
  fireEvent.click(screen.getByRole("button", { name: "缩小画布" }));
  expect(apply).toHaveBeenLastCalledWith(2 / 1.2);
  view.rerender(<CanvasViewportControls hasNodes editorOpen editorZoom={{ itemId: "b", apply }} />);
  fireEvent.click(zoom);
  expect(apply).toHaveBeenLastCalledWith(1.2);
  fireEvent.click(screen.getByRole("button", { name: "回到 100%" }));
  expect(apply).toHaveBeenLastCalledWith(1);
});
