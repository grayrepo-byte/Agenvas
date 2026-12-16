package dev.agenvas.comicdrama.application;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import dev.agenvas.shared.crypto.Sha256;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Caption;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Clip;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Edit;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Episode;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Line;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.LineKind;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Scene;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Shot;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.VisualKind;
import dev.agenvas.shared.error.ApiProblemException;
import dev.agenvas.task.application.VideoCompositionService.DialogueCaption;
import java.math.BigDecimal;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.node.ArrayNode;
import tools.jackson.databind.node.ObjectNode;

class ComicDramaExportValidationTest {
    private final ObjectMapper mapper = new ObjectMapper();
    private final UUID voice = UUID.randomUUID();
    private final UUID music = UUID.randomUUID();
    private final UUID lineId = UUID.randomUUID();
    private final Shot first = shot();
    private final Shot second = shot();

    @Test
    void verifiesSelectedClipsAndUsesOneVoiceAcrossRepeatedDialogueReferences() {
        var episode = episode("欢迎回来");
        assertThatCode(() -> verify(episode, request(), true))
                .doesNotThrowAnyException();

        ObjectNode repeated = request();
        ((ArrayNode) repeated.at("/shots/1/lines")).addObject().put("audioVersionId", voice.toString());
        reject(episode, repeated, "edit.dialogue");
    }

    @Test
    void rejectsSubstitutedAudioOrUnreviewedChangesButDoesNotRejectPreviousExports() {
        var episode = episode("欢迎回来");
        ObjectNode incompatible = request();
        ((ObjectNode) incompatible.at("/shots/0/lines/0")).put("audioVersionId", UUID.randomUUID().toString());
        reject(episode, incompatible, "edit.dialogue");
        reject(episode("欢迎再次回来"), request(), "edit.dialogue");

        assertThatCode(() -> verify(episode, request(), true))
                .doesNotThrowAnyException();
    }

    @Test
    void rejectsCanvasMediaAndSettingsNotIncludedInTheAcceptedEdit() {
        var episode = episode("欢迎回来");
        var wrongVisual = request();
        ((ObjectNode) wrongVisual.at("/shots/0")).put("imageVersionId", UUID.randomUUID().toString());
        reject(episode, wrongVisual, "edit.visualReview");
        var substituted = request();
        ((ObjectNode) substituted.at("/shots/0")).put("videoVersionId", UUID.randomUUID().toString());
        reject(episode, substituted, "edit.clips");

        var wrongMusic = request();
        ((ObjectNode) wrongMusic.path("music")).put("volume", 0.9);
        reject(episode, wrongMusic, "edit.musicVolume");
    }

    @Test
    void clientCannotReplaceShiftOrDeleteCuesFromTheSavedEdit() {
        var episode = episode("欢迎回来");
        var submitted = request();
        submitted.putArray("subtitles").addObject().put("text", "欢迎回家").put("startMs", 10).put("endMs", 900);
        reject(episode, submitted, "edit.captions");
        submitted.putArray("subtitles");
        reject(episode, submitted, "edit.captions");

        var result = verify(episode, request(), true);
        assertThat(result.dialogueCaptions().cues()).containsExactly(new DialogueCaption(0, 0, "欢迎回家"));
        assertThat(result.composition().path("subtitles")).hasSize(1);
        var cue = result.composition().at("/subtitles/0");
        assertThat(cue.path("text").asText()).isEqualTo("A saved manual cue");
        assertThat(cue.path("startMs").asInt()).isEqualTo(1100);
        assertThat(cue.path("endMs").asInt()).isEqualTo(1900);

        var disabled = verify(episode, request(), false);
        assertThat(disabled.dialogueCaptions().burn()).isFalse();
        assertThat(disabled.dialogueCaptions().cues()).isEqualTo(result.dialogueCaptions().cues());
        assertThat(disabled.composition().path("subtitles")).isEqualTo(result.composition().path("subtitles"));
    }

