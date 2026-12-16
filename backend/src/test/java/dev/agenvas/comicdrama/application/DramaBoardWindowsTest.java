package dev.agenvas.comicdrama.application;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import dev.agenvas.comicdrama.application.DramaProduction.Writing;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Episode;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Line;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.LineKind;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Scene;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Shot;
import dev.agenvas.shared.error.ApiProblemException;
import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.stream.IntStream;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.json.JsonMapper;

class DramaBoardWindowsTest {
    private final JsonMapper mapper = new JsonMapper();

    @Test
    void everyLineKeepsItsIdentityAndOrderAcrossUnalignedSceneAndWindowBoundaries() {
        var scenes = List.of(scene(14), scene(0), scene(77), scene(2), scene(0), scene(1));
        var expected = scenes.stream().flatMap(scene -> scene.lines().stream()).toList();
        for (int count = 13; count <= 60; count++) {
            int seconds = count * 5 - 2;
            var source = new Episode(UUID.randomUUID(), "Crossing", "", "", BigDecimal.valueOf(seconds),
                    List.of(), scenes, List.of(), null);
            var received = new ArrayList<Line>();
            var used = new ArrayList<UUID>();
            var draft = Writing.empty();
            int length = 0;
            while (true) {
                var part = DramaBoardWindows.current(source, 5, draft);
                assertThat(part.first()).isEqualTo(draft.takes().size());
                assertThat(part.count()).isBetween(1, 12);
                assertThat(part.seconds()).isBetween(1, part.count() * 5);
                var context = mapper.createObjectNode().put("targetSeconds", seconds);
                part.describe(context, draft);
                var pinned = DramaBoardWindows.pinned(source, context.path("storyboardPart"));
                assertThat(pinned).isEqualTo(part.scenes());
                var validated = new ArrayList<>(draft.takes());
                for (var item : pinned) {
                    received.addAll(item.lines());
                    if (used.isEmpty() || !used.getLast().equals(item.id()))
                        used.add(item.id());
                    assertThat(item.actionRowsBeforeLines()).hasSize(item.lines().size());
                }
                IntStream.range(0, part.count())
                        .forEach(i -> validated.add(new Shot(UUID.randomUUID(), pinned.getFirst().id(),
                                "Plan", "Walk", "Wide", 5000, List.of(), null, null, List.of(), null)));
                draft = new Writing(List.of(), "", validated, null);
                assertThat(draft.correcting(DramaProduction.WritingRepair.DIALOGUE).takes()).isEqualTo(validated);
                length += part.seconds();
                if (part.last())
                    break;
            }
            assertThat(draft.takes()).hasSize(count);
            assertThat(length).isEqualTo(seconds);
            assertThat(received).containsExactlyElementsOf(expected);
            assertThat(used).containsExactlyElementsOf(scenes.stream().map(Scene::id).toList());
        }
    }

    @Test
    void aForgedPageBoundaryNeverSelectsDialogueFromAnotherPart() {
        var source = new Episode(UUID.randomUUID(), "Crossing", "", "", BigDecimal.valueOf(120),
                List.of(), List.of(scene(18)), List.of(), null);
        var metadata = mapper.createObjectNode().put("shotSeconds", 5).put("firstShot", 1)
                .put("lastShot", 12).put("totalShots", 60);
        assertThat(DramaBoardWindows.pinned(source, metadata)).isEmpty();
        metadata.put("firstShot", 3);
        assertThatThrownBy(() -> DramaBoardWindows.pinned(source, metadata)).isInstanceOf(ApiProblemException.class);
    }

    private static Scene scene(int count) {
        return new Scene(UUID.randomUUID(), "Pier", "Quay", "Night", "A bell rings.",
                IntStream.range(0, count)
                        .mapToObj(
                                i -> new Line(UUID.randomUUID(), "Line " + i, "Lea", "", LineKind.DIALOGUE, null, null))
                        .toList(),
                IntStream.range(0, count).map(i -> 0).boxed().toList());
    }
}
