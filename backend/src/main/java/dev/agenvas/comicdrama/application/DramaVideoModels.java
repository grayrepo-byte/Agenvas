package dev.agenvas.comicdrama.application;

import dev.agenvas.artifact.domain.MediaDraft.VideoInputMode;
import dev.agenvas.provider.application.MediaCapabilityService;
import dev.agenvas.provider.domain.AutoDlWorkflows;
import dev.agenvas.provider.domain.ComfyUiWorkflowDefinition;
import dev.agenvas.provider.domain.KlingModels;
import dev.agenvas.provider.domain.MediaAdapterRegistry;
import dev.agenvas.provider.domain.MediaCapabilityBinding;
import dev.agenvas.provider.domain.RunningHubDefinition;
import dev.agenvas.provider.domain.RunningHubDefinition.FieldType;
import dev.agenvas.provider.domain.RunningHubDefinition.Source;
import dev.agenvas.task.domain.Task;
import java.util.HashMap;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.node.ObjectNode;

/** The series planner only sees published, enabled generation models. It cannot inspect private
 * workflow graphs. A declared TEXT mode alone does not prove a workflow accepts a script. */
@Service
public class DramaVideoModels {
    private static final Set<String> RATIO_KEYS = Set.of("aspectRatio", "aspect_ratio", "ratio");
    private final MediaCapabilityService capabilities;

    public DramaVideoModels(MediaCapabilityService capabilities) {
        this.capabilities = capabilities;
    }

    public enum Limitation {
        NO_PROMPT, VIDEO_REQUIRED, MULTIPLE_REFERENCES, PARAMETER_REQUIRED
    }

    public record Model(UUID id, String name, String connection, String adapterId, int version, boolean preferred,
            boolean mock, int minimumSeconds, int maximumSeconds, boolean timed, boolean textToVideo,
            int requiredImages, int requiredAudio, int referenceImages, Limitation limitation,
            DramaVideoTake.Audio nativeAudio, List<Integer> shotDurations) {
    }

    record Profile(int images, int audio, boolean timed, boolean text, int referenceImages, Limitation limitation) {
        static Profile fixed(MediaAdapterRegistry.Declaration policy) {
            var modes = policy.supportedVideoInputModes();
            boolean text = modes.contains(VideoInputMode.TEXT.name());
            return new Profile(text ? 0 : 1, 0, true, text,
                    modes.contains(VideoInputMode.GENERAL_REFERENCE.name()) ? policy.maxReferenceImages() : 0, null);
        }
    }

    @Transactional(readOnly = true)
    public List<Model> catalog(String ratio) {
        if (!Set.of("16:9", "9:16").contains(ratio))
            throw ComicDramaValidation.invalid("aspectRatio");
        UUID preferred = capabilities.defaultCapabilityId(Task.Kind.VIDEO_GENERATION);
        return capabilities.publishedCandidates().stream().filter(c -> c.kind() == Task.Kind.VIDEO_GENERATION)
                .map(c -> {
                    var binding = c.binding();
                    var profile = profile(capabilities, binding, ratio);
                    var take = DramaVideoTake.forModel(binding.adapterId(), capabilities.klingProfile(binding));
                    return new Model(binding.capabilityId(), c.capabilityName(), c.connectionName(),
                            binding.adapterId(),
                            binding.capabilityVersion(), binding.capabilityId().equals(preferred),
                            binding.adapterId().startsWith("MOCK_"), c.minimumSeconds(), c.maximumSeconds(),
                            profile.timed(), profile.text(), profile.images(), profile.audio(),
                            profile.referenceImages(),
                            profile.limitation(), take.audio(), take.seconds());
                }).toList();
    }

    static Profile profile(MediaCapabilityService media, MediaCapabilityBinding binding, String ratio) {
        var policy = media.inputPolicy(binding);
        if (AutoDlWorkflows.ADAPTER_ID.equals(binding.adapterId())) {
            var flow = AutoDlWorkflows.require(media.settings(binding));
            return new Profile(flow.minimumImages(), flow.minimumAudios(), true,
                    flow.minimumImages() == 0 && flow.minimumAudios() == 0
                            && VideoInputMode.TEXT.name().equals(flow.mode()),
                    policy.maxReferenceImages(),
                    flow.minimumImages() > 1 || flow.minimumAudios() > 1 ? Limitation.MULTIPLE_REFERENCES : null);
        }
        var hub = media.runningHubDefinition(binding);
        var comfy = media.comfyWorkflowDefinition(binding);
        var nativeModel = media.nativeProfile(binding);
        var kling = media.klingProfile(binding);
        if (hub != null || comfy != null) {
            var fields = hub != null ? hub.fields() : comfy.inputs();
            return declared(policy,
                    fields.stream().map(f -> new Field(f.key(), f.type(), f.required(), f.effectiveSource(),
                            effectiveDefault(f.key(), f.fieldName(), f.options(), f.defaultValue(), ratio),
                            f.enabledWhen())).toList(),
                    comfy);
        }
        if (nativeModel != null)
            return declared(policy, nativeModel.inputs().stream().map(f -> new Field(f.key(), f.type(), f.required(),
                    f.effectiveSource(), effectiveDefault(f.key(), null, f.options(), f.defaultValue(), ratio),
                    f.enabledWhen())).toList(), null);
        if (kling != null)
            return declared(policy,
                    KlingModels.inputs(kling).stream().map(f -> new Field(f.key(), f.type(), f.required(),
                            f.effectiveSource(), effectiveDefault(f.key(), null, f.options(), f.defaultValue(), ratio),
                            f.enabledWhen())).toList(),
                    null);
        return Profile.fixed(policy);
    }

