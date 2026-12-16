package dev.agenvas.provider.application;

import dev.agenvas.audit.application.CallLogService;
import dev.agenvas.audit.domain.CallLog;
import dev.agenvas.asset.application.AssetService;
import dev.agenvas.asset.domain.Asset;
import dev.agenvas.provider.domain.AttemptContext;
import dev.agenvas.provider.domain.MediaAdapter;
import dev.agenvas.provider.domain.MediaAdapterRegistry;
import dev.agenvas.provider.domain.ProviderFailure;
import dev.agenvas.provider.domain.MediaCapabilityBinding;
import dev.agenvas.provider.domain.MediaPayload;
import dev.agenvas.provider.domain.MediaPlatform;
import dev.agenvas.provider.domain.ProviderResultManifest;
import dev.agenvas.provider.domain.RunningHubDefinition.OutputKind;
import dev.agenvas.provider.domain.Submission;
import dev.agenvas.shared.error.ApiProblemException;
import dev.agenvas.shared.error.ProviderFailureCodes;
import dev.agenvas.task.application.ImageGenerationPreparation;
import dev.agenvas.task.application.TaskService;
import dev.agenvas.task.domain.MediaExecutionSurface;
import dev.agenvas.task.domain.Task;
import dev.agenvas.task.domain.VideoOperation;
import java.io.FilterInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.List;
import java.util.UUID;
import java.util.function.Supplier;
import org.springframework.stereotype.Component;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.node.ObjectNode;

/** Routes only version-pinned media work through installed fixed Java adapters. */
@Component
public class MediaExecutionWorker {
    private static final Logger LOGGER = LoggerFactory.getLogger(MediaExecutionWorker.class);

    private final TaskService tasks;
    private final CallLogService callLogs;
    private final MediaCapabilityService catalog;
    private final MediaAdapterRegistry adapters;
    private final AssetService assets;
    private final ObjectMapper mapper;
    private final LocalVideoProcessor videoProcessor;
    private final MediaLeaseHeartbeat leases;
    private final java.time.Clock clock;

    public MediaExecutionWorker(TaskService tasks, MediaCapabilityService catalog,
            MediaAdapterRegistry adapters, AssetService assets, ObjectMapper mapper, CallLogService callLogs,
            LocalVideoProcessor videoProcessor, MediaLeaseHeartbeat leases, java.time.Clock clock) {
        this.callLogs = callLogs;
        this.tasks = tasks;
        this.catalog = catalog;
        this.adapters = adapters;
        this.assets = assets;
        this.mapper = mapper;
        this.videoProcessor = videoProcessor;
        this.leases = leases;
        this.clock = clock;
    }

    /** The claim and checkpoint are short transactions; provider traffic happens afterward. */
    public int submitOnce(String workerId) {
        List<Task> claimed = tasks.claimBoundMedia(workerId, 1);
        for (Task task : claimed) {
            try (var renewal = leases.open(task, workerId)) {
                MediaCapabilityBinding binding = tasks.mediaBinding(task).orElseThrow();
                int seconds = task.kind() == Task.Kind.VIDEO_GENERATION
                        ? task.input().path("durationSeconds").asInt(-1)
                        : 0;
                if (!catalog.isCurrentBinding(binding, task.kind(), seconds)) {
                    tasks.blockPreSubmission(task, workerId, "MEDIA_CAPABILITY_CHANGED");
                    continue;
                }
                MediaAdapter adapter;
                try {
                    adapter = adapters.require(binding.adapterId());
                } catch (RuntimeException unavailable) {
                    tasks.blockPreSubmission(task, workerId, "PROVIDER_UNSUPPORTED_CAPABILITY");
                    continue;
                }
                UUID ownerId = tasks.ownerForWorker(task);
                if (MediaExecutionSurface.isVideoStudio(task) && !studioFramesAreStatic(ownerId, task)) {
                    tasks.blockStaleInput(task, workerId);
                    continue;
                }
                AttemptContext preflight = new AttemptContext(task, binding, ownerId, null, null);
                String preflightFailure = adapter.preflightFailure(preflight);
                if (preflightFailure != null) {
                    tasks.blockPreSubmission(task, workerId, preflightFailure);
                    continue;
                }
                UUID requestKey;
                try {
                    requestKey = tasks.beginSubmission(task, workerId, binding);
                } catch (ApiProblemException problem) {
                    if ("TASK_INPUT_STALE".equals(problem.code())
                            || "TASK_PROJECT_ARCHIVED".equals(problem.code())
                            || "MEDIA_CAPABILITY_CHANGED".equals(problem.code())) {
                        tasks.blockPreSubmission(task, workerId, problem.code());
                        continue;
                    }
                    throw problem;
                }
                AttemptContext attempt = new AttemptContext(task, binding, ownerId,
                        requestKey.toString(), null);
                renewal.checkActive();
                // A network exception leaves SUBMITTING for lease expiry and UNKNOWN recovery.
                Submission result = callLogs.record(descriptor(task, binding, CallLog.Operation.SUBMIT),
                        () -> adapter.submit(attempt), resultValue -> callOutcome(resultValue, null));
                requireActive(renewal, result);
                recordSubmission(task, workerId, attempt, result);
            }
        }
        return claimed.size();
    }

