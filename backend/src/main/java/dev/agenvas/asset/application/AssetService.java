package dev.agenvas.asset.application;

import dev.agenvas.shared.i18n.ApiMessage;
import dev.agenvas.asset.domain.Asset;
import dev.agenvas.asset.domain.MediaUploadLimits;
import dev.agenvas.asset.infrastructure.LocalAssetStorage;
import dev.agenvas.event.application.ProjectEventService;
import dev.agenvas.project.application.ProjectService;
import dev.agenvas.shared.error.ApiProblemException;
import java.io.InputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.time.Clock;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.stream.Collectors;
import java.util.Optional;
import java.util.UUID;
import java.util.function.Supplier;
import java.util.function.BooleanSupplier;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.databind.ObjectMapper;

/** 校验项目权限并管理私有媒体归档；文件先安装，数据库只记录已校验的 READY 元数据。 */
@Service
public class AssetService {

    private static final int ASSET_EVENT_SCHEMA_VERSION = 1;
    private static final int IMMUTABLE_ASSET_VERSION = 0;

    /** 对上传和读取执行所有者、项目及归档状态检查。 */
    private final ProjectService projects;
    /** 保存 READY 素材元数据并按项目查询。 */
    private final AssetRepository assets;
    /** 验证字节、解码媒体、生成缩略图并安装不可变文件。 */
    private final dev.agenvas.asset.storage.AssetStorage storage;
    /** 将素材就绪状态与项目事件一起提交。 */
    private final ProjectEventService events;
    /** 构造不暴露存储路径的素材事件负载。 */
    private final ObjectMapper mapper;
    /** 为素材元数据提供统一创建时间。 */
    private final Clock clock;

    /** 组装项目授权、文件存储和数据库事件发布边界。
     * @param projects 校验项目所有权与活动状态
     * @param assets 持久化已就绪素材元数据
     * @param storage 验证并安装媒体文件
     * @param events 与素材状态同事务写入项目事件
     * @param mapper 生成不暴露文件路径的事件负载
     * @param clock 提供可控的素材创建时间
     */
    public AssetService(ProjectService projects, AssetRepository assets,
            @org.springframework.beans.factory.annotation.Qualifier("configuredAssetStorage") dev.agenvas.asset.storage.AssetStorage storage,
            ProjectEventService events, ObjectMapper mapper,
            Clock clock) {
        this.projects = projects;
        this.assets = assets;
        this.storage = storage;
        this.events = events;
        this.mapper = mapper;
        this.clock = clock;
    }

    /** Prepares fixed library bytes outside the caller's final business transaction. */
    public Asset prepareLibraryImport(UUID owner, UUID project, UUID id, Asset.MediaKind kind, Path source) {
        return prepareLibraryImport(owner, project, id, kind, source, () -> true);
    }

    /**
     * Rechecks a persistent preparation lease under the same file lock as cleanup.
     * A worker delayed before acquiring that lock must not recreate already-cleaned bytes.
     */
    public Asset prepareLibraryImport(UUID owner, UUID project, UUID id, Asset.MediaKind kind,
            Path source, BooleanSupplier stillActive) {
        return prepareLibraryImport(owner, project, id, kind, () -> {
            try {
                return Files.newInputStream(source, LinkOption.NOFOLLOW_LINKS);
            } catch (IOException failure) {
                throw new IllegalStateException("Cannot read library import", failure);
            }
        }, stillActive);
    }

    /** Fetches remote inputs lazily under the fixed asset lock; recovery reuses archived bytes. */
    public Asset prepareLibraryImport(UUID owner, UUID project, UUID id, Asset.MediaKind kind,
            Supplier<InputStream> source) {
        return prepareLibraryImport(owner, project, id, kind, source, () -> true);
    }
    private Asset prepareLibraryImport(UUID owner, UUID project, UUID id, Asset.MediaKind kind,
            Supplier<InputStream> source, BooleanSupplier stillActive) {
        projects.requireActiveProject(owner, project);
        return withMediaLock(project, id, kind, () -> prepareMedia(owner, project, id, kind, source, stillActive));
    }

