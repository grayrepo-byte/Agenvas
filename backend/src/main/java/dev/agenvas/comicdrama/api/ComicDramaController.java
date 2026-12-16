package dev.agenvas.comicdrama.api;

import dev.agenvas.comicdrama.application.ComicDramaService;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Chapter;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Document;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Revision;
import dev.agenvas.identity.application.AdminPrincipal;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.PositiveOrZero;
import java.util.List;
import java.util.UUID;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/drama-studio/{projectId}")
public class ComicDramaController {
    private final ComicDramaService workbenches;

    public ComicDramaController(ComicDramaService workbenches) {
        this.workbenches = workbenches;
    }

    @GetMapping
    public ComicDramaWorkspace get(@AuthenticationPrincipal AdminPrincipal principal, @PathVariable UUID projectId) {
        return workbenches.get(principal.userId(), projectId);
    }

    @PutMapping
    public ComicDramaWorkspace put(@AuthenticationPrincipal AdminPrincipal principal, @PathVariable UUID projectId,
            @Valid @RequestBody SaveRequest request) {
        return workbenches.save(principal.userId(), projectId, request.expectedVersion(), request.document());
    }

    @GetMapping("/revisions")
    public List<Revision> revisions(@AuthenticationPrincipal AdminPrincipal principal, @PathVariable UUID projectId,
            @RequestParam(required = false) Long beforeVersion, @RequestParam(defaultValue = "20") int limit) {
        return workbenches.revisions(principal.userId(), projectId, beforeVersion, limit);
    }

    @GetMapping("/revisions/{version}")
    public ComicDramaWorkspace revision(@AuthenticationPrincipal AdminPrincipal principal, @PathVariable UUID projectId,
            @PathVariable long version) {
        return workbenches.revision(principal.userId(), projectId, version);
    }

    @GetMapping("/chapters/{chapterId}/revisions/{version}")
    public Chapter chapter(@AuthenticationPrincipal AdminPrincipal principal, @PathVariable UUID projectId,
            @PathVariable UUID chapterId, @PathVariable long version) {
        return workbenches.chapterRevision(principal.userId(), projectId, chapterId, version);
    }

    public record SaveRequest(@NotNull @PositiveOrZero Long expectedVersion, @NotNull Document document) {
    }
}
