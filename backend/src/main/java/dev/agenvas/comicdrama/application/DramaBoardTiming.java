package dev.agenvas.comicdrama.application;

import static dev.agenvas.comicdrama.application.ComicDramaValidation.invalid;

import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Shot;
import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import tools.jackson.databind.JsonNode;

/** Fit only newly generated boards to the duration in the approved outline. Manual edits
 * are never normalized. If a beat runs longer than a provider take, give it distinct coverage. */
final class DramaBoardTiming {
    private static final int MIN_MS = 500;
    private static final int MAX_MS = 60_000;

    private DramaBoardTiming() {
    }

    static int[] fit(JsonNode shots, BigDecimal seconds) {
        return fit(shots, seconds, MAX_MS / 1000);
    }

    static int[] fit(JsonNode shots, BigDecimal seconds, int shotSeconds) {
        int[] weights = new int[shots.size()];
        int[] result = new int[shots.size()];
        int weight = 0;
        for (int i = 0; i < shots.size(); i++) {
            var value = shots.path(i).path("durationMs");
            if (!value.isIntegralNumber() || !value.canConvertToInt() ||
                    value.asInt() < MIN_MS || value.asInt() > MAX_MS)
                throw invalid("shot.durationMs");
            weights[i] = value.asInt();
            weight += weights[i];
        }
        int target = Math.toIntExact(Math.round(seconds.doubleValue() * 1000));
        int remaining = Math.clamp(target, MIN_MS * weights.length, MAX_MS * weights.length);
        int cap = remaining <= shotSeconds * 1000 * weights.length ? shotSeconds * 1000 : MAX_MS;

        // Fix outliers at their nearest bound, then share the remaining time in the original rhythm.
        // Round cumulative boundaries so a sequence never drifts by a millisecond per cut.
        while (weight > 0) {
            int fixed = -1;
            for (int i = 0; i < weights.length; i++) {
                if (result[i] != 0)
                    continue;
                double ms = (double) remaining * weights[i] / weight;
                if (ms < MIN_MS || ms > cap) {
                    fixed = i;
                    result[i] = ms < MIN_MS ? MIN_MS : cap;
                    remaining -= result[i];
                    weight -= weights[i];
                    break;
                }
            }
            if (fixed >= 0)
                continue;
            int accumulated = 0, elapsed = 0;
            for (int i = 0; i < weights.length; i++) {
                if (result[i] != 0)
                    continue;
                accumulated += weights[i];
                int end = (int) Math.round((double) remaining * accumulated / weight);
                result[i] = end - elapsed;
                elapsed = end;
            }
            break;
        }
        return result;
    }

    /** A real model may return two long dramatic beats for a fifteen-second sequence. Produce
     * separate calls with different blocking and camera work. Never repeat a video to fill time. */
    static List<Shot> cover(List<Shot> beats, BigDecimal seconds, int shotSeconds) {
        return cover(beats, seconds, shotSeconds, 0);
    }

    static List<Shot> cover(List<Shot> beats, BigDecimal seconds, int shotSeconds, int minimumShots) {
        int target = Math.toIntExact(Math.round(seconds.doubleValue() * 1000));
        int limit = shotSeconds * 1000;
        if (beats.isEmpty() || beats.size() > 60 || target > limit * 60 || target < MIN_MS * beats.size())
            throw invalid("shot.durationMs");
        int[] counts = new int[beats.size()];
        java.util.Arrays.fill(counts, 1);
        int needed = Math.max(minimumShots, Math.ceilDiv(target, limit));
        if (needed > 60 || target < needed * MIN_MS)
            throw invalid("shot.durationMs");
        for (int n = beats.size(); n < needed; n++) {
            int longest = 0;
            for (int i = 1; i < beats.size(); i++)
                if ((long) beats.get(i).durationMs() * counts[longest] > (long) beats.get(longest).durationMs()
                        * counts[i])
                    longest = i;
            counts[longest]++;
        }
        int remaining = target;
        int carry = 0;
        int slots = Math.max(needed, beats.size());
        var cuts = new ArrayList<Shot>();
        for (int i = 0; i < beats.size(); i++) {
            Shot beat = beats.get(i);
            for (int k = 0; k < counts[i]; k++) {
                slots--;
                // One tenth of a second is three whole output frames. Carry the rounding residue
                // across takes instead of losing up to one frame per cut to the renderer's floor.
                int ideal = beat.durationMs() / counts[i] + carry;
                int aligned = target % 100 == 0 ? Math.round(ideal / 100f) * 100 : ideal;
                int ms = Math.clamp(aligned,
                        Math.max(MIN_MS, remaining - limit * slots),
                        Math.min(limit, remaining - MIN_MS * slots));
                carry = ideal - ms;
                remaining -= ms;
                if (counts[i] == 1 && ms == beat.durationMs()) {
                    cuts.add(beat);
                    continue;
                }
                var lines = beat.lineIds();
                int from = Math.ceilDiv(k * lines.size(), counts[i]);
                int to = Math.ceilDiv((k + 1) * lines.size(), counts[i]);
                String action = beat.description();
                String framing = beat.framing();
                if (counts[i] > 1) {
                    boolean han = action.codePoints()
                            .anyMatch(c -> Character.UnicodeScript.of(c) == Character.UnicodeScript.HAN);
                    var plan = han
                            ? List.of("交代起势，跟随主体", "侧面跟拍动作", "移焦到细节", "越肩捕捉反应", "推进至表情")
                            : List.of("Establish the start", "Track the action in profile", "Rack focus to a detail",
                                    "Over the shoulder reaction", "Push in on expression");
                    String angle = k == counts[i] - 1
                            ? (han ? "收在动作结果，接下一镜" : "Resolve into the following shot")
                            : plan.get(k % plan.size());
                    framing = DramaScreenplay.firstChars(framing, 90) + " · " + angle;
                    action = DramaScreenplay.firstChars(action, 1400) + " · " + (k + 1) + "/" + counts[i] + " " + angle;
                }
                cuts.add(new Shot(k == 0 ? beat.id() : UUID.randomUUID(), beat.sceneId(), beat.title(), action,
                        framing, ms, List.copyOf(lines.subList(from, to)), null, null, beat.referenceVersionIds(),
                        null, null, null, null, beat.characterLooks()));
            }
        }
        return List.copyOf(cuts);
    }
}
