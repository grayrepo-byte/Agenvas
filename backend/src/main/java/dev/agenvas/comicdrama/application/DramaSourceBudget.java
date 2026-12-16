package dev.agenvas.comicdrama.application;

import static dev.agenvas.comicdrama.application.ComicDramaValidation.invalid;

import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Chapter;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.stream.Collectors;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.node.ObjectNode;

/** A large book can exceed the text task limit even after every long chapter has a summary.
 * Keep the actual manuscript untouched. Budget excerpts across all the selected sources, not just the start. */
final class DramaSourceBudget {
    private DramaSourceBudget() {
    }

    static final String COMPACT = "chapterSnippets";

    /** Short keys point to positions in the pinned document, not positions in the latest chapter list. */
    static void outline(ObjectMapper mapper, ObjectNode context, List<Chapter> chapters, int limit) {
        var keys = new HashMap<String, String>();
        for (int i = 0; i < chapters.size(); i++)
            keys.put(chapters.get(i).id().toString(), "c" + (i + 1));
        var sources = new LinkedHashMap<String, String>();
        for (var row : context.path("chapters")) {
            var key = keys.get(row.path("id").asText());
            if (key == null)
                throw invalid("chapterIds");
            if (row.path("length").asInt() > 0)
                sources.put(key, excerpt(row));
        }
        context.remove("chapters");
        fit(mapper, context, COMPACT, sources, limit);
    }

    static void script(ObjectMapper mapper, ObjectNode context, int limit) {
        var sources = new LinkedHashMap<String, String>();
        for (var row : context.path("sourceExcerpts"))
            sources.put("s" + (sources.size() + 1), excerpt(row));
        context.remove("sourceExcerpts");
        fit(mapper, context, "sourceSnippets", sources, limit);
    }

    private static String excerpt(JsonNode row) {
        String body = row.path("text").isTextual()
                ? row.path("text").asText()
                : row.path("analysis").valueStream().map(part -> part.path("summary").isTextual()
                        ? part.path("summary").asText()
                        : part.path("text").asText(""))
                        .collect(Collectors.joining("\n"));
        return (row.path("title").asText("") + "\n" + body).strip();
    }

    static void fit(ObjectMapper mapper, ObjectNode context, String field, Map<String, String> sources, int limit) {
        if (sources.isEmpty())
            throw invalid("source range");
        var data = context.putObject(field);
        sources.keySet().forEach(key -> data.put(key, ""));
        int remaining = limit - context.toString().length();
        if (remaining < sources.size() * 4)
            throw invalid("source range");
        // Fill the shorter entries first and distribute spare room among the large chapters.
        // Measure JSON after escaping, including quotes and control characters in the novel.
        int count = sources.size();
        for (var item : sources.entrySet().stream().sorted(Map.Entry.comparingByValue(
                java.util.Comparator.comparingInt(String::length))).toList()) {
            String text = item.getValue();
            int budget = remaining / count--;
            int low = 0, high = Math.min(text.length(), budget);
            while (low < high) {
                int length = low + (high - low + 1) / 2;
                if (mapper.writeValueAsString(sample(text, length)).length() - 2 <= budget)
                    low = length;
                else
                    high = length - 1;
            }
            String selected = sample(text, low);
            data.put(item.getKey(), selected);
            remaining -= mapper.writeValueAsString(selected).length() - 2;
        }
        if (context.toString().length() > limit)
            throw invalid("source range");
    }

    static String sample(String text, int length) {
        if (length >= text.length())
            return text;
        if (length < 9)
            return DramaScreenplay.firstChars(text, length);
        // Prioritize the heading at the start so even a short snippet can be identified.
        int opening = Math.max(Math.min(10, (length - 2) / 2), (length - 2) * 2 / 5);
        int middle = (length - 2 - opening) / 2;
        int ending = length - 2 - opening - middle;
        int center = (text.length() - middle) / 2;
        return fragment(text, 0, opening) + "…" + fragment(text, center, center + middle)
                + "…" + fragment(text, text.length() - ending, text.length());
    }

    private static String fragment(String text, int start, int end) {
        if (Character.isLowSurrogate(text.charAt(start)))
            start++;
        if (Character.isHighSurrogate(text.charAt(end - 1)))
            end--;
        return text.substring(start, end);
    }

    /** The model can select only keys present in its own frozen input. It cannot invent offsets or cite
     * a chapter added later. Downstream consumers receive the same UUIDs as a normal outline. */
    static String resolve(ObjectMapper mapper, JsonNode keys, JsonNode candidate, List<Chapter> pinned) {
        if (!keys.isObject() || !candidate.path("episodes").isArray() || candidate.path("episodes").isEmpty())
            return null;
        var allowed = new HashMap<String, String>();
        for (int i = 0; i < pinned.size(); i++) {
            var chapter = pinned.get(i);
            String key = "c" + (i + 1);
            if (keys.path(key).isTextual() && !chapter.text().isBlank())
                allowed.put(key, chapter.id().toString());
        }
        for (var row : candidate.path("episodes")) {
            var ids = row.path("chapterIds");
            if (!(row instanceof ObjectNode episode) || !ids.isArray() || ids.isEmpty() || ids.size() > 100
                    || row.has("sources") && (!row.path("sources").isArray() || !row.path("sources").isEmpty()))
                return null;
            var used = new java.util.HashSet<String>();
            var verified = episode.putArray("chapterIds");
            for (var id : ids) {
                String supplied = id.asText("");
                if (!id.isTextual() || !allowed.containsKey(supplied) || !used.add(supplied))
                    return null;
                verified.add(allowed.get(supplied));
            }
        }
        return mapper.writeValueAsString(candidate);
    }
}
