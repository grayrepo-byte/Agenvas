package dev.agenvas.provider.application;

import dev.agenvas.artifact.application.ArtifactService;
import dev.agenvas.artifact.domain.Artifact;
import dev.agenvas.asset.application.AssetService;
import dev.agenvas.asset.domain.Asset;
import dev.agenvas.asset.infrastructure.MediaToolRunner;
import dev.agenvas.provider.domain.AttemptContext;
import dev.agenvas.provider.domain.Submission;
import dev.agenvas.task.application.TaskService;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.CancellationException;
import org.springframework.stereotype.Component;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

/** Resolves frozen project inputs, renders outside transactions, and archives one immutable result. */
@Component
public class LocalVideoCompositionProcessor {
    private final VideoCompositionLimits limits;
    private final java.util.concurrent.Semaphore renders = new java.util.concurrent.Semaphore(1, true);
    private final ArtifactService artifacts;
    private final AssetService assets;
    private final LocalVideoCompositionRenderer renderer;
    private final TaskService tasks;
    private final ObjectMapper mapper;

    public LocalVideoCompositionProcessor(ArtifactService artifacts, AssetService assets,
            LocalVideoCompositionRenderer renderer, TaskService tasks, ObjectMapper mapper,
            VideoCompositionLimits limits) {
        this.artifacts = artifacts;
        this.assets = assets;
        this.renderer = renderer;
        this.tasks = tasks;
        this.mapper = mapper;
        this.limits = limits;
    }

    String preflight(AttemptContext context) {
        try {
            resolve(context);
            return null;
        } catch (RuntimeException invalid) {
            return "VIDEO_COMPOSITION_INVALID";
        }
    }

    Submission submit(AttemptContext context) {
        boolean acquired = false;
        try {
            long deadline = System.nanoTime() + limits.timeout().toNanos();
            while (!(acquired = renders.tryAcquire(1, java.util.concurrent.TimeUnit.SECONDS))) {
                if (tasks.get(context.ownerId(), context.lease().projectId(), context.lease().id()).cancelRequested())
                    throw new CancellationException();
                tasks.heartbeat(context.lease().id(), context.lease().leaseOwner(), context.lease().leaseEpoch());
                if (System.nanoTime() >= deadline)
                    return new Submission.Rejected("LOCAL_VIDEO_COMPOSITION_TIMEOUT");
            }
            var sources = resolve(context);
            try (var workspace = PrivateMediaWorkspace.create(scratchRoot(), "agenvas-video-composition-")) {
                Path scratch = workspace.path();
                var rendered = renderer.render(context.lease().input().path("videoComposition"), sources, scratch,
                        () -> tasks.get(context.ownerId(), context.lease().projectId(), context.lease().id())
                                .cancelRequested(),
                        () -> {
                            if (System.nanoTime() >= deadline)
                                throw new MediaToolRunner.MediaToolException("Composition timed out", false, null);
                            tasks.heartbeat(context.lease().id(), context.lease().leaseOwner(),
                                    context.lease().leaseEpoch());
                        });
                if (tasks.get(context.ownerId(), context.lease().projectId(), context.lease().id()).cancelRequested())
                    throw new CancellationException();
                var asset = assets.archiveTaskVideo(context.ownerId(), context.lease().projectId(),
                        context.lease().id(),
                        () -> {
                            try {
                                return Files.newInputStream(rendered.path());
                            } catch (IOException failure) {
                                throw new IllegalStateException("Cannot read composition output", failure);
                            }
                        });
                var content = MediaResult.content(mapper, context.lease(), asset.id(),
                        context.lease().input().path("videoComposition").path("title").asText());
                content.withObject("parameters").put("local", true).put("operation", "VIDEO_COMPOSITION")
                        .set("videoComposition", rendered.schedule());
                return new Submission.CompletedArtifact(content);
            }
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
            return new Submission.Rejected("LOCAL_VIDEO_COMPOSITION_CANCELED");
        } catch (VideoCompositionPlanner.DoesNotFit overflow) {
            return new Submission.Rejected("VIDEO_COMPOSITION_AUDIO_OVERFLOW");
        } catch (LocalVideoCompositionRenderer.OriginalAudioMissing missing) {
            return new Submission.Rejected(LocalVideoCompositionRenderer.OriginalAudioMissing.CODE, null,
                    missing.silentClips);
        } catch (CancellationException canceled) {
            return new Submission.Rejected("LOCAL_VIDEO_COMPOSITION_CANCELED");
        } catch (MediaToolRunner.MediaToolException failure) {
            return new Submission.Rejected(failure.getMessage().contains("timed out")
                    ? "LOCAL_VIDEO_COMPOSITION_TIMEOUT"
                    : "LOCAL_VIDEO_COMPOSITION_FAILED");
        } catch (IllegalArgumentException invalid) {
            return new Submission.Rejected("VIDEO_COMPOSITION_AUDIO_SILENT".equals(invalid.getMessage())
                    ? "VIDEO_COMPOSITION_AUDIO_SILENT"
                    : "VIDEO_COMPOSITION_INVALID");
        } catch (IOException | RuntimeException failure) {
            return new Submission.Rejected("LOCAL_VIDEO_COMPOSITION_FAILED");
        } finally {
            if (acquired)
                renders.release();
        }
    }