    private boolean studioFramesAreStatic(UUID ownerId, Task task) {
        try {
            for (var frame : task.input().path("mediaInput").path("images")) {
                ImageGenerationPreparation.requireStaticImage(assets.requireReadyMedia(ownerId, task.projectId(),
                        UUID.fromString(frame.path("assetId").asText()), Asset.MediaKind.IMAGE));
            }
            return true;
        } catch (ApiProblemException | IllegalArgumentException unavailable) {
            return false;
        }
    }

    /** Query accepted original IDs or resume confirmed local archives; neither path can submit generation. */
    public int pollOnce(String workerId) {
        List<Task> claimed = tasks.claimBoundMediaPolls(workerId, 1);
        for (Task task : claimed) {
            try (var renewal = leases.open(task, workerId)) {
                MediaCapabilityBinding binding = tasks.mediaBinding(task).orElseThrow();
                if (task.hasStudioImageResult()) {
                    renewal.checkActive();
                    String requestKey = task.output().path(Task.STUDIO_IMAGE_RESULT_PROPERTY).path("requestKey")
                            .asText();
                    finishStudioImageArchive(new AttemptContext(task, binding, tasks.ownerForWorker(task), requestKey,
                            null), workerId);
                    continue;
                }
                MediaAdapter adapter = adapters.require(binding.adapterId());
                AttemptContext attempt = new AttemptContext(task, binding,
                        tasks.ownerForWorker(task), null, task.providerRequestId());
                Submission result;
                renewal.checkActive();
                try {
                    var savedManifest = tasks.providerResultManifest(task);
                    result = savedManifest.isPresent()
                            ? new Submission.CompletedResults(savedManifest.get())
                            : callLogs.record(descriptor(task, binding, CallLog.Operation.POLL),
                                    () -> adapter.reconcile(attempt),
                                    resultValue -> callOutcome(resultValue, task.providerRequestId()));
                } catch (RuntimeException transientFailure) {
                    renewal.checkActive();
                    finishPollFailure(attempt, workerId, adapter, transientFailure);
                    continue;
                }
                requireActive(renewal, result);
                switch (result) {
                    case Submission.Pending pending ->
                        tasks.deferProviderPoll(task, workerId, pending.nextActionAt());
                    case Submission.Completed completed ->
                        finishPolledPayload(attempt, workerId, adapter, completed.payload());
                    case Submission.CompletedArtifact completed ->
                        completeArtifact(attempt, workerId, completed.content());
                    case Submission.CompletedResults completed ->
                        finishPolledManifest(attempt, workerId, adapter, completed.manifest());
                    case Submission.Rejected rejected -> {
                        recordDiagnostic(attempt, workerId, rejected.providerFailure());
                        tasks.fail(task, workerId, rejected.code());
                    }
                    case Submission.Blocked blocked -> tasks.blockProviderPoll(task, workerId,
                            blocked.code());
                    case Submission.Unknown ignored ->
                        tasks.retryProviderPoll(task, workerId, "PROVIDER_POLL_TECHNICAL_FAILURE");
                    case Submission.AcceptedResults ignored ->
                        tasks.retryProviderPoll(task, workerId, "PROVIDER_PROTOCOL_INVALID");
                    case Submission.Accepted ignored ->
                        tasks.deferProviderPoll(task, workerId, clock.instant().plusSeconds(5));
                }
            }
        }
        return claimed.size();
    }

