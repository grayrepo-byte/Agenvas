package dev.agenvas.comicdrama.application;

import static dev.agenvas.comicdrama.application.ComicDramaValidation.invalid;

import dev.agenvas.character.application.CharacterModels.CharacterProfile;
import dev.agenvas.comicdrama.application.ComicDramaOperations.Kind;
import dev.agenvas.comicdrama.application.ComicDramaOperations.Proposal;
import dev.agenvas.comicdrama.application.DramaProduction.Settings;
import dev.agenvas.comicdrama.application.DramaProduction.Rewrite;
import dev.agenvas.comicdrama.application.DramaProduction.Stage;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Chapter;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Document;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Episode;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Line;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.LineKind;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Scene;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Shot;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Source;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.VoiceTone;
import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.UUID;
import java.util.function.Function;
import java.util.stream.Collectors;
import tools.jackson.databind.JsonNode;

/** Materializes story data only. All identities, bindings, sources, timings and subsequent actions are server owned. */
final class DramaScreenplay {
    private DramaScreenplay() {
    }

    private static final String LANGUAGE = "Write in the language of the source story. ";
    private static final String SERIES = "Write exactly %d episodes at %d seconds each. "
            + "Open on a concrete hook. Give each episode a choice, a consequence and a visual final beat. "
            + "Write the series continuity field, a short reusable guide to recurring names, ages, facial features, "
            + "wardrobe, locations, props, and screen direction. Use concrete visual details and keep them consistent. "
            + "The handoff records the last image and unresolved stakes for the next episode. "
            + "Reference the supplied chapter IDs, even when expanding a short premise.";
    private static final String SCRIPT = "Write a filmable %s episode for a continuous dramatic series. "
            + "Follow the series continuity. Honor the previous handoff and the supplied ending. Show action rather than explaining it. "
            + "Give every scene one visible change and concrete setting. Use short, playable lines, distinct voices, "
            + "and leave room for reaction shots. For %d seconds aim for at most %d spoken CJK characters or "
            + "%d spoken words total. Each line must fit one %d-second take. Avoid on-screen text.";
    private static final String BOARDS = "Plan at least %d video takes, each up to %d seconds, composed for %s. "
            + "Give each shot one time-ordered performance. Describe the opening pose, moving subject, camera path, "
            + "and ending position that cuts to the next action. Preserve eyelines, direction, costume, light and props. "
            + "Use exact cast names. Include solo close-ups. No text or stills. Cover scenes and lines in order, "
            + "each line ID once. Total duration must match targetSeconds.";

    static int takeCount(Episode episode, Settings settings) {
        return Math.max(episode.scenes().size(),
                (int) Math.ceil(episode.targetSeconds().doubleValue() / settings.shotSeconds()));
    }

    static Proposal proposal(ComicDramaWorkspace snapshot, Stage stage, Settings settings, Episode episode,
            Rewrite rewrite) {
        return proposal(snapshot, stage, settings, episode, rewrite, 0);
    }

    static Proposal proposal(ComicDramaWorkspace snapshot, Stage stage, Settings settings, Episode episode,
            Rewrite rewrite, int completedShots) {
        if (rewrite != null && rewrite.shotId() != null) {
            if (stage != Stage.STORYBOARD || episode == null || !episode.id().equals(rewrite.episodeId())
                    || rewrite.instruction() == null || rewrite.instruction().isBlank()
                    || episode.shots().stream().noneMatch(shot -> shot.id().equals(rewrite.shotId())))
                throw invalid("rewrite.shotId");
            return new Proposal(snapshot.version(), Kind.STORYBOARD, episode.id(), rewrite.shotId(), List.of(),
                    rewrite.instruction().strip(), null);
        }
        String instruction = LANGUAGE + switch (stage) {
            case OUTLINE -> SERIES.formatted(settings.episodeCount(), settings.targetSeconds());
            case SCRIPT -> {
                int seconds = episode.targetSeconds().intValue();
                yield SCRIPT.formatted(settings.aspectRatio(), seconds, seconds * 3, seconds * 8 / 5,
                        settings.shotSeconds());
            }
            case STORYBOARD ->
                BOARDS.formatted(Math.min(DramaBoardWindows.WINDOW, takeCount(episode, settings) - completedShots),
                        settings.shotSeconds(), settings.aspectRatio());
            default -> throw invalid("stage");
        };
        if (rewrite != null && rewrite.instruction() != null && !rewrite.instruction().isBlank())
            instruction += " Revision request: " + rewrite.instruction().strip();
        List<UUID> chapters = stage == Stage.OUTLINE
                ? snapshot.document().chapters().stream()
                        .filter(chapter -> !chapter.text().isBlank()).map(Chapter::id).toList()
                : List.of();
        if (stage == Stage.OUTLINE && chapters.isEmpty())
            throw invalid("chapters");
        return new Proposal(snapshot.version(), Kind.valueOf(stage.name()), episode == null ? null : episode.id(),
                null, chapters, instruction, null);
    }

