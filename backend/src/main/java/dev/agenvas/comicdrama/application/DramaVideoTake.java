package dev.agenvas.comicdrama.application;

import static dev.agenvas.comicdrama.application.ComicDramaValidation.invalid;

import dev.agenvas.provider.domain.KlingModels;
import dev.agenvas.provider.domain.RunningHubDefinition;
import dev.agenvas.provider.domain.WanModels;
import java.util.List;
import tools.jackson.databind.node.ObjectNode;

/** Translate a directed shot into published model controls. A prompt alone cannot turn on an
 * audio track, and a 3–10 s envelope does not imply that every integer is a valid duration. */
public record DramaVideoTake(Audio audio, List<Integer> seconds, boolean singleShot, boolean wan) {
    public enum Audio {
        WORKFLOW, SELECTABLE, REQUIRES_1080P, UNAVAILABLE
    }

    static DramaVideoTake forModel(String adapter, KlingModels.Profile kling) {
        if (kling == null) {
            boolean wan = WanModels.VIDEO_ADAPTER_ID.equals(adapter);
            return new DramaVideoTake(wan ? Audio.SELECTABLE : Audio.WORKFLOW, List.of(), false, wan);
        }
        var fields = KlingModels.inputs(kling);
        boolean nativeChoice = fields.stream().filter(field -> "audio".equals(field.key()))
                .flatMap(field -> field.options().stream())
                .anyMatch(option -> "native".equals(option.value().asText()));
        var audio = !nativeChoice
                ? Audio.UNAVAILABLE
                : "kling-2.6".equals(kling.model()) ? Audio.REQUIRES_1080P : Audio.SELECTABLE;
        // Without a base or feature video, Kling O1 also accepts only these two durations.
        var lengths = "kling-o1".equals(kling.model())
                ? List.of(5, 10)
                : fields.stream()
                        .filter(field -> field.effectiveSource() == RunningHubDefinition.Source.DURATION_SECONDS
                                && field.type() == RunningHubDefinition.FieldType.SELECT)
                        .flatMap(field -> field.options().stream()).map(option -> option.value().asInt()).sorted()
                        .toList();
        return new DramaVideoTake(audio, lengths, fields.stream().anyMatch(field -> "multi_shot".equals(field.key())),
                false);
    }

    /** Request the shortest valid take covering the planned edit. Charge and approve that
     * exact duration, then trim the result locally. Manual overrides still use model validation. */
    Integer cover(Integer secondsWanted) {
        if (secondsWanted == null || seconds.isEmpty())
            return secondsWanted;
        return seconds.stream().filter(n -> n >= secondsWanted).findFirst()
                .orElseThrow(() -> invalid("shot.durationMs"));
    }

    void direct(ObjectNode parameters, boolean original) {
        if (audio == Audio.WORKFLOW)
            return;
        var values = parameters.withObject(RunningHubDefinition.VALUES_PROPERTY);
        if (singleShot && !values.has("multi_shot"))
            values.put("multi_shot", false);
        if (audio == Audio.UNAVAILABLE || values.has("audio"))
            return;
        if (wan) {
            values.put("audio", original);
            return;
        }
        values.put("audio", original ? "native" : "off");
        if (original && audio == Audio.REQUIRES_1080P && !values.has("resolution"))
            values.put("resolution", "1080p");
    }
}