    /** A completed response still owns its HTTP stream when a concurrent heartbeat loses the lease. */
    private void requireActive(MediaLeaseHeartbeat.Scope renewal, Submission result) {
        try {
            renewal.checkActive();
        } catch (MediaLeaseHeartbeat.LeaseLost lost) {
            if (result instanceof Submission.Completed completed) {
                try {
                    completed.payload().close();
                } catch (IOException closeFailure) {
                    lost.addSuppressed(closeFailure);
                }
            }
            throw lost;
        }
    }

    private void finishPolledPayload(AttemptContext attempt, String workerId, MediaAdapter adapter,
            MediaPayload payload) {
        ObjectNode content;
        try {
            content = archive(attempt, payload);
        } catch (RuntimeException archiveFailure) {
            finishPollFailure(attempt, workerId, adapter, archiveFailure);
            return;
        }
        // Payload polling retries byte archival, but final Task write failures still propagate.
        completeArtifact(attempt, workerId, content);
    }

    private void finishPolledManifest(AttemptContext attempt, String workerId, MediaAdapter adapter,
            ProviderResultManifest manifest) {
        Task task = attempt.lease();
        try {
            if (tasks.providerResultManifest(task).isEmpty()) {
                tasks.checkpointProviderResults(task, workerId, manifest);
            }
            List<TaskService.ArchivedProviderResult> results;
            try {
                results = archiveResults(attempt, adapter, manifest);
            } catch (RuntimeException downloadFailure) {
                if (!adapter.classifyPollFailure(downloadFailure).refreshLocations())
                    throw downloadFailure;
                // Refresh the original task once per archive attempt. No path here can submit a new generation.
                var refreshed = adapter.refreshResults(attempt, manifest);
                tasks.refreshProviderResultUrls(task, workerId, manifest, refreshed);
                manifest = refreshed;
                results = archiveResults(attempt, adapter, refreshed);
            }
            tasks.succeedWithArtifacts(task, workerId, withSilentVideo(attempt, results), manifest.usage());
        } catch (RuntimeException archiveFailure) {
            finishPollFailure(attempt, workerId, adapter, archiveFailure);
        }
    }

    private void finishPollFailure(AttemptContext attempt, String workerId, MediaAdapter adapter,
            RuntimeException failure) {
        Task task = attempt.lease();
        var classified = adapter.classifyPollFailure(failure);
        recordDiagnostic(attempt, workerId, classified.diagnostic());
        if (classified.permanentCode() != null)
            tasks.blockProviderPoll(task, workerId, classified.permanentCode());
        else
            tasks.retryProviderPoll(task, workerId, "PROVIDER_POLL_TECHNICAL_FAILURE");
    }

    private void recordDiagnostic(AttemptContext attempt, String workerId, ProviderFailure failure) {
        adapters.publicDiagnostic(attempt.binding().adapterId(), failure)
                .ifPresent(diagnostic -> tasks.recordProviderFailure(attempt.lease(), workerId, diagnostic));
    }

    private CallLogService.CallDescriptor descriptor(Task task, MediaCapabilityBinding binding,
            CallLog.Operation operation) {
        var snapshot = catalog.pinnedSnapshot(binding);
        var spec = mapper.readTree(snapshot.specJson());
        String model = spec.path("settings").path("model").asText("");
        if (model.isEmpty())
            model = spec.path("modelId").asText(null);
        if (model == null)
            model = spec.path("settings").path("workflowId").asText(null);
        if (model == null)
            model = spec.path("settings").path("checkpoint").asText(null);
        if (model == null)
            model = spec.path("settings").path("diffusionModel").asText(null);
        boolean mock = snapshot.connection().platform() == MediaPlatform.MOCK;
        return new CallLogService.CallDescriptor(task.projectId(), task.id(), task.runId(), null,
                task.kind() == Task.Kind.AUDIO_GENERATION
                        ? CallLog.Kind.AUDIO
                        : task.kind() == Task.Kind.IMAGE_GENERATION ? CallLog.Kind.IMAGE : CallLog.Kind.VIDEO,
                operation, binding.adapterId(), model, mock);
    }

