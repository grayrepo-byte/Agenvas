import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import failedArtwork from "../../assets/ui/preview-error.webp";
import canceledArtwork from "../../assets/ui/task-canceled.webp";
import generatingArtwork from "../../assets/ui/task-generating.webp";
import queuedArtwork from "../../assets/ui/task-queued.webp";
import { TaskStatusArtwork } from "./TaskStatusArtwork";

describe("TaskStatusArtwork", () => {
  it.each([
    ["READY", "queued", queuedArtwork],
    ["SUBMITTING", "generating", generatingArtwork],
    ["RUNNING", "generating", generatingArtwork],
    ["WAITING_PROVIDER", "generating", generatingArtwork],
    ["FAILED", "failed", failedArtwork],
    ["CANCELED", "canceled", canceledArtwork],
  ] as const)("renders the decorative artwork for %s", (status, phase, artwork) => {
    const { container } = render(<TaskStatusArtwork status={status} />);

    const tile = container.querySelector(".task-status-artwork");
    expect(tile).toHaveAttribute("data-task-phase", phase);
    expect(tile).toHaveAttribute("aria-hidden", "true");
    expect(tile?.querySelector("img")).toHaveAttribute("src", artwork);
  });

  it.each(["UNKNOWN", "BLOCKED", "SUCCEEDED", undefined] as const)(
    "leaves status feedback to the caller for %s",
    status => {
      const { container } = render(<TaskStatusArtwork status={status} />);

      expect(container).toBeEmptyDOMElement();
    },
  );
});
