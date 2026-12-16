package dev.agenvas.comicdrama.application;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Shot;
import dev.agenvas.shared.error.ApiProblemException;
import java.math.BigDecimal;
import java.util.Arrays;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.json.JsonMapper;

class DramaBoardTimingTest {
    private final JsonMapper mapper = new JsonMapper();

    @Test
    void preservesRhythmWithoutAccumulatingRoundingErrors() {
        assertThat(fit(15, 3000, 6000, 3000)).containsExactly(3750, 7500, 3750);
        assertThat(fit(15, 2000, 8000, 5000)).containsExactly(2000, 8000, 5000);
        assertThat(fit(20, 3000, 3000, 3000)).containsExactly(6667, 6666, 6667);
        assertThat(fit(20, 500, 60000, 500)).containsExactly(500, 19000, 500);
        assertThat(fit(90, 1000, 60000, 1000)).containsExactly(15000, 60000, 15000);
        assertThat(fit(300, 2000, 4000)).containsExactly(60000, 60000);
        assertThat(fit(1, 3000, 3000, 3000)).containsExactly(500, 500, 500);
    }

    @Test
    void generatedTakesKeepTheFullRunningTimeEvenAfterSixThousandCuts() {
        var beats = java.util.stream.IntStream.range(0, 60)
                .mapToObj(
                        index -> new Shot(UUID.randomUUID(), null, "Beat", "Move", "wide", index % 2 == 0 ? 4733 : 5267,
                                List.of(), null, null, List.of(), null))
                .toList();
        var shots = DramaBoardTiming.cover(beats, BigDecimal.valueOf(300), 8);
        assertThat(shots).hasSize(60);
        assertThat(shots).allMatch(shot -> shot.durationMs() % 100 == 0 && shot.durationMs() <= 8000);
        assertThat(shots.stream().mapToInt(shot -> shot.durationMs() * 30 / 1000).sum() * 100).isEqualTo(900_000);
        assertThat(shots.stream().map(Shot::id)).containsExactlyElementsOf(beats.stream().map(Shot::id).toList());
    }

    @Test
    void malformedModelTimingIsNeverRepairedIntoAnApprovedShot() {
        assertThatThrownBy(() -> fit(10, 3000, 0)).isInstanceOf(ApiProblemException.class);
        assertThatThrownBy(() -> fit(10, 60001)).isInstanceOf(ApiProblemException.class);
    }

    private int[] fit(int seconds, int... ms) {
        var shots = mapper.createArrayNode();
        Arrays.stream(ms).forEach(value -> shots.addObject().put("durationMs", value));
        return DramaBoardTiming.fit(shots, BigDecimal.valueOf(seconds));
    }
}
