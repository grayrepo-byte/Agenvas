package dev.agenvas.task.application;

import dev.agenvas.shared.crypto.Sha256;
import dev.agenvas.shared.i18n.ApiMessage;
import dev.agenvas.shared.i18n.CreationMessages;
import dev.agenvas.artifact.application.ArtifactService;
import dev.agenvas.artifact.application.MediaDraftService;
import dev.agenvas.artifact.domain.Artifact;
import dev.agenvas.artifact.domain.AudioGenerationParameters;
import dev.agenvas.artifact.domain.ArtifactVersion;
import dev.agenvas.artifact.domain.ImageGenerationParameters;
import dev.agenvas.artifact.domain.MediaDraft;
import dev.agenvas.artifact.domain.VideoGenerationParameters;
import dev.agenvas.canvas.application.CanvasService;
import dev.agenvas.canvas.application.CanvasPromptInputService;
import dev.agenvas.canvas.application.CanvasPromptInputService.PromptInput;
import dev.agenvas.canvas.application.CanvasItemQueryService;
import dev.agenvas.canvas.domain.CanvasItem;
import dev.agenvas.character.application.CharacterService;
import dev.agenvas.asset.application.AssetService;
import dev.agenvas.asset.domain.Asset;
import dev.agenvas.event.application.ProjectEventService;
import dev.agenvas.provider.application.MediaCapabilityService;
import dev.agenvas.provider.domain.MediaAdapterRegistry;
import dev.agenvas.provider.domain.MiniMaxH3Protocol;
import dev.agenvas.provider.domain.KlingProtocol;
import dev.agenvas.provider.domain.KlingModels;
import dev.agenvas.provider.domain.NativeMediaProfiles;
import dev.agenvas.provider.domain.NativeMediaProtocol;
import dev.agenvas.provider.domain.ComfyUiWorkflowDefinition;
import dev.agenvas.provider.domain.RunningHubDefinition;
import dev.agenvas.provider.infrastructure.OpenAiImage2Client;
import dev.agenvas.provider.domain.AutoDlWorkflows;
import dev.agenvas.project.application.ProjectService;
import dev.agenvas.project.domain.Project;
import dev.agenvas.run.application.AgentRunService;
import dev.agenvas.run.domain.AgentRun;
import dev.agenvas.provider.domain.MediaCapabilityBinding;
import dev.agenvas.shared.error.ApiProblemException;
import dev.agenvas.task.domain.Task;
import dev.agenvas.task.domain.MediaExecutionSurface;
import dev.agenvas.settings.application.MediaStyleService;
import dev.agenvas.settings.application.PromptService;
import dev.agenvas.task.domain.ImageOperation;
import dev.agenvas.task.domain.ImageOperationSpec;
import dev.agenvas.usage.application.UsageService;
import java.awt.image.BufferedImage;
import java.io.IOException;
import java.math.BigDecimal;
import java.time.Clock;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import java.util.function.Supplier;
import javax.imageio.ImageIO;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.annotation.Propagation;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.node.ArrayNode;
import tools.jackson.databind.node.ObjectNode;

/** Accepts a user's saved media draft as one immutable Task per requested media output. */
@Service
public class DirectMediaTaskService {
    private static final int MAX_COMMAND_KEY_LENGTH = 160;
    private static final int MAX_IMAGE_OPERATION_INSTRUCTION_LENGTH = 4000;
    private static final int MEDIA_TASK_INPUT_SCHEMA_VERSION = 7;
    private static final int IMAGE_OPERATION_INPUT_SCHEMA_VERSION = 9;
    private static final int TASK_EVENT_SCHEMA_VERSION = 1;
    private static final int BATCH_KEY_DIGEST_LENGTH = 32;
    private static final String LOCAL_COST_SOURCE = "LOCAL_NO_COST";
    private static final String COST_SOURCE = "PROVIDER_UNPRICED";
    public static final UUID LOCAL_IMAGE_CAPABILITY_ID = UUID.fromString(
            "00000000-0000-4000-8000-000000000202");

    private final TaskRepository tasks;
    private final MediaDraftService drafts;
    private final ArtifactService artifacts;
    private final AssetService assets;
    private final CanvasItemQueryService canvasItems;
    private final CanvasService canvas;
    private final MediaCapabilityService capabilities;
    private final ProjectEventService events;
    private final UsageService usage;
    private final ObjectMapper mapper;
    private final Clock clock;
    private final CreationMessages creationMessages;
    private final ProjectService projects;
    private final AgentRunService runs;
    private final MediaStyleService styles;
    private final PromptService prompts;
    private final dev.agenvas.provider.application.MediaFunctionService functions;
    private final dev.agenvas.asset.storage.MediaRelayService relay;
    private final ObjectProvider<CharacterService> characters;
    private final CanvasPromptInputService promptInputs;

    public DirectMediaTaskService(TaskRepository tasks, MediaDraftService drafts,
            ArtifactService artifacts, AssetService assets, CanvasItemQueryService canvasItems,
            CanvasService canvas,
            MediaCapabilityService capabilities,
            ProjectEventService events, UsageService usage,
            ObjectMapper mapper, Clock clock, ProjectService projects, AgentRunService runs, MediaStyleService styles,
            dev.agenvas.asset.storage.MediaRelayService relay,
            PromptService prompts, dev.agenvas.provider.application.MediaFunctionService functions,
            ObjectProvider<CharacterService> characters, CreationMessages creationMessages,
            CanvasPromptInputService promptInputs) {
        this.tasks = tasks;
        this.drafts = drafts;
        this.artifacts = artifacts;
        this.assets = assets;
        this.canvasItems = canvasItems;
        this.canvas = canvas;
        this.capabilities = capabilities;
        this.events = events;
        this.usage = usage;
        this.mapper = mapper;
        this.clock = clock;
        this.creationMessages = creationMessages;
        this.projects = projects;
        this.runs = runs;
        this.styles = styles;
        this.relay = relay;
        this.prompts = prompts;
        this.functions = functions;
        this.characters = characters;
        this.promptInputs = promptInputs;
    }

    @Transactional
    public Task run(UUID ownerId, UUID projectId, UUID artifactId, UUID canvasItemId,
            long expectedDraftVersion, String commandKey) {
        return runInternal(ownerId, projectId, null, null, artifactId, canvasItemId,
                expectedDraftVersion, commandKey, null, null, false).getFirst();
    }

    /** Only the approval application service calls this after recording the user's decision. */
    @Transactional
    public Task runApproved(UUID ownerId, UUID projectId, UUID runId, UUID approvalId,
            UUID artifactId, UUID canvasItemId, long expectedDraftVersion, String commandKey) {
        if (runId == null || approvalId == null) {
            throw invalid(
                    ApiMessage.of("api.direct-media-task-service.requires-a-valid-idempotency-key-and-draft-version"));
        }
        return runApproved(ownerId, projectId, runId, approvalId, artifactId, canvasItemId, expectedDraftVersion,
                commandKey, null);
    }

    @Transactional
    public Task runApproved(UUID ownerId, UUID projectId, UUID runId, UUID approvalId,
            UUID artifactId, UUID canvasItemId, long expectedDraftVersion, String commandKey, JsonNode creativeSkill) {
        return runApproved(ownerId, projectId, runId, approvalId, artifactId, canvasItemId,
                expectedDraftVersion, commandKey, creativeSkill, false);
    }

    /** Only a trusted linked approval can require explicit result selection after archival. */
    @Transactional
    public Task runApproved(UUID ownerId, UUID projectId, UUID runId, UUID approvalId,
            UUID artifactId, UUID canvasItemId, long expectedDraftVersion, String commandKey,
            JsonNode creativeSkill, boolean requireExplicitSelection) {
        if (runId == null || approvalId == null)
            throw invalid(
                    ApiMessage.of("api.direct-media-task-service.requires-a-valid-idempotency-key-and-draft-version"));
        return runInternal(ownerId, projectId, runId, approvalId, artifactId, canvasItemId,
                expectedDraftVersion, commandKey, creativeSkill, null, requireExplicitSelection).getFirst();
    }

    /** External commands are already authenticated and ledgered by MCP. Occupancy is an
     * explicit conflict, and every charged batch output is returned to that command. */
    @Transactional
    public List<Task> runExternal(UUID ownerId, UUID projectId, UUID artifactId, UUID canvasItemId,
            long expectedDraftVersion, UUID tokenId, UUID operationId) {
        if (tokenId == null || operationId == null)
            throw new IllegalArgumentException("External task source is required");
        return runInternal(ownerId, projectId, null, null, artifactId, canvasItemId,
                expectedDraftVersion, "mcp:" + operationId + ":0", null, new ExternalSource(tokenId, operationId),
                false);
    }

    private record ExternalSource(UUID tokenId, UUID operationId) {
    }

    private List<Task> runInternal(UUID ownerId, UUID projectId, UUID runId, UUID approvalId,
            UUID artifactId, UUID canvasItemId, long expectedDraftVersion, String commandKey, JsonNode creativeSkill,
            ExternalSource external, boolean requireExplicitSelection) {
        if (canvasItemId == null || commandKey == null || commandKey.isBlank()
                || commandKey.length() > MAX_COMMAND_KEY_LENGTH || expectedDraftVersion < 0) {
            throw invalid(
                    ApiMessage.of("api.direct-media-task-service.requires-a-valid-idempotency-key-and-draft-version"));
        }
        return events.recordChange(ownerId, projectId, () -> {
            // The project event row lock serializes acceptance with all other card commands.
            AgentRun run = runId == null ? null : runs.get(ownerId, projectId, runId);
            if (run != null && (run.status().terminal() || run.status() == AgentRun.Status.CANCEL_REQUESTED)) {
                throw conflict(ApiMessage.of("api.task-service.a-canceled-or-ended-run-cannot-create-new-tasks"));
            }
            Task prior = (runId == null
                    ? tasks.findDirectByStepKey(ownerId, projectId, commandKey)
                    : tasks.findAgentByStepKey(ownerId, projectId, runId, commandKey)).orElse(null);
            if (prior != null) {
                String priorSourceCanvasItemId = prior.input().path("sourceCanvasItemId")
                        .asText(prior.input().path("canvasItemId").asText());
                if (!prior.input().path("artifactId").asText().equals(artifactId.toString())
                        || !priorSourceCanvasItemId.equals(canvasItemId.toString())
                        || prior.input().path("draftVersion").asLong(-1) != expectedDraftVersion
                        || prior.input().path(Task.REQUIRE_EXPLICIT_SELECTION_PROPERTY)
                                .asBoolean(false) != requireExplicitSelection
                        || !prior.input().path(Task.APPROVAL_INPUT_PROPERTY).asText("")
                                .equals(approvalId == null ? "" : approvalId.toString())) {
                    throw conflict(ApiMessage.of(
                            "api.direct-media-task-service.the-same-idempotent-key-has-been-used-in-different-card"));
                }
                if (external != null)
                    throw new IllegalStateException("External command must replay through its operation ledger");
                return ProjectEventService.Change.unchanged(List.of(prior));
            }
            // Occupancy lookup is internal: authorize the target before returning another command's task.
            Artifact authorizedTarget = artifacts.get(ownerId, projectId, artifactId).artifact();
            CanvasItem authorizedCard = canvasItems.requireArtifactItem(ownerId, projectId, canvasItemId);
            requireTargetCard(authorizedTarget, authorizedCard);
            Task occupying = tasks.findOccupyingDirectMediaTask(projectId, canvasItemId)
                    .orElse(null);
            // Only a user's explicit generation can replace an unresolved direct request.
            // Prepare the current saved draft instead of replaying the old provider binding.
            boolean replaceUnresolved = runId == null && external == null && occupying != null
                    && occupying.runId() == null && !occupying.cancelRequested()
                    && (occupying.status() == Task.Status.UNKNOWN && occupying.providerRequestId() == null
                            || occupying.status() == Task.Status.BLOCKED && occupying.providerRequestId() != null);
            if (occupying != null && !replaceUnresolved) {
                if (external != null)
                    throw new ApiProblemException(HttpStatus.CONFLICT, "CANVAS_ITEM_BUSY",
                            ApiMessage.of("api.creative-artifact-tool-service.card-locked"),
                            ApiMessage.of(
                                    "api.task-service.this-media-card-already-has-tasks-queued-executed-or-pending"),
                            false);
                if (runId != null)
                    throw conflict(ApiMessage
                            .of("api.task-service.this-media-card-already-has-tasks-queued-executed-or-pending"));
                return ProjectEventService.Change.unchanged(List.of(occupying));
            }
            PreparedMedia prepared = prepare(ownerId, projectId, authorizedTarget, authorizedCard, expectedDraftVersion,
                    true);
            Artifact target = prepared.target();
            CanvasItem canvasItem = prepared.canvasItem();
            MediaDraft draft = prepared.draft();
            Task.Kind kind = prepared.kind();
            MediaCapabilityBinding binding = prepared.binding();
            ImageGenerationParameters imageParameters = prepared.imageParameters();
            Instant now = clock.instant();
            int outputCount = imageParameters == null ? 1 : imageParameters.generationCount();
            List<Task> accepted = new java.util.ArrayList<>();
            for (int outputIndex = 0; outputIndex < outputCount; outputIndex++) {
                // Regeneration adds a version to the current node. Additional batch outputs
                // keep independent nodes; only image edits create derivation relationships.
                CanvasItem outputCard = outputIndex == 0
                        ? canvasItem
                        : canvas.forkMediaOutputWithinChange(ownerId, projectId, canvasItemId,
                                UUID.randomUUID(), draft.version(), outputIndex);
                ObjectNode input = mapper.createObjectNode();
                input.put("schemaVersion", MEDIA_TASK_INPUT_SCHEMA_VERSION);
                input.put("initiator",
                        (external != null
                                ? Task.Initiator.EXTERNAL_MCP
                                : runId == null ? Task.Initiator.USER_DIRECT : Task.Initiator.BUILTIN_AGENT).name());
                if (external != null) {
                    input.put("mcpTokenId", external.tokenId().toString());
                    input.put("mcpOperationId", external.operationId().toString());
                }
                if (approvalId != null)
                    input.put(Task.APPROVAL_INPUT_PROPERTY, approvalId.toString());
                if (requireExplicitSelection)
                    input.put(Task.REQUIRE_EXPLICIT_SELECTION_PROPERTY, true);
                freezeProviderTerms(ownerId, projectId, prepared, input);
                input.put("artifactId", artifactId.toString());
                input.put("sourceCanvasItemId", canvasItemId.toString());
                input.put("canvasItemId", outputCard.id().toString());
                input.put("resultSelectionEpoch", canvas.mediaSelectionEpoch(ownerId,
                        projectId, outputCard.id()));
                input.put("resultDraftVersion", drafts.get(ownerId, projectId, outputCard.id()).version());
                if (outputCard.selectedVersionId() == null)
                    input.putNull("parentVersionId");
                else
                    input.put("parentVersionId", outputCard.selectedVersionId().toString());
                input.put("draftVersion", draft.version());
                input.put("generationIndex", outputIndex);
                input.put("generationCount", outputCount);
                ObjectNode frozen = freezeMediaInput(ownerId, projectId, prepared, false);
                input.set("mediaInput", frozen);
                if (outputCard.selectedVersionId() == null)
                    frozen.putNull("parentVersionId");
                else
                    frozen.put("parentVersionId", outputCard.selectedVersionId().toString());
                pinImageRelay(input, binding);
                frozen.set("mentions", mapper.valueToTree(draft.mentions()));
                // These are the applied snapshots validated against this saved draft. Providers
                // consume its frozen prompt and exact references, never a live character profile.
                frozen.set("characterBindings", prepared.characterBindings().deepCopy());
                frozen.set("characterContribution", prepared.characterContribution().deepCopy());
                if (creativeSkill != null)
                    frozen.set("creativeSkill", creativeSkill.deepCopy());
                if (outputIndex > 0)
                    characters.getObject().copyFrozenBindingsWithinChange(ownerId,
                            projectId, outputCard.id(), frozen);
                String stepKey = external != null
                        ? "mcp:" + external.operationId() + ":" + outputIndex
                        : outputIndex == 0
                                ? commandKey
                                : "image-batch:" + Sha256.hex(commandKey).substring(0, BATCH_KEY_DIGEST_LENGTH) + ":"
                                        + outputIndex;
                Task task = new Task(UUID.randomUUID(), projectId, runId, stepKey, kind,
                        Task.Status.READY, false, input, Sha256.hex(input.toString()), null, null,
                        1, now, null, null, 0, 0, null, now, now, null);
                tasks.create(task);
                tasks.bindMediaTask(task.id(), binding);
                tasks.createArtifactTarget(new TaskRepository.ArtifactTarget(task.id(), projectId,
                        artifactId, outputCard.selectedVersionId(), target.version(),
                        outputCard.id()));
                drafts.setDisplayModeWithinChange(projectId, outputCard.id(),
                        MediaDraft.DisplayMode.DRAFT);
                usage.reserveMediaTask(ownerId, task, COST_SOURCE, binding.connectionVersion());
                ObjectNode payload = mapper.createObjectNode();
                payload.put("taskId", task.id().toString());
                payload.put("artifactId", artifactId.toString());
                payload.put("canvasItemId", outputCard.id().toString());
                payload.put("status", task.status().name());
                events.append(ownerId, projectId,
                        new ProjectEventService.EventDraft("task.status.changed", TASK_EVENT_SCHEMA_VERSION, task.id(),
                                task.version(), payload));
                accepted.add(task);
            }
            if (replaceUnresolved) {
                Task replacement = accepted.getFirst();
                // Keep the original UNKNOWN/BLOCKED outcome and its reservation intact.
                // The project lock makes the replacement, batch and usage reservation atomic.
                tasks.createManualReplacement(new TaskRepository.ManualReplacement(projectId,
                        occupying.id(), replacement.id(), ownerId, occupying.version(),
                        "draft:" + Sha256.hex(commandKey), now));
                ObjectNode payload = mapper.createObjectNode();
                payload.put("taskId", occupying.id().toString());
                payload.put("status", occupying.status().name());
                payload.put("replacementTaskId", replacement.id().toString());
                events.append(ownerId, projectId, new ProjectEventService.EventDraft(
                        "task.status.changed", TASK_EVENT_SCHEMA_VERSION, occupying.id(),
                        occupying.version(), payload));
            }
            return ProjectEventService.Change.unchanged(List.copyOf(accepted));
        }).value();
    }

