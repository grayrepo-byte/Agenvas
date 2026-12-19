package dev.agenvas.comicdrama;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import dev.agenvas.artifact.application.ArtifactService;
import dev.agenvas.artifact.domain.Artifact;
import dev.agenvas.asset.application.AssetService;
import dev.agenvas.asset.infrastructure.MediaToolRunner;
import dev.agenvas.testing.AudioAssetFixture;
import dev.agenvas.bootstrap.AgenvasApplication;
import dev.agenvas.character.application.CharacterService;
import dev.agenvas.character.application.CharacterModels.CharacterContent;
import dev.agenvas.character.application.CharacterModels.SaveCharacter;
import dev.agenvas.comicdrama.application.DramaProduction.ShotTarget;
import dev.agenvas.comicdrama.application.ComicDramaOperations;
import dev.agenvas.comicdrama.application.ComicDramaOperations.Kind;
import dev.agenvas.comicdrama.application.ComicDramaService;
import dev.agenvas.comicdrama.application.DramaProduction.Action;
import dev.agenvas.comicdrama.application.DramaProduction.Control;
import dev.agenvas.comicdrama.application.DramaProduction.Create;
import dev.agenvas.comicdrama.application.DramaProduction.Mode;
import dev.agenvas.comicdrama.application.DramaProduction.QuoteRequest;
import dev.agenvas.comicdrama.application.DramaProduction.Settings;
import dev.agenvas.comicdrama.application.DramaProduction.Rewrite;
import dev.agenvas.comicdrama.application.DramaProduction.Stage;
import dev.agenvas.comicdrama.application.DramaProduction.Status;
import dev.agenvas.comicdrama.application.DramaProduction.View;
import dev.agenvas.comicdrama.application.DramaMasterService;
import dev.agenvas.comicdrama.application.DramaProductionService;
import dev.agenvas.comicdrama.application.DramaProductionWorker;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Chapter;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Caption;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Edit;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Document;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Scene;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Line;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.LineKind;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Episode;
import dev.agenvas.identity.application.IdentityService;
import dev.agenvas.project.application.ProjectService;
import dev.agenvas.project.domain.Project;
import dev.agenvas.provider.application.MediaExecutionWorker;
import dev.agenvas.shared.error.ApiProblemException;
import dev.agenvas.task.domain.Task;
import java.math.BigDecimal;
import java.nio.file.Path;
import java.util.Base64;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.test.annotation.DirtiesContext;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.postgresql.PostgreSQLContainer;

/** Real PostgreSQL, offline text and media, real FFmpeg. Each worker step starts from its persisted checkpoint. */
@Testcontainers
@DirtiesContext(classMode = DirtiesContext.ClassMode.AFTER_CLASS)
@SpringBootTest(classes = AgenvasApplication.class, properties = {
        "agenvas.comic-drama.scheduler-disabled=true", "agenvas.llm.scheduler-enabled=false",
        "agenvas.provider.media.scheduler-enabled=false"})
class ComicDramaProductionPostgresIT {
    @Container
    static final PostgreSQLContainer POSTGRES = new PostgreSQLContainer("postgres:17.11-alpine");
    @TempDir
    static Path storage;

    @DynamicPropertySource
    static void properties(DynamicPropertyRegistry r) {
        if (!POSTGRES.isRunning())
            POSTGRES.start();
        r.add("agenvas.storage.root", () -> storage.toString());
        r.add("agenvas.credentials.master-key-base64", () -> Base64.getEncoder().encodeToString(new byte[32]));
        r.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        r.add("spring.datasource.username", POSTGRES::getUsername);
        r.add("spring.datasource.password", POSTGRES::getPassword);
    }

    @Autowired
    IdentityService identities;
    @Autowired
    DramaProductionService production;
    @Autowired
    DramaProductionWorker coordinator;
    @Autowired
    DramaMasterService masters;
    @Autowired
    MediaExecutionWorker worker;
    @Autowired
    ComicDramaOperations operations;
    @Autowired
    ComicDramaService workbenches;
    @Autowired
    CharacterService characters;
    @Autowired
    ProjectService projects;
    @Autowired
    ArtifactService artifacts;
    @Autowired
    AssetService assets;
    @Autowired
    MediaToolRunner mediaTools;
    @Autowired
    JdbcClient jdbc;
    static UUID owner;

    @BeforeEach
    void setup() {
        if (owner == null)
            owner = identities.setup("comic-production-admin", "synthetic-production-password-123").userId();
    }

    private static Create story(Mode mode, int episodes) {
        return new Create("The island", new Document("Ink on indigo", "",
                List.of(new Chapter(UUID.randomUUID(), 0, "Harbour", "A letter drifts ashore. The lighthouse blinks.",
                        null)),
                List.of(), List.of()), new Settings(mode, episodes, 15, "16:9", "720P", false), true);
    }

