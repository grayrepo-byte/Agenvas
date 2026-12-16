package dev.agenvas.comicdrama.application;

import dev.agenvas.artifact.application.ArtifactService;
import dev.agenvas.artifact.application.MediaDraftService;
import dev.agenvas.artifact.domain.Artifact;
import dev.agenvas.artifact.domain.AudioGenerationParameters;
import dev.agenvas.artifact.domain.MediaDraft;
import dev.agenvas.artifact.domain.MediaDraft.InputRole;
import dev.agenvas.artifact.domain.MediaDraft.VideoInputMode;
import dev.agenvas.artifact.domain.VideoGenerationParameters;
import dev.agenvas.comicdrama.application.ComicDramaOperations.Kind;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Episode;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Line;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Shot;
import dev.agenvas.project.application.ProjectService;
import dev.agenvas.provider.application.MediaCapabilityService;
import dev.agenvas.provider.domain.AutoDlWorkflows;
import dev.agenvas.provider.domain.ComfyUiWorkflowDefinition;
import dev.agenvas.provider.domain.MediaAdapterRegistry;
import dev.agenvas.provider.domain.MediaCapabilityBinding;
import dev.agenvas.provider.domain.RunningHubDefinition;
import dev.agenvas.shared.error.ApiProblemException;
import dev.agenvas.shared.i18n.ApiMessage;
import dev.agenvas.task.application.DirectMediaTaskService;
import dev.agenvas.task.domain.Task;
import java.math.BigDecimal;
import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Objects;
import java.util.UUID;
import java.util.stream.Stream;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.node.ObjectNode;

/** Prepares the same editable, provider-validated draft for quoting and explicit media admission. */
@Service
public class ComicDramaMediaPreparation {
    private static final String DEFAULT_REFERENCE_COLOR = "#7C3AED";
    static final String ORIGINAL_AUDIO = "dramaOriginalAudio";
    private static final int REQUEST_PARAMETER_LIMIT = 40_000;

    public record Quote(String title, String prompt, UUID capabilityId, int capabilityVersion, int connectionVersion,
            List<UUID> inputVersionIds, Integer durationSeconds, BigDecimal estimatedCost, String currency,
            boolean priceUnknown) {
    }

    private record Prepared(Quote quote, Artifact.Kind kind, MediaCapabilityBinding binding, MediaDraft draft) {
    }

    private final ArtifactService artifacts;
    private final MediaDraftService drafts;
    private final MediaCapabilityService capabilities;
    private final DirectMediaTaskService tasks;
    private final ProjectService projects;
    private final ComicDramaCharacterLooks characterLooks;
    private final ObjectMapper mapper;

    public ComicDramaMediaPreparation(ArtifactService artifacts, MediaDraftService drafts,
            MediaCapabilityService capabilities, DirectMediaTaskService tasks, ProjectService projects,
            ComicDramaCharacterLooks characterLooks, ObjectMapper mapper) {
        this.artifacts = artifacts;
        this.drafts = drafts;
        this.capabilities = capabilities;
        this.tasks = tasks;
        this.projects = projects;
        this.characterLooks = characterLooks;
        this.mapper = mapper;
    }

    @Transactional(readOnly = true)
    public Quote prepare(UUID owner, UUID project, ComicDramaWorkspace snapshot, UUID episodeId, Kind kind,
            UUID targetId, UUID capabilityId, int expectedCapabilityVersion, JsonNode parameters) {
        return resolve(owner, project, snapshot, episodeId, kind, targetId, capabilityId, expectedCapabilityVersion,
                parameters).quote();
    }

