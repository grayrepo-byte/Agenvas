package dev.agenvas.comicdrama.application;

import dev.agenvas.character.application.CharacterModels.CharacterProfile;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Reference;
import java.text.Normalizer;
import java.util.List;
import java.util.Locale;
import java.util.regex.Pattern;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.node.ArrayNode;
import tools.jackson.databind.node.JsonNodeFactory;
import tools.jackson.databind.node.ObjectNode;

/** A bounded text-only projection of the assets mentioned in the requested scenes. */
final class ComicDramaStoryboardAssets {
    private static final int MAX_ASSET_CONTEXT = 4_000;
    private static final int MAX_NOTE = 240;
    private static final int MAX_LOOK_NAMES = 4;
    private static final Pattern CJK = Pattern.compile("[\\p{IsHan}\\p{IsHiragana}\\p{IsKatakana}]");
    private static final String WORD = "[\\p{L}\\p{N}\\p{M}]";

    private ComicDramaStoryboardAssets() {
    }

    static void append(ObjectNode context, List<Reference> references, List<CharacterProfile> profiles, int room) {
        int remaining = Math.min(room, MAX_ASSET_CONTEXT) - ",\"assets\":[]".length();
        if (remaining <= 0)
            return;
        String script = script(context.path("scenes"));
        var assets = JsonNodeFactory.instance.arrayNode();
        for (var profile : profiles) {
            var character = profile.content();
            if (profile.archived() || !mentions(script, character.name()))
                continue;
            var looks = character.looks().stream().filter(look -> !look.views().isEmpty()).limit(MAX_LOOK_NAMES)
                    .map(look -> look.name()).toList();
            if (looks.isEmpty())
                continue;
            var entry = item("CHARACTER", character.name(), character.description());
            looks.forEach(entry.putArray("looks")::add);
            remaining = addIfFits(assets, entry, remaining);
        }
        for (var reference : references) {
            if (reference.title().isBlank())
                continue;
            var aliases = reference.aliases().stream().filter(alias -> mentions(script, alias)).toList();
            if (aliases.isEmpty() && !mentions(script, reference.title()))
                continue;
            var entry = item(reference.kind().name(), reference.title(), reference.description());
            if (!aliases.isEmpty())
                aliases.forEach(entry.putArray("aliases")::add);
            remaining = addIfFits(assets, entry, remaining);
        }
        if (!assets.isEmpty())
            context.set("assets", assets);
    }

    // Measure the serialized JSON including escaping and separators, never trim the script or cut a JSON entry.
    private static int addIfFits(ArrayNode assets, ObjectNode entry, int remaining) {
        int cost = entry.toString().length() + (assets.isEmpty() ? 0 : 1);
        if (cost > remaining)
            return remaining;
        assets.add(entry);
        return remaining - cost;
    }

    private static ObjectNode item(String kind, String name, String description) {
        var item = JsonNodeFactory.instance.objectNode().put("kind", kind).put("name", name);
        if (!description.isBlank()) {
            int end = Math.min(MAX_NOTE, description.length());
            if (end < description.length() && Character.isLowSurrogate(description.charAt(end)))
                end--;
            item.put("description", description.substring(0, end));
        }
        return item;
    }

    private static String script(JsonNode scenes) {
        var text = new StringBuilder();
        for (var scene : scenes) {
            for (String field : List.of("title", "location", "time", "action"))
                text.append(scene.path(field).asText()).append('\n');
            for (var line : scene.path("lines"))
                text.append(line.path("speaker").asText()).append('\n').append(line.path("text").asText()).append('\n');
        }
        return normalize(text.toString());
    }

    static boolean mentions(String script, String name) {
        script = normalize(script);
        String key = normalize(name);
        if (key.isBlank() || !script.contains(key))
            return false;
        if (CJK.matcher(key).find())
            return true;
        return Pattern.compile("(?<!" + WORD + ")" + Pattern.quote(key) + "(?!" + WORD + ")").matcher(script).find();
    }

    static String normalize(String text) {
        return Normalizer.normalize(text.strip(), Normalizer.Form.NFKC).toLowerCase(Locale.ROOT);
    }
}