    private CallLogService.CallOutcome callOutcome(Submission result, String originalRequestId) {
        return switch (result) {
            case Submission.Accepted accepted -> CallLogService.CallOutcome.succeeded(accepted.requestId());
            case Submission.AcceptedResults accepted -> CallLogService.CallOutcome.succeeded(accepted.requestId());
            case Submission.Rejected rejected -> new CallLogService.CallOutcome(
                    CallLog.Status.FAILED, originalRequestId, rejected.code());
            case Submission.Blocked blocked -> new CallLogService.CallOutcome(
                    CallLog.Status.FAILED, originalRequestId, blocked.code());
            case Submission.Unknown unknown -> new CallLogService.CallOutcome(
                    CallLog.Status.UNKNOWN, originalRequestId, unknown.code());
            default -> CallLogService.CallOutcome.succeeded(originalRequestId);
        };
    }

    private void recordSubmission(Task task, String workerId, AttemptContext attempt,
            Submission result) {
        switch (result) {
            case Submission.AcceptedResults accepted ->
                tasks.waitForProviderWithResults(task, workerId, accepted.requestId(), accepted.manifest());
            case Submission.Accepted accepted -> tasks.waitForProvider(task, workerId,
                    accepted.requestId(), clock.instant().plusSeconds(5));
            case Submission.Completed completed -> {
                if (task.kind() == Task.Kind.IMAGE_GENERATION && MediaExecutionSurface.isImageStudio(task))
                    finishStudioImagePayload(attempt, workerId, completed.payload());
                else
                    completeArtifact(attempt, workerId, archive(attempt, completed.payload()));
            }
            case Submission.CompletedArtifact completed ->
                completeArtifact(attempt, workerId, completed.content());
            case Submission.Rejected rejected -> {
                recordDiagnostic(attempt, workerId, rejected.providerFailure());
                if (rejected.silentClips().isEmpty())
                    tasks.rejectSubmission(task, workerId, rejected.code());
                else
                    tasks.rejectSilentComposition(task, workerId, rejected.silentClips());
            }
            case Submission.Unknown unknown -> {
                recordDiagnostic(attempt, workerId, unknown.providerFailure());
                // 拿到「无法确认外部是否完成」的确定结论时就立即按原因码判定，不再让用户
                // 盯着「正在提交」空等整个租约。租约若已在调用期间过期（例如租约被配得
                // 短于客户端超时），兜底扫描会接手同一条记录，这里不把它当成错误抛出。
                if (!tasks.markSubmissionUnknown(task, workerId, unknown.code())) {
                    LOGGER.warn("Uncertain submission left to the recovery scan: lease expired");
                }
            }
            case Submission.CompletedResults ignored ->
                throw new IllegalStateException("Results require an acknowledged provider task ID");
            case Submission.Pending ignored -> throw new IllegalStateException(
                    "Submission cannot be pending without an accepted request ID");
            case Submission.Blocked ignored -> throw new IllegalStateException(
                    "Submission cannot be blocked after external submission");
        }
    }

    /** A confirmed one-shot image response is owned here, including if its checkpoint or deferral fails. */
    private void finishStudioImagePayload(AttemptContext attempt, String workerId, MediaPayload payload) {
        ObjectNode content;
        try (payload) {
            tasks.checkpointStudioImageResult(attempt.lease(), workerId, attempt.requestKey(),
                    payload.providerMetadata());
            try {
                // Asset storage owns its supplier stream. Lend it a close-shield so this outer scope remains
                // the sole owner of the original response, including checkpoint and deferral failures.
                InputStream borrowed = new FilterInputStream(payload.stream()) {
                    @Override
                    public void close() {
                        // The enclosing MediaPayload owns the original response.
                    }
                };
                Asset asset = assets.archiveTaskImage(attempt.ownerId(), attempt.lease().projectId(),
                        attempt.lease().id(), () -> borrowed);
                content = completedContent(attempt, asset, payload.providerMetadata());
            } catch (RuntimeException archiveFailure) {
                tasks.waitForStudioImageArchive(attempt.lease(), workerId);
                return;
            }
        } catch (IOException failure) {
            throw new IllegalStateException("Cannot close media response", failure);
        }
        // A failed final transaction leaves both the confirmed checkpoint and deterministic files recoverable.
        completeArtifact(attempt, workerId, content);
    }