    /** Keep billing, output counts, protocol and provider version identical on both production surfaces. */
    private void freezeProviderTerms(UUID ownerId, UUID projectId, PreparedMedia prepared, ObjectNode input) {
        var binding = prepared.binding();
        var kind = prepared.kind();
        var kling = prepared.kling();
        var nativeProfile = prepared.nativeProfile();
        ObjectNode dynamicParameters = prepared.dynamicParameters();
        Integer duration = prepared.duration();
        int seconds = kind == Task.Kind.VIDEO_GENERATION && duration != null ? duration : 0;
        JsonNode configuredSettings = prepared.configuredSettings();
        String renderedPrompt = prepared.renderedPrompt();
        String resolutionTier = prepared.resolutionTier();
        String providerProtocol = providerProtocol(binding.adapterId());
        if (providerProtocol != null)
            input.put("providerProtocol", providerProtocol);
        if (nativeProfile != null) {
            input.put("nativeBillableInputSeconds", nativeBillableInputSeconds(ownerId, projectId, prepared));
            if (kind == Task.Kind.IMAGE_GENERATION) {
                Integer count = nativeProfile
                        .resultCount(dynamicParameters.path(NativeMediaProtocol.VALUES_PROPERTY));
                if (count == null)
                    input.putNull("expectedImageCount");
                else
                    input.put("expectedImageCount", count);
            }
        }
        if (kling != null && kind == Task.Kind.IMAGE_GENERATION) {
            Integer count = KlingModels.resultCount(kling, dynamicParameters.path(KlingModels.VALUES_PROPERTY));
            if (count == null)
                input.putNull("expectedImageCount");
            else
                input.put("expectedImageCount", count);
        }
        input.put("prompt", renderedPrompt);
        JsonNode selectedPrice = dev.agenvas.provider.domain.MediaCapabilityConfiguration
                .price(configuredSettings, resolutionTier);
        if (selectedPrice != null)
            input.set("mediaPricing", selectedPrice);
        if (configuredSettings.has("tokenPricing"))
            input.set("mediaTokenPricing", configuredSettings.get("tokenPricing").deepCopy());
        input.put("workflowVersion", binding.adapterId() + ":" + binding.mappingSha256());
        if (kind == Task.Kind.VIDEO_GENERATION && duration != null)
            input.put("durationSeconds", seconds);
    }

    private void requireTargetCard(Artifact target, CanvasItem canvasItem) {
        if (!canvasItem.subjectId().equals(target.id())) {
            throw invalid(ApiMessage.of("api.direct-media-task-service.the-run-target-must-be-the-canvas-card-of-the"));
        }
    }

    StudioPreparation prepareStudioVideo(UUID owner, UUID project, MediaDraft draft, MediaCapabilityBinding binding) {
        String prompt = renderPrompt(draft);
        PreparedMedia prepared = prepareMedia(owner, project, draft, Task.Kind.VIDEO_GENERATION, binding,
                null, null, null, List.of(), prompt, prompt, () -> VideoGenerationParameters.LANDSCAPE_ASPECT_RATIO,
                true);
        ObjectNode media = freezeMediaInput(owner, project, prepared, true);
        JsonNode settings = prepared.configuredSettings();
        JsonNode pricing = dev.agenvas.provider.domain.MediaCapabilityConfiguration.price(settings,
                prepared.resolutionTier());
        JsonNode tokenPricing = settings.get("tokenPricing");
        return new StudioPreparation(media, prepared.renderedPrompt(), prepared.duration(),
                studioVideoResolution(prepared), pricing, tokenPricing == null ? null : tokenPricing.deepCopy(),
                nativeBillableInputSeconds(owner, project, prepared), studioDynamicValues(prepared),
                providerProtocol(binding.adapterId()));
    }

    record StudioPreparation(ObjectNode mediaInput, String renderedPrompt, Integer duration, String videoResolution,
            JsonNode pricing, JsonNode tokenPricing, BigDecimal nativeBillableInputSeconds, ObjectNode dynamicValues,
            String providerProtocol) {
    }

    static String providerProtocol(String adapterId) {
        if (MediaAdapterRegistry.RUNNINGHUB_ADAPTERS.contains(adapterId))
            return "RUNNINGHUB_V2";
        if (KlingModels.adapter(adapterId))
            return KlingModels.PROTOCOL_ID;
        return NativeMediaProfiles.supports(adapterId) ? NativeMediaProtocol.PROTOCOL_ID : null;
    }

    private static String studioVideoResolution(PreparedMedia prepared) {
        if (prepared.nativeProfile() != null)
            return prepared.dynamicParameters().path(NativeMediaProtocol.VALUES_PROPERTY)
                    .path("resolution").asText(null);
        if (prepared.kling() != null)
            return prepared.dynamicParameters().path(KlingModels.VALUES_PROPERTY).path("resolution").asText(null);
        return prepared.resolutionTier();
    }

    private ObjectNode studioDynamicValues(PreparedMedia prepared) {
        ObjectNode result = mapper.createObjectNode();
        var definition = prepared.definition();
        var kling = prepared.kling();
        var nativeProfile = prepared.nativeProfile();
        if (kling != null) {
            var values = prepared.dynamicParameters().path(KlingModels.VALUES_PROPERTY);
            for (var field : KlingModels.inputs(kling))
                if (!field.media() && field.effectiveSource() == RunningHubDefinition.Source.PARAMETER)
                    copyScalarValue(result, values, field.key());
        } else if (nativeProfile != null) {
            var values = prepared.dynamicParameters().path(NativeMediaProtocol.VALUES_PROPERTY);
            for (var field : nativeProfile.inputs())
                if (!field.media() && field.effectiveSource() == RunningHubDefinition.Source.PARAMETER)
                    copyScalarValue(result, values, field.key());
        } else {
            List<RunningHubDefinition.Field> fields;
            JsonNode values;
            if (definition != null) {
                fields = definition.fields();
                values = prepared.dynamicParameters().path(RunningHubDefinition.VALUES_PROPERTY);
            } else if (prepared.comfyValues() != null) {
                fields = prepared.comfy().inputs();
                values = prepared.comfyValues();
            } else {
                return result;
            }
            for (var field : fields)
                if (!field.media() && field.effectiveSource() == RunningHubDefinition.Source.PARAMETER)
                    copyScalarValue(result, values, field.key());
        }
        return result;
    }

    private static void copyScalarValue(ObjectNode result, JsonNode values, String key) {
        JsonNode value = values.path(key);
        if (value.isTextual() || value.isNumber() || value.isBoolean())
            result.set(key, value);
    }

    private ObjectNode freezeMediaInput(UUID owner, UUID project, PreparedMedia prepared, boolean studio) {
        ObjectNode frozen = mapper.createObjectNode();
        var draft = prepared.draft();
        var kind = prepared.kind();
        var binding = prepared.binding();
        var nativeProfile = prepared.nativeProfile();
        var config = prepared.configuredSettings();
        String adapter = binding.adapterId();
        var dimensions = comfyDimensions(prepared);
        if (dimensions != null)
            frozen.set("providerParameters", comfyProviderParameters(prepared, dimensions));
        var fixedVideoParameters = fixedVideoProviderParameters(prepared);
        if (fixedVideoParameters != null)
            frozen.set("providerParameters", fixedVideoParameters);
        if (prepared.kling() != null)
            frozen.set("providerParameters", klingProviderParameters(prepared));
        if (nativeProfile != null)
            frozen.set("providerParameters", nativeProviderParameters(prepared));
        if (MiniMaxH3Protocol.ADAPTER_ID.equals(adapter)) {
            String ratio = prepared.videoParameters().aspectRatio();
            if (draft.videoInputMode() == MediaDraft.VideoInputMode.START_END)
                ratio = "adaptive";
            else if (VideoGenerationParameters.AUTO_ASPECT_RATIO.equals(ratio)) {
                ratio = draft.videoInputMode() == MediaDraft.VideoInputMode.GENERAL_REFERENCE
                        ? "adaptive"
                        : prepared.fallbackAspectRatio().get();
            }
            frozen.putObject("providerParameters").put("ratio", ratio);
        }
        if (KlingProtocol.IMAGE_ADAPTER_ID.equals(adapter) || KlingProtocol.VIDEO_ADAPTER_ID.equals(adapter)) {
            String ratio = kind == Task.Kind.IMAGE_GENERATION
                    ? prepared.imageParameters().aspectRatio()
                    : prepared.videoParameters().aspectRatio();
            if ("AUTO".equals(ratio))
                ratio = prepared.fallbackAspectRatio().get();
            frozen.putObject("providerParameters").put("aspectRatio", ratio);
        }
        if (studio && "MOCK_VIDEO".equals(adapter))
            frozen.putObject("providerParameters").put("aspectRatio", prepared.videoParameters().aspectRatio());
        if (prepared.autodlResolution() != null) {
            ObjectNode provider = frozen.putObject("providerParameters");
            provider.put("workflowId", config.path("workflowId").asText());
            provider.put("resolution", prepared.autodlResolution());
            if (config.has("seed"))
                provider.set("seed", config.get("seed"));
        }
        frozen.put("mode", kind == Task.Kind.IMAGE_GENERATION
                ? MediaDraft.VideoInputMode.GENERAL_REFERENCE.name()
                : kind == Task.Kind.AUDIO_GENERATION ? "TEXT" : draft.videoInputMode().name());
        if (prepared.definition() != null)
            frozen.set("runningHubContract", mapper.valueToTree(prepared.definition().executionContract()));
        frozen.put("prompt", draft.prompt());
        frozen.put("userRenderedPrompt", prepared.userRenderedPrompt());
        frozen.put("renderedPrompt", prepared.renderedPrompt());
        if (!studio) {
            frozen.set("promptInputs", mapper.valueToTree(prepared.promptInputs()));
            frozen.set("style", mapper.valueToTree(prepared.style()));
        }
        frozen.set("parameters", effectiveParameters(prepared));
        frozen.put("capabilityId", binding.capabilityId().toString());
        frozen.put("capabilityVersion", binding.capabilityVersion());
        if (kind == Task.Kind.VIDEO_GENERATION && prepared.duration() != null)
            frozen.put("durationSeconds", prepared.duration());
        frozen.putArray("images");
        frozen.putArray("audios");
        frozen.putArray("videos");
        for (var input : draft.mediaInputs()) {
            var mediaKind = MediaDraftService.mediaKind(input.role());
            var version = artifacts.requireMediaVersionForTask(owner, project, input.versionId(), mediaKind);
            String group = switch (mediaKind) {
                case AUDIO -> "audios";
                case VIDEO -> "videos";
                default -> "images";
            };
            ArrayNode items = (ArrayNode) frozen.get(group);
            ObjectNode item = items.addObject()
                    .put("artifactId", version.artifactId().toString()).put("versionId", version.id().toString())
                    .put("role", input.role().name()).put("order", items.size() - 1);
            if (studio)
                item.put("assetId", version.content().path("assetId").asText());
            boolean pinRelay = input.role() == MediaDraft.InputRole.VIDEO_REFERENCE
                    && (MediaAdapterRegistry.SEEDANCE_2.equals(adapter) || MiniMaxH3Protocol.ADAPTER_ID.equals(adapter)
                            || KlingModels.VIDEO_ADAPTER_ID.equals(adapter));
            if (nativeProfile != null) {
                JsonNode values = prepared.dynamicParameters().path(NativeMediaProtocol.VALUES_PROPERTY);
                var field = nativeProfile.inputs().stream().filter(f -> f.media()
                        && version.id().toString().equals(values.path(f.key()).asText()))
                        .findFirst().orElseThrow(NativeMediaProfiles::invalid);
                pinRelay |= nativeProfile.protocol().usesMediaUrl(nativeProfile.profile(), field);
            }
            if (pinRelay) {
                Asset asset = assets.requireReadyMedia(owner, project,
                        UUID.fromString(version.content().path("assetId").asText()),
                        Asset.MediaKind.valueOf(mediaKind.name()));
                UUID relayProfile = relay.pinProfile(asset);
                if (relayProfile == null)
                    item.putNull("relayProfileId");
                else
                    item.put("relayProfileId", relayProfile.toString());
            }
        }
        return frozen;
    }