    /** The outer comic operation owns the project lock and receipt. The immutable output identity, usage and Task commit together. */
    @Transactional(propagation = Propagation.MANDATORY)
    public Task accept(UUID owner, UUID project, ComicDramaWorkspace snapshot, UUID episodeId, Kind kind,
            UUID targetId, UUID capabilityId, int expectedCapabilityVersion, JsonNode parameters, String commandKey,
            Quote confirmedQuote) {
        var prepared = resolve(owner, project, snapshot, episodeId, kind, targetId, capabilityId,
                expectedCapabilityVersion, parameters);
        if (!prepared.quote().equals(confirmedQuote))
            throw new ApiProblemException(HttpStatus.CONFLICT, "COMIC_DRAMA_QUOTE_CHANGED",
                    ApiMessage.of("api.comic-drama.conflict-title"), ApiMessage.of("api.comic-drama.conflict-detail"),
                    true);
        if (!tasks.lockApprovalBinding(prepared.binding()))
            throw capabilityChanged();
        var artifact = artifacts.createTaskMediaIdentityWithinChange(owner, project, prepared.kind(),
                prepared.quote().title());
        return tasks.runComicDrama(owner, project, artifact, prepared.draft(), prepared.binding(), commandKey);
    }

    private Prepared resolve(UUID owner, UUID project, ComicDramaWorkspace snapshot, UUID episodeId, Kind kind,
            UUID targetId, UUID capabilityId, int expectedCapabilityVersion, JsonNode parameters) {
        if (episodeId == null || targetId == null || capabilityId == null || expectedCapabilityVersion < 1
                || kind == null || parameters != null && !parameters.isNull()
                        && (!parameters.isObject() || parameters.toString().length() > REQUEST_PARAMETER_LIMIT))
            throw invalid("generation inputs");
        String ratio = projects.requireComicDramaProject(owner, project)
                .aspectRatio() == dev.agenvas.project.domain.Project.AspectRatio.PORTRAIT_9_16
                        ? VideoGenerationParameters.PORTRAIT_ASPECT_RATIO
                        : VideoGenerationParameters.LANDSCAPE_ASPECT_RATIO;
        var outputKind = switch (kind) {
            case KEYFRAME -> Artifact.Kind.IMAGE;
            case VIDEO -> Artifact.Kind.VIDEO;
            case DUBBING -> Artifact.Kind.AUDIO;
            default -> throw invalid("kind");
        };
        Task.Kind taskKind = Task.Kind.valueOf(outputKind.name() + "_GENERATION");
        var binding = capabilities.forDraft(capabilityId, taskKind);
        if (binding.capabilityVersion() != expectedCapabilityVersion)
            throw capabilityChanged();
        if (capabilities.isLocal(binding))
            throw invalid("capabilityId");
        var policy = capabilities.inputPolicy(binding);
        var episode = snapshot.document().episodes().stream().filter(entry -> entry.id().equals(episodeId))
                .findFirst().orElseThrow(() -> invalid("episodeId"));
        var controls = parameters instanceof ObjectNode object ? object.deepCopy() : mapper.createObjectNode();
        var comfy = capabilities.comfyWorkflowDefinition(binding);
        boolean named = capabilities.runningHubDefinition(binding) != null
                || comfy != null || capabilities.nativeProfile(binding) != null
                || capabilities.klingProfile(binding) != null;
        if (named && controls.has(RunningHubDefinition.VALUES_PROPERTY)
                && !controls.path(RunningHubDefinition.VALUES_PROPERTY).isObject())
            throw invalid("parameters");
        var selected = new LinkedHashMap<UUID, Artifact.Kind>();
        VideoInputMode mode = null;
        Integer duration = null;
        String prompt;
        String targetTitle;
        if (kind == Kind.DUBBING) {
            var line = episode.scenes().stream().flatMap(scene -> scene.lines().stream())
                    .filter(entry -> entry.id().equals(targetId)).findFirst().orElseThrow(() -> invalid("targetId"));
            prompt = line.text();
            targetTitle = line.speaker().isBlank() ? prompt : line.speaker();
            String voice = line.voice();
            if (voice.isBlank() && line.kind() == ComicDramaWorkspace.LineKind.NARRATION)
                voice = snapshot.document().narrationVoice();
            if (!voice.isBlank()) {
                if (named) {
                    var field = capabilities.declaredDraftInputs(capabilityId).stream()
                            .filter(input -> !input.media() && List.of("speaker", "voice", "voice_id", "speaker_id")
                                    .contains(input.key()))
                            .findFirst().orElseThrow(() -> invalid("voice"));
                    controls.withObject(RunningHubDefinition.VALUES_PROPERTY).put(field.key(), voice);
                } else {
                    controls.put("speaker", voice);
                }
            }
            if (!named)
                AudioGenerationParameters.parse(controls);
        } else {
            var shot = episode.shots().stream().filter(entry -> entry.id().equals(targetId))
                    .findFirst().orElseThrow(() -> invalid("targetId"));
            targetTitle = shot.title();
            var looks = shot.characterLooks().stream().map(look -> characterLooks.resolve(owner, project, look))
                    .toList();
            boolean directed = kind == Kind.VIDEO && controls.has(ORIGINAL_AUDIO);
            boolean original = directed && controls.path(ORIGINAL_AUDIO).asBoolean(false);
            if (kind == Kind.VIDEO)
                controls.remove(ORIGINAL_AUDIO);
            prompt = DramaVisualPrompt.compose(snapshot.document(), episode, shot, looks, kind == Kind.VIDEO,
                    ratio, original, DramaVisualPrompt.limit(capabilities, binding));
            var references = new LinkedHashMap<UUID, Artifact.Kind>();
            for (UUID id : shot.referenceVersionIds())
                references.put(id, referenceKind(owner, project, id));
            looks.forEach(look -> look.versionIds().forEach(id -> references.putIfAbsent(id, Artifact.Kind.IMAGE)));
            if (kind == Kind.VIDEO) {
                var profile = DramaVideoModels.profile(capabilities, binding, ratio);
                if (profile.audio() > 0 && !references.containsValue(Artifact.Kind.AUDIO)) {
                    var voice = referenceVoice(episode, shot);
                    if (voice == null)
                        throw invalid("shot.voiceReference");
                    references.put(voice, Artifact.Kind.AUDIO);
                }
                mode = videoMode(policy, shot, references, controls.remove("videoInputMode"));
                var durationChoice = controls.remove("durationSeconds");
                if (!profile.timed() && durationChoice != null)
                    throw invalid("durationSeconds");
                duration = profile.timed() ? videoDuration(policy, shot, durationChoice) : null;
                var take = DramaVideoTake.forModel(binding.adapterId(), capabilities.klingProfile(binding));
                if (durationChoice == null)
                    duration = take.cover(duration);
                if (directed)
                    take.direct(controls, original);
                if (named)
                    DramaVideoModels.frame(capabilities, binding, ratio, controls);
                if (mode == VideoInputMode.START_END) {
                    if (shot.imageVersionId() == null)
                        throw invalid("shot.imageVersionId");
                    selected.put(shot.imageVersionId(), Artifact.Kind.IMAGE);
                    JsonNode end = controls.remove("endFrameVersionId");
                    if (end != null) {
                        UUID id = uuid(end);
                        if (id.equals(shot.imageVersionId()) || references.get(id) != Artifact.Kind.IMAGE)
                            throw invalid("endFrameVersionId");
                        selected.put(id, Artifact.Kind.IMAGE);
                    }
                } else if (mode == VideoInputMode.GENERAL_REFERENCE) {
                    if (shot.imageVersionId() != null)
                        selected.put(shot.imageVersionId(), Artifact.Kind.IMAGE);
                    selected.putAll(references);
                }
                if (comfy != null && !comfy.maps(ComfyUiWorkflowDefinition.Source.WIDTH)) {
                    if (controls.has("aspectRatio") && !VideoGenerationParameters.AUTO_ASPECT_RATIO
                            .equals(controls.path("aspectRatio").asText()))
                        throw invalid("aspectRatio");
                    controls.put("aspectRatio", VideoGenerationParameters.AUTO_ASPECT_RATIO);
                } else if ((!named || comfy != null) && !controls.has("aspectRatio")) {
                    controls.put("aspectRatio", defaultVideoAspectRatio(binding, controls, ratio));
                }
            } else {
                references.forEach((id, type) -> {
                    if (type == Artifact.Kind.IMAGE || named)
                        selected.put(id, type);
                });
                if (!named || comfy != null) {
                    // One independent Task per selected panel, even if the global image preset asks for a batch.
                    controls.put("generationCount", 1);
                    if (!controls.has("aspectRatio") && policy.supportedImageAspectRatios().contains(ratio))
                        controls.put("aspectRatio", ratio);
                }
            }
        }
        if (prompt.isBlank() || prompt.length() > MediaDraftService.MAX_PROMPT_LENGTH || prompt.indexOf('\uFFFC') >= 0
                || !named && kind == Kind.DUBBING
                        && prompt.codePointCount(0, prompt.length()) > AudioGenerationParameters.MAX_PROMPT_LENGTH
                || selected.size() > MediaDraftService.MAX_MEDIA_INPUTS)
            throw invalid("generation inputs");

        var inputs = new ArrayList<MediaDraftService.SaveMediaInput>();
        var pinned = new ArrayList<MediaDraft.MediaInput>();
        for (var entry : selected.entrySet()) {
            UUID id = entry.getKey();
            var type = entry.getValue();
            var version = artifacts.requireMediaVersionForTask(owner, project, id, type);
            if (artifacts.get(owner, project, version.artifactId()).artifact().archivedAt() != null)
                throw invalid("referenceVersionIds");
            InputRole role = inputRole(type, named ? null : mode, inputs.size());
            if (named) {
                var mapped = drafts.assignNewDraftWorkflowSlotParameters(outputKind, controls, prompt, duration,
                        capabilityId, inputs, type, id, null);
                if (mapped == null || mapped.removedVersionId() != null)
                    throw invalid("referenceVersionIds");
                controls = mapped.parameters();
            }
            pinned.add(new MediaDraft.MediaInput(id, version.artifactId(), role, inputs.size(), DEFAULT_REFERENCE_COLOR,
                    List.of()));
            inputs.add(new MediaDraftService.SaveMediaInput(id, role, DEFAULT_REFERENCE_COLOR));
        }
        var draft = new MediaDraft(project, null, prompt, controls, duration, capabilityId, null, mode,
                List.copyOf(pinned), List.of(), MediaDraft.DisplayMode.DRAFT, 0, Instant.EPOCH, Instant.EPOCH);
        var checked = tasks.previewPreparedDraft(owner, project, taskKind, draft, binding);
        if (checked.taskCount() != 1)
            throw invalid("generationCount");
        var quote = new Quote(title(episode.title(), targetTitle), prompt, capabilityId, expectedCapabilityVersion,
                binding.connectionVersion(), List.copyOf(selected.keySet()), checked.durationSeconds(),
                checked.estimatedCost(), checked.currency(), checked.estimatedCost() == null);
        return new Prepared(quote, outputKind, binding, draft);
    }