    private Asset prepareMedia(UUID owner, UUID project, UUID id, Asset.MediaKind kind,
            Supplier<InputStream> source, BooleanSupplier stillActive) {
        return switch (kind) {
            case IMAGE -> {
                requireActivePreparation(stillActive);
                var file = storage.recoverImage(project, id)
                        .orElseGet(() -> readImport(source, input -> storage.storeImage(project, id, input)));
                yield preparedImage(project, id, file);
            }
            case VIDEO -> {
                requireActivePreparation(stillActive);
                var file = storage.recoverVideo(project, id)
                        .orElseGet(() -> readImport(source, input -> storage.storeUploadedVideo(project, id, input)));
                yield new Asset(id, project, kind, file.objectKey(), "video/mp4", file.byteSize(),
                        file.sha256(), file.width(), file.height(), file.durationMs(), file.thumbnailKey(),
                        file.thumbnailByteSize(), file.thumbnailSha256(), now());
            }
            case AUDIO -> {
                requireActivePreparation(stillActive);
                var file = storage.recoverAudio(project, id)
                        .orElseGet(() -> readImport(source, input -> storage.storeAudio(project, id, input)));
                yield new Asset(id, project, kind, file.objectKey(), file.contentType(), file.byteSize(),
                        file.sha256(), null, null, file.durationMs(), null, null, null, now());
            }
        };
    }

    /** Exposes validation limits without letting another module depend on the storage implementation. */
    public long maximumUploadBytes(Asset.MediaKind kind) {
        return switch (kind) {
            case IMAGE -> MediaUploadLimits.IMAGE_BYTES;
            case AUDIO -> MediaUploadLimits.AUDIO_BYTES;
            case VIDEO -> MediaUploadLimits.VIDEO_BYTES;
        };
    }

    /**
     * Prepare immutable upload bytes before the caller starts its short publication transaction.
     * The same file lock covers publication and rejected-install cleanup, so concurrent replays
     * cannot delete a file another request is about to register. No database transaction spans storage I/O.
     */
    public <T> T withPreparedUpload(UUID owner, UUID project, UUID id, Asset.MediaKind kind,
            Supplier<InputStream> source, java.util.function.Function<Asset, T> publish) {
        return withPreparedMedia(owner, project, id, kind,
                () -> prepareMedia(owner, project, id, kind, source, () -> true), publish);
    }

    /** Installs a decoded static frame under a fresh identity, then publishes it with its artifact. */
    public <T> T withPreparedStaticImageUpload(UUID owner, UUID project, InputStream source,
            java.util.function.Function<Asset, T> publish) {
        UUID id = UUID.randomUUID();
        return withPreparedMedia(owner, project, id, Asset.MediaKind.IMAGE,
                () -> preparedImage(project, id, storage.storeStaticImage(project, id, source)), publish);
    }

    private Asset preparedImage(UUID project, UUID id, LocalAssetStorage.StoredImage file) {
        return new Asset(id, project, Asset.MediaKind.IMAGE, file.objectKey(), file.contentType(), file.byteSize(),
                file.sha256(), file.width(), file.height(), null, file.thumbnailKey(), file.thumbnailByteSize(),
                file.thumbnailSha256(), now());
    }

    private <T> T withPreparedMedia(UUID owner, UUID project, UUID id, Asset.MediaKind kind, Supplier<Asset> prepare,
            java.util.function.Function<Asset, T> publish) {
        projects.requireActiveProject(owner, project);
        return withMediaLock(project, id, kind, () -> {
            Asset prepared = prepare.get();
            try {
                return publish.apply(prepared);
            } catch (RuntimeException failure) {
                if (assets.find(project, id).isEmpty()) {
                    try {
                        storage.discardRejectedUpload(project, id, prepared.objectKey(), prepared.thumbnailKey());
                    } catch (RuntimeException cleanupFailure) {
                        failure.addSuppressed(cleanupFailure);
                    }
                }
                throw failure;
            }
        });
    }

    private <T> T withMediaLock(UUID project, UUID id, Asset.MediaKind kind, Supplier<T> action) {
        return switch (kind) {
            case IMAGE -> storage.withTaskImageLock(project, id, action);
            case VIDEO -> storage.withTaskVideoLock(project, id, action);
            case AUDIO -> storage.withTaskAudioLock(project, id, action);
        };
    }

