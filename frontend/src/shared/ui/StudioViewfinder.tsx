import type { CSSProperties } from "react";
import { PlaceholderIcon } from "./PlaceholderIcon";
import { StudioWave } from "./StudioWave";
import "./StudioWorkspace.css";

/** Workflow options may not specify a frame. Don't imply a format in that case. */
export function studioFrameRatio(value?: string | null) {
  const parts = value?.match(/^([1-9]\d*):([1-9]\d*)$/);
  if (!parts) return null;
  const ratio = Number(parts[1]) / Number(parts[2]);
  return Number.isFinite(ratio) && ratio > 0 ? ratio : null;
}

/** A draft-only format preview. The real media and its status always replace it. */
export function StudioViewfinder({ kind, ratio }: { kind: "image" | "video"; ratio: number | null }) {
  if (!ratio) return <PlaceholderIcon kind={kind} />;
  return (
    <span className="ui-studio-viewfinder" aria-hidden="true">
      <StudioWave />
      <span className="ui-studio-frame" key={ratio} style={{ "--studio-frame-ratio": ratio } as CSSProperties}>
        <span className="ui-frame-corners" />
      </span>
      <PlaceholderIcon kind={kind} />
    </span>
  );
}
