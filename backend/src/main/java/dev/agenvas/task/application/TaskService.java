package dev.agenvas.task.application;

import dev.agenvas.shared.crypto.Sha256;
import dev.agenvas.shared.i18n.ApiMessage;
import dev.agenvas.run.application.AgentRunService;
import dev.agenvas.run.domain.AgentRun;
import dev.agenvas.project.application.ProjectService;
import dev.agenvas.project.domain.Project;
import dev.agenvas.event.application.ProjectEventService;
import dev.agenvas.event.application.ProjectEventRecorded;
import dev.agenvas.artifact.application.ArtifactService;
import dev.agenvas.artifact.application.MediaDraftService;
import dev.agenvas.artifact.domain.Artifact;
import dev.agenvas.artifact.domain.MediaDraft;
import dev.agenvas.artifact.domain.VideoGenerationParameters;
import dev.agenvas.canvas.application.CanvasService;
import dev.agenvas.task.domain.Task;
import dev.agenvas.task.domain.MediaExecutionSurface;
import dev.agenvas.task.domain.VideoOperation;
import dev.agenvas.provider.application.ArchivedMediaRecovery;
import dev.agenvas.provider.domain.AttemptContext;
import dev.agenvas.provider.domain.MediaCapabilityBinding;
import dev.agenvas.provider.application.PinnedMediaPublications;
import dev.agenvas.provider.domain.MediaAdapterRegistry;
import dev.agenvas.provider.domain.MediaAdapterRegistry.PublicDiagnostic;
import dev.agenvas.provider.domain.ProviderResultManifest;
import dev.agenvas.provider.domain.RunningHubDefinition;
import dev.agenvas.task.domain.ProviderAttempt;
import dev.agenvas.shared.error.ApiProblemException;
import dev.agenvas.shared.lifecycle.ShutdownGate;
import dev.agenvas.usage.application.UsageService;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.regex.Pattern;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ThreadLocalRandom;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.context.event.EventListener;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.node.ArrayNode;
import tools.jackson.databind.node.ObjectNode;

/** 创建带固定输入的任务，并通过租约 epoch 约束 Worker 的每次状态写入。 */
@Service
public class TaskService {

    private static final Logger LOGGER = LoggerFactory.getLogger(TaskService.class);
    private static final Pattern PREFLIGHT_CODE = Pattern.compile("[A-Z][A-Z0-9_]{0,119}");
    public static final String AGENT_STREAM_PROPERTY = "assistantStream";
    /** 公开回答投影允许 8 MiB 文本，配合模型响应预算；JSON 协议封装另由 LLM 模块校验。 */
    private static final int MAX_AGENT_STREAM_BYTES = 8 * 1024 * 1024;
    private static final long FIRST_STREAM_CHUNK = 0;

    public enum AgentStreamStatus {
        STREAMING, COMPLETED, INTERRUPTED
    }

    private static final int MAX_TASK_KEY_LENGTH = 160;
    private static final int MAX_ERROR_CODE_LENGTH = 120;
    private static final Duration ARCHIVE_RECOVERY_DELAY = Duration.ofSeconds(30);

    /** 核对任务所属 Run 的可执行状态及取消边界。 */
    private final AgentRunService runs;
    /** 核对项目所有者及归档状态。 */
    private final ProjectService projects;
    /** 校验媒体目标和固定输入版本，归档生成结果为不可变版本。 */
    private final ArtifactService artifacts;
    private final MediaDraftService mediaDrafts;
    private final CanvasService canvas;
    /** 执行任务、租约与外部提交账本的条件读写。 */
    private final TaskRepository tasks;
    /** 限定租约时长和单次认领、恢复扫描的批量大小。 */
    private final TaskProperties properties;
    /** 使任务状态事件与对应业务变化在同一项目事务提交。 */
    private final ProjectEventService events;
    /** 按任务稳定操作键预留、结算或释放用量。 */
    private final UsageService usage;
    /** 复制固定输入并构造不泄露私有数据的任务事件负载。 */
    private final ObjectMapper objectMapper;
    /** 为任务认领、租约到期和状态转换提供统一时间源。 */
    private final Clock clock;
    /** 停机开始后阻止新的后台任务进入执行阶段。 */
    private final ShutdownGate shutdownGate;
    private final PinnedMediaPublications publications;
    private final ArchivedMediaRecovery archivedMedia;

    /** 组装任务权限、输入快照、依赖调度、租约、账本及项目事件边界。
     * @param runs 校验所属 Run 并推进编排状态
     * @param projects 校验项目作用域和活动状态
     * @param artifacts 锁定归档时需再次核验的产物输出目标
     * @param tasks 任务和 Provider 提交账本的持久化边界
     * @param properties 控制租约、批量认领和恢复上限
     * @param events 将状态变化与项目事件原子提交
     * @param usage 对媒体尝试预留、结算和释放用量
     * @param objectMapper 固定任务输入并序列化事件内容
     * @param clock 提供数据库状态转换时间
     * @param shutdownGate 停机期间禁止进入新的外部副作用阶段
     */
    public TaskService(
            AgentRunService runs,
            ProjectService projects,
            ArtifactService artifacts,
            MediaDraftService mediaDrafts,
            CanvasService canvas,
            TaskRepository tasks,
            TaskProperties properties,
            ProjectEventService events,
            UsageService usage,
            ObjectMapper objectMapper,
            Clock clock,
            ShutdownGate shutdownGate, PinnedMediaPublications publications, ArchivedMediaRecovery archivedMedia) {
        this.runs = runs;
        this.projects = projects;
        this.artifacts = artifacts;
        this.mediaDrafts = mediaDrafts;
        this.canvas = canvas;
        this.tasks = tasks;
        this.properties = properties;
        this.events = events;
        this.usage = usage;
        this.objectMapper = objectMapper;
        this.clock = clock;
        this.shutdownGate = shutdownGate;
        this.publications = publications;
        this.archivedMedia = archivedMedia;
    }

    /**
     * 创建带不可变输入快照的 READY 任务。下一模型回合只在前一回合成功的同一事务中创建。
     * 事务内再次检查 Run 状态，避免校验之后的取消与任务创建竞态。
     *
     * @param ownerId 经认证的项目所有者 ID
     * @param projectId 任务归属项目 ID
     * @param runId 任务归属 Run ID，必须仍允许创建任务
     * @param requestedStepKey 同 Run 内稳定步骤键，长度为 1 至 160 字符
     * @param kind 决定 Worker 认领路径的任务类别
     * @param input 创建时复制并固定的任务 JSON 输入
     * @param attemptNo 同一步骤的正整数尝试序号
     * @return 已落库的任务及其初始状态
     */
    @Transactional
    public Task create(
            UUID ownerId,
            UUID projectId,
            UUID runId,
            String requestedStepKey,
            Task.Kind kind,
            JsonNode input,
            int attemptNo) {
        AgentRun run = runs.get(ownerId, projectId, runId);
        if (run.status().terminal() || run.status() == AgentRun.Status.CANCEL_REQUESTED) {
            throw new ApiProblemException(HttpStatus.CONFLICT, "TASK_CANCELED",
                    ApiMessage.of("api.task-service.run-has-stopped"),
                    ApiMessage.of("api.task-service.a-canceled-or-ended-run-cannot-create-new-tasks"), false);
        }
        if (input != null && input.has(Task.APPROVAL_INPUT_PROPERTY)) {
            throw validation(ApiMessage.of("api.task-service.task-kind-input-and-positive-attemptno-are-required"));
        }
        String stepKey = validateStepKey(requestedStepKey);
        if (kind == null || input == null || attemptNo < 1) {
            throw validation(ApiMessage.of("api.task-service.task-kind-input-and-positive-attemptno-are-required"));
        }
        Instant now = clock.instant();
        Task task = new Task(
                UUID.randomUUID(),
                projectId,
                runId,
                stepKey,
                kind,
                Task.Status.READY,
                false,
                input.deepCopy(),
                Sha256.hex(input.toString()),
                null,
                null,
                attemptNo,
                now,
                null,
                null,
                0,
                0,
                null,
                now,
                now,
                null);
        return events.recordChange(ownerId, projectId, () -> {
            AgentRun current = runs.get(ownerId, projectId, runId);
            if (current.status().terminal()
                    || current.status() == AgentRun.Status.CANCEL_REQUESTED) {
                throw new ApiProblemException(HttpStatus.CONFLICT, "TASK_CANCELED",
                        ApiMessage.of("api.task-service.run-has-stopped"),
                        ApiMessage.of("api.task-service.a-canceled-or-ended-run-cannot-create-new-tasks"), false);
            }
            tasks.create(task);
            return ProjectEventService.Change.changed(task, taskEvent(task, false));
        }).value();
    }

    /** Stops only approved Agent work; provider requests remain reconcilable and are never resubmitted. */
    @Transactional
    public Task cancelApprovedMedia(UUID ownerId, UUID projectId, UUID taskId) {
        return events.recordChange(ownerId, projectId, () -> {
            Task current = tasks.find(ownerId, projectId, taskId).orElseThrow(this::notFound);
            if (!current.approvedMedia()) {
                throw validation(ApiMessage.of("api.task-service.task-kind-input-and-positive-attemptno-are-required"));
            }
            if (current.status() == Task.Status.CANCELED) {
                if (tasks.listProviderAttempts(ownerId, projectId, taskId).isEmpty()) {
                    usage.releaseUnsubmittedMediaTask(ownerId, current);
                }
                return ProjectEventService.Change.unchanged(current);
            }
            boolean unsubmitted = current.providerRequestId() == null
                    && (current.status() == Task.Status.READY
                            || current.status() == Task.Status.RUNNING || current.status() == Task.Status.BLOCKED);
            if (current.status() == Task.Status.SUCCEEDED || current.status() == Task.Status.FAILED
                    || current.cancelRequested() && !unsubmitted)
                return ProjectEventService.Change.unchanged(current);
            if (!tasks.cancelApprovedMedia(current, clock.instant()))
                throw leaseLost();
            Task updated = tasks.findById(taskId).orElseThrow(this::notFound);
            if (updated.status() == Task.Status.CANCELED)
                usage.releaseUnsubmittedMediaTask(ownerId, updated);
            // Usage release appends its own event under this project lock. Append against
            // that latest sequence rather than returning a draft using the outer watermark.
            events.append(ownerId, projectId, taskEvent(updated, current.providerRequestId() != null));
            return ProjectEventService.Change.unchanged(updated);
        }).value();
    }

    /** 按项目所有者读取任务；不存在与无权访问使用相同的 404 响应。 */
    @Transactional(readOnly = true)
    public Task get(UUID ownerId, UUID projectId, UUID taskId) {
        return tasks.find(ownerId, projectId, taskId).orElseThrow(this::notFound);
    }

    /** 先核验 Run 的项目归属，再读取该 Run 的全部任务以构造恢复快照。 */
    @Transactional(readOnly = true)
    public List<Task> listByRun(UUID ownerId, UUID projectId, UUID runId) {
        runs.get(ownerId, projectId, runId);
        return tasks.listByRun(ownerId, projectId, runId);
    }

    /** Metadata-only check; uncertain external work and outstanding tasks prevent automatic closure. */
    @Transactional(readOnly = true)
    public boolean hasSettledAgentFailure(UUID ownerId, UUID projectId, UUID runId, int stepIndex) {
        runs.get(ownerId, projectId, runId);
        return tasks.hasSettledAgentFailure(projectId, runId, stepIndex);
    }

    @Transactional(readOnly = true)
    public List<Task> listActiveDirect(UUID ownerId, UUID projectId) {
        projects.get(ownerId, projectId);
        return tasks.listActiveDirect(ownerId, projectId);
    }

    /** 对任务重新鉴权后读取外部提交尝试历史，用于验证提交不重复与诊断。 */
    @Transactional(readOnly = true)
    public List<ProviderAttempt> listProviderAttempts(UUID ownerId, UUID projectId, UUID taskId) {
        get(ownerId, projectId, taskId);
        return tasks.listProviderAttempts(ownerId, projectId, taskId);
    }

    /** 查询人工重试创建的替代任务；原 UNKNOWN 任务仍保留在历史中。 */
    @Transactional(readOnly = true)
    public UUID replacementTaskId(UUID ownerId, UUID projectId, UUID taskId) {
        get(ownerId, projectId, taskId);
        return tasks.findManualReplacement(projectId, taskId)
                .map(TaskRepository.ManualReplacement::replacementTaskId).orElse(null);
    }

    /** 读取近期尚未核对的 UNKNOWN 任务，不依赖 Run 的活动槽位。 */
    @Transactional(readOnly = true)
    public List<Task> listUnknown(UUID ownerId, UUID projectId) {
        return tasks.listUnknown(ownerId, projectId);
    }

    /** 在短事务中认领有限批次；事务返回后调用方再执行耗时工作。 */
    @Transactional
    public List<Task> claimDue(String requestedWorkerId, int requestedLimit) {
        if (shutdownGate.isClosing())
            return List.of();
        return claimBatch(requestedWorkerId, requestedLimit, tasks::claimDue);
    }

