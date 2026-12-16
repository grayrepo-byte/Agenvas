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
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Reference;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.ReferenceKind;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Scene;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Shot;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.VisualKind;
import dev.agenvas.shared.error.ApiProblemException;
import java.math.BigDecimal;
import java.util.Collections;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.ObjectMapper;

class ComicDramaValidationTest {
    @Test
    void checksProductionDecisionsBudgetPrecisionAndPinnedModels() {
        var mapper = new ObjectMapper();
        var version = UUID.randomUUID();
        var data = mapper.valueToTree(document(List.of(), shot(null, List.of()), null));
        var budget = ((tools.jackson.databind.node.ObjectNode) data).putArray("budgets");
        var first = budget.addObject().putNull("episodeId").put("currency", "CNY").put("amount", "0.000001");
        var episode = (tools.jackson.databind.node.ObjectNode) data.at("/episodes/0");
        var review = episode.putArray("reviews").addObject().put("id", UUID.randomUUID().toString())
                .put("shotId", episode.at("/shots/0/id").asText()).put("versionId", version.toString())
                .put("decision", "REJECTED").put("kind", "KEYFRAME").put("reason", "Color mismatch")
                .put("createdAt", "2026-01-01T00:00:00Z");
        assertThat(ComicDramaValidation.validate(mapper.treeToValue(data, Document.class)))
                .containsExactly(new ComicDramaValidation.ReferenceCheck(version, Set.of(Artifact.Kind.IMAGE)));
        review.put("reason", " ");
        rejects(mapper.treeToValue(data, Document.class));
        review.put("reason", "Rework").putNull("versionId");
        rejects(mapper.treeToValue(data, Document.class));
        review.put("decision", "REWORK");
        assertThat(ComicDramaValidation.validate(mapper.treeToValue(data, Document.class))).isEmpty();
        for (String value : List.of("-1", "1.0000001", "01", "1e2", "1000000000000")) {
            first.put("amount", value);
            rejects(mapper.treeToValue(data, Document.class));
        }
        first.put("amount", "10.5");
        budget.add(first.deepCopy());
        rejects(mapper.treeToValue(data, Document.class));
        var input = mapper.createObjectNode();
        var nativeModel = input.putObject("mediaInput").putObject("parameters").putObject("native");
        nativeModel.put("model", "model-v3");
        assertThat(ComicDramaOperations.frozenModel(input)).isEqualTo("model-v3");
        nativeModel.put("model", "invalid model input");
        assertThat(ComicDramaOperations.frozenModel(input)).isNull();
    }

    @Test
    void acceptsLegacyScenesWithoutChangingTheSerializedContentUsedForCommandReplay() {
        var mapper = new ObjectMapper();
        var legacy = """
                {"id":"%s","title":"Station","location":"","time":"","action":"","lines":[]}
                """.formatted(UUID.randomUUID()).strip();
        var scene = mapper.readValue(legacy, Scene.class);
        assertThat(scene.actionRowsBeforeLines()).isEmpty();
        assertThat(mapper.writeValueAsString(scene)).isEqualTo(legacy);
        for (String invalid : List.of("0.2", "\"1\"", "true")) {
            String request = legacy.replace("\"lines\":[]", "\"lines\":[],\"actionRowsBeforeLines\":[" + invalid + "]");
            assertThatThrownBy(() -> mapper.readValue(request, Scene.class)).isInstanceOf(JacksonException.class);
        }
    }

    @Test
    void optionalScreenplayOrderCountsBlankRowsAndRejectsMissingOrOutOfOrderPositions() {
        assertThat(ComicDramaValidation.validate(orderedScript(List.of()))).isEmpty();
        assertThat(ComicDramaValidation.validate(orderedScript(List.of(0, 3, 3)))).isEmpty();
        rejects(orderedScript(List.of(0, 1)));
        rejects(orderedScript(List.of(0, 1, 2, 2)));
        rejects(orderedScript(List.of(0, 2, 1)));
        rejects(orderedScript(List.of(-1, 1, 2)));
        rejects(orderedScript(List.of(0, 1, 4)));
        rejects(orderedScript(Collections.nCopies(3, null)));
    }

