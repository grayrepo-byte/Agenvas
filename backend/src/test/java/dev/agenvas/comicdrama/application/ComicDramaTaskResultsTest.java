package dev.agenvas.comicdrama.application;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import dev.agenvas.artifact.application.ArtifactService;
import dev.agenvas.artifact.domain.Artifact;
import dev.agenvas.artifact.domain.ArtifactVersion;
import dev.agenvas.task.application.TaskOutputReadAccessService;
import dev.agenvas.task.domain.Task;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.node.ObjectNode;

class ComicDramaTaskResultsTest {
    private final ObjectMapper mapper = new ObjectMapper();
    private final UUID owner = UUID.randomUUID();
    private final UUID project = UUID.randomUUID();
    private final UUID taskId = UUID.randomUUID();
    private final TaskOutputReadAccessService outputs = mock(TaskOutputReadAccessService.class);
    private final ArtifactService artifacts = mock(ArtifactService.class);
    private final ComicDramaTaskResults service = new ComicDramaTaskResults(outputs, artifacts);

    @Test
    void exposesLateAndAdditionalVersionsWithoutChangingTaskStatusOrTreatingCompanionAudioAsVideo() {
        var first = version(Artifact.Kind.VIDEO);
        var extra = version(Artifact.Kind.VIDEO);
        var companion = version(Artifact.Kind.AUDIO);
        var late = result(first);
        late.putArray("additionalResults").add(result(extra)).add(result(companion));
        when(outputs.lateArchivedOutputs(owner, project, taskId)).thenReturn(List.of(late));
        var task = task(Task.Status.CANCELED, null);

        assertThat(service.read(owner, project, task)).containsExactly(expected(first, true), expected(extra, true));
        assertThat(task.status()).isEqualTo(Task.Status.CANCELED);
    }

    @Test
    void deduplicatesRepeatedArchiveVersionsAndKeepsTheirFirstProvenance() {
        var primary = version(Artifact.Kind.VIDEO);
        var variant = version(Artifact.Kind.VIDEO);
        var late = result(primary);
        late.putArray("additionalResults").add(result(variant));
        when(outputs.lateArchivedOutputs(owner, project, taskId)).thenReturn(List.of(late));

        assertThat(service.read(owner, project, task(Task.Status.SUCCEEDED, result(primary))))
                .containsExactly(expected(primary, false), expected(variant, true));
    }

    private Task task(Task.Status status, ObjectNode output) {
        return new Task(taskId, project, null, "comic-drama", Task.Kind.VIDEO_GENERATION, status, false,
                mapper.createObjectNode(), "", output, null, 1, null, null, null, 1, 1, null,
                Instant.EPOCH, Instant.EPOCH, Instant.EPOCH);
    }

    private ArtifactVersion version(Artifact.Kind kind) {
        UUID artifact = UUID.randomUUID(), version = UUID.randomUUID(), asset = UUID.randomUUID();
        var value = new ArtifactVersion(version, project, artifact, 1, 1, null, null,
                mapper.createObjectNode().put("assetId", asset.toString()).put("sourceTaskId", taskId.toString()),
                List.of(), ArtifactVersion.CreatedByKind.TASK, null, Instant.EPOCH);
        when(artifacts.get(owner, project, artifact)).thenReturn(new ArtifactService.ArtifactView(
                new Artifact(artifact, project, kind, "Output", version, null, 1, Instant.EPOCH, Instant.EPOCH),
                value));
        when(artifacts.requireVersion(owner, project, artifact, version)).thenReturn(value);
        return value;
    }

    private ObjectNode result(ArtifactVersion version) {
        return mapper.createObjectNode().put("artifactId", version.artifactId().toString())
                .put("artifactVersionId", version.id().toString());
    }

    private static ComicDramaTaskResults.Result expected(ArtifactVersion version, boolean late) {
        return new ComicDramaTaskResults.Result(version.id(),
                UUID.fromString(version.content().path("assetId").asText()), late);
    }
}