    @Test
    void rejectsCaptionsWithPhysicalSrtCueSeparatorsEvenWithoutBurnIn() {
        var original = episode("欢迎回来");
        var edit = original.edit();
        var invalidEdit = new Edit(edit.clips(), edit.musicVersionId(), edit.musicVolume(),
                List.of(new Caption(lineId, "First line\n \nSecond line", 0, 1_000)));
        var invalidEpisode = new Episode(original.id(), original.title(), original.outline(), original.handoff(),
                original.targetSeconds(), original.sources(), original.scenes(), original.shots(), invalidEdit);
        assertThatThrownBy(() -> verify(invalidEpisode, request(), false))
                .isInstanceOf(ApiProblemException.class).hasMessageContaining("edit.captions");
    }

    @Test
    void nativeAudioNeedsIndependentReviewOfItsExactDialogue() {
        UUID video = UUID.randomUUID();
        var scene = new Scene(UUID.randomUUID(), "Scene", "", "", "",
                List.of(new Line(lineId, "A new line", "Cast", "", LineKind.DIALOGUE, null, null)));
        var clip = new Clip(first.id(), VisualKind.VIDEO, video, 0, 1_000, true);
        var edit = new Edit(List.of(clip), null, BigDecimal.ZERO, List.of());
        var request = mapper.createObjectNode();
        request.putArray("shots").addObject().put("videoVersionId", video.toString())
                .put("durationMs", 1_000).put("keepAudio", true).putArray("lines");

        String videoBasis = Sha256.hex(mapper.writeValueAsString(List.of("Ink", "Video", "Corridor", "", List.of(),
                List.of("Scene", "", "", ""), List.of())));
        var legacy = new Shot(first.id(), scene.id(), "Video", first.description(), first.framing(), 1_000,
                List.of(lineId), null, video, List.of(), null, null, null, videoBasis);
        var episode = new Episode(UUID.randomUUID(), "Episode", "", "", BigDecimal.ONE, List.of(), List.of(scene),
                List.of(legacy), edit);
        reject(episode, request, "edit.nativeDialogueReview");

        String accepted = mapper.writeValueAsString(List.of(List.of(lineId, "DIALOGUE", "Cast", "A new line")));
        var reviewed = new Shot(first.id(), scene.id(), "Video", first.description(), first.framing(), 1_000,
                List.of(lineId), null, video, List.of(), null, null, accepted, videoBasis);
        ((ObjectNode) request.at("/shots/0")).put("requireOriginalAudio", false);
        var result = verify(new Episode(episode.id(), episode.title(), "", "", BigDecimal.ONE, List.of(),
                List.of(scene), List.of(reviewed), edit), request, true);
        assertThat(result.composition().at("/shots/0/requireOriginalAudio").asBoolean()).isTrue();
    }

    @Test
    void generatedVideoKeepsDialogueReviewEvenWhenItsOriginalAudioIsMutedAndTheNewDubIsReady() {
        var video = UUID.randomUUID();
        var currentAudioBasis = mapper.writeValueAsString(List.of("DIALOGUE", "Cast", "New words", "voice-id"));
        var scene = new Scene(UUID.randomUUID(), "Scene", "", "", "",
                List.of(new Line(lineId, "New words", "Cast", "voice-id", LineKind.DIALOGUE, voice,
                        currentAudioBasis)));
        var clip = new Clip(first.id(), VisualKind.VIDEO, video, 0, 1_000, false);
        var edit = new Edit(List.of(clip), null, BigDecimal.ZERO, List.of());
        var request = mapper.createObjectNode();
        request.putArray("shots").addObject().put("videoVersionId", video.toString()).put("durationMs", 1_000)
                .putArray("lines").addObject().put("audioVersionId", voice.toString());
        String picture = Sha256.hex(mapper.writeValueAsString(List.of("Ink", "Video", "Corridor", "", List.of(),
                List.of("Scene", "", "", ""), List.of())));
        var candidate = new Shot(first.id(), scene.id(), "Video", "Corridor", "", 1_000, List.of(lineId), null, video,
                List.of(), null, null, null, picture, List.of(),
                mapper.writeValueAsString(List.of(List.of(lineId, "DIALOGUE", "Cast", "Old words"))));
        var episode = new Episode(UUID.randomUUID(), "Episode", "", "", BigDecimal.ONE, List.of(), List.of(scene),
                List.of(candidate), edit);
        reject(episode, request, "edit.videoDialogueReview");

        var reviewed = new Shot(first.id(), scene.id(), "Video", "Corridor", "", 1_000, List.of(lineId), null, video,
                List.of(), null, null, null, picture, List.of(),
                mapper.writeValueAsString(List.of(List.of(lineId, "DIALOGUE", "Cast", "New words"))));
        // Restoring original action order alone does not invalidate the approved visual, dialogue or dub.
        var ordered = new Scene(scene.id(), scene.title(), scene.location(), scene.time(), scene.action(),
                scene.lines(),
                List.of(0));
        var revised = new Episode(episode.id(), episode.title(), "", "", BigDecimal.ONE, List.of(), List.of(ordered),
                List.of(reviewed), edit);
        var accepted = verify(revised, request, true);
        assertThat(accepted.composition().at("/shots/0/requireOriginalAudio").asBoolean(false)).isFalse();
        assertThat(accepted.dialogueCaptions().cues()).containsExactly(new DialogueCaption(0, 0, "New words"));
    }