    private <T> T readImport(Supplier<InputStream> source, java.util.function.Function<InputStream, T> store) {
        try (InputStream input = source.get()) {
            return store.apply(input);
        } catch (IOException failure) {
            throw new IllegalStateException("Cannot close library import", failure);
        }
    }

    private void requireActivePreparation(BooleanSupplier stillActive) {
        if (!stillActive.getAsBoolean())
            throw new IllegalStateException("Import preparation lease changed");
    }

    /** Only rejected, unregistered imports may be removed; READY project content is never garbage. */
    public void discardUnregisteredLibraryImport(UUID owner, Asset prepared) {
        projects.get(owner, prepared.projectId());
        if (assets.find(prepared.projectId(), prepared.id()).isPresent())
            throw new IllegalStateException("Registered project media cannot be discarded");
        if (!storage.belongsToProject(prepared.objectKey(), prepared.projectId()))
            throw new IllegalStateException("Import partition mismatch");
        if (prepared.thumbnailKey() != null && !storage.belongsToProject(prepared.thumbnailKey(), prepared.projectId()))
            throw new IllegalStateException("Thumbnail partition mismatch");
        storage.discard(prepared.objectKey());
        if (prepared.thumbnailKey() != null)
            storage.discard(prepared.thumbnailKey());
    }

    /**
     * Durable failed-install cleanup shares the preparation lock and preserves any READY
     * registration. Callers authorize cleanup against their persistent operation/fencing
     * record; input metadata is server-created and never accepted from an HTTP request.
     */
    public boolean cleanupPreparedImport(UUID owner, Asset prepared) {
        projects.get(owner, prepared.projectId());
        Supplier<Boolean> cleanup = () -> {
            if (assets.find(prepared.projectId(), prepared.id()).isPresent())
                return true;
            if (!storage.belongsToProject(prepared.objectKey(), prepared.projectId()))
                throw new IllegalStateException("Import partition mismatch");
            if (prepared.thumbnailKey() != null
                    && !storage.belongsToProject(prepared.thumbnailKey(), prepared.projectId()))
                throw new IllegalStateException("Thumbnail partition mismatch");
            storage.discard(prepared.objectKey());
            if (prepared.thumbnailKey() != null)
                storage.discard(prepared.thumbnailKey());
            return true;
        };
        return switch (prepared.mediaKind()) {
            case IMAGE -> storage.withTaskImageLock(prepared.projectId(), prepared.id(), cleanup);
            case VIDEO -> storage.withTaskVideoLock(prepared.projectId(), prepared.id(), cleanup);
            case AUDIO -> storage.withTaskAudioLock(prepared.projectId(), prepared.id(), cleanup);
        };
    }

    /** Cleanup covers the crash gap after stable image bytes move but before metadata is tracked. */
    public boolean cleanupPlannedSkillImport(UUID owner, UUID project, UUID assetId) {
        projects.get(owner, project);
        return storage.withTaskImageLock(project, assetId, () -> {
            if (assets.find(project, assetId).isPresent())
                return true;
            storage.discardPreparedImage(project, assetId);
            return true;
        });
    }

    /** Terminal cleanup for a durable character import, including its crash-before-metadata gap. */
    public boolean cleanupPlannedCharacterImport(UUID owner, UUID project, UUID assetId, Asset.MediaKind kind,
            BooleanSupplier stillDiscardable) {
        projects.getRetainedProject(owner, project);
        return withMediaLock(project, assetId, kind, () -> {
            if (!stillDiscardable.getAsBoolean())
                return false;
            if (assets.find(project, assetId).isPresent())
                return true;
            storage.discardPreparedMedia(project, assetId, kind);
            return true;
        });
    }

    /** Registers prepared immutable bytes in the same transaction as the imported content and events. */
    public void registerLibraryImport(UUID owner, Asset asset) {
        events.recordChange(owner, asset.projectId(), () -> {
            projects.requireActiveProject(owner, asset.projectId());
            var existing = assets.find(asset.projectId(), asset.id());
            if (existing.isPresent()) {
                if (!existing.get().sha256().equals(asset.sha256()) || existing.get().mediaKind() != asset.mediaKind())
                    throw new IllegalStateException("Imported media differs from READY metadata");
                return ProjectEventService.Change.unchanged(asset);
            }
            assets.insert(asset);
            return ProjectEventService.Change.changed(asset, assetReadyEvent(asset));
        });
    }

