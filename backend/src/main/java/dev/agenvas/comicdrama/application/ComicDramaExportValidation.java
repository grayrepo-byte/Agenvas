package dev.agenvas.comicdrama.application;

import static dev.agenvas.comicdrama.application.ComicDramaValidation.invalid;

import dev.agenvas.comicdrama.domain.ComicDramaWorkspace;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Caption;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Clip;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Episode;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Line;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.LineKind;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Shot;
import dev.agenvas.task.application.VideoCompositionService.DialogueCaption;
import dev.agenvas.task.application.VideoCompositionService.DialogueCaptions;
import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import java.util.function.Function;
import java.util.regex.Pattern;
import java.util.stream.Collectors;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.node.ObjectNode;

/** Prevents an export request from substituting inputs outside the confirmed episode edit. */
final class ComicDramaExportValidation {
    private static final Pattern SRT_CUE_BREAK = Pattern.compile("\n[ \\t]*\n");

    private ComicDramaExportValidation() {
    }

    record Verified(ObjectNode composition, DialogueCaptions dialogueCaptions) {
    }

    static Verified verify(Episode episode, String narrationVoice, String style, JsonNode composition,
            boolean burnCaptions, ObjectMapper mapper) {
        if (!(composition instanceof ObjectNode submitted))
            throw invalid("edit.clips");
        if (submitted.has("subtitles"))
            throw invalid("edit.captions");
        ObjectNode confirmed = submitted.deepCopy();
        var edit = episode.edit();
        var requested = confirmed.path("shots");
        if (edit == null || edit.clips().isEmpty() || !requested.isArray() || requested.size() != edit.clips().size()
                || edit.clips().size() != episode.shots().size()
                || !"MUTE".equals(composition.path("originalAudioMode").asText("MUTE")))
            throw invalid("edit.clips");
        var shots = episode.shots().stream().collect(Collectors.toMap(Shot::id, Function.identity()));
        var lines = episode.scenes().stream().flatMap(scene -> scene.lines().stream())
                .collect(Collectors.toMap(Line::id, Function.identity()));
        var borrowed = new HashSet<UUID>();
        var seen = new HashSet<UUID>();
        var automatic = new ArrayList<DialogueCaption>();
        var automaticallyTimed = new HashSet<UUID>();
        var authoredCaptions = edit.captions().stream()
                .collect(Collectors.toMap(Caption::id, Caption::text));
        for (int index = 0; index < requested.size(); index++) {
            Clip clip = edit.clips().get(index);
            Shot source = shots.get(clip.shotId());
            JsonNode target = requested.get(index);
            if (source == null || !seen.add(clip.shotId()) || !(target instanceof ObjectNode settings))
                throw invalid("edit.clips");
            verifyVisual(source, clip, settings, episode, style, mapper);
            if (clip.kind() == ComicDramaWorkspace.VisualKind.VIDEO)
                verifyVideoDialogue(source, clip.keepAudio(), lines, mapper);
            var dialogue = dialogue(source, lines, borrowed, narrationVoice, mapper);
            if (dialogue.requiresOriginalAudio() && !clip.keepAudio())
                throw invalid("edit.dialogue");
            // A client can request analysis for previews, but cannot suppress the requirement on export.
            settings.remove("requireOriginalAudio");
            if (dialogue.requiresOriginalAudio())
                settings.put("requireOriginalAudio", true);
            // Only the confirmed timeline can carry its deduplicated dialogue across cuts.
            settings.put("allowDialogueCarry", true);
            verifyVoices(dialogue.voices(), settings.path("lines"));
            for (int position = 0; position < dialogue.voices().size(); position++) {
                var line = dialogue.voices().get(position);
                String override = authoredCaptions.get(line.id());
                automatic.add(new DialogueCaption(index, position,
                        srtText(override == null || override.isEmpty() ? line.text() : override)));
                automaticallyTimed.add(line.id());
            }
        }
        if (lines.values().stream().anyMatch(line -> !line.text().isBlank() && !borrowed.contains(line.id())))
            throw invalid("edit.dialogue");
        verifyMusic(edit, confirmed.path("music"));
        var manual = confirmed.putArray("subtitles");
        for (Caption caption : edit.captions()) {
            if (!automaticallyTimed.contains(caption.id()))
                manual.addObject().put("text", srtText(caption.text())).put("startMs", caption.startMs())
                        .put("endMs", caption.endMs());
        }
        return new Verified(confirmed, new DialogueCaptions(burnCaptions, automatic));
    }