    /** Only a validated replacement is saved. Earlier versions retain their edits and immutable media. */
    private static Document replacementBase(Document source, Stage stage, Rewrite scope) {
        if (stage == Stage.OUTLINE)
            return new Document(source.style(), source.narrationVoice(), source.chapters(), List.of(),
                    source.references(),
                    source.narrativePreference(), source.budgets().stream().filter(b -> b.episodeId() == null).toList(),
                    source.continuity());
        var retained = source.episodes().stream().map(episode -> {
            if (!episode.id().equals(scope.episodeId()))
                return episode;
            return new Episode(episode.id(), episode.title(), episode.outline(), episode.handoff(),
                    episode.targetSeconds(),
                    episode.sources(), stage == Stage.STORYBOARD ? episode.scenes() : List.of(), List.of(), null);
        }).toList();
        return source.withEpisodes(retained);
    }

    static Document accept(Document saved, Proposal request, Settings settings, JsonNode candidate,
            boolean mock, List<CharacterProfile> cast, Rewrite rewrite) {
        if (!mock && (candidate == null || !candidate.isObject()))
            throw invalid("candidate");
        if (rewrite != null && rewrite.shotId() != null)
            return rewriteShot(saved, request, candidate, mock, rewrite);
        // The previous script remains the source of creator-approved casting when rewriting just one episode.
        var document = rewrite == null ? saved : replacementBase(saved, Stage.valueOf(request.kind().name()), rewrite);
        if (request.kind() == Kind.OUTLINE) {
            if (!document.episodes().isEmpty())
                throw invalid("episodes");
            var planned = document.withEpisodes(mock
                    ? previewOutline(document, settings)
                    : outline(document, candidate, settings));
            return mock ? planned : withProposedGuide(planned, candidate);
        }
        var current = document.episodes().stream().filter(ep -> ep.id().equals(request.episodeId())).findFirst()
                .orElseThrow(() -> invalid("episodeId"));
        List<Scene> scenes = current.scenes();
        List<Shot> shots = current.shots();
        if (request.kind() == Kind.SCRIPT && scenes.isEmpty() && shots.isEmpty()) {
            scenes = mock ? previewScenes(current) : scenes(candidate, saved, cast);
        } else if (request.kind() == Kind.STORYBOARD && !scenes.isEmpty() && shots.isEmpty()) {
            shots = mock
                    ? previewShots(document, current, cast, settings)
                    : shots(document, current, candidate, cast, settings, 0);
        } else {
            throw invalid("stage");
        }
        var updated = new Episode(current.id(), current.title(), current.outline(), current.handoff(),
                current.targetSeconds(), current.sources(), scenes, shots, current.edit(), current.reviews());
        var result = document
                .withEpisodes(document.episodes().stream().map(ep -> ep == current ? updated : ep).toList());
        return !mock && rewrite == null && request.kind() == Kind.STORYBOARD && DramaBoardBudget.needsGuide(saved)
                ? withProposedGuide(result, candidate)
                : result;
    }