    /** Claims only version-pinned media work for the unified execution kernel. */
    @Transactional
    public List<Task> claimBoundMedia(String requestedWorkerId, int requestedLimit) {
        return claimBatch(requestedWorkerId, requestedLimit, tasks::claimDueBoundMedia);
    }

    /** Claims accepted original requests and confirmed Studio results awaiting private archival. */
    @Transactional
    public List<Task> claimBoundMediaPolls(String requestedWorkerId, int requestedLimit) {
        return claimBatch(requestedWorkerId, requestedLimit, tasks::claimDueBoundMediaPolls);
    }

    public Optional<MediaCapabilityBinding> mediaBinding(Task task) {
        return tasks.mediaBinding(task.id());
    }

    /** 只认领已保存原外部请求 ID 的轮询任务；取消后的请求仍可查询并归档晚到结果。 */
    @Transactional
    public List<Task> claimProviderPolls(String requestedWorkerId, int requestedLimit) {
        if (shutdownGate.isClosing())
            return List.of();
        return claimBatch(requestedWorkerId, requestedLimit, tasks::claimDueProviderPolls);
    }

    /** 从已认领任务的数据库记录反查所有者；不接受模型或任务输入中的身份字段。 */
    @Transactional(readOnly = true)
    public UUID ownerForWorker(Task task) {
        Task current = tasks.findById(task.id()).orElseThrow(this::notFound);
        if (!current.projectId().equals(task.projectId())
                || !java.util.Objects.equals(current.runId(), task.runId())) {
            throw leaseLost();
        }
        return tasks.ownerId(task.id()).orElseThrow(this::notFound);
    }

    /** 只认领 AGENT_TURN 任务，供有回合上限的 Run 调度器处理。 */
    @Transactional
    public List<Task> claimAgentTurns(String requestedWorkerId, int requestedLimit) {
        if (shutdownGate.isClosing())
            return List.of();
        return claimBatch(requestedWorkerId, requestedLimit, tasks::claimDueAgentTurns);
    }

    /** Claims only direct text-card model work; other workers never consume this kind. */
    @Transactional
    public List<Task> claimTextGenerations(String requestedWorkerId, int requestedLimit) {
        if (shutdownGate.isClosing())
            return List.of();
        return claimBatch(requestedWorkerId, requestedLimit, tasks::claimDueTextGenerations);
    }

    /** Shares the normal lease, shutdown admission and fencing protocol with other durable tasks. */
    @Transactional
    public List<Task> claimSubtitleTranscriptions(String workerId, int limit) {
        if (shutdownGate.isClosing())
            return List.of();
        return claimBatch(workerId, limit, tasks::claimDueSubtitleTranscriptions);
    }

    /** Prepares one bounded lease; the gate still serializes the actual query with shutdown. */
    private List<Task> claimBatch(String requestedWorkerId, int requestedLimit, BatchClaim claim) {
        String workerId = validateWorkerId(requestedWorkerId);
        int limit = Math.min(requestedLimit, properties.maxClaimBatch());
        if (limit < 1)
            throw validation(ApiMessage.of("api.task-service.claim-limit-must-be-a-positive-number"));
        Instant now = clock.instant();
        return shutdownGate.claimOrEmpty(() -> claim.execute(workerId, limit, now,
                now.plus(properties.leaseDuration())), List.of());
    }

    @FunctionalInterface
    private interface BatchClaim {
        List<Task> execute(String workerId, int limit, Instant now, Instant leaseUntil);
    }

    /** Begin a public stream under the same fenced lease used by the eventual tool transaction. */
    @Transactional
    public void startAgentStream(Task lease, String workerId) {
        mutateAgentStream(lease, workerId, (current, run) -> {
            JsonNode previous = stream(current);
            if (previous.path("streamEpoch").asLong(-1) == lease.leaseEpoch()) {
                if (!previous.path("status").asText().equals(AgentStreamStatus.STREAMING.name())) {
                    throw leaseLost();
                }
                return null;
            }
            ObjectNode progress = objectMapper.createObjectNode();
            progress.put("streamEpoch", lease.leaseEpoch());
            progress.put("chunkIndex", FIRST_STREAM_CHUNK);
            progress.put("text", "");
            progress.put("status", AgentStreamStatus.STREAMING.name());
            return new StreamMutation(progress, "agent.turn.stream.started", null);
        });
    }

    /** Each persisted delta advances a per-epoch cursor exactly once; events and text commit together. */
    @Transactional
    public long appendAgentStream(Task lease, String workerId, long expectedChunkIndex, String textDelta) {
        if (textDelta == null || textDelta.isEmpty() || expectedChunkIndex < FIRST_STREAM_CHUNK) {
            throw new IllegalArgumentException("Invalid assistant stream delta");
        }
        JsonNode progress = mutateAgentStream(lease, workerId, (current, run) -> {
            JsonNode previous = requireStreaming(current, lease);
            if (previous.path("chunkIndex").asLong(-1) != expectedChunkIndex)
                throw leaseLost();
            String text = previous.path("text").asText() + textDelta;
            requireStreamSize(text);
            ObjectNode next = (ObjectNode) previous.deepCopy();
            next.put("chunkIndex", Math.addExact(expectedChunkIndex, 1));
            next.put("text", text);
            return new StreamMutation(next, "agent.turn.stream.delta", textDelta);
        });
        return progress.path("chunkIndex").asLong();
    }

    /** Called inside the response-checkpoint transaction, before any model tool can execute. */
    @Transactional
    public void completeAgentStream(Task lease, String workerId, String finalText) {
        if (finalText == null)
            throw new IllegalArgumentException("Missing public assistant text");
        requireStreamSize(finalText);
        mutateAgentStream(lease, workerId, (current, run) -> {
            ObjectNode next = (ObjectNode) requireStreaming(current, lease).deepCopy();
            next.put("text", finalText);
            next.put("status", AgentStreamStatus.COMPLETED.name());
            return new StreamMutation(next, "agent.turn.stream.completed", null);
        });
    }

    private JsonNode mutateAgentStream(Task lease, String workerId, StreamChange change) {
        if (lease == null || lease.kind() != Task.Kind.AGENT_TURN || lease.runId() == null) {
            throw leaseLost();
        }
        UUID ownerId = tasks.ownerId(lease.id()).orElseThrow(this::notFound);
        return events.recordChange(ownerId, lease.projectId(), () -> {
            Instant now = clock.instant();
            if (!tasks.lockActiveAgentTurnLease(lease.projectId(), lease.runId(), lease.id(),
                    validateWorkerId(workerId), lease.leaseEpoch(), now))
                throw leaseLost();
            Task current = tasks.findById(lease.id()).orElseThrow(this::notFound);
            AgentRun run = runs.get(ownerId, lease.projectId(), lease.runId());
            int step = lease.input().path("stepIndex").asInt(-1);
            if (run.status() != AgentRun.Status.RUNNING || run.nextStepIndex() != step || step < 0) {
                throw leaseLost();
            }
            StreamMutation mutation = change.apply(current, run);
            if (mutation == null)
                return ProjectEventService.Change.unchanged(stream(current));
            ObjectNode output = current.output() == null
                    ? objectMapper.createObjectNode()
                    : (ObjectNode) current.output().deepCopy();
            output.put("schemaVersion", 1);
            output.set(AGENT_STREAM_PROPERTY, mutation.progress());
            if (!tasks.updateAgentStream(lease.id(), workerId, lease.leaseEpoch(), current.version(), output, now)) {
                throw leaseLost();
            }
            events.append(ownerId, lease.projectId(), streamEvent(mutation.eventType(), current,
                    run.version(), mutation.progress(), mutation.delta()));
            return ProjectEventService.Change.unchanged((JsonNode) mutation.progress());
        }).value();
    }

    private JsonNode requireStreaming(Task current, Task lease) {
        JsonNode progress = stream(current);
        if (!progress.isObject() || progress.path("streamEpoch").asLong(-1) != lease.leaseEpoch()
                || !progress.path("status").asText().equals(AgentStreamStatus.STREAMING.name())) {
            throw leaseLost();
        }
        return progress;
    }

    private JsonNode stream(Task task) {
        return task.output() == null ? objectMapper.createObjectNode() : task.output().path(AGENT_STREAM_PROPERTY);
    }

    private void requireStreamSize(String text) {
        if (text.getBytes(StandardCharsets.UTF_8).length > MAX_AGENT_STREAM_BYTES) {
            throw new IllegalArgumentException("Public assistant response exceeds size limit");
        }
    }

    private record StreamMutation(ObjectNode progress, String eventType, String delta) {
    }
    @FunctionalInterface
    private interface StreamChange {
        StreamMutation apply(Task task, AgentRun run);
    }

    private ProjectEventService.EventDraft streamEvent(String type, Task task, long runVersion,
            JsonNode progress, String delta) {
        ObjectNode payload = objectMapper.createObjectNode();
        payload.put("runId", task.runId().toString());
        payload.put("taskId", task.id().toString());
        payload.put("stepIndex", task.input().path("stepIndex").asInt());
        payload.put("streamEpoch", progress.path("streamEpoch").asLong());
        payload.put("chunkIndex", progress.path("chunkIndex").asLong());
        if (delta != null)
            payload.put("textDelta", delta);
        // Stream ordering uses projectSeq plus this task's epoch/cursor, not Run's model-step version.
        return new ProjectEventService.EventDraft(type, 1, task.runId(), runVersion, payload);
    }

    /** Run cancellation persists interruption before this same-transaction notification is appended. */
    @EventListener
    public void onRunCanceled(ProjectEventRecorded recorded) {
        var event = recorded.event();
        if (!event.type().equals("agent.run.changed")
                || !event.payload().path("status").asText().equals(AgentRun.Status.CANCELED.name()))
            return;
        for (Task task : tasks.listByRun(recorded.ownerId(), event.projectId(), event.aggregateId())) {
            if (task.kind() == Task.Kind.AGENT_TURN && task.cancelRequested()
                    && stream(task).path("status").asText().equals(AgentStreamStatus.INTERRUPTED.name())) {
                events.append(recorded.ownerId(), event.projectId(), streamEvent("agent.turn.stream.interrupted",
                        task, event.aggregateVersion(), stream(task), null));
            }
        }
    }

    private JsonNode interruptedAgentOutput(Task task) {
        if (task.output() == null)
            return null;
        if (task.kind() != Task.Kind.AGENT_TURN) {
            // Media failures retain only the bounded public diagnostic, never an unfinished result payload.
            if (java.util.Set.of(Task.Kind.IMAGE_GENERATION, Task.Kind.VIDEO_GENERATION, Task.Kind.AUDIO_GENERATION)
                    .contains(task.kind()) && task.output().hasNonNull("providerFailure")) {
                ObjectNode diagnostic = objectMapper.createObjectNode();
                diagnostic.set("providerFailure", task.output().get("providerFailure").deepCopy());
                return diagnostic;
            }
            return null;
        }
        ObjectNode output = (ObjectNode) task.output().deepCopy();
        JsonNode progress = output.path(AGENT_STREAM_PROPERTY);
        if (progress.isObject() && progress.path("status").asText().equals(AgentStreamStatus.STREAMING.name())) {
            ((ObjectNode) progress).put("status", AgentStreamStatus.INTERRUPTED.name());
        }
        return output;
    }

    /** Saves the complete direct model response before any Artifact version is appended. */
    @Transactional
    public JsonNode checkpointTextResponse(Task lease, String workerId, JsonNode response) {
        if (lease.kind() != Task.Kind.TEXT_GENERATION || response == null
                || !response.isObject()) {
            throw validation(ApiMessage.of("api.task-service.literal-model-response-checkpoint-is-invalid"));
        }
        UUID ownerId = tasks.ownerId(lease.id()).orElseThrow(this::notFound);
        Instant now = clock.instant();
        return events.recordChange(ownerId, lease.projectId(), () -> {
            Task current = tasks.findById(lease.id()).orElseThrow(this::notFound);
            if (current.output() != null) {
                if (!current.output().equals(response))
                    throw leaseLost();
                return ProjectEventService.Change.unchanged(current.output());
            }
            if (!tasks.checkpointTextResponse(lease.id(), validateWorkerId(workerId),
                    lease.leaseEpoch(), response, now)) {
                throw leaseLost();
            }
            usage.settleDirectTextTask(ownerId, lease, response);
            Task saved = tasks.findById(lease.id()).orElseThrow(this::notFound);
            events.append(ownerId, lease.projectId(), taskEvent(saved, false));
            return ProjectEventService.Change.unchanged(saved.output());
        }).value();
    }

