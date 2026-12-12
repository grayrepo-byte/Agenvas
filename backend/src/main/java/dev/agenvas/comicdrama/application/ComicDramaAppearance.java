package dev.agenvas.comicdrama.application;

import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Episode;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Shot;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.VisualKind;
import java.util.List;
import tools.jackson.databind.ObjectMapper;

/** Canonical visual inputs shared with the workbench's selection and export review. */
final class ComicDramaAppearance {
    private ComicDramaAppearance() {
    }

    static String basis(Shot shot, Episode episode, String style, ObjectMapper mapper) {
        var scene = episode.scenes().stream().filter(item -> item.id().equals(shot.sceneId())).findFirst();
        // Original four-element tuples must stay valid for existing selections with no weather.
        var context = scene.map(item -> item.weather().isEmpty()
                ? List.of(item.title(), item.location(), item.time(), item.action())
                : List.of(item.title(), item.location(), item.time(), item.action(), item.weather()))
                .orElseGet(List::of);
        var looks = shot.characterLooks().stream()
                .map(item -> List.of(item.characterId(), item.characterVersion(), item.lookId())).toList();
        return mapper.writeValueAsString(List.of(style, shot.title(), shot.description(), shot.framing(),
                shot.referenceVersionIds(), context, looks));
    }

    static boolean matches(Shot shot, Episode episode, String style, VisualKind kind, ObjectMapper mapper) {
        var approved = kind == VisualKind.IMAGE ? shot.appearanceBasis() : shot.videoAppearanceBasis();
        return basis(shot, episode, style, mapper).equals(approved);
    }
}
