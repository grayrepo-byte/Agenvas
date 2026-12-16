package dev.agenvas.artifact.application;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoMoreInteractions;
import static org.mockito.Mockito.when;

import dev.agenvas.artifact.domain.Artifact;
import dev.agenvas.shared.error.ApiProblemException;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.ObjectMapper;

class ResourceCatalogServiceTest {
    private final ArtifactRepository repository = mock(ArtifactRepository.class);
    private final dev.agenvas.project.application.ProjectService projects = mock(
            dev.agenvas.project.application.ProjectService.class);
    private final ResourceCatalogService service = new ResourceCatalogService(repository, projects);
    private final UUID owner = UUID.randomUUID();

    @Test
    void pagesFromTheLastReturnedResultWithoutLosingTimestampPrecision() {
        Instant createdAt = Instant.parse("2026-10-04T00:00:00.123456Z");
        var first = result(createdAt);
        var extra = result(createdAt);
        when(repository.listResources(eq(owner), isNull(), eq(Artifact.Kind.IMAGE), eq("Example"), isNull(), isNull(),
                eq(2), isNull()))
                .thenReturn(List.of(first, extra));
        var page = service.list(owner, Artifact.Kind.IMAGE, " Example ", null, 1);
        assertThat(page.items()).containsExactly(first);
        when(repository.listResources(eq(owner), isNull(), any(), any(), eq(createdAt), eq(first.versionId()),
                anyInt(), isNull()))
                .thenReturn(List.of(extra));
        var lastPage = service.list(owner, Artifact.Kind.IMAGE, "Example", page.nextCursor(), 1);
        assertThat(lastPage.items()).containsExactly(extra);
        assertThat(lastPage.nextCursor()).isNull();
        verify(repository).listResources(owner, null, Artifact.Kind.IMAGE, "Example", createdAt, first.versionId(), 2,
                null);
    }

    @Test
    void rejectsCorruptCursorsAndOutOfRangeLimitsWithAStableProblemCode() {
        String invalidTimestamp = Base64.getUrlEncoder().encodeToString(
                ("invalid|" + UUID.randomUUID()).getBytes(StandardCharsets.UTF_8));
        for (String cursor : List.of("!", invalidTimestamp, "a".repeat(ResourceCatalogService.MAX_CURSOR_LENGTH + 1))) {
            assertThatThrownBy(() -> service.list(owner, null, "", cursor, null))
                    .isInstanceOfSatisfying(ApiProblemException.class, error -> {
                        assertThat(error.code()).isEqualTo("RESOURCE_QUERY_INVALID");
                        assertThat(error.status().value()).isEqualTo(400);
                    });
        }
        for (int limit : List.of(0, ResourceCatalogService.MAX_PAGE_SIZE + 1)) {
            assertThatThrownBy(() -> service.list(owner, null, "", null, limit))
                    .isInstanceOf(ApiProblemException.class);
        }
    }

    @Test
    void rejectsTextFiltersAndAcceptsAudio() {
        assertThatThrownBy(() -> service.list(owner, Artifact.Kind.TEXT, "", null, null))
                .isInstanceOfSatisfying(ApiProblemException.class,
                        error -> assertThat(error.code()).isEqualTo("RESOURCE_QUERY_INVALID"));
        when(repository.listResources(eq(owner), isNull(), eq(Artifact.Kind.AUDIO), eq(""), isNull(), isNull(),
                anyInt(), isNull()))
                .thenReturn(List.of());
        assertThat(service.list(owner, Artifact.Kind.AUDIO, "", null, null).items()).isEmpty();
        verify(repository).listResources(owner, null, Artifact.Kind.AUDIO, "", null, null,
                ResourceCatalogService.DEFAULT_PAGE_SIZE + 1, null);
    }

    @Test
    void authorizesProjectReadsAndKeepsProjectScopeDuringPagination() {
        UUID project = UUID.randomUUID();
        when(repository.listResources(eq(owner), eq(project), eq(Artifact.Kind.TEXT), eq(""), isNull(), isNull(),
                anyInt(), isNull()))
                .thenReturn(List.of());
        assertThat(service.listProject(owner, project, Artifact.Kind.TEXT, "", null, 1, null).items()).isEmpty();
        verify(projects).get(owner, project);
        verify(repository).listResources(owner, project, Artifact.Kind.TEXT, "", null, null, 2, null);
    }

    @Test
    void restrictsVersionLookupWithoutFallingBackToAnUnfilteredCatalog() {
        var project = UUID.randomUUID();
        UUID version = UUID.randomUUID();
        var filter = java.util.Set.of(version);
        when(repository.listResources(owner, project, null, "", null, null, 101, filter))
                .thenReturn(List.of());
        assertThat(service.listProject(owner, project, null, "", null, 100, List.of(version)).items()).isEmpty();
        verify(repository).listResources(owner, project, null, "", null, null, 101, filter);
        for (var ids : List.of(List.<UUID>of(), List.of(version, version),
                java.util.Arrays.asList(version, null),
                java.util.stream.Stream.generate(UUID::randomUUID).limit(101).toList())) {
            assertThatThrownBy(() -> service.listProject(owner, project, null, "", null, 100, ids))
                    .isInstanceOfSatisfying(ApiProblemException.class,
                            error -> assertThat(error.code()).isEqualTo("RESOURCE_QUERY_INVALID"));
        }
    }

    @Test
    void resolvesOnlyMatchingProjectVersionPairsInOneRequest() {
        var a = result(Instant.now());
        var b = result(Instant.now());
        var misplaced = result(Instant.now());
        var versions = Set.of(a.versionId(), b.versionId(), misplaced.versionId());
        when(repository.listResources(owner, null, null, "", null, null, 3, versions))
                .thenReturn(List.of(b, misplaced, a));
        assertThat(service.coverThumbnails(owner, Map.of())).isEmpty();
        assertThat(service.coverThumbnails(owner, Map.of(a.projectId(), a.versionId(), b.projectId(), b.versionId(),
                UUID.randomUUID(), misplaced.versionId())))
                .containsOnlyKeys(a.projectId(), b.projectId())
                .containsEntry(a.projectId(), UUID.fromString(a.content().path("assetId").asText()))
                .containsEntry(b.projectId(), UUID.fromString(b.content().path("assetId").asText()));
        var oversized = new java.util.HashMap<UUID, UUID>();
        for (int i = 0; i <= ResourceCatalogService.MAX_PAGE_SIZE; i++)
            oversized.put(UUID.randomUUID(), UUID.randomUUID());
        assertThatThrownBy(() -> service.coverThumbnails(owner, oversized)).isInstanceOf(ApiProblemException.class);
        verify(repository).listResources(owner, null, null, "", null, null, 3, versions);
        verifyNoMoreInteractions(repository);
    }

    private ArtifactRepository.ResourceResult result(Instant createdAt) {
        return new ArtifactRepository.ResourceResult(UUID.randomUUID(), UUID.randomUUID(), UUID.randomUUID(),
                "Synthetic project", "Example", Artifact.Kind.IMAGE, 1,
                new ObjectMapper().createObjectNode().put("assetId", UUID.randomUUID().toString()), createdAt);
    }
}
