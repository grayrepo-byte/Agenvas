package dev.agenvas.comicdrama.application;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import dev.agenvas.provider.domain.KlingModels;
import dev.agenvas.provider.domain.RunningHubDefinition;
import dev.agenvas.provider.domain.WanModels;
import dev.agenvas.shared.error.ApiProblemException;
import dev.agenvas.task.domain.Task;
import java.util.List;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.ObjectMapper;

class DramaVideoTakeTest {
    private final ObjectMapper mapper = new ObjectMapper();

    @Test
    void approvedSingleKlingTakesHaveAnExplicitSoundtrackAndNeverAskForSubshots() {
        for (var name : List.of("kling-3.0", "kling-3.0-omni", "kling-3.0-turbo", "kling-2.6", "kling-2.5-turbo",
                "kling-o1")) {
            var model = KlingModels.resolve(name, "GENERATE", Task.Kind.VIDEO_GENERATION);
            var take = DramaVideoTake.forModel(KlingModels.VIDEO_ADAPTER_ID, model);
            boolean old = name.equals("kling-2.6") || name.equals("kling-2.5-turbo") || name.equals("kling-o1");
            boolean nativeSound = List.of("kling-3.0", "kling-3.0-omni", "kling-2.6").contains(name);
            assertThat(take.cover(6)).isEqualTo(old ? 10 : 6);
            assertThat(take.cover(4)).isEqualTo(old ? 5 : 4);
            assertThat(take.audio() == DramaVideoTake.Audio.UNAVAILABLE).as(name).isEqualTo(!nativeSound);
            if (old)
                assertThatThrownBy(() -> take.cover(11)).isInstanceOf(ApiProblemException.class);
            for (boolean sound : List.of(true, false)) {
                var parameters = mapper.createObjectNode();
                take.direct(parameters, sound);
                var duration = take.cover(6);
                KlingModels.validateDraft(model, parameters, "Track the departing train.", duration, List.of(), true);
                var values = KlingModels.effectiveValues(model, parameters, "Track the departing train.", duration,
                        mapper);
                if (nativeSound)
                    assertThat(values.path("audio").asText()).isEqualTo(sound ? "native" : "off");
                if (sound && name.equals("kling-2.6"))
                    assertThat(values.path("resolution").asText()).isEqualTo("1080p");
                if (name.startsWith("kling-3"))
                    assertThat(values.path("multi_shot").asBoolean()).isFalse();
            }
        }
    }

    @Test
    void wanUsesABooleanSwitchWhileCustomWorkflowsKeepTheirPublishedControls() {
        var model = DramaVideoTake.forModel(WanModels.VIDEO_ADAPTER_ID, null);
        for (boolean sound : List.of(true, false)) {
            var parameters = mapper.createObjectNode();
            model.direct(parameters, sound);
            assertThat(parameters.path(RunningHubDefinition.VALUES_PROPERTY).path("audio").booleanValue())
                    .isEqualTo(sound);
        }
        var custom = DramaVideoTake.forModel("RUNNINGHUB_VIDEO", null);
        var parameters = mapper.createObjectNode();
        custom.direct(parameters, true);
        assertThat(parameters.isEmpty()).isTrue();
        assertThat(custom.cover(null)).isNull();
    }

    @Test
    void neverOverwritesAnExplicitPublishedSetting() {
        var profile = KlingModels.resolve("kling-3.0", "GENERATE", Task.Kind.VIDEO_GENERATION);
        var take = DramaVideoTake.forModel(KlingModels.VIDEO_ADAPTER_ID, profile);
        var parameters = mapper.createObjectNode();
        var values = parameters.putObject(RunningHubDefinition.VALUES_PROPERTY);
        values.put("audio", "off").put("multi_shot", true);
        take.direct(parameters, true);
        assertThat(values.path("audio").asText()).isEqualTo("off");
        assertThat(values.path("multi_shot").asBoolean()).isTrue();
    }
}