    /** Authenticated audio upload; MIME and duration come from actual decoding. */
    public Asset archiveAudio(UUID ownerId, UUID projectId, InputStream input) {
        projects.requireActiveProject(ownerId, projectId);
        UUID id = UUID.randomUUID();
        var stored = storage.storeAudio(projectId, id, input);
        try {
            return publishAudio(ownerId, projectId, id, stored, false);
        } catch (RuntimeException failure) {
            storage.discard(stored.objectKey());
            throw failure;
        }
    }

    /** Recovery reads installed bytes only; no provider request is made. */
    public Optional<Asset> recoverTaskAudio(UUID ownerId, UUID projectId, UUID taskId) {
        projects.getRetainedProject(ownerId, projectId);
        UUID id = UUID.nameUUIDFromBytes(("agenvas:task-audio:v1:" + taskId).getBytes(StandardCharsets.UTF_8));
        return storage.withTaskAudioLock(projectId, id, () -> {
            var stored = storage.recoverAudio(projectId, id);
            if (stored.isEmpty())
                return Optional.empty();
            var file = stored.get();
            storage.verifyRecoveredArchive(file.objectKey(), file.byteSize(), file.sha256());
            var existing = assets.find(projectId, id);
            if (existing.isPresent()) {
                Asset asset = existing.get();
                if (asset.mediaKind() != Asset.MediaKind.AUDIO || !asset.objectKey().equals(file.objectKey())
                        || !asset.sha256().equals(file.sha256()) || asset.byteSize() != file.byteSize())
                    throw new IllegalStateException("Audio bytes differ from READY metadata");
                return existing;
            }
            return Optional.of(publishAudio(ownerId, projectId, id, file, true));
        });
    }

    public Asset archiveTaskAudio(UUID ownerId, UUID projectId, UUID taskId,
            Supplier<InputStream> download) {
        projects.getRetainedProject(ownerId, projectId);
        UUID id = UUID.nameUUIDFromBytes(("agenvas:task-audio:v1:" + taskId).getBytes(StandardCharsets.UTF_8));
        return storage.withTaskAudioLock(projectId, id, () -> {
            var recovered = storage.recoverAudio(projectId, id);
            var existing = assets.find(projectId, id);
            if (existing.isPresent()) {
                var file = recovered.orElseThrow(() -> new IllegalStateException("Audio file missing"));
                Asset asset = existing.get();
                if (asset.mediaKind() != Asset.MediaKind.AUDIO || !asset.objectKey().equals(file.objectKey())
                        || !asset.sha256().equals(file.sha256()) || asset.byteSize() != file.byteSize())
                    throw new IllegalStateException("Audio bytes differ from READY metadata");
                return asset;
            }
            if (recovered.isPresent())
                return publishAudio(ownerId, projectId, id, recovered.get(), true);
            try (InputStream input = download.get()) {
                if (input == null)
                    throw new IllegalStateException("Audio stream missing");
                return publishAudio(ownerId, projectId, id, storage.storeAudio(projectId, id, input), true);
            } catch (IOException failure) {
                throw new IllegalStateException("Cannot close audio stream", failure);
            }
        });
    }

    private Asset publishAudio(UUID ownerId, UUID projectId, UUID id,
            LocalAssetStorage.StoredAudio stored, boolean taskOutput) {
        Asset asset = new Asset(id, projectId, Asset.MediaKind.AUDIO, stored.objectKey(),
                stored.contentType(), stored.byteSize(), stored.sha256(), null, null,
                stored.durationMs(), null, null, null, now());
        return registerReadyAsset(ownerId, asset, taskOutput);
    }

    /** 流式接收用户图片，在字节、像素和解码校验通过并生成缩略图后才写 READY。 */
    public Asset archiveImage(UUID ownerId, UUID projectId, InputStream input) {
        projects.requireActiveProject(ownerId, projectId);
        UUID assetId = UUID.randomUUID();
        LocalAssetStorage.StoredImage stored = storage.storeImage(projectId, assetId, input);
        return publishImage(ownerId, projectId, assetId, stored, false);
    }

