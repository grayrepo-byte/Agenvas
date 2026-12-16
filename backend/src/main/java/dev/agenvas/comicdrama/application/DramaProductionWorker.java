package dev.agenvas.comicdrama.application;

import dev.agenvas.character.application.CharacterService;
import dev.agenvas.comicdrama.application.ComicDramaOperations.Export;
import dev.agenvas.comicdrama.application.ComicDramaOperations.Kind;
import dev.agenvas.comicdrama.application.DramaProduction.Checkpoint;
import dev.agenvas.comicdrama.application.DramaProduction.Mode;
import dev.agenvas.comicdrama.application.DramaProduction.Stage;
import dev.agenvas.comicdrama.application.DramaProduction.State;
import dev.agenvas.comicdrama.application.DramaProduction.Status;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Document;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Episode;
import dev.agenvas.comicdrama.infrastructure.JooqDramaProductionRepository;
import dev.agenvas.llm.application.ChatGateway;
import dev.agenvas.project.application.ProjectService;
import dev.agenvas.shared.error.ApiProblemException;
import dev.agenvas.task.domain.Task;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicReference;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

/** Advances one durable checkpoint, never contacting a model, provider or renderer inside the transaction. */
@Service
public class DramaProductionWorker {
    // Keep each JSON response small enough for common generation limits. The completed season is
    // published atomically, so an interrupted rewrite never replaces half the previous series.
    static final int OUTLINE_WINDOW = 10;
    private static final String DIALOGUE_REPAIR = "DRAMA_SILENT_DIALOGUE";
    private static final Logger LOGGER = LoggerFactory.getLogger(DramaProductionWorker.class);
    private final TransactionTemplate transaction;
    private final JooqDramaProductionRepository repository;
    private final DramaProductionService controls;
    private final ProjectService projects;
    private final ComicDramaService workbenches;
    private final ComicDramaOperations operations;
    private final DramaMediaBatch media;
    private final DramaAssembly assembly;
    private final CharacterService characters;
    private final ChatGateway gateway;

    public DramaProductionWorker(PlatformTransactionManager manager, JooqDramaProductionRepository repository,
            DramaProductionService controls, ProjectService projects, ComicDramaService workbenches,
            ComicDramaOperations operations, DramaMediaBatch media, DramaAssembly assembly, CharacterService characters,
            ChatGateway gateway) {
        this.transaction = new TransactionTemplate(manager);
        this.repository = repository;
        this.controls = controls;
        this.projects = projects;
        this.workbenches = workbenches;
        this.operations = operations;
        this.media = media;
        this.assembly = assembly;
        this.characters = characters;
        this.gateway = gateway;
    }

    public boolean advanceOne() {
        var claimed = new AtomicReference<Checkpoint>();
        try {
            return Boolean.TRUE.equals(transaction.execute(tx -> {
                var current = repository.claim();
                if (current.isEmpty())
                    return false;
                claimed.set(current.get());
                advance(current.get());
                return true;
            }));
        } catch (RuntimeException failure) {
            var before = claimed.get();
            if (before == null)
                throw failure;
            String problem = failure instanceof ApiProblemException api ? api.code() : "PRODUCTION_ERROR";
            LOGGER.warn("Series production paused at {} ({}, {})", before.state().stage(), problem,
                    failure.getClass().getSimpleName());
            // A rollback can invalidate the next admission (e.g. a connection was changed). Drain only
            // previously committed tasks and keep successful outputs, even when a later admission failed.
            transaction.executeWithoutResult(tx -> repository.find(before.owner(), before.project(), true)
                    .filter(row -> row.version() == before.version() && row.status() == Status.RUNNING)
                    .ifPresent(row -> {
                        var state = row.state();
                        if (state.stage() == Stage.MEDIA && state.problem() == null
                                && state.jobs().stream().anyMatch(job -> job.operationId() != null))
                            running(row, state.problem(problem));
                        else
                            block(row, problem);
                    }));
            return true;
        }
    }

