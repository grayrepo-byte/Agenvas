package dev.agenvas.provider.application;

import java.util.Arrays;

/**
 * The checked drama score follows real speech placement, including dialogue carried across a cut.
 * One float per output millisecond costs under 2.4 MB for a ten-minute edit. Repeated or overlapping
 * voice windows take the lower gain and can never attenuate the same syllable twice.
 */
final class CompositionMusicEnvelope {
    static final int MIN_LOOP_MS = 500;
    private static final int ATTACK_MS = 180;
    private static final int RELEASE_MS = 430;
    private static final float SPEECH_GAIN = .45f;
    private final float[] levels;

    CompositionMusicEnvelope(int durationMs) {
        levels = new float[durationMs];
        Arrays.fill(levels, 1);
    }

    void dialogue(int startMs, int endMs) {
        if (endMs <= startMs)
            return;
        int first = Math.max(0, startMs - ATTACK_MS);
        int last = Math.min(levels.length, endMs + RELEASE_MS);
        for (int ms = first; ms < last; ms++) {
            float distance = ms < startMs
                    ? (startMs - ms) / (float) ATTACK_MS
                    : Math.max(0, ms - endMs) / (float) RELEASE_MS;
            levels[ms] = Math.min(levels[ms], SPEECH_GAIN + (1 - SPEECH_GAIN) * distance);
        }
    }

    /** Fade independently at episode boundaries and at the start/end of each decoded pass. */
    float gain(int ms, int sourceMs, int sourceLeftMs) {
        if (ms < 0 || ms >= levels.length)
            return 0;
        float episode = Math.min(1, Math.min(ms / 100f, (levels.length - ms) / 900f));
        float edge = Math.min(1, Math.min(sourceMs, sourceLeftMs) / 70f);
        return levels[ms] * episode * edge;
    }
}