    private PreparedMedia prepare(UUID ownerId, UUID projectId, UUID artifactId,
            UUID canvasItemId, long expectedDraftVersion) {
        Artifact target = artifacts.get(ownerId, projectId, artifactId).artifact();
        CanvasItem canvasItem = canvasItems.requireArtifactItem(ownerId, projectId, canvasItemId);
        return prepare(ownerId, projectId, target, canvasItem, expectedDraftVersion, false);
    }

    private PreparedMedia prepare(UUID ownerId, UUID projectId, Artifact target,
            CanvasItem canvasItem, long expectedDraftVersion, boolean lockStyle) {
        requireTargetCard(target, canvasItem);
        if (target.archivedAt() != null)
            throw conflict(ApiMessage.of("api.direct-media-task-service.archived-cards-cannot-be-run"));
        Task.Kind kind = switch (target.kind()) {
            case IMAGE -> Task.Kind.IMAGE_GENERATION;
            case VIDEO -> Task.Kind.VIDEO_GENERATION;
            case AUDIO -> Task.Kind.AUDIO_GENERATION;
            default -> throw invalid(
                    ApiMessage.of("api.direct-media-task-service.only-picture-or-video-cards-can-be-run-directly"));
        };
        MediaDraft draft = drafts.get(ownerId, projectId, canvasItem.id());
        if (draft.version() != expectedDraftVersion)
            throw conflict(ApiMessage
                    .of("api.direct-media-task-service.the-draft-has-changed-please-check-the-save-status-and"));
        if (lockStyle)
            styles.lockForGeneration(draft.styleId());
        MediaStyleService.Snapshot style = styles.forGeneration(draft.styleId(), target.kind());
        var linkedPrompts = promptInputs.resolve(ownerId, projectId, canvasItem.id());
        String userRenderedPrompt = CanvasPromptInputService.compose(linkedPrompts, renderPrompt(draft));
        String renderedPrompt = MediaStyleService.compose(userRenderedPrompt, style);
        return prepareMedia(ownerId, projectId, draft, kind, capabilities.forDraft(draft.capabilityId(), kind),
                target, canvasItem, style, linkedPrompts, userRenderedPrompt, renderedPrompt,
                () -> projectAspectRatio(projects.get(ownerId, projectId).aspectRatio()), false);
    }

    private PreparedMedia prepareMedia(UUID ownerId, UUID projectId, MediaDraft draft, Task.Kind kind,
            MediaCapabilityBinding selected, Artifact target, CanvasItem canvasItem, MediaStyleService.Snapshot style,
            List<PromptInput> linkedPrompts, String userRenderedPrompt, String renderedPrompt,
            Supplier<String> fallbackAspectRatio, boolean studio) {
        var definition = capabilities.runningHubDefinition(selected);
        var nativeProfile = capabilities.nativeProfile(selected);
        var kling = capabilities.klingProfile(selected);
        if (kling != null) {
            String local = renderKlingPrompt(draft, kling);
            if (!linkedPrompts.isEmpty() && local.isBlank())
                local = KlingModels.inputs(kling).stream()
                        .filter(field -> field.effectiveSource() == RunningHubDefinition.Source.PROMPT)
                        .map(field -> field.defaultValue()).filter(java.util.Objects::nonNull).map(JsonNode::asText)
                        .findFirst().orElse("");
            userRenderedPrompt = CanvasPromptInputService.compose(linkedPrompts, local);
            renderedPrompt = MediaStyleService.compose(userRenderedPrompt, style);
        }
        if (nativeProfile != null) {
            String local = renderNativePrompt(draft, nativeProfile);
            if (!linkedPrompts.isEmpty() && local.isBlank())
                local = nativeProfile.inputs().stream()
                        .filter(field -> field.effectiveSource() == RunningHubDefinition.Source.PROMPT)
                        .map(field -> field.defaultValue()).filter(java.util.Objects::nonNull).map(JsonNode::asText)
                        .findFirst().orElse("");
            userRenderedPrompt = CanvasPromptInputService.compose(linkedPrompts, local);
            renderedPrompt = MediaStyleService.compose(userRenderedPrompt, style);
        }
        JsonNode configuredSettings = capabilities.settings(selected);
        var comfy = ComfyUiWorkflowDefinition.configured(configuredSettings)
                ? ComfyUiWorkflowDefinition.parse(mapper,
                        configuredSettings.get(ComfyUiWorkflowDefinition.SETTINGS_KEY), kind)
                : null;
        boolean dynamic = definition != null;
        boolean fullyDeclared = dynamic || kling != null || nativeProfile != null;
        boolean studioNamed = studio && (fullyDeclared || comfy != null);
        if (studio && !capabilities.inputPolicy(selected).supportedVideoInputModes()
                .contains(draft.videoInputMode().name())) {
            throw invalid(ApiMessage.of(
                    "api.direct-media-task-service.the-selected-video-capability-does-not-support-the-current-picture"));
        }
        if (style != null && (dynamic
                && definition.fields().stream()
                        .noneMatch(field -> field
                                .effectiveSource() == dev.agenvas.provider.domain.RunningHubDefinition.Source.PROMPT)
                || comfy != null && !comfy.maps(ComfyUiWorkflowDefinition.Source.PROMPT)
                || kling != null && KlingModels.inputs(kling).stream()
                        .noneMatch(field -> field.effectiveSource() == RunningHubDefinition.Source.PROMPT))) {
            throw new ApiProblemException(HttpStatus.BAD_REQUEST, "MEDIA_STYLE_PROMPT_UNSUPPORTED",
                    ApiMessage.of("api.media-style.title"), ApiMessage.of("api.media-style.prompt-unsupported"), false);
        }
        if (!linkedPrompts.isEmpty() && (comfy != null && !comfy.maps(ComfyUiWorkflowDefinition.Source.PROMPT)
                || nativeProfile != null && nativeProfile.inputs().stream()
                        .noneMatch(field -> field.effectiveSource() == RunningHubDefinition.Source.PROMPT)
                || kling != null && KlingModels.inputs(kling).stream()
                        .noneMatch(field -> field.effectiveSource() == RunningHubDefinition.Source.PROMPT))) {
            throw invalid(ApiMessage.of("api.canvas-prompt.unsupported"));
        }
        if (comfy != null && !comfy.maps(ComfyUiWorkflowDefinition.Source.PROMPT))
            renderedPrompt = "";
        if (!fullyDeclared && (comfy == null || comfy.maps(ComfyUiWorkflowDefinition.Source.PROMPT))
                && CanvasPromptInputService.compose(linkedPrompts, draft.prompt()).isBlank())
            throw invalid(
                    ApiMessage.of("api.direct-media-task-service.prompt-words-need-to-be-filled-in-before-running"));
        if (!fullyDeclared && kind == Task.Kind.VIDEO_GENERATION
                && draft.videoInputMode() == MediaDraft.VideoInputMode.START_END
                && (draft.mediaInputs().isEmpty()
                        || draft.mediaInputs().getFirst().role() != MediaDraft.InputRole.START_FRAME)) {
            throw invalid(ApiMessage
                    .of("api.direct-media-task-service.before-running-the-first-and-last-frame-video-you-need"));
        }
        if (!fullyDeclared && !studioNamed && kind == Task.Kind.VIDEO_GENERATION
                && draft.videoInputMode() == MediaDraft.VideoInputMode.GENERAL_REFERENCE
                && draft.mediaInputs().isEmpty()) {
            throw invalid(ApiMessage
                    .of("api.direct-media-task-service.the-all-in-one-reference-video-requires-at-least-one"));
        }
        Integer duration = draft.durationSeconds();
        if (kind == Task.Kind.VIDEO_GENERATION && duration == null
                && configuredSettings.has("defaultDurationSeconds")) {
            duration = configuredSettings.path("defaultDurationSeconds").intValue();
        }
        if (dynamic && duration == null) {
            var durationField = definition.fields().stream().filter(field -> field
                    .effectiveSource() == dev.agenvas.provider.domain.RunningHubDefinition.Source.DURATION_SECONDS)
                    .findFirst().orElse(null);
            if (durationField != null && durationField.defaultValue() != null && !durationField.defaultValue().isNull())
                duration = durationField.defaultValue().asInt();
        }
        if (kling != null && kind == Task.Kind.VIDEO_GENERATION) {
            if (KlingModels.motion(kling))
                duration = null;
            else if (duration == null)
                duration = KlingModels.inputs(kling).stream()
                        .filter(field -> field.effectiveSource() == RunningHubDefinition.Source.DURATION_SECONDS)
                        .map(field -> field.defaultValue().intValue()).findFirst().orElse(null);
        }
        if (nativeProfile != null && kind == Task.Kind.VIDEO_GENERATION) {
            var field = nativeProfile.inputs().stream()
                    .filter(f -> f.effectiveSource() == RunningHubDefinition.Source.DURATION_SECONDS).findFirst()
                    .orElse(null);
            if (field == null)
                duration = null;
            else if (duration == null && field.defaultValue() != null)
                duration = field.defaultValue().asInt();
        }
        if (studio && dynamic && definition.fields().stream()
                .noneMatch(field -> field.effectiveSource() == RunningHubDefinition.Source.DURATION_SECONDS)) {
            duration = null;
        }
        if (!fullyDeclared && kind == Task.Kind.VIDEO_GENERATION && duration == null) {
            throw invalid(ApiMessage
                    .of("api.direct-media-task-service.you-need-to-select-the-duration-before-running-the-video"));
        }
        int seconds = kind == Task.Kind.VIDEO_GENERATION && duration != null ? duration : 0;
        MediaCapabilityBinding binding = capabilities.resolve(selected.capabilityId(), kind, seconds);
        if (!selected.equals(binding))
            throw conflict(ApiMessage.of(
                    "api.direct-media-task-service.the-media-configuration-has-changed-please-refresh-and-try-again"));
        if (capabilities.isLocal(binding)) {
            throw invalid(ApiMessage
                    .of("api.direct-media-task-service.local-image-processing-capabilities-can-only-be-used-from-the"));
        }
        ObjectNode dynamicParameters = null;
        if (dynamic) {
            dynamicParameters = mapper.createObjectNode();
            ObjectNode dynamicValues = definition.values(mapper, draft.parameters(), renderPrompt(draft), duration,
                    true,
                    prompt -> CanvasPromptInputService.compose(linkedPrompts, prompt));
            ObjectNode baseDynamicValues = dynamicValues;
            var promptField = definition.fields().stream().filter(
                    field -> field.effectiveSource() == dev.agenvas.provider.domain.RunningHubDefinition.Source.PROMPT
                            && baseDynamicValues.hasNonNull(field.key()))
                    .findFirst();
            if (promptField.isPresent())
                userRenderedPrompt = dynamicValues.path(promptField.get().key()).asText();
            if (style != null)
                dynamicValues = definition.transformPromptValues(mapper, dynamicValues,
                        prompt -> MediaStyleService.compose(prompt, style));
            if (promptField.isPresent())
                renderedPrompt = dynamicValues.path(promptField.get().key()).asText();
            else if (!linkedPrompts.isEmpty())
                throw invalid(ApiMessage.of("api.canvas-prompt.unsupported"));
            dynamicParameters.set(dev.agenvas.provider.domain.RunningHubDefinition.VALUES_PROPERTY, dynamicValues);
            dev.agenvas.artifact.application.MediaDraftService.validateSlots(definition, dynamicParameters,
                    draft.mediaInputs(), true);
            if (studio) {
                duration = null;
                for (var field : definition.fields())
                    if (field.effectiveSource() == RunningHubDefinition.Source.DURATION_SECONDS
                            && dynamicValues.hasNonNull(field.key()))
                        duration = dynamicValues.path(field.key()).intValue();
            }
        } else if (nativeProfile != null) {
            JsonNode merged = capabilities.parameters(binding, draft.parameters());
            NativeMediaProfiles.validateDraft(nativeProfile, merged, renderedPrompt, duration, draft.mediaInputs(),
                    true, mapper);
            dynamicParameters = mapper.createObjectNode();
            dynamicParameters.set(NativeMediaProtocol.VALUES_PROPERTY,
                    NativeMediaProfiles.effectiveValues(nativeProfile, merged, renderedPrompt, duration, mapper));
            if (dynamicParameters.path(NativeMediaProtocol.VALUES_PROPERTY).path("smart_duration").asBoolean(false))
                duration = null;
            validateNativeLimits(draft, capabilities.inputPolicy(binding));
            var limits = capabilities.inputPolicy(binding);
            if (duration != null && (duration < limits.minimumSeconds() || duration > limits.maximumSeconds()))
                throw NativeMediaProfiles.invalid();
        } else if (kling != null) {
            JsonNode merged = capabilities.parameters(binding, draft.parameters());
            KlingModels.validateDraft(kling, merged, renderedPrompt, duration, draft.mediaInputs(), true);
            dynamicParameters = mapper.createObjectNode();
            dynamicParameters.set(KlingModels.VALUES_PROPERTY,
                    KlingModels.effectiveValues(kling, merged, renderedPrompt, duration, mapper));
            validateKlingLimits(draft, capabilities.inputPolicy(binding));
            var limits = capabilities.inputPolicy(binding);
            if (kind == Task.Kind.VIDEO_GENERATION && !KlingModels.motion(kling)
                    && (duration == null || duration < limits.minimumSeconds() || duration > limits.maximumSeconds()))
                throw KlingProtocol.invalid();
        } else if (comfy == null) {
            validateCapabilityInputs(kind, draft, capabilities.inputPolicy(binding),
                    capabilities.parameters(binding, draft.parameters()));
        }
        ObjectNode effectiveDynamicParameters = dynamicParameters;
        if (!linkedPrompts.isEmpty() && (nativeProfile != null
                && nativeProfile.inputs().stream()
                        .noneMatch(field -> field.effectiveSource() == RunningHubDefinition.Source.PROMPT
                                && preparedPromptPresent(effectiveDynamicParameters,
                                        NativeMediaProtocol.VALUES_PROPERTY, field.key()))
                || kling != null && KlingModels.inputs(kling).stream()
                        .noneMatch(field -> field.effectiveSource() == RunningHubDefinition.Source.PROMPT
                                && preparedPromptPresent(effectiveDynamicParameters, KlingModels.VALUES_PROPERTY,
                                        field.key())))) {
            throw invalid(ApiMessage.of("api.canvas-prompt.unsupported"));
        }
        if (!linkedPrompts.isEmpty() && renderedPrompt.length() > MediaDraftService.MAX_PROMPT_LENGTH) {
            throw invalid(ApiMessage.of("api.canvas-prompt.too-long", MediaDraftService.MAX_PROMPT_LENGTH));
        }
        if (!linkedPrompts.isEmpty() && !fullyDeclared && kind == Task.Kind.AUDIO_GENERATION
                && renderedPrompt.codePointCount(0,
                        renderedPrompt.length()) > AudioGenerationParameters.MAX_PROMPT_LENGTH) {
            throw invalid(ApiMessage
                    .of("api.direct-media-task-service.seed-audio-prompt-words-can-be-up-to-3000-characters"));
        }
        if (capabilities.inputPolicy(binding).platform() == dev.agenvas.provider.domain.MediaPlatform.COMFYUI
                && renderedPrompt.length() > MediaAdapterRegistry.COMFY_MAX_PROMPT_LENGTH) {
            throw new ApiProblemException(HttpStatus.BAD_REQUEST, "MEDIA_STYLE_PROMPT_TOO_LONG",
                    ApiMessage.of("api.media-style.title"), ApiMessage.of("api.media-style.prompt-too-long",
                            MediaAdapterRegistry.COMFY_MAX_PROMPT_LENGTH),
                    false);
        }
        ObjectNode comfyValues = null;
        if (comfy != null) {
            comfyValues = comfy.values(mapper, draft.parameters(), renderedPrompt, duration,
                    draft.mediaInputs().stream().filter(input -> input.role() == MediaDraft.InputRole.REFERENCE)
                            .map(MediaDraft.MediaInput::versionId).toList(),
                    true);
            ObjectNode slotParameters = mapper.createObjectNode();
            slotParameters.set(dev.agenvas.provider.domain.RunningHubDefinition.VALUES_PROPERTY, comfyValues);
            MediaDraftService.validateSlots(comfy.inputs(), slotParameters, draft.mediaInputs(), true);
        }
        validateReferenceAssets(ownerId, projectId, draft, binding, studio ? dynamicParameters : null);
        JsonNode parametersForControls = capabilities.parameters(binding, comfy == null
                ? draft.parameters()
                : ComfyUiWorkflowDefinition.standardParameters(draft.parameters()));
        ImageGenerationParameters imageParameters = !fullyDeclared && kind == Task.Kind.IMAGE_GENERATION
                ? ImageGenerationPreparation.parameters(parametersForControls, capabilities.inputPolicy(binding))
                : null;
        VideoGenerationParameters videoParameters = !fullyDeclared && kind == Task.Kind.VIDEO_GENERATION
                ? VideoGenerationParameters.parse(parametersForControls)
                : null;
        if (studio && videoParameters != null && VideoGenerationParameters.AUTO_ASPECT_RATIO
                .equals(videoParameters.aspectRatio())
                && (comfy == null || comfy.maps(ComfyUiWorkflowDefinition.Source.WIDTH))
                && !(MiniMaxH3Protocol.ADAPTER_ID.equals(binding.adapterId())
                        && draft.videoInputMode() != MediaDraft.VideoInputMode.TEXT)) {
            videoParameters = new VideoGenerationParameters(fallbackAspectRatio.get(),
                    videoParameters.videoResolution());
        }
        if (KlingProtocol.IMAGE_ADAPTER_ID.equals(binding.adapterId())
                || KlingProtocol.VIDEO_ADAPTER_ID.equals(binding.adapterId())) {
            KlingProtocol.validatePrompt(renderedPrompt, kind == Task.Kind.VIDEO_GENERATION);
        }
        String autodlResolution = null;
        String resolutionTier = null;
        if (nativeProfile != null)
            resolutionTier = nativeProfile.protocol().resolutionTier(nativeProfile.profile(),
                    dynamicParameters.path(NativeMediaProtocol.VALUES_PROPERTY));
        if (kling != null && kind == Task.Kind.VIDEO_GENERATION) {
            String nativeTier = dynamicParameters.path(KlingModels.VALUES_PROPERTY).path("resolution").asText();
            resolutionTier = "4k".equals(nativeTier) ? "2160p" : nativeTier;
        }
        if (videoParameters != null && videoParameters.videoResolution() != null
                && !AutoDlWorkflows.ADAPTER_ID.equals(binding.adapterId())
                && !MiniMaxH3Protocol.ADAPTER_ID.equals(binding.adapterId())
                && !KlingProtocol.VIDEO_ADAPTER_ID.equals(binding.adapterId()))
            throw invalid(ApiMessage.of("api.auto-dl-workflows.this-workflow-does-not-support-this-resolution"));
        if (MiniMaxH3Protocol.ADAPTER_ID.equals(binding.adapterId())) {
            resolutionTier = MiniMaxH3Protocol.resolution(videoParameters.videoResolution());
            videoParameters = new VideoGenerationParameters(videoParameters.aspectRatio(), resolutionTier);
        }
        if (KlingProtocol.VIDEO_ADAPTER_ID.equals(binding.adapterId())) {
            resolutionTier = KlingProtocol.resolution(videoParameters.videoResolution());
            videoParameters = new VideoGenerationParameters(videoParameters.aspectRatio(), resolutionTier);
        }
        if (AutoDlWorkflows.ADAPTER_ID.equals(binding.adapterId())) {
            var workflow = AutoDlWorkflows.require(configuredSettings);
            int audios = (int) draft.mediaInputs().stream()
                    .filter(reference -> reference.role() == MediaDraft.InputRole.AUDIO_REFERENCE).count();
            workflow.validate(renderedPrompt, seconds, draft.videoInputMode().name(),
                    draft.mediaInputs().size() - audios, audios);
            if ("START_END".equals(workflow.mode()) && draft.mediaInputs().stream()
                    .noneMatch(reference -> reference.role() == MediaDraft.InputRole.END_FRAME))
                throw invalid(ApiMessage
                        .of("api.direct-media-task-service.this-autodl-workflow-requires-first-and-last-frames"));
            String ratio = videoParameters.aspectRatio();
            if (VideoGenerationParameters.AUTO_ASPECT_RATIO.equals(ratio)) {
                ratio = fallbackAspectRatio.get();
            }
            resolutionTier = AutoDlWorkflows.selectedResolution(configuredSettings, videoParameters.videoResolution());
            autodlResolution = workflow.resolution(resolutionTier, ratio);
        }
        return new PreparedMedia(target, canvasItem, draft, kind, binding, definition,
                dynamicParameters, imageParameters, videoParameters, duration, configuredSettings,
                renderedPrompt, userRenderedPrompt, autodlResolution, resolutionTier, style, comfy, comfyValues, kling,
                nativeProfile,
                canvasItem == null
                        ? null
                        : characters.getObject().frozenBindings(ownerId, projectId, canvasItem.id()).deepCopy(),
                canvasItem == null
                        ? null
                        : mapper.valueToTree(characters.getObject().frozenContribution(ownerId, projectId,
                                canvasItem.id())),
                linkedPrompts, fallbackAspectRatio);
    }

