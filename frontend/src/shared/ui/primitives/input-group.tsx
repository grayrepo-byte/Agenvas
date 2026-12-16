import type { ComponentProps } from "react";
import { Input } from "./input";

/** Inline shadcn InputGroup. The shared control skin owns the border and focus feedback. */
export function InputGroup(props: ComponentProps<"div">) {
  return <div role="group" data-slot="input-group" {...props} />;
}

export function InputGroupAddon({
  align = "inline-start",
  ...props
}: ComponentProps<"div"> & { align?: "inline-start" | "inline-end" }) {
  return (
    <div
      data-slot="input-group-addon"
      data-align={align}
      onClick={event => {
        if (event.target instanceof Element && !event.target.closest("button")) {
          event.currentTarget.parentElement?.querySelector("input")?.focus();
        }
      }}
      {...props}
    />
  );
}

export function InputGroupInput(props: ComponentProps<typeof Input>) {
  return <Input variant="ghost" {...props} />;
}
