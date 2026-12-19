import { fireEvent, render } from "@testing-library/react";
import { ReactFlowProvider } from "@xyflow/react";
import { afterEach, expect, it, vi } from "vitest";
import { CanvasDotBackground } from "./CanvasDotBackground";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function fixture() {
  vi.useFakeTimers({ toFake: ["requestAnimationFrame", "cancelAnimationFrame", "performance"] });
  const preference = Object.assign(new EventTarget(), { matches: false });
  vi.stubGlobal("matchMedia", () => preference);
  vi.stubGlobal("CanvasRenderingContext2D", class {});
  const arcs = vi.fn<(x: number, y: number, radius: number) => void>();
  const gradient = vi.fn(() => ({ addColorStop: vi.fn() }));
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
    setTransform: vi.fn(),
    clearRect: vi.fn(),
    beginPath: vi.fn(),
    rect: vi.fn(),
    fill: vi.fn(),
    arc: arcs,
    createRadialGradient: gradient,
  } as unknown as CanvasRenderingContext2D);
  const { container, unmount } = render(
    <ReactFlowProvider>
      <div>
        <div className="react-flow__pane" />
        <div className="react-flow__node" />
        <CanvasDotBackground />
      </div>
    </ReactFlowProvider>,
  );
  return {
    pane: container.querySelector<HTMLElement>(".react-flow__pane")!,
    node: container.querySelector<HTMLElement>(".react-flow__node")!,
    patch: container.querySelector("canvas")!,
    arcs,
    gradient,
    preference,
    unmount,
  };
}

const click = { pointerType: "mouse", button: 0, clientX: 320, clientY: 320, detail: 1 };

it("sends one wave out from a completed empty-pane click, then stops drawing", () => {
  const { pane, patch, arcs, gradient } = fixture();
  fireEvent.pointerDown(pane, click);
  expect(patch.hidden).toBe(true);
  expect(fireEvent.click(pane, click)).toBe(true);
  vi.advanceTimersToNextFrame();
  expect(patch.hidden).toBe(false);
  expect(gradient).toHaveBeenCalledOnce();
  const [left, top] = patch.style.translate.split(" ").map(value => parseFloat(value));
  const distance = (x: number, y: number) => Math.hypot(left! + x - click.clientX, top! + y - click.clientY);
  expect(arcs).toHaveBeenCalled();
  expect(arcs.mock.calls.every(([x, y]) => distance(x, y) < 64)).toBe(true);
  vi.advanceTimersByTime(220);
  arcs.mockClear();
  vi.advanceTimersToNextFrame();
  expect(arcs.mock.calls.some(([x, y, radius]) => distance(x, y) > 110 && radius > 1)).toBe(true);
  expect(arcs.mock.calls.every(([x, y]) => distance(x, y) > 64)).toBe(true);
  vi.advanceTimersByTime(400);
  expect(patch.hidden).toBe(true);
  expect(vi.getTimerCount()).toBe(0);
});

it("does not treat node gestures, dragging, touch, or canceled presses as empty-pane clicks", () => {
  const { pane, node, gradient } = fixture();
  const release = () => {
    fireEvent.click(pane, click);
    vi.advanceTimersToNextFrame();
    expect(gradient).not.toHaveBeenCalled();
  };
  fireEvent.pointerDown(node, click);
  release();
  fireEvent.pointerDown(pane, click);
  fireEvent.pointerMove(pane, { ...click, buttons: 1, clientX: 340 });
  release();
  fireEvent.pointerDown(pane, { ...click, pointerType: "touch" });
  release();
  fireEvent.pointerDown(pane, click);
  fireEvent.pointerCancel(pane);
  release();
});

it("cancels a wave immediately on wheel, reduced motion, and unmount", () => {
  const { pane, patch, preference, unmount } = fixture();
  const pulse = () => {
    fireEvent.pointerDown(pane, click);
    fireEvent.click(pane, click);
    vi.advanceTimersToNextFrame();
  };
  pulse();
  expect(patch.hidden).toBe(false);
  fireEvent.wheel(pane);
  expect(patch.hidden).toBe(true);
  pulse();
  expect(patch.hidden).toBe(false);
  preference.matches = true;
  preference.dispatchEvent(new Event("change"));
  expect(patch.hidden).toBe(true);
  pulse();
  expect(patch.hidden).toBe(true);
  preference.matches = false;
  preference.dispatchEvent(new Event("change"));
  pulse();
  expect(patch.hidden).toBe(false);
  unmount();
  expect(vi.getTimerCount()).toBe(0);
});

it("renders only the selected layer and removes the pointer canvas when disabled", () => {
  const view = render(<CanvasDotBackground background="grid" spacing={48} />, { wrapper: ReactFlowProvider });
  expect(view.container.querySelector("pattern")).toHaveAttribute("width", "48");
  expect(view.container.querySelector("pattern path")).not.toBeNull();
  expect(view.container.querySelector("canvas")).toBeNull();
  view.rerender(<CanvasDotBackground spacing={24} dotFeedback={false} />);
  expect(view.container.querySelector("pattern")).toHaveAttribute("width", "24");
  expect(view.container.querySelector("pattern circle")).not.toBeNull();
  expect(view.container.querySelector("canvas")).toBeNull();
  view.rerender(<CanvasDotBackground background="plain" />);
  expect(view.container.querySelector(".canvas-dot-background")).toBeNull();
});