    private Artifact.Kind referenceKind(UUID owner, UUID project, UUID id) {
        var reference = artifacts.requireVersionById(owner, project, id);
        return artifacts.get(owner, project, reference.artifactId()).artifact().kind();
    }

    /** A sound-conditioned video workflow must receive a pinned take of this performance.
     * Silent reaction shots can share the scene's voice for identity. Never borrow another scene. */
    static UUID referenceVoice(Episode episode, Shot shot) {
        var lines = episode.scenes().stream().filter(scene -> scene.id().equals(shot.sceneId()))
                .flatMap(scene -> scene.lines().stream()).filter(line -> !line.text().isBlank()).toList();
        return lines.stream().filter(line -> shot.lineIds().isEmpty() || shot.lineIds().contains(line.id()))
                .map(Line::audioVersionId).filter(Objects::nonNull).findFirst().orElse(null);
    }

    private static VideoInputMode videoMode(MediaAdapterRegistry.Declaration policy, Shot shot,
            LinkedHashMap<UUID, Artifact.Kind> references, JsonNode requested) {
        var supported = policy.supportedVideoInputModes();
        if (requested != null) {
            if (!requested.isTextual() || !supported.contains(requested.asText()))
                throw invalid("videoInputMode");
            return VideoInputMode.valueOf(requested.asText());
        }
        if (shot.imageVersionId() != null && supported.contains(VideoInputMode.START_END.name()))
            return VideoInputMode.START_END;
        boolean hasReferences = shot.imageVersionId() != null || !references.isEmpty();
        if (hasReferences && supported.contains(VideoInputMode.GENERAL_REFERENCE.name()))
            return VideoInputMode.GENERAL_REFERENCE;
        if (!hasReferences && supported.contains(VideoInputMode.TEXT.name()))
            return VideoInputMode.TEXT;
        throw invalid("videoInputMode");
    }