    /** 以任务 ID 派生稳定素材 ID，并在共享卷锁内恢复或完成唯一图片归档。 */
    public Asset archiveTaskImage(UUID ownerId, UUID projectId, UUID taskId,
            Supplier<InputStream> download) {
        projects.getRetainedProject(ownerId, projectId);
        UUID assetId = taskImageAssetId(taskId);
        return storage.withTaskImageLock(projectId, assetId,
                () -> archiveTaskImageLocked(ownerId, projectId, assetId, download));
    }

    /** Recovers only the bytes installed under this task's stable image identity. */
    public Optional<Asset> recoverTaskImage(UUID ownerId, UUID projectId, UUID taskId) {
        projects.getRetainedProject(ownerId, projectId);
        UUID assetId = taskImageAssetId(taskId);
        return storage.withTaskImageLock(projectId, assetId,
                () -> recoverTaskImageLocked(ownerId, projectId, assetId, true));
    }

    private Optional<Asset> recoverTaskImageLocked(UUID ownerId, UUID projectId, UUID assetId, boolean verifyObjects) {
        var existing = assets.find(projectId, assetId);
        if (existing.isPresent() && assets.findAvailable(projectId, assetId).isEmpty())
            throw assetNotFound();
        var recovered = storage.recoverImage(projectId, assetId);
        if (recovered.isEmpty()) {
            if (existing.isPresent())
                throw new IllegalStateException("Task image metadata exists without original file");
            return Optional.empty();
        }
        LocalAssetStorage.StoredImage file = recovered.get();
        if (verifyObjects) {
            storage.verifyRecoveredArchive(file.objectKey(), file.byteSize(), file.sha256());
            storage.verifyRecoveredArchive(file.thumbnailKey(), file.thumbnailByteSize(), file.thumbnailSha256());
        }
        if (existing.isPresent()) {
            Asset asset = existing.get();
            if (asset.mediaKind() != Asset.MediaKind.IMAGE
                    || !asset.objectKey().equals(file.objectKey())
                    || !asset.sha256().equals(file.sha256())
                    || asset.byteSize() != file.byteSize()
                    || !asset.thumbnailKey().equals(file.thumbnailKey())
                    || asset.thumbnailByteSize() != file.thumbnailByteSize()
                    || !asset.thumbnailSha256().equals(file.thumbnailSha256())) {
                throw new IllegalStateException("Task image bytes differ from READY metadata");
            }
            return existing;
        }
        return Optional.of(publishImage(ownerId, projectId, assetId, file, true));
    }

    /** 锁内先核对已有元数据和文件，再下载、安装或恢复文件并发布 READY。 */
    private Asset archiveTaskImageLocked(UUID ownerId, UUID projectId, UUID assetId,
            Supplier<InputStream> download) {
        var recovered = recoverTaskImageLocked(ownerId, projectId, assetId, false);
        if (recovered.isPresent())
            return recovered.get();
        try (InputStream input = download.get()) {
            if (input == null)
                throw new IllegalStateException("Image download returned no stream");
            LocalAssetStorage.StoredImage stored = storage.storeImage(projectId, assetId, input);
            // 数据库写入失败时保留任务键文件，后续轮询可核对文件并补交元数据。
            return publishImage(ownerId, projectId, assetId, stored, true);
        } catch (IOException failure) {
            throw new IllegalStateException("Cannot close generated image stream", failure);
        }
    }

    /** 使用带版本的命名空间派生任务图片 ID，避免与随机用户上传 ID 冲突。 */
    public static UUID taskImageAssetId(UUID taskId) {
        if (taskId == null)
            throw new IllegalArgumentException("taskId is required");
        return UUID.nameUUIDFromBytes(("agenvas:task-image:v1:" + taskId)
                .getBytes(StandardCharsets.UTF_8));
    }

    /**
     * 生成素材时间戳并对齐 PostgreSQL timestamptz 的微秒精度。直接用纳秒会让内存值与读回值
     * 相差一个微秒，使"创建后返回的对象"与"随后从库读出的同一素材"不再相等。
     */
    private Instant now() {
        return clock.instant().truncatedTo(ChronoUnit.MICROS);
    }

