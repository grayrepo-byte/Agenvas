import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Button } from "./primitives/button";
import { Checkbox } from "./primitives/checkbox";
import { Field, FieldLabel } from "./primitives/field";
import { Input } from "./primitives/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "./primitives/tabs";

describe("shared controls", () => {
  it("keeps a pending button named, blocks repeat clicks and restores the original control", async () => {
    const click = vi.fn();
    const { rerender } = render(
      <Button loading onClick={click}>
        Saving
      </Button>,
    );
    const user = userEvent.setup();
    const button = screen.getByRole("button", { name: "Saving" });
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute("aria-busy", "true");
    expect(button.querySelector(".ui-activity")).toHaveAttribute("aria-hidden", "true");
    await user.click(button);
    expect(click).not.toHaveBeenCalled();
    rerender(<Button onClick={click}>Save</Button>);
    expect(button).not.toHaveAttribute("aria-busy");
    expect(button.querySelector(".ui-activity")).toBeNull();
    await user.click(button);
    expect(click).toHaveBeenCalledTimes(1);
  });

  describe("press feedback", () => {
    afterEach(() => {
      vi.unstubAllGlobals();
    });

    function watchPress(element: HTMLElement) {
      vi.stubGlobal("CSS", { ...window.CSS, registerProperty: vi.fn() });
      vi.stubGlobal("matchMedia", () => ({ matches: false }));
      const cancel = vi.fn();
      const animate = vi.fn(() => ({ cancel }));
      element.style.setProperty("--ui-motion-ripple-ms", "460");
      Object.assign(element, { animate, getBoundingClientRect: () => new DOMRect(10, 20, 200, 40) });
      return { animate, cancel };
    }

    it("replaces a pointer wave with centered keyboard feedback without consuming activation", async () => {
      const clicked = vi.fn();
      render(<Button onClick={clicked}>Save</Button>);
      const button = screen.getByRole("button");
      const { animate, cancel } = watchPress(button);
      fireEvent.pointerDown(button, { button: 0, clientX: 60, clientY: 50, pointerType: "touch", isPrimary: true });
      expect(animate).toHaveBeenCalledWith(
        expect.arrayContaining([expect.objectContaining({ "--ui-ripple-origin": "25% 75%" })]),
        expect.anything(),
      );
      button.focus();
      await userEvent.setup().keyboard(" ");
      expect(cancel).toHaveBeenCalledTimes(1);
      expect(animate).toHaveBeenLastCalledWith(
        expect.arrayContaining([expect.objectContaining({ "--ui-ripple-origin": "50% 50%" })]),
        expect.anything(),
      );
      expect(clicked).toHaveBeenCalledTimes(1);
      expect(button).toHaveFocus();
    });

    it("leaves modified clicks, native link scrolling, disabled controls and rich content alone", () => {
      render(
        <>
          <Button asChild>
            <a href="#target">Link</a>
          </Button>
          <Button disabled>Disabled</Button>
          <Button size="content">Rich</Button>
          <Button variant="media-overlay">Preview</Button>
        </>,
      );
      const link = screen.getByRole("link");
      const { animate } = watchPress(link);
      fireEvent.keyDown(link, { key: " " });
      fireEvent.pointerDown(link, { button: 2, clientX: 35, clientY: 30 });
      fireEvent.pointerDown(link, { button: 0, isPrimary: true, metaKey: true, clientX: 35, clientY: 30 });
      fireEvent.keyDown(link, { key: "Enter", repeat: true });
      expect(animate).not.toHaveBeenCalled();
      fireEvent.keyDown(link, { key: "Enter" });
      expect(animate).toHaveBeenCalledTimes(1);
      for (const button of screen.getAllByRole("button")) {
        const watch = watchPress(button);
        fireEvent.keyDown(button, { key: "Enter" });
        expect(watch.animate).not.toHaveBeenCalled();
      }
    });
  });

  it("preserves native field validation and form values with compact fields", async () => {
    const user = userEvent.setup();
    const { container } = render(
      <form>
        <Field>
          <FieldLabel htmlFor="email">Email</FieldLabel>
          <Input id="email" name="email" type="email" density="compact" required />
        </Field>
      </form>,
    );
    const input = screen.getByLabelText("Email");
    expect(input).toBeInvalid();
    await user.type(input, "creator@example.com");
    expect(input).toBeValid();
    expect(new FormData(container.querySelector("form")!).get("email")).toBe("creator@example.com");
  });

  it("moves a mixed checkbox to checked with Space and submits its value", async () => {
    const user = userEvent.setup();
    function Selection() {
      const [checked, setChecked] = useState<boolean | "indeterminate">("indeterminate");
      return (
        <form>
          <Field orientation="horizontal">
            <Checkbox id="selection" name="selection" checked={checked} onCheckedChange={setChecked} value="selected" />
            <FieldLabel htmlFor="selection">Select items</FieldLabel>
          </Field>
          <Checkbox aria-label="Unavailable" name="disabled" disabled defaultChecked />
        </form>
      );
    }
    const { container } = render(<Selection />);
    const checkbox = screen.getByRole("checkbox", { name: "Select items" });
    expect(checkbox).toBePartiallyChecked();
    await user.tab();
    expect(checkbox).toHaveFocus();
    await user.keyboard(" ");
    expect(checkbox).toBeChecked();
    const values = new FormData(container.querySelector("form")!);
    expect(values.get("selection")).toBe("selected");
    expect(values.has("disabled")).toBe(false);
    await user.click(screen.getByText("Select items"));
    expect(checkbox).not.toBeChecked();
  });

  it("keeps draft fields mounted while nested tabs use their own arrow keys", async () => {
    const user = userEvent.setup();
    render(
      <Tabs defaultValue="settings" orientation="vertical">
        <TabsList variant="navigation" aria-label="Categories">
          <TabsTrigger value="settings">Settings</TabsTrigger>
          <TabsTrigger value="other">Other</TabsTrigger>
        </TabsList>
        <TabsContent value="settings" forceMount>
          <Tabs defaultValue="draft">
            <TabsList size="sm" aria-label="Editor">
              <TabsTrigger value="draft">Draft</TabsTrigger>
              <TabsTrigger value="preview">Preview</TabsTrigger>
            </TabsList>
            <TabsContent value="draft" forceMount>
              <Input aria-label="Draft name" defaultValue="Initial" />
            </TabsContent>
            <TabsContent value="preview">Preview content</TabsContent>
          </Tabs>
        </TabsContent>
        <TabsContent value="other">Other content</TabsContent>
      </Tabs>,
    );
    await user.type(screen.getByLabelText("Draft name"), " edited");
    await user.click(screen.getByRole("tab", { name: "Draft" }));
    await user.keyboard("{ArrowRight}");
    expect(screen.getByRole("tab", { name: "Preview" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tab", { name: "Settings" })).toHaveAttribute("aria-selected", "true");
    await user.keyboard("{ArrowLeft}");
    expect(screen.getByLabelText("Draft name")).toHaveValue("Initial edited");
  });
});
