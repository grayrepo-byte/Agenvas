import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { TaskStatusIcon } from "./TaskStatusIcon";

describe("TaskStatusIcon", () => {
  it.each([
    ["READY", "queued"],
    ["SUBMITTING", "generating"],
    ["RUNNING", "generating"],
    ["WAITING_PROVIDER", "generating"],
    ["FAILED", "failed"],
    ["CANCELED", "canceled"],
  ] as const)("renders a decorative status icon for %s", (status, phase) => {
    const { container } = render(<TaskStatusIcon status={status} />);

    const icon = container.querySelector("svg.task-status-icon");
    expect(icon).toHaveAttribute("data-task-phase", phase);
    expect(icon).toHaveAttribute("aria-hidden", "true");
    expect(container.querySelector("img")).not.toBeInTheDocument();
  });

  it.each(["UNKNOWN", "BLOCKED", "SUCCEEDED", undefined] as const)(
    "leaves status feedback to the caller for %s",
    status => {
      const { container } = render(<TaskStatusIcon status={status} />);

      expect(container).toBeEmptyDOMElement();
    },
  );
});