    /** 图片原件与缩略图都已落盘后才在项目事件事务中创建 READY 元数据。 */
    private Asset publishImage(UUID ownerId, UUID projectId, UUID assetId,
            LocalAssetStorage.StoredImage stored, boolean taskOutput) {
        Asset asset = new Asset(assetId, projectId, Asset.MediaKind.IMAGE,
                stored.objectKey(), stored.contentType(), stored.byteSize(),
                stored.sha256(), stored.width(), stored.height(), null,
                stored.thumbnailKey(), stored.thumbnailByteSize(),
                stored.thumbnailSha256(), now());
        return publishAsset(ownerId, asset, taskOutput);
    }

    /** 校验实际视频容器、解码结果、时长和分辨率，提取海报图后才发布 READY。 */
    public Asset archiveVideo(UUID ownerId, UUID projectId, InputStream input) {
        projects.requireActiveProject(ownerId, projectId);
        UUID assetId = UUID.randomUUID();
        LocalAssetStorage.StoredVideo stored = storage.storeUploadedVideo(projectId, assetId, input);
        return publishVideo(ownerId, projectId, assetId, stored, false);
    }

    /** 以任务 ID 派生稳定素材 ID，在共享卷锁内恢复唯一 MP4 和海报图。 */
    public Asset archiveTaskVideo(UUID ownerId, UUID projectId, UUID taskId,
            Supplier<InputStream> download) {
        projects.getRetainedProject(ownerId, projectId);
        UUID assetId = taskVideoAssetId(taskId);
        return storage.withTaskVideoLock(projectId, assetId,
                () -> archiveTaskVideoLocked(ownerId, projectId, assetId, download));
    }

    /** 与图片归档相同，先核对文件和元数据，再下载或恢复后发布视频素材。 */
    private Asset archiveTaskVideoLocked(UUID ownerId, UUID projectId, UUID assetId,
            Supplier<InputStream> download) {
        var recovered = storage.recoverVideo(projectId, assetId);
        var existing = assets.find(projectId, assetId);
        if (existing.isPresent()) {
            LocalAssetStorage.StoredVideo file = recovered
                    .orElseThrow(() -> new IllegalStateException("Task video metadata exists without original file"));
            Asset asset = existing.get();
            if (asset.mediaKind() != Asset.MediaKind.VIDEO
                    || !asset.objectKey().equals(file.objectKey())
                    || !asset.sha256().equals(file.sha256())
                    || asset.byteSize() != file.byteSize()
                    || !asset.thumbnailSha256().equals(file.thumbnailSha256())) {
                throw new IllegalStateException("Task video bytes differ from READY metadata");
            }
            return asset;
        }
        if (recovered.isPresent()) {
            return publishVideo(ownerId, projectId, assetId, recovered.get(), true);
        }
        try (InputStream input = download.get()) {
            if (input == null)
                throw new IllegalStateException("Video download returned no stream");
            LocalAssetStorage.StoredVideo stored = storage.storeVideo(projectId, assetId, input);
            return publishVideo(ownerId, projectId, assetId, stored, true);
        } catch (IOException failure) {
            throw new IllegalStateException("Cannot close generated video stream", failure);
        }
    }

    /** 派生与图片及随机上传隔离的任务视频素材 ID。 */
    public static UUID taskVideoAssetId(UUID taskId) {
        if (taskId == null)
            throw new IllegalArgumentException("taskId is required");
        return UUID.nameUUIDFromBytes(("agenvas:task-video:v1:" + taskId)
                .getBytes(StandardCharsets.UTF_8));
    }

    /** 视频原件及 PNG 海报均安装成功后，才提交 READY 元数据和事件。 */
    private Asset publishVideo(UUID ownerId, UUID projectId, UUID assetId,
            LocalAssetStorage.StoredVideo stored, boolean taskOutput) {
        Asset asset = new Asset(assetId, projectId, Asset.MediaKind.VIDEO,
                stored.objectKey(), "video/mp4", stored.byteSize(), stored.sha256(),
                stored.width(), stored.height(), stored.durationMs(), stored.thumbnailKey(),
                stored.thumbnailByteSize(), stored.thumbnailSha256(), now());
        return publishAsset(ownerId, asset, taskOutput);
    }