    /** Appends generated text as an immutable version and selects it only if the pinned input is current. */
    @Transactional
    public ArtifactService.TaskVersionResult succeedWithTextArtifact(
            Task lease, String workerId, JsonNode content) {
        if (lease.kind() != Task.Kind.TEXT_GENERATION) {
            throw validation(ApiMessage.of("api.task-service.the-task-is-not-a-text-generation-task"));
        }
        UUID ownerId = tasks.ownerId(lease.id()).orElseThrow(this::notFound);
        Instant now = clock.instant();
        return events.recordChange(ownerId, lease.projectId(), () -> {
            Task current = tasks.findById(lease.id()).orElseThrow(this::notFound);
            TaskRepository.ArtifactTarget target = tasks.findArtifactTarget(lease.id())
                    .orElseThrow(() -> validation(
                            ApiMessage.of("api.task-service.text-generation-task-is-missing-target-snapshot")));
            boolean liveLease = current.status() == Task.Status.RUNNING
                    && workerId.equals(current.leaseOwner())
                    && current.leaseEpoch() == lease.leaseEpoch()
                    && current.leaseUntil() != null && current.leaseUntil().isAfter(now)
                    && !current.cancelRequested() && current.output() != null;
            if (!liveLease)
                throw leaseLost();
            ArtifactService.TaskVersionResult result = artifacts.appendTaskVersionWithinChange(
                    ownerId, lease.projectId(), target.artifactId(), null,
                    target.expectedCurrentVersionId(), target.expectedArtifactVersion(),
                    content, null, true);
            ObjectNode summary = objectMapper.createObjectNode();
            summary.put("artifactId", target.artifactId().toString());
            summary.put("artifactVersionId", result.versionId().toString());
            summary.put("selected", result.selected());
            ObjectNode completedOutput = (ObjectNode) current.output().deepCopy();
            completedOutput.set("result", summary);
            if (!tasks.finish(lease.id(), validateWorkerId(workerId), lease.leaseEpoch(),
                    Task.Status.SUCCEEDED, completedOutput, null, now)) {
                throw leaseLost();
            }
            Task updated = tasks.findById(lease.id()).orElseThrow(this::notFound);
            events.append(ownerId, lease.projectId(), taskEvent(updated, false));
            return ProjectEventService.Change.unchanged(result);
        }).value();
    }

    /** Publishes a new text identity and its canvas node atomically with success, never from a browser receipt.
     * The project lock and live-lease fence precede all writes, so replay, recovery and cancel cannot duplicate cards.
     */
    @Transactional
    public void succeedWithImagePromptCard(Task lease, String workerId, JsonNode output, JsonNode content) {
        if (!lease.isImagePromptCard())
            throw new IllegalArgumentException("Expected an image prompt card task");
        UUID ownerId = tasks.ownerId(lease.id()).orElseThrow(this::notFound);
        Instant now = clock.instant();
        events.recordChange(ownerId, lease.projectId(), () -> {
            Task current = tasks.findById(lease.id()).orElseThrow(this::notFound);
            if (current.status() != Task.Status.RUNNING || !workerId.equals(current.leaseOwner())
                    || current.leaseEpoch() != lease.leaseEpoch() || current.leaseUntil() == null
                    || !current.leaseUntil().isAfter(now) || current.cancelRequested() || current.output() == null)
                throw leaseLost();
            var artifact = artifacts.createTaskTextWithinChange(ownerId, lease.projectId(),
                    current.input().path("outputTitle").asText(), content);
            var item = canvas.placeImagePromptTextWithinChange(ownerId, lease.projectId(), artifact.artifact().id(),
                    UUID.fromString(current.input().path("canvasItemId").asText()),
                    UUID.fromString(current.input().path("sourceVersionId").asText()));
            ObjectNode completed = (ObjectNode) output.deepCopy();
            ObjectNode summary = (ObjectNode) completed.path("result");
            summary.put("artifactId", artifact.artifact().id().toString());
            summary.put("artifactVersionId", artifact.resourceDefaultVersion().id().toString());
            if (item != null)
                summary.put("canvasItemId", item.id().toString());
            if (!tasks.finish(lease.id(), validateWorkerId(workerId), lease.leaseEpoch(),
                    Task.Status.SUCCEEDED, completed, null, now))
                throw leaseLost();
            events.append(ownerId, lease.projectId(),
                    taskEvent(tasks.findById(lease.id()).orElseThrow(this::notFound), false));
            return ProjectEventService.Change.unchanged(null);
        });
    }

    /** 仅当前 Worker 和 epoch 仍匹配且租约未过期时续租；长任务执行线程无需持有数据库事务。 */
    @Transactional
    public void heartbeat(UUID taskId, String workerId, long leaseEpoch) {
        Instant now = clock.instant();
        if (!tasks.heartbeat(
                taskId,
                validateWorkerId(workerId),
                leaseEpoch,
                now,
                now.plus(properties.leaseDuration()))) {
            throw leaseLost();
        }
    }

    /**
     * Media submissions and original-ID polls retain their lease after a cancellation request so late
     * results can still enter history. This never changes the request identity or permits resubmission;
     * the database still fences every write by owner, epoch, expiry and expected media state.
     */
    @Transactional
    public void heartbeatMediaLease(UUID taskId, String workerId, long leaseEpoch) {
        Instant now = clock.instant();
        if (!tasks.heartbeatMediaLease(taskId, validateWorkerId(workerId), leaseEpoch, now,
                now.plus(properties.leaseDuration())))
            throw leaseLost();
    }

    /** 仅当前租约 epoch 可提交成功结果；取消后的晚到结果只保留历史。 */
    @Transactional
    public void succeed(Task lease, String workerId, JsonNode output) {
        Instant now = clock.instant();
        UUID ownerId = tasks.ownerId(lease.id()).orElseThrow(this::notFound);
        events.recordChange(ownerId, lease.projectId(), () -> {
            Task current = tasks.findById(lease.id()).orElseThrow(this::notFound);
            JsonNode finalOutput = output;
            if (current.kind() == Task.Kind.AGENT_TURN && output != null && output.isObject()) {
                ObjectNode combined = (ObjectNode) output.deepCopy();
                if (stream(current).isObject() && !stream(current).isEmpty())
                    combined.set(AGENT_STREAM_PROPERTY, stream(current).deepCopy());
                if (current.output() != null && current.output().has(Task.MODEL_RETRY_PROPERTY)) {
                    combined.set(Task.MODEL_RETRY_PROPERTY, current.output().get(Task.MODEL_RETRY_PROPERTY).deepCopy());
                }
                finalOutput = combined;
            }
            if (current.cancelRequested()) {
                preserveCanceledResult(lease, workerId, finalOutput, now);
            } else if (tasks.finish(lease.id(), validateWorkerId(workerId),
                    lease.leaseEpoch(), Task.Status.SUCCEEDED, finalOutput, null, now)) {
            } else if (tasks.findById(lease.id()).filter(Task::cancelRequested).isPresent()) {
                preserveCanceledResult(lease, workerId, finalOutput, now);
            } else {
                throw leaseLost();
            }
            Task updated = tasks.findById(lease.id()).orElseThrow(this::notFound);
            events.append(ownerId, lease.projectId(), taskEvent(updated, false));
            return ProjectEventService.Change.unchanged(null);
        });
    }

    public record ArchivedProviderResult(int ordinal, Artifact.Kind kind, boolean primary, JsonNode content) {
    }

    @Transactional(readOnly = true)
    public Optional<ProviderResultManifest> providerResultManifest(Task lease) {
        if (tasks.findById(lease.id()).filter(task -> task.projectId().equals(lease.projectId())).isEmpty())
            throw notFound();
        return tasks.providerResultManifest(lease.id());
    }

    /** A diagnostic never changes task state or grants permission to retry a billable request.
     * Losing a lease is a best-effort miss here so UNKNOWN recovery can still classify the request. */
    @Transactional
    public boolean recordProviderFailure(Task lease, String workerId, PublicDiagnostic diagnostic) {
        if (diagnostic == null)
            return false;
        String worker = validateWorkerId(workerId);
        if (tasks.mediaBinding(lease.id())
                .filter(binding -> binding.adapterId().equals(diagnostic.adapterId()))
                .isEmpty())
            return false;
        UUID ownerId = tasks.ownerId(lease.id()).orElseThrow(this::notFound);
        return events.recordChange(ownerId, lease.projectId(), () -> {
            Task current = tasks.findById(lease.id()).orElseThrow(this::notFound);
            if (!current.projectId().equals(lease.projectId()) || current.leaseEpoch() != lease.leaseEpoch())
                return ProjectEventService.Change.unchanged(false);
            ObjectNode output = current.output() != null && current.output().isObject()
                    ? (ObjectNode) current.output().deepCopy()
                    : objectMapper.createObjectNode();
            output.set("providerFailure", objectMapper.valueToTree(diagnostic.failure()));
            if (!tasks.recordProviderFailure(current, worker, output, clock.instant()))
                return ProjectEventService.Change.unchanged(false);
            Task updated = tasks.findById(lease.id()).orElseThrow(this::notFound);
            events.append(ownerId, lease.projectId(), taskEvent(updated, updated.providerRequestId() != null));
            return ProjectEventService.Change.unchanged(true);
        }).value();
    }

    /** The result set is immutable; an authenticated query may refresh only its expiring transport URLs.
     * CAS checks the original private checkpoint, preventing a stale worker from replacing a newer refresh. */
    @Transactional
    public void refreshProviderResultUrls(Task lease, String workerId,
            ProviderResultManifest frozen, ProviderResultManifest refreshed) {
        if (frozen == null || refreshed == null || frozen.schemaVersion() != refreshed.schemaVersion()
                || frozen.schemaVersion() != ProviderResultManifest.SCHEMA_VERSION
                || frozen.results() == null || refreshed.results() == null || frozen.results().isEmpty()
                || frozen.results().size() != refreshed.results().size()
                || !java.util.Objects.equals(frozen.usage(), refreshed.usage()))
            throw validation(ApiMessage.of("api.task-service.the-resulting-list-is-invalid"));
        for (int index = 0; index < frozen.results().size(); index++) {
            var original = frozen.results().get(index);
            var next = refreshed.results().get(index);
            if (original == null || next == null || original.ordinal() != index || next.ordinal() != index
                    || !java.util.Objects.equals(original.nodeId(), next.nodeId())
                    || original.kind() != next.kind() || original.primary() != next.primary()
                    || !java.util.Objects.equals(original.archiveEntry(), next.archiveEntry())
                    || !java.util.Objects.equals(original.providerMetadata(), next.providerMetadata())
                    || next.url() == null || next.url().isBlank())
                throw validation(ApiMessage.of("api.task-service.the-result-list-has-an-invalid-order-or-media-type"));
        }
        if (refreshed.results().stream().mapToLong(result -> result.url().length()).sum() > 96L * 1024 * 1024)
            throw validation(ApiMessage.of("api.task-service.the-resulting-list-is-invalid"));
        // The compiled adapter owns refresh support. Persistence validates binding, immutable identity and fencing.
        if (tasks.mediaBinding(lease.id()).isEmpty())
            throw validation(ApiMessage.of("api.task-service.the-resulting-list-is-invalid"));
        if (!tasks.refreshProviderResultUrls(lease, validateWorkerId(workerId), frozen, refreshed, clock.instant()))
            throw leaseLost();
    }

    /** Immutable download checkpoint under the same fencing epoch, before any result bytes are archived. */
    @Transactional
    public void checkpointProviderResults(Task lease, String workerId, ProviderResultManifest manifest) {
        if (manifest == null || manifest.schemaVersion() != ProviderResultManifest.SCHEMA_VERSION
                || manifest.results() == null || manifest.results().isEmpty()
                || manifest.results().size() > maximumProviderResults(lease)
                || manifest.results().stream().anyMatch(java.util.Objects::isNull)
                || manifest.results().stream().filter(ProviderResultManifest.Result::primary).count() != 1)
            throw validation(ApiMessage.of("api.task-service.the-resulting-list-is-invalid"));
        if (manifest.results().stream().mapToLong(r -> r.url() == null ? 0 : r.url().length()).sum() > 96L * 1024
                * 1024)
            throw validation(ApiMessage.of("api.task-service.the-resulting-list-is-invalid"));
        for (int index = 0; index < manifest.results().size(); index++) {
            var result = manifest.results().get(index);
            if (result.ordinal() != index || result.kind() == null || result.url() == null || result.url().isBlank()
                    || result.archiveEntry() != null
                            && (result.archiveEntry().name() == null || result.archiveEntry().name().isBlank()
                                    || result.archiveEntry().sha256() == null
                                    || !result.archiveEntry().sha256().matches("[0-9a-f]{64}"))
                    || result.primary() && !lease.kind().name().equals(result.kind().name() + "_GENERATION"))
                throw validation(ApiMessage.of("api.task-service.the-result-list-has-an-invalid-order-or-media-type"));
        }
        if (!tasks.checkpointProviderResults(lease, validateWorkerId(workerId), manifest, clock.instant()))
            throw leaseLost();
    }

    /**
     * 将同步媒体结果归档为不可变产物版本。只有 Run 仍活动且目标产物未被用户改动时才自动选用新版本。
     * 取消后晚到或固定输入已过期的结果保留在历史中。
     */
    @Transactional
    public ArtifactService.TaskVersionResult succeedWithArtifact(
            Task lease, String workerId, JsonNode content) {
        return succeedWithArtifacts(lease, workerId, List.of(new ArchivedProviderResult(0,
                Artifact.Kind.valueOf(lease.kind().name().replace("_GENERATION", "")), true, content)), null);
    }

    /** All output versions, cards and the final state commit together, so retries cannot duplicate cards. */
    @Transactional
    public ArtifactService.TaskVersionResult succeedWithArtifacts(Task lease, String workerId,
            List<ArchivedProviderResult> results, JsonNode providerUsage) {
        return publishMediaResults(lease, workerId, results, providerUsage, null);
    }

