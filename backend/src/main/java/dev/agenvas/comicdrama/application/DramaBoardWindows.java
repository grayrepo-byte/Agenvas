package dev.agenvas.comicdrama.application;

import static dev.agenvas.comicdrama.application.ComicDramaValidation.invalid;

import dev.agenvas.comicdrama.application.DramaProduction.Writing;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Episode;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Scene;
import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.node.ObjectNode;

/** A five-minute episode can require sixty detailed takes. Avoid truncating JSON or repeatedly
 * asking a model to reproduce the entire board. The same saved script deterministically defines
 * the visible scenes and dialogue keys for each call, even after a restart. */
final class DramaBoardWindows {
    static final int WINDOW = 12;
    static final String KEY = "storyboardPart";

    private DramaBoardWindows() {
    }

    record Range(int from, int through, int total) {
    }

    record Part(int first, int count, int total, int seconds, int shotSeconds, List<Scene> scenes, List<Range> ranges) {
        boolean last() {
            return first + count == total;
        }

        Episode subject(Episode original) {
            return new Episode(original.id(), original.title(), original.outline(), original.handoff(),
                    BigDecimal.valueOf(seconds), original.sources(), scenes, List.of(), null);
        }

        String describe(ObjectNode context, Writing writing) {
            var part = context.putObject(KEY).put("firstShot", first + 1).put("lastShot", first + count)
                    .put("totalShots", total).put("shotSeconds", shotSeconds);
            var portions = part.putObject("sceneCoverage");
            for (int i = 0; i < ranges.size(); i++) {
                var range = ranges.get(i);
                portions.putObject("s" + (i + 1)).put("from", range.from()).put("through", range.through()).put("of",
                        range.total());
            }
            context.put("episodeSeconds", context.path("targetSeconds").asInt());
            context.put("targetSeconds", seconds);
            if (writing != null && !writing.takes().isEmpty()) {
                var previous = writing.takes().getLast();
                context.putObject("precedingShot").put("framing", previous.framing())
                        .put("action", DramaSourceBudget.sample(previous.description(), 700));
            }
            return " Direct only the specified storyboardPart. Return exactly " + count + " shots for these "
                    + seconds + " seconds. sceneCoverage requests an inclusive shot range within each scene. "
                    + "The full action is context. Stage only that portion. Continue from precedingShot, without "
                    + "repeating its action. Use only this part's dialogue keys, once, in order. "
                    + (last() ? "Resolve the episode's final beat." : "Keep the action open for the next part.");
        }
    }

    static Part current(Episode episode, int cadence, Writing draft) {
        int offset = draft == null ? 0 : draft.takes().size();
        return window(episode, cadence, offset);
    }

    /** Only server-generated request metadata can select a range. The reply has no say in scope. */
    static List<Scene> pinned(Episode episode, JsonNode metadata) {
        int cadence = metadata.path("shotSeconds").asInt(-1);
        int start = metadata.path("firstShot").asInt(-1) - 1;
        if (cadence < 2 || cadence > 15 || start < 0)
            return List.of();
        var part = window(episode, cadence, start);
        if (part == null || part.total() != metadata.path("totalShots").asInt(-1)
                || part.first() + part.count() != metadata.path("lastShot").asInt(-1))
            return List.of();
        return part.scenes();
    }

    private static Part window(Episode episode, int cadence, int offset) {
        int seconds = episode.targetSeconds().intValueExact();
        int total = Math.max(episode.scenes().size(), Math.ceilDiv(seconds, cadence));
        if (total <= WINDOW)
            return null;
        if (total > 60 || episode.scenes().isEmpty() || offset < 0 || offset >= total || offset % WINDOW != 0)
            throw invalid("episode.shots");
        int end = Math.min(total, offset + WINDOW);
        int length = (int) Math.round((double) end * seconds / total)
                - (int) Math.round((double) offset * seconds / total);
        int[] seats = distribute(episode.scenes(), total);
        var scenes = new ArrayList<Scene>();
        var ranges = new ArrayList<Range>();
        int cursor = 0;
        for (int i = 0; i < seats.length; i++) {
            var scene = episode.scenes().get(i);
            int start = Math.max(0, offset - cursor);
            int through = Math.min(seats[i], end - cursor);
            cursor += seats[i];
            if (start >= through)
                continue;
            // Carry a complete line across the boundary. No alias may be translated to a line
            // in another part, and a shared scene keeps its original stable identity.
            int a = Math.ceilDiv(start * scene.lines().size(), seats[i]);
            int b = Math.ceilDiv(through * scene.lines().size(), seats[i]);
            var order = scene.actionRowsBeforeLines();
            scenes.add(new Scene(scene.id(), scene.title(), scene.location(), scene.time(), scene.action(),
                    List.copyOf(scene.lines().subList(a, b)),
                    order.isEmpty() ? List.of() : List.copyOf(order.subList(a, b)), scene.weather()));
            ranges.add(new Range(start + 1, through, seats[i]));
        }
        return new Part(offset, end - offset, total, length, cadence, List.copyOf(scenes), List.copyOf(ranges));
    }

    /** Reserve one shot per scene, then share the remaining time according to action and speech. */
    private static int[] distribute(List<Scene> scenes, int total) {
        int[] seats = new int[scenes.size()];
        Arrays.fill(seats, 1);
        int[] load = scenes.stream().mapToInt(scene -> 20 + Math.min(scene.action().length(), 600)
                + scene.lines().stream().mapToInt(line -> 16 + Math.min(240, line.text().length()) * 2).sum())
                .toArray();
        for (int n = seats.length; n < total; n++) {
            int longest = 0;
            for (int i = 1; i < seats.length; i++)
                if ((long) load[i] * seats[longest] > (long) load[longest] * seats[i])
                    longest = i;
            seats[longest]++;
        }
        return seats;
    }
}
