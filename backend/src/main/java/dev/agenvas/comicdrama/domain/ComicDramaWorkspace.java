package dev.agenvas.comicdrama.domain;

import com.fasterxml.jackson.annotation.JsonInclude;
import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;
import java.util.Objects;
import java.util.UUID;
import tools.jackson.core.JsonParser;
import tools.jackson.core.JsonToken;
import tools.jackson.databind.DeserializationContext;
import tools.jackson.databind.ValueDeserializer;
import tools.jackson.databind.annotation.JsonDeserialize;

/** Current project work or the exact document as it existed at one saved revision. */
public record ComicDramaWorkspace(long version, Document document) {
    public static ComicDramaWorkspace empty() {
        return new ComicDramaWorkspace(0, new Document("", "", List.of(), List.of(), List.of()));
    }

    public record Document(String style, String narrationVoice, List<Chapter> chapters,
            List<Episode> episodes, List<Reference> references, String narrativePreference,
            @JsonInclude(JsonInclude.Include.NON_EMPTY) List<Budget> budgets,
            @JsonInclude(JsonInclude.Include.NON_EMPTY) String continuity) {
        public Document {
            narrativePreference = Objects.requireNonNullElse(narrativePreference, "");
            budgets = Objects.requireNonNullElse(budgets, List.of());
            continuity = Objects.requireNonNullElse(continuity, "");
        }

        public Document(String style, String narrationVoice, List<Chapter> chapters,
                List<Episode> episodes, List<Reference> references, String narrativePreference, List<Budget> budgets) {
            this(style, narrationVoice, chapters, episodes, references, narrativePreference, budgets, "");
        }

        public Document(String style, String narrationVoice, List<Chapter> chapters,
                List<Episode> episodes, List<Reference> references, String narrativePreference) {
            this(style, narrationVoice, chapters, episodes, references, narrativePreference, List.of());
        }

        public Document(String style, String narrationVoice, List<Chapter> chapters,
                List<Episode> episodes, List<Reference> references) {
            this(style, narrationVoice, chapters, episodes, references, "");
        }

        public Document withContinuity(String guide) {
            return new Document(style, narrationVoice, chapters, episodes, references, narrativePreference, budgets,
                    guide);
        }

        public Document withChapters(List<Chapter> chapters) {
            return new Document(style, narrationVoice, chapters, episodes, references, narrativePreference, budgets,
                    continuity);
        }

        public Document withEpisodes(List<Episode> episodes) {
            return new Document(style, narrationVoice, chapters, episodes, references, narrativePreference, budgets,
                    continuity);
        }
    }

    /** The server assigns the positive version; display order is independent of chapter identity. */
    public record Chapter(UUID id, long version, String title, String text, UUID sourceVersionId) {
        public Chapter withVersion(long version) {
            return new Chapter(id, version, title, text, sourceVersionId);
        }

        public boolean sameContent(Chapter other) {
            return other != null && Objects.equals(title, other.title) && Objects.equals(text, other.text)
                    && Objects.equals(sourceVersionId, other.sourceVersionId);
        }
    }

    /** Half-open range in UTF-16 offsets, within the identified immutable chapter version. */
    public record Source(UUID chapterId, long chapterVersion, int start, int end) {
    }

    /** A missing episodeId applies to the series. Amounts use decimal strings like the usage ledger. */
    public record Budget(UUID episodeId, String currency, String amount) {
    }

    public enum ReviewKind {
        KEYFRAME, VIDEO
    }

    public enum Decision {
        ADOPTED, REJECTED, REWORK
    }

    /** Editorial history, never an approval for a paid generation. */
    public record Review(UUID id, UUID shotId, ReviewKind kind, UUID versionId, Decision decision,
            String reason, Instant createdAt) {
    }