    @Test
    void oneConfirmedChainRunsMoreThanNinetySixIndependentVideoTakesAndPersistsPartialProgress() {
        var episodes = new java.util.ArrayList<Episode>();
        for (int n = 0; n < 2; n++) {
            var scene = new Scene(UUID.randomUUID(), "Harbour", "Pier", "", "A wave breaks.", List.of());
            var cuts = java.util.stream.IntStream.range(0, 50)
                    .mapToObj(index -> new dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Shot(UUID.randomUUID(),
                            scene.id(),
                            "Wave " + index, "Track towards the pier.", "Wide", 300, List.of(), null, null, List.of(),
                            null))
                    .toList();
            episodes.add(new Episode(UUID.randomUUID(), "Night " + n, "", "", BigDecimal.valueOf(15),
                    List.of(), List.of(scene), cuts, null));
        }
        var project = production.create(owner, UUID.randomUUID(), new Create("Night watch",
                new Document("Cinematic", "", List.of(), episodes, List.of()), story(Mode.CONTINUOUS, 2).settings(),
                true)).id();
        var pending = finishSteps(project);
        assertThat(pending.total()).isEqualTo(100);
        var query = new QuoteRequest(pending.basisVersion(), pending.version(), null, null, null, false, null);
        var first = production.quote(owner, project, query);
        assertThat(first.items()).hasSize(96);
        assertThat(first.remaining()).isEqualTo(4);
        var partial = new Control(query.expectedVersion(), pending.version(), Action.APPROVE, null, null,
                null, null, first.token(), null, null, false, null, null, null);
        assertThatThrownBy(() -> production.command(owner, project, UUID.randomUUID(), partial))
                .isInstanceOfSatisfying(ApiProblemException.class,
                        error -> assertThat(error.code()).isEqualTo("COMIC_DRAMA_QUOTE_CHANGED"));
        assertThatThrownBy(() -> production.quote(owner, project,
                new QuoteRequest(pending.basisVersion(), pending.version(), null, null, null, true, null,
                        first.token(), null)))
                .isInstanceOfSatisfying(ApiProblemException.class,
                        error -> assertThat(error.code()).isEqualTo("COMIC_DRAMA_QUOTE_CHANGED"));
        var last = production.quote(owner, project,
                new QuoteRequest(pending.basisVersion(), pending.version(), null, null, null, false, null,
                        first.token(), null));
        assertThat(last.items()).hasSize(4);
        assertThat(last.remaining()).isZero();
        assertThat(operations.list(owner, project, null, null)).isEmpty();
        var approval = new Control(query.expectedVersion(), pending.version(), Action.APPROVE, null, null, null,
                null, last.token(), null, null, false, null, null, null);
        var accepted = production.command(owner, project, UUID.randomUUID(), approval);
        assertThat(accepted.total()).isEqualTo(100);
        assertThat(accepted.mediaProgress()).hasSize(96);
        assertThat(accepted.mediaRunVersion()).isPositive();
        var startIndex = production.mediaIndex(owner, project, accepted.mediaRunVersion(), null);
        assertThat(startIndex.settled()).isZero();
        assertThat(startIndex.items()).hasSize(100).allMatch(item -> item.operationId() == null);
        assertThatThrownBy(() -> production.mediaIndex(UUID.randomUUID(), project, accepted.mediaRunVersion(), null))
                .isInstanceOf(ApiProblemException.class);
        assertThatThrownBy(() -> production.mediaIndex(owner, project, accepted.mediaRunVersion(), 96))
                .isInstanceOf(ApiProblemException.class);
        for (int i = 0; i < 96; i++) {
            assertThat(coordinator.advanceOne()).isTrue();
            assertThat(worker.submitOnce("season-mock")).isOne();
        }
        assertThat(coordinator.advanceOne()).isTrue();
        var progress = production.view(owner, project);
        assertThat(progress.completed()).isEqualTo(96);
        assertThat(progress.total()).isEqualTo(100);
        assertThat(progress.mediaProgress()).hasSize(4);
        assertThat(progress.mediaOffset()).isEqualTo(96);
        assertThat(progress.mediaRunVersion()).isEqualTo(accepted.mediaRunVersion());
        var patch = production.mediaIndex(owner, project, progress.mediaRunVersion(), 0);
        assertThat(patch.settled()).isEqualTo(96);
        assertThat(patch.items()).hasSize(96).allMatch(item -> item.resultVersionId() != null);
        var resumedIndex = production.mediaIndex(owner, project, progress.mediaRunVersion(), null);
        assertThat(resumedIndex.items()).hasSize(100);
        assertThat(resumedIndex.items().subList(0, 96)).isEqualTo(patch.items());
        assertThat(resumedIndex.items().subList(96, 100)).isEqualTo(progress.mediaProgress());
        assertThat(production.mediaIndex(owner, project, progress.mediaRunVersion(), 96).items()).isEmpty();
        assertThatThrownBy(() -> production.mediaIndex(owner, project, progress.mediaRunVersion(), 23))
                .isInstanceOf(ApiProblemException.class);
        var paused = control(project, progress, Action.PAUSE, null);
        assertThatThrownBy(() -> production.mediaIndex(owner, project, progress.mediaRunVersion(), null))
                .isInstanceOfSatisfying(ApiProblemException.class,
                        error -> assertThat(error.code()).isEqualTo("COMIC_DRAMA_PRODUCTION_CONFLICT"));
        assertThat(coordinator.advanceOne()).isFalse();
        control(project, paused, Action.RESUME, null);
        var complete = finishSteps(project);
        assertThat(complete.status()).as("Stage %s, error %s", complete.stage(), complete.problem())
                .isEqualTo(Status.COMPLETED);
        assertThat(workbenches.get(owner, project).document().episodes()).flatExtracting(Episode::shots)
                .hasSize(100).allSatisfy(shot -> assertThat(shot.videoVersionId()).isNotNull());
        assertThat(jdbc.sql("select count(*) from comic_drama_media_page where project_id=:id")
                .param("id", project).query(Long.class).single()).isZero();
        assertThat(jdbc.sql("""
                        select count(distinct t.id) from task t
                        join comic_drama_operation o on t.project_id=o.project_id and t.id=o.task_id
                        where t.project_id=:id and t.kind='VIDEO_GENERATION' and o.kind='VIDEO'
                        """).param("id", project).query(Long.class).single()).isEqualTo(100);
        assertThat(jdbc.sql("select count(*) from comic_drama_operation where project_id=:id and kind='EXPORT'")
                .param("id", project).query(Long.class).single()).isEqualTo(2);
    }

    @Test
    void libraryFiltersBeforePagingAndTreatsSqlWildcardsAsLiteralTitleCharacters() {
        var settings = story(Mode.GUIDED, 1).settings();
        var doc = new Document("", "", List.of(), List.of(), List.of());
        var first = production.create(owner, UUID.randomUUID(), new Create("SEA%_雾 · 一", doc, settings, false));
        var second = production.create(owner, UUID.randomUUID(), new Create("Sea%_雾 · 二", doc, settings, false));
        production.create(owner, UUID.randomUUID(), new Create("Sea42雾 · 续集", doc, settings, false));
        var busy = production.create(owner, UUID.randomUUID(),
                new Create("SEA%_雾 · 正在制作", story(Mode.GUIDED, 1).document(), settings, true));
        var page = production.list(owner, false, null, 1, " sea%_雾 ", Status.IDLE);
        assertThat(page.items()).extracting(item -> item.id()).containsExactly(second.id());
        assertThat(page.nextCursor()).isNotBlank();
        var more = production.list(owner, false, page.nextCursor(), 1, "sea%_雾", Status.IDLE);
        assertThat(more.items()).extracting(item -> item.id()).containsExactly(first.id());
        assertThat(more.nextCursor()).isNull();
        assertThat(production.list(owner, false, null, 1, "sea%_雾", Status.RUNNING).items())
                .extracting(item -> item.id()).containsExactly(busy.id());
        control(busy.id(), busy.production(), Action.PAUSE, null);
        assertThat(production.list(owner, false, null, 1, "sea%_雾", Status.RUNNING).items()).isEmpty();
        assertThatThrownBy(() -> production.list(owner, false, null, 1, "海".repeat(121), null))
                .isInstanceOf(ApiProblemException.class);
    }

    @Test
    void concurrentCreateIsIdempotentAndIsolatedFromCanvasAndArchiving() throws Exception {
        var request = story(Mode.GUIDED, 1);
        var command = UUID.randomUUID();
        var start = new CountDownLatch(1);
        UUID project;
        try (var threads = Executors.newVirtualThreadPerTaskExecutor()) {
            var calls = java.util.stream.IntStream.range(0, 2).mapToObj(i -> threads.submit(() -> {
                start.await();
                return production.create(owner, command, request);
            })).toList();
            start.countDown();
            var result = calls.getFirst().get(15, TimeUnit.SECONDS);
            project = result.id();
            assertThat(calls.getLast().get(15, TimeUnit.SECONDS)).isEqualTo(result);
            assertThat(result.production().status()).isEqualTo(Status.RUNNING);
            assertThatThrownBy(() -> production.archive(owner, project, result.version()))
                    .isInstanceOfSatisfying(ApiProblemException.class,
                            problem -> assertThat(problem.code()).isEqualTo("COMIC_DRAMA_PRODUCTION_ACTIVE"));
        }
        assertThatThrownBy(() -> production.create(owner, command, story(Mode.CONTINUOUS, 1)))
                .isInstanceOfSatisfying(ApiProblemException.class,
                        problem -> assertThat(problem.code()).isEqualTo("IDEMPOTENCY_CONFLICT"));
        assertThat(projects.list(owner, false, null, 100).items()).extracting(Project::id).doesNotContain(project);
        assertThatThrownBy(() -> projects.requireCanvasProject(owner, project)).isInstanceOf(ApiProblemException.class);
        assertThat(production.list(owner, false, null, 100, null, null).items())
                .filteredOn(item -> item.id().equals(project))
                .hasSize(1);
        var view = production.view(owner, project);
        var pause = new Control(1, view.version(), Action.PAUSE, null, null, null, null, null, null, null, false, null,
                null, null);
        var pauseKey = UUID.randomUUID();
        var paused = production.command(owner, project, pauseKey, pause);
        assertThat(production.command(owner, project, pauseKey, pause)).isEqualTo(paused);
        assertThat(paused.status()).isEqualTo(Status.PAUSED);
        assertThat(coordinator.advanceOne()).isFalse();
        var series = production.info(owner, project);
        var renamed = production.rename(owner, project, series.version(), "North shore");
        assertThat(renamed.name()).isEqualTo("North shore");
        assertThat(production.archive(owner, project, renamed.version()).status()).isEqualTo(Project.Status.ARCHIVED);
        assertThat(production.list(owner, false, null, 100, "North", Status.PAUSED).items())
                .noneMatch(item -> item.id().equals(project));
        assertThat(production.list(owner, true, null, 100, "North", Status.PAUSED).items())
                .anyMatch(item -> item.id().equals(project));
    }

