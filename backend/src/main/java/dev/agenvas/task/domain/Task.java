package dev.agenvas.task.domain;

import java.time.Instant;
import java.util.UUID;
import tools.jackson.databind.JsonNode;

/**
 * 持久化执行单元。输入在创建时固定，Worker 只凭当前租约和递增的 fencing epoch 写回状态。
 *
 * @param id 任务 ID，用于定位同一次业务执行
 * @param projectId 所属项目 ID，查询和状态写入均受项目边界约束
 * @param runId 所属 Agent Run ID；用户直连任务为空
 * @param stepKey 产生任务时的稳定步骤键，参与任务幂等约束
 * @param kind 执行类型，决定可使用的 Worker 和状态路径
 * @param status 数据库中的当前任务状态
 * @param cancelRequested 是否已请求停止本系统后续编排，不表示外部请求已取消
 * @param input 创建时固定的 JSON 输入，Worker 不读取之后的用户草稿
 * @param inputHash 固定输入的摘要，用于识别同键异参
 * @param output 已确认的结果或持久执行进度；Agent 回合可保存公开回答与重试信息
 * @param providerRequestId Provider 已确认受理的原请求 ID，轮询只能使用该值
 * @param attemptNo 同一业务步骤的尝试序号；Agent 退避时指向下一个安排的尝试
 * @param nextActionAt 下次允许认领或查询原请求的时间
 * @param leaseOwner 当前 Worker 标识；没有活动租约时为空
 * @param leaseUntil 当前租约的到期时间
 * @param leaseEpoch 每次接管递增的 fencing epoch，旧 Worker 不得凭旧值回写
 * @param version 任务行的乐观锁版本
 * @param errorCode 失败、阻断或退避等待时的稳定错误码
 * @param createdAt 创建时间
 * @param updatedAt 最近一次状态变化时间
 * @param completedAt 进入终态的时间；非终态时为空
 */