    private ArtifactService.TaskVersionResult publishMediaResults(Task lease, String workerId,
            List<ArchivedProviderResult> results, JsonNode providerUsage, UUID recoveryRequestKey) {
        JsonNode content = validateMediaResults(lease, results);
        UUID ownerId = tasks.ownerId(lease.id()).orElseThrow(this::notFound);
        Instant now = clock.instant();
        return events.recordChange(ownerId, lease.projectId(), () -> {
            Task current = tasks.findById(lease.id()).orElseThrow(this::notFound);
            boolean recovering = recoveryRequestKey != null;
            if (recovering && (current.leaseEpoch() != lease.leaseEpoch() || !isExpiredSubmission(current, now)))
                throw leaseLost();
            TaskRepository.ArtifactTarget target = tasks.findArtifactTarget(lease.id())
                    .orElseThrow(() -> validation(
                            ApiMessage.of("api.task-service.the-media-task-is-missing-a-snapshot-of-the-production")));
            if ((isVideoStudioTask(lease) || isVideoStudioTask(current) || isDramaTask(lease) || isDramaTask(current))
                    && !sameStudioInput(lease, current))
                throw staleMediaInput();
            validateStudioSurface(ownerId, lease, target);
            AgentRun run = lease.runId() == null
                    ? null
                    : runs.getForTaskCompletion(ownerId, lease.projectId(), lease.runId());
            boolean canceled = current.cancelRequested()
                    || (run != null && (run.status() == AgentRun.Status.CANCEL_REQUESTED
                            || run.status() == AgentRun.Status.CANCELED));
            boolean projectInactive = projects.getRetainedProject(ownerId, lease.projectId())
                    .status() != Project.Status.ACTIVE;
            UUID canvasItemId = target.canvasItemId();
            if (canvasItemId != null
                    && !canvasItemId.toString().equals(
                            lease.input().path("canvasItemId").asText())) {
                throw validation(
                        ApiMessage.of("api.task-service.card-targets-for-the-media-task-were-inconsistent-with-fixed"));
            }
            boolean explicitSelection = lease.approvedMedia()
                    && lease.input().path(Task.REQUIRE_EXPLICIT_SELECTION_PROPERTY).asBoolean(false);
            boolean allowTargetSelection = !MediaExecutionSurface.isVideoStudio(lease)
                    && !explicitSelection && !canceled && !projectInactive && pinnedMediaInputsCurrent(ownerId, lease);
            boolean selectResult = allowTargetSelection
                    && (lease.runId() != null || canvasItemId != null);
            boolean acknowledgedPoll = !recovering && requireMediaResultLease(current, lease, workerId, canceled, now);
            if (content == null || !content.path("sourceTaskId").asText("")
                    .equals(lease.id().toString())) {
                throw validation(
                        ApiMessage.of("api.task-service.the-generated-result-must-identify-the-matching-sourcetaskid"));
            }
            UUID artifactId = target.artifactId();
            ArtifactService.TaskVersionResult result = archivePrimaryResult(ownerId, lease, target, content,
                    selectResult);
            ObjectNode output = objectMapper.createObjectNode();
            output.put("artifactId", artifactId.toString());
            output.put("artifactVersionId", result.versionId().toString());
            output.put("selected", result.selected());
            // New output cards have no previous selection or draft to compare with the pinned input.
            boolean allowAdditionalSelection = !explicitSelection && !canceled && !projectInactive;
            output.set("additionalResults", MediaExecutionSurface.isStudio(lease)
                    ? archiveStudioAdditionalResults(ownerId, lease, target, results)
                    : archiveAdditionalResults(ownerId, lease, target, results,
                            allowTargetSelection, allowAdditionalSelection));
            if (providerUsage != null)
                output.set("providerUsage", providerUsage.deepCopy());
            if (recovering) {
                if (!tasks.finishRecoveredSubmission(current, recoveryRequestKey, output, canceled, now)
                        || (canceled && !tasks.recordLateResult(lease, output, now))) {
                    throw leaseLost();
                }
            } else if (canceled) {
                preserveCanceledResult(lease, workerId, output, now);
            } else if (!(acknowledgedPoll
                    ? tasks.finishProviderResult(lease, validateWorkerId(workerId), output, now)
                    : tasks.finishSubmitting(lease, validateWorkerId(workerId), output, now))) {
                throw leaseLost();
            }
            if (!canceled && !selectResult && run != null && !lease.approvedMedia()) {
                AgentRun latest = runs.getForTaskCompletion(ownerId, lease.projectId(), lease.runId());
                if (latest.status() == AgentRun.Status.WAITING_TASKS) {
                    runs.transition(ownerId, lease.projectId(), lease.runId(),
                            latest.version(), AgentRun.Status.BLOCKED);
                }
            }
            tasks.clearProviderPollFailures(lease.id());
            Task updated = tasks.findById(lease.id()).orElseThrow(this::notFound);
            // Approved Agent media shares the same reservation ledger as direct generation.
            if (lease.runId() == null || lease.approvedMedia()) {
                if (dev.agenvas.provider.domain.KlingModels.PROTOCOL_ID
                        .equals(lease.input().path("providerProtocol").asText())
                        || dev.agenvas.provider.domain.NativeMediaProtocol.PROTOCOL_ID
                                .equals(lease.input().path("providerProtocol").asText())) {
                    int images = (int) results.stream().filter(media -> media.kind() == Artifact.Kind.IMAGE).count();
                    java.math.BigDecimal seconds = lease.kind() == Task.Kind.VIDEO_GENERATION
                            ? java.math.BigDecimal
                                    .valueOf(content.path("parameters").path("providerResultDurationMs").asLong(), 3)
                            : null;
                    if (seconds != null && seconds.signum() <= 0)
                        throw new IllegalStateException("Archived Kling video lacks probed duration");
                    if (seconds != null)
                        seconds = seconds.add(lease.input().path("nativeBillableInputSeconds").isNumber()
                                ? lease.input().path("nativeBillableInputSeconds").decimalValue()
                                : java.math.BigDecimal.ZERO);
                    usage.settleMediaTask(ownerId, lease, images, seconds);
                } else
                    usage.settleMediaTask(ownerId, lease, null, null, providerUsage);
            }
            events.append(ownerId, updated.projectId(), TaskStatusEvents.mediaOutcome(objectMapper, updated,
                    possibleExternalCost(updated, true), artifactId, result.versionId(), result.selected()));
            return ProjectEventService.Change.unchanged(result);
        }).value();
    }

    /** Validate the ordered result contract without assuming that the primary is the first output. */
    private JsonNode validateMediaResults(Task lease, List<ArchivedProviderResult> results) {
        if (results == null || results.isEmpty() || results.size() > maximumProviderResults(lease)
                || results.stream().anyMatch(java.util.Objects::isNull)
                || results.stream().filter(ArchivedProviderResult::primary).count() != 1) {
            throw validation(ApiMessage.of("api.task-service.the-resulting-list-is-invalid-bf2a2fd8"));
        }
        for (int index = 0; index < results.size(); index++) {
            var result = results.get(index);
            if (result.ordinal() != index || result.kind() == null || result.kind() == Artifact.Kind.TEXT
                    || result.content() == null
                    || result.primary() && !lease.kind().name().equals(result.kind().name() + "_GENERATION")) {
                throw validation(ApiMessage.of("api.task-service.the-resulting-order-or-media-type-is-invalid"));
            }
        }
        return results.stream().filter(ArchivedProviderResult::primary).findFirst().orElseThrow().content();
    }

    /** Canceled late results can outlive the lease, but must still belong to the unreplaced epoch. */
    private boolean requireMediaResultLease(Task current, Task lease, String workerId,
            boolean canceled, Instant now) {
        boolean activeOrUnknown = current.status() == Task.Status.RUNNING
                || current.status() == Task.Status.SUBMITTING
                || current.status() == Task.Status.WAITING_PROVIDER
                || current.status() == Task.Status.UNKNOWN
                || current.status() == Task.Status.CANCELED && current.isCancelableLocalProcessing()
                        && current.cancelRequested();
        boolean acknowledgedPoll = current.status() == Task.Status.RUNNING
                && (current.providerRequestId() != null
                        && current.providerRequestId().equals(lease.providerRequestId())
                        || current.providerRequestId() == null && current.hasStudioImageResult()
                                && lease.hasStudioImageResult());
        boolean liveLease = workerId.equals(current.leaseOwner())
                && current.leaseUntil() != null
                && current.leaseUntil().isAfter(now);
        if (current.leaseEpoch() != lease.leaseEpoch() || !activeOrUnknown)
            throw leaseLost();
        if (!canceled && ((!acknowledgedPoll && current.status() != Task.Status.SUBMITTING) || !liveLease)) {
            throw leaseLost();
        }
        return acknowledgedPoll;
    }

    private ArtifactService.TaskVersionResult archivePrimaryResult(UUID ownerId, Task lease,
            TaskRepository.ArtifactTarget target, JsonNode content, boolean selectResult) {
        ArtifactService.TaskVersionResult result = artifacts.appendTaskVersionWithinChange(
                ownerId, lease.projectId(), target.artifactId(),
                lease.originatingRunId(),
                target.expectedCurrentVersionId(), target.expectedArtifactVersion(), content,
                lease.input().has("mediaInput") ? lease.input().path("mediaInput") : null,
                selectResult && target.canvasItemId() == null);
        if (target.canvasItemId() == null)
            return result;
        canvas.recordTaskMediaVersionWithinChange(ownerId, lease.projectId(),
                target.canvasItemId(), target.artifactId(), result.versionId());
        boolean cardSelected = selectResult && canvas.selectTaskResultWithinChange(
                ownerId, lease.projectId(), target.canvasItemId(), target.artifactId(),
                target.expectedCurrentVersionId(), result.versionId(),
                lease.input().has("resultSelectionEpoch") ? lease.input().path("resultSelectionEpoch").asLong() : null,
                lease.input().has("resultDraftVersion") ? lease.input().path("resultDraftVersion").asLong() : null);
        return new ArtifactService.TaskVersionResult(result.versionId(), cardSelected);
    }

    private static boolean isDramaTask(Task task) {
        return MediaExecutionSurface.isComicDrama(task)
                || task.stepKey() != null && task.stepKey().startsWith("comic-drama:");
    }

    private static boolean isVideoStudioTask(Task task) {
        return MediaExecutionSurface.isVideoStudio(task) || task.input().has("studioGenerationId")
                || task.stepKey() != null && task.stepKey().startsWith("video-studio:");
    }

    private static boolean sameStudioInput(Task lease, Task current) {
        return lease.input().equals(current.input()) && lease.kind() == current.kind()
                && lease.projectId().equals(current.projectId())
                && java.util.Objects.equals(lease.runId(), current.runId())
                && java.util.Objects.equals(lease.stepKey(), current.stepKey());
    }

    /** Studio never routes to canvas placement, even if a frozen or database target says otherwise. */
    private void validateStudioSurface(UUID ownerId, Task task, TaskRepository.ArtifactTarget target) {
        JsonNode input = task.input();
        boolean hasNode = target.canvasItemId() != null || input.has("canvasItemId") || input.has("sourceCanvasItemId");
        if (isDramaTask(task)) {
            if (!MediaExecutionSurface.isComicDrama(task) || task.stepKey() == null
                    || !task.stepKey().startsWith("comic-drama:")
                    || hasNode || task.runId() != null || isVideoStudioTask(task)
                    || !target.projectId().equals(task.projectId()) || !target.taskId().equals(task.id())
                    || !target.artifactId().toString().equals(input.path("artifactId").asText())
                    || target.expectedCurrentVersionId() != null || target.expectedArtifactVersion() != 0)
                throw staleMediaInput();
            projects.requireComicDramaProject(ownerId, task.projectId());
        } else if (isVideoStudioTask(task)) {
            try {
                UUID generation = UUID.fromString(input.path("studioGenerationId").asText());
                if (!MediaExecutionSurface.isVideoStudio(task) || task.kind() != Task.Kind.VIDEO_GENERATION
                        || hasNode || task.runId() != null || input.has("runId") || input.has("compositionRunId")
                        || input.has("agentLocalOrigin") || input.has(Task.APPROVAL_INPUT_PROPERTY)
                        || input.has("videoOperation") || input.has("videoComposition")
                        || input.has(VideoOperation.SILENT_VIDEO_TARGET)
                        || !("video-studio:" + generation).equals(task.stepKey())
                        || !target.taskId().equals(task.id()) || !target.projectId().equals(task.projectId())
                        || !target.artifactId().toString().equals(input.path("artifactId").asText())
                        || target.expectedCurrentVersionId() != null || target.expectedArtifactVersion() != 0
                        || !validVideoStudioMediaInput(input)) {
                    throw new IllegalArgumentException("Contradictory video Studio task snapshot");
                }
                projects.requireVideoStudioScope(ownerId, task.projectId());
                if (artifacts.getTaskResultTarget(ownerId, task.projectId(), target.artifactId())
                        .kind() != Artifact.Kind.VIDEO) {
                    throw new IllegalArgumentException("Video Studio task target is not a video");
                }
            } catch (IllegalArgumentException | ApiProblemException invalid) {
                throw staleMediaInput();
            }
        } else if (MediaExecutionSurface.isImageStudio(task)
                && (task.kind() != Task.Kind.IMAGE_GENERATION || task.runId() != null || hasNode)) {
            throw validation(ApiMessage.of(
                    "api.task-service.card-targets-for-the-media-task-were-inconsistent-with-fixed"));
        }
    }