    private void advance(Checkpoint row) {
        projects.requireActiveProject(row.owner(), row.project());
        var snapshot = workbenches.get(row.owner(), row.project());
        var state = row.state();
        if (state.basisVersion() != snapshot.version()) {
            block(row, "COMIC_DRAMA_VERSION_CONFLICT");
            return;
        }
        // Do this before building a quote, never after it has been accepted. Any change receives
        // a normal document revision so the reviewer sees exactly the timing and dialogue we will use.
        if (state.rewrite() == null && state.operationId() == null && state.jobs().isEmpty() && state.completed() == 0
                && switch (state.stage()) {
                    case STORYBOARD, MEDIA, EDIT, EXPORT -> true;
                    default -> false;
                }) {
            var aligned = DramaDialogueAlignment.fill(snapshot.document(),
                    () -> characters.profiles(row.owner(), row.project()), state.stage() == Stage.STORYBOARD);
            if (!aligned.equals(snapshot.document())) {
                var saved = save(row, snapshot, aligned);
                running(row, State.begin(state.stage(), state.settings(), saved.version(), state.mock()));
                return;
            }
        }
        switch (state.stage()) {
            case STORY -> block(row, "STORY_REQUIRED");
            case OUTLINE, SCRIPT, STORYBOARD -> write(row, snapshot);
            case MEDIA -> produce(row, snapshot);
            case EDIT -> {
                if (!readyToCut(row, snapshot))
                    return;
                var prepared = assembly.assemble(row.owner(), row.project(), snapshot.document(), state.settings(),
                        true);
                var saved = save(row, snapshot, prepared);
                int count = prepared.episodes().size();
                finish(row, state.progress(saved.version(), count, count, null, null, false));
            }
            case EXPORT -> render(row, snapshot);
        }
    }

