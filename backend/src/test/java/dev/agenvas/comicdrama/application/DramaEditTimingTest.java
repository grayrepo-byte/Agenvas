package dev.agenvas.comicdrama.application;

import static org.assertj.core.api.Assertions.assertThat;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Caption;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Clip;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Edit;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Line;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.LineKind;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Shot;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.VisualKind;
import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;

class DramaEditTimingTest {
    private final UUID scene = UUID.randomUUID();
    private final UUID one = UUID.randomUUID(), two = UUID.randomUUID(), audio = UUID.randomUUID();
    private final Line line = new Line(UUID.randomUUID(), "The last train.", "A", "", LineKind.DIALOGUE, audio, "");
    private final Line response = new Line(UUID.randomUUID(), "I'll be there.", "B", "", LineKind.DIALOGUE, null, null);
    private final Map<UUID, Line> lines = Map.of(line.id(), line, response.id(), response);
    private final Clip first = clip(one, 3000, false), second = clip(two, 2000, false);

    private static Clip clip(UUID shot, int length, boolean nativeSound) {
        return new Clip(shot, VisualKind.VIDEO, UUID.randomUUID(), 0, length, nativeSound);
    }

    private Map<UUID, Shot> shots(List<UUID> a, List<UUID> b) {
        return Map.of(one,
                new Shot(one, scene, "Voice", "Steps out", "Close", 3000, a, null, first.versionId(), List.of(), null),
                two,
                new Shot(two, scene, "Reaction", "Turns", "Wide", 2000, b, null, second.versionId(), List.of(), null));
    }

    @Test
    void useAlreadyGeneratedFootageBeforeSlowingAReactionOrCuttingOffTheWords() {
        var cuts = new ArrayList<>(List.of(first, second));
        var planned = shots(List.of(line.id()), List.of(line.id()));
        var footage = Map.of(first.versionId(), 5000, second.versionId(), 2200);
        DramaEditTiming.fitSpeech(cuts, planned, lines, Map.of(audio, 5900), Map.of(), footage, 240);
        assertThat(cuts.getFirst().durationMs()).isEqualTo(4000);
        assertThat(cuts.getFirst().rate()).isOne();
        assertThat(cuts.getLast()).isEqualTo(second);
        DramaEditTiming.fitSpeech(cuts, planned, lines, Map.of(audio, 7900), Map.of(), footage, 240);
        assertThat(cuts.stream().mapToInt(Clip::frames).sum()).isEqualTo(240);
        assertThat(cuts.getFirst().durationMs()).isEqualTo(5000);
        assertThat(cuts.getLast().durationMs()).isEqualTo(2200);
        assertThat(cuts).allMatch(c -> c.rate() >= .8);
    }

    @Test
    void allowRetakesToFitAddedSpeechWithoutOverridingAnAuthoredInPointCutOrRate() {
        var planned = shots(List.of(line.id()), List.of(response.id()));
        var reaction = clip(two, 2000, true);
        var footage = Map.of(first.versionId(), 3000);
        var unchanged = clip(one, 3000, false);
        var cuts = new ArrayList<>(List.of(first, reaction));
        DramaEditTiming.fitSpeech(cuts, planned, lines, Map.of(audio, 3600), Map.of(one, unchanged), footage, 600);
        assertThat(cuts.getFirst().frames()).isGreaterThanOrEqualTo(111);
        assertThat(cuts.getFirst().rate()).isBetween(.8, .82);
        for (var locked : List.of(clip(one, 2500, false), clip(one, 3000, true),
                new Clip(one, VisualKind.VIDEO, UUID.randomUUID(), 200, 3000, false),
                new Clip(one, VisualKind.VIDEO, UUID.randomUUID(), 0, 3000, false, 1d))) {
            cuts.set(0, first);
            DramaEditTiming.fitSpeech(cuts, planned, lines, Map.of(audio, 3600), Map.of(one, locked), footage, 600);
            assertThat(cuts).containsExactly(first, reaction);
        }
    }

    @Test
    void preserveEarlierTrimsAndDialogueBoundariesAndStayWithinFrameBudget() {
        var reaction = clip(two, 2000, true);
        var cuts = new ArrayList<>(List.of(first, reaction));
        var planned = shots(List.of(line.id()), List.of(response.id()));
        var footage = Map.of(first.versionId(), 5500, reaction.versionId(), 8000);
        DramaEditTiming.fitSpeech(cuts, planned, lines, Map.of(audio, 7000), Map.of(one, first), footage, 600);
        assertThat(cuts).containsExactly(first, reaction);
        DramaEditTiming.fitSpeech(cuts, planned, lines, Map.of(audio, 3700), Map.of(), footage, 156);
        assertThat(cuts.getFirst().frames()).isEqualTo(96);
        assertThat(cuts.getLast()).isEqualTo(reaction);
    }

    @Test
    void moveNativeTranslationsAfterFasterRetakesButPreserveFreeAndDubbedCues() {
        var old = clip(two, 5000, true);
        var replacement = clip(two, 2000, true);
        var translated = new Caption(response.id(), "我会到的。", 4000, 7500);
        var separate = new Caption(line.id(), "末班车。", 100, 900);
        var free = new Caption(UUID.randomUUID(), "第五章", 500, 1000);
        var previous = new Edit(List.of(first, old), null, BigDecimal.ZERO, List.of(translated, separate, free));
        var current = List.of(clip(one, 2000, false), replacement);
        var result = DramaEditTiming.captions(current, shots(List.of(line.id()), List.of(response.id())), lines,
                previous,
                value -> value.audioVersionId() != null);
        assertThat(result).containsExactly(new Caption(response.id(), translated.text(), 2400, 3800), separate, free);
    }

    @Test
    void splitANativeTakeInLineOrderAndAvoidDuplicatingASharedLine() {
        var result = DramaEditTiming.captions(List.of(clip(one, 3000, true), clip(two, 2000, true)),
                shots(List.of(line.id(), response.id()), List.of(line.id())), lines, null, voice -> false);
        assertThat(result).containsExactly(new Caption(line.id(), line.text(), 0, 1500),
                new Caption(response.id(), response.text(), 1500, 3000));
    }
}
