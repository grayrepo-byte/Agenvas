package dev.agenvas.comicdrama.application;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import dev.agenvas.artifact.domain.Artifact;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Clip;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Document;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Edit;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Episode;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Line;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.LineKind;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Scene;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Shot;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.VisualKind;
import dev.agenvas.shared.error.ApiProblemException;
import java.math.BigDecimal;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import org.junit.jupiter.api.Test;

class ComicDramaValidationTest {
    @Test
    void bindsVisualAndAudioReferencesToTheirPreciseKindsAndDeduplicatesThem() {
        var visual = UUID.randomUUID();
        var voice = UUID.randomUUID();
        var shot = shot(visual, List.of());
        var clip = new Clip(shot.id(), VisualKind.IMAGE, visual, 0, 1_000, false);
        var edit = new Edit(List.of(clip), voice, BigDecimal.ONE, List.of());
        assertThat(ComicDramaValidation.validate(document(List.of(), shot, edit)))
                .containsExactlyInAnyOrder(new ComicDramaValidation.ReferenceCheck(visual, Set.of(Artifact.Kind.IMAGE)),
                        new ComicDramaValidation.ReferenceCheck(voice, Set.of(Artifact.Kind.AUDIO)));
    }

    @Test
    void rejectsAnImageVersionReusedAsAudioAndIncorrectStillClipSettings() {
        var image = UUID.randomUUID();
        var shot = shot(image, List.of());
        var valid = new Clip(shot.id(), VisualKind.IMAGE, image, 0, 1_000, false);
        var invalid = new Clip(shot.id(), VisualKind.IMAGE, image, 0, 1_000, true);
        rejects(document(List.of(), shot, new Edit(List.of(valid), image, BigDecimal.ONE, List.of())));
        rejects(document(List.of(), shot, new Edit(List.of(invalid), null, BigDecimal.ONE, List.of())));
    }

    @Test
    void rejectsDanglingOrRepeatedDialogueIds() {
        var line = new Line(UUID.randomUUID(), "A line", "", "", LineKind.DIALOGUE, null, null);
        var scene = new Scene(UUID.randomUUID(), "Scene", "", "", "", List.of(line));
        assertThat(ComicDramaValidation.validate(document(List.of(scene), shot(null, List.of(line.id())), null)))
                .isEmpty();
        rejects(document(List.of(scene), shot(null, List.of(UUID.randomUUID())), null));
        rejects(document(List.of(scene), shot(null, List.of(line.id(), line.id())), null));
    }

    private void rejects(Document document) {
        assertThatThrownBy(() -> ComicDramaValidation.validate(document))
                .extracting(error -> ((ApiProblemException) error).code()).isEqualTo("COMIC_DRAMA_INVALID");
    }

    private Shot shot(UUID image, List<UUID> lines) {
        return new Shot(UUID.randomUUID(), null, "Shot", "", "", 1_000, lines, image, null, List.of(), null);
    }

    private Document document(List<Scene> scenes, Shot shot, Edit edit) {
        var episode = new Episode(UUID.randomUUID(), "Episode", "", "", BigDecimal.valueOf(30), List.of(), scenes,
                List.of(shot), edit);
        return new Document("", "", List.of(), List.of(episode), List.of());
    }
}