    /** The accepted scope comes from the locked command. Even a response with foreign target
     * IDs, media links, durations or cast assignments can change only these three text fields. */
    private static Document rewriteShot(Document document, Proposal request, JsonNode candidate, boolean mock,
            Rewrite scope) {
        if (request.kind() != Kind.STORYBOARD || !scope.shotId().equals(request.targetId())
                || !request.episodeId().equals(scope.episodeId()))
            throw invalid("rewrite.shotId");
        var source = document.episodes().stream().filter(ep -> ep.id().equals(scope.episodeId())).findFirst()
                .orElseThrow(() -> invalid("rewrite.episodeId"));
        var original = source.shots().stream().filter(shot -> shot.id().equals(scope.shotId())).findFirst()
                .orElseThrow(() -> invalid("rewrite.shotId"));
        var changed = mock
                ? original.withDirection(original.title(), scope.instruction().strip(), original.framing())
                : original.withDirection(required(candidate, "title"), required(candidate, "description"),
                        required(candidate, "framing"));
        var replacement = new Episode(source.id(), source.title(), source.outline(), source.handoff(),
                source.targetSeconds(), source.sources(), source.scenes(),
                source.shots().stream().map(shot -> shot == original ? changed : shot).toList(),
                source.edit(), source.reviews());
        return document.withEpisodes(document.episodes().stream().map(ep -> ep == source ? replacement : ep).toList());
    }

    private static Document withProposedGuide(Document document, JsonNode candidate) {
        // A populated guide is a creator-owned constraint. A malformed optional suggestion must
        // neither replace it nor prevent a well-formed episode from moving forward.
        if (!document.continuity().isBlank() || !candidate.path("continuity").isTextual())
            return document;
        var guide = candidate.path("continuity").asText().strip();
        return guide.isBlank() || guide.length() > 2_000 || guide.indexOf('\0') >= 0 || guide.indexOf('\uFFFC') >= 0
                ? document
                : document.withContinuity(guide);
    }

    private static List<Episode> outline(Document doc, JsonNode json, Settings settings) {
        var chapters = doc.chapters().stream().collect(Collectors.toMap(Chapter::id, Function.identity()));
        var rows = array(json, "episodes", 1, 100);
        if (rows.size() != settings.episodeCount())
            throw invalid("episodes");
        var result = new ArrayList<Episode>();
        for (var row : rows) {
            var sources = new LinkedHashSet<Source>();
            // ComicDramaOutlineScope has already verified the exact supplied chapter ranges in the frozen request.
            for (var id : row.path("chapterIds")) {
                var chapter = chapters.get(id(id));
                if (chapter == null || chapter.text().isBlank())
                    throw invalid("chapterIds");
                sources.add(new Source(chapter.id(), chapter.version(), 0, chapter.text().length()));
            }
            for (var range : row.path("sources")) {
                var chapter = chapters.get(id(range.path("chapterId")));
                if (chapter == null)
                    throw invalid("sources");
                sources.add(new Source(chapter.id(), chapter.version(), range.path("start").asInt(-1),
                        range.path("end").asInt(-1)));
            }
            if (sources.isEmpty())
                throw invalid("sources");
            result.add(new Episode(UUID.randomUUID(), required(row, "title"), required(row, "outline"),
                    optional(row, "handoff"), BigDecimal.valueOf(settings.targetSeconds()), List.copyOf(sources),
                    List.of(), List.of(), null));
        }
        return List.copyOf(result);
    }