    private PreparedMedia prepareComicDrama(UUID owner, UUID project, Task.Kind kind, MediaDraft draft,
            MediaCapabilityBinding binding) {
        projects.requireActiveProject(owner, project);
        String aspect = projectAspectRatio(projects.requireComicDramaProject(owner, project).aspectRatio());
        String prompt = renderPrompt(draft);
        return prepareMedia(owner, project, draft, kind, binding, null, null, null, List.of(),
                prompt, prompt, () -> aspect, false);
    }

    /** The drama operation owns admission, idempotency and the project lock. No editable canvas draft is created. */
    @Transactional(propagation = Propagation.MANDATORY)
    public Task runComicDrama(UUID owner, UUID project, Artifact target, MediaDraft draft,
            MediaCapabilityBinding binding, String commandKey) {
        if (!target.projectId().equals(project) || target.version() != 0 || target.kind() == Artifact.Kind.TEXT
                || !binding.capabilityId().equals(draft.capabilityId()))
            throw new IllegalArgumentException("Expected a fresh drama target and a pinned capability");
        Task.Kind kind = Task.Kind.valueOf(target.kind().name() + "_GENERATION");
        PreparedMedia prepared = prepareComicDrama(owner, project, kind, draft, binding);
        if (prepared.imageParameters() != null && prepared.imageParameters().generationCount() != 1)
            throw new IllegalArgumentException("Each accepted shot owns one task");
        var input = mapper.createObjectNode().put("schemaVersion", MEDIA_TASK_INPUT_SCHEMA_VERSION)
                .put(MediaExecutionSurface.PROPERTY, MediaExecutionSurface.COMIC_DRAMA.name())
                .put("initiator", Task.Initiator.USER_DIRECT.name())
                .put("artifactId", target.id().toString()).putNull("parentVersionId")
                .put("generationIndex", 0).put("generationCount", 1);
        freezeProviderTerms(owner, project, prepared, input);
        var frozen = freezeMediaInput(owner, project, prepared, true);
        frozen.putNull("parentVersionId");
        frozen.set("mentions", mapper.valueToTree(draft.mentions()));
        input.set("mediaInput", frozen);
        pinImageRelay(input, binding);
        var now = clock.instant();
        Task task = new Task(UUID.randomUUID(), project, null, commandKey, kind, Task.Status.READY, false,
                input, Sha256.hex(input.toString()), null, null, 1, now, null, null, 0, 0, null, now, now, null);
        tasks.create(task);
        tasks.bindMediaTask(task.id(), binding);
        tasks.createArtifactTarget(new TaskRepository.ArtifactTarget(task.id(), project, target.id(), null,
                target.version(), null));
        usage.reserveMediaTask(owner, task, COST_SOURCE, binding.connectionVersion());
        var payload = mapper.createObjectNode().put("taskId", task.id().toString())
                .put("artifactId", target.id().toString()).put("status", task.status().name());
        events.append(owner, project,
                new ProjectEventService.EventDraft("task.status.changed", TASK_EVENT_SCHEMA_VERSION,
                        task.id(), task.version(), payload));
        return task;
    }

    /** Quote and admission use the exact same preparation, including named slots and portrait fallbacks. */
    @Transactional(readOnly = true)
    public DetachedMediaPreview previewPreparedDraft(UUID owner, UUID project, Task.Kind kind, MediaDraft draft,
            MediaCapabilityBinding binding) {
        PreparedMedia prepared = prepareComicDrama(owner, project, kind, draft, binding);
        int taskCount = prepared.imageParameters() == null ? 1 : prepared.imageParameters().generationCount();
        Integer imageCount = taskCount;
        if (kind == Task.Kind.IMAGE_GENERATION && prepared.nativeProfile() != null)
            imageCount = prepared.nativeProfile()
                    .resultCount(prepared.dynamicParameters().path(NativeMediaProtocol.VALUES_PROPERTY));
        if (kind == Task.Kind.IMAGE_GENERATION && prepared.kling() != null)
            imageCount = KlingModels.resultCount(prepared.kling(),
                    prepared.dynamicParameters().path(KlingModels.VALUES_PROPERTY));
        JsonNode rates = dev.agenvas.provider.domain.MediaCapabilityConfiguration.price(prepared.configuredSettings(),
                prepared.resolutionTier());
        BigDecimal amount = null;
        String currency = null;
        if (rates != null && rates.isObject() && !prepared.configuredSettings().has("tokenPricing")) {
            currency = rates.path("currency").asText();
            BigDecimal perUnit = new BigDecimal(rates.path("amount").asText());
            amount = switch (rates.path("unit").asText()) {
                case "IMAGE" -> imageCount == null ? null : perUnit.multiply(BigDecimal.valueOf(imageCount));
                case "SECOND" -> {
                    BigDecimal seconds = null;
                    if (kind == Task.Kind.VIDEO_GENERATION && prepared.duration() != null)
                        seconds = BigDecimal.valueOf(prepared.duration())
                                .add(nativeBillableInputSeconds(owner, project, prepared));
                    if (kind == Task.Kind.AUDIO_GENERATION && prepared.definition() == null)
                        seconds = BigDecimal.valueOf(AudioGenerationParameters.MAX_GENERATION_SECONDS);
                    yield seconds == null ? null : perUnit.multiply(seconds);
                }
                default -> perUnit;
            };
        }
        return new DetachedMediaPreview(taskCount, prepared.duration(), amount, currency);
    }

    public record DetachedMediaPreview(int taskCount, Integer durationSeconds, BigDecimal estimatedCost,
            String currency) {
    }

    private static boolean preparedPromptPresent(ObjectNode parameters, String property, String key) {
        return parameters != null && parameters.path(property).hasNonNull(key);
    }

    private ComfyUiWorkflowDefinition.Dimensions comfyDimensions(PreparedMedia prepared) {
        var workflow = prepared.comfy();
        if (workflow == null)
            return null;
        String ratio = prepared.imageParameters() != null
                ? prepared.imageParameters().aspectRatio()
                : prepared.videoParameters().aspectRatio();
        if ("AUTO".equals(ratio) && workflow.maps(ComfyUiWorkflowDefinition.Source.WIDTH))
            ratio = prepared.fallbackAspectRatio().get();
        if (!workflow.maps(ComfyUiWorkflowDefinition.Source.WIDTH) && !"AUTO".equals(ratio))
            throw invalid(ApiMessage.of("api.comfy-workflow.invalid", "dimensions"));
        return workflow.dimensions(ratio);
    }

    private record PreparedMedia(Artifact target, CanvasItem canvasItem, MediaDraft draft,
            Task.Kind kind, MediaCapabilityBinding binding,
            dev.agenvas.provider.domain.RunningHubDefinition definition,
            ObjectNode dynamicParameters, ImageGenerationParameters imageParameters,
            VideoGenerationParameters videoParameters, Integer duration, JsonNode configuredSettings,
            String renderedPrompt, String userRenderedPrompt, String autodlResolution, String resolutionTier,
            MediaStyleService.Snapshot style, ComfyUiWorkflowDefinition comfy, ObjectNode comfyValues,
            KlingModels.Profile kling,
            NativeMediaProfiles.Selection nativeProfile, JsonNode characterBindings,
            JsonNode characterContribution, List<PromptInput> promptInputs, Supplier<String> fallbackAspectRatio) {
    }

    private ObjectNode nativeProviderParameters(PreparedMedia prepared) {
        ObjectNode result = mapper.createObjectNode();
        ObjectNode protocol = result.putObject("native");
        var p = prepared.nativeProfile().profile();
        protocol.put("adapterId", p.adapterId()).put("model", p.model()).put("operation", p.operation());
        protocol.set("values", prepared.dynamicParameters().path(NativeMediaProtocol.VALUES_PROPERTY).deepCopy());
        return result;
    }

    private void validateNativeLimits(MediaDraft draft, MediaAdapterRegistry.Declaration policy) {
        long videos = draft.mediaInputs().stream().filter(i -> i.role() == MediaDraft.InputRole.VIDEO_REFERENCE)
                .count();
        long audios = draft.mediaInputs().stream().filter(i -> i.role() == MediaDraft.InputRole.AUDIO_REFERENCE)
                .count();
        if (videos > policy.maxReferenceVideos() || audios > policy.maxReferenceAudios()
                || draft.mediaInputs().size() - videos - audios > policy.maxReferenceImages())
            throw NativeMediaProfiles.invalid();
    }

    private BigDecimal nativeBillableInputSeconds(UUID owner, UUID project, PreparedMedia prepared) {
        var selection = prepared.nativeProfile();
        if (selection == null)
            return BigDecimal.ZERO;
        var values = prepared.dynamicParameters().path(NativeMediaProtocol.VALUES_PROPERTY);
        java.util.Map<String, Asset> inputs = new java.util.HashMap<>();
        for (var field : selection.inputs())
            if (field.media() && NativeMediaProfiles.present(values, field.key())) {
                var version = artifacts.requireMediaVersionForTask(owner, project,
                        UUID.fromString(values.path(field.key()).asText()), Artifact.Kind.valueOf(field.type().name()));
                inputs.put(field.key(),
                        assets.requireReadyMedia(owner, project,
                                UUID.fromString(version.content().path("assetId").asText()),
                                Asset.MediaKind.valueOf(field.type().name())));
            }
        if (prepared.canvasItem() == null)
            selection.protocol().validatePrepared(selection.profile(), values, inputs);
        return selection.protocol().billableInputSeconds(selection.profile(), values, inputs);
    }

    private ObjectNode klingProviderParameters(PreparedMedia prepared) {
        ObjectNode result = mapper.createObjectNode();
        ObjectNode protocol = result.putObject("kling");
        protocol.put("model", prepared.kling().model());
        protocol.put("operation", prepared.kling().operation().name());
        protocol.set("values", prepared.dynamicParameters().path(KlingModels.VALUES_PROPERTY).deepCopy());
        return result;
    }

