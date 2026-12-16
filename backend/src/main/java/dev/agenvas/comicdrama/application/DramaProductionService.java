package dev.agenvas.comicdrama.application;

import static dev.agenvas.comicdrama.application.ComicDramaOperations.conflict;
import static dev.agenvas.comicdrama.application.ComicDramaValidation.invalid;

import dev.agenvas.artifact.application.ResourceCatalogService;
import dev.agenvas.comicdrama.application.DramaProduction.Action;
import dev.agenvas.comicdrama.application.DramaProduction.Checkpoint;
import dev.agenvas.comicdrama.application.DramaProduction.Control;
import dev.agenvas.comicdrama.application.DramaProduction.Create;
import dev.agenvas.comicdrama.application.DramaProduction.Mode;
import dev.agenvas.comicdrama.application.DramaProduction.Page;
import dev.agenvas.comicdrama.application.DramaProduction.Quote;
import dev.agenvas.comicdrama.application.DramaProduction.QuoteRequest;
import dev.agenvas.comicdrama.application.DramaProduction.Series;
import dev.agenvas.comicdrama.application.DramaProduction.Stage;
import dev.agenvas.comicdrama.application.DramaProduction.State;
import dev.agenvas.comicdrama.application.DramaProduction.Status;
import dev.agenvas.comicdrama.application.DramaProduction.View;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace;
import dev.agenvas.comicdrama.infrastructure.JooqDramaProductionRepository;
import dev.agenvas.comicdrama.infrastructure.JooqDramaProductionRepository.Summary;
import dev.agenvas.event.application.ProjectEventService;
import dev.agenvas.project.application.ProjectService;
import dev.agenvas.project.domain.Project;
import dev.agenvas.shared.crypto.Sha256;
import dev.agenvas.shared.error.ApiProblemException;
import dev.agenvas.shared.i18n.ApiMessage;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.stream.Stream;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.databind.ObjectMapper;

/** Owns the series catalogue, user controls and the only path granting permission for an automatic media batch. */
@Service
public class DramaProductionService {
    private final JooqDramaProductionRepository repository;
    private final ProjectService projects;
    private final ComicDramaService workbenches;
    private final ProjectEventService events;
    private final ResourceCatalogService resources;
    private final DramaMediaBatch media;
    private final ObjectMapper mapper;

    public DramaProductionService(JooqDramaProductionRepository repository, ProjectService projects,
            ComicDramaService workbenches, ProjectEventService events, ResourceCatalogService resources,
            DramaMediaBatch media, ObjectMapper mapper) {
        this.repository = repository;
        this.projects = projects;
        this.workbenches = workbenches;
        this.events = events;
        this.resources = resources;
        this.media = media;
        this.mapper = mapper;
    }

    @Transactional
    public Series create(UUID owner, UUID key, Create request) {
        if (key == null || request.settings() == null)
            throw invalid("settings");
        request.settings().validate();
        String hash = fingerprint(request);
        var previous = repository.creation(owner, key);
        if (previous.isPresent()) {
            if (!previous.get().hash().equals(hash))
                throw conflict("IDEMPOTENCY_CONFLICT");
            return info(owner, previous.get().projectId());
        }
        var project = projects.createComicDrama(owner, request.name(), request.settings().projectRatio());
        var snapshot = request.document() == null
                ? ComicDramaWorkspace.empty()
                : workbenches.save(owner, project.id(), 0, request.document());
        Stage stage = Stage.STORY;
        Status status = Status.IDLE;
        if (request.start()) {
            var doc = snapshot.document();
            if (!doc.episodes().isEmpty()) {
                boolean scripted = doc.episodes().stream().allMatch(ep -> !ep.scenes().isEmpty());
                stage = scripted ? Stage.SCRIPT : Stage.OUTLINE;
                status = Status.REVIEW;
                if (request.settings().mode() == Mode.CONTINUOUS) {
                    stage = stage.next();
                    status = Status.RUNNING;
                }
            } else if (doc.chapters().stream().anyMatch(chapter -> !chapter.text().isBlank())) {
                stage = Stage.OUTLINE;
                status = Status.RUNNING;
            } else {
                throw invalid("story");
            }
        }
        repository.insert(owner, project.id(), key, hash, status,
                State.begin(stage, request.settings(), snapshot.version(), false));
        return info(owner, project.id());
    }

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public Page list(UUID owner, boolean includeArchived, String cursor, Integer limit, String name,
            Status productionStatus) {
        var candidates = productionStatus == null ? null : repository.matchingProjects(owner, productionStatus);
        var page = projects.listComicDrama(owner, includeArchived, cursor, limit, name, candidates);
        var summaries = repository.summaries(owner, page.items().stream().map(Project::id).toList());
        var covers = covers(owner, summaries);
        return new Page(page.items().stream().map(project -> series(project, summaries.get(project.id()),
                covers.get(project.id()))).toList(), page.nextCursor());
    }

