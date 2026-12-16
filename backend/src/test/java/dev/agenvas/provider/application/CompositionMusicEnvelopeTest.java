package dev.agenvas.provider.application;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;

class CompositionMusicEnvelopeTest {
    @Test
    void approachAndReleaseEaseIntoSpeechAndOverlapsDoNotDoubleAttenuate() {
        var score = new CompositionMusicEnvelope(5000);
        score.dialogue(1000, 1800);
        score.dialogue(1650, 2400);
        assertThat(score.gain(820, 300, 500)).isOne();
        assertThat(score.gain(910, 300, 500)).isBetween(.72f, .73f);
        assertThat(score.gain(1700, 300, 500)).isEqualTo(.45f);
        assertThat(score.gain(2615, 300, 500)).isBetween(.72f, .73f);
        assertThat(score.gain(2830, 300, 500)).isOne();
    }

    @Test
    void boundedFadesAtLoopEdgesAndAtTheActualEpisodeCut() {
        var score = new CompositionMusicEnvelope(3100);
        score.dialogue(3500, 3600);
        assertThat(score.gain(0, 100, 200)).isZero();
        assertThat(score.gain(1200, 35, 100)).isEqualTo(.5f);
        assertThat(score.gain(1200, 100, 35)).isEqualTo(.5f);
        assertThat(score.gain(1200, 100, 0)).isZero();
        assertThat(score.gain(2650, 500, 400)).isEqualTo(.5f);
        assertThat(score.gain(3100, 100, 200)).isZero();
    }
}