    private static List<Scene> scenes(JsonNode json, Document doc, List<CharacterProfile> profiles) {
        // Only reuse an unambiguous voice previously assigned by the creator. A provider speaker ID
        // suggested by a language model is never treated as a configured voice.
        var casting = doc.episodes().stream().flatMap(ep -> ep.scenes().stream())
                .flatMap(scene -> scene.lines().stream())
                .filter(line -> line.kind() == LineKind.DIALOGUE && !line.voice().isBlank())
                .collect(Collectors.groupingBy(line -> line.speaker().strip(),
                        Collectors.mapping(Line::voice, Collectors.toSet())));
        // A profile is a fallback for a new speaker. Never choose between duplicate names, or
        // override an intentional variation across episodes with an unrelated profile voice.
        var named = profiles.stream().filter(profile -> !profile.archived())
                .collect(Collectors.groupingBy(profile -> profile.content().name().strip()));
        var scenes = new ArrayList<Scene>();
        for (var row : array(json, "scenes", 1, 60)) {
            var lines = new ArrayList<Line>();
            for (var entry : array(row, "lines", 0, 200)) {
                LineKind kind = switch (required(entry, "kind")) {
                    case "NARRATION" -> LineKind.NARRATION;
                    case "DIALOGUE" -> LineKind.DIALOGUE;
                    default -> throw invalid("line.kind");
                };
                var speaker = kind == LineKind.NARRATION ? "" : required(entry, "speaker");
                var existing = casting.get(speaker);
                String voice = kind == LineKind.DIALOGUE && existing != null && existing.size() == 1
                        ? existing.iterator().next()
                        : "";
                if (kind == LineKind.DIALOGUE && existing == null && named.containsKey(speaker)
                        && named.get(speaker).size() == 1) {
                    var configured = named.get(speaker).getFirst().content().voice();
                    if (configured != null && configured.speakerId() != null)
                        voice = configured.speakerId().strip();
                }
                var direction = kind == LineKind.DIALOGUE ? voiceTone(entry.path("voiceTone")) : null;
                lines.add(new Line(UUID.randomUUID(), required(entry, "text"), speaker, voice, kind, null, null,
                        direction));
            }
            scenes.add(new Scene(UUID.randomUUID(), required(row, "title"), optional(row, "location"),
                    optional(row, "time"), required(row, "action"), List.copyOf(lines)));
        }
        return List.copyOf(scenes);
    }

    private static VoiceTone voiceTone(JsonNode value) {
        for (var tone : VoiceTone.values())
            if (tone.name().equals(value.asText("")))
                return tone;
        return null;
    }

    /** Validate a window in isolation. Only the assembled board is ever visible to authors
     * or available to the video quotation service. Keep the original, unabridged scenes. */
    static Document acceptPart(Document saved, Episode target, Settings settings, JsonNode candidate,
            List<CharacterProfile> cast, Rewrite rewrite, DramaBoardWindows.Part part, DramaProduction.Writing draft) {
        if (candidate == null || !candidate.isObject() || draft.takes().size() != part.first())
            throw invalid("candidate");
        var base = rewrite == null ? saved : replacementBase(saved, Stage.STORYBOARD, rewrite);
        if (!draft.continuity().isBlank())
            base = base.withContinuity(draft.continuity());
        else if (rewrite == null && DramaBoardBudget.needsGuide(saved))
            base = withProposedGuide(base, candidate);
        var newTakes = shots(base, part.subject(target), candidate, cast, settings, part.count());
        if (newTakes.size() != part.count())
            throw invalid("shot.count");
        var combined = new ArrayList<>(draft.takes());
        combined.addAll(newTakes);
        var updated = base.episodes().stream().map(ep -> ep.id().equals(target.id())
                ? new Episode(ep.id(), ep.title(), ep.outline(), ep.handoff(), ep.targetSeconds(), ep.sources(),
                        ep.scenes(),
                        List.copyOf(combined), ep.edit(), ep.reviews())
                : ep).toList();
        return base.withEpisodes(updated);
    }

