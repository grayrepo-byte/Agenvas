package dev.agenvas.comicdrama.application;

import dev.agenvas.comicdrama.application.ComicDramaOperations.Kind;
import dev.agenvas.comicdrama.application.DramaAssembly.Target;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Document;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Line;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.LineKind;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.VoiceTone;
import dev.agenvas.provider.domain.MediaAdapterRegistry;
import java.lang.Character.UnicodeScript;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

/** Draft a cast across the entire series, even when only a small batch is being quoted.
 * Never infer a speaker's age or gender from their name. A performance direction can only
 * rank the built-in presets. The editor previews the same IDs before explicit approval. */
final class DramaVoiceCasting {
    private DramaVoiceCasting() {
    }

    private record Preset(String id, VoiceTone tone) {
    }

    // A subset of the auditionable, public Seed Audio presets in shared/media/voiceCatalog.ts.
    private static final List<Preset> ZH = List.of(
            new Preset("zh_female_xiaohe_uranus_bigtts", VoiceTone.FEMININE_BRIGHT),
            new Preset("zh_male_m191_uranus_bigtts", VoiceTone.MASCULINE_DEEP),
            new Preset("zh_female_wenrouxiaoya_uranus_bigtts", VoiceTone.FEMININE_WARM),
            new Preset("zh_male_taocheng_uranus_bigtts", VoiceTone.MASCULINE_CLEAR),
            new Preset("zh_female_qingxinnvsheng_uranus_bigtts", VoiceTone.FEMININE_BRIGHT),
            new Preset("zh_male_ruyayichen_uranus_bigtts", VoiceTone.MASCULINE_DEEP),
            new Preset("zh_female_cancan_uranus_bigtts", VoiceTone.FEMININE_WARM));
    private static final List<Preset> EN = List.of(
            new Preset("en_female_dacey_uranus_bigtts", VoiceTone.FEMININE_BRIGHT),
            new Preset("en_male_tim_uranus_bigtts", VoiceTone.MASCULINE_CLEAR),
            new Preset("en_female_stokie_uranus_bigtts", VoiceTone.FEMININE_WARM));

    static boolean supports(String adapter) {
        return MediaAdapterRegistry.SEED_AUDIO_1.equals(adapter) || "MOCK_AUDIO".equals(adapter);
    }

    private static final class Role {
        final Set<String> pinned = new HashSet<>();
        final List<Target> uncast = new ArrayList<>();
        VoiceTone tone;
        boolean han;
        boolean latin;
        boolean other;

        void read(UUID episode, Line line) {
            if (tone == null)
                tone = line.voiceTone();
            if (!line.voice().isBlank())
                pinned.add(line.voice());
            else
                uncast.add(new Target(episode, Kind.DUBBING, line.id()));
            line.text().codePoints().filter(Character::isLetter).forEach(cp -> {
                switch (UnicodeScript.of(cp)) {
                    case HAN -> han = true;
                    case LATIN -> latin = true;
                    case COMMON, INHERITED -> {
                    }
                    default -> other = true;
                }
            });
        }

        String choose(Map<String, Integer> usage) {
            // Distinct per-line assignments are intentional. Don't flatten them by guessing a default.
            if (!pinned.isEmpty())
                return pinned.size() == 1 ? pinned.iterator().next() : null;
            if (other || !han && !latin)
                return null;
            var pool = han ? ZH : EN;
            String best = null;
            int score = Integer.MAX_VALUE;
            for (var preset : pool) {
                int count = usage.getOrDefault(preset.id(), 0);
                // Prefer a compatible performance, then distinct voices, then stable catalogue order.
                if (tone != null && feminine(tone) != feminine(preset.tone()))
                    continue;
                int cost = 2 * count + (tone != null && tone != preset.tone() ? 1 : 0);
                if (cost < score) {
                    best = preset.id();
                    score = cost;
                }
            }
            return best;
        }
    }

    private static boolean feminine(VoiceTone tone) {
        return tone == VoiceTone.FEMININE_BRIGHT || tone == VoiceTone.FEMININE_WARM;
    }

    static Map<Target, String> plan(Document doc) {
        var cast = new LinkedHashMap<String, Role>();
        var usage = new HashMap<String, Integer>();
        if (!doc.narrationVoice().isBlank())
            usage.put(doc.narrationVoice(), 1);
        for (var episode : doc.episodes())
            for (var scene : episode.scenes())
                for (var line : scene.lines()) {
                    if (!line.voice().isBlank())
                        usage.put(line.voice(), 1);
                    if (line.kind() == LineKind.DIALOGUE && !line.speaker().isBlank() && !line.text().isBlank())
                        cast.computeIfAbsent(line.speaker().strip(), key -> new Role()).read(episode.id(), line);
                }
        var assigned = new HashMap<Target, String>();
        for (var role : cast.values()) {
            if (role.uncast.isEmpty())
                continue;
            var choice = role.choose(usage);
            if (choice == null)
                continue;
            usage.merge(choice, 1, Integer::sum);
            role.uncast.forEach(target -> assigned.put(target, choice));
        }
        return Map.copyOf(assigned);
    }
}