    private static final Set<String> STUDIO_REFERENCE_FIELDS = Set.of("assetId", "artifactId", "versionId", "role",
            "order");
    private static final Set<String> STUDIO_RELAY_REFERENCE_FIELDS = Set.of("assetId", "artifactId", "versionId",
            "role", "order", "relayProfileId");

    private static boolean validVideoStudioMediaInput(JsonNode input) {
        JsonNode media = input.path("mediaInput");
        JsonNode images = media.path("images");
        JsonNode videos = media.path("videos");
        JsonNode audios = media.path("audios");
        JsonNode seconds = input.path("durationSeconds");
        JsonNode mediaSeconds = media.path("durationSeconds");
        String workflow = input.path("workflowVersion").asText();
        boolean originalAdapters = workflow.startsWith("MOCK_VIDEO:")
                || workflow.startsWith(MediaAdapterRegistry.SEEDANCE_2 + ":");
        boolean hasDuration = input.hasNonNull("durationSeconds");
        if (!input.path("schemaVersion").isIntegralNumber() || !input.path("schemaVersion").canConvertToInt()
                || input.path("schemaVersion").intValue() != 7
                || (hasDuration
                        ? !seconds.isIntegralNumber() || !seconds.canConvertToInt()
                                || seconds.intValue() < 1 || seconds.intValue() > (originalAdapters
                                        ? 30
                                        : MediaAdapterRegistry.RUNNINGHUB_MAX_VIDEO_SECONDS)
                                || !seconds.equals(mediaSeconds)
                        : originalAdapters || media.hasNonNull("durationSeconds"))
                || !media.path("parameters").isObject()
                || !images.isArray() || !videos.isArray() || !audios.isArray()
                || media.has("canvasItemId") || media.has("sourceCanvasItemId"))
            return false;
        JsonNode configuredRatio = media.path("providerParameters").path("aspectRatio");
        if ((originalAdapters || !configuredRatio.isMissingNode())
                && (!configuredRatio.isTextual()
                        || !VideoGenerationParameters.ASPECT_RATIOS.contains(configuredRatio.asText())
                        || VideoGenerationParameters.AUTO_ASPECT_RATIO.equals(configuredRatio.asText())
                        || !configuredRatio.equals(media.path("parameters").path("aspectRatio"))))
            return false;
        return switch (media.path("mode").asText()) {
            case "TEXT" -> images.isEmpty() && videos.isEmpty() && audios.isEmpty();
            case "START_END" -> videos.isEmpty() && audios.isEmpty() && (images.size() == 1 || images.size() == 2)
                    && validStudioReference(images.get(0), MediaDraft.InputRole.START_FRAME, 0, false)
                    && (images.size() == 1
                            || validStudioReference(images.get(1), MediaDraft.InputRole.END_FRAME, 1, false));
            case "GENERAL_REFERENCE" -> (!images.isEmpty() || !videos.isEmpty() || !audios.isEmpty()
                    || input.hasNonNull("providerProtocol"))
                    && validStudioReferences(images, MediaDraft.InputRole.REFERENCE)
                    && validStudioReferences(videos, MediaDraft.InputRole.VIDEO_REFERENCE)
                    && validStudioReferences(audios, MediaDraft.InputRole.AUDIO_REFERENCE);
            default -> false;
        };
    }

    private static boolean validStudioReferences(JsonNode group, MediaDraft.InputRole role) {
        Set<String> versions = new java.util.HashSet<>();
        for (int index = 0; index < group.size(); index++) {
            JsonNode item = group.get(index);
            if (!validStudioReference(item, role, index, true) || !versions.add(item.path("versionId").asText()))
                return false;
        }
        return true;
    }

    private static boolean validStudioReference(JsonNode item, MediaDraft.InputRole role, int order,
            boolean permitsRelay) {
        return (item.propertyNames().equals(STUDIO_REFERENCE_FIELDS)
                || permitsRelay && item.propertyNames().equals(STUDIO_RELAY_REFERENCE_FIELDS)
                        && (item.path("relayProfileId").isNull() || isCanonicalUuid(item.path("relayProfileId"))))
                && role.name().equals(item.path("role").asText())
                && item.path("order").isIntegralNumber() && item.path("order").canConvertToInt()
                && item.path("order").intValue() == order
                && isCanonicalUuid(item.path("assetId")) && isCanonicalUuid(item.path("artifactId"))
                && isCanonicalUuid(item.path("versionId"));
    }

    private static boolean isCanonicalUuid(JsonNode input) {
        return input.isTextual() && UUID.fromString(input.asText()).toString().equals(input.asText());
    }

    private boolean studioVersionsCurrent(UUID owner, UUID project, JsonNode group, Artifact.Kind kind) {
        for (JsonNode item : group) {
            var version = artifacts.requireMediaVersionForTask(owner, project,
                    UUID.fromString(item.path("versionId").asText()), kind);
            if (!version.artifactId().toString().equals(item.path("artifactId").asText())
                    || !version.content().path("assetId").asText().equals(item.path("assetId").asText())
                    || artifacts.get(owner, project, version.artifactId()).artifact().archivedAt() != null)
                return false;
        }
        return true;
    }

    private static ApiProblemException staleMediaInput() {
        return new ApiProblemException(HttpStatus.CONFLICT, "TASK_INPUT_STALE",
                ApiMessage.of("api.task-service.task-input-has-expired"),
                ApiMessage.of("api.task-service.the-input-image-or-draft-has-been-modified-and-the"), false);
    }

    /** Native multi-output responses retain every immutable result without invoking canvas placement. */
    private ArrayNode archiveStudioAdditionalResults(UUID ownerId, Task lease,
            TaskRepository.ArtifactTarget target, List<ArchivedProviderResult> results) {
        ArrayNode output = objectMapper.createArrayNode();
        boolean drama = MediaExecutionSurface.isComicDrama(lease);
        boolean mixed = MediaExecutionSurface.isVideoStudio(lease) || drama;
        var primaryKind = Artifact.Kind.valueOf(lease.kind().name().replace("_GENERATION", ""));
        for (ArchivedProviderResult extra : results) {
            if (extra.primary())
                continue;
            if (!mixed && extra.kind() != Artifact.Kind.IMAGE
                    || !lease.id().toString().equals(extra.content().path("sourceTaskId").asText())) {
                throw validation(ApiMessage.of("api.task-service.extra-results-sourcetaskid-is-invalid"));
            }
            // A workflow can return companion audio/images; archive them privately without making canvas nodes.
            var companion = mixed && extra.kind() != primaryKind
                    ? artifacts.createTaskMediaIdentityWithinChange(ownerId, lease.projectId(), extra.kind(),
                            (drama ? "Comic drama " : "Video Studio ")
                                    + extra.kind().name().toLowerCase(java.util.Locale.ROOT) + " output")
                    : null;
            UUID artifactId = companion == null ? target.artifactId() : companion.id();
            var version = artifacts.appendTaskVersionWithinChange(ownerId, lease.projectId(), artifactId,
                    null, target.expectedCurrentVersionId(), target.expectedArtifactVersion(), extra.content(),
                    lease.input().path("mediaInput"), false);
            ObjectNode entry = output.addObject().put("ordinal", extra.ordinal())
                    .put("artifactId", artifactId.toString())
                    .put("artifactVersionId", version.versionId().toString()).put("selected", false);
            if (companion != null)
                entry.put("kind", extra.kind().name());
        }
        return output;
    }

    /** Ordinary additional outputs consume layout positions; the prebuilt silent-video node does not. */
    private ArrayNode archiveAdditionalResults(UUID ownerId, Task lease, TaskRepository.ArtifactTarget target,
            List<ArchivedProviderResult> results, boolean allowTargetSelection, boolean allowAdditionalSelection) {
        ArrayNode output = objectMapper.createArrayNode();
        int outputIndex = 1;
        for (ArchivedProviderResult extra : results) {
            if (extra.primary())
                continue;
            if (!lease.id().toString().equals(extra.content().path("sourceTaskId").asText())) {
                throw validation(ApiMessage.of("api.task-service.extra-results-sourcetaskid-is-invalid"));
            }
            if (lease.input().has(VideoOperation.SILENT_VIDEO_TARGET) && extra.kind() == Artifact.Kind.VIDEO
                    && VideoOperation.SILENT_VIDEO_RESULT
                            .equals(extra.content().path("parameters").path("videoOperationOutput").asText())) {
                output.add(archiveSilentVideoResult(ownerId, lease, extra, allowTargetSelection));
                continue;
            }
            Artifact extraArtifact = artifacts.getTaskResultTarget(ownerId, lease.projectId(), target.artifactId());
            if (extraArtifact.kind() != extra.kind()) {
                extraArtifact = artifacts.createTaskMediaIdentityWithinChange(ownerId, lease.projectId(), extra.kind(),
                        "RunningHub " + extra.kind() + " " + (outputIndex + 1));
            }
            var extraVersion = artifacts.appendTaskVersionWithinChange(ownerId, lease.projectId(), extraArtifact.id(),
                    lease.originatingRunId(), null,
                    extraArtifact.version(), extra.content(), lease.input().path("mediaInput"), false);
            var extraCard = canvas.placeTaskMediaOutputWithinChange(ownerId, lease.projectId(), target.canvasItemId(),
                    extraArtifact.id(),
                    outputIndex++, lease.input().path("mediaInput"));
            if (extraCard != null)
                canvas.recordTaskMediaVersionWithinChange(ownerId, lease.projectId(), extraCard.id(),
                        extraArtifact.id(), extraVersion.versionId());
            boolean extraSelected = extraCard != null && allowAdditionalSelection
                    && canvas.selectTaskResultWithinChange(
                            ownerId, lease.projectId(), extraCard.id(), extraArtifact.id(), null,
                            extraVersion.versionId(), null, null);
            output.addObject().put("ordinal", extra.ordinal()).put("artifactId", extraArtifact.id().toString())
                    .put("canvasItemId", extraCard == null ? null : extraCard.id().toString())
                    .put("artifactVersionId", extraVersion.versionId().toString()).put("selected", extraSelected);
        }
        return output;
    }

    /** This output commits its own frozen node CAS, even if the primary audio node was removed. */
    private ObjectNode archiveSilentVideoResult(UUID ownerId, Task lease, ArchivedProviderResult extra,
            boolean allowTargetSelection) {
        JsonNode silent = lease.input().path(VideoOperation.SILENT_VIDEO_TARGET);
        UUID artifactId = UUID.fromString(silent.path("artifactId").asText());
        UUID itemId = UUID.fromString(silent.path("canvasItemId").asText());
        UUID parent = UUID.fromString(silent.path("parentVersionId").asText());
        var version = artifacts.appendTaskVersionWithinChange(ownerId, lease.projectId(),
                artifactId, lease.originatingRunId(), parent, silent.path("artifactVersion").asLong(),
                extra.content(), lease.input().path("mediaInput"), false);
        canvas.recordTaskMediaVersionWithinChange(ownerId, lease.projectId(), itemId, artifactId, version.versionId());
        boolean selected = allowTargetSelection && canvas.selectTaskResultWithinChange(ownerId, lease.projectId(),
                itemId, artifactId, parent, version.versionId(),
                silent.path("resultSelectionEpoch").asLong(), silent.path("resultDraftVersion").asLong());
        return objectMapper.createObjectNode().put("ordinal", extra.ordinal()).put("artifactId", artifactId.toString())
                .put("canvasItemId", itemId.toString()).put("artifactVersionId", version.versionId().toString())
                .put("selected", selected);
    }

    /** Persist model failure feedback and fence the old stream before waiting or abandoning. */
    @Transactional
    public Task recordAgentModelFailure(Task lease, String workerId, JsonNode retry,
            String errorCode, Instant nextActionAt, boolean exhausted) {
        UUID ownerId = tasks.ownerId(lease.id()).orElseThrow(this::notFound);
        return events.recordChange(ownerId, lease.projectId(), () -> {
            Instant now = clock.instant();
            if (!tasks.lockActiveAgentTurnLease(lease.projectId(), lease.runId(), lease.id(),
                    validateWorkerId(workerId), lease.leaseEpoch(), now))
                throw leaseLost();
            Task before = tasks.findById(lease.id()).orElseThrow(this::notFound);
            JsonNode interrupted = interruptedAgentOutput(before);
            ObjectNode output = interrupted == null ? objectMapper.createObjectNode() : (ObjectNode) interrupted;
            output.put("schemaVersion", 1);
            output.set(Task.MODEL_RETRY_PROPERTY, retry.deepCopy());
            boolean changed = exhausted
                    ? tasks.finish(lease.id(), workerId, lease.leaseEpoch(), Task.Status.FAILED,
                            output, validateErrorCode(errorCode), now)
                    : tasks.deferAgentTurnRetry(lease, workerId, output,
                            validateErrorCode(errorCode), nextActionAt, now);
            if (!changed)
                throw leaseLost();
            Task updated = tasks.findById(lease.id()).orElseThrow(this::notFound);
            if (stream(before).path("status").asText().equals(AgentStreamStatus.STREAMING.name())) {
                AgentRun run = runs.get(ownerId, lease.projectId(), lease.runId());
                events.append(ownerId, lease.projectId(), streamEvent("agent.turn.stream.interrupted",
                        updated, run.version(), stream(updated), null));
            }
            events.append(ownerId, lease.projectId(), taskEvent(updated, false));
            return ProjectEventService.Change.unchanged(updated);
        }).value();
    }

