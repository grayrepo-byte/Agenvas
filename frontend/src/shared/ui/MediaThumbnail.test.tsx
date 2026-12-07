import { fireEvent, render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { t } from "../i18n";
import { MediaThumbnail } from "./MediaThumbnail";

describe("MediaThumbnail", () => {
  it.each(["image", "video", "audio"] as const)("uses a decorative icon for %s without a thumbnail URL", kind => {
    const { container } = render(<MediaThumbnail kind={kind} />);

    expect(container.querySelector(".media-thumbnail")).toHaveAttribute("aria-hidden", "true");
    expect(container.querySelector("svg.ui-placeholder-icon")).toHaveAttribute("aria-hidden", "true");
    expect(container.querySelector("img, .media-thumbnail-warning")).not.toBeInTheDocument();
  });

  it("marks a failed read and restores the media image when the reference changes", () => {
    const { container, rerender } = render(<MediaThumbnail kind="video" src="/first.webp" />);

    const original = container.querySelector("img.media-thumbnail-image")!;
    expect(original).toHaveAttribute("src", "/first.webp");
    expect(original).toHaveAttribute("alt", "");
    expect(container.querySelector("svg.ui-placeholder-icon")).not.toBeInTheDocument();
    fireEvent.error(original);

    expect(container.querySelector("img")).not.toBeInTheDocument();
    expect(container.querySelector("svg.ui-placeholder-icon")).toHaveAttribute("aria-hidden", "true");
    expect(container.querySelector("svg.media-thumbnail-warning")).toBeInTheDocument();
    expect(container.querySelector(".media-thumbnail")).toHaveAttribute("title", t("media.card.previewUnavailable"));

    rerender(<MediaThumbnail kind="video" src="/second.webp" />);
    expect(container.querySelector("img.media-thumbnail-image")).toHaveAttribute("src", "/second.webp");
    expect(container.querySelector("svg.ui-placeholder-icon, .media-thumbnail-warning")).not.toBeInTheDocument();
    expect(container.querySelector(".media-thumbnail")).not.toHaveAttribute("title");

    rerender(<MediaThumbnail kind="video" src="/first.webp" />);
    expect(container.querySelector("img.media-thumbnail-image")).toHaveAttribute("src", "/first.webp");
  });
});