    private void validateKlingLimits(MediaDraft draft, MediaAdapterRegistry.Declaration policy) {
        long images = draft.mediaInputs().stream().filter(input -> input.role() == MediaDraft.InputRole.REFERENCE)
                .count();
        long videos = draft.mediaInputs().stream().filter(input -> input.role() == MediaDraft.InputRole.VIDEO_REFERENCE)
                .count();
        if (images > policy.maxReferenceImages() || videos > policy.maxReferenceVideos()
                || draft.mediaInputs().stream().anyMatch(input -> input.role() != MediaDraft.InputRole.REFERENCE
                        && input.role() != MediaDraft.InputRole.VIDEO_REFERENCE))
            throw KlingProtocol.invalid();
    }

    private ObjectNode effectiveParameters(PreparedMedia prepared) {
        ObjectNode effective = prepared.dynamicParameters() != null
                ? prepared.dynamicParameters().deepCopy()
                : prepared.imageParameters() != null
                        ? prepared.imageParameters().toJson(mapper)
                        : prepared.videoParameters() != null
                                ? prepared.videoParameters().toJson(mapper)
                                : AudioGenerationParameters.parse(
                                        capabilities.parameters(prepared.binding(), prepared.draft().parameters()))
                                        .toJson(mapper);
        if (prepared.comfyValues() != null)
            effective.set(dev.agenvas.provider.domain.RunningHubDefinition.VALUES_PROPERTY, prepared.comfyValues());
        return effective;
    }

    private static String projectAspectRatio(Project.AspectRatio ratio) {
        return switch (ratio) {
            case LANDSCAPE_16_9 -> VideoGenerationParameters.LANDSCAPE_ASPECT_RATIO;
            case PORTRAIT_9_16 -> VideoGenerationParameters.PORTRAIT_ASPECT_RATIO;
            case SQUARE_1_1 -> VideoGenerationParameters.SQUARE_ASPECT_RATIO;
        };
    }

    /** Resolve project-dependent AUTO before queueing; workers must not read a later project edit. */
    private ObjectNode fixedVideoProviderParameters(PreparedMedia prepared) {
        String adapter = prepared.binding().adapterId();
        if (!MediaAdapterRegistry.SEEDANCE_2.equals(adapter)
                && !("COMFY_VIDEO_V1".equals(adapter)
                        && !ComfyUiWorkflowDefinition.configured(prepared.configuredSettings())))
            return null;
        String ratio = prepared.videoParameters().aspectRatio();
        if (VideoGenerationParameters.AUTO_ASPECT_RATIO.equals(ratio))
            ratio = prepared.fallbackAspectRatio().get();
        return mapper.createObjectNode().put("aspectRatio", ratio);
    }

    private ObjectNode comfyProviderParameters(PreparedMedia prepared,
            ComfyUiWorkflowDefinition.Dimensions dimensions) {
        ObjectNode frozen = (ObjectNode) mapper.valueToTree(dimensions);
        frozen.set(dev.agenvas.provider.domain.RunningHubDefinition.VALUES_PROPERTY, prepared.comfyValues());
        return frozen;
    }

    /** Only trusted Agent approval sources can add provenance to a preflight hash. */
    public MediaPreflight preflightApproved(UUID ownerId, UUID projectId, UUID artifactId,
            UUID canvasItemId, long expectedDraftVersion, JsonNode creativeSkill) {
        MediaPreflight result = preflight(ownerId, projectId, artifactId, canvasItemId, expectedDraftVersion);
        if (creativeSkill == null || creativeSkill.isNull())
            return result;
        ObjectNode summary = (ObjectNode) result.safeSummary().deepCopy();
        summary.set("creativeSkill", creativeSkill.deepCopy());
        return new MediaPreflight(result.kind(), result.binding(),
                Sha256.hex(result.frozenInputHash() + "\n" + canonicalSkillSource(creativeSkill)), result.outputCount(),
                summary);
    }

    /** JSONB can reorder object fields between proposal and approval; array order remains semantic. */
    private JsonNode canonicalSkillSource(JsonNode source) {
        if (source.isObject()) {
            ObjectNode ordered = mapper.createObjectNode();
            source.propertyStream().sorted(java.util.Map.Entry.comparingByKey())
                    .forEach(field -> ordered.set(field.getKey(), canonicalSkillSource(field.getValue())));
            return ordered;
        }
        if (source.isArray()) {
            ArrayNode ordered = mapper.createArrayNode();
            source.forEach(value -> ordered.add(canonicalSkillSource(value)));
            return ordered;
        }
        return source;
    }

    /** Validates the exact proposal without creating cards, tasks, reservations or provider requests. */
    @Transactional(readOnly = true)
    public MediaPreflight preflight(UUID ownerId, UUID projectId, UUID artifactId,
            UUID canvasItemId, long expectedDraftVersion) {
        if (canvasItemId == null || expectedDraftVersion < 0) {
            throw invalid(
                    ApiMessage.of("api.direct-media-task-service.requires-a-valid-idempotency-key-and-draft-version"));
        }
        PreparedMedia prepared = prepare(ownerId, projectId, artifactId, canvasItemId, expectedDraftVersion);
        if (tasks.findOccupyingDirectMediaTask(projectId, canvasItemId).isPresent()) {
            throw conflict(
                    ApiMessage.of("api.task-service.this-media-card-already-has-tasks-queued-executed-or-pending"));
        }
        Integer klingCount = prepared.kling() == null
                ? null
                : KlingModels.resultCount(prepared.kling(),
                        prepared.dynamicParameters().path(KlingModels.VALUES_PROPERTY));
        Integer nativeCount = prepared.nativeProfile() == null
                ? null
                : prepared.nativeProfile()
                        .resultCount(prepared.dynamicParameters().path(NativeMediaProtocol.VALUES_PROPERTY));
        int outputCount = prepared.nativeProfile() != null
                ? nativeCount == null ? 1 : nativeCount
                : prepared.kling() != null
                        ? klingCount == null ? 1 : klingCount
                        : prepared.imageParameters() == null ? 1 : prepared.imageParameters().generationCount();
        JsonNode effectiveParameters = effectiveParameters(prepared);
        JsonNode pricing = dev.agenvas.provider.domain.MediaCapabilityConfiguration.price(
                prepared.configuredSettings(), prepared.resolutionTier());
        ObjectNode snapshot = mapper.createObjectNode();
        snapshot.put("schemaVersion", MEDIA_TASK_INPUT_SCHEMA_VERSION);
        snapshot.put("artifactId", artifactId.toString());
        snapshot.put("artifactVersion", prepared.target().version());
        snapshot.put("canvasItemId", canvasItemId.toString());
        if (prepared.canvasItem().selectedVersionId() == null)
            snapshot.putNull("parentVersionId");
        else
            snapshot.put("parentVersionId", prepared.canvasItem().selectedVersionId().toString());
        snapshot.put("resultSelectionEpoch", canvas.mediaSelectionEpoch(ownerId, projectId, canvasItemId));
        snapshot.put("draftVersion", expectedDraftVersion);
        snapshot.put("prompt", prepared.renderedPrompt());
        snapshot.put("structuralPrompt", prepared.draft().prompt());
        snapshot.set("promptInputs", mapper.valueToTree(prepared.promptInputs()));
        snapshot.set("style", mapper.valueToTree(prepared.style()));
        snapshot.set("parameters", effectiveParameters);
        var comfyDimensions = comfyDimensions(prepared);
        if (comfyDimensions != null)
            snapshot.set("providerParameters", comfyProviderParameters(prepared, comfyDimensions));
        var fixedVideoParameters = fixedVideoProviderParameters(prepared);
        if (fixedVideoParameters != null)
            snapshot.set("providerParameters", fixedVideoParameters);
        if (prepared.kling() != null)
            snapshot.set("providerParameters", klingProviderParameters(prepared));
        if (prepared.nativeProfile() != null) {
            snapshot.set("providerParameters", nativeProviderParameters(prepared));
            snapshot.put("nativeBillableInputSeconds", nativeBillableInputSeconds(ownerId, projectId, prepared));
        }
        snapshot.set("mediaInputs", mapper.valueToTree(prepared.draft().mediaInputs()));
        snapshot.set("mentions", mapper.valueToTree(prepared.draft().mentions()));
        // JSONB may reorder object fields; normalize snapshots before approval hashing.
        snapshot.set("characterBindings", canonicalSkillSource(prepared.characterBindings()));
        snapshot.set("characterContribution", canonicalSkillSource(prepared.characterContribution()));
        snapshot.set("binding", mapper.valueToTree(prepared.binding()));
        snapshot.put("kind", prepared.kind().name());
        snapshot.put("mode", prepared.kind() == Task.Kind.IMAGE_GENERATION
                ? "GENERAL_REFERENCE"
                : prepared.kind() == Task.Kind.AUDIO_GENERATION ? "TEXT" : prepared.draft().videoInputMode().name());
        if (prepared.duration() != null)
            snapshot.put("durationSeconds", prepared.duration());
        if (prepared.autodlResolution() != null)
            snapshot.put("providerResolution", prepared.autodlResolution());
        if (pricing != null)
            snapshot.set("mediaPricing", pricing);
        if (prepared.configuredSettings().has("tokenPricing"))
            snapshot.set("mediaTokenPricing", prepared.configuredSettings().get("tokenPricing").deepCopy());
        ObjectNode summary = mapper.createObjectNode();
        summary.put("kind", prepared.kind().name());
        summary.put("prompt", prepared.userRenderedPrompt());
        summary.set("promptInputs", mapper.valueToTree(prepared.promptInputs()));
        if (prepared.style() != null) {
            summary.put("styleId", prepared.style().id().toString());
            summary.put("styleName", prepared.style().name());
            summary.put("styleVersion", prepared.style().version());
        }
        summary.set("parameters", effectiveParameters.deepCopy());
        summary.put("capabilityId", prepared.binding().capabilityId().toString());
        summary.put("adapterId", prepared.binding().adapterId());
        summary.put("outputCount", outputCount);
        // Approval clients must see exactly which immutable material versions will be sent.
        summary.set("mediaInputs", mapper.valueToTree(prepared.draft().mediaInputs()));
        summary.set("characterBindings", prepared.characterBindings().deepCopy());
        summary.set("characterContribution", prepared.characterContribution().deepCopy());
        if (prepared.kind() == Task.Kind.VIDEO_GENERATION) {
            summary.put("videoInputMode", prepared.draft().videoInputMode().name());
        }
        if (prepared.duration() != null)
            summary.put("durationSeconds", prepared.duration());
        summary.put("priceUnknown", pricing == null || prepared.kling() != null
                && (prepared.kind() == Task.Kind.IMAGE_GENERATION && klingCount == null
                        || prepared.duration() == null && "SECOND".equals(pricing.path("unit").asText())));
        if (prepared.kling() != null && klingCount == null || prepared.nativeProfile() != null && nativeCount == null)
            summary.put("outputCountUnknown", true);
        if (prepared.nativeProfile() != null && (nativeCount == null
                || prepared.duration() == null && pricing != null && "SECOND".equals(pricing.path("unit").asText())))
            summary.put("priceUnknown", true);
        if (pricing != null)
            summary.set("mediaPricing", pricing.deepCopy());
        if (prepared.configuredSettings().has("tokenPricing"))
            summary.set("mediaTokenPricing", prepared.configuredSettings().get("tokenPricing").deepCopy());
        return new MediaPreflight(prepared.kind(), prepared.binding(), Sha256.hex(snapshot.toString()),
                outputCount, summary);
    }

    public record MediaPreflight(Task.Kind kind, MediaCapabilityBinding binding,
            String frozenInputHash, int outputCount, JsonNode safeSummary) {
    }

    /** Holds catalog rows throughout approval validation and task creation, closing configuration races. */
    @Transactional(propagation = Propagation.MANDATORY)
    public boolean lockApprovalBinding(MediaCapabilityBinding binding) {
        return binding != null && tasks.lockCurrentMediaBinding(binding);
    }

    /** Approval locks the selected visual preset before hashing and accepting its fixed output. */
    @Transactional(propagation = Propagation.MANDATORY)
    public void lockApprovalStyle(UUID ownerId, UUID projectId, UUID canvasItemId) {
        styles.lockForGeneration(drafts.get(ownerId, projectId, canvasItemId).styleId());
    }

    /** Accepts one image post-processing command while pinning the exact visible source version. */
    public Task runImageOperation(UUID ownerId, UUID projectId, UUID artifactId,
            UUID canvasItemId, UUID sourceVersionId, long expectedCanvasItemVersion,
            ImageOperation operation, String instruction, long expectedFunctionVersion, int expectedCapabilityVersion,
            List<UUID> referenceVersionIds, UUID maskAssetId, JsonNode requestedParameters,
            String commandKey) {
        return runImageOperation(ownerId, projectId, artifactId, canvasItemId, sourceVersionId,
                expectedCanvasItemVersion, operation, instruction, expectedFunctionVersion, expectedCapabilityVersion,
                referenceVersionIds, maskAssetId, null, requestedParameters, commandKey);
    }

