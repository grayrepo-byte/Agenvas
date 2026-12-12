package dev.agenvas.comicdrama.api;

import dev.agenvas.comicdrama.application.ComicDramaSampleService;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace;
import dev.agenvas.identity.application.AdminPrincipal;
import jakarta.validation.Valid;
import java.util.UUID;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/projects/{projectId}/comic-drama/sample")
public class ComicDramaSampleController {
    private final ComicDramaSampleService samples;

    public ComicDramaSampleController(ComicDramaSampleService samples) {
        this.samples = samples;
    }

    @PostMapping
    public ComicDramaWorkspace install(@AuthenticationPrincipal AdminPrincipal principal, @PathVariable UUID projectId,
            @RequestHeader("Idempotency-Key") UUID commandId,
            @Valid @RequestBody ComicDramaController.SaveRequest request) {
        return samples.install(principal.userId(), projectId, commandId, request.expectedVersion(), request.document());
    }
}