    @Transactional(readOnly = true)
    public Series info(UUID owner, UUID id) {
        var project = projects.requireComicDramaProject(owner, id);
        var summaries = repository.summaries(owner, List.of(id));
        return series(project, summaries.get(id), covers(owner, summaries).get(id));
    }

    private Map<UUID, UUID> covers(UUID owner, Map<UUID, Summary> summaries) {
        var versions = new HashMap<UUID, UUID>();
        summaries.forEach((id, summary) -> {
            if (summary.coverVersionId() != null)
                versions.put(id, summary.coverVersionId());
        });
        return resources.coverThumbnails(owner, versions);
    }

    private Series series(Project project, Summary summary, UUID cover) {
        if (summary == null)
            throw notFound();
        var updated = Stream.of(project.updatedAt(), summary.updatedAt(), summary.checkpoint().updatedAt())
                .max(java.time.Instant::compareTo).orElseThrow();
        return new Series(project.id(), project.name(), project.status(), project.version(), project.eventSeq(),
                project.createdAt(), updated, summary.episodes(), summary.shots(), cover, summary.sample(),
                summary.checkpoint().view());
    }

    @Transactional
    public Series rename(UUID owner, UUID id, long expectedVersion, String name) {
        projects.renameComicDrama(owner, id, expectedVersion, name);
        return info(owner, id);
    }

    @Transactional
    public Series archive(UUID owner, UUID id, long expectedVersion) {
        var current = require(owner, id, true);
        if (current.status() == Status.RUNNING)
            throw conflict("COMIC_DRAMA_PRODUCTION_ACTIVE");
        projects.archiveComicDrama(owner, id, expectedVersion);
        return info(owner, id);
    }

    @Transactional(readOnly = true)
    public View view(UUID owner, UUID project) {
        return require(owner, project, false).view();
    }

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public DramaProduction.MediaIndex mediaIndex(UUID owner, UUID project, long runVersion, Integer settledFrom) {
        return media.mediaIndex(require(owner, project, false), runVersion, settledFrom);
    }

    @Transactional
    public Quote quote(UUID owner, UUID project, QuoteRequest request) {
        var current = require(owner, project, true);
        verify(current, request.expectedProductionVersion());
        requireApproval(current);
        projects.requireActiveProject(owner, project);
        var snapshot = requireVersion(owner, project, request.expectedVersion());
        return media.price(current, snapshot, request);
    }

    @Transactional
    public View command(UUID owner, UUID project, UUID key, Control request) {
        if (key == null || request.action() == null)
            throw invalid("action");
        if (request.trialTake() != null && (request.action() != Action.APPROVE || request.lookSources() != null))
            throw invalid("trialTake");
        if (request.initialMusicVersionId() != null && (request.action() != Action.APPROVE
                || request.lookSources() != null || request.trialTake() != null))
            throw invalid("initialMusicVersionId");
        var current = require(owner, project, true);
        String hash = fingerprint(request);
        if (key.equals(current.lastCommand())) {
            if (!hash.equals(current.lastCommandHash()))
                throw conflict("IDEMPOTENCY_CONFLICT");
            return current.view();
        }
        projects.requireActiveProject(owner, project);
        var before = current.state();
        if ((request.action() == Action.NEXT || request.action() == Action.REWRITE)
                && request.settings() != null
                && !before.settings().aspectRatio().equals(request.settings().aspectRatio()))
            throw invalid("settings.aspectRatio");
        if (request.action() == Action.PAUSE) {
            // Pause only stops further admissions. Worker progress within the same run is harmless,
            // but a delayed click from a different run must never pause a fresh approval or resume.
            if (current.status() != Status.RUNNING || request.expectedProductionVersion() > current.version()
                    || request.expectedProductionVersion() < Math.max(1, before.runVersion()))
                throw conflict("COMIC_DRAMA_PRODUCTION_CONFLICT");
            return change(current, Status.PAUSED, before, key, hash).view();
        }
        verify(current, request.expectedProductionVersion());
        var snapshot = requireVersion(owner, project, request.expectedVersion());
        if (request.action() != Action.REWRITE && request.rewrite() != null)
            throw invalid("rewrite");
        if (request.action() != Action.APPROVE && request.lookSources() != null)
            throw invalid("lookSources");
        State next = switch (request.action()) {
            case NEXT -> {
                if (current.status() == Status.RUNNING)
                    throw conflict("COMIC_DRAMA_PRODUCTION_ACTIVE");
                if (request.stage() == null || request.stage() == Stage.STORY || request.settings() == null)
                    throw invalid("stage, settings");
                request.settings().validate();
                if (snapshot.version() < 1)
                    throw invalid("story");
                var merged = recoverAdmitted(current, snapshot);
                yield State.begin(request.stage(), request.settings(), merged.version(), before.mock());
            }
            case REWRITE -> {
                if (current.status() == Status.RUNNING)
                    throw conflict("COMIC_DRAMA_PRODUCTION_ACTIVE");
                validateRewrite(snapshot, request);
                var merged = recoverAdmitted(current, snapshot);
                yield State.begin(request.stage(), request.settings(), merged.version(), before.mock())
                        .rewriting(request.rewrite());
            }
            case APPROVE -> {
                requireApproval(current);
                yield media.approve(current, snapshot, request);
            }
            case RESUME -> {
                if (current.status() != Status.PAUSED || before.basisVersion() != snapshot.version())
                    throw conflict("COMIC_DRAMA_PRODUCTION_CONFLICT");
                yield before;
            }
            case PAUSE -> throw invalid("action");
        };
        return change(current, Status.RUNNING, next, key, hash).view();
    }