    public Task runImageOperation(UUID ownerId, UUID projectId, UUID artifactId,
            UUID canvasItemId, UUID sourceVersionId, long expectedCanvasItemVersion,
            ImageOperation operation, String instruction, long expectedFunctionVersion, int expectedCapabilityVersion,
            List<UUID> referenceVersionIds, UUID maskAssetId, UUID markupAssetId, JsonNode requestedParameters,
            String commandKey) {
        if (canvasItemId == null || sourceVersionId == null || operation == null
                || expectedCanvasItemVersion < 0 || commandKey == null || commandKey.isBlank()
                || commandKey.length() > MAX_COMMAND_KEY_LENGTH) {
            throw invalid(ApiMessage.of(
                    "api.direct-media-task-service.requires-a-valid-image-action-card-version-and-idempotency-key"));
        }
        if (markupAssetId != null && (maskAssetId != null || operation != ImageOperation.SMART_EDIT))
            throw invalid(ApiMessage.of("api.image-markup.invalid-mode"));
        ImageOperationSpec operationSpec = ImageOperationSpec.parse(mapper, operation, requestedParameters);
        ObjectNode operationParameters = operationSpec.parameters();
        List<UUID> normalizedReferenceIds = referenceVersionIds == null
                ? List.of()
                : List.copyOf(referenceVersionIds);
        if (new HashSet<>(normalizedReferenceIds).size() != normalizedReferenceIds.size()) {
            throw invalid(ApiMessage
                    .of("api.direct-media-task-service.intelligent-editing-reference-pictures-cannot-be-repeated"));
        }
        if (operation != ImageOperation.SMART_EDIT
                && (!normalizedReferenceIds.isEmpty() || maskAssetId != null)) {
            throw invalid(ApiMessage.of(
                    "api.direct-media-task-service.only-smart-editing-supports-additional-reference-images-and-masks"));
        }
        ArrayNode requestedReferenceIds = mapper.createArrayNode();
        normalizedReferenceIds.forEach(id -> requestedReferenceIds.add(id.toString()));
        String normalizedInstruction = instruction == null ? "" : instruction.trim();
        if (normalizedInstruction.length() > MAX_IMAGE_OPERATION_INSTRUCTION_LENGTH)
            throw invalid(
                    ApiMessage.of("api.direct-media-task-service.edit-description-cannot-exceed-4000-characters"));
        if (operation.instructionRequired() && normalizedInstruction.isBlank()) {
            throw invalid(ApiMessage.of(
                    "api.direct-media-task-service.this-ai-image-processing-requires-filling-in-processing-instructions"));
        }
        if (expectedFunctionVersion < 0 || expectedCapabilityVersion < 1) {
            throw invalid(ApiMessage.of("api.media-function.invalid-request"));
        }
        ObjectNode request = mapper.createObjectNode().put("artifactId", artifactId.toString())
                .put("canvasItemId", canvasItemId.toString()).put("sourceVersionId", sourceVersionId.toString())
                .put("expectedCanvasItemVersion", expectedCanvasItemVersion).put("operation", operation.name())
                .put("instruction", normalizedInstruction).put("expectedFunctionVersion", expectedFunctionVersion)
                .put("expectedCapabilityVersion", expectedCapabilityVersion);
        request.set("referenceVersionIds", requestedReferenceIds);
        if (maskAssetId == null)
            request.putNull("maskAssetId");
        else
            request.put("maskAssetId", maskAssetId.toString());
        // Omit absent markup to preserve fingerprints of historical mask and unmarked commands.
        if (markupAssetId != null)
            request.put("markupAssetId", markupAssetId.toString());
        request.set("parameters", requestedParameters);
        // Compare parsed numbers with the JSONB replay representation (for example 2 and 2.0).
        JsonNode normalizedRequest = mapper.readTree(request.toString());
        // Remote masks are materialized before the event transaction acquires project locks.
        // Immutable READY bytes allow the acceptance transaction to recheck only identity and capability.
        if (maskAssetId != null && tasks.findDirectByStepKey(ownerId, projectId, commandKey).isEmpty()) {
            validateImageMask(ownerId, projectId, maskAssetId);
        }
        final int[] markupDimensions = markupAssetId != null
                && tasks.findDirectByStepKey(ownerId, projectId, commandKey).isEmpty()
                        ? validateImageMarkup(ownerId, projectId, sourceVersionId, markupAssetId)
                        : null;
        // Application media is materialized before the short acceptance transaction, just like masks.
        final ObjectNode costumeStyle = operation == ImageOperation.COSTUME_EXTRACT
                && tasks.findDirectByStepKey(ownerId, projectId, commandKey).isEmpty()
                        ? dev.agenvas.provider.application.CostumeExtractionReference.snapshot(mapper)
                        : null;
        return events.recordChange(ownerId, projectId, () -> {
            Task prior = tasks.findDirectByStepKey(ownerId, projectId, commandKey).orElse(null);
            if (prior != null) {
                if (!prior.input().path("imageOperationRequest").equals(normalizedRequest)) {
                    throw conflict(ApiMessage.of(
                            "api.direct-media-task-service.the-same-idempotent-keys-have-been-used-for-different-image"));
                }
                return ProjectEventService.Change.unchanged(prior);
            }
            Artifact target = artifacts.get(ownerId, projectId, artifactId).artifact();
            if (target.kind() != Artifact.Kind.IMAGE || target.archivedAt() != null) {
                throw invalid(ApiMessage.of(
                        "api.direct-media-task-service.image-processing-can-only-be-used-on-unarchived-image-cards"));
            }
            CanvasItem card = canvasItems.requireArtifactItem(ownerId, projectId, canvasItemId);
            if (!card.subjectId().equals(artifactId)
                    || !sourceVersionId.equals(card.selectedVersionId())) {
                throw conflict(ApiMessage.of(
                        "api.direct-media-task-service.the-current-image-of-the-card-has-changed-please-reprocess"));
            }
            if (card.version() != expectedCanvasItemVersion) {
                throw conflict(ApiMessage
                        .of("api.direct-media-task-service.the-card-has-changed-please-refresh-and-try-again"));
            }
            ArtifactVersion source = artifacts.requireImageVersionForTask(ownerId, projectId,
                    sourceVersionId);
            if (!source.artifactId().equals(artifactId)) {
                throw invalid(ApiMessage
                        .of("api.direct-media-task-service.the-processing-source-must-be-the-version-of-the-image"));
            }
            requireStaticImage(ownerId, projectId, source);
            if (operation == ImageOperation.RESIZE) {
                var sourceAsset = assets.requireReadyMedia(ownerId, projectId,
                        UUID.fromString(source.content().path("assetId").asText()), Asset.MediaKind.IMAGE);
                dev.agenvas.task.domain.ImageResizeSpec.parse(operationParameters)
                        .dimensions(sourceAsset.width(), sourceAsset.height());
            }
            MediaCapabilityBinding binding = functions.resolve(
                    dev.agenvas.provider.domain.MediaFunction.forImage(operation), expectedFunctionVersion);
            if (binding.capabilityVersion() != expectedCapabilityVersion) {
                throw new ApiProblemException(HttpStatus.CONFLICT, "MEDIA_CAPABILITY_CHANGED",
                        ApiMessage.of("api.media-function.title"), ApiMessage.of("api.media-function.conflict"), false);
            }
            UUID requestedCapabilityId = binding.capabilityId();
            var definition = capabilities.runningHubDefinition(binding);
            // Workflow fields own their scale; do not record an unseen local interpolation default.
            if (definition != null && operation == ImageOperation.UPSCALE)
                operationParameters.remove("scale");
            var inputPolicy = capabilities.inputPolicy(binding);
            if (1 + normalizedReferenceIds.size() + (costumeStyle == null ? 0 : 1) > inputPolicy.maxReferenceImages()) {
                throw invalid(ApiMessage.of(
                        "api.direct-media-task-service.the-selected-ai-image-capability-cannot-accept-this-many-reference"));
            }
            List<ArtifactVersion> referenceVersions = new ArrayList<>(
                    normalizedReferenceIds.size());
            for (UUID referenceVersionId : normalizedReferenceIds) {
                if (referenceVersionId.equals(sourceVersionId)) {
                    throw invalid(ApiMessage
                            .of("api.direct-media-task-service.the-source-image-is-already-the-first-input-for-smart"));
                }
                var reference = artifacts.requireImageVersionForTask(ownerId, projectId, referenceVersionId);
                requireStaticImage(ownerId, projectId, reference);
                referenceVersions.add(reference);
            }
            if (maskAssetId != null) {
                if (!inputPolicy.supportsImageMask()) {
                    throw invalid(ApiMessage.of(
                            "api.direct-media-task-service.the-selected-ai-picture-capability-does-not-support-explicit-mask"));
                }
                assets.requireReadyMedia(ownerId, projectId, maskAssetId, Asset.MediaKind.IMAGE);
            }
            if (markupAssetId != null) {
                if (!MediaAdapterRegistry.OPENAI_GPT_IMAGE_2.equals(binding.adapterId())
                        || !dev.agenvas.provider.domain.OpenAiImageOptions
                                .supportsMarkup(capabilities.settings(binding)))
                    throw invalid(ApiMessage.of("api.image-markup.unsupported-model"));
                assets.requireReadyMedia(ownerId, projectId, markupAssetId, Asset.MediaKind.IMAGE);
            }
            boolean transparentOutput = operationSpec.requiresTransparentOutput();
            if (transparentOutput && !inputPolicy.supportsTransparentBackground()) {
                throw invalid(ApiMessage.of(
                        "api.direct-media-task-service.the-selected-ai-picture-capability-does-not-support-transparent-background"));
            }
            // Read only on first acceptance: replay and Workers keep the original frozen content.
            String promptKey = operationSpec.promptKey();
            PromptService.Prompt functionPrompt = promptKey == null
                    ? null
                    : prompts.require(promptKey, PromptService.Kind.FUNCTION);
            String prompt = imageOperationPrompt(operation, operationSpec, normalizedInstruction,
                    functionPrompt, definition, referenceVersions.size(), maskAssetId != null);
            if (markupAssetId != null)
                prompt += " Use the separate annotation layer on image 1 to guide the requested edit. "
                        + "Remove the annotations from the finished image and preserve unmentioned details.";
            ObjectNode workflowParameters = imageWorkflowParameters(ownerId, projectId, source,
                    sourceVersionId, definition, requestedParameters, prompt);
            String outputRatio = operation == ImageOperation.OUTPAINT || operation == ImageOperation.THREE_VIEW
                    || operation == ImageOperation.COSTUME_EXTRACT
                            ? operationParameters.path("aspectRatio").asText()
                            : markupDimensions != null
                                    ? sourceAspectRatio(markupDimensions[0], markupDimensions[1],
                                            inputPolicy.supportedImageAspectRatios())
                                    : sourceAspectRatio(ownerId, projectId, source,
                                            inputPolicy.supportedImageAspectRatios());
            if (definition == null && !MediaAdapterRegistry.LOCAL_IMAGE_PROCESSOR.equals(binding.adapterId())
                    && !inputPolicy.supportedImageAspectRatios().contains(outputRatio)) {
                throw invalid(ApiMessage.of(
                        "api.image-generation-parameters.the-selected-image-capability-does-not-support-aspect-ratio",
                        outputRatio));
            }
            JsonNode operationSettings = capabilities.settings(binding);
            var outputParameters = ImageGenerationPreparation.operationParameters(mapper, binding.adapterId(),
                    inputPolicy, operationSettings, requestedParameters, outputRatio, transparentOutput);
            MediaDraft sourceDraft = drafts.get(ownerId, projectId, canvasItemId);
            CanvasItem outputCard = canvas.forkMediaDerivationWithinChange(ownerId, projectId,
                    canvasItemId, UUID.randomUUID(), sourceDraft.version(), 0,
                    creationMessages.text(operationSpec.resultLabel()));
            Instant now = clock.instant();
            ObjectNode input = mapper.createObjectNode();
            input.put("schemaVersion", IMAGE_OPERATION_INPUT_SCHEMA_VERSION);
            input.set("imageOperationRequest", normalizedRequest);
            input.put("functionVersion", expectedFunctionVersion);
            input.put("artifactId", artifactId.toString());
            input.put("sourceCanvasItemId", canvasItemId.toString());
            input.put("sourceCanvasItemVersion", expectedCanvasItemVersion);
            input.put("canvasItemId", outputCard.id().toString());
            input.put("canvasItemVersion", outputCard.version());
            input.put("resultSelectionEpoch", canvas.mediaSelectionEpoch(ownerId,
                    projectId, outputCard.id()));
            input.put("resultDraftVersion", drafts.get(ownerId, projectId, outputCard.id()).version());
            input.put("parentVersionId", sourceVersionId.toString());
            input.put("prompt", prompt);
            if (functionPrompt != null) {
                input.put("promptKey", functionPrompt.key());
                input.put("promptVersion", functionPrompt.version());
            }
            if (operationSettings.has("pricing")
                    && !MediaAdapterRegistry.LOCAL_IMAGE_PROCESSOR.equals(binding.adapterId())) {
                input.set("mediaPricing", operationSettings.get("pricing"));
            }
            input.put("workflowVersion", binding.adapterId() + ":" + binding.mappingSha256());
            ObjectNode frozenOperation = input.putObject("imageOperation");
            frozenOperation.put("name", operation.name());
            frozenOperation.put("sourceVersionId", sourceVersionId.toString());
            frozenOperation.put("capabilityId", requestedCapabilityId.toString());
            frozenOperation.put("instruction", normalizedInstruction);
            frozenOperation.set("referenceVersionIds", requestedReferenceIds.deepCopy());
            if (maskAssetId == null)
                frozenOperation.putNull("maskAssetId");
            else
                frozenOperation.put("maskAssetId", maskAssetId.toString());
            if (markupAssetId != null)
                frozenOperation.put("markupAssetId", markupAssetId.toString());
            frozenOperation.set("parameters", operationParameters.deepCopy());
            if (costumeStyle != null)
                frozenOperation.set("styleReference", costumeStyle.deepCopy());
            freezeImageOperationMediaInput(input, artifactId, sourceVersionId, operationSettings,
                    new PreparedImageOperation(binding, definition, prompt, outputParameters,
                            referenceVersions, workflowParameters));
            Task task = new Task(UUID.randomUUID(), projectId, null, commandKey,
                    Task.Kind.IMAGE_GENERATION, Task.Status.READY, false, input,
                    Sha256.hex(input.toString()), null, null, 1, now, null, null, 0, 0,
                    null, now, now, null);
            tasks.create(task);
            tasks.bindMediaTask(task.id(), binding);
            tasks.createArtifactTarget(new TaskRepository.ArtifactTarget(task.id(), projectId,
                    artifactId, sourceVersionId, target.version(), outputCard.id()));
            usage.reserveMediaTask(ownerId, task,
                    capabilities.isLocal(binding)
                            ? LOCAL_COST_SOURCE
                            : COST_SOURCE,
                    binding.connectionVersion());
            ObjectNode payload = mapper.createObjectNode();
            payload.put("taskId", task.id().toString());
            payload.put("artifactId", artifactId.toString());
            payload.put("canvasItemId", outputCard.id().toString());
            payload.put("sourceCanvasItemId", canvasItemId.toString());
            payload.put("status", task.status().name());
            payload.put("imageOperation", operation.name());
            events.append(ownerId, projectId, new ProjectEventService.EventDraft(
                    "task.status.changed", TASK_EVENT_SCHEMA_VERSION, task.id(), task.version(), payload));
            return ProjectEventService.Change.unchanged(task);
        }).value();
    }

    /** Function prompts are read only for first acceptance, then fixed in the Task snapshot. */
    private String imageOperationPrompt(ImageOperation operation, ImageOperationSpec spec,
            String instruction, PromptService.Prompt functionPrompt, RunningHubDefinition definition,
            int referenceCount, boolean masked) {
        String prompt = spec.prompt(instruction, functionPrompt == null ? null : functionPrompt.content());
        if (definition != null && (operation == ImageOperation.UPSCALE || operation == ImageOperation.DEPTH_MAP)) {
            prompt = creationMessages.text(operation.resultLabel()) + (instruction.isBlank() ? "" : ": " + instruction);
        }
        if (referenceCount > 0) {
            prompt += " Image 1 is the source to edit. Images 2 through " + (referenceCount + 1)
                    + " are additional visual references; use only the traits explicitly requested "
                    + "and keep unrelated source content unchanged.";
        }
        if (masked) {
            prompt += " Apply the requested change only in the transparent mask-guided area and "
                    + "preserve every unmasked pixel as closely as possible.";
        }
        return prompt;
    }

    /** The operation owns its source slot; client workflow parameters cannot replace it. */
    private ObjectNode imageWorkflowParameters(UUID ownerId, UUID projectId, ArtifactVersion source,
            UUID sourceVersionId, RunningHubDefinition definition, JsonNode requestedParameters, String prompt) {
        ObjectNode parameters = mapper.createObjectNode();
        if (definition == null) {
            if (requestedParameters.has(RunningHubDefinition.VALUES_PROPERTY))
                throw invalid(ApiMessage.of("api.media-function.invalid-request"));
            return parameters;
        }
        Asset sourceAsset = assets.requireReadyMedia(ownerId, projectId,
                UUID.fromString(source.content().path("assetId").asText()), Asset.MediaKind.IMAGE);
        if (sourceAsset.byteSize() > dev.agenvas.provider.infrastructure.RunningHubClient.MAX_UPLOAD_BYTES) {
            throw invalid(ApiMessage
                    .of("api.direct-media-task-service.a-single-piece-of-runninghub-material-cannot-exceed-30-mb"));
        }
        JsonNode dynamic = requestedParameters.path(RunningHubDefinition.VALUES_PROPERTY);
        if (!dynamic.isMissingNode() && !dynamic.isObject()) {
            throw invalid(ApiMessage.of("api.media-function.invalid-request"));
        }
        parameters.set(RunningHubDefinition.VALUES_PROPERTY,
                dynamic.isMissingNode() ? mapper.createObjectNode() : dynamic.deepCopy());
        var sourceField = definition.fields().stream().filter(RunningHubDefinition.Field::media)
                .findFirst().orElseThrow();
        parameters.withObject(RunningHubDefinition.VALUES_PROPERTY).put(sourceField.key(), sourceVersionId.toString());
        parameters.set(RunningHubDefinition.VALUES_PROPERTY,
                definition.values(mapper, parameters, prompt, null, true));
        return parameters;
    }