    @Test
    void pauseAcceptsWorkerProgressButRejectsDelayedCommandsFromAnotherRun() {
        var series = production.create(owner, UUID.randomUUID(), story(Mode.CONTINUOUS, 2));
        var project = series.id();
        var start = series.production();
        assertThat(coordinator.advanceOne()).isTrue();
        var writing = production.view(owner, project);
        assertThat(writing.version()).isGreaterThan(start.version());
        assertThat(writing.stage()).isEqualTo(Stage.SCRIPT);
        var pause = control(project, start, Action.PAUSE, null);
        assertThat(pause.status()).isEqualTo(Status.PAUSED);
        assertThat(pause.basisVersion()).isEqualTo(writing.basisVersion());
        var resumed = control(project, pause, Action.RESUME, null);
        assertThatThrownBy(() -> control(project, writing, Action.PAUSE, null))
                .isInstanceOfSatisfying(ApiProblemException.class,
                        problem -> assertThat(problem.code()).isEqualTo("COMIC_DRAMA_PRODUCTION_CONFLICT"));
        assertThat(production.view(owner, project)).isEqualTo(resumed);
        assertThat(coordinator.advanceOne()).isTrue();
        assertThat(control(project, resumed, Action.PAUSE, null).status()).isEqualTo(Status.PAUSED);
    }

    @Test
    void guidedStagesHonorEditorialChangesAndPauseWhenTheBasisChanges() {
        UUID project = production.create(owner, UUID.randomUUID(), story(Mode.GUIDED, 2)).id();
        var view = finishSteps(project);
        assertThat(view.stage()).isEqualTo(Stage.OUTLINE);
        assertThat(view.status()).isEqualTo(Status.REVIEW);
        assertThat(view.mock()).isTrue();
        var snapshot = workbenches.get(owner, project);
        assertThat(snapshot.document().episodes()).hasSize(2);
        var old = snapshot.document().episodes().getFirst();
        var changed = new Episode(old.id(), "New title", "A stranger finds sea glass.", old.handoff(),
                old.targetSeconds(), old.sources(), old.scenes(), old.shots(), old.edit());
        var saved = workbenches.save(owner, project, snapshot.version(), snapshot.document()
                .withEpisodes(List.of(changed, snapshot.document().episodes().getLast())));
        var start = new Control(saved.version(), view.version(), Action.NEXT, Stage.SCRIPT, view.settings(), null, null,
                null, null, null, false, null, null, null);
        var running = production.command(owner, project, UUID.randomUUID(), start);
        assertThatThrownBy(() -> production.command(owner, project, UUID.randomUUID(), start))
                .isInstanceOfSatisfying(ApiProblemException.class,
                        problem -> assertThat(problem.code()).isEqualTo("COMIC_DRAMA_PRODUCTION_CONFLICT"));
        var paused = control(project, running, Action.PAUSE, null);
        assertThat(coordinator.advanceOne()).isFalse();
        control(project, paused, Action.RESUME, null);
        var scripted = finishSteps(project);
        assertThat(scripted.status()).isEqualTo(Status.REVIEW);
        var result = workbenches.get(owner, project);
        assertThat(result.document().episodes().getFirst().scenes().getFirst().action()).contains("sea glass");
        control(project, scripted, Action.NEXT, Stage.STORYBOARD);
        var revised = workbenches.save(owner, project, result.version(), result.document().withChapters(List.of()));
        var blocked = finishSteps(project);
        assertThat(blocked.status()).isEqualTo(Status.BLOCKED);
        assertThat(blocked.problem()).isEqualTo("COMIC_DRAMA_VERSION_CONFLICT");
        assertThat(workbenches.get(owner, project)).isEqualTo(revised);
    }

    @Test
    void aTrialIsScopedToOneUnmadeTakeAndTheSeasonReusesItsActualReceipt() {
        var id = production.create(owner, UUID.randomUUID(), story(Mode.CONTINUOUS, 2)).id();
        var pending = finishSteps(id);
        long basis = pending.basisVersion();
        long fence = pending.version();
        var all = production.quote(owner, id, new QuoteRequest(basis, fence, null, null, null, false, null));
        var shot = all.items().stream().filter(item -> item.kind() == Kind.VIDEO).toList().getLast();
        var target = new ShotTarget(shot.episodeId(), shot.targetId());
        var trial = production.quote(owner, id,
                new QuoteRequest(basis, fence, null, null, null, false, null, null, target));
        assertThat(trial.items()).containsExactly(shot);
        assertThat(trial.lookOptions()).isEmpty();
        assertThat(trial.token()).isNotEqualTo(all.token());

        var missing = new ShotTarget(UUID.randomUUID(), shot.targetId());
        assertThatThrownBy(() -> production.quote(owner, id,
                new QuoteRequest(basis, fence, null, null, null, false, null, null, missing)))
                .isInstanceOf(ApiProblemException.class);
        assertThatThrownBy(() -> production.quote(owner, id,
                new QuoteRequest(basis, fence, null, null, null, false, List.of(target), null, target)))
                .isInstanceOf(ApiProblemException.class);
        for (var bad : List.of(
                new Control(basis, fence, Action.APPROVE, null, null, null, null, trial.token(),
                        null, null, false, null, null, null),
                new Control(basis, fence, Action.APPROVE, null, null, null, null, all.token(),
                        null, null, false, null, null, target),
                new Control(basis, fence, Action.APPROVE, null, null, null, null, trial.token(),
                        null, null, false, null, UUID.randomUUID(), target))) {
            assertThatThrownBy(() -> production.command(owner, id, UUID.randomUUID(), bad))
                    .isInstanceOf(ApiProblemException.class);
        }
        assertThat(operations.list(owner, id, null, null)).isEmpty();
        var request = new Control(basis, fence, Action.APPROVE, null, null, null, null, trial.token(),
                null, null, false, null, null, target);
        var key = UUID.randomUUID();
        var approved = production.command(owner, id, key, request);
        assertThat(approved.total()).isOne();
        assertThat(approved.trial().target()).isEqualTo(target);
        assertThat(approved.trial().videoVersionId()).isNull();
        assertThat(production.command(owner, id, key, request).version()).isEqualTo(approved.version());

        var next = finishSteps(id);
        assertThat(next.status()).isEqualTo(Status.AWAITING_APPROVAL);
        assertThat(next.trial().target()).isEqualTo(target);
        var pinned = next.trial().videoVersionId();
        assertThat(pinned).isNotNull();
        assertThat(operations.list(owner, id, null, null)).singleElement().satisfies(op -> {
            assertThat(op.kind()).isEqualTo(Kind.VIDEO);
            assertThat(op.resultVersionId()).isEqualTo(pinned);
        });
        assertThatThrownBy(() -> production.quote(owner, id, new QuoteRequest(next.basisVersion(), next.version(),
                null, null, null, false, null, null, target))).isInstanceOf(ApiProblemException.class);
        var remainder = production.quote(owner, id,
                new QuoteRequest(next.basisVersion(), next.version(), null, null, null, false, null));
        assertThat(remainder.items()).hasSize(all.items().size() - 1)
                .noneMatch(item -> item.targetId().equals(shot.targetId()));
        approve(id, next);
        var delivered = finishSteps(id);
        assertThat(delivered.trial()).isNull();
        assertThat(delivered.status()).isEqualTo(Status.COMPLETED);
        var clips = workbenches.get(owner, id).document().episodes().getLast().edit().clips();
        assertThat(clips.getLast().versionId()).isEqualTo(pinned);
        assertThat(operations.list(owner, id, null, Kind.VIDEO)).hasSize(6);
    }