    public record Episode(UUID id, String title, String outline, String handoff, BigDecimal targetSeconds,
            List<Source> sources, List<Scene> scenes, List<Shot> shots, Edit edit,
            @JsonInclude(JsonInclude.Include.NON_EMPTY) List<Review> reviews) {
        public Episode {
            reviews = Objects.requireNonNullElse(reviews, List.of());
        }

        public Episode(UUID id, String title, String outline, String handoff, BigDecimal targetSeconds,
                List<Source> sources, List<Scene> scenes, List<Shot> shots, Edit edit) {
            this(id, title, outline, handoff, targetSeconds, sources, scenes, shots, edit, List.of());
        }

        public Episode withSources(List<Source> sources) {
            return new Episode(id, title, outline, handoff, targetSeconds, sources, scenes, shots, edit, reviews);
        }
    }

    /** Optional screenplay order. Omit empty metadata so existing sample command fingerprints stay valid. */
    public record Scene(UUID id, String title, String location, String time, String action, List<Line> lines,
            @JsonInclude(JsonInclude.Include.NON_EMPTY) @JsonDeserialize(contentUsing = ActionRowCount.class) List<Integer> actionRowsBeforeLines,
            @JsonInclude(JsonInclude.Include.NON_EMPTY) String weather) {
        public Scene {
            actionRowsBeforeLines = Objects.requireNonNullElse(actionRowsBeforeLines, List.of());
            weather = Objects.requireNonNullElse(weather, "");
        }

        public Scene(UUID id, String title, String location, String time, String action, List<Line> lines,
                List<Integer> actionRowsBeforeLines) {
            this(id, title, location, time, action, lines, actionRowsBeforeLines, "");
        }

        public Scene(UUID id, String title, String location, String time, String action, List<Line> lines) {
            this(id, title, location, time, action, lines, List.of());
        }
    }

    /** Jackson normally truncates fractions and accepts numeric strings. Both would silently move dialogue. */
    static final class ActionRowCount extends ValueDeserializer<Integer> {
        @Override
        public Integer deserialize(JsonParser parser, DeserializationContext context) {
            if (!parser.hasToken(JsonToken.VALUE_NUMBER_INT))
                return context.reportInputMismatch(Integer.class, "Expected an integer action row count");
            return parser.getIntValue();
        }
    }

    public enum LineKind {
        DIALOGUE, NARRATION
    }

    /** An optional performance direction, never a provider speaker ID or authorization. */
    public enum VoiceTone {
        FEMININE_BRIGHT, FEMININE_WARM, MASCULINE_CLEAR, MASCULINE_DEEP
    }

    public record Line(UUID id, String text, String speaker, String voice, LineKind kind, UUID audioVersionId,
            String audioBasis, @JsonInclude(JsonInclude.Include.NON_NULL) VoiceTone voiceTone) {
        public Line(UUID id, String text, String speaker, String voice, LineKind kind, UUID audioVersionId,
                String audioBasis) {
            this(id, text, speaker, voice, kind, audioVersionId, audioBasis, null);
        }

        public Line withTake(String assignedVoice, UUID version, String basis) {
            return new Line(id, text, speaker, assignedVoice, kind, version, basis, voiceTone);
        }
    }