    private static Integer videoDuration(MediaAdapterRegistry.Declaration policy, Shot shot, JsonNode override) {
        if (override != null) {
            if (!override.isIntegralNumber() || !override.canConvertToInt() || override.intValue() < 1
                    || override.intValue() > MediaAdapterRegistry.RUNNINGHUB_MAX_VIDEO_SECONDS)
                throw invalid("durationSeconds");
            return override.intValue();
        }
        if (policy.maximumSeconds() <= 0)
            return null;
        int maximum = Math.min(policy.maximumSeconds(), MediaAdapterRegistry.RUNNINGHUB_MAX_VIDEO_SECONDS);
        int requested = (shot.durationMs() + 999) / 1000;
        if (requested > maximum)
            throw invalid("shot.durationMs");
        return Math.max(requested, Math.max(policy.minimumSeconds(), 1));
    }

    private String defaultVideoAspectRatio(MediaCapabilityBinding binding, ObjectNode controls, String ratio) {
        if (!AutoDlWorkflows.ADAPTER_ID.equals(binding.adapterId()))
            return ratio;
        var settings = capabilities.settings(binding);
        var workflow = AutoDlWorkflows.require(settings);
        String tier = AutoDlWorkflows.selectedResolution(settings, VideoGenerationParameters.parse(controls)
                .videoResolution());
        String published = settings.path("defaultParameters").path("aspectRatio")
                .asText(VideoGenerationParameters.AUTO_ASPECT_RATIO);
        return Stream.of(ratio, published, VideoGenerationParameters.LANDSCAPE_ASPECT_RATIO,
                VideoGenerationParameters.SQUARE_ASPECT_RATIO)
                .filter(candidate -> !VideoGenerationParameters.AUTO_ASPECT_RATIO.equals(candidate))
                .filter(candidate -> workflow.supportsAspectRatio(tier, candidate))
                .findFirst().orElseThrow(() -> invalid("aspectRatio"));
    }

