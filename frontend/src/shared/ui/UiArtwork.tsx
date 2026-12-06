import assets from "../../assets/ui/assets.webp";
import audio from "../../assets/ui/audio.webp";
import character from "../../assets/ui/character.webp";
import director from "../../assets/ui/director.webp";
import image from "../../assets/ui/image.webp";
import previewError from "../../assets/ui/preview-error.webp";
import previewLoading from "../../assets/ui/preview-loading.webp";
import references from "../../assets/ui/references.webp";
import storyboard from "../../assets/ui/storyboard.webp";
import taskCanceled from "../../assets/ui/task-canceled.webp";
import taskGenerating from "../../assets/ui/task-generating.webp";
import taskQueued from "../../assets/ui/task-queued.webp";
import templates from "../../assets/ui/templates.webp";
import text from "../../assets/ui/text.webp";
import upload from "../../assets/ui/upload.webp";
import video from "../../assets/ui/video.webp";
import "./UiArtwork.css";

const artwork = {
  assets: { src: assets, height: 360 },
  audio: { src: audio, height: 360 },
  character: { src: character, height: 360 },
  director: { src: director, height: 360 },
  image: { src: image, height: 360 },
  "preview-error": { src: previewError, height: 360 },
  "preview-loading": { src: previewLoading, height: 360 },
  references: { src: references, height: 360 },
  storyboard: { src: storyboard, height: 180 },
  "task-canceled": { src: taskCanceled, height: 360 },
  "task-generating": { src: taskGenerating, height: 360 },
  "task-queued": { src: taskQueued, height: 360 },
  templates: { src: templates, height: 360 },
  text: { src: text, height: 360 },
  upload: { src: upload, height: 360 },
  video: { src: video, height: 360 },
} as const;

export type UiArtworkKind = keyof typeof artwork;

/** Decorative product art for states already explained by nearby localized copy. */
export function UiArtwork({ kind }: { kind: UiArtworkKind }) {
  const { src, height } = artwork[kind];
  return <img className="ui-artwork" src={src} alt="" width={480} height={height} decoding="async" draggable={false} />;
}
