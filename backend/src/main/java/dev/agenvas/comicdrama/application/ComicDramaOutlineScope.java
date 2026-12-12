package dev.agenvas.comicdrama.application;

import java.util.HashMap;
import java.util.HashSet;
import java.util.Map;
import java.util.Set;
import tools.jackson.databind.JsonNode;

/** Model language cannot add sources or claim exact ranges the frozen request did not supply. */
final class ComicDramaOutlineScope {
    private ComicDramaOutlineScope() {
    }

    static boolean permits(JsonNode supplied, JsonNode candidate) {
        if (!supplied.isArray() || !candidate.path("episodes").isArray() || candidate.path("episodes").isEmpty())
            return false;
        Map<String, Set<Range>> chapters = new HashMap<>();
        for (JsonNode chapter : supplied) {
            int end = chapter.path("length").asInt(0);
            if (end < 1 || !chapter.path("id").isTextual())
                continue;
            Set<Range> ranges = new HashSet<>();
            ranges.add(new Range(0, end));
            for (JsonNode excerpt : chapter.path("analysis")) {
                if (excerpt.path("start").isIntegralNumber() && excerpt.path("end").isIntegralNumber())
                    ranges.add(new Range(excerpt.path("start").asInt(), excerpt.path("end").asInt()));
            }
            chapters.put(chapter.path("id").asText(), ranges);
        }
        for (JsonNode episode : candidate.path("episodes")) {
            JsonNode ids = episode.path("chapterIds");
            JsonNode sources = episode.path("sources");
            if ((!ids.isMissingNode() && !ids.isArray()) || (!sources.isMissingNode() && !sources.isArray())
                    || (ids.isEmpty() && sources.isEmpty()))
                return false;
            Set<String> whole = new HashSet<>();
            for (JsonNode chapter : ids) {
                if (!chapter.isTextual() || !chapters.containsKey(chapter.asText()) || !whole.add(chapter.asText()))
                    return false;
            }
            Set<Source> distinct = new HashSet<>();
            for (JsonNode range : sources) {
                JsonNode id = range.path("chapterId");
                JsonNode start = range.path("start");
                JsonNode end = range.path("end");
                if (!id.isTextual() || !start.isIntegralNumber() || !end.isIntegralNumber()
                        || !start.canConvertToInt() || !end.canConvertToInt())
                    return false;
                var offsets = new Range(start.asInt(), end.asInt());
                if (!chapters.getOrDefault(id.asText(), Set.of()).contains(offsets)
                        || !distinct.add(new Source(id.asText(), offsets)))
                    return false;
            }
        }
        return true;
    }

    private record Range(int start, int end) {
    }

    private record Source(String id, Range range) {
    }
}
