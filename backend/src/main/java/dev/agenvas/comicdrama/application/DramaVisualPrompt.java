package dev.agenvas.comicdrama.application;

import static dev.agenvas.comicdrama.application.DramaSourceBudget.sample;

import dev.agenvas.artifact.application.MediaDraftService;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Document;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Episode;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Line;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.LineKind;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Shot;
import dev.agenvas.provider.application.MediaCapabilityService;
import dev.agenvas.provider.domain.AutoDlWorkflows;
import dev.agenvas.provider.domain.KlingModels;
import dev.agenvas.provider.domain.MediaAdapterRegistry;
import dev.agenvas.provider.domain.MediaCapabilityBinding;
import dev.agenvas.provider.domain.RunningHubDefinition.Source;
import java.util.ArrayList;
import java.util.List;
import java.util.Objects;
import java.util.function.Function;
import java.util.stream.Collectors;
import java.util.stream.Stream;

/** A long scene can be larger than the entire input of a video workflow. Spend its declared
 * budget on this take, never losing exact requested speech to a neighbouring action or guide. */
final class DramaVisualPrompt {
    private DramaVisualPrompt() {
    }

    static int limit(MediaCapabilityService media, MediaCapabilityBinding binding) {
        if (AutoDlWorkflows.ADAPTER_ID.equals(binding.adapterId()))
            return AutoDlWorkflows.require(media.settings(binding)).promptLimit();
        int max = MediaDraftService.MAX_PROMPT_LENGTH;
        var hub = media.runningHubDefinition(binding);
        if (hub != null)
            return tightest(
                    hub.fields().stream().filter(f -> f.effectiveSource() == Source.PROMPT).map(f -> f.maxLength()),
                    max);
        if (media.comfyWorkflowDefinition(binding) != null)
            return Math.min(max, MediaAdapterRegistry.COMFY_MAX_PROMPT_LENGTH);
        var nativeProfile = media.nativeProfile(binding);
        if (nativeProfile != null)
            return tightest(nativeProfile.inputs().stream().filter(f -> f.effectiveSource() == Source.PROMPT)
                    .map(f -> f.maxLength()), max);
        var kling = media.klingProfile(binding);
        if (kling != null)
            return tightest(KlingModels.inputs(kling).stream().filter(f -> f.effectiveSource() == Source.PROMPT)
                    .map(f -> f.maxLength()), max);
        return max;
    }

    private static int tightest(Stream<Integer> limits, int bound) {
        return limits.filter(Objects::nonNull).filter(value -> value > 0).reduce(bound, Math::min);
    }

