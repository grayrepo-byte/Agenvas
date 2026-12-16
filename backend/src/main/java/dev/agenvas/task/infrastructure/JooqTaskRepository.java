package dev.agenvas.task.infrastructure;

import static dev.agenvas.db.Tables.AGENT_RUN;
import static dev.agenvas.db.Tables.MEDIA_CAPABILITY;
import static dev.agenvas.db.Tables.MEDIA_CAPABILITY_VERSION;
import static dev.agenvas.db.Tables.MEDIA_PROVIDER_CONNECTION;
import static dev.agenvas.db.Tables.PROJECT;
import static dev.agenvas.db.Tables.PROVIDER_ATTEMPT;
import static dev.agenvas.db.Tables.TASK;
import static dev.agenvas.db.Tables.TASK_ARTIFACT_TARGET;
import static dev.agenvas.db.Tables.TASK_LATE_RESULT;
import static dev.agenvas.db.Tables.TASK_MANUAL_REPLACEMENT;
import static dev.agenvas.db.Tables.TASK_PROVIDER_POLL_RETRY;

import dev.agenvas.shared.crypto.Sha256;
import dev.agenvas.db.tables.records.TaskManualReplacementRecord;
import dev.agenvas.db.tables.records.TaskRecord;
import dev.agenvas.provider.domain.MediaCapabilityBinding;
import dev.agenvas.project.domain.Project;
import dev.agenvas.run.application.RunTaskCancellation;
import dev.agenvas.run.application.RunTaskCreation;
import dev.agenvas.run.domain.AgentRun;
import dev.agenvas.shared.error.ProviderFailureCodes;
import dev.agenvas.task.application.TaskRepository;
import dev.agenvas.task.domain.ProviderAttempt;
import dev.agenvas.task.domain.Task;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Set;
import java.util.Optional;
import java.util.UUID;
import org.jooq.Condition;
import org.jooq.DSLContext;
import org.jooq.Field;
import org.jooq.JSONB;
import org.jooq.Record1;
import org.jooq.Table;
import org.jooq.impl.DSL;
import org.springframework.stereotype.Repository;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