    public record Shot(UUID id, UUID sceneId, String title, String description, String framing, int durationMs,
            List<UUID> lineIds, UUID imageVersionId, UUID videoVersionId, List<UUID> referenceVersionIds,
            String appearanceBasis, UUID sourceVersionId, String videoDialogueBasis, String videoAppearanceBasis,
            List<CharacterLook> characterLooks, String generatedVideoDialogueBasis) {
        public Shot {
            characterLooks = Objects.requireNonNullElse(characterLooks, List.of());
        }

        /** Keep the previous take available for comparison. Its original approval fingerprint
         * lets the producer request a new quote only if the visible directions changed. */
        public Shot withDirection(String nextTitle, String nextDescription, String nextFraming) {
            return new Shot(id, sceneId, nextTitle, nextDescription, nextFraming, durationMs,
                    lineIds, imageVersionId, videoVersionId, referenceVersionIds,
                    appearanceBasis, sourceVersionId, videoDialogueBasis, videoAppearanceBasis,
                    characterLooks, generatedVideoDialogueBasis);
        }

        public Shot(UUID id, UUID sceneId, String title, String description, String framing, int durationMs,
                List<UUID> lineIds, UUID imageVersionId, UUID videoVersionId, List<UUID> referenceVersionIds,
                String appearanceBasis, UUID sourceVersionId, String videoDialogueBasis, String videoAppearanceBasis,
                List<CharacterLook> characterLooks) {
            this(id, sceneId, title, description, framing, durationMs, lineIds, imageVersionId, videoVersionId,
                    referenceVersionIds, appearanceBasis, sourceVersionId, videoDialogueBasis, videoAppearanceBasis,
                    characterLooks, null);
        }

        public Shot(UUID id, UUID sceneId, String title, String description, String framing, int durationMs,
                List<UUID> lineIds, UUID imageVersionId, UUID videoVersionId, List<UUID> referenceVersionIds,
                String appearanceBasis, UUID sourceVersionId, String videoDialogueBasis, String videoAppearanceBasis) {
            this(id, sceneId, title, description, framing, durationMs, lineIds, imageVersionId, videoVersionId,
                    referenceVersionIds, appearanceBasis, sourceVersionId, videoDialogueBasis, videoAppearanceBasis,
                    List.of());
        }

        public Shot(UUID id, UUID sceneId, String title, String description, String framing, int durationMs,
                List<UUID> lineIds, UUID imageVersionId, UUID videoVersionId, List<UUID> referenceVersionIds,
                String appearanceBasis, UUID sourceVersionId, String videoDialogueBasis) {
            this(id, sceneId, title, description, framing, durationMs, lineIds, imageVersionId, videoVersionId,
                    referenceVersionIds, appearanceBasis, sourceVersionId, videoDialogueBasis, null);
        }

        public Shot(UUID id, UUID sceneId, String title, String description, String framing, int durationMs,
                List<UUID> lineIds, UUID imageVersionId, UUID videoVersionId, List<UUID> referenceVersionIds,
                String appearanceBasis) {
            this(id, sceneId, title, description, framing, durationMs, lineIds, imageVersionId, videoVersionId,
                    referenceVersionIds, appearanceBasis, null, null, null);
        }
    }

    /** A shot keeps the exact project character revision from which it chose a look. */
    public record CharacterLook(UUID characterId, long characterVersion, UUID lookId) {
    }

    public enum VisualKind {
        IMAGE, VIDEO
    }

    /** durationMs measures the selected source interval. Playback is quantized once, at 30 fps. */
    public record Clip(UUID shotId, VisualKind kind, UUID versionId, int startMs, int durationMs, boolean keepAudio,
            @JsonInclude(JsonInclude.Include.NON_NULL) Double speed) {
        public Clip(UUID shotId, VisualKind kind, UUID versionId, int startMs, int durationMs, boolean keepAudio) {
            this(shotId, kind, versionId, startMs, durationMs, keepAudio, null);
        }

        public double rate() {
            return speed == null ? 1 : speed;
        }

        public int frames() {
            return (int) Math.floor(durationMs * 30.0 / (1000 * rate()));
        }
    }

    public record Caption(UUID id, String text, int startMs, int endMs) {
    }

    public record Edit(List<Clip> clips, UUID musicVersionId, BigDecimal musicVolume, List<Caption> captions,
            @JsonInclude(JsonInclude.Include.NON_DEFAULT) Boolean smartMix) {
        public Edit {
            smartMix = Boolean.TRUE.equals(smartMix);
        }

        /** A user-supplied cue may have an intentional ending. Only the automatic score opts in by default. */
        public Edit(List<Clip> clips, UUID musicVersionId, BigDecimal musicVolume, List<Caption> captions) {
            this(clips, musicVersionId, musicVolume, captions, false);
        }
    }

    public enum ReferenceKind {
        SCENE, PROP
    }

    /** Names and notes help plan new shots. Existing shots continue to pin their original media. */
    public record Reference(UUID id, String title, ReferenceKind kind, UUID versionId, String description,
            List<String> aliases) {
        public Reference {
            description = Objects.requireNonNullElse(description, "");
            aliases = Objects.requireNonNullElse(aliases, List.of());
        }
    }

    public record Revision(long version, Instant createdAt) {
    }
}