    private static InputRole inputRole(Artifact.Kind kind, VideoInputMode mode, int position) {
        return switch (kind) {
            case VIDEO -> InputRole.VIDEO_REFERENCE;
            case AUDIO -> InputRole.AUDIO_REFERENCE;
            case IMAGE -> mode != VideoInputMode.START_END
                    ? InputRole.REFERENCE
                    : position == 0 ? InputRole.START_FRAME : InputRole.END_FRAME;
            case TEXT -> throw invalid("referenceVersionIds");
        };
    }

    private static String title(String episode, String target) {
        String title = episode + " · " + target.strip();
        if (title.length() <= 160)
            return title;
        int end = Character.isHighSurrogate(title.charAt(159)) ? 159 : 160;
        return title.substring(0, end);
    }

    private static UUID uuid(JsonNode value) {
        try {
            UUID result = UUID.fromString(value.asText());
            if (result.toString().equalsIgnoreCase(value.asText()))
                return result;
        } catch (IllegalArgumentException malformed) {
            // Only IDs from the confirmed same-project shot references are accepted as frame inputs.
        }
        throw invalid("referenceVersionIds");
    }

    private static ApiProblemException capabilityChanged() {
        return new ApiProblemException(HttpStatus.CONFLICT, "MEDIA_CAPABILITY_CHANGED",
                ApiMessage.of("api.comic-drama.conflict-title"), ApiMessage.of("api.comic-drama.conflict-detail"),
                true);
    }

    private static ApiProblemException invalid(String field) {
        return new ApiProblemException(HttpStatus.BAD_REQUEST, "COMIC_DRAMA_INVALID",
                ApiMessage.of("api.comic-drama.invalid-title"), ApiMessage.of("api.comic-drama.invalid-detail", field),
                false);
    }
}