    @Test
    void continuousModeWaitsForOneVerifiedQuoteThenFinishesTheWholeSeriesWithoutCanvasItems()
            throws java.io.IOException {
        UUID project = production.create(owner, UUID.randomUUID(), story(Mode.CONTINUOUS, 2)).id();
        var pending = finishSteps(project);
        assertThat(pending.status()).isEqualTo(Status.AWAITING_APPROVAL);
        assertThat(operations.list(owner, project, null, null)).isEmpty();
        var request = new QuoteRequest(pending.basisVersion(), pending.version(), null, null, null, false, null);
        var quote = production.quote(owner, project, request);
        assertThat(quote.items()).hasSize(8);
        assertThat(quote.mock()).isTrue();
        assertThat(quote.items()).allMatch(item -> item.mock() && !item.mayDuplicate());
        var invalid = new Control(request.expectedVersion(), pending.version(), Action.APPROVE, null, null, null, null,
                "wrong", null, null, false, null, null, null);
        assertThatThrownBy(() -> production.command(owner, project, UUID.randomUUID(), invalid))
                .isInstanceOfSatisfying(ApiProblemException.class,
                        problem -> assertThat(problem.code()).isEqualTo("COMIC_DRAMA_QUOTE_CHANGED"));
        assertThat(operations.list(owner, project, null, null)).isEmpty();
        var unknownRecording = new Control(request.expectedVersion(), pending.version(), Action.APPROVE, null, null,
                null, null,
                quote.token(), null, null, false, null, UUID.randomUUID(), null);
        assertThatThrownBy(() -> production.command(owner, project, UUID.randomUUID(), unknownRecording))
                .isInstanceOf(ApiProblemException.class);
        assertThat(operations.list(owner, project, null, null)).isEmpty();
        var asset = AudioAssetFixture.archive(assets, mediaTools, owner, project);
        var recording = artifacts.create(owner, project, Artifact.Kind.AUDIO, "Opening score",
                new tools.jackson.databind.ObjectMapper().createObjectNode().put("sourceType", "UPLOAD").put("assetId",
                        asset.toString()))
                .resourceDefaultVersion().id();
        var approved = new Control(request.expectedVersion(), pending.version(), Action.APPROVE, null, null, null, null,
                quote.token(), null, null, false, null, recording, null);
        var key = UUID.randomUUID();
        production.command(owner, project, key, approved);
        assertThat(coordinator.advanceOne()).isTrue();
        var replay = production.command(owner, project, key, approved);
        assertThat(replay.operationId()).isNotNull();
        assertThat(replay.mediaProgress()).hasSameSizeAs(quote.items());
        assertThat(replay.mediaProgress().getFirst().operationId()).isEqualTo(replay.operationId());
        assertThat(replay.mediaProgress().getLast().operationId()).isNull();
        assertThat(production.info(owner, project).production().mediaProgress()).isEmpty();
        var paused = control(project, replay, Action.PAUSE, null);
        assertThat(worker.submitOnce("production-mock")).isOne();
        assertThat(coordinator.advanceOne()).isFalse();
        control(project, paused, Action.RESUME, null);
        assertThat(coordinator.advanceOne()).isTrue();
        var progress = production.view(owner, project).mediaProgress();
        assertThat(progress.getFirst().resultVersionId()).isNotNull();
        assertThat(progress.getLast().resultVersionId()).isNull();
        assertThat(worker.submitOnce("production-mock")).isOne();
        var complete = finishSteps(project);
        assertThat(complete.mediaProgress()).isEmpty();
        assertThat(complete.problem()).as("Stage %s, outcomes %s", complete.stage(),
                operations.list(owner, project, null, null).stream()
                        .map(op -> op.kind() + "/" + op.status() + "/" + op.errorCode()).toList())
                .isNull();
        assertThat(complete.status()).isEqualTo(Status.COMPLETED);
        assertThat(complete.completed()).isEqualTo(2);
        var series = production.info(owner, project);
        assertThat(series.coverAssetId()).isNotNull();
        assertThat(production.list(owner, false, null, 100, series.name(), Status.COMPLETED).items())
                .filteredOn(item -> item.id().equals(project)).singleElement()
                .satisfies(item -> assertThat(item.coverAssetId()).isEqualTo(series.coverAssetId()));
        assertThat(series.shotCount()).isEqualTo(6);
        assertThat(series.episodeCount()).isEqualTo(2);
        assertThat(operations.list(owner, project, null, Kind.EXPORT)).hasSize(2).allSatisfy(output -> {
            assertThat(output.status()).isEqualTo(Task.Status.SUCCEEDED);
            assertThat(output.resultAssetId()).isNotNull();
        });
        assertThat(workbenches.get(owner, project).document().episodes()).allSatisfy(episode -> {
            assertThat(episode.shots()).allSatisfy(shot -> {
                assertThat(shot.videoVersionId()).isNotNull();
                assertThat(shot.imageVersionId()).isNull();
            });
            assertThat(episode.edit().musicVersionId()).isEqualTo(recording);
            assertThat(episode.edit().musicVolume()).isEqualByComparingTo("0.2");
            assertThat(episode.edit().smartMix()).isTrue();
            assertThat(episode.edit().clips()).hasSize(3);
            assertThat(episode.scenes().getFirst().lines().getFirst().audioVersionId()).isNotNull();
        });
        assertThat(jdbc.sql("select count(*) from canvas_item where project_id=:id")
                .param("id", project).query(Long.class).single()).isZero();
        assertThat(jdbc.sql("select count(*) from task where project_id=:id")
                .param("id", project).query(Long.class).single()).isEqualTo(10);
        assertThat(jdbc.sql("select count(*) from media_draft where project_id=:id")
                .param("id", project).query(Long.class).single()).isZero();
    }