    /** No adapter is resolved or invoked here. Only private bytes already saved for this Task can resume. */
    private void finishStudioImageArchive(AttemptContext attempt, String workerId) {
        ObjectNode content;
        try {
            var saved = assets.recoverTaskImage(attempt.ownerId(), attempt.lease().projectId(), attempt.lease().id());
            content = saved.isEmpty()
                    ? null
                    : completedContent(attempt, saved.get(), attempt.lease().output()
                            .path(Task.STUDIO_IMAGE_RESULT_PROPERTY).path("providerMetadata"));
        } catch (RuntimeException archiveFailure) {
            tasks.retryProviderPoll(attempt.lease(), workerId, ProviderFailureCodes.STUDIO_IMAGE_ARCHIVE_RETRY);
            return;
        }
        // Keep Task state writes outside the storage catch: a lost lease is not an archive retry.
        if (content == null) {
            tasks.blockProviderPoll(attempt.lease(), workerId, ProviderFailureCodes.STUDIO_IMAGE_ARCHIVE_MISSING);
            return;
        }
        completeArtifact(attempt, workerId, content);
    }

    private void completeArtifact(AttemptContext attempt, String workerId, tools.jackson.databind.JsonNode content) {
        Task task = attempt.lease();
        List<TaskService.ArchivedProviderResult> results;
        try {
            results = withSilentVideo(attempt, List.of(new TaskService.ArchivedProviderResult(0,
                    dev.agenvas.artifact.domain.Artifact.Kind.valueOf(task.kind().name().replace("_GENERATION", "")),
                    true, content)));
        } catch (RuntimeException processingFailure) {
            if (attempt.originalRequestId() != null)
                tasks.retryProviderPoll(task, workerId, "LOCAL_VIDEO_PROCESSING_FAILED");
            else
                tasks.rejectSubmission(task, workerId, "LOCAL_VIDEO_PROCESSING_FAILED");
            return;
        }
        var imageUsage = dev.agenvas.provider.domain.MediaAdapterRegistry.OPENAI_GPT_IMAGE_2
                .equals(attempt.binding().adapterId())
                        ? content.path("parameters").get("providerUsage")
                        : null;
        tasks.succeedWithArtifacts(task, workerId, results, imageUsage);
    }

    /** Cloud audio extraction also keeps a local, lossless silent copy of the original pinned video. */
    private List<TaskService.ArchivedProviderResult> withSilentVideo(AttemptContext attempt,
            List<TaskService.ArchivedProviderResult> results) {
        if (!attempt.lease().input().has(VideoOperation.SILENT_VIDEO_TARGET))
            return results;
        var separated = new java.util.ArrayList<>(results);
        separated.add(new TaskService.ArchivedProviderResult(results.size(),
                dev.agenvas.artifact.domain.Artifact.Kind.VIDEO, false, videoProcessor.silentVideoResult(attempt)));
        return List.copyOf(separated);
    }

    private List<TaskService.ArchivedProviderResult> archiveResults(AttemptContext attempt, MediaAdapter adapter,
            ProviderResultManifest manifest) {
        List<TaskService.ArchivedProviderResult> archived = new java.util.ArrayList<>();
        try (var downloads = adapter.openResultDownloads(attempt)) {
            for (var result : manifest.results()) {
                // This is an archive identity, not a new Task or a new provider generation.
                UUID archiveId = UUID.nameUUIDFromBytes(
                        ("agenvas:provider-output:v1:" + attempt.lease().id() + ":" + result.ordinal())
                                .getBytes(java.nio.charset.StandardCharsets.UTF_8));
                Supplier<InputStream> input = () -> downloads.download(result).stream();
                Asset asset = archiveAsset(attempt, archiveId, result.kind(), input);
                ObjectNode content = MediaResult.providerContent(mapper, attempt, asset);
                content.withObject("parameters").put("providerOutputOrdinal", result.ordinal())
                        .put("providerOutputNodeId", result.nodeId());
                content.withObject("parameters").set("providerUsage", manifest.usage());
                addNativeMetadata(attempt, content, result.providerMetadata());
                archived.add(new TaskService.ArchivedProviderResult(result.ordinal(),
                        dev.agenvas.artifact.domain.Artifact.Kind.valueOf(result.kind().name()), result.primary(),
                        content));
            }
        }
        return List.copyOf(archived);
    }

