package dev.agenvas.comicdrama.application;

import dev.agenvas.artifact.domain.Artifact;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Document;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Edit;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Episode;
import dev.agenvas.shared.error.ApiProblemException;
import dev.agenvas.shared.i18n.ApiMessage;
import java.math.BigDecimal;
import java.util.EnumSet;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import java.util.function.Function;
import org.springframework.http.HttpStatus;

/** Validates user edits before any project change or external work is accepted. */
final class ComicDramaValidation {
    private static final int MAX_TITLE = 240;
    private static final int MAX_SHORT = 2_000;
    private static final int MAX_TEXT = 20_000;
    private static final int MAX_BASIS = 80_000;
    private static final int MAX_APPEARANCE_BASIS = 260_000;
    private static final int MAX_CHAPTERS = 500;
    private static final int MAX_CHAPTER_TEXT = 100_000;
    private static final int MAX_SOURCE_TEXT = 1_048_576;
    private static final int MAX_EPISODES = 100;
    // A valid legacy storyboard can name a distinct scene for each of its 200 shots.
    private static final int MAX_SCENES = 200;
    private static final int MAX_LINES = 200;
    private static final int MAX_SHOTS = 200;
    private static final int MAX_LINE_REFERENCES = 200;
    private static final int MAX_EPISODE_SOURCES = 100;
    private static final int MAX_SHARED_REFERENCES = 200;
    private static final int MAX_REFERENCE_DESCRIPTION = 1_000;
    private static final int MAX_REFERENCE_ALIASES = 10;
    private static final int MAX_ALIAS_LENGTH = 80;
    private static final int MAX_SHOT_REFERENCES = 30;
    private static final int MAX_SHOT_CHARACTERS = 12;
    private static final int MAX_BUDGETS = 2_000;
    private static final int MAX_REVIEWS = 5_000;
    private static final int MAX_CAPTIONS = 500;
    private static final int MAX_TIMELINE_MS = 3_600_000;

    private ComicDramaValidation() {
    }

    record ReferenceCheck(UUID id, Set<Artifact.Kind> kinds) {
    }

    static List<ReferenceCheck> validate(Document document) {
        if (document == null)
            throw invalid("document");
        text(document.style(), MAX_SHORT, "style");
        text(document.narrationVoice(), MAX_TITLE, "narrationVoice");
        text(document.narrativePreference(), MAX_SHORT, "narrativePreference");
        text(document.continuity(), MAX_SHORT, "continuity");
        list(document.chapters(), MAX_CHAPTERS, "chapters");
        list(document.episodes(), MAX_EPISODES, "episodes");
        list(document.references(), MAX_SHARED_REFERENCES, "references");
        list(document.budgets(), MAX_BUDGETS, "budgets");
        Set<String> scopes = new HashSet<>();
        for (var budget : document.budgets()) {
            text(budget.amount(), 19, "budget.amount");
            text(budget.currency(), 3, "budget.currency");
            if (!budget.amount().matches("(0|[1-9][0-9]{0,11})([.][0-9]{1,6})?")
                    || !budget.currency().matches("[A-Z]{3}")
                    || !scopes.add(budget.episodeId() + "/" + budget.currency()))
                throw invalid("budgets");
        }
        var references = new HashMap<UUID, Set<Artifact.Kind>>();
        identities(document.chapters(), ComicDramaWorkspace.Chapter::id, "chapter.id");
        int total = 0;
        for (var chapter : document.chapters()) {
            text(chapter.title(), MAX_TITLE, "chapter.title");
            text(chapter.text(), MAX_CHAPTER_TEXT, "chapter.text");
            total += chapter.text().length();
            reference(references, chapter.sourceVersionId(), Artifact.Kind.TEXT);
        }
        if (total > MAX_SOURCE_TEXT)
            throw invalid("chapters.text");
        identities(document.references(), ComicDramaWorkspace.Reference::id, "reference.id");
        for (var reference : document.references()) {
            text(reference.title(), MAX_TITLE, "reference.title");
            text(reference.description(), MAX_REFERENCE_DESCRIPTION, "reference.description");
            list(reference.aliases(), MAX_REFERENCE_ALIASES, "reference.aliases");
            for (String alias : reference.aliases())
                text(alias, MAX_ALIAS_LENGTH, "reference.aliases");
            if (reference.kind() == null || reference.versionId() == null)
                throw invalid("reference");
            reference(references, reference.versionId(), Artifact.Kind.IMAGE);
        }
        identities(document.episodes(), ComicDramaWorkspace.Episode::id, "episode.id");
        for (var episode : document.episodes())
            validateEpisode(episode, references);
        return references.entrySet().stream()
                .map(entry -> new ReferenceCheck(entry.getKey(), Set.copyOf(entry.getValue()))).toList();
    }