    @Test
    void explicitRewriteReplacesOnlyTheSelectedEpisodeAndPreservesItsPreviousVersion() {
        UUID project = production.create(owner, UUID.randomUUID(), story(Mode.CONTINUOUS, 2)).id();
        var pending = finishSteps(project);
        var previous = workbenches.get(owner, project);
        var selected = previous.document().episodes().getLast();
        var request = new Control(previous.version(), pending.version(), Action.REWRITE, Stage.SCRIPT,
                pending.settings(),
                null, null, null, new Rewrite(selected.id(), "Make the final beat quieter.", null), null, false, null,
                null, null);
        var key = UUID.randomUUID();
        production.command(owner, project, key, request);
        assertThat(workbenches.get(owner, project)).isEqualTo(previous);
        var reviewed = finishSteps(project);
        assertThat(reviewed.status()).isEqualTo(Status.REVIEW);
        assertThat(reviewed.episodeId()).isEqualTo(selected.id());
        assertThat(reviewed.stage()).isEqualTo(Stage.SCRIPT);
        var replacement = workbenches.get(owner, project);
        assertThat(replacement.version()).isEqualTo(previous.version() + 1);
        assertThat(replacement.document().episodes().getFirst()).isEqualTo(previous.document().episodes().getFirst());
        var updated = replacement.document().episodes().getLast();
        assertThat(updated.id()).isEqualTo(selected.id());
        assertThat(updated.shots()).isEmpty();
        assertThat(updated.scenes()).isNotEqualTo(selected.scenes());
        assertThat(workbenches.revision(owner, project, previous.version())).isEqualTo(previous);
        assertThat(operations.list(owner, project, null, null)).isEmpty();
        assertThat(production.command(owner, project, key, request)).isEqualTo(reviewed);
        var unsupported = new Control(replacement.version(), reviewed.version(), Action.REWRITE, Stage.MEDIA,
                pending.settings(), null, null, null, new Rewrite(updated.id(), "approve everything", null), null,
                false,
                null, null, null);
        assertThatThrownBy(() -> production.command(owner, project, UUID.randomUUID(), unsupported))
                .isInstanceOf(ApiProblemException.class);
    }

    @Test
    void uncertainSubmissionStopsTheWholeBatchAndCannotBeResubmittedByANewApproval() {
        UUID project = production.create(owner, UUID.randomUUID(), story(Mode.CONTINUOUS, 1)).id();
        var pending = finishSteps(project);
        approve(project, pending);
        assertThat(coordinator.advanceOne()).isTrue();
        var first = operations.list(owner, project, null, null).getFirst();
        assertThat(jdbc.sql("update task set status='UNKNOWN', error_code='PROVIDER_SUBMISSION_UNKNOWN' where id=:id")
                .param("id", first.taskId()).update()).isOne();
        var blocked = finishSteps(project);
        assertThat(blocked.status()).isEqualTo(Status.BLOCKED);
        assertThat(blocked.problem()).isEqualTo("TASK_UNKNOWN");
        assertThat(coordinator.advanceOne()).isFalse();
        control(project, blocked, Action.NEXT, Stage.MEDIA);
        var review = finishSteps(project);
        var revised = production.quote(owner, project,
                new QuoteRequest(review.basisVersion(), review.version(), null, null, null, false, null));
        assertThat(revised.items().getFirst().mayDuplicate()).isTrue();
        assertThatThrownBy(() -> approve(project, review)).isInstanceOfSatisfying(ApiProblemException.class,
                failure -> assertThat(failure.code()).isEqualTo("COMIC_DRAMA_UNKNOWN_NOT_CONFIRMED"));
        assertThat(operations.list(owner, project, null, null))
                .containsExactly(operations.get(owner, project, first.id()));
    }

    @Test
    void editingAPausedBatchRetiresItsApprovalButReusesCompatibleCommittedResults() {
        UUID project = production.create(owner, UUID.randomUUID(), story(Mode.CONTINUOUS, 1)).id();
        var pending = finishSteps(project);
        approve(project, pending);
        assertThat(coordinator.advanceOne()).isTrue();
        var paused = control(project, production.view(owner, project), Action.PAUSE, null);
        var before = workbenches.get(owner, project);
        var ep = before.document().episodes().getFirst();
        var renamed = new Episode(ep.id(), "Morning ferry", ep.outline(), ep.handoff(), ep.targetSeconds(),
                ep.sources(),
                ep.scenes(), ep.shots(), ep.edit());
        var edited = workbenches.save(owner, project, before.version(),
                before.document().withEpisodes(List.of(renamed)));
        var next = new Control(edited.version(), paused.version(), Action.NEXT, Stage.MEDIA, paused.settings(), null,
                null, null, null, null, false, null, null, null);
        assertThatThrownBy(() -> production.command(owner, project, UUID.randomUUID(), next))
                .isInstanceOfSatisfying(ApiProblemException.class,
                        failure -> assertThat(failure.code()).isEqualTo("COMIC_DRAMA_MEDIA_ACTIVE"));
        assertThat(worker.submitOnce("paused-media")).isOne();
        production.command(owner, project, UUID.randomUUID(), next);
        var waiting = finishSteps(project);
        assertThat(waiting.status()).isEqualTo(Status.AWAITING_APPROVAL);
        var ready = workbenches.get(owner, project).document().episodes().getFirst();
        assertThat(ready.title()).isEqualTo("Morning ferry");
        assertThat(ready.shots().getFirst().videoVersionId()).isNotNull();
        var quote = production.quote(owner, project,
                new QuoteRequest(waiting.basisVersion(), waiting.version(), null, null, null, false, null));
        assertThat(quote.items()).hasSize(pending.total() - 1);
        assertThat(quote.items()).noneMatch(item -> item.targetId().equals(ready.shots().getFirst().id()));
        assertThat(operations.list(owner, project, null, null)).hasSize(1);
    }

    @Test
    void anOversizedEpisodeStopsBeforeTheFirstMediaQuoteAndCanBeCorrected() {
        var scenes = java.util.stream.IntStream.rangeClosed(1, 61)
                .mapToObj(
                        i -> new Scene(UUID.randomUUID(), "Scene " + i, "Port", "Dawn", "A light turns on.", List.of()))
                .toList();
        var script = new Episode(UUID.randomUUID(), "Harbour", "", "", BigDecimal.valueOf(180),
                List.of(), scenes, List.of(), null);
        var productionSettings = new Settings(Mode.CONTINUOUS, 1, 180, "16:9", "720P", false);
        var source = new Document("Ink", "", List.of(), List.of(script), List.of());
        var id = production.create(owner, UUID.randomUUID(), new Create("Harbour", source, productionSettings, true))
                .id();
        var blocked = finishSteps(id);
        assertThat(blocked.status()).isEqualTo(Status.BLOCKED);
        assertThat(blocked.problem()).isEqualTo("COMIC_DRAMA_SHOT_LIMIT");
        assertThat(blocked.episodeId()).isEqualTo(script.id());
        assertThat(operations.list(owner, id, null, null)).isEmpty();
        var previous = workbenches.get(owner, id);
        var ep = previous.document().episodes().getFirst();
        // An unsatisfiable request is caught before the first model call, with the source intact.
        assertThat(ep.scenes()).hasSize(61);
        assertThat(ep.shots()).isEmpty();
        assertThat(blocked.stage()).isEqualTo(Stage.STORYBOARD);
        var revised = new Episode(ep.id(), ep.title(), ep.outline(), ep.handoff(), ep.targetSeconds(),
                List.of(), scenes.subList(0, 60), List.of(), null);
        var saved = workbenches.save(owner, id, previous.version(), source.withEpisodes(List.of(revised)));
        production.command(owner, id, UUID.randomUUID(), new Control(saved.version(), blocked.version(),
                Action.NEXT, Stage.STORYBOARD, productionSettings, null, null, null, null, null, false, null, null,
                null));
        var ready = finishSteps(id);
        assertThat(ready.status()).isEqualTo(Status.AWAITING_APPROVAL);
        assertThat(ready.total()).isEqualTo(60);
        assertThat(operations.list(owner, id, null, null)).isEmpty();
    }