    private final java.util.concurrent.Semaphore previews = new java.util.concurrent.Semaphore(2);

    /** Authorizes pinned sources exactly as export does, but only returns timing, never paths or media bytes. */
    public JsonNode preview(UUID owner, UUID project, JsonNode composition, JsonNode mediaInput) {
        if (!previews.tryAcquire())
            throw previewProblem(org.springframework.http.HttpStatus.TOO_MANY_REQUESTS,
                    "VIDEO_PREVIEW_BUSY", "api.video-preview.busy");
        try {
            var sources = resolve(owner, project, composition, mediaInput);
            try (var workspace = PrivateMediaWorkspace.create(scratchRoot(), "agenvas-video-preview-")) {
                Path scratch = workspace.path();
                return renderer.preview(composition, sources, scratch);
            }
        } catch (VideoCompositionPlanner.DoesNotFit overflow) {
            throw previewProblem(org.springframework.http.HttpStatus.UNPROCESSABLE_CONTENT,
                    "VIDEO_COMPOSITION_AUDIO_OVERFLOW", "api.video-preview.overflow");
        } catch (LocalVideoCompositionRenderer.OriginalAudioMissing missing) {
            throw previewProblem(org.springframework.http.HttpStatus.UNPROCESSABLE_CONTENT,
                    LocalVideoCompositionRenderer.OriginalAudioMissing.CODE,
                    "api.video-preview.original-audio-missing");
        } catch (IllegalArgumentException invalid) {
            throw previewProblem(org.springframework.http.HttpStatus.BAD_REQUEST, "VIDEO_COMPOSITION_INVALID",
                    "api.video-composition.invalid");
        } catch (IOException | MediaToolRunner.MediaToolException failure) {
            throw previewProblem(org.springframework.http.HttpStatus.SERVICE_UNAVAILABLE, "VIDEO_PREVIEW_FAILED",
                    "api.video-preview.failed");
        } finally {
            previews.release();
        }
    }
    private static dev.agenvas.shared.error.ApiProblemException previewProblem(
            org.springframework.http.HttpStatus status, String code, String message) {
        var text = dev.agenvas.shared.i18n.ApiMessage.of(message);
        return new dev.agenvas.shared.error.ApiProblemException(status, code, text, text, false);
    }

    private Map<UUID, LocalVideoCompositionRenderer.Source> resolve(AttemptContext context) {
        return resolve(context.ownerId(), context.lease().projectId(), context.lease().input().path("videoComposition"),
                context.lease().input().path("mediaInput"));
    }