    /** Image/video uploads clean both installed files on failure; task files remain recoverable. */
    private Asset publishAsset(UUID ownerId, Asset asset, boolean taskOutput) {
        try {
            return registerReadyAsset(ownerId, asset, taskOutput);
        } catch (RuntimeException exception) {
            if (!taskOutput) {
                try {
                    storage.discard(asset.objectKey());
                } finally {
                    storage.discard(asset.thumbnailKey());
                }
            }
            throw exception;
        }
    }

    /** Uploads require an active project; accepted task output may finish after archival. */
    private Asset registerReadyAsset(UUID ownerId, Asset asset, boolean taskOutput) {
        return events.recordChange(ownerId, asset.projectId(), () -> {
            if (taskOutput)
                projects.getRetainedProject(ownerId, asset.projectId());
            else
                projects.requireActiveProject(ownerId, asset.projectId());
            assets.insert(asset);
            return ProjectEventService.Change.changed(asset, assetReadyEvent(asset));
        }).value();
    }

    private ProjectEventService.EventDraft assetReadyEvent(Asset asset) {
        return new ProjectEventService.EventDraft("asset.ready", ASSET_EVENT_SCHEMA_VERSION,
                asset.id(), IMMUTABLE_ASSET_VERSION, mapper.createObjectNode()
                        .put("assetId", asset.id().toString()).put("contentType", asset.contentType())
                        .put("byteSize", asset.byteSize()));
    }

    /** The Studio batch transaction has already verified that this result has no live references. */
    @Transactional(propagation = Propagation.MANDATORY)
    public void queueStudioImagePurge(UUID ownerId, UUID projectId, UUID assetId) {
        projects.requireImageStudioScope(ownerId, projectId);
        if (!assets.queueStudioImagePurge(projectId, assetId, now()))
            throw assetNotFound();
    }

    /** 先核验项目所有权，再检查 READY 文件路径和字节大小后返回私有文件。 */
    public AssetFile get(UUID ownerId, UUID projectId, UUID assetId) {
        Asset asset = metadata(ownerId, projectId, assetId);
        if (asset.mediaKind() == Asset.MediaKind.IMAGE) {
            // Do not let a processing download recreate a shared cache entry after purge.
            return storage.withTaskImageLock(projectId, assetId,
                    () -> readyFile(assets.findAvailable(projectId, assetId).orElseThrow(this::assetNotFound)));
        }
        return readyFile(asset);
    }

    /** Local consumers can check a frame retrieved through the authorized private-file path. */
    public void requireStaticImageEncoding(AssetFile file) {
        if (file.asset().mediaKind() != Asset.MediaKind.IMAGE)
            throw assetNotFound();
        LocalAssetStorage.requireStaticImageEncoding(file.path(), file.asset().contentType());
    }

    private AssetFile readyFile(Asset asset) {
        Path path = checkedReadyFile(asset.objectKey(), asset.byteSize());
        return new AssetFile(asset, path);
    }

    /** READY metadata is the database truth; creating an input reference never performs network I/O. */
    public Asset metadata(UUID ownerId, UUID projectId, UUID assetId) {
        projects.get(ownerId, projectId);
        return assets.findAvailable(projectId, assetId).orElseThrow(this::assetNotFound);
    }

    /** Read exact measured durations for editing without touching local or remote media bytes. */
    public Map<UUID, Integer> durations(UUID ownerId, UUID projectId, Set<UUID> ids) {
        if (ids.isEmpty())
            return Map.of();
        projects.get(ownerId, projectId);
        var selected = assets.availableById(projectId, ids);
        if (selected.size() != ids.size() || selected.stream()
                .anyMatch(asset -> asset.durationMs() == null || asset.durationMs() < 1))
            throw assetNotFound();
        return selected.stream().collect(Collectors.toUnmodifiableMap(Asset::id, Asset::durationMs));
    }

    private ApiProblemException assetNotFound() {
        return new ApiProblemException(HttpStatus.NOT_FOUND, "ASSET_NOT_FOUND",
                ApiMessage.of("api.asset-service.material-does-not-exist"),
                ApiMessage.of("api.asset-service.the-assets-in-this-project-were-not-found"), false);
    }