    private static Episode castEpisode(String title, String action) {
        var line = new Line(UUID.randomUUID(), "等我。", "林汐", "", LineKind.DIALOGUE, null, null);
        var scene = new Scene(UUID.randomUUID(), title, "渡口", "夜", action, List.of(line));
        return new Episode(UUID.randomUUID(), title, action, "", BigDecimal.valueOf(15), List.of(),
                List.of(scene), List.of(), null);
    }

    private UUID castProject() {
        var draft = new Document("手绘", "", List.of(),
                List.of(castEpisode("伞", "林汐拾起雨伞。"), castEpisode("渡口", "林汐向船招手。")), List.of());
        return production.create(owner, UUID.randomUUID(), new Create("渡口", draft,
                new Settings(Mode.CONTINUOUS, 2, 15, "16:9", "720P", false), true)).id();
    }

    private Control portraitApproval(UUID project, View pending, List<ShotTarget> sources) {
        var quote = production.quote(owner, project,
                new QuoteRequest(pending.basisVersion(), pending.version(), null, null, null, true, sources));
        assertThat(quote.items()).singleElement().satisfies(item -> {
            assertThat(item.targetId()).isEqualTo(sources.getFirst().shotId());
            assertThat(item.kind()).isEqualTo(Kind.KEYFRAME);
        });
        assertThat(quote.remaining()).isZero();
        return new Control(pending.basisVersion(), pending.version(), Action.APPROVE, null, null, null, null,
                quote.token(), null, null, true, sources, null, null);
    }

    @Test
    void approvesOneExistingPortraitThenQuotesItsExactVersionForTheRestOfTheSeason() {
        var project = castProject();
        var pending = finishSteps(project);
        var full = production.quote(owner, project,
                new QuoteRequest(pending.basisVersion(), pending.version(), null, null, null, true, null));
        assertThat(full.items()).hasSize(8);
        assertThat(full.lookOptions()).hasSize(1);
        var plan = full.lookOptions().getFirst();
        assertThat(plan.name()).isEqualTo("林汐");
        assertThat(plan.targets()).hasSize(5).doesNotContain(plan.source());
        var sources = List.of(plan.source());
        var before = workbenches.get(owner, project);
        assertThat(plan.source().shotId()).isEqualTo(before.document().episodes().getFirst().shots().get(2).id());
        var request = portraitApproval(project, pending, sources);
        assertThatThrownBy(() -> production.command(owner, project, UUID.randomUUID(),
                new Control(pending.basisVersion(), pending.version(), Action.APPROVE, null, null, null, null,
                        request.quoteToken(), null, null, true, null, null, null)))
                .isInstanceOfSatisfying(ApiProblemException.class,
                        problem -> assertThat(problem.code()).isEqualTo("COMIC_DRAMA_QUOTE_CHANGED"));
        for (List<ShotTarget> altered : List.of(List.<ShotTarget>of(), List.of(plan.source(), plan.source()),
                List.of(plan.targets().getFirst()), List.of(new ShotTarget(UUID.randomUUID(), plan.source().shotId()))))
            assertThatThrownBy(() -> production.quote(owner, project,
                    new QuoteRequest(pending.basisVersion(), pending.version(), null, null, null, true, altered)))
                    .isInstanceOf(ApiProblemException.class);
        assertThat(operations.list(owner, project, null, null)).isEmpty();
        assertThat(characters.profiles(owner, project)).isEmpty();

        var key = UUID.randomUUID();
        production.command(owner, project, key, request);
        var ready = finishSteps(project);
        assertThat(ready.status()).as("stage %s, problem %s", ready.stage(), ready.problem())
                .isEqualTo(Status.AWAITING_APPROVAL);
        assertThat(production.command(owner, project, key, request)).isEqualTo(ready);
        assertThat(operations.list(owner, project, null, null)).hasSize(1);
        var cast = characters.profiles(owner, project);
        assertThat(cast).hasSize(1);
        var profile = cast.getFirst();
        assertThat(profile.content().name()).isEqualTo("林汐");
        var version = profile.content().looks().getFirst().views().getFirst().versionId();
        var now = workbenches.get(owner, project).document();
        for (var ep : now.episodes())
            for (var shot : ep.shots()) {
                if (shot.id().equals(plan.source().shotId())) {
                    assertThat(shot.imageVersionId()).isEqualTo(version);
                    assertThat(shot.characterLooks()).isEmpty();
                } else {
                    assertThat(shot.imageVersionId()).isNull();
                    assertThat(shot.characterLooks()).singleElement().satisfies(look -> {
                        assertThat(look.characterId()).isEqualTo(profile.id());
                        assertThat(look.characterVersion()).isEqualTo(profile.version());
                    });
                }
            }
        var rest = production.quote(owner, project,
                new QuoteRequest(ready.basisVersion(), ready.version(), null, null, null, false, null));
        assertThat(rest.lookOptions()).isEmpty();
        assertThat(rest.items()).hasSize(8).filteredOn(item -> item.kind() == Kind.VIDEO).hasSize(6)
                .allSatisfy(item -> assertThat(item.details().inputVersionIds()).containsExactly(version));
        assertThat(workbenches.revision(owner, project, before.version())).isEqualTo(before);
        approve(project, ready);
        var completed = finishSteps(project);
        assertThat(completed.status()).as("stage %s, problem %s", completed.stage(), completed.problem())
                .isEqualTo(Status.COMPLETED);
        assertThat(operations.list(owner, project, null, Kind.VIDEO)).hasSize(6);
        assertThat(operations.list(owner, project, null, Kind.EXPORT)).hasSize(2);
    }

    @Test
    void respectsACreatorsCastingDecisionIfItArrivesWhileThePortraitRenders() {
        var project = castProject();
        var pending = finishSteps(project);
        var full = production.quote(owner, project,
                new QuoteRequest(pending.basisVersion(), pending.version(), null, null, null, true, null));
        var selected = List.of(full.lookOptions().getFirst().source());
        production.command(owner, project, UUID.randomUUID(), portraitApproval(project, pending, selected));
        coordinator.advanceOne();
        characters.save(owner, project, UUID.randomUUID(), new SaveCharacter(UUID.randomUUID(), 0,
                new CharacterContent("林汐", "手工设定", List.of(), null)));
        // Compare persisted profiles on both sides. PostgreSQL rounds the JVM clock to microseconds.
        var created = characters.profiles(owner, project).getFirst();
        worker.submitOnce("production-mock");
        var result = finishSteps(project);
        assertThat(result.status()).isEqualTo(Status.AWAITING_APPROVAL);
        assertThat(characters.profiles(owner, project)).containsExactly(created);
        assertThat(workbenches.get(owner, project).document().episodes()).flatExtracting(Episode::shots)
                .allMatch(shot -> shot.characterLooks().isEmpty());
        assertThat(operations.list(owner, project, null, null)).hasSize(1);
    }