/** PostgreSQL 任务队列实现；使用短事务 SKIP LOCKED 认领和 lease_epoch 隔离旧 Worker。 */
@Repository
public class JooqTaskRepository
        implements
            TaskRepository,
            RunTaskCancellation,
            RunTaskCreation,
            dev.agenvas.task.application.TaskStorageReferences {
    private static final int RECENT_TARGET_TASK_LIMIT = 50;

    @Override
    public boolean referencesStorageProfile(UUID profileId) {
        var reference = JSONB.valueOf("{\"videos\":[{\"relayProfileId\":\"" + profileId + "\"}]}");
        return dsl.fetchExists(dsl.selectOne().from(TASK)
                .where(DSL.condition("{0} @> {1}", TASK.INPUT_JSON, DSL.val(reference))
                        .or(DSL.condition("{0} ->> 'imageRelayProfileId' = {1}", TASK.INPUT_JSON,
                                DSL.val(profileId.toString())))));
    }

    @Override
    public boolean hasSettledAgentFailure(UUID projectId, UUID runId, int stepIndex) {
        var unresolved = TASK.as("unresolved_run_task");
        return dsl.fetchExists(dsl.selectOne().from(TASK)
                .where(TASK.PROJECT_ID.eq(projectId)).and(TASK.RUN_ID.eq(runId))
                .and(TASK.KIND.eq(Task.Kind.AGENT_TURN.name()))
                .and(TASK.STEP_KEY.eq("agent-turn-" + stepIndex))
                .and(TASK.STATUS.eq(Task.Status.FAILED.name()))
                .andNotExists(dsl.selectOne().from(unresolved)
                        .where(unresolved.PROJECT_ID.eq(projectId)).and(unresolved.RUN_ID.eq(runId))
                        .and(unresolved.STATUS.notIn(Task.Status.SUCCEEDED.name(),
                                Task.Status.FAILED.name(), Task.Status.CANCELED.name()))));
    }

    @Override
    public List<Task> stopForHistoryCleanup(List<UUID> taskIds, Instant now) {
        return dsl.update(TASK)
                .set(TASK.STATUS, Task.Status.CANCELED.name())
                .set(TASK.CANCEL_REQUESTED, true)
                .set(TASK.OUTPUT_JSON, interruptedAgentOutput())
                .set(TASK.ERROR_CODE, dev.agenvas.task.application.TaskHistoryCleanupService.CLEANED_ERROR_CODE)
                .setNull(TASK.LEASE_OWNER).setNull(TASK.LEASE_UNTIL)
                .set(TASK.LEASE_EPOCH, TASK.LEASE_EPOCH.plus(1))
                .set(TASK.VERSION, TASK.VERSION.plus(1))
                .set(TASK.COMPLETED_AT, utc(now)).set(TASK.UPDATED_AT, utc(now))
                .where(TASK.ID.in(taskIds))
                .and(TASK.STATUS.notIn(Task.Status.SUCCEEDED.name(), Task.Status.FAILED.name(),
                        Task.Status.CANCELED.name()))
                .returning().fetch(this::mapTask);
    }

    /** 人工替代审计行固定写入的确认码，与数据库约束的取值一致。 */
    private static final String CONFIRMATION_CODE_ACCEPT_POSSIBLE_DUPLICATE_COST = "ACCEPT_POSSIBLE_DUPLICATE_COST";

    /** 执行任务行的条件更新、行锁与产物目标查询。 */
    private final DSLContext dsl;
    /** 将 JSONB 输入、输出映射为受控 JSON 树。 */
    private static final ObjectMapper RESULT_MAPPER = tools.jackson.databind.json.JsonMapper.builder(
            tools.jackson.core.json.JsonFactory.builder()
                    .streamReadConstraints(tools.jackson.core.StreamReadConstraints.builder()
                            .maxStringLength(70 * 1024 * 1024).maxNestingDepth(32).build())
                    .build())
            .build();
    private final ObjectMapper objectMapper;

    /** 注入任务队列查询上下文和 JSON 映射器。 */
    public JooqTaskRepository(DSLContext dsl, ObjectMapper objectMapper) {
        this.dsl = dsl;
        this.objectMapper = objectMapper;
    }

    @Override
    public Optional<dev.agenvas.provider.domain.ProviderResultManifest> providerResultManifest(UUID taskId) {
        return dsl.select(TASK.PROVIDER_RESULT_MANIFEST).from(TASK).where(TASK.ID.eq(taskId))
                .and(TASK.PROVIDER_RESULT_MANIFEST.isNotNull()).fetchOptional(TASK.PROVIDER_RESULT_MANIFEST)
                .map(value -> RESULT_MAPPER.readValue(value.data(),
                        dev.agenvas.provider.domain.ProviderResultManifest.class));
    }

    @Override
    public boolean checkpointProviderResults(Task lease, String workerId,
            dev.agenvas.provider.domain.ProviderResultManifest manifest, Instant now) {
        return dsl.update(TASK)
                .set(TASK.PROVIDER_RESULT_MANIFEST, JSONB.valueOf(objectMapper.writeValueAsString(manifest)))
                .where(currentWorkerLease(lease.id(), workerId, lease.leaseEpoch(), now))
                .and(TASK.STATUS.in(Task.Status.RUNNING.name(), Task.Status.SUBMITTING.name()))
                .and(TASK.PROVIDER_RESULT_MANIFEST.isNull()).execute() == 1;
    }

    @Override
    public boolean checkpointStudioImageResult(Task lease, String workerId, JsonNode output, Instant now) {
        return dsl.update(TASK)
                .set(TASK.OUTPUT_JSON, JSONB.valueOf(output.toString()))
                .set(TASK.UPDATED_AT, utc(now)).set(TASK.VERSION, TASK.VERSION.plus(1))
                .where(currentWorkerLease(lease.id(), workerId, lease.leaseEpoch(), now))
                .and(TASK.PROJECT_ID.eq(lease.projectId())).and(TASK.KIND.eq(Task.Kind.IMAGE_GENERATION.name()))
                .and(DSL.condition("{0}->>'executionSurface' = 'IMAGE_STUDIO'", TASK.INPUT_JSON))
                .and(TASK.STATUS.eq(Task.Status.SUBMITTING.name())).and(TASK.PROVIDER_REQUEST_ID.isNull())
                .andNot(studioImageResult()).execute() == 1;
    }

    @Override
    public boolean deferStudioImageArchive(Task lease, String workerId, Instant nextActionAt, Instant now) {
        int changed = dsl.update(TASK)
                .set(TASK.STATUS, Task.Status.WAITING_PROVIDER.name())
                .set(TASK.NEXT_ACTION_AT, utc(nextActionAt))
                .set(TASK.ERROR_CODE, ProviderFailureCodes.STUDIO_IMAGE_ARCHIVE_RETRY)
                .setNull(TASK.LEASE_OWNER).setNull(TASK.LEASE_UNTIL)
                .set(TASK.UPDATED_AT, utc(now)).set(TASK.VERSION, TASK.VERSION.plus(1))
                .where(currentWorkerLease(lease.id(), workerId, lease.leaseEpoch(), now))
                .and(TASK.PROJECT_ID.eq(lease.projectId())).and(TASK.STATUS.eq(Task.Status.SUBMITTING.name()))
                .and(TASK.PROVIDER_REQUEST_ID.isNull()).and(studioImageResult()).execute();
        if (changed != 1)
            return false;
        int attemptChanged = dsl.update(PROVIDER_ATTEMPT)
                .set(PROVIDER_ATTEMPT.STATUS, ProviderAttempt.Status.ACCEPTED.name())
                .set(PROVIDER_ATTEMPT.UPDATED_AT, utc(now))
                .where(PROVIDER_ATTEMPT.TASK_ID.eq(lease.id())).and(PROVIDER_ATTEMPT.LEASE_EPOCH.eq(lease.leaseEpoch()))
                .and(PROVIDER_ATTEMPT.STATUS.eq(ProviderAttempt.Status.SUBMITTING.name())).execute();
        if (attemptChanged != 1)
            throw new IllegalStateException("Missing provider attempt for completed Studio response");
        return true;
    }

    /** Only server-written Studio completion progress authorizes local archival without an upstream ID. */
    private static Condition studioImageResult() {
        return TASK.KIND.eq(Task.Kind.IMAGE_GENERATION.name())
                .and(DSL.condition("coalesce({0}->>'executionSurface', '') = 'IMAGE_STUDIO'", TASK.INPUT_JSON))
                .and(DSL.condition("coalesce({0}->'studioImageResult'->>'schemaVersion', '') = '1'", TASK.OUTPUT_JSON));
    }

    @Override
    public boolean recordProviderFailure(Task current, String workerId, JsonNode output, Instant now) {
        return dsl.update(TASK).set(TASK.OUTPUT_JSON, JSONB.valueOf(output.toString()))
                .set(TASK.UPDATED_AT, utc(now)).set(TASK.VERSION, TASK.VERSION.plus(1))
                .where(currentWorkerLease(current.id(), workerId, current.leaseEpoch(), now))
                .and(TASK.PROJECT_ID.eq(current.projectId())).and(TASK.VERSION.eq(current.version()))
                .and(TASK.STATUS.in(Task.Status.RUNNING.name(), Task.Status.SUBMITTING.name()))
                .and(TASK.CANCEL_REQUESTED.isFalse()).execute() == 1;
    }

    @Override
    public boolean refreshProviderResultUrls(Task lease, String workerId,
            dev.agenvas.provider.domain.ProviderResultManifest expected,
            dev.agenvas.provider.domain.ProviderResultManifest refreshed, Instant now) {
        return dsl.update(TASK)
                .set(TASK.PROVIDER_RESULT_MANIFEST, JSONB.valueOf(objectMapper.writeValueAsString(refreshed)))
                .where(currentWorkerLease(lease.id(), workerId, lease.leaseEpoch(), now))
                .and(TASK.PROJECT_ID.eq(lease.projectId())).and(TASK.STATUS.eq(Task.Status.RUNNING.name()))
                .and(TASK.PROVIDER_REQUEST_ID.isNotNull())
                .and(TASK.PROVIDER_RESULT_MANIFEST.eq(JSONB.valueOf(objectMapper.writeValueAsString(expected))))
                .execute() == 1;
    }

    @Override
    public void bindMediaTask(UUID taskId, MediaCapabilityBinding binding) {
        int changed = dsl.update(TASK)
                .set(TASK.CAPABILITY_ID, binding.capabilityId())
                .set(TASK.CAPABILITY_VERSION, binding.capabilityVersion())
                .set(TASK.CONNECTION_ID, binding.connectionId())
                .set(TASK.CONNECTION_VERSION, binding.connectionVersion())
                .where(TASK.ID.eq(taskId))
                .and(TASK.KIND.in(Task.Kind.AUDIO_GENERATION.name(), Task.Kind.IMAGE_GENERATION.name(),
                        Task.Kind.VIDEO_GENERATION.name()))
                .and(TASK.CAPABILITY_ID.isNull())
                .and(TASK.STATUS.eq(Task.Status.READY.name()))
                .execute();
        if (changed != 1) {
            throw new IllegalStateException("New media Task binding was not saved once");
        }
    }

    @Override
    public Optional<MediaCapabilityBinding> mediaBinding(UUID taskId) {
        return dsl.select(TASK.CONNECTION_ID, TASK.CONNECTION_VERSION, TASK.CAPABILITY_ID,
                TASK.CAPABILITY_VERSION, MEDIA_CAPABILITY_VERSION.ADAPTER_ID,
                MEDIA_CAPABILITY_VERSION.MAPPING_SHA256)
                .from(TASK)
                .join(MEDIA_CAPABILITY_VERSION)
                .on(MEDIA_CAPABILITY_VERSION.CAPABILITY_ID.eq(TASK.CAPABILITY_ID)
                        .and(MEDIA_CAPABILITY_VERSION.VERSION.eq(TASK.CAPABILITY_VERSION)))
                .where(TASK.ID.eq(taskId))
                // ck_task_media_binding 保证四个绑定列同时为空或同时非空：
                // 能联结到版本行的任务一定有 connection_version。
                .fetchOptional(record -> new MediaCapabilityBinding(
                        record.get(TASK.CONNECTION_ID),
                        record.get(TASK.CONNECTION_VERSION),
                        record.get(TASK.CAPABILITY_ID),
                        record.get(TASK.CAPABILITY_VERSION),
                        record.get(MEDIA_CAPABILITY_VERSION.ADAPTER_ID),
                        record.get(MEDIA_CAPABILITY_VERSION.MAPPING_SHA256)));
    }

    @Override
    public boolean lockCurrentMediaBinding(MediaCapabilityBinding binding) {
        var capability = MEDIA_CAPABILITY.as("a");
        var connection = MEDIA_PROVIDER_CONNECTION.as("c");
        var capabilityVersion = MEDIA_CAPABILITY_VERSION.as("av");
        return dsl.select(capability.ID)
                .from(capability)
                .join(connection).on(connection.ID.eq(capability.CONNECTION_ID))
                .join(capabilityVersion).on(capabilityVersion.CAPABILITY_ID.eq(capability.ID)
                        .and(capabilityVersion.VERSION.eq(capability.CURRENT_VERSION)))
                .where(capability.ID.eq(binding.capabilityId()))
                .and(connection.ID.eq(binding.connectionId()))
                .and(capability.ENABLED.isTrue())
                .and(connection.ENABLED.isTrue())
                .and(capability.CURRENT_VERSION.eq(binding.capabilityVersion()))
                .and(connection.CURRENT_VERSION.eq(binding.connectionVersion()))
                .and(capabilityVersion.ADAPTER_ID.eq(binding.adapterId()))
                .and(capabilityVersion.MAPPING_SHA256.eq(binding.mappingSha256()))
                .forShare().of(capability, connection)
                .fetchOptional(capability.ID)
                .isPresent();
    }

    /** 所有者和项目联合授权后读取最多 100 条外部提交尝试，不读取文件或凭证。 */
    @Override
    public List<ProviderAttempt> listProviderAttempts(UUID ownerId, UUID projectId, UUID taskId) {
        return dsl.select(PROVIDER_ATTEMPT.ID, PROVIDER_ATTEMPT.TASK_ID, PROVIDER_ATTEMPT.STATUS,
                PROVIDER_ATTEMPT.REQUEST_KEY,
                PROVIDER_ATTEMPT.PROVIDER_REQUEST_ID, PROVIDER_ATTEMPT.CREATED_AT,
                PROVIDER_ATTEMPT.UPDATED_AT)
                .from(PROVIDER_ATTEMPT)
                .join(TASK).on(TASK.ID.eq(PROVIDER_ATTEMPT.TASK_ID)
                        .and(TASK.PROJECT_ID.eq(PROVIDER_ATTEMPT.PROJECT_ID)))
                .join(PROJECT).on(PROJECT.ID.eq(TASK.PROJECT_ID))
                .where(PROJECT.OWNER_ID.eq(ownerId))
                .and(TASK.PROJECT_ID.eq(projectId))
                .and(TASK.ID.eq(taskId))
                .orderBy(PROVIDER_ATTEMPT.CREATED_AT.desc(), PROVIDER_ATTEMPT.ID.desc())
                .limit(100)
                .fetch(record -> new ProviderAttempt(
                        record.get(PROVIDER_ATTEMPT.ID),
                        record.get(PROVIDER_ATTEMPT.TASK_ID),
                        ProviderAttempt.Status.valueOf(record.get(PROVIDER_ATTEMPT.STATUS)),
                        record.get(PROVIDER_ATTEMPT.REQUEST_KEY),
                        record.get(PROVIDER_ATTEMPT.PROVIDER_REQUEST_ID),
                        record.get(PROVIDER_ATTEMPT.CREATED_AT).toInstant(),
                        record.get(PROVIDER_ATTEMPT.UPDATED_AT).toInstant()));
    }

    /** 查询一个 UNKNOWN 原任务已建立的人工替代关系。 */
    @Override
    public Optional<ManualReplacement> findManualReplacement(UUID projectId, UUID originalTaskId) {
        return dsl.selectFrom(TASK_MANUAL_REPLACEMENT)
                .where(TASK_MANUAL_REPLACEMENT.PROJECT_ID.eq(projectId))
                .and(TASK_MANUAL_REPLACEMENT.ORIGINAL_TASK_ID.eq(originalTaskId))
                .fetchOptional(this::manualReplacement);
    }

    /** 按用户、项目和幂等键查找人工重试记录，供同命令安全重放。 */
    @Override
    public Optional<ManualReplacement> findManualReplacementByKey(UUID projectId, UUID ownerId,
            String idempotencyKey) {
        return dsl.selectFrom(TASK_MANUAL_REPLACEMENT)
                .where(TASK_MANUAL_REPLACEMENT.PROJECT_ID.eq(projectId))
                .and(TASK_MANUAL_REPLACEMENT.APPROVED_BY_USER_ID.eq(ownerId))
                .and(TASK_MANUAL_REPLACEMENT.IDEMPOTENCY_KEY.eq(idempotencyKey))
                .fetchOptional(this::manualReplacement);
    }

    /** 从审计行恢复原任务、替代任务、批准用户及确认时的原版本。 */
    private ManualReplacement manualReplacement(TaskManualReplacementRecord row) {
        return new ManualReplacement(row.getProjectId(),
                row.getOriginalTaskId(),
                row.getReplacementTaskId(),
                row.getApprovedByUserId(),
                row.getOriginalTaskVersion(),
                row.getIdempotencyKey(),
                row.getCreatedAt().toInstant());
    }

    /** 保存用户承担重复费用风险的审计链接；唯一约束限制一项原任务只能替代一次。 */
    @Override
    public void createManualReplacement(ManualReplacement replacement) {
        int changed = dsl.insertInto(TASK_MANUAL_REPLACEMENT)
                .set(TASK_MANUAL_REPLACEMENT.ORIGINAL_TASK_ID, replacement.originalTaskId())
                .set(TASK_MANUAL_REPLACEMENT.PROJECT_ID, replacement.projectId())
                .set(TASK_MANUAL_REPLACEMENT.REPLACEMENT_TASK_ID, replacement.replacementTaskId())
                .set(TASK_MANUAL_REPLACEMENT.APPROVED_BY_USER_ID, replacement.approvedByUserId())
                .set(TASK_MANUAL_REPLACEMENT.ORIGINAL_TASK_VERSION, replacement.originalTaskVersion())
                .set(TASK_MANUAL_REPLACEMENT.IDEMPOTENCY_KEY, replacement.idempotencyKey())
                .set(TASK_MANUAL_REPLACEMENT.CONFIRMATION_CODE,
                        CONFIRMATION_CODE_ACCEPT_POSSIBLE_DUPLICATE_COST)
                .set(TASK_MANUAL_REPLACEMENT.CREATED_AT, utc(replacement.createdAt()))
                .execute();
        if (changed != 1)
            throw new IllegalStateException("Manual replacement was not inserted");
    }

    /** 在创建 Run 的同一事务中插入首个 READY 模型回合任务。 */
    @Override
    public UUID createInitialTurn(UUID projectId, UUID runId, Instant now) {
        JsonNode input = objectMapper.createObjectNode().put("schemaVersion", 1)
                .put("stepIndex", 0);
        String inputHash = Sha256.hex(input.toString());
        UUID taskId = UUID.randomUUID();
        create(new Task(taskId, projectId, runId, "agent-turn-0",
                Task.Kind.AGENT_TURN, Task.Status.READY, false, input, inputHash,
                null, null, 1, now, null, null, 0, 0,
                null, now, now, null));
        return taskId;
    }

    /** 插入固定输入的任务；调用方负责先校验项目和 Run 作用域。 */
    @Override
    public void create(Task task) {
        dsl.insertInto(TASK)
                .set(TASK.ID, task.id())
                .set(TASK.PROJECT_ID, task.projectId())
                .set(TASK.RUN_ID, task.runId())
                .set(TASK.STEP_KEY, task.stepKey())
                .set(TASK.KIND, task.kind().name())
                .set(TASK.STATUS, task.status().name())
                .set(TASK.INPUT_JSON, JSONB.valueOf(task.input().toString()))
                .set(TASK.INPUT_HASH, task.inputHash())
                .set(TASK.OUTPUT_JSON, (JSONB) null)
                .set(TASK.PROVIDER_REQUEST_ID, (String) null)
                .set(TASK.ATTEMPT_NO, task.attemptNo())
                .set(TASK.NEXT_ACTION_AT, utc(task.nextActionAt()))
                .set(TASK.LEASE_OWNER, (String) null)
                .set(TASK.LEASE_UNTIL, (OffsetDateTime) null)
                .set(TASK.LEASE_EPOCH, task.leaseEpoch())
                .set(TASK.VERSION, task.version())
                .set(TASK.ERROR_CODE, (String) null)
                .set(TASK.CREATED_AT, utc(task.createdAt()))
                .set(TASK.UPDATED_AT, utc(task.updatedAt()))
                .set(TASK.COMPLETED_AT, (OffsetDateTime) null)
                .execute();
    }

    /** 固定任务创建时的既有产物目标，结果归档时使用该快照做 CAS。 */
    @Override
    public void createArtifactTarget(ArtifactTarget target) {
        int changed = dsl.insertInto(TASK_ARTIFACT_TARGET)
                .set(TASK_ARTIFACT_TARGET.TASK_ID, target.taskId())
                .set(TASK_ARTIFACT_TARGET.PROJECT_ID, target.projectId())
                .set(TASK_ARTIFACT_TARGET.ARTIFACT_ID, target.artifactId())
                .set(TASK_ARTIFACT_TARGET.EXPECTED_CURRENT_VERSION_ID,
                        target.expectedCurrentVersionId())
                .set(TASK_ARTIFACT_TARGET.EXPECTED_ARTIFACT_VERSION,
                        target.expectedArtifactVersion())
                .set(TASK_ARTIFACT_TARGET.CANVAS_ITEM_ID, target.canvasItemId())
                .execute();
        if (changed != 1) {
            throw new IllegalStateException("Failed to bind Task Artifact target");
        }
    }

    /** 读取任务输出目标的固定产物版本。 */
    @Override
    public Optional<ArtifactTarget> findArtifactTarget(UUID taskId) {
        return dsl.selectFrom(TASK_ARTIFACT_TARGET)
                .where(TASK_ARTIFACT_TARGET.TASK_ID.eq(taskId))
                .fetchOptional(row -> new ArtifactTarget(
                        row.getTaskId(),
                        row.getProjectId(),
                        row.getArtifactId(),
                        row.getExpectedCurrentVersionId(),
                        row.getExpectedArtifactVersion(),
                        row.getCanvasItemId()));
    }

    @Override
    public Optional<Task> findOccupyingMediaTask(UUID projectId, UUID artifactId) {
        return findOccupyingMediaTask(projectId, TASK_ARTIFACT_TARGET.ARTIFACT_ID, artifactId);
    }

    @Override
    public Optional<Task> findOccupyingDirectMediaTask(UUID projectId, UUID canvasItemId) {
        return findOccupyingMediaTask(projectId, TASK_ARTIFACT_TARGET.CANVAS_ITEM_ID,
                canvasItemId);
    }

    private Optional<Task> findOccupyingMediaTask(UUID projectId, Field<UUID> targetField,
            UUID targetId) {
        return dsl.select(TASK.fields()).from(TASK)
                .join(TASK_ARTIFACT_TARGET).on(TASK_ARTIFACT_TARGET.TASK_ID.eq(TASK.ID))
                .where(TASK.PROJECT_ID.eq(projectId))
                .and(mediaTargetCondition(targetField, targetId))
                .and(TASK.STATUS.in(Task.Status.READY.name(),
                        Task.Status.RUNNING.name(), Task.Status.SUBMITTING.name(),
                        Task.Status.WAITING_PROVIDER.name(), Task.Status.UNKNOWN.name())
                        .or(TASK.STATUS.eq(Task.Status.BLOCKED.name())
                                .and(TASK.PROVIDER_REQUEST_ID.isNotNull())))
                // 已由「新建尝试」处理过的原任务不再占用卡片，否则卡片会被永久占住。
                .and(DSL.notExists(DSL.selectOne()
                        .from(TASK_MANUAL_REPLACEMENT)
                        .where(TASK_MANUAL_REPLACEMENT.ORIGINAL_TASK_ID.eq(TASK.ID))))
                .orderBy(TASK.CREATED_AT, TASK.ID)
                .limit(1)
                .fetchOptional(row -> mapTask(row.into(TASK)));
    }

    @Override
    public Optional<Task> findDirectByStepKey(UUID ownerId, UUID projectId, String stepKey) {
        return dsl.select(TASK.fields()).from(TASK)
                .join(PROJECT).on(PROJECT.ID.eq(TASK.PROJECT_ID))
                .where(PROJECT.OWNER_ID.eq(ownerId))
                .and(TASK.PROJECT_ID.eq(projectId))
                .and(TASK.STEP_KEY.eq(stepKey))
                .and(TASK.RUN_ID.isNull())
                .fetchOptional(row -> mapTask(row.into(TASK)));
    }

    @Override
    public Optional<Task> findAgentByStepKey(UUID ownerId, UUID projectId, UUID runId, String stepKey) {
        return dsl.select(TASK.fields()).from(TASK)
                .join(PROJECT).on(PROJECT.ID.eq(TASK.PROJECT_ID))
                .where(PROJECT.OWNER_ID.eq(ownerId))
                .and(TASK.PROJECT_ID.eq(projectId))
                .and(TASK.RUN_ID.eq(runId))
                .and(TASK.STEP_KEY.eq(stepKey))
                .and(TASK.RUN_ID.isNotNull())
                .fetchOptional(row -> mapTask(row.into(TASK)));
    }

    @Override
    public boolean cancelApprovedMedia(Task current, Instant now) {
        boolean unsubmitted = current.status() == Task.Status.READY
                || current.status() == Task.Status.RUNNING && current.providerRequestId() == null
                || current.status() == Task.Status.BLOCKED && current.providerRequestId() == null;
        var update = dsl.update(TASK)
                .set(TASK.CANCEL_REQUESTED, true)
                .set(TASK.UPDATED_AT, utc(now))
                .set(TASK.VERSION, TASK.VERSION.plus(1));
        if (unsubmitted) {
            // Fencing prevents a claimed, not-yet-submitted Worker from contacting the provider.
            update = update.set(TASK.STATUS, Task.Status.CANCELED.name())
                    .set(TASK.COMPLETED_AT, utc(now))
                    .setNull(TASK.LEASE_OWNER).setNull(TASK.LEASE_UNTIL)
                    .set(TASK.LEASE_EPOCH, TASK.LEASE_EPOCH.plus(1));
        }
        return update.where(TASK.ID.eq(current.id()))
                .and(TASK.PROJECT_ID.eq(current.projectId()))
                .and(TASK.RUN_ID.eq(current.runId()))
                .and(TASK.VERSION.eq(current.version()))
                .and(TASK.STATUS.notIn(Task.Status.SUCCEEDED.name(), Task.Status.FAILED.name(),
                        Task.Status.CANCELED.name()))
                .execute() == 1;
    }

    @Override
    public List<Task> listDirectForArtifact(UUID ownerId, UUID projectId, UUID artifactId) {
        return listForTarget(ownerId, projectId, TASK_ARTIFACT_TARGET.ARTIFACT_ID,
                artifactId, TASK.RUN_ID.isNull());
    }

    @Override
    public List<Task> listImagePrompts(UUID ownerId, UUID projectId, UUID canvasItemId) {
        return listPromptTasks(ownerId, projectId, canvasItemId, Task.IMAGE_PROMPT_PURPOSE);
    }

    @Override
    public List<Task> listPromptTasks(UUID ownerId, UUID projectId, UUID canvasItemId, String purpose) {
        return dsl.select(TASK.fields()).from(TASK)
                .join(PROJECT).on(PROJECT.ID.eq(TASK.PROJECT_ID))
                .where(PROJECT.OWNER_ID.eq(ownerId)).and(TASK.PROJECT_ID.eq(projectId))
                .and(TASK.RUN_ID.isNull()).and(TASK.KIND.eq(Task.Kind.TEXT_GENERATION.name()))
                .and(DSL.field("{0}->>'purpose'", String.class, TASK.INPUT_JSON).eq(purpose))
                .and(DSL.field("{0}->>'canvasItemId'", String.class, TASK.INPUT_JSON).eq(canvasItemId.toString()))
                .orderBy(TASK.CREATED_AT.desc(), TASK.ID.desc()).limit(RECENT_TARGET_TASK_LIMIT)
                .fetch(row -> mapTask(row.into(TASK)));
    }

    @Override
    public boolean cancelPromptTask(Task current, Instant now) {
        if (!current.isPromptAssistance())
            return false;
        return dsl.update(TASK).set(TASK.STATUS, Task.Status.CANCELED.name())
                .set(TASK.CANCEL_REQUESTED, true).set(TASK.COMPLETED_AT, utc(now))
                .set(TASK.UPDATED_AT, utc(now)).set(TASK.VERSION, TASK.VERSION.plus(1))
                .where(TASK.ID.eq(current.id())).and(TASK.PROJECT_ID.eq(current.projectId()))
                .and(TASK.VERSION.eq(current.version())).and(TASK.RUN_ID.isNull())
                .and(TASK.STATUS.in(Task.Status.READY.name(), Task.Status.RUNNING.name()))
                .execute() == 1;
    }

    @Override
    public List<Task> listMediaForCanvasItem(UUID ownerId, UUID projectId, UUID canvasItemId) {
        // The target card displays generation activity regardless of the request's entry point.
        return listForTarget(ownerId, projectId, TASK_ARTIFACT_TARGET.CANVAS_ITEM_ID,
                canvasItemId, TASK.KIND.in(Task.Kind.IMAGE_GENERATION.name(),
                        Task.Kind.VIDEO_GENERATION.name(), Task.Kind.AUDIO_GENERATION.name()));
    }

    @Override
    public boolean hasCanvasOwnership(UUID ownerId, UUID projectId, UUID canvasItemId, UUID textArtifactId) {
        Condition ownership = TASK_ARTIFACT_TARGET.CANVAS_ITEM_ID.eq(canvasItemId)
                .or(canvasIdentityIn(TASK.INPUT_JSON, canvasItemId))
                .or(canvasIdentityIn(TASK.OUTPUT_JSON, canvasItemId));
        if (textArtifactId != null)
            ownership = ownership.or(TASK_ARTIFACT_TARGET.ARTIFACT_ID.eq(textArtifactId));
        return dsl.fetchExists(dsl.selectOne().from(TASK)
                .join(PROJECT).on(PROJECT.ID.eq(TASK.PROJECT_ID))
                .leftJoin(TASK_ARTIFACT_TARGET).on(TASK_ARTIFACT_TARGET.TASK_ID.eq(TASK.ID))
                .where(PROJECT.OWNER_ID.eq(ownerId)).and(TASK.PROJECT_ID.eq(projectId)).and(ownership));
    }

    private Condition canvasIdentityIn(Field<JSONB> json, UUID itemId) {
        return DSL.condition(
                "jsonb_path_exists({0}, '$.**.canvasItemId ? (@ == $item)', jsonb_build_object('item', {1}))"
                        + " or jsonb_path_exists({0}, '$.**.sourceCanvasItemId ? (@ == $item)', jsonb_build_object('item', {1}))",
                json, DSL.val(itemId.toString()));
    }

    private List<Task> listForTarget(UUID ownerId, UUID projectId,
            Field<UUID> targetField, UUID targetId, Condition taskScope) {
        return dsl.select(TASK.fields()).from(TASK)
                .join(PROJECT).on(PROJECT.ID.eq(TASK.PROJECT_ID))
                .join(TASK_ARTIFACT_TARGET).on(TASK_ARTIFACT_TARGET.TASK_ID.eq(TASK.ID))
                .where(PROJECT.OWNER_ID.eq(ownerId))
                .and(TASK.PROJECT_ID.eq(projectId))
                .and(taskScope)
                .and(mediaTargetCondition(targetField, targetId))
                // 卡片只呈现仍有效的任务：已被「重试」取代的原任务不再决定
                // 卡片是否可再次运行。
                .and(DSL.notExists(DSL.selectOne()
                        .from(TASK_MANUAL_REPLACEMENT)
                        .where(TASK_MANUAL_REPLACEMENT.ORIGINAL_TASK_ID.eq(TASK.ID))))
                .orderBy(TASK.CREATED_AT.desc(), TASK.ID.desc())
                .limit(RECENT_TARGET_TASK_LIMIT)
                .fetch(row -> mapTask(row.into(TASK)));
    }

    /** One audio separation Task occupies both pre-created output nodes, never the source video node. */
    private Condition mediaTargetCondition(Field<UUID> targetField, UUID targetId) {
        Condition primary = targetField.eq(targetId);
        if (!targetField.equals(TASK_ARTIFACT_TARGET.CANVAS_ITEM_ID))
            return primary;
        return primary.or(DSL.field("{0}->'silentVideoTarget'->>'canvasItemId'", String.class, TASK.INPUT_JSON)
                .eq(targetId.toString()));
    }

    @Override
    public List<Task> listActiveDirect(UUID ownerId, UUID projectId) {
        return dsl.select(TASK.fields()).from(TASK)
                .join(PROJECT).on(PROJECT.ID.eq(TASK.PROJECT_ID))
                .where(PROJECT.OWNER_ID.eq(ownerId))
                .and(TASK.PROJECT_ID.eq(projectId))
                .and(TASK.RUN_ID.isNull())
                .and(TASK.STATUS.in(Task.Status.READY.name(),
                        Task.Status.RUNNING.name(), Task.Status.SUBMITTING.name(),
                        Task.Status.WAITING_PROVIDER.name(), Task.Status.UNKNOWN.name(),
                        Task.Status.BLOCKED.name()))
                .orderBy(TASK.CREATED_AT, TASK.ID)
                .limit(100)
                .fetch(row -> mapTask(row.into(TASK)));
    }

    @Override
    public Set<UUID> directTaskIdsByStatus(UUID ownerId, UUID projectId, Set<Task.Kind> kinds,
            Set<Task.Status> statuses) {
        return dsl.select(TASK.ID).from(TASK)
                .join(PROJECT).on(PROJECT.ID.eq(TASK.PROJECT_ID))
                .where(PROJECT.OWNER_ID.eq(ownerId)).and(TASK.PROJECT_ID.eq(projectId)).and(TASK.RUN_ID.isNull())
                .and(TASK.KIND.in(kinds.stream().map(Task.Kind::name).toList()))
                .and(TASK.STATUS.in(statuses.stream().map(Task.Status::name).toList()))
                .fetchSet(TASK.ID);
    }

    @Override
    public boolean hasUnresolvedDirectSubmission(UUID ownerId, UUID projectId, Set<UUID> taskIds) {
        if (taskIds.isEmpty())
            return false;
        var canceledWithoutResult = TASK.STATUS.eq(Task.Status.CANCELED.name())
                .andNotExists(dsl.selectOne().from(TASK_LATE_RESULT).where(TASK_LATE_RESULT.TASK_ID.eq(TASK.ID)));
        var blockedOrCanceledAfterAcceptance = TASK.PROVIDER_REQUEST_ID.isNotNull()
                .and(TASK.STATUS.eq(Task.Status.BLOCKED.name()).or(canceledWithoutResult));
        return dsl.fetchExists(dsl.selectOne().from(TASK).join(PROJECT).on(PROJECT.ID.eq(TASK.PROJECT_ID))
                .where(PROJECT.OWNER_ID.eq(ownerId)).and(TASK.PROJECT_ID.eq(projectId)).and(TASK.RUN_ID.isNull())
                .and(TASK.ID.in(taskIds))
                .and(TASK.STATUS.eq(Task.Status.UNKNOWN.name()).or(blockedOrCanceledAfterAcceptance)));
    }

    @Override
    public QueueStatus queueStatus(UUID taskId) {
        Task task = findById(taskId).orElseThrow();
        if (task.status() != Task.Status.READY)
            return new QueueStatus(0, "NOT_QUEUED");
        var queued = TASK.as("queued");
        var current = TASK.as("current");
        long ahead = dsl.selectCount()
                .from(queued)
                .join(current).on(current.ID.eq(taskId))
                .where(queued.STATUS.eq(Task.Status.READY.name()))
                .and(queued.KIND.in(Task.Kind.AUDIO_GENERATION.name(), Task.Kind.IMAGE_GENERATION.name(),
                        Task.Kind.VIDEO_GENERATION.name()))
                .and(queued.CAPABILITY_ID.isNotNull())
                .and(DSL.row(queued.NEXT_ACTION_AT, queued.CREATED_AT, queued.ID)
                        .lt(DSL.row(current.NEXT_ACTION_AT, current.CREATED_AT, current.ID)))
                .fetchSingle().value1().longValue();
        return new QueueStatus(ahead, "WAITING_WORKER");
    }

    @Override
    public boolean cancelQueuedDirect(UUID projectId, UUID taskId, Instant now) {
        return dsl.update(TASK)
                .set(TASK.STATUS, Task.Status.CANCELED.name())
                .set(TASK.CANCEL_REQUESTED, true)
                .set(TASK.COMPLETED_AT, utc(now))
                .set(TASK.UPDATED_AT, utc(now))
                .set(TASK.VERSION, TASK.VERSION.plus(1))
                .where(TASK.ID.eq(taskId))
                .and(TASK.PROJECT_ID.eq(projectId))
                .and(TASK.RUN_ID.isNull())
                .and(TASK.STATUS.eq(Task.Status.READY.name()))
                .and(TASK.PROVIDER_REQUEST_ID.isNull())
                .execute() == 1;
    }

    @Override
    public boolean cancelLocalProcessing(Task current, Instant now) {
        if (!current.isCancelableLocalProcessing() || current.runId() != null || current.providerRequestId() != null
                || !List.of(Task.Status.READY, Task.Status.RUNNING, Task.Status.SUBMITTING).contains(current.status()))
            return false;
        var update = dsl.update(TASK).set(TASK.CANCEL_REQUESTED, true)
                .set(TASK.UPDATED_AT, utc(now)).set(TASK.VERSION, TASK.VERSION.plus(1));
        if (current.status() != Task.Status.SUBMITTING) {
            // No render may start after cancellation. A claimed pre-submit worker loses its fencing epoch.
            update = update.set(TASK.STATUS, Task.Status.CANCELED.name()).set(TASK.COMPLETED_AT, utc(now))
                    .setNull(TASK.LEASE_OWNER).setNull(TASK.LEASE_UNTIL)
                    .set(TASK.LEASE_EPOCH, TASK.LEASE_EPOCH.plus(1));
        }
        // A submitting renderer keeps its epoch so a completion racing cancellation can be archived as history.
        return update.where(TASK.ID.eq(current.id())).and(TASK.PROJECT_ID.eq(current.projectId()))
                .and(TASK.VERSION.eq(current.version())).and(TASK.STATUS.eq(current.status().name()))
                .and(TASK.RUN_ID.isNull()).and(TASK.PROVIDER_REQUEST_ID.isNull())
                .and(cancelableLocalProcessingCondition()).execute() == 1;
    }

    private Condition cancelableLocalProcessingCondition() {
        return TASK.KIND.eq(Task.Kind.VIDEO_GENERATION.name())
                .and(DSL.condition("jsonb_typeof({0}->'videoComposition') = 'object'", TASK.INPUT_JSON))
                .or(TASK.KIND.eq(Task.Kind.AUDIO_GENERATION.name())
                        .and(DSL.condition("jsonb_typeof({0}->'audioTrim') = 'object'", TASK.INPUT_JSON)))
                .or(TASK.KIND.eq(Task.Kind.SUBTITLE_TRANSCRIPTION.name()));
    }

    /** 按所有者、项目和任务 ID 读取，避免暴露其他项目资源。 */
    @Override
    public Optional<Task> find(UUID ownerId, UUID projectId, UUID taskId) {
        return dsl.select(TASK.fields()).from(TASK)
                .join(PROJECT).on(PROJECT.ID.eq(TASK.PROJECT_ID))
                .where(TASK.ID.eq(taskId))
                .and(TASK.PROJECT_ID.eq(projectId))
                .and(PROJECT.OWNER_ID.eq(ownerId))
                .fetchOptional(row -> mapTask(row.into(TASK)));
    }

    /** 内部状态机按 ID 读取任务；该方法本身不执行 API 权限检查。 */
    @Override
    public Optional<Task> findById(UUID taskId) {
        return dsl.selectFrom(TASK)
                .where(TASK.ID.eq(taskId))
                .fetchOptional(this::mapTask);
    }

    /** 从数据库反查任务项目的权威所有者，不能使用模型输入中的 ownerId。 */
    @Override
    public Optional<UUID> ownerId(UUID taskId) {
        return dsl.select(PROJECT.OWNER_ID)
                .from(TASK)
                .join(PROJECT).on(PROJECT.ID.eq(TASK.PROJECT_ID))
                .where(TASK.ID.eq(taskId))
                .fetchOptional(PROJECT.OWNER_ID);
    }

    /** 按创建时间和 ID 稳定排序读取指定所有者 Run 的任务。 */
    @Override
    public List<Task> listByRun(UUID ownerId, UUID projectId, UUID runId) {
        return dsl.select(TASK.fields()).from(TASK)
                .join(PROJECT).on(PROJECT.ID.eq(TASK.PROJECT_ID))
                .where(TASK.PROJECT_ID.eq(projectId))
                .and(TASK.RUN_ID.eq(runId))
                .and(PROJECT.OWNER_ID.eq(ownerId))
                .orderBy(TASK.CREATED_AT, TASK.ID)
                .fetch(row -> mapTask(row.into(TASK)));
    }

    /** 返回项目内最近 100 个 UNKNOWN 任务，不依赖活动 Run 槽位。 */
    @Override
    public List<Task> listUnknown(UUID ownerId, UUID projectId) {
        return dsl.select(TASK.fields()).from(TASK)
                .join(PROJECT).on(PROJECT.ID.eq(TASK.PROJECT_ID))
                .where(TASK.PROJECT_ID.eq(projectId))
                .and(PROJECT.OWNER_ID.eq(ownerId))
                .and(TASK.STATUS.eq(Task.Status.UNKNOWN.name()))
                .orderBy(TASK.UPDATED_AT.desc(), TASK.ID)
                .limit(100)
                .fetch(row -> mapTask(row.into(TASK)));
    }

    /** 统计指定 Run 的任务类别数量，调用方须已锁定 Run 以防预算并发超额。 */
    @Override
    public long countByRunAndKind(UUID projectId, UUID runId, Task.Kind kind) {
        return dsl.selectCount()
                .from(TASK)
                .where(TASK.PROJECT_ID.eq(projectId))
                .and(TASK.RUN_ID.eq(runId))
                .and(TASK.KIND.eq(kind.name()))
                .fetchSingle().value1().longValue();
    }

    /** 认领任意到期非 Agent 任务；Agent 回合留给独立调度器。 */
    @Override
    public List<Task> claimDue(
            String workerId, int limit, Instant now, Instant leaseUntil) {
        return claimDueKind(workerId, limit, now, leaseUntil, null);
    }

    @Override
    public List<Task> claimDueBoundMedia(String workerId, int limit, Instant now,
            Instant leaseUntil) {
        return claimDueKind(workerId, limit, now, leaseUntil, null,
                TASK.CAPABILITY_ID.isNotNull()
                        .and(TASK.KIND.in(Task.Kind.AUDIO_GENERATION.name(), Task.Kind.IMAGE_GENERATION.name(),
                                Task.Kind.VIDEO_GENERATION.name())));
    }

    @Override
    public List<Task> claimDueBoundMediaPolls(String workerId, int limit, Instant now,
            Instant leaseUntil) {
        return claimProviderPolls(workerId, limit, now, leaseUntil,
                TASK.CAPABILITY_ID.isNotNull());
    }

    /** 认领持有已确认 provider_request_id 的媒体查询任务，不会选新提交。 */
    @Override
    public List<Task> claimDueProviderPolls(
            String workerId, int limit, Instant now, Instant leaseUntil) {
        return claimProviderPolls(workerId, limit, now, leaseUntil, DSL.noCondition());
    }

    /** 只按既有请求 ID 选取等待或租约过期的任务，并递增 fencing epoch。 */
    private List<Task> claimProviderPolls(String workerId, int limit, Instant now,
            Instant leaseUntil, Condition bindingClause) {
        Condition due = TASK.STATUS.eq(Task.Status.WAITING_PROVIDER.name())
                .and(TASK.NEXT_ACTION_AT.le(utc(now)))
                .or(TASK.STATUS.eq(Task.Status.RUNNING.name())
                        .and(TASK.LEASE_UNTIL.le(utc(now))));
        var candidates = DSL.select(TASK.ID)
                .from(TASK)
                .where(TASK.KIND.in(Task.Kind.AUDIO_GENERATION.name(), Task.Kind.IMAGE_GENERATION.name(),
                        Task.Kind.VIDEO_GENERATION.name()))
                .and(bindingClause)
                .and(TASK.PROVIDER_REQUEST_ID.isNotNull().or(studioImageResult()))
                .and(due)
                .orderBy(TASK.NEXT_ACTION_AT, TASK.CREATED_AT, TASK.ID)
                .limit(limit)
                .forUpdate().skipLocked()
                .asTable("c");
        return claimSelectedTasks(candidates, workerId, now, leaseUntil);
    }

    /** 单独认领 Agent 回合，Run 状态和恢复计划条件在 SQL 中再次限定。 */
    @Override
    public List<Task> claimDueAgentTurns(
            String workerId, int limit, Instant now, Instant leaseUntil) {
        return claimDueKind(workerId, limit, now, leaseUntil, Task.Kind.AGENT_TURN);
    }

    @Override
    public List<Task> claimDueTextGenerations(
            String workerId, int limit, Instant now, Instant leaseUntil) {
        return claimDueKind(workerId, limit, now, leaseUntil, Task.Kind.TEXT_GENERATION);
    }

    @Override
    public List<Task> claimDueSubtitleTranscriptions(String workerId, int limit, Instant now, Instant leaseUntil) {
        return claimDueKind(workerId, limit, now, leaseUntil, Task.Kind.SUBTITLE_TRANSCRIPTION);
    }

    @Override
    public boolean checkpointTextResponse(UUID taskId, String workerId, long leaseEpoch,
            JsonNode response, Instant now) {
        return dsl.update(TASK)
                .set(TASK.OUTPUT_JSON, JSONB.valueOf(response.toString()))
                .set(TASK.VERSION, TASK.VERSION.plus(1))
                .set(TASK.UPDATED_AT, utc(now))
                .where(currentWorkerLease(taskId, workerId, leaseEpoch, now))
                .and(TASK.KIND.eq(Task.Kind.TEXT_GENERATION.name()))
                .and(TASK.STATUS.eq(Task.Status.RUNNING.name()))
                .and(TASK.CANCEL_REQUESTED.isFalse())
                .and(TASK.OUTPUT_JSON.isNull())
                .execute() == 1;
    }

    /** 在业务事务内锁住任务行，核验项目、Run、Worker、epoch、取消和租约期限。 */
    @Override
    public boolean lockActiveAgentTurnLease(UUID projectId, UUID runId, UUID taskId,
            String workerId, long leaseEpoch, Instant now) {
        return dsl.select(TASK.ID)
                .from(TASK)
                .where(currentWorkerLease(taskId, workerId, leaseEpoch, now))
                .and(TASK.PROJECT_ID.eq(projectId))
                .and(TASK.RUN_ID.eq(runId))
                .and(TASK.KIND.eq(Task.Kind.AGENT_TURN.name()))
                .and(TASK.STATUS.eq(Task.Status.RUNNING.name()))
                .and(TASK.CANCEL_REQUESTED.isFalse())
                .forUpdate()
                .fetchOptional(TASK.ID)
                .isPresent();
    }

    /** 模型与媒体使用互斥认领域；认领时递增 epoch 并返回更新后完整任务行。 */
    private List<Task> claimDueKind(String workerId, int limit, Instant now,
            Instant leaseUntil, Task.Kind onlyKind) {
        return claimDueKind(workerId, limit, now, leaseUntil, onlyKind, DSL.noCondition());
    }

    private List<Task> claimDueKind(String workerId, int limit, Instant now,
            Instant leaseUntil, Task.Kind onlyKind, Condition bindingClause) {
        boolean agentTurn = onlyKind == Task.Kind.AGENT_TURN;
        Condition kindCondition = onlyKind == null
                ? TASK.KIND.ne(Task.Kind.AGENT_TURN.name())
                : TASK.KIND.eq(onlyKind.name());
        Condition runCondition = agentTurn
                ? AGENT_RUN.STATUS.in(AgentRun.Status.QUEUED.name(),
                        AgentRun.Status.RUNNING.name())
                        .or(AGENT_RUN.STATUS.eq(AgentRun.Status.WAITING_TASKS.name())
                                .and(TASK.STATUS.eq(Task.Status.RUNNING.name())))
                : AGENT_RUN.STATUS.in(AgentRun.Status.RUNNING.name(),
                        AgentRun.Status.WAITING_TASKS.name());
        Condition eligibility = agentTurn
                ? DSL.exists(DSL.selectOne()
                        .from(AGENT_RUN)
                        .where(AGENT_RUN.ID.eq(TASK.RUN_ID))
                        .and(runCondition))
                : TASK.RUN_ID.isNull()
                        .or(DSL.exists(DSL.selectOne()
                                .from(AGENT_RUN)
                                .where(AGENT_RUN.ID.eq(TASK.RUN_ID))
                                .and(runCondition)));
        Condition due = TASK.STATUS.eq(Task.Status.READY.name())
                .and(TASK.NEXT_ACTION_AT.le(utc(now)))
                .or(TASK.STATUS.eq(Task.Status.RUNNING.name())
                        .and(TASK.LEASE_UNTIL.le(utc(now)))
                        .and(TASK.PROVIDER_REQUEST_ID.isNull()));
        var candidates = DSL.select(TASK.ID)
                .from(TASK)
                .where(TASK.CANCEL_REQUESTED.isFalse())
                .andNot(studioImageResult())
                .and(kindCondition)
                .and(bindingClause)
                .and(eligibility)
                .and(due)
                .orderBy(TASK.NEXT_ACTION_AT, TASK.CREATED_AT, TASK.ID)
                .limit(limit)
                .forUpdate().skipLocked()
                .asTable("c");
        return claimSelectedTasks(candidates, workerId, now, leaseUntil);
    }

    /** 两类候选查询各自限定业务范围；认领写入统一递增 epoch 并返回数据库中的新租约。 */
    private List<Task> claimSelectedTasks(Table<Record1<UUID>> candidates, String workerId,
            Instant now, Instant leaseUntil) {
        return dsl.update(TASK)
                .set(TASK.STATUS, Task.Status.RUNNING.name())
                .set(TASK.LEASE_OWNER, workerId)
                .set(TASK.LEASE_UNTIL, utc(leaseUntil))
                .set(TASK.LEASE_EPOCH, TASK.LEASE_EPOCH.plus(1))
                .set(TASK.VERSION, TASK.VERSION.plus(1))
                .set(TASK.UPDATED_AT, utc(now))
                .from(candidates)
                .where(TASK.ID.eq(candidates.field(TASK.ID)))
                .returning(TASK.fields())
                .fetch(row -> mapTask(row.into(TASK)));
    }

    /** 仅未过期的当前 epoch 可续租；取消请求会使心跳失败。 */
    @Override
    public boolean heartbeat(
            UUID taskId,
            String workerId,
            long leaseEpoch,
            Instant now,
            Instant leaseUntil) {
        return dsl.update(TASK)
                .set(TASK.LEASE_UNTIL, utc(leaseUntil))
                .set(TASK.UPDATED_AT, utc(now))
                .set(TASK.VERSION, TASK.VERSION.plus(1))
                .where(currentWorkerLease(taskId, workerId, leaseEpoch, now))
                .and(TASK.STATUS.in(Task.Status.RUNNING.name(), Task.Status.SUBMITTING.name()))
                .and(TASK.CANCEL_REQUESTED.isFalse())
                .execute() == 1;
    }

    /** Cancellation after submission stops orchestration, not original-request reconciliation or archival. */
    @Override
    public boolean heartbeatMediaLease(UUID taskId, String workerId, long leaseEpoch, Instant now, Instant leaseUntil) {
        return dsl.update(TASK)
                .set(TASK.LEASE_UNTIL, utc(leaseUntil))
                .set(TASK.UPDATED_AT, utc(now))
                .set(TASK.VERSION, TASK.VERSION.plus(1))
                .where(currentWorkerLease(taskId, workerId, leaseEpoch, now))
                .and(TASK.KIND.in(Task.Kind.IMAGE_GENERATION.name(), Task.Kind.VIDEO_GENERATION.name(),
                        Task.Kind.AUDIO_GENERATION.name()))
                .and(TASK.STATUS.in(Task.Status.RUNNING.name(), Task.Status.SUBMITTING.name(),
                        Task.Status.WAITING_PROVIDER.name()))
                .and(TASK.CANCEL_REQUESTED.isFalse().or(TASK.STATUS.eq(Task.Status.SUBMITTING.name()))
                        .or(TASK.PROVIDER_REQUEST_ID.isNotNull()).or(studioImageResult()))
                .execute() == 1;
    }

    /** 仅当前未过期且未取消的 RUNNING 租约可写终态、输出和错误码。 */
    @Override
    public boolean finish(
            UUID taskId,
            String workerId,
            long leaseEpoch,
            Task.Status terminalStatus,
            JsonNode output,
            String errorCode,
            Instant now) {
        return dsl.update(TASK)
                .set(TASK.STATUS, terminalStatus.name())
                .set(TASK.OUTPUT_JSON, JSONB.valueOf(output == null ? "null" : output.toString()))
                .set(TASK.ERROR_CODE, errorCode)
                .set(TASK.LEASE_OWNER, (String) null)
                .set(TASK.LEASE_UNTIL, (OffsetDateTime) null)
                .set(TASK.COMPLETED_AT, utc(now))
                .set(TASK.UPDATED_AT, utc(now))
                .set(TASK.VERSION, TASK.VERSION.plus(1))
                .where(currentWorkerLease(taskId, workerId, leaseEpoch, now))
                .and(TASK.STATUS.eq(Task.Status.RUNNING.name()))
                .and(TASK.CANCEL_REQUESTED.isFalse())
                .execute() == 1;
    }

    @Override
    public boolean deferAgentTurnRetry(Task lease, String workerId, JsonNode output,
            String errorCode, Instant nextActionAt, Instant now) {
        return dsl.update(TASK)
                .set(TASK.STATUS, Task.Status.READY.name())
                .set(TASK.OUTPUT_JSON, JSONB.valueOf(output.toString()))
                .set(TASK.ERROR_CODE, errorCode)
                .set(TASK.NEXT_ACTION_AT, utc(nextActionAt))
                .set(TASK.ATTEMPT_NO, TASK.ATTEMPT_NO.plus(1))
                .set(TASK.LEASE_OWNER, (String) null)
                .set(TASK.LEASE_UNTIL, (OffsetDateTime) null)
                .set(TASK.LEASE_EPOCH, TASK.LEASE_EPOCH.plus(1))
                .set(TASK.UPDATED_AT, utc(now)).set(TASK.VERSION, TASK.VERSION.plus(1))
                .where(currentWorkerLease(lease.id(), workerId, lease.leaseEpoch(), now))
                .and(TASK.PROJECT_ID.eq(lease.projectId())).and(TASK.RUN_ID.eq(lease.runId()))
                .and(TASK.KIND.eq(Task.Kind.AGENT_TURN.name()))
                .and(TASK.STATUS.eq(Task.Status.RUNNING.name()))
                .and(TASK.PROVIDER_REQUEST_ID.isNull()).and(TASK.CANCEL_REQUESTED.isFalse())
                .execute() == 1;
    }

    @Override
    public boolean updateAgentStream(UUID taskId, String workerId, long leaseEpoch,
            long expectedVersion, JsonNode output, Instant now) {
        return dsl.update(TASK)
                .set(TASK.OUTPUT_JSON, JSONB.valueOf(output.toString()))
                .set(TASK.UPDATED_AT, utc(now)).set(TASK.VERSION, TASK.VERSION.plus(1))
                .where(currentWorkerLease(taskId, workerId, leaseEpoch, now))
                .and(TASK.VERSION.eq(expectedVersion))
                .and(TASK.KIND.eq(Task.Kind.AGENT_TURN.name()))
                .and(TASK.STATUS.eq(Task.Status.RUNNING.name()))
                .and(TASK.CANCEL_REQUESTED.isFalse()).execute() == 1;
    }

    /** 提交记录与任务行在同一事务写入；仅活动媒体租约且无任何提交证据时可释放预留。 */
    @Override
    public boolean finishMediaPreflight(UUID taskId, String workerId, long leaseEpoch,
            String errorCode, Instant now) {
        return dsl.update(TASK)
                .set(TASK.STATUS, DSL.when(TASK.CANCEL_REQUESTED, Task.Status.CANCELED.name())
                        .otherwise(Task.Status.BLOCKED.name()))
                .set(TASK.ERROR_CODE, DSL.when(TASK.CANCEL_REQUESTED, TASK.ERROR_CODE).otherwise(errorCode))
                .set(TASK.COMPLETED_AT, DSL.when(TASK.CANCEL_REQUESTED, utc(now)).otherwise(TASK.COMPLETED_AT))
                .set(TASK.LEASE_OWNER, (String) null)
                .set(TASK.LEASE_UNTIL, (OffsetDateTime) null)
                .set(TASK.UPDATED_AT, utc(now))
                .set(TASK.VERSION, TASK.VERSION.plus(1))
                .where(currentWorkerLease(taskId, workerId, leaseEpoch, now))
                .and(TASK.KIND.in(Task.Kind.IMAGE_GENERATION.name(), Task.Kind.VIDEO_GENERATION.name(),
                        Task.Kind.AUDIO_GENERATION.name()))
                .and(TASK.STATUS.eq(Task.Status.RUNNING.name()))
                .and(TASK.PROVIDER_REQUEST_ID.isNull())
                .and(TASK.PROVIDER_RESULT_MANIFEST.isNull())
                .andNotExists(DSL.selectOne().from(PROVIDER_ATTEMPT).where(PROVIDER_ATTEMPT.TASK_ID.eq(TASK.ID)))
                .execute() == 1;
    }

    /** 取消 Run 的未终态任务；READY 立即结束，其他任务只打取消标记。 */
    @Override
    public void requestCancellation(UUID projectId, UUID runId, Instant now) {
        dsl.update(TASK)
                .set(TASK.CANCEL_REQUESTED, true)
                .set(TASK.OUTPUT_JSON, interruptedAgentOutput())
                .set(TASK.STATUS, DSL.when(TASK.STATUS.eq(Task.Status.READY.name()),
                        Task.Status.CANCELED.name())
                        .otherwise(TASK.STATUS))
                .set(TASK.COMPLETED_AT, DSL.when(TASK.STATUS.eq(Task.Status.READY.name()),
                        DSL.val(utc(now), TASK.COMPLETED_AT))
                        .otherwise(TASK.COMPLETED_AT))
                .set(TASK.UPDATED_AT, utc(now))
                .set(TASK.VERSION, TASK.VERSION.plus(1))
                .where(TASK.PROJECT_ID.eq(projectId))
                .and(TASK.RUN_ID.eq(runId))
                .and(TASK.STATUS.notIn(Task.Status.SUCCEEDED.name(), Task.Status.FAILED.name(),
                        Task.Status.CANCELED.name()))
                .execute();
    }

    /** 在网络调用前原子写入 SUBMITTING 和 Provider 尝试记录，作为崩溃核对依据。 */
    @Override
    public boolean beginSubmission(UUID taskId, String workerId, long leaseEpoch,
            UUID attemptId, UUID requestKey, Instant now) {
        int changed = dsl.update(TASK)
                .set(TASK.STATUS, Task.Status.SUBMITTING.name())
                .set(TASK.UPDATED_AT, utc(now))
                .set(TASK.VERSION, TASK.VERSION.plus(1))
                .where(currentWorkerLease(taskId, workerId, leaseEpoch, now))
                .and(TASK.STATUS.eq(Task.Status.RUNNING.name()))
                .and(TASK.CANCEL_REQUESTED.isFalse())
                .and(TASK.RUN_ID.isNull()
                        .or(DSL.exists(DSL.selectOne()
                                .from(AGENT_RUN)
                                .where(AGENT_RUN.ID.eq(TASK.RUN_ID))
                                .and(AGENT_RUN.STATUS.notIn(
                                        AgentRun.Status.CANCEL_REQUESTED.name(),
                                        AgentRun.Status.CANCELED.name())))))
                .execute();
        if (changed == 0) {
            return false;
        }
        dsl.insertInto(PROVIDER_ATTEMPT,
                PROVIDER_ATTEMPT.ID, PROVIDER_ATTEMPT.PROJECT_ID,
                PROVIDER_ATTEMPT.TASK_ID, PROVIDER_ATTEMPT.LEASE_EPOCH,
                PROVIDER_ATTEMPT.STATUS, PROVIDER_ATTEMPT.REQUEST_KEY,
                PROVIDER_ATTEMPT.CONNECTION_ID, PROVIDER_ATTEMPT.CONNECTION_VERSION,
                PROVIDER_ATTEMPT.CAPABILITY_ID, PROVIDER_ATTEMPT.CAPABILITY_VERSION,
                PROVIDER_ATTEMPT.CREATED_AT, PROVIDER_ATTEMPT.UPDATED_AT)
                .select(DSL.select(DSL.val(attemptId),
                        TASK.PROJECT_ID,
                        TASK.ID,
                        DSL.val(leaseEpoch),
                        DSL.val(ProviderAttempt.Status.SUBMITTING.name()),
                        DSL.val(requestKey),
                        TASK.CONNECTION_ID,
                        TASK.CONNECTION_VERSION,
                        TASK.CAPABILITY_ID,
                        TASK.CAPABILITY_VERSION,
                        DSL.val(utc(now), PROVIDER_ATTEMPT.CREATED_AT),
                        DSL.val(utc(now), PROVIDER_ATTEMPT.UPDATED_AT))
                        .from(TASK)
                        .where(TASK.ID.eq(taskId)))
                .execute();
        return true;
    }

    /** 保存 Provider 确认的原请求 ID 并释放提交租约；更新尝试账本必须恰好一行。 */
    @Override
    public boolean acknowledgeSubmission(UUID taskId, String workerId, long leaseEpoch,
            String providerRequestId, Instant nextActionAt, Instant now) {
        int changed = dsl.update(TASK)
                .set(TASK.STATUS, Task.Status.WAITING_PROVIDER.name())
                .set(TASK.PROVIDER_REQUEST_ID, providerRequestId)
                .set(TASK.NEXT_ACTION_AT, utc(nextActionAt))
                .set(TASK.LEASE_OWNER, (String) null)
                .set(TASK.LEASE_UNTIL, (OffsetDateTime) null)
                .set(TASK.UPDATED_AT, utc(now))
                .set(TASK.VERSION, TASK.VERSION.plus(1))
                .where(currentWorkerLease(taskId, workerId, leaseEpoch, now))
                .and(TASK.STATUS.eq(Task.Status.SUBMITTING.name()))
                .execute();
        if (changed == 0) {
            return false;
        }
        int attemptChanged = dsl.update(PROVIDER_ATTEMPT)
                .set(PROVIDER_ATTEMPT.STATUS, ProviderAttempt.Status.ACCEPTED.name())
                .set(PROVIDER_ATTEMPT.PROVIDER_REQUEST_ID, providerRequestId)
                .set(PROVIDER_ATTEMPT.UPDATED_AT, utc(now))
                .where(PROVIDER_ATTEMPT.TASK_ID.eq(taskId))
                .and(PROVIDER_ATTEMPT.LEASE_EPOCH.eq(leaseEpoch))
                .and(PROVIDER_ATTEMPT.STATUS.eq(ProviderAttempt.Status.SUBMITTING.name()))
                .execute();
        if (attemptChanged != 1) {
            throw new IllegalStateException("Missing provider attempt for submission acknowledgement");
        }
        return true;
    }

    /** 轮询仍未完成时释放租约并安排再次查询，保留原 provider_request_id。 */
    @Override
    public boolean deferProviderPoll(UUID taskId, String workerId, long leaseEpoch,
            Instant nextActionAt, Instant now) {
        return dsl.update(TASK)
                .set(TASK.STATUS, Task.Status.WAITING_PROVIDER.name())
                .set(TASK.NEXT_ACTION_AT, utc(nextActionAt))
                .set(TASK.LEASE_OWNER, (String) null)
                .set(TASK.LEASE_UNTIL, (OffsetDateTime) null)
                .set(TASK.UPDATED_AT, utc(now))
                .set(TASK.VERSION, TASK.VERSION.plus(1))
                .where(currentWorkerLease(taskId, workerId, leaseEpoch, now))
                .and(TASK.STATUS.eq(Task.Status.RUNNING.name()))
                .and(TASK.PROVIDER_REQUEST_ID.isNotNull().or(studioImageResult()))
                .execute() == 1;
    }

    /** 读取原 Provider 请求的连续查询失败次数；尚无账本行时返回零。 */
    @Override
    public int providerPollFailureCount(UUID taskId) {
        return dsl.select(TASK_PROVIDER_POLL_RETRY.FAILURE_COUNT)
                .from(TASK_PROVIDER_POLL_RETRY)
                .where(TASK_PROVIDER_POLL_RETRY.TASK_ID.eq(taskId))
                .fetchOptional(TASK_PROVIDER_POLL_RETRY.FAILURE_COUNT)
                .orElse(0);
    }

    /** 以任务为唯一键写入连续查询失败计数和最近稳定错误码。 */
    @Override
    public void recordProviderPollFailure(UUID taskId, int count, String errorCode, Instant now) {
        int changed = dsl.insertInto(TASK_PROVIDER_POLL_RETRY)
                .set(TASK_PROVIDER_POLL_RETRY.TASK_ID, taskId)
                .set(TASK_PROVIDER_POLL_RETRY.FAILURE_COUNT, count)
                .set(TASK_PROVIDER_POLL_RETRY.LAST_ERROR_CODE, errorCode)
                .set(TASK_PROVIDER_POLL_RETRY.UPDATED_AT, utc(now))
                .onConflict(TASK_PROVIDER_POLL_RETRY.TASK_ID)
                .doUpdate()
                .set(TASK_PROVIDER_POLL_RETRY.FAILURE_COUNT,
                        DSL.excluded(TASK_PROVIDER_POLL_RETRY.FAILURE_COUNT))
                .set(TASK_PROVIDER_POLL_RETRY.LAST_ERROR_CODE,
                        DSL.excluded(TASK_PROVIDER_POLL_RETRY.LAST_ERROR_CODE))
                .set(TASK_PROVIDER_POLL_RETRY.UPDATED_AT,
                        DSL.excluded(TASK_PROVIDER_POLL_RETRY.UPDATED_AT))
                .execute();
        if (changed != 1)
            throw new IllegalStateException("Provider poll retry ledger did not update");
    }

    /** 查询成功或归档完成后清除该请求的连续失败计数。 */
    @Override
    public void clearProviderPollFailures(UUID taskId) {
        dsl.deleteFrom(TASK_PROVIDER_POLL_RETRY)
                .where(TASK_PROVIDER_POLL_RETRY.TASK_ID.eq(taskId))
                .execute();
    }

    /** 原请求保留但配置不再安全时阻断轮询，并释放当前租约。 */
    @Override
    public boolean blockProviderPoll(UUID taskId, String workerId, long leaseEpoch,
            String errorCode, Instant now) {
        return dsl.update(TASK)
                .set(TASK.STATUS, Task.Status.BLOCKED.name())
                .set(TASK.ERROR_CODE, errorCode)
                .set(TASK.LEASE_OWNER, (String) null)
                .set(TASK.LEASE_UNTIL, (OffsetDateTime) null)
                .set(TASK.UPDATED_AT, utc(now))
                .set(TASK.VERSION, TASK.VERSION.plus(1))
                .where(currentWorkerLease(taskId, workerId, leaseEpoch, now))
                .and(TASK.STATUS.eq(Task.Status.RUNNING.name()))
                .and(TASK.PROVIDER_REQUEST_ID.isNotNull().or(studioImageResult()))
                .execute() == 1;
    }

    @Override
    public boolean resumeBlockedDirectProviderPoll(Task current, Instant now) {
        return dsl.update(TASK)
                .set(TASK.STATUS, Task.Status.WAITING_PROVIDER.name())
                .setNull(TASK.ERROR_CODE).set(TASK.NEXT_ACTION_AT, utc(now)).set(TASK.UPDATED_AT, utc(now))
                .set(TASK.VERSION, TASK.VERSION.plus(1))
                .where(TASK.ID.eq(current.id())).and(TASK.PROJECT_ID.eq(current.projectId()))
                .and(TASK.VERSION.eq(current.version())).and(TASK.STATUS.eq(Task.Status.BLOCKED.name()))
                .and(TASK.PROVIDER_REQUEST_ID.eq(current.providerRequestId())).and(TASK.CAPABILITY_ID.isNotNull())
                .and(TASK.RUN_ID.isNull()).and(TASK.CANCEL_REQUESTED.isFalse())
                .and(TASK.LEASE_OWNER.isNull()).and(TASK.LEASE_UNTIL.isNull())
                .execute() == 1;
    }

    /** 无锁、有界发现已过期的提交检查点；实际转换由后续条件更新完成。 */
    @Override
    public List<ExpiredSubmission> findExpiredSubmissions(Instant now, int limit) {
        return dsl.select(TASK.ID, TASK.PROJECT_ID, PROJECT.OWNER_ID)
                .from(TASK)
                .join(PROJECT).on(PROJECT.ID.eq(TASK.PROJECT_ID))
                .where(dueExpiredSubmission(now))
                .orderBy(TASK.LEASE_UNTIL, TASK.ID)
                .limit(limit)
                .fetch(record -> new ExpiredSubmission(
                        record.get(TASK.ID),
                        record.get(TASK.PROJECT_ID),
                        record.get(PROJECT.OWNER_ID)));
    }

    /** A confirmed Studio response resumes local archival; an uncertain external submission stays UNKNOWN. */
    @Override
    public boolean recoverExpiredSubmission(UUID taskId, Instant now) {
        var changed = dsl.update(TASK)
                .set(TASK.STATUS, DSL.when(studioImageResult(), Task.Status.WAITING_PROVIDER.name())
                        .otherwise(Task.Status.UNKNOWN.name()))
                .set(TASK.LEASE_OWNER, (String) null)
                .set(TASK.LEASE_UNTIL, (OffsetDateTime) null)
                .set(TASK.ERROR_CODE, DSL.when(studioImageResult(), ProviderFailureCodes.STUDIO_IMAGE_ARCHIVE_RETRY)
                        .otherwise(ProviderFailureCodes.SUBMISSION_UNKNOWN))
                .set(TASK.NEXT_ACTION_AT, utc(now))
                .set(TASK.UPDATED_AT, utc(now))
                .set(TASK.VERSION, TASK.VERSION.plus(1))
                .where(TASK.ID.eq(taskId))
                .and(dueExpiredSubmission(now))
                .returning(TASK.STATUS).fetchOptional();
        if (changed.isEmpty()) {
            return false;
        }
        int attemptChanged = dsl.update(PROVIDER_ATTEMPT)
                .set(PROVIDER_ATTEMPT.STATUS, Task.Status.WAITING_PROVIDER.name().equals(changed.get().getStatus())
                        ? ProviderAttempt.Status.ACCEPTED.name()
                        : ProviderAttempt.Status.UNKNOWN.name())
                .set(PROVIDER_ATTEMPT.UPDATED_AT, utc(now))
                .where(PROVIDER_ATTEMPT.TASK_ID.eq(taskId))
                .and(PROVIDER_ATTEMPT.STATUS.eq(ProviderAttempt.Status.SUBMITTING.name()))
                .execute();
        if (attemptChanged != 1) {
            throw new IllegalStateException("Missing provider attempt for recovered submission");
        }
        return true;
    }

    @Override
    public boolean deferExpiredSubmissionRecovery(UUID taskId, Instant now, Instant retryAt) {
        return dsl.update(TASK)
                .set(TASK.NEXT_ACTION_AT, utc(retryAt))
                .set(TASK.UPDATED_AT, utc(now))
                .set(TASK.VERSION, TASK.VERSION.plus(1))
                .where(TASK.ID.eq(taskId))
                .and(dueExpiredSubmission(now))
                .execute() == 1;
    }

    private Condition dueExpiredSubmission(Instant now) {
        return TASK.STATUS.eq(Task.Status.SUBMITTING.name())
                .and(TASK.LEASE_UNTIL.le(utc(now)))
                .and(TASK.NEXT_ACTION_AT.le(utc(now)));
    }

    /** Fixed local editing is also safe to stop; ordinary Provider UNKNOWN remains untouched. */
    @Override
    public List<ExpiredSubmission> findExpiredCanceledRunning(Instant now, int limit) {
        return dsl.select(TASK.ID, TASK.PROJECT_ID, PROJECT.OWNER_ID)
                .from(TASK)
                .join(PROJECT).on(PROJECT.ID.eq(TASK.PROJECT_ID))
                .where(expiredCanceledWork(now))
                .and(TASK.CANCEL_REQUESTED.isTrue())
                .orderBy(TASK.LEASE_UNTIL, TASK.ID)
                .limit(limit)
                .fetch(record -> new ExpiredSubmission(
                        record.get(TASK.ID),
                        record.get(TASK.PROJECT_ID),
                        record.get(PROJECT.OWNER_ID)));
    }

    /** 仅关闭取消请求已持久化且租约仍过期的本地任务。 */
    @Override
    public boolean finishExpiredCanceledRunning(UUID taskId, Instant now) {
        return dsl.update(TASK)
                .set(TASK.STATUS, Task.Status.CANCELED.name())
                .set(TASK.LEASE_OWNER, (String) null)
                .set(TASK.LEASE_UNTIL, (OffsetDateTime) null)
                .set(TASK.COMPLETED_AT, utc(now))
                .set(TASK.UPDATED_AT, utc(now))
                .set(TASK.VERSION, TASK.VERSION.plus(1))
                .where(TASK.ID.eq(taskId))
                .and(expiredCanceledWork(now))
                .and(TASK.CANCEL_REQUESTED.isTrue())
                .execute() == 1;
    }

    private Condition expiredCanceledWork(Instant now) {
        Condition localProcessing = cancelableLocalProcessingCondition().and(TASK.RUN_ID.isNull())
                .and(TASK.PROVIDER_REQUEST_ID.isNull());
        // Confirmed external requests keep their poll/archive path even after cancellation.
        return TASK.STATUS.eq(Task.Status.RUNNING.name()).and(TASK.PROVIDER_REQUEST_ID.isNull())
                .andNot(studioImageResult())
                .and(TASK.LEASE_UNTIL.le(utc(now)))
                .or(localProcessing.and(TASK.STATUS.eq(Task.Status.SUBMITTING.name()))
                        .and(TASK.LEASE_UNTIL.le(utc(now))))
                // The submission recovery scan may win first and clear the expired local lease.
                .or(localProcessing.and(TASK.STATUS.eq(Task.Status.UNKNOWN.name())).and(TASK.LEASE_UNTIL.isNull()));
    }

    /** 将晚到输出按 taskId 与 epoch 唯一保存到旁路历史，不覆盖主任务输出。 */
    @Override
    public boolean recordLateResult(Task lease, JsonNode output, Instant now) {
        return dsl.insertInto(TASK_LATE_RESULT,
                TASK_LATE_RESULT.ID, TASK_LATE_RESULT.PROJECT_ID,
                TASK_LATE_RESULT.TASK_ID, TASK_LATE_RESULT.LEASE_EPOCH,
                TASK_LATE_RESULT.OUTPUT_JSON, TASK_LATE_RESULT.CREATED_AT)
                .select(DSL.select(DSL.val(UUID.randomUUID(), TASK_LATE_RESULT.ID),
                        TASK.PROJECT_ID,
                        TASK.ID,
                        DSL.val(lease.leaseEpoch(), TASK_LATE_RESULT.LEASE_EPOCH),
                        DSL.val(JSONB.valueOf(output == null ? "null" : output.toString()),
                                TASK_LATE_RESULT.OUTPUT_JSON),
                        DSL.val(utc(now), TASK_LATE_RESULT.CREATED_AT))
                        .from(TASK)
                        .where(TASK.ID.eq(lease.id()))
                        .and(TASK.LEASE_EPOCH.eq(lease.leaseEpoch()))
                        .and(TASK.CANCEL_REQUESTED.isTrue()))
                .onConflict(TASK_LATE_RESULT.TASK_ID, TASK_LATE_RESULT.LEASE_EPOCH)
                .doNothing()
                .execute() == 1;
    }

    @Override
    public List<JsonNode> lateResults(UUID ownerId, UUID projectId, UUID taskId) {
        return dsl.select(TASK_LATE_RESULT.OUTPUT_JSON).from(TASK_LATE_RESULT)
                .join(TASK)
                .on(TASK.ID.eq(TASK_LATE_RESULT.TASK_ID).and(TASK.PROJECT_ID.eq(TASK_LATE_RESULT.PROJECT_ID)))
                .join(PROJECT).on(PROJECT.ID.eq(TASK.PROJECT_ID))
                .where(PROJECT.OWNER_ID.eq(ownerId)).and(TASK.PROJECT_ID.eq(projectId)).and(TASK.ID.eq(taskId))
                .orderBy(TASK_LATE_RESULT.CREATED_AT, TASK_LATE_RESULT.ID)
                .fetch(row -> objectMapper.readTree(row.value1().data()));
    }

    private Field<JSONB> interruptedAgentOutput() {
        return DSL.when(TASK.KIND.eq(Task.Kind.AGENT_TURN.name()).and(DSL.condition(
                "{0}->'assistantStream'->>'status' = 'STREAMING'", TASK.OUTPUT_JSON)),
                DSL.field("jsonb_set({0}, '{assistantStream,status}', '\"INTERRUPTED\"'::jsonb)",
                        JSONB.class, TASK.OUTPUT_JSON))
                .otherwise(TASK.OUTPUT_JSON);
    }

    /** 晚到结果归档后终结取消任务；接受仍持有原 epoch 的 Worker 或已释放的 UNKNOWN。 */
    @Override
    public boolean finishCanceled(Task lease, String workerId, Instant now) {
        return dsl.update(TASK)
                .set(TASK.STATUS, Task.Status.CANCELED.name())
                .set(TASK.OUTPUT_JSON, interruptedAgentOutput())
                // Clear Studio retry progress only after this exact lease archived its canceled result.
                .set(TASK.ERROR_CODE, DSL.when(studioImageResult()
                        .and(TASK.ERROR_CODE.eq(ProviderFailureCodes.STUDIO_IMAGE_ARCHIVE_RETRY))
                        .and(DSL.exists(DSL.selectOne().from(TASK_LATE_RESULT)
                                .where(TASK_LATE_RESULT.TASK_ID.eq(TASK.ID))
                                .and(TASK_LATE_RESULT.LEASE_EPOCH.eq(lease.leaseEpoch())))),
                        (String) null).otherwise(TASK.ERROR_CODE))
                .set(TASK.LEASE_OWNER, (String) null)
                .set(TASK.LEASE_UNTIL, (OffsetDateTime) null)
                .set(TASK.COMPLETED_AT, utc(now))
                .set(TASK.UPDATED_AT, utc(now))
                .set(TASK.VERSION, TASK.VERSION.plus(1))
                .where(TASK.ID.eq(lease.id()))
                .and(TASK.LEASE_EPOCH.eq(lease.leaseEpoch()))
                .and(TASK.CANCEL_REQUESTED.isTrue())
                .and(TASK.STATUS.in(Task.Status.RUNNING.name(), Task.Status.SUBMITTING.name())
                        .and(TASK.LEASE_OWNER.eq(workerId))
                        .or(TASK.STATUS.eq(Task.Status.UNKNOWN.name())
                                .and(TASK.LEASE_OWNER.isNull())))
                .execute() == 1;
    }

    /** 同步生成结果须在提交租约仍有效时完成任务，并把对应 Provider 尝试记为已受理。 */
    @Override
    public boolean finishSubmitting(Task lease, String workerId, JsonNode output, Instant now) {
        return finishArchivedSubmission(lease, output, false, now,
                currentWorkerLease(lease.id(), workerId, lease.leaseEpoch(), now), DSL.noCondition());
    }

    @Override
    public boolean finishRecoveredSubmission(Task current, UUID requestKey, JsonNode output, boolean canceled,
            Instant now) {
        return finishArchivedSubmission(current, output, canceled, now,
                TASK.VERSION.eq(current.version()).and(TASK.LEASE_UNTIL.le(utc(now)))
                        .and(TASK.PROVIDER_REQUEST_ID.isNull()),
                PROVIDER_ATTEMPT.REQUEST_KEY.eq(requestKey));
    }

    private boolean finishArchivedSubmission(Task task, JsonNode output, boolean canceled, Instant now,
            Condition taskFence, Condition attemptFence) {
        var status = canceled ? Task.Status.CANCELED : Task.Status.SUCCEEDED;
        var update = dsl.update(TASK).set(TASK.STATUS, status.name());
        if (!canceled)
            update.set(TASK.OUTPUT_JSON, JSONB.valueOf(output.toString()));
        int changed = update
                .set(TASK.LEASE_OWNER, (String) null)
                .set(TASK.LEASE_UNTIL, (OffsetDateTime) null)
                .set(TASK.COMPLETED_AT, utc(now))
                .set(TASK.UPDATED_AT, utc(now))
                .set(TASK.VERSION, TASK.VERSION.plus(1))
                .where(TASK.ID.eq(task.id()))
                .and(TASK.LEASE_EPOCH.eq(task.leaseEpoch()))
                .and(TASK.STATUS.eq(Task.Status.SUBMITTING.name()))
                .and(TASK.CANCEL_REQUESTED.eq(canceled))
                .and(taskFence)
                .execute();
        if (changed == 0) {
            return false;
        }
        int attemptChanged = dsl.update(PROVIDER_ATTEMPT)
                .set(PROVIDER_ATTEMPT.STATUS, ProviderAttempt.Status.ACCEPTED.name())
                .set(PROVIDER_ATTEMPT.UPDATED_AT, utc(now))
                .where(PROVIDER_ATTEMPT.TASK_ID.eq(task.id()))
                .and(PROVIDER_ATTEMPT.LEASE_EPOCH.eq(task.leaseEpoch()))
                .and(PROVIDER_ATTEMPT.STATUS.eq(ProviderAttempt.Status.SUBMITTING.name()))
                .and(attemptFence)
                .execute();
        if (attemptChanged != 1) {
            throw new IllegalStateException("Missing provider attempt for completed submission");
        }
        return true;
    }

    /** 只完成与当前任务保存的原 requestId 相同的轮询结果。 */
    @Override
    public boolean finishProviderResult(Task lease, String workerId, JsonNode output, Instant now) {
        return dsl.update(TASK)
                .set(TASK.STATUS, Task.Status.SUCCEEDED.name())
                .set(TASK.OUTPUT_JSON, JSONB.valueOf(output.toString()))
                // Completed Studio archives must stop projecting transient retry progress to history/UI.
                .set(TASK.ERROR_CODE, DSL.when(studioImageResult()
                        .and(TASK.ERROR_CODE.eq(ProviderFailureCodes.STUDIO_IMAGE_ARCHIVE_RETRY)),
                        (String) null).otherwise(TASK.ERROR_CODE))
                .set(TASK.LEASE_OWNER, (String) null)
                .set(TASK.LEASE_UNTIL, (OffsetDateTime) null)
                .set(TASK.COMPLETED_AT, utc(now))
                .set(TASK.UPDATED_AT, utc(now))
                .set(TASK.VERSION, TASK.VERSION.plus(1))
                .where(currentWorkerLease(lease.id(), workerId, lease.leaseEpoch(), now))
                .and(TASK.STATUS.eq(Task.Status.RUNNING.name()))
                .and(TASK.PROVIDER_REQUEST_ID.isNotDistinctFrom(lease.providerRequestId()))
                .and(TASK.PROVIDER_REQUEST_ID.isNotNull().or(studioImageResult()))
                .and(TASK.CANCEL_REQUESTED.isFalse())
                .execute() == 1;
    }

    /** Provider 明确拒绝时终结任务并标记尝试 REJECTED；超时不得调用此转换。 */
    @Override
    public boolean rejectSubmission(Task lease, String workerId, String errorCode, Instant now,
            JsonNode compositionDiagnostic) {
        var output = compositionDiagnostic == null
                ? TASK.OUTPUT_JSON
                : DSL.when(TASK.CANCEL_REQUESTED, TASK.OUTPUT_JSON)
                        .otherwise(JSONB.valueOf(compositionDiagnostic.toString()));
        int changed = dsl.update(TASK)
                .set(TASK.OUTPUT_JSON, output)
                .set(TASK.STATUS, DSL.when(TASK.CANCEL_REQUESTED,
                        Task.Status.CANCELED.name())
                        .otherwise(Task.Status.FAILED.name()))
                .set(TASK.ERROR_CODE, errorCode)
                .set(TASK.LEASE_OWNER, (String) null)
                .set(TASK.LEASE_UNTIL, (OffsetDateTime) null)
                .set(TASK.COMPLETED_AT, utc(now))
                .set(TASK.UPDATED_AT, utc(now))
                .set(TASK.VERSION, TASK.VERSION.plus(1))
                .where(currentWorkerLease(lease.id(), workerId, lease.leaseEpoch(), now))
                .and(TASK.KIND.in(Task.Kind.AUDIO_GENERATION.name(), Task.Kind.IMAGE_GENERATION.name(),
                        Task.Kind.VIDEO_GENERATION.name()))
                .and(TASK.STATUS.eq(Task.Status.SUBMITTING.name()))
                .execute();
        if (changed == 0) {
            return false;
        }
        int attemptChanged = dsl.update(PROVIDER_ATTEMPT)
                .set(PROVIDER_ATTEMPT.STATUS, ProviderAttempt.Status.REJECTED.name())
                .set(PROVIDER_ATTEMPT.UPDATED_AT, utc(now))
                .where(PROVIDER_ATTEMPT.TASK_ID.eq(lease.id()))
                .and(PROVIDER_ATTEMPT.LEASE_EPOCH.eq(lease.leaseEpoch()))
                .and(PROVIDER_ATTEMPT.STATUS.eq(ProviderAttempt.Status.SUBMITTING.name()))
                .execute();
        if (attemptChanged != 1) {
            throw new IllegalStateException("Missing provider attempt for confirmed rejection");
        }
        return true;
    }

    /**
     * 无法确认外部是否受理或完成时立即写入 UNKNOWN。
     *
     * <p>与 {@link #rejectSubmission} 的三处有意差异，都在约束与既有语义上必需：
     * <ul>
     *   <li>{@code completed_at} 必须保持为空：{@code ck_task_completion} 只允许
     *       SUCCEEDED/FAILED/CANCELED 有完成时间，UNKNOWN 不是终态；</li>
     *   <li>不看 {@code cancel_requested}：{@code recoverExpiredSubmission} 已把 UNKNOWN
     *       定义为无条件结果，否则同一种响应丢失会因用户点没点过取消而产生两种状态；</li>
     *   <li>{@code lease_owner} 与 {@code lease_until} 必须同时清空，满足 {@code ck_task_lease_pair}。</li>
     * </ul>
     * 租约条件要求仍然有效，因此与只处理过期租约的兜底扫描互斥，不会同时写同一行尝试。
     */
    @Override
    public boolean markSubmissionUnknown(Task lease, String workerId, String errorCode,
            Instant now) {
        int changed = dsl.update(TASK)
                .set(TASK.STATUS, Task.Status.UNKNOWN.name())
                .set(TASK.ERROR_CODE, errorCode)
                .set(TASK.LEASE_OWNER, (String) null)
                .set(TASK.LEASE_UNTIL, (OffsetDateTime) null)
                .set(TASK.UPDATED_AT, utc(now))
                .set(TASK.VERSION, TASK.VERSION.plus(1))
                .where(currentWorkerLease(lease.id(), workerId, lease.leaseEpoch(), now))
                .and(TASK.KIND.in(Task.Kind.AUDIO_GENERATION.name(), Task.Kind.IMAGE_GENERATION.name(),
                        Task.Kind.VIDEO_GENERATION.name()))
                .and(TASK.STATUS.eq(Task.Status.SUBMITTING.name()))
                .execute();
        if (changed == 0) {
            return false;
        }
        int attemptChanged = dsl.update(PROVIDER_ATTEMPT)
                .set(PROVIDER_ATTEMPT.STATUS, ProviderAttempt.Status.UNKNOWN.name())
                .set(PROVIDER_ATTEMPT.UPDATED_AT, utc(now))
                .where(PROVIDER_ATTEMPT.TASK_ID.eq(lease.id()))
                .and(PROVIDER_ATTEMPT.LEASE_EPOCH.eq(lease.leaseEpoch()))
                .and(PROVIDER_ATTEMPT.STATUS.eq(ProviderAttempt.Status.SUBMITTING.name()))
                .execute();
        if (attemptChanged != 1) {
            throw new IllegalStateException("Missing provider attempt for uncertain submission");
        }
        return true;
    }

    /** 当前 Worker 持有的未到期租约；状态、取消及业务边界由调用点另行约束。 */
    private Condition currentWorkerLease(UUID taskId, String workerId, long leaseEpoch,
            Instant now) {
        return TASK.ID.eq(taskId)
                .and(TASK.LEASE_OWNER.eq(workerId))
                .and(TASK.LEASE_EPOCH.eq(leaseEpoch))
                .and(TASK.LEASE_UNTIL.gt(utc(now)));
    }

    /** 统一把任务行映射为领域对象，JSONB 列取文本后再交给 Jackson。 */
    private Task mapTask(TaskRecord row) {
        return new Task(
                row.getId(),
                row.getProjectId(),
                row.getRunId(),
                row.getStepKey(),
                Task.Kind.valueOf(row.getKind()),
                Task.Status.valueOf(row.getStatus()),
                row.getCancelRequested(),
                objectMapper.readTree(row.getInputJson().data()),
                row.getInputHash(),
                row.getOutputJson() == null
                        ? null
                        : objectMapper.readTree(row.getOutputJson().data()),
                row.getProviderRequestId(),
                row.getAttemptNo(),
                row.getNextActionAt().toInstant(),
                row.getLeaseOwner(),
                row.getLeaseUntil() == null ? null : row.getLeaseUntil().toInstant(),
                row.getLeaseEpoch(),
                row.getVersion(),
                row.getErrorCode(),
                row.getCreatedAt().toInstant(),
                row.getUpdatedAt().toInstant(),
                row.getCompletedAt() == null ? null : row.getCompletedAt().toInstant());
    }

    /** 将业务 Instant 显式转换为 PostgreSQL JDBC UTC 偏移时间。 */
    private OffsetDateTime utc(Instant instant) {
        return instant.atOffset(ZoneOffset.UTC);
    }
}