    private ComicDramaWorkspace recoverAdmitted(Checkpoint current, ComicDramaWorkspace latest) {
        if (current.state().jobs().isEmpty())
            return latest;
        var approved = current.state().basisVersion() == latest.version()
                ? latest
                : workbenches.revision(current.owner(), current.project(), current.state().basisVersion());
        var merged = media.recover(current, approved.document(), latest.document());
        return latest.document().equals(merged)
                ? latest
                : workbenches.save(current.owner(), current.project(), latest.version(), merged);
    }

    private static void validateRewrite(ComicDramaWorkspace snapshot, Control request) {
        var scope = request.rewrite();
        if (request.stage() == null || request.settings() == null || scope == null
                || scope.instruction() != null
                        && (scope.instruction().length() > 360 || scope.instruction().indexOf('\0') >= 0))
            throw invalid("rewrite");
        request.settings().validate();
        var document = snapshot.document();
        if (scope.shotId() != null) {
            if (request.stage() != Stage.STORYBOARD || scope.instruction() == null || scope.instruction().isBlank()
                    || document.episodes().stream().filter(ep -> ep.id().equals(scope.episodeId()))
                            .flatMap(ep -> ep.shots().stream()).noneMatch(shot -> shot.id().equals(scope.shotId())))
                throw invalid("rewrite.shotId");
            return;
        }
        if (request.stage() == Stage.OUTLINE) {
            if (scope.episodeId() != null || document.episodes().isEmpty()
                    || document.chapters().stream().noneMatch(chapter -> !chapter.text().isBlank()))
                throw invalid("outline");
            return;
        }
        var episode = document.episodes().stream().filter(ep -> ep.id().equals(scope.episodeId()))
                .findFirst().orElseThrow(() -> invalid("rewrite.episodeId"));
        if (episode.scenes().isEmpty() || request.stage() != Stage.SCRIPT
                && (request.stage() != Stage.STORYBOARD || episode.shots().isEmpty()))
            throw invalid("rewrite.stage");
    }

    private Checkpoint require(UUID owner, UUID id, boolean lock) {
        projects.requireComicDramaProject(owner, id);
        return repository.find(owner, id, lock).orElseThrow(DramaProductionService::notFound);
    }

    private static void requireApproval(Checkpoint current) {
        if (current.status() != Status.AWAITING_APPROVAL || current.state().stage() != Stage.MEDIA)
            throw conflict("COMIC_DRAMA_PRODUCTION_CONFLICT");
    }

    private ComicDramaWorkspace requireVersion(UUID owner, UUID project, long expectedVersion) {
        var snapshot = workbenches.get(owner, project);
        if (snapshot.version() != expectedVersion)
            throw conflict("COMIC_DRAMA_VERSION_CONFLICT");
        return snapshot;
    }

    private static void verify(Checkpoint current, long expectedProductionVersion) {
        if (current.version() != expectedProductionVersion)
            throw conflict("COMIC_DRAMA_PRODUCTION_CONFLICT");
    }

    Checkpoint change(Checkpoint current, Status status, State state, UUID command, String hash) {
        long runVersion = command == null ? current.state().runVersion() : Math.addExact(current.version(), 1L);
        if (state.jobs().isEmpty()
                && (current.status() == Status.AWAITING_APPROVAL || !current.state().jobs().isEmpty()))
            media.retire(current);
        var next = repository.update(current, status, state.inRun(runVersion), command, hash);
        var payload = mapper.createObjectNode().put("projectId", next.project().toString())
                .put("version", next.version()).put("basisVersion", state.basisVersion())
                .put("status", status.name()).put("stage", state.stage().name());
        events.append(next.owner(), next.project(), new ProjectEventService.EventDraft("comic_drama.production", 1,
                next.project(), next.version(), payload));
        return next;
    }

    private String fingerprint(Object request) {
        return Sha256.hex(mapper.writeValueAsString(request));
    }

    private static ApiProblemException notFound() {
        var message = ApiMessage.of("api.comic-drama.revision-not-found");
        return new ApiProblemException(HttpStatus.NOT_FOUND, "RESOURCE_NOT_FOUND", message, message, false);
    }
}