    /** 当前租约确认本地失败后写入错误码；若外部请求状态仍不明，不得使用此路径判定失败。 */
    @Transactional
    public void fail(Task lease, String workerId, String errorCode) {
        String normalizedCode = validateErrorCode(errorCode);
        Instant now = clock.instant();
        UUID ownerId = tasks.ownerId(lease.id()).orElseThrow(this::notFound);
        events.recordChange(ownerId, lease.projectId(), () -> {
            Task before = tasks.findById(lease.id()).orElseThrow(this::notFound);
            if (before.cancelRequested()) {
                if (!tasks.finishCanceled(lease, validateWorkerId(workerId), now)) {
                    throw leaseLost();
                }
            } else if (!tasks.finish(lease.id(), validateWorkerId(workerId),
                    lease.leaseEpoch(), Task.Status.FAILED, interruptedAgentOutput(before), normalizedCode, now)) {
                if (tasks.findById(lease.id()).filter(Task::cancelRequested).isEmpty()
                        || !tasks.finishCanceled(lease, validateWorkerId(workerId), now)) {
                    throw leaseLost();
                }
            }
            Task updated = tasks.findById(lease.id()).orElseThrow(this::notFound);
            if ((updated.runId() == null || updated.approvedMedia())
                    && (updated.kind() == Task.Kind.IMAGE_GENERATION
                            || updated.kind() == Task.Kind.VIDEO_GENERATION
                            || updated.kind() == Task.Kind.AUDIO_GENERATION)
                    && before.status() == Task.Status.RUNNING
                    && before.providerRequestId() == null && !before.hasStudioImageResult()
                    && (updated.status() == Task.Status.FAILED
                            || updated.status() == Task.Status.CANCELED)) {
                usage.releaseUnsubmittedMediaTask(ownerId, updated);
            }
            if (updated.kind() == Task.Kind.TEXT_GENERATION && before.output() == null
                    && (updated.status() == Task.Status.FAILED
                            || updated.status() == Task.Status.CANCELED)) {
                usage.releaseDirectTextTask(ownerId, updated);
            }
            if (before.kind() == Task.Kind.AGENT_TURN
                    && stream(before).path("status").asText().equals(AgentStreamStatus.STREAMING.name())
                    && stream(updated).path("status").asText().equals(AgentStreamStatus.INTERRUPTED.name())) {
                AgentRun run = runs.get(ownerId, updated.projectId(), updated.runId());
                events.append(ownerId, lease.projectId(), streamEvent("agent.turn.stream.interrupted",
                        updated, run.version(), stream(updated), null));
            }
            events.append(ownerId, lease.projectId(), taskEvent(updated, false));
            blockWaitingRunForMedia(ownerId, updated);
            return ProjectEventService.Change.unchanged(null);
        });
    }

    /** 提交前发现媒体输入已过期时阻断任务，等待用户基于新版本重新审批计划。 */
    @Transactional
    public void blockStaleInput(Task lease, String workerId) {
        blockPreSubmission(lease, workerId, "TASK_INPUT_STALE");
    }

    /** 在保存外部提交检查点前阻断配置或输入无效的任务，避免形成无法核对的半提交。 */
    @Transactional
    public void blockPreSubmission(Task lease, String workerId, String errorCode) {
        if (errorCode == null || !PREFLIGHT_CODE.matcher(errorCode).matches()) {
            throw validation(ApiMessage.of("api.task-service.unsupported-pre-commit-blocking-reason"));
        }
        UUID ownerId = tasks.ownerId(lease.id()).orElseThrow(this::notFound);
        events.recordChange(ownerId, lease.projectId(), () -> {
            if (!tasks.finishMediaPreflight(lease.id(), validateWorkerId(workerId), lease.leaseEpoch(), errorCode,
                    clock.instant())) {
                throw leaseLost();
            }
            Task updated = tasks.findById(lease.id()).orElseThrow(this::notFound);
            if (updated.runId() == null || updated.approvedMedia() || isVideoStudioTask(updated)) {
                usage.releaseMediaPreflight(ownerId, new ConfirmedMediaPreflight(updated));
            }
            events.append(ownerId, lease.projectId(), taskEvent(updated, false));
            if (!isVideoStudioTask(updated))
                blockWaitingRunForMedia(ownerId, updated);
            return ProjectEventService.Change.unchanged(null);
        });
    }

    /** Provider 明确拒绝或本地编辑已确定停止时记为失败；不确定的外部超时/断线仍须核对。 */
    @Transactional
    public void rejectSubmission(Task lease, String workerId, String errorCode) {
        finishRejection(lease, workerId, errorCode, null);
    }

    /** Persist a bounded, local-only diagnosis atomically with failure under the active lease.
     * Never accept model prose, URLs or arbitrary output from an external rejection. */
    @Transactional
    public void rejectSilentComposition(Task lease, String workerId, List<Integer> silentClips) {
        var shots = lease.input().path("videoComposition").path("shots");
        if (!lease.isVideoComposition() || !shots.isArray() || silentClips.isEmpty()
                || silentClips.size() > shots.size() || Set.copyOf(silentClips).size() != silentClips.size()
                || silentClips.stream().anyMatch(index -> index < 0 || index >= shots.size()
                        || !shots.path(index).path("requireOriginalAudio").asBoolean(false)))
            throw new IllegalArgumentException("Invalid local composition diagnosis");
        var diagnostic = objectMapper.createObjectNode();
        diagnostic.set("silentClips", objectMapper.valueToTree(silentClips));
        finishRejection(lease, workerId, "VIDEO_COMPOSITION_ORIGINAL_AUDIO_MISSING", diagnostic);
    }

    private void finishRejection(Task lease, String workerId, String errorCode, JsonNode compositionDiagnostic) {
        String normalizedCode = validateErrorCode(errorCode);
        Instant now = clock.instant();
        UUID ownerId = tasks.ownerId(lease.id()).orElseThrow(this::notFound);
        events.recordChange(ownerId, lease.projectId(), () -> {
            if (!tasks.rejectSubmission(lease, validateWorkerId(workerId), normalizedCode, now,
                    compositionDiagnostic)) {
                throw leaseLost();
            }
            Task updated = tasks.findById(lease.id()).orElseThrow(this::notFound);
            // A local editor's confirmed failure or cancellation cannot have consumed a Provider request.
            // External rejections keep their existing accounting boundary.
            if (updated.isCancelableLocalProcessing()
                    && (updated.status() == Task.Status.CANCELED || updated.status() == Task.Status.FAILED))
                usage.releaseUnsubmittedMediaTask(ownerId, updated);
            events.append(ownerId, lease.projectId(), taskEvent(updated, true));
            blockWaitingRunForMedia(ownerId, updated);
            return ProjectEventService.Change.unchanged(null);
        });
    }

    /**
     * 无法确认外部是否受理或完成时，立即按原因码转 UNKNOWN，不再等租约到期。
     *
     * <p>CAS 失败不抛异常：租约若在调用期间过期（例如租约被配得短于客户端超时），
     * {@link #recoverExpiredSubmissions} 会接手同一条记录。若这里把 {@code leaseLost()}
     * 抛出去，调度器只会记一条错误日志，任务照样停在 SUBMITTING 等满租约，且只剩笼统的
     * 兜底原因码——正是本方法与原因码改造要消除的现象。
     *
     * @return 是否由本次调用写入；{@code false} 表示租约已失效，交由兜底扫描处理
     */
    @Transactional
    public boolean markSubmissionUnknown(Task lease, String workerId, String errorCode) {
        String normalizedCode = validateErrorCode(errorCode);
        Instant now = clock.instant();
        UUID ownerId = tasks.ownerId(lease.id()).orElseThrow(this::notFound);
        return events.recordChange(ownerId, lease.projectId(), () -> {
            if (!tasks.markSubmissionUnknown(lease, validateWorkerId(workerId), normalizedCode,
                    now)) {
                return ProjectEventService.Change.unchanged(false);
            }
            Task updated = tasks.findById(lease.id()).orElseThrow(this::notFound);
            events.append(ownerId, lease.projectId(), taskEvent(updated, true));
            // 必须转过等待中的 Run：人工重试要求 Run 处于 BLOCKED/WAITING_TASKS。
            blockWaitingRunForMedia(ownerId, updated);
            return ProjectEventService.Change.unchanged(true);
        }).value();
    }

    private static int maximumProviderResults(Task task) {
        return dev.agenvas.provider.domain.NativeMediaProtocol.PROTOCOL_ID
                .equals(task.input().path("providerProtocol").asText())
                        ? dev.agenvas.provider.domain.NativeMediaProtocol.MAX_RESULTS
                        : RunningHubDefinition.MAX_OUTPUTS;
    }

    /**
     * Confirms a one-shot image response without inventing a provider request ID. The marker is saved before
     * consuming its stream so lease recovery can only archive saved bytes, including after cancellation.
     */
    @Transactional
    public void checkpointStudioImageResult(Task lease, String workerId, String requestKey, JsonNode metadata) {
        if (!MediaExecutionSurface.isImageStudio(lease) || lease.kind() != Task.Kind.IMAGE_GENERATION
                || requestKey == null || !requestKey.matches("[0-9a-fA-F-]{36}"))
            throw validation(ApiMessage.of("api.task-service.the-resulting-list-is-invalid"));
        UUID.fromString(requestKey);
        UUID ownerId = tasks.ownerId(lease.id()).orElseThrow(this::notFound);
        events.recordChange(ownerId, lease.projectId(), () -> {
            Task current = tasks.findById(lease.id()).orElseThrow(this::notFound);
            ObjectNode output = current.output() != null && current.output().isObject()
                    ? (ObjectNode) current.output().deepCopy()
                    : objectMapper.createObjectNode();
            ObjectNode completed = output.putObject(Task.STUDIO_IMAGE_RESULT_PROPERTY)
                    .put("schemaVersion", Task.STUDIO_IMAGE_RESULT_SCHEMA_VERSION).put("requestKey", requestKey);
            // OpenAI's public usage is bounded numeric data; no raw model response, URL or reasoning is stored.
            JsonNode usage = metadata == null ? null : metadata.get("imageTokenUsage");
            if (usage != null && usage.isObject()) {
                ObjectNode safe = objectMapper.createObjectNode();
                boolean valid = usage.path("valid").asBoolean(false);
                for (String key : dev.agenvas.provider.domain.OpenAiImageUsage.COUNTS) {
                    JsonNode count = usage.get(key);
                    if (count == null || count.isNull())
                        safe.putNull(key);
                    else if (count.isIntegralNumber() && count.canConvertToInt() && count.asInt() >= 0)
                        safe.put(key, count.asInt());
                    else {
                        safe.putNull(key);
                        valid = false;
                    }
                }
                safe.put("valid", valid);
                String model = usage.path("model").asText("");
                if (model.matches("[A-Za-z0-9][A-Za-z0-9._:/-]{0,119}"))
                    safe.put("model", model);
                completed.putObject("providerMetadata").set("imageTokenUsage", safe);
            }
            if (!tasks.checkpointStudioImageResult(lease, validateWorkerId(workerId), output, clock.instant()))
                throw leaseLost();
            Task updated = tasks.findById(lease.id()).orElseThrow(this::notFound);
            return ProjectEventService.Change.changed(null, taskEvent(updated, true));
        });
    }

    /** Releases the failed archive phase, preserving the known completed result and its original usage. */
    @Transactional
    public void waitForStudioImageArchive(Task lease, String workerId) {
        UUID ownerId = tasks.ownerId(lease.id()).orElseThrow(this::notFound);
        events.recordChange(ownerId, lease.projectId(), () -> {
            Task current = tasks.findById(lease.id()).orElseThrow(this::notFound);
            if (!current.hasStudioImageResult() || !tasks.deferStudioImageArchive(lease,
                    validateWorkerId(workerId), clock.instant().plusSeconds(1), clock.instant()))
                throw leaseLost();
            Task updated = tasks.findById(lease.id()).orElseThrow(this::notFound);
            return ProjectEventService.Change.changed(null, taskEvent(updated, true));
        });
    }

    /** Capture synchronous outputs and acknowledge the original response in one fenced transaction. */
    @Transactional
    public void waitForProviderWithResults(Task lease, String workerId, String requestId,
            ProviderResultManifest manifest) {
        checkpointProviderResults(lease, workerId, manifest);
        waitForProvider(lease, workerId, requestId, clock.instant().plusSeconds(1));
    }

