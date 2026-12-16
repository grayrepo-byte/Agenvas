package dev.agenvas.comicdrama.application;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Document;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Episode;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Line;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.LineKind;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Scene;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Shot;
import dev.agenvas.shared.error.ApiProblemException;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;

class DramaVisualPromptTest {
    private static final String SPEECH = "沿着河岸走，灯还亮着。";

    @Test
    void longScreenplayCannotDisplaceTheExactNativeSpeechOrOverflowThePublishedLimit() {
        for (int limit = 108; limit <= 2500; limit += 7) {
            String text = prompt(limit, LineKind.DIALOGUE, true, SPEECH);
            assertThat(text.length()).isLessThanOrEqualTo(limit);
            assertThat(text).contains("9:16", "阿青 · " + SPEECH, "穿过");
            assertThat(StandardCharsets.UTF_8.newEncoder().canEncode(text)).isTrue();
        }
    }

    @Test
    void narrationRemainsOffScreenAndTheShotDoesNotAskForAnInventedVoice() {
        assertThat(prompt(20_000, LineKind.NARRATION, false, SPEECH)).contains(
                "Voice-over stays off screen", "Speech is mixed separately.", SPEECH, "蓝色外套", "下雨");
        assertThat(prompt(20_000, LineKind.DIALOGUE, true, "")).contains("No speech.")
                .doesNotContain("Record the exact lines", "Match visible speakers");
    }

    @Test
    void reportsIncompatibleNativeSpeechBeforeAdmissionInsteadOfSubmittingAClippedPerformance() {
        assertThatThrownBy(() -> prompt(280, LineKind.DIALOGUE, true, SPEECH.repeat(30)))
                .isInstanceOfSatisfying(ApiProblemException.class,
                        failure -> assertThat(failure.code()).isEqualTo("DRAMA_VIDEO_SPEECH_LIMIT"));
        assertThat(prompt(280, LineKind.DIALOGUE, false, SPEECH.repeat(30))).hasSizeLessThanOrEqualTo(280);
    }

    private String prompt(int limit, LineKind kind, boolean original, String text) {
        var line = new Line(UUID.randomUUID(), text, kind == LineKind.NARRATION ? "" : "阿青", "", kind, null, null);
        var scene = new Scene(UUID.randomUUID(), "河堤", "码头", "夜", "🌉".repeat(7900), List.of(line), List.of(), "下雨");
        var take = new Shot(UUID.randomUUID(), scene.id(), "渡口", "穿过" + "🌊".repeat(240) + "人群。", "手持跟拍", 5000,
                List.of(line.id()), null, null, List.of(), null);
        var episode = new Episode(UUID.randomUUID(), "夜行", "", "", BigDecimal.valueOf(15), List.of(), List.of(scene),
                List.of(take), null);
        var doc = new Document("电影写实", "", List.of(), List.of(episode), List.of())
                .withContinuity("蓝色外套。" + "⚓🌊".repeat(300));
        return DramaVisualPrompt.compose(doc, episode, take, List.of(), true, "9:16", original, limit);
    }
}