    @Test
    void visualIdentityMatchesTheBrowserAcrossCjkEmojiQuotesAndLineBreaks() {
        var shot = new Shot(UUID.randomUUID(), null, "雨夜", "站台\n\"灯火\"", "中景", 1000,
                List.of(), null, null, List.of(), null);
        var document = new dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Document("Ink", "", List.of(), List.of(),
                List.of()).withContinuity("红伞 🌧️");
        assertThat(ComicDramaAppearance.basis(shot, episode("hello"), ComicDramaAppearance.direction(document), mapper))
                .isEqualTo("73d0b96362cb8e651b297d4929e24add3afc692f5dc13271b60ea64676968e32");
    }

    private Shot shot() {
        return new Shot(UUID.randomUUID(), null, "Panel", "Corridor", "", 1_000, List.of(lineId), UUID.randomUUID(),
                UUID.randomUUID(), List.of(), null, null, null,
                Sha256.hex("[\"Ink\",\"Panel\",\"Corridor\",\"\",[],[],[]]"));
    }

    private Episode episode(String text) {
        var scene = new Scene(UUID.randomUUID(), "Scene", "", "", "", List.of(new Line(lineId, text, "", "",
                LineKind.NARRATION, voice, "[\"NARRATION\",\"\",\"欢迎回来\",\"cast-voice\"]")));
        var clips = List.of(new Clip(first.id(), VisualKind.VIDEO, first.videoVersionId(), 0, 1_000, false),
                new Clip(second.id(), VisualKind.VIDEO, second.videoVersionId(), 0, 1_000, false));
        var edit = new Edit(clips, music, new BigDecimal("0.2"), List.of(new Caption(lineId, "欢迎回家", 0, 1_000),
                new Caption(UUID.randomUUID(), "A saved manual cue", 1100, 1900)));
        return new Episode(UUID.randomUUID(), "Episode", "", "", BigDecimal.ONE, List.of(), List.of(scene),
                List.of(first, second), edit);
    }

    private ObjectNode request() {
        var body = mapper.createObjectNode();
        var shots = body.putArray("shots");
        shots.addObject().put("videoVersionId", first.videoVersionId().toString()).put("durationMs", 1_000)
                .putArray("lines").addObject().put("audioVersionId", voice.toString());
        shots.addObject().put("videoVersionId", second.videoVersionId().toString()).put("durationMs", 1_000)
                .putArray("lines");
        body.putObject("music").put("audioVersionId", music.toString()).put("volume", new BigDecimal("0.2"));
        return body;
    }

    private ComicDramaExportValidation.Verified verify(Episode episode, ObjectNode body, boolean burnCaptions) {
        return ComicDramaExportValidation.verify(episode, "cast-voice", "Ink", body, burnCaptions, mapper);
    }

    private void reject(Episode episode, ObjectNode body, String field) {
        assertThatThrownBy(() -> verify(episode, body, true))
                .isInstanceOf(ApiProblemException.class).hasMessageContaining(field);
    }
}