    private static void validateEpisode(Episode episode, Map<UUID, Set<Artifact.Kind>> references) {
        text(episode.title(), MAX_TITLE, "episode.title");
        text(episode.outline(), MAX_TEXT, "episode.outline");
        text(episode.handoff(), MAX_TEXT, "episode.handoff");
        decimal(episode.targetSeconds(), BigDecimal.ONE, BigDecimal.valueOf(3_600), "episode.targetSeconds");
        if (episode.targetSeconds().stripTrailingZeros().scale() > 0)
            throw invalid("episode.targetSeconds");
        list(episode.sources(), MAX_EPISODE_SOURCES, "episode.sources");
        list(episode.scenes(), MAX_SCENES, "episode.scenes");
        list(episode.shots(), MAX_SHOTS, "episode.shots");
        Set<ComicDramaWorkspace.Source> sources = new HashSet<>();
        for (var source : episode.sources()) {
            if (source.chapterId() == null || source.chapterVersion() < 0 || source.start() < 0
                    || source.end() <= source.start() || source.end() > MAX_CHAPTER_TEXT || !sources.add(source))
                throw invalid("episode.sources");
        }
        Set<UUID> scenes = identities(episode.scenes(), ComicDramaWorkspace.Scene::id, "scene.id");
        Set<UUID> lines = new HashSet<>();
        for (var scene : episode.scenes()) {
            text(scene.title(), MAX_TITLE, "scene.title");
            text(scene.location(), MAX_TITLE, "scene.location");
            text(scene.time(), MAX_TITLE, "scene.time");
            text(scene.weather(), 120, "scene.weather");
            text(scene.action(), MAX_TEXT, "scene.action");
            list(scene.lines(), MAX_LINES, "scene.lines");
            validateActionRows(scene);
            for (var line : scene.lines()) {
                if (line.id() == null || !lines.add(line.id()) || line.kind() == null)
                    throw invalid("line");
                text(line.text(), MAX_TEXT, "line.text");
                text(line.speaker(), MAX_TITLE, "line.speaker");
                text(line.voice(), MAX_TITLE, "line.voice");
                if (line.audioBasis() != null)
                    text(line.audioBasis(), MAX_TEXT, "line.audioBasis");
                reference(references, line.audioVersionId(), Artifact.Kind.AUDIO);
            }
        }
        identities(episode.shots(), ComicDramaWorkspace.Shot::id, "shot.id");
        for (var shot : episode.shots()) {
            if (shot.sceneId() != null && !scenes.contains(shot.sceneId()))
                throw invalid("shot.sceneId");
            text(shot.title(), MAX_TITLE, "shot.title");
            text(shot.description(), MAX_TEXT, "shot.description");
            text(shot.framing(), MAX_TITLE, "shot.framing");
            integer(shot.durationMs(), 100, MAX_TIMELINE_MS, "shot.durationMs");
            list(shot.lineIds(), MAX_LINE_REFERENCES, "shot.lineIds");
            list(shot.referenceVersionIds(), MAX_SHOT_REFERENCES, "shot.referenceVersionIds");
            list(shot.characterLooks(), MAX_SHOT_CHARACTERS, "shot.characterLooks");
            identities(shot.characterLooks(), ComicDramaWorkspace.CharacterLook::characterId, "shot.characterLooks");
            if (shot.characterLooks().stream().anyMatch(look -> look.characterVersion() < 1 || look.lookId() == null))
                throw invalid("shot.characterLooks");
            if (!lines.containsAll(identities(shot.lineIds(), Function.identity(), "shot.lineIds")))
                throw invalid("shot.lineIds");
            if (shot.appearanceBasis() != null)
                text(shot.appearanceBasis(), MAX_APPEARANCE_BASIS, "shot.appearanceBasis");
            if (shot.videoAppearanceBasis() != null)
                text(shot.videoAppearanceBasis(), MAX_APPEARANCE_BASIS, "shot.videoAppearanceBasis");
            if (shot.videoDialogueBasis() != null)
                text(shot.videoDialogueBasis(), MAX_BASIS, "shot.videoDialogueBasis");
            if (shot.generatedVideoDialogueBasis() != null)
                text(shot.generatedVideoDialogueBasis(), MAX_BASIS, "shot.generatedVideoDialogueBasis");
            reference(references, shot.imageVersionId(), Artifact.Kind.IMAGE);
            reference(references, shot.videoVersionId(), Artifact.Kind.VIDEO);
            reference(references, shot.sourceVersionId(), Artifact.Kind.TEXT);
            identities(shot.referenceVersionIds(), Function.identity(), "shot.referenceVersionIds")
                    .forEach(id -> reference(references, id, Artifact.Kind.IMAGE, Artifact.Kind.VIDEO,
                            Artifact.Kind.AUDIO));
        }
        // Keep decisions for removed shots, but never allow a foreign version to enter the history.
        list(episode.reviews(), MAX_REVIEWS, "episode.reviews");
        identities(episode.reviews(), ComicDramaWorkspace.Review::id, "review.id");
        for (var review : episode.reviews()) {
            text(review.reason(), 500, "review.reason");
            if (review.shotId() == null || review.kind() == null || review.decision() == null
                    || review.createdAt() == null
                    || (review.decision() != ComicDramaWorkspace.Decision.REWORK && review.versionId() == null)
                    || (review.decision() != ComicDramaWorkspace.Decision.ADOPTED && review.reason().isBlank()))
                throw invalid("review");
            reference(references, review.versionId(),
                    review.kind() == ComicDramaWorkspace.ReviewKind.VIDEO ? Artifact.Kind.VIDEO : Artifact.Kind.IMAGE);
        }
        if (episode.edit() != null)
            validateEdit(episode.edit(), references);
    }