    private void write(Checkpoint row, ComicDramaWorkspace snapshot) {
        var state = row.state();
        var stage = state.stage();
        var document = snapshot.document();
        var episodes = document.episodes();
        boolean outline = stage == Stage.OUTLINE;
        if (outline && state.rewrite() == null && !episodes.isEmpty()) {
            finish(row, state.progress(snapshot.version(), episodes.size(), episodes.size(), null, null, false));
            return;
        }
        if (!outline && episodes.isEmpty()) {
            block(row, "OUTLINE_REQUIRED");
            return;
        }
        var todo = episodes.stream().filter(ep -> state.rewrite() == null
                ? needsText(stage, ep)
                : ep.id().equals(state.rewrite().episodeId())).toList();
        if (!outline && todo.isEmpty()) {
            finish(row, state.progress(snapshot.version(), episodes.size(), episodes.size(), null, null, false));
            return;
        }
        Episode episode = outline ? null : todo.getFirst();
        if (stage == Stage.STORYBOARD && episode.scenes().isEmpty()
                && (state.rewrite() == null || state.rewrite().shotId() == null)) {
            block(row, "SCRIPT_REQUIRED");
            return;
        }
        var writing = state.writing() == null ? DramaProduction.Writing.empty() : state.writing();
        int done = outline ? writing.episodes().size() : state.rewrite() != null ? 0 : episodes.size() - todo.size();
        int count = outline ? state.settings().episodeCount() : state.rewrite() != null ? 1 : episodes.size();
        var settings = outline ? state.settings().forWindow(Math.min(OUTLINE_WINDOW, count - done)) : state.settings();
        boolean fullBoard = stage == Stage.STORYBOARD && (state.rewrite() == null || state.rewrite().shotId() == null);
        if (fullBoard && DramaScreenplay.takeCount(episode, settings) > 60) {
            var issue = state.progress(snapshot.version(), done, count, episode.id(), null, false)
                    .problem("COMIC_DRAMA_SHOT_LIMIT");
            controls.change(row, Status.BLOCKED, issue, null, null);
            return;
        }
        var request = DramaScreenplay.proposal(snapshot, stage, settings, episode, state.rewrite(),
                writing.takes().size());
        var operationId = state.operationId();
        boolean preview = operationId == null && "mock".equals(gateway.configIdentity().source());
        if (operationId == null && !preview) {
            var analysis = operations.nextAnalysis(row.owner(), row.project(), snapshot, request);
            var submitted = operations.proposeForProduction(row.owner(), row.project(),
                    analysis == null ? request : analysis, state);
            running(row, state.progress(snapshot.version(), done, count, request.episodeId(), submitted.id(), false));
            return;
        }
        ComicDramaOperations.Candidate candidate = null;
        if (operationId != null) {
            candidate = operations.candidate(row.owner(), row.project(), operationId);
            var receipt = candidate.operation();
            if (DramaMediaBatch.active(receipt.status())) {
                repository.waitForTask(row);
                return;
            }
            if (receipt.status() != Task.Status.SUCCEEDED) {
                block(row, DramaMediaBatch.problem(receipt.status()));
                return;
            }
            if (receipt.kind() == Kind.ANALYSIS) {
                if (!receipt.analysisUsable())
                    block(row, "INVALID_CANDIDATE");
                else
                    running(row, state.progress(snapshot.version(), done, count, request.episodeId(), null, false));
                return;
            }
            preview = candidate.mock();
            if (!preview && candidate.text() == null) {
                correctOrBlock(row, writing, done, count, null);
                return;
            }
        }
        var cast = (stage == Stage.STORYBOARD || stage == Stage.SCRIPT)
                ? characters.profiles(row.owner(), row.project())
                : List.<dev.agenvas.character.application.CharacterModels.CharacterProfile>of();
        Document result;
        var part = fullBoard && !preview ? DramaBoardWindows.current(episode, settings.shotSeconds(), writing) : null;
        try {
            // The old manuscript stays selected while a replacement is in flight.
            var response = preview ? null : operations.readCandidateJson(candidate.text());
            result = part == null
                    ? DramaScreenplay.accept(document, request, preview ? state.settings() : settings,
                            response, preview, cast, state.rewrite())
                    : DramaScreenplay.acceptPart(document, episode, settings, response, cast, state.rewrite(), part,
                            writing);
            if (outline && !preview) {
                var collected = new java.util.ArrayList<>(writing.episodes());
                collected.addAll(result.episodes());
                String guide = writing.continuity().isBlank() ? result.continuity() : writing.continuity();
                result = result.withEpisodes(List.copyOf(collected)).withContinuity(guide);
            }
            ComicDramaValidation.validate(result);
        } catch (ApiProblemException malformed) {
            correctOrBlock(row, writing, done, count, malformed);
            return;
        }
        if (part != null && !part.last()) {
            var takes = result.episodes().stream().filter(ep -> ep.id().equals(episode.id())).findFirst().orElseThrow()
                    .shots();
            running(row, state.progress(snapshot.version(), done, count, episode.id(), null, false)
                    .writing(new DramaProduction.Writing(List.of(), result.continuity(), takes, null)));
            return;
        }
        if (outline && result.episodes().size() < count) {
            running(row, state.progress(snapshot.version(), result.episodes().size(), count, null, null, false)
                    .writing(new DramaProduction.Writing(result.episodes(), result.continuity(), List.of(), null)));
            return;
        }
        var saved = save(row, snapshot, result);
        var progress = state.progress(saved.version(), outline ? count : done + 1, count, null, null, preview)
                .writing(null);
        if (progress.completed() == count)
            finish(row, progress);
        else
            running(row, progress);
    }

    /** Only a completed text response with an unusable structure qualifies for one corrective
     * writing pass. Never resend a failed, cancelled or uncertain job, or any media submission. */
    private void correctOrBlock(Checkpoint row, DramaProduction.Writing draft, int done, int count,
            ApiProblemException problem) {
        var state = row.state();
        if (state.settings().mode() == Mode.CONTINUOUS && state.rewrite() == null && !draft.correction()
                && state.operationId() != null) {
            running(row, state.progress(state.basisVersion(), done, count, state.episodeId(), null, false)
                    .writing(draft.correcting(DramaProduction.WritingRepair.diagnose(state.stage(), problem))));
            return;
        }
        block(row, "INVALID_CANDIDATE");
    }

    private static boolean needsText(Stage stage, Episode episode) {
        return switch (stage) {
            case SCRIPT -> episode.scenes().isEmpty() && episode.shots().isEmpty();
            case STORYBOARD -> episode.shots().isEmpty();
            default -> false;
        };
    }