    /** Authorize before accessing storage; metadata/HEAD never materialize a remote video. */
    public AssetContent content(UUID ownerId, UUID projectId, UUID assetId, boolean thumbnail) {
        Asset asset = metadata(ownerId, projectId, assetId);
        if (thumbnail && (asset.thumbnailKey() == null || asset.thumbnailByteSize() == null))
            throw new ApiProblemException(HttpStatus.NOT_FOUND, "ASSET_THUMBNAIL_NOT_FOUND",
                    ApiMessage.of("api.asset-service.preview-does-not-exist"),
                    ApiMessage.of("api.asset-service.there-is-no-thumbnail-available-for-this-footage"), false);
        String key = thumbnail ? asset.thumbnailKey() : asset.objectKey();
        long size = thumbnail ? asset.thumbnailByteSize() : asset.byteSize();
        String hash = thumbnail ? asset.thumbnailSha256() : asset.sha256();
        storage.verify(key, size, hash);
        return new AssetContent(asset, key, size, thumbnail ? "image/png" : asset.contentType());
    }

    /** Open only a previously authorized descriptor; the stream owns its local/remote resources. */
    public InputStream open(AssetContent content, long start, long length) throws IOException {
        return storage.open(content.objectKey(), start, length, content.size());
    }

    public record AssetContent(Asset asset, String objectKey, long size, String contentType) {
    }

    /** 向项目清单组装器返回已鉴权的素材记录，不返回磁盘路径。 */
    public List<Asset> listProjectAssets(UUID ownerId, UUID projectId) {
        projects.get(ownerId, projectId);
        return assets.listProjectAssets(projectId);
    }

    /** 产物引用媒体前确认素材已 READY、属于该项目且类型匹配。 */
    public Asset requireReadyMedia(UUID ownerId, UUID projectId, UUID assetId,
            Asset.MediaKind expectedKind) {
        Asset asset = metadata(ownerId, projectId, assetId);
        if (asset.mediaKind() != expectedKind) {
            throw new ApiProblemException(HttpStatus.BAD_REQUEST, "ARTIFACT_ASSET_KIND_INVALID",
                    ApiMessage.of("api.asset-service.material-type-mismatch"),
                    ApiMessage.of("api.asset-service.the-material-type-referenced-by-the-product-does-not-match"),
                    false);
        }
        return asset;
    }

    /** 已受理任务追加历史时仍可验证被逻辑删除项目的固定结果，不开放用户素材读取。 */
    public Asset requireReadyTaskMedia(UUID ownerId, UUID projectId, UUID assetId, Asset.MediaKind expectedKind) {
        projects.getRetainedProject(ownerId, projectId);
        Asset asset = assets.findAvailable(projectId, assetId).orElseThrow(this::assetNotFound);
        if (asset.mediaKind() != expectedKind)
            throw new ApiProblemException(HttpStatus.BAD_REQUEST,
                    "ARTIFACT_ASSET_KIND_INVALID", ApiMessage.of("api.asset-service.material-type-mismatch"),
                    ApiMessage.of("api.asset-service.the-material-type-referenced-by-the-product-does-not-match"),
                    false);
        return asset;
    }

    /** 通过存储层路径白名单解析文件，并拒绝符号链接、非普通文件或大小不符。 */
    private Path checkedReadyFile(String objectKey, long expectedSize) {
        Path path = storage.checkedPath(objectKey);
        if (!Files.isRegularFile(path, LinkOption.NOFOLLOW_LINKS)) {
            throw new IllegalStateException("READY asset file is missing");
        }
        try {
            if (Files.size(path) != expectedSize) {
                throw new IllegalStateException("READY asset file size differs from metadata");
            }
        } catch (java.io.IOException exception) {
            throw new IllegalStateException("Cannot inspect READY asset file", exception);
        }
        return path;
    }

    /** 已鉴权的原始素材元数据和服务端内部文件路径。
     * @param asset 项目内可访问的素材记录
     * @param path 已规范化并核验大小的服务端文件路径，不得直接序列化给客户端
     */
    public record AssetFile(Asset asset, Path path) {
    }

}