    static String compose(Document document, Episode episode, Shot shot,
            List<ComicDramaCharacterLooks.PinnedLook> looks,
            boolean video, String ratio, boolean original, int limit) {
        var scene = episode.scenes().stream().filter(entry -> entry.id().equals(shot.sceneId())).findFirst()
                .orElse(null);
        String setting = scene == null ? "" : join(scene.title(), scene.location(), scene.time(), scene.weather());
        String action = scene == null ? "" : scene.action();
        var lines = episode.scenes().stream().flatMap(item -> item.lines().stream())
                .collect(Collectors.toMap(Line::id, Function.identity()));
        var speech = video
                ? shot.lineIds().stream().map(lines::get).filter(Objects::nonNull)
                        .filter(line -> !line.text().isBlank()).toList()
                : List.<Line>of();
        String performance = speech.stream().map(line -> {
            String role = line.kind() == LineKind.NARRATION ? "Voice-over" : line.speaker();
            return role.isBlank() ? line.text() : role + " · " + line.text();
        }).collect(Collectors.joining("\n"));
        boolean spoken = speech.stream().anyMatch(line -> line.kind() == LineKind.DIALOGUE);
        String audio = performance.isBlank()
                ? "No speech."
                : (original
                        ? "Record the exact lines in their original language with location sound."
                        : "Speech is mixed separately. Follow the dialogue timing.")
                        + (spoken ? " Match visible speakers' lips and gestures." : "Voice-over stays off screen.");
        String direction = video
                ? "One continuous " + ratio + " cinematic video take. Start in motion. "
                        + "Show natural performance, motivated camera movement, consistent light and a cuttable ending. "
                        + "No frozen poses, montage, titles or subtitles. " + audio
                : "Opening frame for a " + ratio + " video. Stage the subject immediately before the described action.";
        String cast = looks.stream().flatMap(look -> look.description().stream()).filter(s -> !s.isBlank())
                .distinct().collect(Collectors.joining("\n"));
        String guide = document.continuity().isBlank()
                ? ""
                : "Continuity for visible subjects only. "
                        + "Do not introduce off-screen characters or props.\n" + document.continuity();
        // Keep a full scene in the screenplay. A take receives only enough surrounding action
        // to orient the performers, with explicit framing and acting directions taking priority.
        String surroundings = action.isBlank() || action.equals(shot.description())
                ? ""
                : "Scene context only\n" + sample(action, 1200);
        String full = join(direction, document.style(), shot.title(), shot.description(), shot.framing(), setting,
                cast, guide, surroundings, performance);
        if (full.length() <= limit)
            return full;

        String essential = video
                ? (ratio + " continuous moving shot. No text."
                        + (original && !performance.isBlank() ? " Record exact speech." : ""))
                : ratio + " opening frame.";
        String verbatim = original ? performance : "";
        int remaining = limit - essential.length() - verbatim.length() - 2;
        if (remaining < 80) {
            essential = video ? ratio + " motion." + (verbatim.isBlank() ? "" : " Exact speech.") : ratio + " frame.";
            remaining = limit - essential.length() - verbatim.length() - 2;
        }
        if (remaining < Math.min(24, shot.description().length() + shot.title().length()))
            throw ComicDramaOperations.conflict(original && !verbatim.isBlank()
                    ? "DRAMA_VIDEO_SPEECH_LIMIT"
                    : "DRAMA_VIDEO_PROMPT_LIMIT");
        // Weighted allocation redistributes any unused space. Long visual context may be
        // abbreviated. A separate TTS request always retains its own unabridged script.
        var fields = List.of(new Field(join(shot.description(), shot.title()), 44),
                new Field(shot.framing(), 8), new Field(document.style(), 6),
                new Field(setting, 6), new Field(cast, 12), new Field(guide, 12),
                new Field(original ? "" : performance, 10), new Field(surroundings, 2));
        var compact = fit(fields, remaining);
        return join(essential, compact, verbatim);
    }

    private record Field(String text, int weight) {
    }

    private static String fit(List<Field> fields, int limit) {
        var parts = fields.stream().filter(field -> !field.text().isBlank()).toList();
        int[] sizes = new int[parts.size()];
        int remaining = limit - Math.max(0, parts.size() - 1);
        int weight = parts.stream().mapToInt(Field::weight).sum();
        while (remaining > 0 && weight > 0) {
            int budget = remaining, sum = weight;
            for (int i = 0; i < parts.size() && remaining > 0; i++) {
                var field = parts.get(i);
                if (sizes[i] == field.text().length())
                    continue;
                int add = Math.min(remaining, Math.max(1, budget * field.weight() / sum));
                add = Math.min(add, field.text().length() - sizes[i]);
                sizes[i] += add;
                remaining -= add;
                if (sizes[i] == field.text().length())
                    weight -= field.weight();
            }
        }
        var result = new ArrayList<String>();
        for (int i = 0; i < sizes.length; i++)
            if (sizes[i] > 0)
                result.add(sample(parts.get(i).text(), sizes[i]));
        return String.join("\n", result);
    }

    private static String join(String... parts) {
        return Stream.of(parts).filter(value -> value != null && !value.isBlank()).distinct()
                .collect(Collectors.joining("\n"));
    }
}