public record Task(
        UUID id,
        UUID projectId,
        UUID runId,
        String stepKey,
        Kind kind,
        Status status,
        boolean cancelRequested,
        JsonNode input,
        String inputHash,
        JsonNode output,
        String providerRequestId,
        int attemptNo,
        Instant nextActionAt,
        String leaseOwner,
        Instant leaseUntil,
        long leaseEpoch,
        long version,
        String errorCode,
        Instant createdAt,
        Instant updatedAt,
        Instant completedAt) {

    public static final String MODEL_RETRY_PROPERTY = "modelRetry";
    public static final String APPROVAL_INPUT_PROPERTY = "agentApprovalId";
    public static final String REQUIRE_EXPLICIT_SELECTION_PROPERTY = "requireExplicitResultSelection";
    public static final String VIDEO_PROMPT_PURPOSE = "VIDEO_PROMPT_OPTIMIZATION";
    public static final String IMAGE_PROMPT_PURPOSE = "IMAGE_REVERSE_PROMPT";
    public static final String STUDIO_IMAGE_RESULT_PROPERTY = "studioImageResult";
    public static final int STUDIO_IMAGE_RESULT_SCHEMA_VERSION = 1;

    /** A confirmed one-shot Studio response can only resume its private archive, never generation. */
    public boolean hasStudioImageResult() {
        return kind == Kind.IMAGE_GENERATION && MediaExecutionSurface.isImageStudio(this)
                && output != null && output.path(STUDIO_IMAGE_RESULT_PROPERTY).path("schemaVersion")
                        .asInt() == STUDIO_IMAGE_RESULT_SCHEMA_VERSION;
    }

    public boolean isVideoComposition() {
        return kind == Kind.VIDEO_GENERATION && input.path("videoComposition").isObject();
    }

    public boolean isAudioTrim() {
        return kind == Kind.AUDIO_GENERATION && input.path("audioTrim").isObject();
    }

    /** Only fixed local editors can stop an active process; external generation keeps its existing boundary. */
    public boolean isCancelableLocalProcessing() {
        return isVideoComposition() || isAudioTrim() || kind == Kind.SUBTITLE_TRANSCRIPTION;
    }

    /** An explicitly resumed direct poll needs an accepted original identity and must not revive cancellation. */
    public boolean canResumeBlockedProviderPoll() {
        return runId == null && status == Status.BLOCKED && providerRequestId != null && !cancelRequested;
    }

    /** Local composition runs independently after acceptance; this is its trusted initiating conversation. */
    public UUID compositionRunId() {
        if (!isVideoComposition() || !input.path("compositionRunId").isString())
            return null;
        try {
            return UUID.fromString(input.path("compositionRunId").asText());
        } catch (IllegalArgumentException invalid) {
            return null;
        }
    }

    /** Only trusted local tool entry points write this association; the tool ledger checks it again. */
    public UUID agentLocalRunId() {
        return localOriginId("runId");
    }
    public UUID agentLocalOperationId() {
        return localOriginId("operationId");
    }

    private UUID localOriginId(String field) {
        if (runId != null || !(isVideoComposition() || isAudioTrim()
                || kind == Kind.AUDIO_GENERATION
                        && "EXTRACT_AUDIO".equals(input.path("videoOperation").path("name").asText())))
            return null;
        JsonNode value = input.path("agentLocalOrigin").path(field);
        if (!value.isTextual())
            return null;
        try {
            return UUID.fromString(value.asText());
        } catch (IllegalArgumentException malformed) {
            return null;
        }
    }

    /** Provenance does not couple independent accepted local tasks to Run cancellation. */
    public UUID originatingRunId() {
        if (agentLocalRunId() != null)
            return agentLocalRunId();
        return compositionRunId() == null ? runId : compositionRunId();
    }

    /** New image analysis tasks publish a separate text card; schema 3 keeps its result-only contract. */
    public static final int IMAGE_PROMPT_CARD_SCHEMA_VERSION = 5;

    public boolean isImagePromptCard() {
        return isImagePrompt() && input.path("schemaVersion").asInt() == IMAGE_PROMPT_CARD_SCHEMA_VERSION;
    }

    /** Image analysis never mutates the source image or its media draft. */
    public boolean isImagePrompt() {
        return kind == Kind.TEXT_GENERATION && IMAGE_PROMPT_PURPOSE.equals(input.path("purpose").asText());
    }

    /** Prompt assistance returns text without creating a content version or changing the media draft. */
    public boolean isVideoPromptOptimization() {
        return kind == Kind.TEXT_GENERATION && VIDEO_PROMPT_PURPOSE.equals(input.path("purpose").asText());
    }

    public boolean isPromptAssistance() {
        return isImagePrompt() || isVideoPromptOptimization();
    }

    /** Only the approval application entry point attaches this server-created identity. */
    public boolean approvedMedia() {
        if (runId == null || kind != Kind.IMAGE_GENERATION
                && kind != Kind.VIDEO_GENERATION && kind != Kind.AUDIO_GENERATION)
            return false;
        JsonNode approvalId = input.get(APPROVAL_INPUT_PROPERTY);
        if (approvalId == null || !approvalId.isTextual())
            return false;
        try {
            UUID.fromString(approvalId.asText());
            return true;
        } catch (IllegalArgumentException invalid) {
            return false;
        }
    }

    /** Server-authored initiator; a null Run alone does not imply a browser click. */
    public enum Initiator {
        USER_DIRECT, BUILTIN_AGENT, EXTERNAL_MCP
    }

    public Initiator initiator() {
        if (Initiator.EXTERNAL_MCP.name().equals(input.path("initiator").asText())
                && runId == null && input.path("mcpOperationId").isString()
                && input.path("mcpTokenId").isString())
            return Initiator.EXTERNAL_MCP;
        return originatingRunId() == null ? Initiator.USER_DIRECT : Initiator.BUILTIN_AGENT;
    }

    /** Worker 可以认领的受限任务类别。 */
    public enum Kind {
        /** 调用模型并恢复受控工具回合。 */
        AGENT_TURN,
        /** 用户直接调用文字模型，生成文字版本、图片反推或视频优化提示词。 */
        TEXT_GENERATION,
        /** 生成并归档图片。 */
        IMAGE_GENERATION,
        /** 根据输入图片生成并归档视频。 */
        VIDEO_GENERATION,
        /** Direct speech synthesis with immutable archived audio. */
        AUDIO_GENERATION,
        /** Local ASR over a fixed source version; no external submission or model billing. */
        SUBTITLE_TRANSCRIPTION
    }

    /** 数据库任务状态，区分本地执行与外部副作用的核对边界。 */
    public enum Status {
        /** 等待 Worker 认领。 */
        READY,
        /** Worker 持有短期租约并执行本地阶段。 */
        RUNNING,
        /** 外部请求提交前检查点已持久化，结果可能需要核对。 */
        SUBMITTING,
        /** 原请求或同步结果已确认，等待查询原请求或完成私有归档。 */
        WAITING_PROVIDER,
        /** 无法确认外部是否受理或完成，不能盲目重新提交。 */
        UNKNOWN,
        /** 因输入、配置或安全条件变化而暂停，等待人工处理。 */
        BLOCKED,
        /** 本地结果或外部结果已确认成功。 */
        SUCCEEDED,
        /** 已确认失败，而非单纯查询超时。 */
        FAILED,
        /** 已停止本系统后续编排；外部工作可能仍继续。 */
        CANCELED
    }
}