    private void produce(Checkpoint row, ComicDramaWorkspace snapshot) {
        var state = row.state();
        if (state.jobs().isEmpty()) {
            if (readyToCut(row, snapshot))
                finish(row, state);
            return;
        }
        var pass = media.reconcile(row);
        if (!pass.drained()) {
            running(row, pass.state());
            return;
        }
        if (pass.problem() == null) {
            State nextPage = media.nextPage(row, pass.state());
            if (nextPage != null) {
                running(row, nextPage);
                return;
            }
        }
        var result = media.adopt(row, snapshot.document(), media.receipts(row, pass.state()));
        var saved = save(row, snapshot, result);
        var progress = State.begin(Stage.MEDIA, state.settings(), saved.version(), state.mock())
                .progress(saved.version(), pass.state().completed(), pass.state().total(), null, null, false);
        if (pass.problem() != null)
            controls.change(row, Status.BLOCKED, progress.problem(pass.problem()), null, null);
        else if (readyToCut(row, saved))
            finish(row, progress);
    }

    private boolean readyToCut(Checkpoint row, ComicDramaWorkspace snapshot) {
        var state = row.state();
        var readiness = assembly.inspect(snapshot.document(), state.settings());
        if (readiness.problem() != null) {
            var issue = State.begin(state.stage(), state.settings(), snapshot.version(), state.mock())
                    .progress(snapshot.version(), 0, 0, readiness.episodeId(), null, false)
                    .problem(readiness.problem());
            controls.change(row, Status.BLOCKED, issue, null, null);
            return false;
        }
        int count = readiness.missing().size();
        if (count == 0)
            return true;
        var waiting = State.begin(Stage.MEDIA, state.settings(), snapshot.version(), state.mock())
                .progress(snapshot.version(), 0, count, null, null, false);
        if (state.trial() != null) {
            var target = state.trial().target();
            // An intermediate first frame or reference voice only unlocks a fresh, narrowly
            // scoped quote. A previously selected video may be stale and is never a trial result.
            var produced = state.jobs().stream()
                    .anyMatch(job -> job.request().kind() == Kind.VIDEO
                            && job.request().episodeId().equals(target.episodeId())
                            && job.request().targetId().equals(target.shotId()));
            var version = produced
                    ? snapshot.document().episodes().stream()
                            .filter(ep -> ep.id().equals(target.episodeId())).flatMap(ep -> ep.shots().stream())
                            .filter(shot -> shot.id().equals(target.shotId()))
                            .map(shot -> shot.videoVersionId()).filter(java.util.Objects::nonNull)
                            .findFirst().orElseThrow()
                    : null;
            waiting = waiting.withTrial(new DramaProduction.Trial(target, version));
        }
        controls.change(row, Status.AWAITING_APPROVAL, waiting, null, null);
        return false;
    }

    private void render(Checkpoint row, ComicDramaWorkspace snapshot) {
        var state = row.state();
        var episodes = snapshot.document().episodes();
        if (state.completed() == 0 && state.operationId() == null && !episodes.isEmpty()
                && episodes.stream().allMatch(ep -> !ep.shots().isEmpty())) {
            // The editor can jump straight to delivery after revising dialogue or selecting a new take.
            // A stale audio or picture binding always returns to a fresh, explicit cost review.
            if (!readyToCut(row, snapshot))
                return;
            var cut = assembly.assemble(row.owner(), row.project(), snapshot.document(), state.settings(), false);
            if (!cut.equals(snapshot.document())) {
                var saved = save(row, snapshot, cut);
                running(row, State.begin(Stage.EXPORT, state.settings(), saved.version(), state.mock()));
                return;
            }
        }
        if (episodes.isEmpty() || episodes.stream().anyMatch(ep -> ep.edit() == null || ep.edit().clips().isEmpty())) {
            block(row, "EDIT_REQUIRED");
            return;
        }
        if (state.operationId() == null) {
            var episode = episodes.get(state.completed());
            var composition = assembly.composition(snapshot.document(), episode, state.settings());
            var desired = new Export(snapshot.version(), episode.id(), composition, state.settings().burnCaptions());
            var operation = operations.reusableExport(row.owner(), row.project(), snapshot, desired)
                    .orElseGet(() -> operations.export(row.owner(), row.project(), UUID.randomUUID(), desired));
            running(row, state.progress(snapshot.version(), state.completed(), episodes.size(), episode.id(),
                    operation.id(), false).problem(state.problem()));
            return;
        }
        var operation = operations.get(row.owner(), row.project(), state.operationId());
        if (DramaMediaBatch.active(operation.status())) {
            repository.waitForTask(row);
            return;
        }
        if (operation.status() != Task.Status.SUCCEEDED || operation.resultAssetId() == null) {
            String error = operation.errorCode();
            if ("VIDEO_COMPOSITION_ORIGINAL_AUDIO_MISSING".equals(error) && state.settings().originalAudio()) {
                var episode = episodes.get(state.completed());
                var silent = operations.silentCuts(row.owner(), row.project(), operation, episode);
                if (!silent.isEmpty()) {
                    var revised = assembly.replaceSilentDialogue(snapshot.document(), episode, silent);
                    afterRender(row, save(row, snapshot, revised), true);
                    return;
                }
            }
            boolean hasRemedy = operation.status() == Task.Status.FAILED && error != null
                    && switch (error) {
                        case "VIDEO_COMPOSITION_AUDIO_OVERFLOW", "VIDEO_COMPOSITION_AUDIO_SILENT",
                                "VIDEO_COMPOSITION_ORIGINAL_AUDIO_MISSING", "VIDEO_COMPOSITION_TIMEOUT" ->
                            true;
                        default -> false;
                    };
            block(row, "LOCAL_VIDEO_COMPOSITION_TIMEOUT".equals(error)
                    ? "VIDEO_COMPOSITION_TIMEOUT"
                    : hasRemedy ? error : DramaMediaBatch.problem(operation.status()));
            return;
        }
        afterRender(row, snapshot, DIALOGUE_REPAIR.equals(state.problem()));
    }