    private static void validateActionRows(ComicDramaWorkspace.Scene scene) {
        var rows = scene.actionRowsBeforeLines();
        if (rows.isEmpty())
            return;
        String path = "scene.actionRowsBeforeLines";
        if (rows.size() != scene.lines().size())
            throw invalid(path);
        // Count separators rather than using String.lines(), which drops a trailing blank action row.
        int last = 1 + (int) scene.action().chars().filter(c -> c == '\n').count();
        int previous = 0;
        for (Integer row : rows) {
            if (row == null || row < previous || row > last)
                throw invalid(path);
            previous = row;
        }
    }

    private static void validateEdit(Edit edit, Map<UUID, Set<Artifact.Kind>> references) {
        list(edit.clips(), MAX_SHOTS, "edit.clips");
        list(edit.captions(), MAX_CAPTIONS, "edit.captions");
        decimal(edit.musicVolume(), BigDecimal.ZERO, BigDecimal.ONE, "edit.musicVolume");
        reference(references, edit.musicVersionId(), Artifact.Kind.AUDIO);
        identities(edit.clips(), ComicDramaWorkspace.Clip::shotId, "clip.shotId");
        int total = 0;
        for (var clip : edit.clips()) {
            integer(clip.durationMs(), 100, MAX_TIMELINE_MS, "clip.durationMs");
            integer(clip.startMs(), 0, MAX_TIMELINE_MS, "clip.startMs");
            // Photos and first frames may guide the video model. They are never playable takes.
            if (clip.kind() != ComicDramaWorkspace.VisualKind.VIDEO || clip.versionId() == null)
                throw invalid("clip");
            if (!Double.isFinite(clip.rate()) || clip.rate() < 0.5 || clip.rate() > 2)
                throw invalid("clip.speed");
            total += clip.frames() * 1000 / 30;
            reference(references, clip.versionId(), Artifact.Kind.VIDEO);
        }
        if (total > MAX_TIMELINE_MS)
            throw invalid("edit.duration");
        identities(edit.captions(), ComicDramaWorkspace.Caption::id, "caption.id");
        for (var caption : edit.captions()) {
            text(caption.text(), MAX_SHORT, "caption.text");
            integer(caption.startMs(), 0, MAX_TIMELINE_MS, "caption.startMs");
            integer(caption.endMs(), caption.startMs() + 1, MAX_TIMELINE_MS, "caption.endMs");
        }
    }

    private static void reference(Map<UUID, Set<Artifact.Kind>> references, UUID id, Artifact.Kind first,
            Artifact.Kind... others) {
        if (id == null)
            return;
        var expected = EnumSet.of(first, others);
        references.merge(id, expected, (previous, current) -> {
            previous.retainAll(current);
            if (previous.isEmpty())
                throw invalid("versionId");
            return previous;
        });
    }

    private static <T> void list(List<T> values, int max, String path) {
        if (values == null || values.size() > max || values.stream().anyMatch(Objects::isNull))
            throw invalid(path);
    }

    private static <T> Set<UUID> identities(List<T> values, Function<T, UUID> key, String path) {
        var unique = new HashSet<UUID>();
        for (T value : values) {
            UUID id = key.apply(value);
            if (id == null || !unique.add(id))
                throw invalid(path);
        }
        return unique;
    }

    private static void text(String value, int max, String path) {
        if (value == null || value.length() > max || value.indexOf('\0') >= 0)
            throw invalid(path);
    }

    private static void decimal(BigDecimal value, BigDecimal min, BigDecimal max, String path) {
        if (value == null || value.compareTo(min) < 0 || value.compareTo(max) > 0)
            throw invalid(path);
    }

    private static void integer(int value, int min, int max, String path) {
        if (value < min || value > max)
            throw invalid(path);
    }

    static ApiProblemException invalid(String path) {
        return new ApiProblemException(HttpStatus.BAD_REQUEST, "COMIC_DRAMA_INVALID",
                ApiMessage.of("api.comic-drama.invalid-title"), ApiMessage.of("api.comic-drama.invalid-detail", path),
                false);
    }
}