    private static List<Shot> shots(Document doc, Episode episode, JsonNode json, List<CharacterProfile> cast,
            Settings settings, int minimumShots) {
        var scenes = episode.scenes().stream().collect(Collectors.toMap(Scene::id, Function.identity()));
        var supplied = new ArrayList<UUID>();
        var order = new ArrayList<UUID>();
        var result = new ArrayList<Shot>();
        var proposed = array(json, "shots", 1, 200);
        var timing = DramaBoardTiming.fit(proposed, episode.targetSeconds(), settings.shotSeconds());
        for (var row : proposed) {
            var scene = scenes.get(id(row.path("sceneId")));
            if (scene == null)
                throw invalid("shot.sceneId");
            if (order.isEmpty() || !order.getLast().equals(scene.id()))
                order.add(scene.id());
            var lines = new ArrayList<UUID>();
            for (var item : array(row, "lineIds", 0, 200)) {
                var id = id(item);
                if (scene.lines().stream().noneMatch(line -> line.id().equals(id)))
                    throw invalid("shot.lineIds");
                lines.add(id);
            }
            supplied.addAll(lines);
            result.add(shot(doc, cast, scene, required(row, "title"), required(row, "description"),
                    required(row, "framing"), timing[result.size()], List.copyOf(lines)));
        }
        if (!order.equals(episode.scenes().stream().map(Scene::id).toList())
                || !supplied.equals(episode.scenes().stream().flatMap(scene -> scene.lines().stream())
                        .map(Line::id).toList()))
            throw invalid("shot.lineIds");
        return DramaBoardTiming.cover(result, episode.targetSeconds(), settings.shotSeconds(), minimumShots);
    }

    static Shot shot(Document doc, List<CharacterProfile> cast, Scene scene, String title, String description,
            String framing, int ms, List<UUID> lines) {
        String visible = title + "\n" + description;
        var references = DramaVisualCasting.references(visible, scene.location(), doc.references());
        var looks = DramaVisualCasting.existing(visible, cast);
        return new Shot(UUID.randomUUID(), scene.id(), title, description, framing, ms, lines, null, null,
                references, null, null, null, null, looks);
    }

    private static UUID id(JsonNode node) {
        try {
            return UUID.fromString(node.asText(""));
        } catch (IllegalArgumentException malformed) {
            throw invalid("id");
        }
    }

    private static JsonNode array(JsonNode row, String key, int min, int max) {
        var value = row.path(key);
        if (!value.isArray() || value.size() < min || value.size() > max)
            throw invalid(key);
        return value;
    }

    private static String optional(JsonNode row, String key) {
        var value = row.path(key);
        if (value.isMissingNode() || value.isNull())
            return "";
        if (!value.isTextual())
            throw invalid(key);
        return value.asText().strip();
    }

    private static String required(JsonNode row, String key) {
        var text = optional(row, key);
        if (text.isBlank())
            throw invalid(key);
        return text;
    }

    /** Offline previews use the author's words, never an invented response attributed to a remote model. */
    private static List<Episode> previewOutline(Document document, Settings settings) {
        var chapters = document.chapters().stream().filter(chapter -> !chapter.text().isBlank()).toList();
        var result = new ArrayList<Episode>();
        int count = settings.episodeCount();
        for (int index = 0; index < count; index++) {
            int first = index * chapters.size() / count;
            int last = Math.max(first + 1, (index + 1) * chapters.size() / count);
            var group = chapters.subList(first, last);
            var sources = group.stream().limit(100)
                    .map(chapter -> new Source(chapter.id(), chapter.version(), 0, chapter.text().length())).toList();
            String story = group.stream().map(Chapter::text).collect(Collectors.joining("\n")).strip();
            var beats = sentences(story);
            // Divide each chapter among its own episodes. A book-level fraction drops the
            // opening beats of every subsequent chapter when there are more episodes than chapters.
            int localStart = (first * count + chapters.size() - 1) / chapters.size();
            int localEnd = ((first + 1) * count + chapters.size() - 1) / chapters.size();
            int localCount = localEnd - localStart;
            int beat = chapters.size() < count ? (index - localStart) * beats.size() / localCount : 0;
            int end = chapters.size() < count
                    ? Math.max(beat + 1, (index + 1 - localStart) * beats.size() / localCount)
                    : beats.size();
            String section = firstChars(String.join(" ", beats.subList(beat, end)), 500);
            String title = firstChars(beats.get(beat), 18);
            result.add(new Episode(UUID.randomUUID(), count > 1 ? (index + 1) + " · " + title : title,
                    section, end < beats.size() ? firstChars(beats.get(end), 120) : "",
                    BigDecimal.valueOf(settings.targetSeconds()), sources, List.of(), List.of(), null));
        }
        return List.copyOf(result);
    }

