package dev.agenvas.comicdrama.application;

import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Document;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Episode;
import dev.agenvas.shared.crypto.Sha256;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Shot;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.VisualKind;
import java.util.List;
import tools.jackson.databind.ObjectMapper;

/** Canonical visual inputs shared with the workbench's selection and export review. */
final class ComicDramaAppearance {
    private ComicDramaAppearance() {
    }

    /** NUL is not a valid manuscript character. Keep this identity separate from the actual
     * provider prompt, which labels the shared guide and the subject of the current frame. */
    static String direction(Document document) {
        return document.continuity().isEmpty() ? document.style() : document.style() + "\0" + document.continuity();
    }

    static String basis(Shot shot, Episode episode, String style, ObjectMapper mapper) {
        var scene = episode.scenes().stream().filter(item -> item.id().equals(shot.sceneId())).findFirst();
        // Keep the ordered array identical to the editor, including optional weather.
        var context = scene.map(item -> item.weather().isEmpty()
                ? List.of(item.title(), item.location(), item.time(), item.action())
                : List.of(item.title(), item.location(), item.time(), item.action(), item.weather()))
                .orElseGet(List::of);
        var looks = shot.characterLooks().stream()
                .map(item -> List.of(item.characterId(), item.characterVersion(), item.lookId())).toList();
        // A season can contain hundreds of panels. Repeating the full guide and scene in each
        // still/video selection can exhaust the document budget before the last batch is admitted.
        return Sha256.hex(mapper.writeValueAsString(List.of(style, shot.title(), shot.description(), shot.framing(),
                shot.referenceVersionIds(), context, looks)));
    }

    static boolean matches(Shot shot, Episode episode, String style, VisualKind kind, ObjectMapper mapper) {
        var approved = kind == VisualKind.IMAGE ? shot.appearanceBasis() : shot.videoAppearanceBasis();
        return basis(shot, episode, style, mapper).equals(approved);
    }
}