    /** Field and reference order are preserved because the accepted input JSON is hashed. */
    private void freezeImageOperationMediaInput(ObjectNode input, UUID artifactId, UUID sourceVersionId,
            JsonNode settings, PreparedImageOperation prepared) {
        ObjectNode frozen = input.putObject("mediaInput");
        if (ComfyUiWorkflowDefinition.configured(settings)) {
            var workflow = ComfyUiWorkflowDefinition.parse(mapper, settings.get(ComfyUiWorkflowDefinition.SETTINGS_KEY),
                    Task.Kind.IMAGE_GENERATION);
            workflow.requireReferences(1 + prepared.references().size());
            frozen.set("providerParameters", mapper.valueToTree(workflow.dimensions(prepared.output().aspectRatio())));
        }
        frozen.put("parentVersionId", sourceVersionId.toString());
        frozen.put("mode", MediaDraft.VideoInputMode.GENERAL_REFERENCE.name());
        frozen.put("prompt", prepared.prompt());
        frozen.put("renderedPrompt", prepared.prompt());
        frozen.set("parameters", prepared.output().toJson(mapper));
        frozen.put("capabilityId", prepared.binding().capabilityId().toString());
        frozen.put("capabilityVersion", prepared.binding().capabilityVersion());
        ArrayNode images = frozen.putArray("images");
        frozen.putArray("audios");
        ObjectNode image = images.addObject();
        image.put("artifactId", artifactId.toString());
        image.put("versionId", sourceVersionId.toString());
        image.put("role", MediaDraft.InputRole.REFERENCE.name());
        image.put("order", 0);
        int referenceOrder = 1;
        for (ArtifactVersion reference : prepared.references()) {
            ObjectNode referenceImage = images.addObject();
            referenceImage.put("artifactId", reference.artifactId().toString());
            referenceImage.put("versionId", reference.id().toString());
            referenceImage.put("role", MediaDraft.InputRole.REFERENCE.name());
            referenceImage.put("order", referenceOrder++);
        }
        pinImageRelay(input, prepared.binding());
        frozen.putArray("mentions");
        if (prepared.definition() != null) {
            input.put("providerProtocol", "RUNNINGHUB_V2");
            frozen.set("runningHubContract", mapper.valueToTree(prepared.definition().executionContract()));
            frozen.set("parameters", prepared.workflowParameters());
        }
    }

    private record PreparedImageOperation(MediaCapabilityBinding binding, RunningHubDefinition definition,
            String prompt, ImageGenerationParameters output, List<ArtifactVersion> references,
            ObjectNode workflowParameters) {
    }

    /** Only the fixed OpenAI Images protocol currently declares URL reference support. */
    private void pinImageRelay(ObjectNode input, MediaCapabilityBinding binding) {
        if (!MediaAdapterRegistry.OPENAI_GPT_IMAGE_2.equals(binding.adapterId())
                || input.path("mediaInput").path("images").isEmpty())
            return;
        UUID profile = relay.pinImageProfile();
        if (profile == null)
            input.putNull("imageRelayProfileId");
        else
            input.put("imageRelayProfileId", profile.toString());
    }

    /** Storage reads happen before project locks; acceptance rechecks immutable asset identity. */
    private int[] validateImageMarkup(UUID ownerId, UUID projectId, UUID sourceVersionId, UUID markupAssetId) {
        var version = artifacts.requireImageVersionForTask(ownerId, projectId, sourceVersionId);
        var source = assets.get(ownerId, projectId, UUID.fromString(version.content().path("assetId").asText()));
        var markup = assets.get(ownerId, projectId, markupAssetId);
        try {
            if (!"image/png".equals(markup.asset().contentType()))
                throw new IllegalArgumentException();
            var pair = dev.agenvas.provider.domain.OpenAiMarkupInput.prepare(
                    java.nio.file.Files.readAllBytes(source.path()),
                    java.nio.file.Files.readAllBytes(markup.path()));
            return new int[]{pair.width(), pair.height()};
        } catch (IOException | IllegalArgumentException invalidPair) {
            throw invalid(ApiMessage.of("api.image-markup.invalid-pair"));
        }
    }

    /** A provider mask is an immutable, project-scoped PNG with a real alpha channel. */
    private void validateImageMask(UUID ownerId, UUID projectId, UUID maskAssetId) {
        AssetService.AssetFile file = assets.get(ownerId, projectId, maskAssetId);
        Asset mask = file.asset();
        if (mask.mediaKind() != Asset.MediaKind.IMAGE
                || !"image/png".equals(mask.contentType())
                || mask.byteSize() < 1 || mask.byteSize() > OpenAiImage2Client.MAX_MASK_BYTES) {
            throw invalid(ApiMessage
                    .of("api.direct-media-task-service.smart-editing-masks-must-be-png-images-smaller-than-4"));
        }
        try {
            BufferedImage decoded = ImageIO.read(file.path().toFile());
            if (decoded == null || !decoded.getColorModel().hasAlpha()) {
                throw invalid(ApiMessage
                        .of("api.direct-media-task-service.smart-editing-masks-must-contain-a-transparency-channel"));
            }
        } catch (IOException unreadable) {
            throw invalid(ApiMessage.of("api.direct-media-task-service.smart-editing-masks-cannot-be-read"));
        }
    }

    private String sourceAspectRatio(UUID ownerId, UUID projectId, ArtifactVersion source, Set<String> supported) {
        UUID assetId = UUID.fromString(source.content().path("assetId").asText());
        Asset asset = assets.requireReadyMedia(ownerId, projectId, assetId,
                Asset.MediaKind.IMAGE);
        return sourceAspectRatio(asset.width(), asset.height(), supported);
    }

    private String sourceAspectRatio(int width, int height, Set<String> supported) {
        double actual = (double) width / height;
        return (supported.isEmpty() ? ImageGenerationParameters.ASPECT_RATIOS : supported).stream()
                .filter(ratio -> !ImageGenerationParameters.AUTO_ASPECT_RATIO.equals(ratio))
                .min(java.util.Comparator.comparingDouble(ratio -> {
                    String[] parts = ratio.split(":", 2);
                    double candidate = Double.parseDouble(parts[0])
                            / Double.parseDouble(parts[1]);
                    return Math.abs(Math.log(actual / candidate));
                })).orElse(ImageGenerationParameters.AUTO_ASPECT_RATIO);
    }

    /** Provider aliases follow named slots, never canvas order or a later reference edit. */
    private String renderNativePrompt(MediaDraft draft, NativeMediaProfiles.Selection selected) {
        JsonNode values = draft.parameters().path(NativeMediaProtocol.VALUES_PROPERTY);
        return DirectMediaPrompt.render(draft.prompt(), draft.mentions(), mention -> {
            String slot = selected.inputs().stream()
                    .filter(f -> f.media() && mention.versionId().toString().equals(values.path(f.key()).asText()))
                    .map(dev.agenvas.provider.domain.CreatorInputField::key).findFirst()
                    .orElseThrow(NativeMediaProfiles::invalid);
            return selected.protocol().renderMention(selected.profile(), values, slot);
        }, NativeMediaProfiles::invalid);
    }

    private String renderKlingPrompt(MediaDraft draft, KlingModels.Profile profile) {
        JsonNode values = draft.parameters().path(KlingModels.VALUES_PROPERTY);
        return DirectMediaPrompt.render(draft.prompt(), draft.mentions(), mention -> {
            String key = KlingModels.inputs(profile).stream().filter(field -> field.media()
                    && mention.versionId().toString().equals(values.path(field.key()).asText()))
                    .map(KlingModels.Field::key).findFirst().orElseThrow(KlingProtocol::invalid);
            if (profile.kind() == Task.Kind.IMAGE_GENERATION && KlingModels.omni(profile)) {
                int ordinal = 0;
                for (int slot = 1; slot <= 10; slot++)
                    if (KlingModels.present(values, "image_" + slot)) {
                        ordinal++;
                        if (key.equals("image_" + slot))
                            break;
                    }
                return "<<<image_" + ordinal + ">>>";
            }
            return "@" + key;
        }, KlingProtocol::invalid);
    }

    private String renderPrompt(MediaDraft draft) {
        return DirectMediaPrompt.render(draft.prompt(), draft.mentions(), mention -> "@" + switch (mention.role()) {
            case START_FRAME -> "Start Frame";
            case END_FRAME -> "End Frame";
            case REFERENCE -> "Image " + referenceNumber(draft, mention);
            case VIDEO_REFERENCE -> "Video " + referenceNumber(draft, mention);
            case AUDIO_REFERENCE ->
                (draft.videoInputMode() == null ? "音频" : "Audio ") + referenceNumber(draft, mention);
        }, () -> invalid(ApiMessage
                .of("api.direct-media-task-service.the-word-picture-label-is-damaged-please-save-the-draft")));
    }

    private int referenceNumber(MediaDraft draft, MediaDraft.PromptMention mention) {
        int number = 0;
        for (MediaDraft.MediaInput input : draft.mediaInputs()) {
            if (input.role() == mention.role())
                number++;
            if (input.versionId().equals(mention.versionId()) && input.role() == mention.role()) {
                return number;
            }
        }
        throw invalid(ApiMessage
                .of("api.direct-media-task-service.there-is-no-corresponding-image-input-for-the-prompt-word"));
    }

    /** External generation stops only while queued; fixed local editing can additionally signal its current process. */
    @Transactional
    public Task cancelQueued(UUID ownerId, UUID projectId, UUID taskId) {
        return events.recordChange(ownerId, projectId, () -> {
            Task current = tasks.find(ownerId, projectId, taskId)
                    .orElseThrow(() -> new ApiProblemException(HttpStatus.NOT_FOUND,
                            "RESOURCE_NOT_FOUND", ApiMessage.of("api.read-tool-service.task-does-not-exist"),
                            ApiMessage.of("api.direct-media-task-service.the-task-cannot-be-found"), false));
            if (current.runId() != null) {
                throw invalid(ApiMessage
                        .of("api.direct-media-task-service.direct-media-tasks-can-only-be-canceled-via-this-portal"));
            }
            if (current.status() == Task.Status.CANCELED) {
                return ProjectEventService.Change.unchanged(current);
            }
            if (current.isCancelableLocalProcessing() && current.cancelRequested()) {
                return ProjectEventService.Change.unchanged(current);
            }
            boolean changed = current.isCancelableLocalProcessing()
                    ? tasks.cancelLocalProcessing(current, clock.instant())
                    : tasks.cancelQueuedDirect(projectId, taskId, clock.instant());
            if (!changed) {
                throw conflict(ApiMessage.of(
                        "api.direct-media-task-service.the-task-submission-has-started-please-check-the-cancellation-option"));
            }
            Task canceled = tasks.find(ownerId, projectId, taskId).orElseThrow();
            if (canceled.status() == Task.Status.CANCELED)
                usage.releaseUnsubmittedMediaTask(ownerId, canceled);
            ObjectNode payload = mapper.createObjectNode();
            payload.put("taskId", taskId.toString());
            payload.put("status", canceled.status().name());
            payload.put("cancelRequested", canceled.cancelRequested());
            events.append(ownerId, projectId,
                    new ProjectEventService.EventDraft("task.status.changed", 1,
                            taskId, canceled.version(), payload));
            return ProjectEventService.Change.unchanged(canceled);
        }).value();
    }

    /** Draft callers hold the project lock; any unresolved external submission keeps the card busy. */
    @Transactional(readOnly = true)
    public void requireUnoccupied(UUID ownerId, UUID projectId, UUID artifactId, UUID canvasItemId) {
        Artifact target = artifacts.get(ownerId, projectId, artifactId).artifact();
        requireTargetCard(target, canvasItems.requireArtifactItem(ownerId, projectId, canvasItemId));
        if (tasks.findOccupyingDirectMediaTask(projectId, canvasItemId).isPresent())
            throw new ApiProblemException(HttpStatus.CONFLICT, "CANVAS_ITEM_BUSY",
                    ApiMessage.of("api.creative-artifact-tool-service.card-locked"),
                    ApiMessage.of("api.task-service.this-media-card-already-has-tasks-queued-executed-or-pending"),
                    false);
    }

    @Transactional(readOnly = true)
    public List<Task> list(UUID ownerId, UUID projectId, UUID artifactId, UUID canvasItemId) {
        artifacts.get(ownerId, projectId, artifactId);
        CanvasItem canvasItem = canvasItems.requireArtifactItem(ownerId, projectId, canvasItemId);
        if (!canvasItem.subjectId().equals(artifactId)) {
            throw invalid(
                    ApiMessage.of("api.direct-media-task-service.the-task-list-must-belong-to-the-canvas-card-of"));
        }
        return tasks.listMediaForCanvasItem(ownerId, projectId, canvasItemId);
    }

    @Transactional(readOnly = true)
    public TaskRepository.QueueStatus queueStatus(UUID ownerId, UUID projectId, UUID taskId) {
        Task task = tasks.find(ownerId, projectId, taskId)
                .orElseThrow(() -> new ApiProblemException(HttpStatus.NOT_FOUND,
                        "RESOURCE_NOT_FOUND", ApiMessage.of("api.read-tool-service.task-does-not-exist"),
                        ApiMessage.of("api.direct-media-task-service.the-task-cannot-be-found"), false));
        if (task.runId() != null) {
            throw invalid(ApiMessage.of("api.direct-media-task-service.this-task-is-not-a-direct-media-task"));
        }
        return tasks.queueStatus(taskId);
    }