    private Map<UUID, LocalVideoCompositionRenderer.Source> resolve(UUID owner, UUID project, JsonNode composition,
            JsonNode mediaInput) {
        if (!composition.isObject() || !composition.path("shots").isArray() || composition.path("shots").isEmpty()
                || composition.path("shots").size() > limits.maxShots()
                || composition.has("burnCaptions") && !composition.path("burnCaptions").isBoolean()
                || !Set.of("MUTE", "BACKGROUND", "KEEP").contains(composition.path("originalAudioMode").asText()))
            throw new IllegalArgumentException("Invalid frozen composition");
        Map<UUID, Artifact.Kind> required = new HashMap<>();
        int lineCount = 0;
        int captionCount = composition.path("subtitles").size();
        long totalFrames = 0;
        for (JsonNode shot : composition.path("shots")) {
            boolean still = shot.has("imageVersionId");
            if (still == shot.has("videoVersionId"))
                throw new IllegalArgumentException("Invalid composition picture source");
            UUID picture = UUID.fromString(shot.path(still ? "imageVersionId" : "videoVersionId").asText());
            requireKind(required, picture, still ? Artifact.Kind.IMAGE : Artifact.Kind.VIDEO);
            int duration = integer(shot, "durationMs", 1, 600_000);
            int start = integer(shot, "sourceStartMs", 0, 599_999);
            double speed = shot.path("speed").asDouble(1);
            if (!Double.isFinite(speed) || speed < 0.5 || speed > 2 || still && (speed != 1 || start != 0))
                throw new IllegalArgumentException("Invalid shot speed");
            var keepAudio = shot.path("keepAudio");
            if (shot.has("keepAudio") && (!keepAudio.isBoolean() || still && keepAudio.booleanValue()))
                throw new IllegalArgumentException("Invalid shot audio mode");
            if (shot.has("allowDialogueCarry") && !shot.path("allowDialogueCarry").isBoolean())
                throw new IllegalArgumentException("Invalid dialogue carry control");
            var needsOriginal = shot.path("requireOriginalAudio");
            if (shot.has("requireOriginalAudio") && (!needsOriginal.isBoolean()
                    || needsOriginal.booleanValue() && !keepAudio.asBoolean(false)))
                throw new IllegalArgumentException("Invalid original audio requirement");
            int frames = (int) Math.floor(duration * (double) VideoCompositionPlanner.FPS / (1000 * speed));
            if (frames < 1)
                throw new IllegalArgumentException("Invalid output shot length");
            int outputDuration = frames * 1000 / VideoCompositionPlanner.FPS;
            int fade = shot.has("fadeMs") ? integer(shot, "fadeMs", 0, 500) : 0;
            if (fade * 2 > outputDuration)
                throw new IllegalArgumentException("Invalid shot fade");
            totalFrames += frames;
            if (!shot.path("lines").isArray())
                throw new IllegalArgumentException("Invalid frozen dialogue list");
            for (JsonNode line : shot.path("lines")) {
                lineCount++;
                requireKind(required, UUID.fromString(line.path("audioVersionId").asText()), Artifact.Kind.AUDIO);
                if (line.hasNonNull("startMs"))
                    integer(line, "startMs", 0, outputDuration - 1);
                if (line.has("captionText")) {
                    var text = line.path("captionText");
                    if (!text.isTextual() || text.asText().isBlank() || text.asText().length() > 500)
                        throw new IllegalArgumentException("Invalid dialogue caption");
                    captionCount++;
                }
            }
        }
        if (lineCount > limits.maxLines() || totalFrames > limits.maxFrames() || captionCount > limits.maxSubtitles())
            throw new IllegalArgumentException("Composition bounds exceeded");
        JsonNode music = composition.path("music");
        if (music.isObject())
            requireKind(required, UUID.fromString(music.path("audioVersionId").asText()), Artifact.Kind.AUDIO);
        Map<UUID, LocalVideoCompositionRenderer.Source> resolved = new HashMap<>();
        Set<UUID> assetIds = new HashSet<>();
        long bytes = 0;
        for (var entry : required.entrySet()) {
            UUID id = entry.getKey();
            Artifact.Kind kind = entry.getValue();
            var version = artifacts.requireMediaVersionForTask(owner, project, id, kind);
            String group = switch (kind) {
                case IMAGE -> "images";
                case VIDEO -> "videos";
                case AUDIO -> "audios";
                case TEXT -> throw new IllegalArgumentException("Invalid composition source kind");
            };
            long matching = mediaInput.path(group).valueStream()
                    .filter(reference -> id.toString().equals(reference.path("versionId").asText())
                            && version.artifactId().toString().equals(reference.path("artifactId").asText()))
                    .count();
            if (matching != 1)
                throw new IllegalArgumentException("Composition input was not pinned");
            var file = assets.get(owner, project, UUID.fromString(version.content().path("assetId").asText()));
            Asset asset = file.asset();
            boolean still = kind == Artifact.Kind.IMAGE;
            if (!asset.mediaKind().name().equals(kind.name()) || asset.byteSize() < 1 || (still
                    ? !supportsStillImage(asset)
                    : asset.durationMs() == null || asset.durationMs() < 1
                            || asset.durationMs() > VideoCompositionLimits.SOURCE_DURATION_MS))
                throw new IllegalArgumentException("Invalid composition source");
            if (assetIds.add(asset.id()))
                bytes = Math.addExact(bytes, asset.byteSize());
            if (bytes > limits.maxSourceBytes())
                throw new IllegalArgumentException("Composition source byte bound exceeded");
            if (still)
                assets.requireStaticImageEncoding(file);
            resolved.put(id, still
                    ? new LocalVideoCompositionRenderer.Source(file.path(), 0,
                            LocalVideoCompositionRenderer.stillDecoder(asset.contentType()))
                    : new LocalVideoCompositionRenderer.Source(file.path(), asset.durationMs()));
        }
        for (JsonNode shot : composition.path("shots")) {
            if (shot.has("imageVersionId"))
                continue;
            var source = resolved.get(UUID.fromString(shot.path("videoVersionId").asText()));
            if ((long) shot.path("sourceStartMs").asInt() + shot.path("durationMs").asInt() > source.durationMs())
                throw new IllegalArgumentException("Composition source range exceeded");
        }
        if (music.isObject()) {
            var source = resolved.get(UUID.fromString(music.path("audioVersionId").asText()));
            int start = music.has("sourceStartMs") ? integer(music, "sourceStartMs", 0, 599_999) : 0;
            double volume = music.path("volume").asDouble(0.2);
            if (start >= source.durationMs() || !Double.isFinite(volume) || volume < 0 || volume > 1)
                throw new IllegalArgumentException("Invalid music input");
        }
        return Map.copyOf(resolved);
    }

    /** The composition accepts decoded stills from the private image archive. */
    public static boolean supportsStillImage(Asset asset) {
        return asset.mediaKind() == Asset.MediaKind.IMAGE && asset.width() != null && asset.width() > 0
                && asset.height() != null && asset.height() > 0
                && LocalVideoCompositionRenderer.stillDecoder(asset.contentType()) != null;
    }
    private Path scratchRoot() throws IOException {
        Files.createDirectories(limits.scratchRoot());
        return limits.scratchRoot();
    }

    private static void requireKind(Map<UUID, Artifact.Kind> required, UUID id, Artifact.Kind kind) {
        Artifact.Kind previous = required.putIfAbsent(id, kind);
        if (previous != null && previous != kind)
            throw new IllegalArgumentException("Composition source kind mismatch");
    }
    private static int integer(JsonNode object, String field, int minimum, int maximum) {
        JsonNode value = object.path(field);
        if (!value.isIntegralNumber() || !value.canConvertToInt() || value.intValue() < minimum
                || value.intValue() > maximum)
            throw new IllegalArgumentException("Invalid composition timing");
        return value.intValue();
    }
}