    private static List<Scene> previewScenes(Episode episode) {
        var beats = sentences(episode.outline().isBlank() ? episode.title() : episode.outline());
        int count = Math.min(beats.size(), Math.clamp(episode.targetSeconds().intValue() / 8, 2, 8));
        var scenes = new ArrayList<Scene>();
        for (int index = 0; index < count; index++) {
            String action = String.join(" ",
                    beats.subList(index * beats.size() / count, (index + 1) * beats.size() / count));
            var line = new Line(UUID.randomUUID(), firstChars(action, 90), "", "", LineKind.NARRATION, null, null);
            scenes.add(new Scene(UUID.randomUUID(), firstChars(action, 22), "", "", action, List.of(line)));
        }
        return List.copyOf(scenes);
    }

    private static List<Shot> previewShots(Document doc, Episode episode, List<CharacterProfile> cast,
            Settings settings) {
        var shots = new ArrayList<Shot>();
        boolean han = episode.scenes().stream().anyMatch(scene -> (scene.title() + scene.action()).codePoints()
                .anyMatch(code -> Character.UnicodeScript.of(code) == Character.UnicodeScript.HAN));
        var angles = han
                ? List.of("远景", "中景", "特写", "细节", "过肩", "近景")
                : List.of("Wide", "Medium", "Close-up", "Detail", "Over shoulder", "Medium close-up");
        int count = takeCount(episode, settings);
        int total = episode.targetSeconds().intValue() * 1_000;
        for (int index = 0; index < count; index++) {
            int sceneIndex = index * episode.scenes().size() / count;
            var scene = episode.scenes().get(sceneIndex);
            int start = (sceneIndex * count + episode.scenes().size() - 1) / episode.scenes().size();
            int end = ((sceneIndex + 1) * count + episode.scenes().size() - 1) / episode.scenes().size();
            int from = (index - start) * scene.lines().size() / (end - start);
            int to = (index - start + 1) * scene.lines().size() / (end - start);
            var lines = scene.lines().subList(from, to).stream().map(Line::id).toList();
            int ms = Math.max(500, (index + 1) * total / count - index * total / count);
            String action = scene.action().isBlank() ? scene.title() : scene.action();
            var phrases = java.util.Arrays.stream(action.split("[，。！？；,;!?\\r\\n]+"))
                    .map(String::strip).filter(beat -> !beat.isEmpty()).toList();
            int focus = (index - start) * phrases.size() / (end - start);
            String subject = phrases.isEmpty() ? action : phrases.get(focus);
            String angle = angles.get(index % angles.size());
            String title = firstChars(subject, 18);
            var movements = han
                    ? List.of("平移建立方位", "跟随主体移动", "推近表情变化", "跟焦动作细节", "越肩衔接视线", "缓慢拉开")
                    : List.of("Pan to establish", "Track the subject", "Push in on the reaction",
                            "Rack focus to the action",
                            "Follow the eyeline", "Pull back slowly");
            String detail = firstChars(action, 350) + " · " + movements.get(index % movements.size());
            shots.add(shot(doc, cast, scene, title, detail, angle, ms, lines));
        }
        return List.copyOf(shots);
    }

    private static List<String> sentences(String text) {
        var beats = java.util.Arrays.stream(text.split("(?<=[。！？!?；;])|(?<=\\.)\\s+|\\R+"))
                .map(String::strip).filter(beat -> !beat.isBlank()).toList();
        if (beats.isEmpty())
            throw invalid("story");
        return beats;
    }

    static String firstChars(String text, int length) {
        if (length <= 0)
            return "";
        if (text.length() <= length)
            return text;
        return text.substring(0, Character.isHighSurrogate(text.charAt(length - 1)) ? length - 1 : length);
    }
}