    record Field(String key, FieldType type, boolean required, Source source, JsonNode value,
            RunningHubDefinition.Condition when) {
        boolean requiredNow() {
            return required && (value == null || value.isNull() || value.isTextual() && value.asText().isBlank());
        }
    }

    static Profile declared(MediaAdapterRegistry.Declaration policy, List<Field> fields,
            ComfyUiWorkflowDefinition comfy) {
        // Resolve conditional slots exactly like the published input contract. An inactive
        // upload must neither cause an extra generation nor count as a usable reference.
        var defaults = new HashMap<String, JsonNode>();
        for (var field : fields)
            if (field.value() != null && !field.value().isNull())
                defaults.put(field.key(), field.value());
        var active = fields.stream().filter(field -> field.when() == null ||
                RunningHubDefinition.scalarEquals(defaults.get(field.when().field()), field.when().value())).toList();
        boolean prompt = comfy != null
                ? comfy.maps(ComfyUiWorkflowDefinition.Source.PROMPT)
                : active.stream().anyMatch(f -> f.source() == Source.PROMPT);
        boolean timed = comfy != null || active.stream().anyMatch(f -> f.source() == Source.DURATION_SECONDS);
        var required = active.stream().filter(Field::requiredNow).filter(f -> f.source() == Source.PARAMETER).toList();
        int images = (int) required.stream().filter(f -> f.type() == FieldType.IMAGE).count();
        int audio = (int) required.stream().filter(f -> f.type() == FieldType.AUDIO).count();
        Limitation issue = null;
        if (!prompt)
            issue = Limitation.NO_PROMPT;
        else if (required.stream().anyMatch(f -> f.type() == FieldType.VIDEO))
            issue = Limitation.VIDEO_REQUIRED;
        else if (images > 1 || audio > 1)
            issue = Limitation.MULTIPLE_REFERENCES;
        else if (required.size() > images + audio)
            issue = Limitation.PARAMETER_REQUIRED;
        boolean text = issue == null && images == 0 && audio == 0
                && policy.supportedVideoInputModes().contains(VideoInputMode.TEXT.name());
        int references = (int) active.stream().filter(f -> f.type() == FieldType.IMAGE).count();
        return new Profile(images, audio, timed, text, Math.min(references, policy.maxReferenceImages()), issue);
    }

    /** Use the exact published value, including a workflow-specific display suffix. Never guess
     * mutable node IDs, fill an arbitrary numeric input, or rewrite a user's explicit choice. */
    static JsonNode effectiveDefault(String key, String fieldName, List<RunningHubDefinition.Option> options,
            JsonNode fallback, String ratio) {
        return RATIO_KEYS.contains(key) || fieldName != null && RATIO_KEYS.contains(fieldName)
                ? ratioValue(options, ratio, fallback)
                : fallback;
    }

    private static JsonNode ratioValue(List<RunningHubDefinition.Option> options, String ratio, JsonNode fallback) {
        if (options == null || options.isEmpty())
            return fallback;
        var matches = options.stream().map(RunningHubDefinition.Option::value)
                .filter(JsonNode::isTextual).filter(v -> ratio.equals(v.asText()) || v.asText().startsWith(ratio + " "))
                .toList();
        return matches.size() == 1 ? matches.getFirst() : fallback;
    }

    static void selectRatio(ObjectNode controls, String ratio, String key, List<RunningHubDefinition.Option> options) {
        if (controls.path(RunningHubDefinition.VALUES_PROPERTY).has(key))
            return;
        var match = ratioValue(options, ratio, null);
        if (match != null)
            controls.withObject(RunningHubDefinition.VALUES_PROPERTY).set(key, match);
    }

    static void frame(MediaCapabilityService media, MediaCapabilityBinding binding, String ratio, ObjectNode controls) {
        var hub = media.runningHubDefinition(binding);
        if (hub != null)
            hub.fields().stream().filter(f -> f.type() == FieldType.SELECT && f.effectiveSource() == Source.PARAMETER)
                    .filter(f -> RATIO_KEYS.contains(f.key())
                            || f.fieldName() != null && RATIO_KEYS.contains(f.fieldName()))
                    .forEach(f -> selectRatio(controls, ratio, f.key(), f.options()));
        var nativeProfile = media.nativeProfile(binding);
        if (nativeProfile != null)
            nativeProfile.inputs().stream().filter(f -> RATIO_KEYS.contains(f.key()))
                    .forEach(f -> selectRatio(controls, ratio, f.key(), f.options()));
        var kling = media.klingProfile(binding);
        if (kling != null)
            KlingModels.inputs(kling).stream().filter(f -> RATIO_KEYS.contains(f.key()))
                    .forEach(f -> selectRatio(controls, ratio, f.key(), f.options()));
    }
}