    private Asset archiveAsset(AttemptContext attempt, UUID archiveId, OutputKind kind,
            Supplier<InputStream> input) {
        return switch (kind) {
            case IMAGE -> assets.archiveTaskImage(attempt.ownerId(), attempt.lease().projectId(), archiveId, input);
            case AUDIO -> assets.archiveTaskAudio(attempt.ownerId(), attempt.lease().projectId(), archiveId, input);
            case VIDEO -> assets.archiveTaskVideo(attempt.ownerId(), attempt.lease().projectId(), archiveId, input);
        };
    }

    /** Only provider result identity and layer annotations may enter public artifact content. */
    private void addNativeMetadata(AttemptContext attempt, ObjectNode content,
            tools.jackson.databind.JsonNode metadata) {
        if (metadata == null || !metadata.isObject()
                || !dev.agenvas.provider.domain.NativeMediaProfiles.supports(attempt.binding().adapterId()))
            return;
        ObjectNode safe = mapper.createObjectNode();
        String fileName = metadata.path("fileName").asText("");
        if ("GOOGLE_VEO".equals(attempt.binding().adapterId()) && fileName.matches("files/[A-Za-z0-9_-]{1,180}")) {
            safe.put("fileName", fileName).put("adapterId", attempt.binding().adapterId());
            var profile = catalog.nativeProfile(attempt.binding());
            safe.put("model", profile.profile().model())
                    .put("connectionId", attempt.binding().connectionId().toString())
                    .put("connectionVersion", attempt.binding().connectionVersion());
            content.withObject("parameters").set("nativeProviderResult", safe);
        }
        if ("ARK_SEEDREAM_IMAGE".equals(attempt.binding().adapterId())) {
            for (String key : java.util.List.of("z_index", "name", "description", "bounding_box")) {
                var value = metadata.get(key);
                if (value != null && (value.isIntegralNumber() || value.isTextual() && value.asText().length() <= 4000
                        || "bounding_box".equals(key) && safeLayerBox(value)))
                    safe.set(key, value);
            }
            if (!safe.isEmpty())
                content.withObject("parameters").set("providerLayer", safe);
        }
    }

    private static boolean safeLayerBox(tools.jackson.databind.JsonNode value) {
        if (!value.isObject() || !value.propertyNames().equals(java.util.Set.of("absolute", "normalized")))
            return false;
        for (String key : java.util.List.of("absolute", "normalized")) {
            var points = value.path(key);
            if (!points.isArray() || points.size() != 4)
                return false;
            for (var point : points)
                if (!point.isIntegralNumber() || !point.canConvertToInt() || point.asInt() < 0
                        || "normalized".equals(key) && point.asInt() > 1000)
                    return false;
        }
        return true;
    }

    /** Archive bytes by task identity before committing the immutable artifact version. */
    private ObjectNode archive(AttemptContext attempt, MediaPayload payload) {
        try (payload) {
            return archiveOpenPayload(attempt, payload);
        } catch (IOException failure) {
            throw new IllegalStateException("Cannot close media response", failure);
        }
    }

    private ObjectNode archiveOpenPayload(AttemptContext attempt, MediaPayload payload) {
        Task task = attempt.lease();
        OutputKind kind = task.kind() == Task.Kind.IMAGE_GENERATION
                ? OutputKind.IMAGE
                : task.kind() == Task.Kind.AUDIO_GENERATION ? OutputKind.AUDIO : OutputKind.VIDEO;
        Asset asset = archiveAsset(attempt, task.id(), kind, payload::stream);
        return completedContent(attempt, asset, payload.providerMetadata());
    }

    private ObjectNode completedContent(AttemptContext attempt, Asset asset, tools.jackson.databind.JsonNode metadata) {
        ObjectNode content = MediaResult.providerContent(mapper, attempt, asset);
        addNativeMetadata(attempt, content, metadata);
        if (MediaAdapterRegistry.OPENAI_GPT_IMAGE_2.equals(attempt.binding().adapterId())
                && metadata != null && metadata.path("imageTokenUsage").isObject())
            content.withObject("parameters").set("providerUsage", metadata.path("imageTokenUsage").deepCopy());
        return content;
    }
}