    /** Checks library reference reuse with the same protocol rules as direct generation, without a task or provider call. */
    public void validateLibraryReference(UUID owner, UUID project, Artifact.Kind artifactKind, MediaDraft draft) {
        Task.Kind kind = switch (artifactKind) {
            case IMAGE -> Task.Kind.IMAGE_GENERATION;
            case VIDEO -> Task.Kind.VIDEO_GENERATION;
            case AUDIO -> Task.Kind.AUDIO_GENERATION;
            default -> throw invalid(
                    ApiMessage.of("api.direct-media-task-service.media-references-cannot-be-added-to-text-nodes"));
        };
        MediaCapabilityBinding binding = capabilities.forDraft(draft.capabilityId(), kind);
        var definition = capabilities.runningHubDefinition(binding);
        var comfy = capabilities.comfyWorkflowDefinition(binding);
        var nativeProfile = capabilities.nativeProfile(binding);
        var kling = capabilities.klingProfile(binding);
        if (definition != null) {
            definition.values(mapper, draft.parameters(), draft.prompt(), draft.durationSeconds(), false);
            MediaDraftService.validateSlots(definition, draft.parameters(), draft.mediaInputs(), false);
        } else if (comfy != null) {
            ObjectNode values = mapper.createObjectNode();
            values.set(RunningHubDefinition.VALUES_PROPERTY, comfy.values(mapper, draft.parameters(),
                    draft.prompt(), draft.durationSeconds(),
                    draft.mediaInputs().stream().filter(input -> input.role() == MediaDraft.InputRole.REFERENCE)
                            .map(MediaDraft.MediaInput::versionId).toList(),
                    false));
            MediaDraftService.validateSlots(comfy.inputs(), values, draft.mediaInputs(), false);
        } else if (nativeProfile != null) {
            NativeMediaProfiles.validateDraft(nativeProfile, capabilities.parameters(binding, draft.parameters()),
                    draft.prompt(), draft.durationSeconds(), draft.mediaInputs(), false, mapper);
            validateNativeLimits(draft, capabilities.inputPolicy(binding));
        } else if (kling != null) {
            KlingModels.validateDraft(kling, capabilities.parameters(binding, draft.parameters()),
                    draft.prompt(), draft.durationSeconds(), draft.mediaInputs(), false);
            validateKlingLimits(draft, capabilities.inputPolicy(binding));
        } else
            validateCapabilityInputs(kind, draft, capabilities.inputPolicy(binding),
                    capabilities.parameters(binding, draft.parameters()));
        validateReferenceAssets(owner, project, draft, binding);
    }

    private void validateCapabilityInputs(Task.Kind kind, MediaDraft draft,
            dev.agenvas.provider.domain.MediaAdapterRegistry.Declaration policy, JsonNode parametersJson) {
        long audioCount = draft.mediaInputs().stream()
                .filter(input -> input.role() == MediaDraft.InputRole.AUDIO_REFERENCE).count();
        long videoCount = draft.mediaInputs().stream()
                .filter(input -> input.role() == MediaDraft.InputRole.VIDEO_REFERENCE).count();
        if (videoCount > policy.maxReferenceVideos() || videoCount > 0 && (kind != Task.Kind.VIDEO_GENERATION
                || draft.videoInputMode() != MediaDraft.VideoInputMode.GENERAL_REFERENCE))
            throw invalid(ApiMessage.of("api.media-relay.video-input-limit", policy.maxReferenceVideos()));
        if (audioCount > policy.maxReferenceAudios())
            throw invalid(ApiMessage
                    .of("api.direct-media-task-service.the-selected-capability-does-not-support-this-number-of-audio"));
        if (kind == Task.Kind.AUDIO_GENERATION) {
            if (draft.prompt().codePointCount(0, draft.prompt().length()) > AudioGenerationParameters.MAX_PROMPT_LENGTH)
                throw invalid(ApiMessage
                        .of("api.direct-media-task-service.seed-audio-prompt-words-can-be-up-to-3000-characters"));
            long images = draft.mediaInputs().size() - audioCount;
            var parameters = dev.agenvas.artifact.domain.AudioGenerationParameters.parse(parametersJson);
            if (images > policy.maxReferenceImages()
                    || images > 0 && (audioCount > 0 || !parameters.speaker().isEmpty()))
                throw invalid(ApiMessage
                        .of("api.direct-media-task-service.audio-generation-can-refer-to-at-most-one-picture-and"));
            if (audioCount + (parameters.speaker().isEmpty() ? 0 : 1) > policy.maxReferenceAudios())
                throw invalid(ApiMessage
                        .of("api.direct-media-task-service.the-total-number-of-timbres-and-audio-references-can-be"));
            return;
        }
        if (kind == Task.Kind.IMAGE_GENERATION) {
            if (draft.mediaInputs().size() > policy.maxReferenceImages()) {
                throw invalid(ApiMessage.of(
                        "api.direct-media-task-service.the-selected-image-capability-accepts-at-most-reference-images",
                        policy.maxReferenceImages()));
            }
            return;
        }
        String mode = draft.videoInputMode().name();
        if (!policy.supportedVideoInputModes().contains(mode)) {
            throw invalid(ApiMessage.of(
                    "api.direct-media-task-service.the-selected-video-capability-does-not-support-the-current-picture"));
        }
        if (!policy.supportsEndFrame()
                && draft.mediaInputs().stream().anyMatch(input -> input.role() == MediaDraft.InputRole.END_FRAME)) {
            throw invalid(ApiMessage
                    .of("api.direct-media-task-service.the-selected-video-capability-does-not-support-end-frames"));
        }
        if (draft.mediaInputs().size() - audioCount - videoCount > policy.maxReferenceImages()) {
            throw invalid(ApiMessage.of(
                    "api.direct-media-task-service.the-selected-video-capability-accepts-at-most-image-inputs",
                    policy.maxReferenceImages()));
        }
    }

    /** Existing image tools emit static output, so never silently discard an animation. */
    private void requireStaticImage(UUID ownerId, UUID projectId, ArtifactVersion version) {
        var asset = assets.requireReadyMedia(ownerId, projectId,
                UUID.fromString(version.content().path("assetId").asText()), Asset.MediaKind.IMAGE);
        ImageGenerationPreparation.requireStaticImage(asset);
    }

    /** Reject known protocol limits before creating a task or reserving usage. */
    private void validateReferenceAssets(UUID ownerId, UUID projectId, MediaDraft draft,
            MediaCapabilityBinding binding) {
        validateReferenceAssets(ownerId, projectId, draft, binding, null);
    }

    private void validateReferenceAssets(UUID ownerId, UUID projectId, MediaDraft draft,
            MediaCapabilityBinding binding, ObjectNode effectiveDynamicParameters) {
        for (var input : draft.mediaInputs()) {
            if (MediaDraftService.mediaKind(input.role()) == Artifact.Kind.IMAGE)
                requireStaticImage(ownerId, projectId,
                        artifacts.requireImageVersionForTask(ownerId, projectId, input.versionId()));
        }
        boolean seed = MediaAdapterRegistry.SEED_AUDIO_1.equals(binding.adapterId());
        boolean ark = MediaAdapterRegistry.SEEDANCE_2.equals(binding.adapterId());
        if (capabilities.comfyWorkflowDefinition(binding) != null) {
            for (var input : draft.mediaInputs()) {
                var kind = MediaDraftService.mediaKind(input.role());
                var version = artifacts.requireMediaVersionForTask(ownerId, projectId, input.versionId(), kind);
                var asset = assets.requireReadyMedia(ownerId, projectId,
                        UUID.fromString(version.content().path("assetId").asText()),
                        Asset.MediaKind.valueOf(kind.name()));
                ComfyUiWorkflowDefinition.validateMediaAsset(asset);
            }
            return;
        }
        if (MediaAdapterRegistry.RUNNINGHUB_ADAPTERS.contains(binding.adapterId())) {
            for (var input : draft.mediaInputs()) {
                var version = artifacts.requireMediaVersionForTask(ownerId, projectId, input.versionId(),
                        dev.agenvas.artifact.application.MediaDraftService.mediaKind(input.role()));
                Asset asset = assets.requireReadyMedia(ownerId, projectId,
                        UUID.fromString(version.content().path("assetId").asText()),
                        Asset.MediaKind.valueOf(
                                dev.agenvas.artifact.application.MediaDraftService.mediaKind(input.role()).name()));
                if (asset.byteSize() > dev.agenvas.provider.infrastructure.RunningHubClient.MAX_UPLOAD_BYTES)
                    throw invalid(ApiMessage.of(
                            "api.direct-media-task-service.a-single-piece-of-runninghub-material-cannot-exceed-30-mb"));
            }
            return;
        }
        var nativeProfile = capabilities.nativeProfile(binding);
        if (nativeProfile != null) {
            JsonNode values = effectiveDynamicParameters == null
                    ? NativeMediaProfiles.effectiveValues(nativeProfile,
                            capabilities.parameters(binding, draft.parameters()), draft.prompt(),
                            draft.durationSeconds(),
                            mapper)
                    : effectiveDynamicParameters.path(NativeMediaProtocol.VALUES_PROPERTY);
            for (var field : nativeProfile.inputs())
                if (field.media() && NativeMediaProfiles.present(values, field.key())) {
                    var version = artifacts.requireMediaVersionForTask(ownerId, projectId,
                            UUID.fromString(values.path(field.key()).asText()),
                            Artifact.Kind.valueOf(field.type().name()));
                    nativeProfile.protocol().validateSource(nativeProfile.profile(), field.key(), version);
                    var asset = assets.requireReadyMedia(ownerId, projectId,
                            UUID.fromString(version.content().path("assetId").asText()),
                            Asset.MediaKind.valueOf(field.type().name()));
                    nativeProfile.protocol().validateMetadata(nativeProfile.profile(), field.key(), asset, values);
                }
            return;
        }
        var klingProfile = capabilities.klingProfile(binding);
        if (klingProfile != null) {
            JsonNode values = effectiveDynamicParameters == null
                    ? KlingModels.effectiveValues(klingProfile, capabilities.parameters(binding, draft.parameters()),
                            draft.prompt(), draft.durationSeconds(), mapper)
                    : effectiveDynamicParameters.path(KlingModels.VALUES_PROPERTY);
            for (var field : KlingModels.inputs(klingProfile))
                if (field.media() && KlingModels.present(values, field.key())) {
                    UUID versionId = UUID.fromString(values.path(field.key()).asText());
                    var version = artifacts.requireMediaVersionForTask(ownerId, projectId, versionId,
                            Artifact.Kind.valueOf(field.type().name()));
                    var asset = assets.requireReadyMedia(ownerId, projectId,
                            UUID.fromString(version.content().path("assetId").asText()),
                            Asset.MediaKind.valueOf(field.type().name()));
                    KlingModels.validateMetadata(klingProfile, field.key(), asset, values);
                }
            return;
        }
        boolean autodl = AutoDlWorkflows.ADAPTER_ID.equals(binding.adapterId());
        boolean minimax = MiniMaxH3Protocol.ADAPTER_ID.equals(binding.adapterId());
        boolean kling = KlingProtocol.IMAGE_ADAPTER_ID.equals(binding.adapterId())
                || KlingProtocol.VIDEO_ADAPTER_ID.equals(binding.adapterId());
        if (!seed && !ark && !autodl && !minimax && !kling)
            return;
        // Reserve JSON/prompt/negative-prompt and three signed-video URL overheads before loading bytes.
        long minimaxInlineBytes = 6L * (draft.prompt().length() + 8_000) + 32_768;
        long autodlTotalBytes = 0;
        long audioDuration = 0;
        long videoDuration = 0;
        int videoCount = 0;
        int imageCount = 0;
        int audioCount = 0;
        for (var reference : draft.mediaInputs()) {
            boolean audio = reference.role() == MediaDraft.InputRole.AUDIO_REFERENCE;
            boolean video = reference.role() == MediaDraft.InputRole.VIDEO_REFERENCE;
            var version = artifacts.requireMediaVersionForTask(ownerId, projectId, reference.versionId(),
                    video ? Artifact.Kind.VIDEO : audio ? Artifact.Kind.AUDIO : Artifact.Kind.IMAGE);
            Asset asset = assets.requireReadyMedia(ownerId, projectId,
                    UUID.fromString(version.content().path("assetId").asText()),
                    video ? Asset.MediaKind.VIDEO : audio ? Asset.MediaKind.AUDIO : Asset.MediaKind.IMAGE);
            if (kling)
                KlingProtocol.validateMetadata(asset, KlingProtocol.VIDEO_ADAPTER_ID.equals(binding.adapterId()));
            if (minimax) {
                MiniMaxH3Protocol.validateMetadata(asset);
                if (!video)
                    minimaxInlineBytes += 4 * ((asset.byteSize() + 2) / 3);
                if (minimaxInlineBytes > MiniMaxH3Protocol.MAX_REQUEST_BYTES)
                    throw MiniMaxH3Protocol.invalid();
            }
            if (autodl) {
                autodlTotalBytes += asset.byteSize();
                if (asset.byteSize() > AutoDlWorkflows.MAX_REFERENCE_BYTES
                        || autodlTotalBytes > AutoDlWorkflows.MAX_TOTAL_REFERENCE_BYTES
                        || audio && !Set.of("audio/mpeg", "audio/wav", "audio/flac").contains(asset.contentType()))
                    throw invalid(ApiMessage.of(
                            "api.direct-media-task-service.autodl-reference-assets-are-limited-to-15-mib-each-and"));
            }
            if (video) {
                videoCount++;
                videoDuration += asset.durationMs();
                if (ark)
                    dev.agenvas.provider.domain.SeedanceVideoReferences.validateMetadata(asset);
                continue;
            }
            if (!audio) {
                imageCount++;
                if (seed && asset.byteSize() > AudioGenerationParameters.MAX_REFERENCE_BYTES)
                    throw invalid(ApiMessage
                            .of("api.direct-media-task-service.seed-audio-reference-image-size-is-10-mib-maximum"));
                continue;
            }
            audioCount++;
            audioDuration += asset.durationMs();
            if (seed && (asset.byteSize() > AudioGenerationParameters.MAX_REFERENCE_BYTES
                    || asset.durationMs() > AudioGenerationParameters.MAX_REFERENCE_DURATION_MS))
                throw invalid(ApiMessage
                        .of("api.direct-media-task-service.seed-audio-the-maximum-size-of-a-single-reference-audio"));
            if (ark && (asset.byteSize() > MediaAdapterRegistry.SEEDANCE_MAX_AUDIO_BYTES
                    || asset.durationMs() < MediaAdapterRegistry.SEEDANCE_MIN_AUDIO_DURATION_MS
                    || asset.durationMs() > MediaAdapterRegistry.SEEDANCE_MAX_AUDIO_DURATION_MS
                    || !Set.of("audio/mpeg", "audio/wav").contains(asset.contentType())))
                throw invalid(ApiMessage.of(
                        "api.direct-media-task-service.seedance-audio-reference-supports-mp3-wav-only-2-15-seconds"));
        }
        if (minimax && (videoDuration > MiniMaxH3Protocol.MAX_REFERENCE_DURATION_MS
                || audioDuration > MiniMaxH3Protocol.MAX_REFERENCE_DURATION_MS))
            throw MiniMaxH3Protocol.invalid();
        if (ark && videoDuration > MediaAdapterRegistry.SEEDANCE_MAX_VIDEO_DURATION_MS)
            throw invalid(ApiMessage.of("api.media-relay.video-duration-limit"));
        if (ark && audioCount > 0 && (imageCount + videoCount == 0
                || draft.videoInputMode() != MediaDraft.VideoInputMode.GENERAL_REFERENCE
                || audioDuration > MediaAdapterRegistry.SEEDANCE_MAX_AUDIO_DURATION_MS))
            throw invalid(ApiMessage
                    .of("api.direct-media-task-service.seedance-audio-reference-must-be-in-full-reference-mode-with"));
    }

    private static ApiProblemException invalid(ApiMessage detail) {
        return new ApiProblemException(HttpStatus.BAD_REQUEST, "VALIDATION_ERROR",
                ApiMessage.of("api.direct-media-task-service.invalid-media-task-input"), detail, false);
    }

    private static ApiProblemException conflict(ApiMessage detail) {
        return new ApiProblemException(HttpStatus.CONFLICT, "DIRECT_MEDIA_CONFLICT",
                ApiMessage.of("api.direct-media-task-service.conflicting-media-assignments"), detail, true);
    }
}
