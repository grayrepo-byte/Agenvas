import { Aperture, Cube, FileText, FilmStrip, ImageSquare, Images, MusicNotes, Stack, User } from "./icons";
import "./PlaceholderIcon.css";

const ICONS = {
  assets: Cube,
  audio: MusicNotes,
  character: User,
  director: Aperture,
  image: ImageSquare,
  references: Images,
  storyboard: FilmStrip,
  templates: Stack,
  text: FileText,
  video: FilmStrip,
};

export type PlaceholderIconKind = keyof typeof ICONS;

/** 相邻的文字或控件负责提供可访问名称。 */
export function PlaceholderIcon({ kind }: { kind: PlaceholderIconKind }) {
  const Icon = ICONS[kind];
  return <Icon className="ui-placeholder-icon" aria-hidden="true" />;
}