    /** 外部请求受理且原请求 ID 已落库后释放 Worker 租约，后续由轮询任务接续。 */
    @Transactional
    public void waitForProvider(
            Task lease,
            String workerId,
            String providerRequestId,
            Instant nextActionAt) {
        String requestId = providerRequestId == null ? "" : providerRequestId.trim();
        Instant now = clock.instant();
        if (requestId.isEmpty()
                || requestId.length() > 512
                || nextActionAt == null
                || nextActionAt.isBefore(now)) {
            throw validation(ApiMessage.of("api.task-service.provider-requestid-or-next-check-time-is-invalid"));
        }
        UUID ownerId = tasks.ownerId(lease.id()).orElseThrow(this::notFound);
        events.recordChange(ownerId, lease.projectId(), () -> {
            if (!tasks.acknowledgeSubmission(lease.id(), validateWorkerId(workerId),
                    lease.leaseEpoch(), requestId, nextActionAt, now)) {
                throw leaseLost();
            }
            Task updated = tasks.findById(lease.id()).orElseThrow(this::notFound);
            return ProjectEventService.Change.changed(null, taskEvent(updated, false));
        });
    }

    /** 原请求仍在执行时只更新下一次查询时间，不重新提交生成请求。 */
    @Transactional
    public void deferProviderPoll(Task lease, String workerId, Instant nextActionAt) {
        Instant now = clock.instant();
        if ((lease.providerRequestId() == null && !lease.hasStudioImageResult()) || nextActionAt == null
                || !nextActionAt.isAfter(now)) {
            throw validation(ApiMessage
                    .of("api.task-service.the-original-provider-requestid-and-future-verification-time-are-required"));
        }
        UUID ownerId = tasks.ownerId(lease.id()).orElseThrow(this::notFound);
        events.recordChange(ownerId, lease.projectId(), () -> {
            if (!tasks.deferProviderPoll(lease.id(), validateWorkerId(workerId),
                    lease.leaseEpoch(), nextActionAt, now)) {
                throw leaseLost();
            }
            tasks.clearProviderPollFailures(lease.id());
            Task updated = tasks.findById(lease.id()).orElseThrow(this::notFound);
            return ProjectEventService.Change.changed(null, taskEvent(updated, true));
        });
    }

    /** 已受理请求查询、下载或归档失败时只重试该阶段，不重试外部生成提交。 */
    @Transactional
    public void retryProviderPoll(Task lease, String workerId, String errorCode) {
        String code = validateErrorCode(errorCode);
        int failures = tasks.providerPollFailureCount(lease.id()) + 1;
        if (failures > 5) {
            blockProviderPoll(lease, workerId, "PROVIDER_POLL_RETRY_EXHAUSTED");
        } else {
            long baseSeconds = 5L << (failures - 1);
            long jitter = ThreadLocalRandom.current().nextLong(-baseSeconds / 5,
                    baseSeconds / 5 + 1);
            deferProviderPoll(lease, workerId,
                    clock.instant().plusSeconds(baseSeconds + jitter));
        }
        tasks.recordProviderPollFailure(lease.id(), failures, code, clock.instant());
    }

    /** 原配置不再可安全查询时阻断轮询并保留已受理请求记录，避免隐去可能发生的外部费用。 */
    @Transactional
    public void blockProviderPoll(Task lease, String workerId, String errorCode) {
        String code = validateErrorCode(errorCode);
        Instant now = clock.instant();
        UUID ownerId = tasks.ownerId(lease.id()).orElseThrow(this::notFound);
        events.recordChange(ownerId, lease.projectId(), () -> {
            if (!tasks.blockProviderPoll(lease.id(), validateWorkerId(workerId),
                    lease.leaseEpoch(), code, now)) {
                throw leaseLost();
            }
            Task updated = tasks.findById(lease.id()).orElseThrow(this::notFound);
            events.append(ownerId, lease.projectId(), taskEvent(updated, true));
            blockWaitingRunForMedia(ownerId, updated);
            return ProjectEventService.Change.unchanged(null);
        });
    }

    /** Resumes reconciliation after explicit confirmation, leaving the original attempt and provider binding intact. */
    @Transactional
    public Task resumeBlockedDirectProviderPoll(UUID ownerId, UUID projectId, UUID taskId, long expectedVersion) {
        return events.recordChange(ownerId, projectId, () -> {
            projects.requireActiveProject(ownerId, projectId);
            Task current = tasks.find(ownerId, projectId, taskId).orElseThrow(this::notFound);
            if (current.version() != expectedVersion || !current.canResumeBlockedProviderPoll()
                    || !tasks.resumeBlockedDirectProviderPoll(current, clock.instant())) {
                throw new ApiProblemException(HttpStatus.CONFLICT, "TASK_POLL_RECOVERY_CONFLICT",
                        ApiMessage.of("api.task-service.poll-recovery-title"),
                        ApiMessage.of("api.task-service.poll-recovery-conflict"), true);
            }
            tasks.clearProviderPollFailures(taskId);
            Task resumed = tasks.findById(taskId).orElseThrow(this::notFound);
            return ProjectEventService.Change.changed(resumed, taskEvent(resumed, true));
        }).value();
    }

    /** 在网络调用前以当前租约写入 SUBMITTING 和固定 requestKey，这是识别不确定提交的检查点。 */
    @Transactional
    public UUID beginSubmission(Task lease, String workerId) {
        return beginSubmission(lease, workerId, null);
    }

    /** Version-pinned tasks recheck and lock both catalog rows in the checkpoint transaction. */
    @Transactional
    public UUID beginSubmission(Task lease, String workerId, MediaCapabilityBinding binding) {
        Instant now = clock.instant();
        UUID requestKey = UUID.randomUUID();
        UUID ownerId = tasks.ownerId(lease.id()).orElseThrow(this::notFound);
        return events.recordChange(ownerId, lease.projectId(), () -> {
            if (isVideoStudioTask(lease) || isDramaTask(lease) || MediaExecutionSurface.isImageStudio(lease)) {
                var target = tasks.findArtifactTarget(lease.id()).orElseThrow(() -> isVideoStudioTask(lease)
                        ? staleMediaInput()
                        : validation(ApiMessage.of(
                                "api.task-service.the-media-task-is-missing-a-snapshot-of-the-production")));
                validateStudioSurface(ownerId, lease, target);
            }
            if (isDramaTask(lease) && !sameStudioInput(lease, tasks.findById(lease.id()).orElseThrow(this::notFound)))
                throw staleMediaInput();
            if (isVideoStudioTask(lease)) {
                if (!sameStudioInput(lease, tasks.findById(lease.id()).orElseThrow(this::notFound)))
                    throw staleMediaInput();
                JsonNode media = lease.input().path("mediaInput");
                if (binding == null || !tasks.mediaBinding(lease.id()).filter(binding::equals).isPresent()
                        || !java.util.Objects.equals(DirectMediaTaskService.providerProtocol(binding.adapterId()),
                                lease.input().path("providerProtocol").asText(null))
                        || !binding.capabilityId().toString().equals(media.path("capabilityId").asText())
                        || !media.path("capabilityVersion").isIntegralNumber()
                        || !media.path("capabilityVersion").canConvertToInt()
                        || binding.capabilityVersion() != media.path("capabilityVersion").intValue()
                        || !(binding.adapterId() + ":" + binding.mappingSha256())
                                .equals(lease.input().path("workflowVersion").asText())) {
                    throw staleMediaInput();
                }
            }
            // The project-row lock also serializes draft and card changes, closing the
            // preflight-to-submission race before any provider request is sent.
            if (projects.getRetainedProject(ownerId, lease.projectId()).status() != Project.Status.ACTIVE) {
                throw new ApiProblemException(HttpStatus.CONFLICT, "TASK_PROJECT_ARCHIVED",
                        ApiMessage.of("api.project-service.project-archived"),
                        ApiMessage.of("api.task-service.no-new-media-build-requests-will-be-submitted-after-the"),
                        false);
            }
            if (binding != null && !tasks.lockCurrentMediaBinding(binding)) {
                throw new ApiProblemException(HttpStatus.CONFLICT, "MEDIA_CAPABILITY_CHANGED",
                        ApiMessage.of("api.task-service.media-capabilities-have-changed"),
                        ApiMessage.of(
                                "api.task-service.the-connection-or-capability-has-been-deactivated-modified-please-check"),
                        false);
            }
            if (!pinnedMediaInputsCurrent(ownerId, lease)) {
                throw staleMediaInput();
            }
            if (!tasks.beginSubmission(lease.id(), validateWorkerId(workerId), lease.leaseEpoch(),
                    UUID.randomUUID(), requestKey, now)) {
                throw leaseLost();
            }
            Task updated = tasks.findById(lease.id()).orElseThrow(this::notFound);
            return ProjectEventService.Change.changed(requestKey, taskEvent(updated, false));
        }).value();
    }

    /**
     * 过期提交先核对原任务的归档，再将无结果证据的提交转为 UNKNOWN。
     * 存储核对在数据库事务外执行。最终结果和用量仍由同一项目事务提交。
     *
     * @param requestedLimit 本轮最多扫描的记录数，实际还受配置上限约束
     * @return 本轮已恢复或转为 UNKNOWN 的任务数
     */
    @Transactional(propagation = Propagation.NEVER)
    public int recoverExpiredSubmissions(int requestedLimit) {
        int limit = Math.min(requestedLimit, properties.maxClaimBatch());
        if (limit < 1) {
            throw validation(ApiMessage.of("api.task-service.recovery-scan-limit-must-be-positive"));
        }
        Instant now = clock.instant();
        int recovered = 0;
        for (TaskRepository.ExpiredSubmission candidate : tasks.findExpiredSubmissions(now, limit)) {
            try {
                if (recoverArchivedSubmission(candidate, now)) {
                    recovered++;
                    continue;
                }
            } catch (RuntimeException failure) {
                // A storage outage is not evidence that the archive is absent. Retry on a later scan.
                if (failure instanceof ApiProblemException problem && "TASK_LEASE_LOST".equals(problem.code()))
                    continue;
                LOGGER.warn("Archived submission recovery failed for task {}: {}", candidate.taskId(),
                        failure.getClass().getSimpleName());
                deferArchivedSubmissionRecovery(candidate);
                continue;
            }
            if (events.recordChange(candidate.ownerId(), candidate.projectId(), () -> {
                if (!tasks.recoverExpiredSubmission(candidate.taskId(), now)) {
                    return ProjectEventService.Change.unchanged(false);
                }
                Task task = tasks.findById(candidate.taskId()).orElseThrow();
                events.append(candidate.ownerId(), candidate.projectId(),
                        taskEvent(task, true));
                blockWaitingRunForMedia(candidate.ownerId(), task);
                return ProjectEventService.Change.unchanged(true);
            }).value()) {
                recovered++;
            }
        }
        return recovered;
    }

    private void deferArchivedSubmissionRecovery(TaskRepository.ExpiredSubmission candidate) {
        Instant now = clock.instant();
        events.recordChange(candidate.ownerId(), candidate.projectId(), () -> {
            if (!tasks.deferExpiredSubmissionRecovery(candidate.taskId(), now, now.plus(ARCHIVE_RECOVERY_DELAY)))
                return ProjectEventService.Change.unchanged(null);
            Task deferred = tasks.findById(candidate.taskId()).orElseThrow(this::notFound);
            return ProjectEventService.Change.changed(null, taskEvent(deferred, true));
        });
    }

    private boolean recoverArchivedSubmission(TaskRepository.ExpiredSubmission candidate, Instant now) {
        Task task = tasks.findById(candidate.taskId()).orElseThrow(this::notFound);
        // The Studio archive worker resumes confirmed results with their checkpointed usage.
        if (task.hasStudioImageResult() || !isExpiredSubmission(task, now))
            return false;
        var binding = tasks.mediaBinding(task.id());
        if (binding.isEmpty())
            return false;
        var attempt = tasks.listProviderAttempts(candidate.ownerId(), candidate.projectId(), task.id()).stream()
                .filter(record -> record.status() == ProviderAttempt.Status.SUBMITTING).findFirst();
        if (attempt.isEmpty())
            return false;
        UUID requestKey = attempt.get().requestKey();
        var content = archivedMedia.recover(new AttemptContext(task, binding.get(), candidate.ownerId(),
                requestKey.toString(), null));
        if (content.isEmpty())
            return false;
        var kind = Artifact.Kind.valueOf(task.kind().name().replace("_GENERATION", ""));
        publishMediaResults(task, null, List.of(new ArchivedProviderResult(0, kind, true, content.get())), null,
                requestKey);
        return true;
    }

    private boolean isExpiredSubmission(Task task, Instant now) {
        return task.status() == Task.Status.SUBMITTING && task.providerRequestId() == null
                && task.leaseUntil() != null && !task.leaseUntil().isAfter(now);
    }