    private static String srtText(String text) {
        if (SRT_CUE_BREAK.matcher(text).find())
            throw invalid("edit.captions");
        return text;
    }

    private static void verifyVisual(Shot source, Clip clip, JsonNode target, Episode episode, String style,
            ObjectMapper mapper) {
        boolean still = clip.kind() == ComicDramaWorkspace.VisualKind.IMAGE;
        UUID selection = still ? source.imageVersionId() : source.videoVersionId();
        if (!clip.versionId().equals(selection)
                || !ComicDramaAppearance.matches(source, episode, style, clip.kind(), mapper))
            throw invalid("edit.visualReview");
        if (!clip.versionId().toString().equals(target.path(still ? "imageVersionId" : "videoVersionId").asText())
                || clip.startMs() != target.path("sourceStartMs").asInt(0)
                || clip.durationMs() != target.path("durationMs").asInt(-1)
                || clip.keepAudio() != target.path("keepAudio").asBoolean(false)
                || target.path("speed").asDouble(1) != 1 || target.path("fadeMs").asInt(0) != 0)
            throw invalid("edit.clips");
    }

    private record Dialogue(List<Line> voices, boolean requiresOriginalAudio) {
    }

    private static Dialogue dialogue(Shot shot, Map<UUID, Line> lines, Set<UUID> borrowed,
            String narrationVoice, ObjectMapper mapper) {
        var voices = new ArrayList<Line>();
        boolean requiresOriginalAudio = false;
        for (UUID id : shot.lineIds()) {
            if (!borrowed.add(id))
                continue;
            Line line = lines.get(id);
            if (line == null || line.text().isBlank())
                continue;
            String voice = !line.voice().isEmpty()
                    ? line.voice()
                    : line.kind() == LineKind.NARRATION ? narrationVoice : "";
            String basis = mapper.writeValueAsString(List.of(line.kind(), line.speaker(), line.text(), voice));
            if (line.audioVersionId() != null && basis.equals(line.audioBasis()))
                voices.add(line);
            else
                requiresOriginalAudio = true;
        }
        return new Dialogue(voices, requiresOriginalAudio);
    }

    private static void verifyVideoDialogue(Shot shot, boolean keepAudio, Map<UUID, Line> lines, ObjectMapper mapper) {
        if (!keepAudio && shot.generatedVideoDialogueBasis() == null)
            return;
        var snapshot = shot.lineIds().stream().map(lines::get).filter(Objects::nonNull)
                .map(line -> List.<Object>of(line.id(), line.kind(), line.speaker(), line.text())).toList();
        var current = mapper.writeValueAsString(snapshot);
        if (shot.generatedVideoDialogueBasis() != null && !current.equals(shot.generatedVideoDialogueBasis()))
            throw invalid("edit.videoDialogueReview");
        if (keepAudio && !current.equals(shot.videoDialogueBasis()))
            throw invalid("edit.nativeDialogueReview");
    }

    private static void verifyVoices(List<Line> voices, JsonNode requested) {
        if (!requested.isArray() || requested.size() != voices.size())
            throw invalid("edit.dialogue");
        for (int index = 0; index < voices.size(); index++) {
            JsonNode choice = requested.get(index);
            if (!voices.get(index).audioVersionId().toString().equals(choice.path("audioVersionId").asText())
                    || choice.has("startMs"))
                throw invalid("edit.dialogue");
        }
    }

    private static void verifyMusic(ComicDramaWorkspace.Edit edit, JsonNode music) {
        UUID version = edit.musicVersionId();
        if (!Objects.equals(version == null ? null : version.toString(), music.path("audioVersionId").asText(null)))
            throw invalid("edit.musicVersionId");
        if (version != null && (music.path("sourceStartMs").asInt(0) != 0
                || edit.musicVolume().compareTo(music.has("volume")
                        ? music.path("volume").decimalValue()
                        : new BigDecimal("0.2")) != 0))
            throw invalid("edit.musicVolume");
    }
}