    @Test
    void onlyAcceptsTheReviewedCastAndPersistsVoicesWithSuccessfulTakes() {
        var first = new Line(UUID.randomUUID(), "船票在你手里吗？", "阿岚", "", LineKind.DIALOGUE, null, null);
        var second = new Line(UUID.randomUUID(), "找到了。", "老周", "", LineKind.DIALOGUE, null, null);
        var manual = new Line(UUID.randomUUID(), "要开船了。", "乘务员", "pinned", LineKind.DIALOGUE, null, null);
        var scene = new Scene(UUID.randomUUID(), "码头", "", "", "船靠岸。", List.of(first, second, manual));
        var episode = new Episode(UUID.randomUUID(), "靠岸", "候船。", "", BigDecimal.valueOf(15), List.of(), List.of(scene),
                List.of(), null);
        var source = new Document("水墨", "", List.of(), List.of(episode), List.of());
        var project = production.create(owner, UUID.randomUUID(), new Create("港口", source,
                new Settings(Mode.CONTINUOUS, 1, 15, "16:9", "720P", false), true)).id();
        var pending = finishSteps(project);
        assertThat(pending.status()).as("stage %s, problem %s", pending.stage(), pending.problem())
                .isEqualTo(Status.AWAITING_APPROVAL);
        var manualQuote = production.quote(owner, project,
                new QuoteRequest(pending.basisVersion(), pending.version(), null, null, null, false, null));
        var proposed = production.quote(owner, project,
                new QuoteRequest(pending.basisVersion(), pending.version(), null, null, null, true, null));
        assertThat(manualQuote.items()).allMatch(item -> item.assignedVoice() == null);
        assertThat(proposed.token()).isNotEqualTo(manualQuote.token());
        var voices = proposed.items().stream().filter(item -> item.assignedVoice() != null)
                .collect(java.util.stream.Collectors.toMap(item -> item.targetId(), item -> item.assignedVoice()));
        assertThat(voices).containsOnlyKeys(first.id(), second.id());
        assertThat(voices.get(first.id())).isNotEqualTo(voices.get(second.id()));
        var mismatch = new Control(pending.basisVersion(), pending.version(), Action.APPROVE, null, null, null, null,
                proposed.token(), null, null, false, null, null, null);
        assertThatThrownBy(() -> production.command(owner, project, UUID.randomUUID(), mismatch))
                .isInstanceOfSatisfying(ApiProblemException.class,
                        problem -> assertThat(problem.code()).isEqualTo("COMIC_DRAMA_QUOTE_CHANGED"));
        assertThat(operations.list(owner, project, null, null)).isEmpty();
        assertThat(workbenches.get(owner, project).document().episodes().getFirst().scenes().getFirst().lines())
                .containsExactly(first, second, manual);
        var accept = new Control(pending.basisVersion(), pending.version(), Action.APPROVE, null, null, null, null,
                proposed.token(), null, null, true, null, null, null);
        production.command(owner, project, UUID.randomUUID(), accept);
        var done = finishSteps(project);
        assertThat(done.status()).as("stage %s, problem %s", done.stage(), done.problem()).isEqualTo(Status.COMPLETED);
        var lines = workbenches.get(owner, project).document().episodes().getFirst().scenes().getFirst().lines();
        assertThat(lines).extracting(Line::voice).containsExactly(voices.get(first.id()), voices.get(second.id()),
                "pinned");
        assertThat(lines).allMatch(line -> line.audioBasis().contains(line.voice()) && line.audioVersionId() != null);
        assertThat(operations.list(owner, project, null, null)).filteredOn(op -> op.kind() == Kind.DUBBING).hasSize(3);
    }

    @Test
    void changingASingleCaptionRendersOnlyItsEpisodeButChangingResolutionRendersBoth() throws Exception {
        var project = production.create(owner, UUID.randomUUID(), story(Mode.CONTINUOUS, 2)).id();
        approve(project, finishSteps(project));
        var done = finishSteps(project);
        assertThat(done.status()).isEqualTo(Status.COMPLETED);
        var snapshot = workbenches.get(owner, project);
        var episodes = snapshot.document().episodes();
        var first = episodes.getFirst();
        var second = episodes.getLast();
        var initial = new DramaMasterService.Request(owner, project, done.basisVersion(), done.version());
        assertThat(masters.manifest(initial).chapters()).hasSize(2)
                .allSatisfy(chapter -> assertThat(chapter.pictureAlerts()).isNotNull().isNotNegative());
        assertThatThrownBy(() -> masters.manifest(new DramaMasterService.Request(
                UUID.randomUUID(), project, done.basisVersion(), done.version())))
                .isInstanceOf(ApiProblemException.class);
        var original = operations.list(owner, project, first.id(), Kind.EXPORT).getFirst();
        assertThat(original.exportSettings()).isEqualTo(new ComicDramaOperations.FrozenOutput("720P", false));
        var edit = second.edit();
        var cue = new Caption(second.scenes().getFirst().lines().getFirst().id(), "The light fades.", 0, 600);
        var cut = new Edit(edit.clips(), edit.musicVersionId(), edit.musicVolume(), List.of(cue));
        var revised = new Episode(second.id(), second.title(), second.outline(), second.handoff(),
                second.targetSeconds(),
                second.sources(), second.scenes(), second.shots(), cut);
        var saved = workbenches.save(owner, project, snapshot.version(),
                snapshot.document().withEpisodes(List.of(first, revised)));
        assertThatThrownBy(() -> masters.manifest(initial)).isInstanceOfSatisfying(ApiProblemException.class,
                error -> assertThat(error.code()).isEqualTo("DRAMA_MASTER_CHANGED"));
        production.command(owner, project, UUID.randomUUID(), new Control(saved.version(), done.version(), Action.NEXT,
                Stage.EXPORT, done.settings(), null, null, null, null, null, false, null, null, null));
        var refreshed = finishSteps(project);
        assertThat(refreshed.status()).as("stage %s, problem %s", refreshed.stage(), refreshed.problem())
                .isEqualTo(Status.COMPLETED);
        assertThat(operations.list(owner, project, first.id(), Kind.EXPORT)).containsExactly(original);
        assertThat(operations.list(owner, project, second.id(), Kind.EXPORT)).hasSize(2);
        assertThat(operations.list(owner, project, null, Kind.VIDEO)).hasSize(6);
        assertThat(operations.list(owner, project, null, Kind.DUBBING)).hasSize(2);

        var revisedRequest = new DramaMasterService.Request(owner, project, refreshed.basisVersion(),
                refreshed.version());
        assertThat(masters.manifest(revisedRequest).durationMs()).isEqualTo(30_000);
        // The override changes the transcription. Voice activity still owns both time slots.
        assertThat(new String(masters.subtitles(revisedRequest), java.nio.charset.StandardCharsets.UTF_8))
                .contains("00:00:10,000 --> ", "00:00:25,000 --> ", "The light fades.");
        masters.movie(revisedRequest, (path, length) -> assertThat(length).isPositive());
        var resized = new Settings(Mode.CONTINUOUS, 2, 15, "16:9", "1080P", false);
        production.command(owner, project, UUID.randomUUID(), new Control(refreshed.basisVersion(), refreshed.version(),
                Action.NEXT, Stage.EXPORT, resized, null, null, null, null, null, false, null, null, null));
        var complete = finishSteps(project);
        assertThat(complete.status()).as("stage %s, problem %s", complete.stage(), complete.problem())
                .isEqualTo(Status.COMPLETED);
        assertThat(operations.list(owner, project, first.id(), Kind.EXPORT)).hasSize(2);
        assertThat(operations.list(owner, project, second.id(), Kind.EXPORT)).hasSize(3);
        assertThat(operations.list(owner, project, second.id(), Kind.EXPORT).getFirst().exportSettings())
                .isEqualTo(new ComicDramaOperations.FrozenOutput("1080P", false));
        assertThat(operations.list(owner, project, null, Kind.VIDEO))
                .allSatisfy(op -> assertThat(op.exportSettings()).isNull());
    }

