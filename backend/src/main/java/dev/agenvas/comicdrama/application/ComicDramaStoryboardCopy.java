package dev.agenvas.comicdrama.application;

import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Episode;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Line;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.LineKind;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Scene;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Shot;
import dev.agenvas.storyboard.domain.Storyboard;
import dev.agenvas.storyboard.domain.Storyboard.Production;
import dev.agenvas.storyboard.domain.Storyboard.Role;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import tools.jackson.databind.ObjectMapper;

/** Copies creative intent and selections without importing any approval or active execution state. */
final class ComicDramaStoryboardCopy {
    private ComicDramaStoryboardCopy() {
    }

    static Episode append(Episode target, Storyboard board, ObjectMapper mapper) {
        Map<String, ImportedScene> groups = new LinkedHashMap<>();
        var shots = new ArrayList<>(target.shots());
        for (var original : board.shots()) {
            var scene = groups.computeIfAbsent(original.scene(), title -> new ImportedScene(title));
            var image = selected(original, Role.KEYFRAME);
            var video = selected(original, Role.VIDEO);
            var audio = selected(original, Role.AUDIO);
            var lineIds = new ArrayList<UUID>(1);
            if (!original.dialogue().isBlank() || audio != null) {
                UUID lineId = UUID.randomUUID();
                lineIds.add(lineId);
                String audioBasis = audio != null && !audio.needsReview()
                        ? mapper.writeValueAsString(List.of(LineKind.DIALOGUE, "", original.dialogue(), ""))
                        : null;
                scene.lines.add(new Line(lineId, original.dialogue(), "", "", LineKind.DIALOGUE,
                        version(audio), audioBasis));
            }
            // The source board does not record approval against the series' visual inputs.
            shots.add(new Shot(UUID.randomUUID(), scene.id,
                    original.title().isBlank() ? original.code() : original.title(),
                    original.description(), "", original.durationSeconds().movePointRight(3).intValueExact(),
                    List.copyOf(lineIds), version(image), version(video), original.referenceVersionIds(), null,
                    original.sourceVersionId(), null));
        }
        var scenes = new ArrayList<>(target.scenes());
        groups.values()
                .forEach(scene -> scenes.add(new Scene(scene.id, scene.title, "", "", "", List.copyOf(scene.lines))));
        return new Episode(target.id(), target.title(), target.outline(), target.handoff(), target.targetSeconds(),
                target.sources(), List.copyOf(scenes), List.copyOf(shots), target.edit(), target.reviews());
    }

    private static Production selected(Storyboard.Shot shot, Role role) {
        return shot.productions().stream().filter(entry -> entry.role() == role && entry.selectedVersionId() != null)
                .findFirst().orElse(null);
    }

    private static UUID version(Production choice) {
        return choice == null ? null : choice.selectedVersionId();
    }

    private static final class ImportedScene {
        private final UUID id = UUID.randomUUID();
        private final String title;
        private final List<Line> lines = new ArrayList<>();

        private ImportedScene(String title) {
            this.title = title;
        }
    }
}
