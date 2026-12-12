package dev.agenvas.comicdrama.application;

import dev.agenvas.artifact.application.ArtifactService;
import dev.agenvas.artifact.domain.Artifact;
import dev.agenvas.task.application.ArchivedTaskResults;
import dev.agenvas.task.application.TaskOutputReadAccessService;
import dev.agenvas.task.domain.Task;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.databind.JsonNode;

/** Projects only immutable, authorized results from the Task owning a workbench operation. */
@Service
public class ComicDramaTaskResults {
    public record Result(UUID versionId, UUID assetId, boolean late) {
    }

    private final TaskOutputReadAccessService outputs;
    private final ArtifactService artifacts;

    public ComicDramaTaskResults(TaskOutputReadAccessService outputs, ArtifactService artifacts) {
        this.outputs = outputs;
        this.artifacts = artifacts;
    }

    @Transactional(readOnly = true)
    public List<Result> read(UUID owner, UUID project, Task task) {
        if (!project.equals(task.projectId()))
            throw new IllegalArgumentException("Comic media result is in a different project");
        Artifact.Kind kind = switch (task.kind()) {
            case IMAGE_GENERATION -> Artifact.Kind.IMAGE;
            case VIDEO_GENERATION -> Artifact.Kind.VIDEO;
            case AUDIO_GENERATION -> Artifact.Kind.AUDIO;
            default -> throw new IllegalArgumentException("Expected a comic media task");
        };
        var results = new LinkedHashMap<UUID, Result>();
        append(owner, project, task.id(), kind, task.output(), false, results);
        for (JsonNode output : outputs.lateArchivedOutputs(owner, project, task.id()))
            append(owner, project, task.id(), kind, output, true, results);
        return List.copyOf(results.values());
    }

    private void append(UUID owner, UUID project, UUID taskId, Artifact.Kind kind, JsonNode output, boolean late,
            Map<UUID, Result> results) {
        var archive = ArchivedTaskResults.read(output);
        add(owner, project, taskId, kind, archive.primary(), late, results);
        for (var identity : archive.additional())
            add(owner, project, taskId, kind, identity, late, results);
    }

    private void add(UUID owner, UUID project, UUID taskId, Artifact.Kind kind, ArchivedTaskResults.Identity identity,
            boolean late, Map<UUID, Result> results) {
        if (identity == null || identity.artifactId() == null || identity.artifactVersionId() == null
                || identity.kind() != null && !kind.name().equals(identity.kind()))
            return;
        UUID versionId = UUID.fromString(identity.artifactVersionId());
        if (results.containsKey(versionId))
            return;
        UUID artifactId = UUID.fromString(identity.artifactId());
        // Ordinary multi-output archives may omit kind even for companion outputs of a different media type.
        if (artifacts.get(owner, project, artifactId).artifact().kind() != kind)
            return;
        var version = artifacts.requireVersion(owner, project, artifactId, versionId);
        if (!taskId.toString().equals(version.content().path("sourceTaskId").asText()))
            throw new IllegalStateException("Comic media result provenance does not match its task");
        UUID assetId = UUID.fromString(version.content().path("assetId").asText());
        results.put(versionId, new Result(versionId, assetId, late));
    }
}