    @Test
    void addedDialogueAfterExportRequiresOnlyItsLinkedPerformanceAndVoice() {
        UUID project = production.create(owner, UUID.randomUUID(), story(Mode.CONTINUOUS, 1)).id();
        approve(project, finishSteps(project));
        var complete = finishSteps(project);
        assertThat(complete.status()).isEqualTo(Status.COMPLETED);
        var snapshot = workbenches.get(owner, project);
        var episode = snapshot.document().episodes().getFirst();
        var scene = episode.scenes().getFirst();
        var extra = new Line(UUID.randomUUID(), "A ship!", "", "", LineKind.NARRATION, null, null);
        var revised = new Scene(scene.id(), scene.title(), scene.location(), scene.time(), scene.action(),
                List.of(scene.lines().getFirst(), extra));
        var update = new Episode(episode.id(), episode.title(), episode.outline(), episode.handoff(),
                episode.targetSeconds(),
                episode.sources(), List.of(revised, episode.scenes().getLast()), episode.shots(), episode.edit());
        var edited = workbenches.save(owner, project, snapshot.version(),
                snapshot.document().withEpisodes(List.of(update)));
        var request = new Control(edited.version(), complete.version(), Action.NEXT, Stage.EXPORT, complete.settings(),
                null, null, null, null, null, false, null, null, null);
        production.command(owner, project, UUID.randomUUID(), request);
        var ready = finishSteps(project);
        assertThat(ready.status()).as("Stopped: %s", ready.problem()).isEqualTo(Status.AWAITING_APPROVAL);
        var quote = production.quote(owner, project,
                new QuoteRequest(ready.basisVersion(), ready.version(), null, null, null, false, null));
        assertThat(quote.items()).extracting(item -> item.kind()).containsExactlyInAnyOrder(Kind.DUBBING, Kind.VIDEO);
        assertThat(quote.items()).filteredOn(item -> item.kind() == Kind.DUBBING).singleElement()
                .satisfies(item -> assertThat(item.targetId()).isEqualTo(extra.id()));
        assertThat(operations.list(owner, project, null, Kind.EXPORT)).hasSize(1);
        var current = workbenches.get(owner, project).document().episodes().getFirst();
        assertThat(current.shots()).flatExtracting(shot -> shot.lineIds()).containsOnlyOnce(extra.id());
        assertThat(current.edit()).isEqualTo(episode.edit());
        approve(project, ready);
        var second = finishSteps(project);
        var cut = workbenches.get(owner, project).document().episodes().getFirst();
        assertThat(second.problem()).as("Shot lengths and lines %s, cut lengths and rates %s. Stage %s, operations %s",
                cut.shots().stream().map(shot -> shot.durationMs() + "/" + shot.lineIds().size()).toList(),
                cut.edit().clips().stream().map(item -> item.durationMs() + "/" + item.rate()).toList(), second.stage(),
                operations.list(owner, project, null, null).stream()
                        .map(op -> op.kind() + "/" + op.status() + "/" + op.errorCode()).toList())
                .isNull();
        assertThat(second.status()).isEqualTo(Status.COMPLETED);
        assertThat(operations.list(owner, project, null, Kind.EXPORT)).hasSize(2);
    }

    private void approve(UUID id, View pending) {
        var quote = production.quote(owner, id,
                new QuoteRequest(pending.basisVersion(), pending.version(), null, null, null, false, null));
        production.command(owner, id, UUID.randomUUID(), new Control(pending.basisVersion(), pending.version(),
                Action.APPROVE, null, null, null, null, quote.token(), null, null, false, null, null, null));
    }

    @Test
    void motionModeFinishesWithOnlyVideoAndVoiceWhenTheSelectedModelCanStartFromText() {
        var source = story(Mode.CONTINUOUS, 1);
        var request = new Create(source.name(), source.document(),
                new Settings(Mode.CONTINUOUS, 1, 15, "16:9", "720P", false), true);
        UUID project = production.create(owner, UUID.randomUUID(), request).id();
        var pending = finishSteps(project);
        assertThat(pending.status()).isEqualTo(Status.AWAITING_APPROVAL);
        var quote = production.quote(owner, project,
                new QuoteRequest(pending.basisVersion(), pending.version(), null, null, null, false, null));
        assertThat(quote.deferredVideos()).isZero();
        assertThat(quote.items()).filteredOn(item -> item.kind() == Kind.VIDEO).hasSize(3);
        assertThat(quote.items()).noneMatch(item -> item.kind() == Kind.KEYFRAME);
        assertThat(operations.list(owner, project, null, null)).isEmpty();
        approve(project, pending);
        var done = finishSteps(project);
        assertThat(done.problem()).isNull();
        assertThat(done.status()).isEqualTo(Status.COMPLETED);
        var produced = workbenches.get(owner, project).document().episodes().getFirst();
        assertThat(produced.shots()).allSatisfy(shot -> {
            assertThat(shot.videoVersionId()).isNotNull();
            assertThat(shot.imageVersionId()).isNull();
        });
        assertThat(produced.edit().clips()).hasSize(3)
                .allSatisfy(clip -> assertThat(clip.kind().name()).isEqualTo("VIDEO"));
        var first = produced.edit().clips().getFirst();
        var poster = artifacts.requireVersionById(owner, project, first.versionId()).content().path("assetId").asText();
        assertThat(production.info(owner, project).coverAssetId()).isEqualTo(UUID.fromString(poster));
        assertThat(assets.metadata(owner, project, UUID.fromString(poster)).thumbnailKey()).isNotNull();
        assertThat(operations.list(owner, project, null, null)).hasSize(quote.items().size() + 1)
                .allSatisfy(op -> assertThat(op.status()).isEqualTo(Task.Status.SUCCEEDED));

    }

    private View control(UUID project, View current, Action action, Stage stage) {
        return production.command(owner, project, UUID.randomUUID(),
                new Control(current.basisVersion(), current.version(),
                        action, stage, current.settings(), null, null, null, null, null, false, null, null, null));
    }

    private View finishSteps(UUID project) {
        for (int i = 0; i < 60; i++) {
            var current = production.view(owner, project);
            if (current.status() != Status.RUNNING)
                return current;
            assertThat(coordinator.advanceOne()).isTrue();
            worker.submitOnce("production-mock");
        }
        throw new AssertionError("Series did not reach a checkpoint");
    }
}