    private Document orderedScript(List<Integer> rows) {
        var lines = List.of("Stop.", "Wait!", "It's gone.").stream()
                .map(text -> new Line(UUID.randomUUID(), text, "", "", LineKind.DIALOGUE, null, null)).toList();
        var scene = new Scene(UUID.randomUUID(), "Station", "", "", "The train arrives.\n\n", lines, rows);
        return document(List.of(scene), shot(null, List.of()), null);
    }

    @Test
    void oldImageReferencesDefaultToEmptyNotesAndNewMetadataIsBounded() {
        var version = UUID.randomUUID();
        var legacy = new ObjectMapper().readValue("""
                {"id":"%s","title":"Lantern","kind":"PROP","versionId":"%s"}
                """.formatted(UUID.randomUUID(), version), Reference.class);
        assertThat(legacy.description()).isEmpty();
        assertThat(legacy.aliases()).isEmpty();
        assertThat(ComicDramaValidation.validate(withReference(legacy)))
                .containsExactly(new ComicDramaValidation.ReferenceCheck(version, Set.of(Artifact.Kind.IMAGE)));
        var valid = new Reference(legacy.id(), "Lantern", ReferenceKind.PROP, version, "d".repeat(1_000),
                Collections.nCopies(10, "n".repeat(80)));
        assertThat(ComicDramaValidation.validate(withReference(valid))).hasSize(1);
        rejects(withReference(
                new Reference(legacy.id(), "", ReferenceKind.PROP, version, "d".repeat(1_001), List.of())));
        rejects(withReference(
                new Reference(legacy.id(), "", ReferenceKind.PROP, version, "", Collections.nCopies(11, "a"))));
        rejects(withReference(
                new Reference(legacy.id(), "", ReferenceKind.PROP, version, "", List.of("n".repeat(81)))));
        rejects(withReference(
                new Reference(legacy.id(), "", ReferenceKind.PROP, version, "", Collections.singletonList(null))));
        rejects(withReference(new Reference(legacy.id(), "", ReferenceKind.PROP, null, "", List.of())));
    }

    private Document withReference(Reference reference) {
        return new Document("", "", List.of(), List.of(), List.of(reference));
    }

    @Test
    void bindsVisualAndAudioReferencesToTheirPreciseKindsAndDeduplicatesThem() {
        var visual = UUID.randomUUID();
        var voice = UUID.randomUUID();
        var shot = new Shot(UUID.randomUUID(), null, "Take", "", "", 1_000, List.of(), null, visual, List.of(), null);
        var clip = new Clip(shot.id(), VisualKind.VIDEO, visual, 0, 1_000, false);
        var edit = new Edit(List.of(clip), voice, BigDecimal.ONE, List.of());
        assertThat(ComicDramaValidation.validate(document(List.of(), shot, edit)))
                .containsExactlyInAnyOrder(new ComicDramaValidation.ReferenceCheck(visual, Set.of(Artifact.Kind.VIDEO)),
                        new ComicDramaValidation.ReferenceCheck(voice, Set.of(Artifact.Kind.AUDIO)));
    }

    @Test
    void rejectsAnImageVersionReusedAsAudioAndIncorrectStillClipSettings() {
        var image = UUID.randomUUID();
        var shot = shot(image, List.of());
        var valid = new Clip(shot.id(), VisualKind.IMAGE, image, 0, 1_000, false);
        var invalid = new Clip(shot.id(), VisualKind.IMAGE, image, 0, 1_000, true);
        rejects(document(List.of(), shot, new Edit(List.of(), image, BigDecimal.ONE, List.of())));
        rejects(document(List.of(), shot, new Edit(List.of(valid), null, BigDecimal.ONE, List.of())));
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
