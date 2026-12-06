import { fireEvent, render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import audioArtwork from "../../assets/ui/audio.webp";
import videoArtwork from "../../assets/ui/video.webp";
import { t } from "../i18n";
import { MediaThumbnail } from "./MediaThumbnail";

describe("MediaThumbnail", () => {
  it("uses decorative media-specific artwork when the reference has no thumbnail URL", () => {
    const { container } = render(<MediaThumbnail kind="audio" />);

    expect(container.querySelector(".media-thumbnail")).toHaveAttribute("aria-hidden", "true");
    expect(container.querySelector("img")).toHaveAttribute("src", audioArtwork);
    expect(container.querySelector(".media-thumbnail-warning")).toBeNull();
  });

  it("marks a failed read and restores the real URL when the reference changes", () => {
    const { container, rerender } = render(<MediaThumbnail kind="video" src="/first.webp" />);

    const original = container.querySelector("img")!;
    expect(original).toHaveAttribute("src", "/first.webp");
    fireEvent.error(original);

    expect(container.querySelector("img")).toHaveAttribute("src", videoArtwork);
    expect(container.querySelector(".media-thumbnail-warning")).toBeInTheDocument();
    expect(container.querySelector(".media-thumbnail")).toHaveAttribute("title", t("media.card.previewUnavailable"));

    rerender(<MediaThumbnail kind="video" src="/second.webp" />);
    expect(container.querySelector("img")).toHaveAttribute("src", "/second.webp");
    expect(container.querySelector(".media-thumbnail-warning")).toBeNull();

    rerender(<MediaThumbnail kind="video" src="/first.webp" />);
    expect(container.querySelector("img")).toHaveAttribute("src", "/first.webp");
  });
});
