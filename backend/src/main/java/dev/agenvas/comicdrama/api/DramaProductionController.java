package dev.agenvas.comicdrama.api;

import dev.agenvas.comicdrama.application.DramaProduction.Control;
import dev.agenvas.comicdrama.application.DramaProduction.Create;
import dev.agenvas.comicdrama.application.DramaProduction.Page;
import dev.agenvas.comicdrama.application.DramaProduction.MediaIndex;
import dev.agenvas.comicdrama.application.DramaProduction.Quote;
import dev.agenvas.comicdrama.application.DramaProduction.QuoteRequest;
import dev.agenvas.comicdrama.application.DramaProduction.Series;
import dev.agenvas.comicdrama.application.DramaProduction.Status;
import dev.agenvas.comicdrama.application.DramaProduction.View;
import dev.agenvas.comicdrama.application.DramaProductionService;
import dev.agenvas.comicdrama.application.DramaVideoModels;
import dev.agenvas.comicdrama.application.DramaMasterService;
import dev.agenvas.comicdrama.application.DramaMasterService.Manifest;
import dev.agenvas.comicdrama.application.DramaMasterService.Request;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.nio.file.Files;
import org.springframework.http.HttpHeaders;
import java.util.List;
import dev.agenvas.identity.application.AdminPrincipal;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.PositiveOrZero;
import jakarta.validation.constraints.NotNull;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/drama-studio")
public class DramaProductionController {
    private final DramaProductionService service;

    private final DramaVideoModels models;
    private final DramaMasterService master;

    public DramaProductionController(DramaProductionService service, DramaVideoModels models,
            DramaMasterService master) {
        this.master = master;
        this.service = service;
        this.models = models;
    }

    @GetMapping("/video-models")
    public List<DramaVideoModels.Model> videoModels(@RequestParam(defaultValue = "16:9") String aspectRatio) {
        return models.catalog(aspectRatio);
    }

    @GetMapping
    public Page list(@AuthenticationPrincipal AdminPrincipal principal,
            @RequestParam(defaultValue = "false") boolean includeArchived,
            @RequestParam(required = false) String name,
            @RequestParam(required = false) Status productionStatus,
            @RequestParam(required = false) String cursor,
            @RequestParam(required = false) Integer limit) {
        return service.list(principal.userId(), includeArchived, cursor, limit, name, productionStatus);
    }

    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    public Series create(@AuthenticationPrincipal AdminPrincipal principal,
            @RequestHeader("Idempotency-Key") UUID key, @RequestBody Create request) {
        return service.create(principal.userId(), key, request);
    }

    @GetMapping("/{projectId}/info")
    public Series info(@AuthenticationPrincipal AdminPrincipal principal, @PathVariable UUID projectId) {
        return service.info(principal.userId(), projectId);
    }

    @PatchMapping("/{projectId}/info")
    public Series rename(@AuthenticationPrincipal AdminPrincipal principal, @PathVariable UUID projectId,
            @Valid @RequestBody Rename request) {
        return service.rename(principal.userId(), projectId, request.expectedVersion(), request.name());
    }

    @PostMapping("/{projectId}/archive")
    public Series archive(@AuthenticationPrincipal AdminPrincipal principal, @PathVariable UUID projectId,
            @Valid @RequestBody Archive request) {
        return service.archive(principal.userId(), projectId, request.expectedVersion());
    }

    @GetMapping("/{projectId}/master")
    public Manifest master(@AuthenticationPrincipal AdminPrincipal principal, @PathVariable UUID projectId,
            @RequestParam long expectedVersion, @RequestParam long expectedProductionVersion) {
        return master.manifest(new Request(principal.userId(), projectId, expectedVersion, expectedProductionVersion));
    }

    @GetMapping("/{projectId}/master.mp4")
    public void movie(@AuthenticationPrincipal AdminPrincipal principal, @PathVariable UUID projectId,
            @RequestParam long expectedVersion, @RequestParam long expectedProductionVersion,
            HttpServletResponse response) throws IOException {
        master.movie(new Request(principal.userId(), projectId, expectedVersion, expectedProductionVersion),
                (path, size) -> {
                    attachment(response, "video/mp4", "mp4", projectId, size);
                    Files.copy(path, response.getOutputStream());
                });
    }

    @GetMapping("/{projectId}/master.srt")
    public void subtitles(@AuthenticationPrincipal AdminPrincipal principal, @PathVariable UUID projectId,
            @RequestParam long expectedVersion, @RequestParam long expectedProductionVersion,
            HttpServletResponse response) throws IOException {
        var bytes = master
                .subtitles(new Request(principal.userId(), projectId, expectedVersion, expectedProductionVersion));
        attachment(response, "application/x-subrip;charset=UTF-8", "srt", projectId, bytes.length);
        response.getOutputStream().write(bytes);
    }

    private static void attachment(HttpServletResponse response, String contentType, String extension,
            UUID projectId, long size) {
        response.setContentType(contentType);
        response.setContentLengthLong(size);
        response.setHeader(HttpHeaders.CACHE_CONTROL, "private, no-store");
        response.setHeader(HttpHeaders.CONTENT_DISPOSITION,
                "attachment; filename=\"series-" + projectId + "." + extension + "\"");
    }

    @GetMapping("/{projectId}/production")
    public View view(@AuthenticationPrincipal AdminPrincipal principal, @PathVariable UUID projectId) {
        return service.view(principal.userId(), projectId);
    }

    @PostMapping("/{projectId}/production")
    public View command(@AuthenticationPrincipal AdminPrincipal principal, @PathVariable UUID projectId,
            @RequestHeader("Idempotency-Key") UUID key, @RequestBody Control request) {
        return service.command(principal.userId(), projectId, key, request);
    }

    @GetMapping("/{projectId}/production/media-index")
    public MediaIndex mediaIndex(@AuthenticationPrincipal AdminPrincipal principal, @PathVariable UUID projectId,
            @RequestParam long runVersion, @RequestParam(required = false) Integer settledFrom) {
        return service.mediaIndex(principal.userId(), projectId, runVersion, settledFrom);
    }

    @PostMapping("/{projectId}/production/quote")
    public Quote quote(@AuthenticationPrincipal AdminPrincipal principal, @PathVariable UUID projectId,
            @RequestBody QuoteRequest request) {
        return service.quote(principal.userId(), projectId, request);
    }

    public record Rename(@NotNull @PositiveOrZero Long expectedVersion, @NotBlank String name) {
    }

    public record Archive(@NotNull @PositiveOrZero Long expectedVersion) {
    }
}
