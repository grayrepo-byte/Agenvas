package dev.agenvas.comicdrama.api;

import dev.agenvas.comicdrama.application.ComicDramaOperations;
import dev.agenvas.comicdrama.application.ComicDramaOperations.Candidate;
import dev.agenvas.comicdrama.application.ComicDramaOperations.ChapterProgress;
import dev.agenvas.comicdrama.application.ComicDramaOperations.Export;
import dev.agenvas.comicdrama.application.ComicDramaOperations.Kind;
import dev.agenvas.comicdrama.application.ComicDramaOperations.MediaRequest;
import dev.agenvas.comicdrama.application.ComicDramaOperations.Operation;
import dev.agenvas.comicdrama.application.ComicDramaOperations.Proposal;
import dev.agenvas.comicdrama.application.ComicDramaOperations.QuotedMedia;
import dev.agenvas.identity.application.AdminPrincipal;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Positive;
import java.util.List;
import java.util.UUID;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/projects/{projectId}/comic-drama")
public class ComicDramaOperationsController {
    private final ComicDramaOperations operations;

    public ComicDramaOperationsController(ComicDramaOperations operations) {
        this.operations = operations;
    }

    @GetMapping("/operations")
    public List<Operation> list(@AuthenticationPrincipal AdminPrincipal principal, @PathVariable UUID projectId,
            @RequestParam(required = false) UUID episodeId, @RequestParam(required = false) Kind kind,
            @RequestParam(required = false) UUID targetId, @RequestParam(required = false) Long chapterVersion,
            @RequestParam(required = false) Integer rangeStart, @RequestParam(required = false) Integer rangeEnd,
            @RequestParam(defaultValue = "false") boolean activeOnly,
            @RequestParam(required = false) UUID beforeOperationId) {
        return operations.list(principal.userId(), projectId, episodeId, kind, targetId, chapterVersion, rangeStart,
                rangeEnd, activeOnly, beforeOperationId);
    }

    @GetMapping("/operations/{operationId}")
    public Operation get(@AuthenticationPrincipal AdminPrincipal principal, @PathVariable UUID projectId,
            @PathVariable UUID operationId) {
        return operations.get(principal.userId(), projectId, operationId);
    }

    @PostMapping("/operations/{operationId}/resume-poll")
    public Operation resumePoll(@AuthenticationPrincipal AdminPrincipal principal, @PathVariable UUID projectId,
            @PathVariable UUID operationId, @Valid @RequestBody ResumePollRequest request) {
        return operations.resumePoll(principal.userId(), projectId, operationId, request.expectedTaskVersion());
    }

    public record ResumePollRequest(@Positive long expectedTaskVersion) {
    }

    @GetMapping("/analysis-progress")
    public List<ChapterProgress> analysisProgress(@AuthenticationPrincipal AdminPrincipal principal,
            @PathVariable UUID projectId) {
        return operations.analysisProgress(principal.userId(), projectId);
    }

    @PostMapping("/proposals")
    public Operation propose(@AuthenticationPrincipal AdminPrincipal principal, @PathVariable UUID projectId,
            @RequestHeader("Idempotency-Key") UUID key, @RequestBody Proposal request) {
        return operations.propose(principal.userId(), projectId, key, request);
    }

    @GetMapping("/proposals/{operationId}")
    public Candidate candidate(@AuthenticationPrincipal AdminPrincipal principal, @PathVariable UUID projectId,
            @PathVariable UUID operationId) {
        return operations.candidate(principal.userId(), projectId, operationId);
    }

    @PostMapping("/exports")
    public Operation export(@AuthenticationPrincipal AdminPrincipal principal, @PathVariable UUID projectId,
            @RequestHeader("Idempotency-Key") UUID key, @RequestBody Export request) {
        return operations.export(principal.userId(), projectId, key, request);
    }

    @PostMapping("/media/quote")
    public QuotedMedia quote(@AuthenticationPrincipal AdminPrincipal principal, @PathVariable UUID projectId,
            @RequestBody MediaRequest request) {
        return operations.quote(principal.userId(), projectId, request);
    }

    @PostMapping("/media")
    public Operation generate(@AuthenticationPrincipal AdminPrincipal principal, @PathVariable UUID projectId,
            @RequestHeader("Idempotency-Key") UUID key, @RequestBody MediaRequest request) {
        return operations.generate(principal.userId(), projectId, key, request);
    }
}