    /**
     * 关闭取消后仍占有过期租约的本地任务，释放未提交媒体或导出的用量预留。
     * 不恢复旧 Run，也不把本地关闭解释为 Provider 已取消。
     *
     * @param requestedLimit 本轮最多扫描的记录数，实际还受配置上限约束
     * @return 本轮成功关闭的任务数
     */
    public int recoverExpiredCancellations(int requestedLimit) {
        int limit = Math.min(requestedLimit, properties.maxClaimBatch());
        if (limit < 1) {
            throw validation(ApiMessage.of("api.task-service.recovery-scan-limit-must-be-positive"));
        }
        Instant now = clock.instant();
        int recovered = 0;
        for (TaskRepository.ExpiredSubmission candidate : tasks.findExpiredCanceledRunning(now, limit)) {
            if (events.recordChange(candidate.ownerId(), candidate.projectId(), () -> {
                if (!tasks.finishExpiredCanceledRunning(candidate.taskId(), now)) {
                    return ProjectEventService.Change.unchanged(false);
                }
                Task task = tasks.findById(candidate.taskId()).orElseThrow();
                if ((task.runId() == null || task.approvedMedia())
                        && (task.kind() == Task.Kind.IMAGE_GENERATION
                                || task.kind() == Task.Kind.VIDEO_GENERATION
                                || task.kind() == Task.Kind.AUDIO_GENERATION)
                        && task.providerRequestId() == null) {
                    usage.releaseUnsubmittedMediaTask(candidate.ownerId(), task);
                }
                events.append(candidate.ownerId(), candidate.projectId(),
                        taskEvent(task, false));
                return ProjectEventService.Change.unchanged(true);
            }).value()) {
                recovered++;
            }
        }
        return recovered;
    }

    /**
     * 将取消后晚到的结果写入原任务历史，再以同一租约完成本地取消状态；重复完成只允许同 epoch 重放。
     *
     * @param lease 原任务的租约快照
     * @param workerId 写回时必须匹配的 Worker 标识
     * @param output 晚到结果，供历史核查而不触发下游
     * @param now 本次记录结果的时间
     */
    private void preserveCanceledResult(Task lease, String workerId, JsonNode output, Instant now) {
        if (!tasks.recordLateResult(lease, output, now)) {
            throw leaseLost();
        }
        if (!tasks.finishCanceled(lease, validateWorkerId(workerId), now)) {
            Task current = tasks.findById(lease.id()).orElseThrow(this::notFound);
            if (current.status() != Task.Status.CANCELED
                    || current.leaseEpoch() != lease.leaseEpoch()) {
                throw leaseLost();
            }
        }
    }

    /**
     * 同 Run 的媒体任务失败、阻断或外部结果未知时，阻断仍在等待任务的 Run。
     *
     * @param ownerId 服务端确定的项目所有者 ID
     * @param task 发生终态失败或待核对状态的媒体任务
     */
    private void blockWaitingRunForMedia(UUID ownerId, Task task) {
        if (task.runId() == null || task.approvedMedia()
                || (task.kind() != Task.Kind.IMAGE_GENERATION
                        && task.kind() != Task.Kind.VIDEO_GENERATION)
                || (task.status() != Task.Status.FAILED
                        && task.status() != Task.Status.UNKNOWN
                        && task.status() != Task.Status.BLOCKED)) {
            return;
        }
        AgentRun run = runs.get(ownerId, task.projectId(), task.runId());
        if (run.status() == AgentRun.Status.WAITING_TASKS) {
            runs.transition(ownerId, task.projectId(), task.runId(), run.version(),
                    AgentRun.Status.BLOCKED);
        }
    }

    private ProjectEventService.EventDraft taskEvent(Task task, boolean costHint) {
        return TaskStatusEvents.statusChanged(objectMapper, task, possibleExternalCost(task, costHint));
    }

    private boolean possibleExternalCost(Task task, boolean costHint) {
        boolean costPossible = costHint
                || task.providerRequestId() != null
                || ((task.kind() == Task.Kind.IMAGE_GENERATION
                        || task.kind() == Task.Kind.VIDEO_GENERATION
                        || task.kind() == Task.Kind.AUDIO_GENERATION)
                        && (task.status() == Task.Status.SUBMITTING
                                || task.status() == Task.Status.WAITING_PROVIDER
                                || task.status() == Task.Status.UNKNOWN
                                || task.status() == Task.Status.CANCELED));
        return costPossible && !tasks.mediaBinding(task.id()).map(publications::isLocal).orElse(false);
    }

    /**
     * 图片任务核验参考图仍为原版本；视频任务还核验输入图片固定的精确版本未变。
     * 任一资源不可访问或输入结构损坏时返回 false，使旧结果只能保留在历史。
     *
     * @param ownerId 用于重新鉴权固定媒体输入的项目所有者 ID
     * @param task 创建时钉住输入图片的媒体任务
     * @return 自动选用生成结果的输入前提仍成立时为 true
     */
    private boolean pinnedMediaInputsCurrent(UUID ownerId, Task task) {
        JsonNode input = task.input();
        if (MediaExecutionSurface.isStudio(task) && !task.isVideoComposition()) {
            boolean mixed = MediaExecutionSurface.isVideoStudio(task) || MediaExecutionSurface.isComicDrama(task);
            try {
                JsonNode frozen = input.path("mediaInput");
                if (mixed)
                    return studioVersionsCurrent(ownerId, task.projectId(), frozen.path("images"), Artifact.Kind.IMAGE)
                            && studioVersionsCurrent(ownerId, task.projectId(), frozen.path("videos"),
                                    Artifact.Kind.VIDEO)
                            && studioVersionsCurrent(ownerId, task.projectId(), frozen.path("audios"),
                                    Artifact.Kind.AUDIO);
                JsonNode images = frozen.path("images");
                if (!images.isArray() || !frozen.path("audios").isArray() || !frozen.path("videos").isArray()
                        || !frozen.path("audios").isEmpty() || !frozen.path("videos").isEmpty())
                    return false;
                int order = 0;
                for (JsonNode image : images) {
                    if (!MediaDraft.InputRole.REFERENCE.name().equals(image.path("role").asText())
                            || image.path("order").asInt(-1) != order++)
                        return false;
                }
                return studioVersionsCurrent(ownerId, task.projectId(), images, Artifact.Kind.IMAGE);
            } catch (ApiProblemException | IllegalArgumentException unavailable) {
                return false;
            }
        }
        if (task.isAudioTrim()) {
            try {
                UUID sourceId = UUID.fromString(input.path("audioTrim").path("sourceVersionId").asText());
                var version = artifacts.requireMediaVersionForTask(ownerId, task.projectId(), sourceId,
                        Artifact.Kind.AUDIO);
                var references = input.path("mediaInput").path("audios");
                return references.isArray() && references.size() == 1
                        && sourceId.toString().equals(references.get(0).path("versionId").asText())
                        && version.artifactId().toString().equals(references.get(0).path("artifactId").asText())
                        && artifacts.get(ownerId, task.projectId(), version.artifactId()).artifact()
                                .archivedAt() == null;
            } catch (ApiProblemException | IllegalArgumentException unavailable) {
                return false;
            }
        }
        if (task.isVideoComposition()) {
            try {
                var sources = Map.of("images", Artifact.Kind.IMAGE, "videos", Artifact.Kind.VIDEO,
                        "audios", Artifact.Kind.AUDIO);
                for (var entry : sources.entrySet()) {
                    for (JsonNode source : input.path("mediaInput").path(entry.getKey())) {
                        var version = artifacts.requireMediaVersionForTask(ownerId, task.projectId(),
                                UUID.fromString(source.path("versionId").asText()), entry.getValue());
                        if (artifacts.get(ownerId, task.projectId(), version.artifactId()).artifact()
                                .archivedAt() != null)
                            return false;
                    }
                }
                return true;
            } catch (ApiProblemException | IllegalArgumentException unavailable) {
                return false;
            }
        }
        if (input.has("videoOperation")) {
            try {
                artifacts.requireMediaVersionForTask(ownerId, task.projectId(), UUID.fromString(
                        input.path("videoOperation").path("sourceVersionId").asText()),
                        dev.agenvas.artifact.domain.Artifact.Kind.VIDEO);
                return true;
            } catch (ApiProblemException | IllegalArgumentException unavailable) {
                return false;
            }
        }
        if (input.has("imageOperation")) {
            try {
                artifacts.requireImageVersionForTask(ownerId, task.projectId(), UUID.fromString(
                        input.path("imageOperation").path("sourceVersionId").asText()));
                return true;
            } catch (ApiProblemException | IllegalArgumentException unavailable) {
                return false;
            }
        }
        boolean cardOwnedDirectTask = input.hasNonNull("canvasItemId");
        if (cardOwnedDirectTask && input.has("mediaInput")) {
            try {
                UUID canvasItemId = UUID.fromString(input.path("canvasItemId").asText());
                if (!canvas.hasArtifactItem(ownerId, task.projectId(), canvasItemId,
                        UUID.fromString(input.path("artifactId").asText())))
                    return false;
                MediaDraft current = mediaDrafts.get(ownerId, task.projectId(), canvasItemId);
                JsonNode frozen = input.path("mediaInput");
                String currentMode = task.kind() == Task.Kind.IMAGE_GENERATION
                        ? MediaDraft.VideoInputMode.GENERAL_REFERENCE.name()
                        : task.kind() == Task.Kind.AUDIO_GENERATION ? "TEXT" : current.videoInputMode().name();
                if (!currentMode.equals(frozen.path("mode").asText())
                        || current.mediaInputs().size() != frozen.path("images").size() + frozen.path("audios").size()
                                + frozen.path("videos").size()) {
                    return false;
                }
                int imageIndex = 0;
                int audioIndex = 0;
                int videoIndex = 0;
                for (MediaDraft.MediaInput currentImage : current.mediaInputs()) {
                    boolean audio = currentImage.role() == MediaDraft.InputRole.AUDIO_REFERENCE;
                    boolean video = currentImage.role() == MediaDraft.InputRole.VIDEO_REFERENCE;
                    int index = audio ? audioIndex++ : video ? videoIndex++ : imageIndex++;
                    JsonNode frozenImage = frozen.path(audio ? "audios" : video ? "videos" : "images").get(index);
                    if (frozenImage == null
                            || !currentImage.versionId().toString().equals(
                                    frozenImage.path("versionId").asText())
                            || !currentImage.role().name().equals(
                                    frozenImage.path("role").asText())
                            || index != frozenImage.path("order").asInt(-1)) {
                        return false;
                    }
                    artifacts.requireMediaVersionForTask(ownerId, task.projectId(),
                            currentImage.versionId(),
                            dev.agenvas.artifact.application.MediaDraftService.mediaKind(currentImage.role()));
                }
                return true;
            } catch (ApiProblemException | IllegalArgumentException unavailable) {
                return false;
            }
        }
        return true;
    }

    /** 校验并去除步骤键首尾空白，保证持久化幂等键长度为 1 至 160 字符。 */
    private String validateStepKey(String value) {
        String normalized = value == null ? "" : value.trim();
        if (normalized.isEmpty() || normalized.length() > MAX_TASK_KEY_LENGTH) {
            throw validation(ApiMessage.of("api.task-service.stepkey-must-be-1-to-160-characters"));
        }
        return normalized;
    }

    /** 校验并去除 Worker 标识首尾空白，避免空标识参与租约条件更新。 */
    private String validateWorkerId(String value) {
        String normalized = value == null ? "" : value.trim();
        if (normalized.isEmpty() || normalized.length() > MAX_TASK_KEY_LENGTH) {
            throw validation(ApiMessage.of("api.task-service.workerid-must-be-1-to-160-characters"));
        }
        return normalized;
    }

    /** 将缺省失败归为 TASK_FAILED，并限制外部错误码进入持久化记录的长度。 */
    private String validateErrorCode(String errorCode) {
        String normalized = errorCode == null ? "TASK_FAILED" : errorCode.trim();
        if (normalized.isEmpty() || normalized.length() > MAX_ERROR_CODE_LENGTH) {
            throw validation(ApiMessage.of("api.task-service.task-errorcode-must-be-1-to-120-characters"));
        }
        return normalized;
    }

    /** 将任务不存在与越权读取统一映射为不会泄露资源存在性的 404 错误。 */
    private ApiProblemException notFound() {
        return new ApiProblemException(
                HttpStatus.NOT_FOUND,
                "RESOURCE_NOT_FOUND",
                ApiMessage.of("api.task-service.task-does-not-exist"),
                ApiMessage.of("api.task-service.the-task-does-not-exist-or-the-current-user-does"),
                false);
    }

    /** 当前 Worker 或租约 epoch 已失效时返回 409，拒绝旧结果写回。 */
    private ApiProblemException leaseLost() {
        return new ApiProblemException(
                HttpStatus.CONFLICT,
                "TASK_LEASE_LOST",
                ApiMessage.of("api.task-service.task-lease-has-expired"),
                ApiMessage.of("api.task-service.the-current-worker-or-leaseepoch-has-expired-and-the-results"),
                false);
    }

    /** 将任务命令的输入校验失败映射为稳定的 HTTP 400 错误。 */
    private ApiProblemException validation(ApiMessage detail) {
        return new ApiProblemException(
                HttpStatus.BAD_REQUEST,
                "VALIDATION_ERROR",
                ApiMessage.of("api.task-service.task-request-is-invalid"),
                detail,
                false);
    }
}