    /** Check the rest of the season before presenting one dubbing proposal. No model calls,
     * retries or charges are authorized by a local audio diagnosis. Subsequent passes reuse
     * successful exports whenever their exact cut is unchanged. */
    private void afterRender(Checkpoint row, ComicDramaWorkspace snapshot, boolean repair) {
        var state = row.state();
        int count = snapshot.document().episodes().size();
        var next = state.progress(snapshot.version(), state.completed() + 1, count, null, null, false);
        if (next.completed() < count) {
            running(row, repair ? next.problem(DIALOGUE_REPAIR) : next);
            return;
        }
        if (!repair) {
            controls.change(row, Status.COMPLETED, next, null, null);
            return;
        }
        var readiness = assembly.inspect(snapshot.document(), state.settings());
        if (readiness.problem() != null || readiness.missing().isEmpty()
                || readiness.missing().stream().anyMatch(item -> item.kind() != Kind.DUBBING)) {
            controls.change(row, Status.BLOCKED, next.problem(readiness.problem() == null
                    ? "VIDEO_COMPOSITION_ORIGINAL_AUDIO_MISSING"
                    : readiness.problem()), null, null);
            return;
        }
        var proposal = State.begin(Stage.MEDIA, state.settings(), snapshot.version(), state.mock())
                .progress(snapshot.version(), 0, readiness.missing().size(), null, null, false)
                .problem(DIALOGUE_REPAIR);
        controls.change(row, Status.AWAITING_APPROVAL, proposal, null, null);
    }

    private ComicDramaWorkspace save(Checkpoint row, ComicDramaWorkspace before, Document result) {
        if (before.document().equals(result))
            return before;
        return workbenches.save(row.owner(), row.project(), before.version(), result);
    }

    private void finish(Checkpoint row, State state) {
        if (state.rewrite() != null) {
            // A rewrite never starts another generation chain on its own, even in continuous mode.
            var reviewed = State.begin(state.stage(), state.settings(), state.basisVersion(), state.mock())
                    .progress(state.basisVersion(), state.completed(), state.total(), state.rewrite().episodeId(), null,
                            false);
            controls.change(row, Status.REVIEW, reviewed, null, null);
        } else if (state.settings().mode() == Mode.GUIDED)
            controls.change(row, Status.REVIEW, state, null, null);
        else
            running(row, State.begin(state.stage().next(), state.settings(), state.basisVersion(), state.mock()));
    }

    private void running(Checkpoint row, State state) {
        if (state.equals(row.state()))
            repository.waitForTask(row);
        else
            controls.change(row, Status.RUNNING, state, null, null);
    }

    private void block(Checkpoint row, String problem) {
        controls.change(row, Status.BLOCKED, row.state().problem(problem), null, null);
    }
}
