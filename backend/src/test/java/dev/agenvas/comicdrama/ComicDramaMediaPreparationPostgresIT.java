package dev.agenvas.comicdrama;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.argThat;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.doReturn;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.authentication;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.security.test.web.servlet.setup.SecurityMockMvcConfigurers.springSecurity;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;
import static org.springframework.test.web.servlet.setup.MockMvcBuilders.webAppContextSetup;

import dev.agenvas.shared.crypto.Sha256;
import dev.agenvas.artifact.application.ArtifactService;
import dev.agenvas.artifact.domain.Artifact;
import dev.agenvas.asset.application.AssetService;
import dev.agenvas.asset.application.MediaToolsProperties;
import dev.agenvas.asset.infrastructure.MediaToolRunner;
import dev.agenvas.bootstrap.AgenvasApplication;
import dev.agenvas.comicdrama.application.ComicDramaOperations;
import dev.agenvas.comicdrama.application.ComicDramaOperations.Kind;
import dev.agenvas.comicdrama.application.ComicDramaOperations.MediaRequest;
import dev.agenvas.comicdrama.application.ComicDramaService;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Caption;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Chapter;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Clip;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Document;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Edit;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Episode;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Line;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.LineKind;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Scene;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Shot;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Source;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.VisualKind;
import dev.agenvas.event.application.ProjectEventService;
import dev.agenvas.identity.application.AdminPrincipal;
import dev.agenvas.identity.application.IdentityService;
import dev.agenvas.project.application.ProjectService;
import dev.agenvas.project.domain.Project;
import dev.agenvas.provider.application.MediaCapabilityService;
import dev.agenvas.provider.application.MediaExecutionWorker;
import dev.agenvas.provider.application.MockImageAdapter;
import dev.agenvas.provider.domain.RunningHubDefinition;
import dev.agenvas.provider.domain.MediaPayload;
import dev.agenvas.provider.domain.Submission;
import dev.agenvas.shared.error.ApiProblemException;
import dev.agenvas.shared.error.ProviderFailureCodes;
import dev.agenvas.support.ComfyWorkflowFixture;
import dev.agenvas.task.application.TaskService;
import dev.agenvas.task.application.DirectMediaTaskService;
import dev.agenvas.task.application.TaskHistoryCleanupService;
import dev.agenvas.task.application.VideoCompositionService;
import dev.agenvas.task.domain.ProviderAttempt;
import dev.agenvas.task.domain.Task;
import java.awt.image.BufferedImage;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.math.BigDecimal;
import java.nio.file.Path;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.stream.IntStream;
import javax.imageio.ImageIO;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.test.annotation.DirtiesContext;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.web.context.WebApplicationContext;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.postgresql.PostgreSQLContainer;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.node.ObjectNode;

/** Real project and receipt persistence with the built-in mock providers and synthetic source media. */
@Testcontainers
@DirtiesContext(classMode = DirtiesContext.ClassMode.AFTER_CLASS)
@SpringBootTest(classes = AgenvasApplication.class, properties = {
        "agenvas.llm.scheduler-enabled=false", "agenvas.provider.media.scheduler-enabled=false"})
class ComicDramaMediaPreparationPostgresIT {
    @Container
    static final PostgreSQLContainer POSTGRES = new PostgreSQLContainer("postgres:17.11-alpine");
    @TempDir
    static Path storage;
    @TempDir
    Path verificationFrames;
    @DynamicPropertySource
    static void properties(DynamicPropertyRegistry r) {
        r.add("agenvas.storage.root", () -> storage.toString());
        r.add("agenvas.credentials.master-key-base64",
                () -> java.util.Base64.getEncoder().encodeToString(new byte[32]));
        r.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        r.add("spring.datasource.username", POSTGRES::getUsername);
        r.add("spring.datasource.password", POSTGRES::getPassword);
    }

    @Autowired
    IdentityService identities;
    @Autowired
    ProjectService projects;
    @Autowired
    ArtifactService artifacts;
    @Autowired
    AssetService assets;
    @Autowired
    ComicDramaService workbenches;
    @Autowired
    ComicDramaOperations operations;
    @Autowired
    MediaCapabilityService capabilities;
    @Autowired
    MediaExecutionWorker worker;
    @Autowired
    TaskService tasks;
    @Autowired
    DirectMediaTaskService directTasks;
    @Autowired
    ProjectEventService events;
    @Autowired
    TaskHistoryCleanupService historyCleanup;
    @Autowired
    MediaToolsProperties toolsProperties;
    @Autowired
    MediaToolRunner mediaTools;
    @Autowired
    VideoCompositionService compositions;
    @Autowired
    ObjectMapper mapper;
    @Autowired
    WebApplicationContext web;
    @MockitoSpyBean
    MockImageAdapter imageProvider;
    @Autowired
    org.springframework.jdbc.core.simple.JdbcClient jdbc;
    private static AdminPrincipal owner;

    @BeforeEach
    void setup() {
        if (owner == null)
            owner = identities.setup("comic-media-test", "synthetic-comic-media-password-123");
    }

    @Test
    void productionMetadataSurvivesAReopenAndSplittingDoesNotClearAnUnknownCharge() throws Exception {
        var f = fixture();
        var request = mediaRequest(f, Kind.KEYFRAME, f.shot(), Task.Kind.IMAGE_GENERATION);
        var original = generate(f, request, operations.quote(owner.userId(), f.project(), request));
        var old = workbenches.get(owner.userId(), f.project()).document();
        var first = old.episodes().getFirst();
        var scene = first.scenes().getFirst();
        var weather = new ComicDramaWorkspace.Scene(scene.id(), scene.title(), scene.location(), scene.time(),
                scene.action(), scene.lines(), List.of(), "Drizzle");
        var review = new ComicDramaWorkspace.Review(UUID.randomUUID(), f.shot(),
                ComicDramaWorkspace.ReviewKind.KEYFRAME,
                f.image(), ComicDramaWorkspace.Decision.REWORK, "Move the light",
                java.time.Instant.parse("2026-01-01T00:00:00Z"));
        var moved = new Episode(UUID.randomUUID(), "Next", "", "", BigDecimal.TEN, first.sources(), List.of(weather),
                first.shots(), null, List.of(review));
        var budget = new ComicDramaWorkspace.Budget(moved.id(), "CNY", "95.300001");
        var doc = new ComicDramaWorkspace.Document(old.style(), old.narrationVoice(), old.chapters(), List.of(moved),
                old.references(), old.narrativePreference(), List.of(budget))
                .withContinuity("Blue coat and silver clasp.");
        var both = new ComicDramaWorkspace.Document(old.style(), old.narrationVoice(), old.chapters(),
                List.of(first, moved), old.references(), old.narrativePreference(), List.of(budget));
        var legacy = workbenches.save(owner.userId(), f.project(), f.version(), both);
        assertThat(operations.list(owner.userId(), f.project(), moved.id(), Kind.KEYFRAME)).isEmpty();
        assertThat(operations.list(owner.userId(), f.project(), first.id(), Kind.KEYFRAME)).hasSize(1);
        var saved = workbenches.save(owner.userId(), f.project(), legacy.version(), doc);
        assertThat(workbenches.get(owner.userId(), f.project()).document()).isEqualTo(doc);
        assertThat(operations.list(owner.userId(), f.project(), moved.id(), null))
                .extracting(ComicDramaOperations.Operation::episodeId).containsExactly(f.episode());
        var next = new MediaRequest(saved.version(), moved.id(), request.kind(), request.targetId(),
                request.capabilityId(),
                request.expectedCapabilityVersion(), request.parameters(), null);
        assertThatThrownBy(() -> operations.quote(owner.userId(), f.project(), next))
                .isInstanceOfSatisfying(ApiProblemException.class,
                        failure -> assertThat(failure.code()).isEqualTo("COMIC_DRAMA_MEDIA_ACTIVE"));
        jdbc.sql("update task set status='UNKNOWN', error_code='PROVIDER_SUBMISSION_UNKNOWN' where id=:id")
                .param("id", original.taskId()).update();
        var quote = operations.quote(owner.userId(), f.project(), next);
        assertThat(quote.mayDuplicate()).isTrue();
        assertThat(quote.details().prompt()).contains("Drizzle", "Blue coat and silver clasp.")
                .doesNotContain("Move the light");
        assertThat(taskCount(f.project())).isOne();
    }

    @Test
    void quotesAndRoutesEachAcceptedResultWithoutCanvasCards() throws Exception {
        var fixture = fixture();
        var keyframe = mediaRequest(fixture, Kind.KEYFRAME, fixture.shot(), Task.Kind.IMAGE_GENERATION);
        var video = mediaRequest(fixture, Kind.VIDEO, fixture.shot(), Task.Kind.VIDEO_GENERATION);
        var voice = mediaRequest(fixture, Kind.DUBBING, fixture.line(), Task.Kind.AUDIO_GENERATION);
        var imageQuote = operations.quote(owner.userId(), fixture.project(), keyframe);
        var videoQuote = operations.quote(owner.userId(), fixture.project(), video);
        var audioQuote = operations.quote(owner.userId(), fixture.project(), voice);
        assertThat(imageQuote.details().inputVersionIds()).containsExactly(fixture.image());
        assertThat(videoQuote.details().inputVersionIds()).containsExactly(fixture.image());
        assertThat(videoQuote.details().durationSeconds()).isEqualTo(2);
        assertThat(audioQuote.details().inputVersionIds()).isEmpty();
        assertThat(audioQuote.details().prompt()).isEqualTo("The rain stopped.");
        assertThat(operations.list(owner.userId(), fixture.project(), fixture.episode(), null)).isEmpty();
        assertThat(jdbc.sql("select count(*) from canvas_item where project_id=:project")
                .param("project", fixture.project()).query(Long.class).single()).isZero();
        assertThat(taskCount(fixture.project())).isZero();

        var imageTask = generate(fixture, keyframe, imageQuote);
        assertThatThrownBy(() -> operations.generate(owner.userId(), fixture.project(), UUID.randomUUID(),
                new MediaRequest(keyframe.expectedVersion(), keyframe.episodeId(), keyframe.kind(), keyframe.targetId(),
                        keyframe.capabilityId(), keyframe.expectedCapabilityVersion(), keyframe.parameters(),
                        imageQuote.token())))
                .isInstanceOfSatisfying(ApiProblemException.class,
                        failure -> assertThat(failure.code()).isEqualTo("COMIC_DRAMA_MEDIA_ACTIVE"));
        var videoTask = generate(fixture, video, videoQuote);
        var audioTask = generate(fixture, voice, audioQuote);
        assertThat(taskCount(fixture.project())).isEqualTo(3);
        assertThat(input(fixture, imageTask).at("/mediaInput/parameters/generationCount").asInt()).isEqualTo(1);
        assertThat(input(fixture, videoTask).at("/mediaInput/images/0/versionId").asText())
                .isEqualTo(fixture.image().toString());
        assertThat(input(fixture, videoTask).at("/mediaInput/images/0/role").asText()).isEqualTo("START_FRAME");
        assertThat(input(fixture, audioTask).at("/mediaInput/parameters/speaker").asText()).isEqualTo("demo_voice");
        for (int iteration = 0; iteration < 3; iteration++)
            assertThat(worker.submitOnce("comic-media-test")).isEqualTo(1);
        var operationsForEpisode = operations.list(owner.userId(), fixture.project(), fixture.episode(), null);
        assertThat(jdbc.sql("select count(*) from canvas_item where project_id=:project")
                .param("project", fixture.project()).query(Long.class).single()).isZero();
        assertThat(operationsForEpisode).hasSize(3).allSatisfy(operation -> {
            assertThat(operation.status()).withFailMessage("Mock asset failed: %s", operation.errorCode())
                    .isEqualTo(Task.Status.SUCCEEDED);
            assertThat(operation.resultVersionId()).isNotNull();
            assertThat(operation.resultAssetId()).isNotNull();
            assertThat(operation.targetId())
                    .isEqualTo(operation.kind() == Kind.DUBBING ? fixture.line() : fixture.shot());
        });
        var original = workbenches.get(owner.userId(), fixture.project());
        assertThat(original.document().episodes().getFirst().shots().getFirst().imageVersionId())
                .isEqualTo(fixture.image());
        assertThat(original.document().episodes().getFirst().scenes().getFirst().lines().getFirst().audioVersionId())
                .isNull();
    }

    @Test
    void usesSeriesFormatForMappedComfyDimensionsAndKeepsFixedWorkflowDimensions() throws Exception {
        var fixture = fixture(Project.AspectRatio.LANDSCAPE_16_9);
        var connection = capabilities.createConnection("Synthetic comic ComfyUI", "http://127.0.0.1:8188");
        var settings = ComfyWorkflowFixture.settings(mapper, true, true);
        var mapped = capabilities.publishCapability(connection.id(), "Mapped dimensions", "COMFY_VIDEO_V1", settings);
        var request = new MediaRequest(fixture.version(), fixture.episode(), Kind.VIDEO, fixture.shot(), mapped.id(),
                mapped.currentVersion(), null, null);
        var provider = inspectWorkflowInput(fixture, request).at("/mediaInput/providerParameters");
        assertThat(provider.path("height").asInt()).isEqualTo(360);
        assertThat(provider.path("width").asInt()).isEqualTo(640);

        var bindings = settings.withObject("comfyWorkflow").withArray("bindings");
        for (int i = bindings.size() - 1; i >= 0; i--)
            if (List.of("WIDTH", "HEIGHT").contains(bindings.get(i).path("source").asText()))
                bindings.remove(i);
        var fixed = capabilities.publishCapability(connection.id(), "Fixed dimensions", "COMFY_VIDEO_V1", settings);
        var unsupported = new MediaRequest(fixture.version(), fixture.episode(), Kind.VIDEO, fixture.shot(), fixed.id(),
                fixed.currentVersion(), mapper.createObjectNode().put("aspectRatio", "9:16"), null);
        assertThatThrownBy(() -> operations.quote(owner.userId(), fixture.project(), unsupported))
                .isInstanceOfSatisfying(ApiProblemException.class,
                        failure -> assertThat(failure.code()).isEqualTo("COMIC_DRAMA_INVALID"));
        assertThat(taskCount(fixture.project())).isEqualTo(1);
        var fixedRequest = new MediaRequest(fixture.version(), fixture.episode(), Kind.VIDEO, fixture.shot(),
                fixed.id(),
                fixed.currentVersion(), null, null);
        var fixedInput = inspectWorkflowInput(fixture, fixedRequest);
        assertThat(fixedInput.at("/mediaInput/providerParameters/width").asInt()).isEqualTo(640);
        assertThat(fixedInput.at("/mediaInput/providerParameters/height").asInt()).isEqualTo(640);
    }

    @Test
    void usesAPublishedAspectRatioWhenAutoDlTierHasNoPortraitOption() throws Exception {
        var fixture = fixture();
        var connection = capabilities.createConnection("comic-autodl-landscape", "Synthetic comic AutoDL", "AUTODL",
                null, "synthetic-test-key");
        var settings = mapper.readTree("""
                {"workflowId":"comic_landscape", "workflowDefinition":{
                  "schemaVersion":1,"id":"comic_landscape","label":"Landscape reference","minimumSeconds":1,
                  "maximumSeconds":5,"promptLimit":10000,"mode":"GENERAL_REFERENCE","imageFields":["ref_image_0"],
                  "audioFields":[],"minimumImages":1,"minimumAudios":0,"resolutions":["720p横(1280*720)"],
                  "defaultResolution":"720p","supportsSeed":false}}
                """);
        var landscape = capabilities.publishCapability(connection.id(), "Landscape-only workflow", "AUTODL_COMFY_VIDEO",
                settings);
        var request = new MediaRequest(fixture.version(), fixture.episode(), Kind.VIDEO, fixture.shot(), landscape.id(),
                landscape.currentVersion(), null, null);
        var forced = new MediaRequest(fixture.version(), fixture.episode(), Kind.VIDEO, fixture.shot(), landscape.id(),
                landscape.currentVersion(), mapper.createObjectNode().put("aspectRatio", "9:16"), null);
        assertThatThrownBy(() -> operations.quote(owner.userId(), fixture.project(), forced))
                .isInstanceOfSatisfying(ApiProblemException.class,
                        failure -> assertThat(failure.code()).isEqualTo("PROVIDER_UNSUPPORTED_INPUT"));
        assertThat(taskCount(fixture.project())).isZero();
        assertThat(inspectWorkflowInput(fixture, request).at("/mediaInput/providerParameters/resolution").asText())
                .isEqualTo("720p横(1280*720)");
    }

    @Test
    void preservesAnExplicitPublishedWorkflowImageSlot() throws Exception {
        var fixture = fixture();
        var connection = capabilities.createConnection("comic-runninghub-slots", "Synthetic comic RunningHub",
                "RUNNINGHUB", "https://www.runninghub.ai", "synthetic-test-key");
        var settings = mapper.readTree("""
                {"runningHub":{"schemaVersion":1,"protocolVersion":"V2","targetType":"WORKFLOW","targetId":"123456",
                "usePersonalQueue":false,"addMetadata":false,"fields":[
                {"key":"reference","label":"Reference","type":"IMAGE","required":false,"advanced":false,
                "nodeId":"1","fieldName":"image"},
                {"key":"still","label":"Still","type":"IMAGE","required":true,"advanced":false,
                "nodeId":"2","fieldName":"image"}],
                "outputs":[{"kind":"VIDEO","primary":true,"maxCount":1}]}}
                """);
        var workflow = capabilities.publishCapability(connection.id(), "Named image slots", "RUNNINGHUB_VIDEO",
                settings);
        var wrongType = mapper.createObjectNode();
        wrongType.putArray(RunningHubDefinition.VALUES_PROPERTY);
        var malformed = new MediaRequest(fixture.version(), fixture.episode(), Kind.VIDEO, fixture.shot(),
                workflow.id(),
                workflow.currentVersion(), wrongType, null);
        assertThatThrownBy(() -> operations.quote(owner.userId(), fixture.project(), malformed))
                .isInstanceOfSatisfying(ApiProblemException.class,
                        failure -> assertThat(failure.code()).isEqualTo("COMIC_DRAMA_INVALID"));
        var parameters = mapper.createObjectNode();
        parameters.putObject(RunningHubDefinition.VALUES_PROPERTY).put("still", fixture.image().toString());
        var request = new MediaRequest(fixture.version(), fixture.episode(), Kind.VIDEO, fixture.shot(), workflow.id(),
                workflow.currentVersion(), parameters, null);
        var values = inspectWorkflowInput(fixture, request).at("/mediaInput/parameters/dynamicValues");
        assertThat(values.path("still").asText()).isEqualTo(fixture.image().toString());
        assertThat(values.has("reference")).isFalse();
    }

    @Test
    void coalescedExportCommandReplaysTheOriginalAfterWorkspaceChanges() throws Exception {
        var fixture = fixture();
        var initial = workbenches.get(owner.userId(), fixture.project());
        var doc = initial.document();
        var episode = doc.episodes().getFirst();
        var scene = episode.scenes().getFirst();
        var original = episode.shots().getFirst();
        String basis = Sha256
                .hex(mapper.writeValueAsString(List.of(doc.style(), original.title(), original.description(),
                        original.framing(), original.referenceVersionIds(),
                        List.of(scene.title(), scene.location(), scene.time(), scene.action()), List.of())));
        var take = produce(fixture, Kind.VIDEO, original.id(), Task.Kind.VIDEO_GENERATION);
        var shot = new Shot(original.id(), scene.id(), original.title(), original.description(), original.framing(),
                original.durationMs(), List.of(), fixture.image(), take, original.referenceVersionIds(), basis,
                null, null, basis);
        var edit = new Edit(
                List.of(new Clip(shot.id(), VisualKind.VIDEO, take, 0, shot.durationMs(), false)),
                null, BigDecimal.ZERO, List.of());
        var selected = withSelections(episode, scene, List.of(), List.of(shot), edit);
        var staged = workbenches.save(owner.userId(), fixture.project(), initial.version(),
                new Document(doc.style(), doc.narrationVoice(), doc.chapters(), List.of(selected), doc.references()));
        var request = new ComicDramaOperations.Export(staged.version(), episode.id(), composition(selected), false);
        var primary = operations.export(owner.userId(), fixture.project(), UUID.randomUUID(), request);
        UUID alias = UUID.randomUUID();
        assertThat(operations.export(owner.userId(), fixture.project(), alias, request).taskId())
                .isEqualTo(primary.taskId());
        var revised = workbenches.save(owner.userId(), fixture.project(), staged.version(),
                new Document("New ink style", doc.narrationVoice(), doc.chapters(), List.of(selected),
                        doc.references()));
        assertThat(revised.version()).isGreaterThan(staged.version());

        assertThat(operations.get(owner.userId(), fixture.project(), alias).id()).isEqualTo(primary.id());
        assertThat(operations.export(owner.userId(), fixture.project(), alias, request).taskId())
                .isEqualTo(primary.taskId());
        var changed = new ComicDramaOperations.Export(staged.version(), episode.id(), composition(selected), true);
        assertThatThrownBy(() -> operations.export(owner.userId(), fixture.project(), alias, changed))
                .isInstanceOfSatisfying(ApiProblemException.class,
                        failure -> assertThat(failure.code()).isEqualTo("IDEMPOTENCY_CONFLICT"));
        assertThat(operations.list(owner.userId(), fixture.project(), episode.id(), Kind.EXPORT)).hasSize(1);
        assertThat(taskCount(fixture.project())).isEqualTo(2);
        directTasks.cancelQueued(owner.userId(), fixture.project(), primary.taskId());
    }

    @Test
    void staleOrUnconfirmedQuoteLeavesNeitherTasksNorMediaCards() throws Exception {
        var fixture = fixture();
        var request = mediaRequest(fixture, Kind.KEYFRAME, fixture.shot(), Task.Kind.IMAGE_GENERATION);
        var quote = operations.quote(owner.userId(), fixture.project(), request);
        assertThatThrownBy(() -> operations.generate(owner.userId(), fixture.project(), UUID.randomUUID(),
                confirmed(request, "different-quote"))).isInstanceOf(ApiProblemException.class)
                .extracting("code").isEqualTo("COMIC_DRAMA_QUOTE_CHANGED");
        var saved = workbenches.get(owner.userId(), fixture.project());
        var doc = saved.document();
        workbenches.save(owner.userId(), fixture.project(), saved.version(), new ComicDramaWorkspace.Document(
                "Dramatic night", doc.narrationVoice(), doc.chapters(), doc.episodes(), doc.references()));
        assertThatThrownBy(() -> operations.generate(owner.userId(), fixture.project(), UUID.randomUUID(),
                confirmed(request, quote.token()))).isInstanceOf(ApiProblemException.class)
                .extracting("code").isEqualTo("COMIC_DRAMA_VERSION_CONFLICT");
        assertThat(taskCount(fixture.project())).isZero();
        assertThat(jdbc.sql("select count(*) from canvas_item where project_id=:project")
                .param("project", fixture.project()).query(Long.class).single()).isZero();
    }

    @Test
    void queuedOperationCanBeCanceledThroughTheExistingTaskApiAndReadWithoutCreatingAnythingElse() throws Exception {
        var fixture = fixture();
        var request = mediaRequest(fixture, Kind.KEYFRAME, fixture.shot(), Task.Kind.IMAGE_GENERATION);
        var accepted = generate(fixture, request, operations.quote(owner.userId(), fixture.project(), request));
        assertThat(operations.get(owner.userId(), fixture.project(), accepted.id()).status())
                .isEqualTo(Task.Status.READY);
        assertThat(directTasks.cancelQueued(owner.userId(), fixture.project(), accepted.taskId()).status())
                .isEqualTo(Task.Status.CANCELED);
        var canceled = operations.get(owner.userId(), fixture.project(), accepted.id());
        assertThat(canceled.status()).isEqualTo(Task.Status.CANCELED);
        assertThat(canceled.results()).isEmpty();
        assertThat(worker.submitOnce("comic-media-cancel-test")).isZero();
        assertThat(taskCount(fixture.project())).isEqualTo(1);
        var other = projects.createComicDrama(owner.userId(), "Unrelated");
        assertThatThrownBy(() -> operations.get(owner.userId(), other.id(), accepted.id()))
                .isInstanceOf(ApiProblemException.class).extracting("code").isEqualTo("RESOURCE_NOT_FOUND");
    }

    @Test
    void unknownRequiresFreshQuoteAndExplicitDuplicateCostConfirmation() throws Exception {
        var fixture = fixture();
        var request = mediaRequest(fixture, Kind.KEYFRAME, fixture.shot(), Task.Kind.IMAGE_GENERATION);
        var firstQuote = operations.quote(owner.userId(), fixture.project(), request);
        var original = generate(fixture, request, firstQuote);
        jdbc.sql("update task set status='UNKNOWN', error_code='PROVIDER_SUBMISSION_UNKNOWN' where id=:id")
                .param("id", original.taskId()).update();
        assertThat(operations.get(owner.userId(), fixture.project(), original.id()).status())
                .isEqualTo(Task.Status.UNKNOWN);
        assertThat(taskCount(fixture.project())).isOne();

        var warning = operations.quote(owner.userId(), fixture.project(), request);
        assertThat(warning.mayDuplicate()).isTrue();
        assertThat(warning.token()).isNotEqualTo(firstQuote.token());
        var withoutConsent = new MediaRequest(request.expectedVersion(), request.episodeId(), request.kind(),
                request.targetId(), request.capabilityId(), request.expectedCapabilityVersion(), request.parameters(),
                warning.token());
        UUID command = UUID.randomUUID();
        assertThatThrownBy(() -> operations.generate(owner.userId(), fixture.project(), command, withoutConsent))
                .isInstanceOfSatisfying(ApiProblemException.class,
                        failure -> assertThat(failure.code()).isEqualTo("COMIC_DRAMA_UNKNOWN_NOT_CONFIRMED"));
        assertThat(taskCount(fixture.project())).isOne();
        var confirmed = new MediaRequest(request.expectedVersion(), request.episodeId(), request.kind(),
                request.targetId(), request.capabilityId(), request.expectedCapabilityVersion(), request.parameters(),
                warning.token(), true);
        var replacement = operations.generate(owner.userId(), fixture.project(), command, confirmed);
        assertThat(replacement.taskId()).isNotEqualTo(original.taskId());
        assertThat(operations.generate(owner.userId(), fixture.project(), command, confirmed).taskId())
                .isEqualTo(replacement.taskId());
        assertThat(operations.get(owner.userId(), fixture.project(), original.id()).status())
                .isEqualTo(Task.Status.UNKNOWN);
        assertThat(taskCount(fixture.project())).isEqualTo(2);
        assertThat(worker.submitOnce("comic-replacement-media")).isEqualTo(1);
        assertThat(operations.get(owner.userId(), fixture.project(), replacement.id()).status())
                .isEqualTo(Task.Status.SUCCEEDED);

        var retryForTesting = operations.generate(owner.userId(), fixture.project(), UUID.randomUUID(), confirmed);
        jdbc.sql("update task set status='FAILED', error_code='PROVIDER_REJECTED', completed_at=now() where id=:id")
                .param("id", retryForTesting.taskId()).update();
        var afterFailure = operations.quote(owner.userId(), fixture.project(), request);
        assertThat(afterFailure.mayDuplicate()).isTrue();
        assertThat(operations.get(owner.userId(), fixture.project(), original.id()).status())
                .isEqualTo(Task.Status.UNKNOWN);
        assertThatThrownBy(
                () -> operations.generate(owner.userId(), fixture.project(), UUID.randomUUID(), withoutConsent))
                .isInstanceOfSatisfying(ApiProblemException.class,
                        failure -> assertThat(failure.code()).isEqualTo("COMIC_DRAMA_UNKNOWN_NOT_CONFIRMED"));
        assertThat(taskCount(fixture.project())).isEqualTo(3);
    }

    @Test
    void mixedBatchReloadRechecksWithoutSubmissionAndRetriesOnlyTheFailedShot() throws Exception {
        var fixture = fixture();
        var initial = workbenches.get(owner.userId(), fixture.project());
        var document = initial.document();
        var episode = document.episodes().getFirst();
        var scene = episode.scenes().getFirst();
        var shots = List.of("Rejected panel", "Uncertain panel", "Slow panel").stream()
                .map(title -> new Shot(UUID.randomUUID(), scene.id(), title, "A lantern", "Close-up", 2_000,
                        List.of(), fixture.image(), null, List.of(), null))
                .toList();
        var originalEpisode = withSelections(episode, scene, scene.lines(), shots, null);
        long basisVersion = workbenches.save(owner.userId(), fixture.project(), initial.version(),
                new Document(document.style(), document.narrationVoice(), document.chapters(),
                        List.of(originalEpisode), document.references()))
                .version();
        var binding = capabilities.defaultFor(Task.Kind.IMAGE_GENERATION);
        var requests = shots.stream().map(shot -> new MediaRequest(basisVersion, episode.id(), Kind.KEYFRAME,
                shot.id(), binding.capabilityId(), binding.capabilityVersion(), null, null)).toList();
        var quotes = requests.stream().map(request -> operations.quote(owner.userId(), fixture.project(), request))
                .toList();
        assertThat(taskCount(fixture.project())).isZero();
        var commands = List.of(UUID.randomUUID(), UUID.randomUUID(), UUID.randomUUID());
        var accepted = IntStream.range(0, 3).mapToObj(index -> operations.generate(owner.userId(), fixture.project(),
                commands.get(index), confirmed(requests.get(index), quotes.get(index).token()))).toList();
        assertThat(accepted).hasSize(3)
                .allSatisfy(operation -> assertThat(operation.status()).isEqualTo(Task.Status.READY));
        var rejected = accepted.get(0);
        var unknown = accepted.get(1);
        var slow = accepted.get(2);

        doReturn(new Submission.Rejected(ProviderFailureCodes.OPENAI_IMAGE_REJECTED)).when(imageProvider)
                .submit(argThat(attempt -> attempt.lease().id().equals(rejected.taskId())));
        doReturn(new Submission.Unknown(ProviderFailureCodes.RESPONSE_LOST)).when(imageProvider)
                .submit(argThat(attempt -> attempt.lease().id().equals(unknown.taskId())));
        var submitting = new CountDownLatch(1);
        var finish = new CountDownLatch(1);
        doAnswer(invocation -> {
            submitting.countDown();
            assertThat(finish.await(10, TimeUnit.SECONDS)).isTrue();
            return invocation.callRealMethod();
        }).when(imageProvider).submit(argThat(attempt -> attempt.lease().id().equals(slow.taskId())));

        assertThat(worker.submitOnce("mixed-batch-rejected")).isEqualTo(1);
        assertThat(worker.submitOnce("mixed-batch-unknown")).isEqualTo(1);
        assertThat(tasks.get(owner.userId(), fixture.project(), rejected.taskId()).status())
                .isEqualTo(Task.Status.FAILED);
        assertThat(tasks.get(owner.userId(), fixture.project(), unknown.taskId()).status())
                .isEqualTo(Task.Status.UNKNOWN);
        UUID manualVersion;
        long editedVersion;
        try (var executor = Executors.newVirtualThreadPerTaskExecutor()) {
            var response = executor.submit(() -> worker.submitOnce("mixed-batch-slow"));
            try {
                assertThat(submitting.await(10, TimeUnit.SECONDS)).isTrue();
                assertThat(tasks.get(owner.userId(), fixture.project(), slow.taskId()).status())
                        .isEqualTo(Task.Status.SUBMITTING);
                var source = artifacts.requireVersionById(owner.userId(), fixture.project(), fixture.image());
                manualVersion = artifacts.create(owner.userId(), fixture.project(), Artifact.Kind.IMAGE,
                        "Manually chosen still", source.content()).resourceDefaultVersion().id();
                var shot = shots.get(2);
                var editedShot = new Shot(shot.id(), scene.id(), "Manually selected version", shot.description(),
                        shot.framing(), shot.durationMs(), shot.lineIds(), manualVersion, null, List.of(), null);
                var editedEpisode = withSelections(episode, scene, scene.lines(),
                        List.of(shots.get(0), shots.get(1), editedShot), null);
                editedVersion = workbenches.save(owner.userId(), fixture.project(), basisVersion,
                        new Document(document.style(), document.narrationVoice(), document.chapters(),
                                List.of(editedEpisode), document.references()))
                        .version();
            } finally {
                finish.countDown();
            }
            assertThat(response.get(15, TimeUnit.SECONDS)).isEqualTo(1);
        }

        var mvc = webAppContextSetup(web).apply(springSecurity()).build();
        var auth = authentication(new UsernamePasswordAuthenticationToken(owner, null, List.of()));
        String path = "/api/v1/drama-studio/" + fixture.project() + "/operations";
        var reloaded = mapper.readTree(mvc.perform(get(path).with(auth).param("episodeId", episode.id().toString()))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString());
        assertThat(reloaded.valueStream().map(item -> item.path("status").asText()).toList())
                .containsExactlyInAnyOrder("FAILED", "UNKNOWN", "SUCCEEDED");
        var rechecked = mapper.readTree(mvc.perform(get(path + "/" + unknown.id()).with(auth))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString());
        assertThat(rechecked.path("errorCode").asText()).isEqualTo(ProviderFailureCodes.RESPONSE_LOST);
        assertThat(rechecked.path("results")).isEmpty();
        assertThat(tasks.listProviderAttempts(owner.userId(), fixture.project(), unknown.taskId()))
                .singleElement()
                .satisfies(attempt -> assertThat(attempt.status()).isEqualTo(ProviderAttempt.Status.UNKNOWN));
        assertThat(taskCount(fixture.project())).isEqualTo(3);
        verify(imageProvider, times(3)).submit(any());
        verify(imageProvider, never()).reconcile(any());

        var completed = operations.get(owner.userId(), fixture.project(), slow.id());
        assertThat(completed.targetId()).isEqualTo(shots.get(2).id());
        assertThat(completed.basisVersion()).isEqualTo(basisVersion);
        assertThat(completed.results()).singleElement().satisfies(result -> {
            assertThat(result.versionId()).isNotIn(fixture.image(), manualVersion);
            assertThat(artifacts.requireVersionById(owner.userId(), fixture.project(), result.versionId())
                    .content().path("sourceTaskId").asText()).isEqualTo(slow.taskId().toString());
        });
        assertThat(workbenches.get(owner.userId(), fixture.project()).document().episodes().getFirst()
                .shots().get(2).imageVersionId()).isEqualTo(manualVersion);

        var failedOnly = new MediaRequest(editedVersion, episode.id(), Kind.KEYFRAME, rejected.targetId(),
                binding.capabilityId(), binding.capabilityVersion(), null, null);
        var replacement = generate(fixture, failedOnly,
                operations.quote(owner.userId(), fixture.project(), failedOnly));
        assertThat(worker.submitOnce("mixed-batch-failed-retry")).isEqualTo(1);
        assertThat(replacement.targetId()).isEqualTo(rejected.targetId());
        assertThat(operations.get(owner.userId(), fixture.project(), replacement.id()).status())
                .isEqualTo(Task.Status.SUCCEEDED);
        for (int index = 0; index < commands.size(); index++) {
            assertThat(operations.generate(owner.userId(), fixture.project(), commands.get(index),
                    confirmed(requests.get(index), quotes.get(index).token())).taskId())
                    .isEqualTo(accepted.get(index).taskId());
        }
        assertThat(operations.get(owner.userId(), fixture.project(), unknown.id()).status())
                .isEqualTo(Task.Status.UNKNOWN);
        assertThat(taskCount(fixture.project())).isEqualTo(4);
        assertThat(worker.submitOnce("mixed-batch-no-extra-submit")).isZero();
        verify(imageProvider, times(4)).submit(any());
        verify(imageProvider, never()).reconcile(any());
    }

    @Test
    void acceptedBlockedReceiptGuardsDuplicateSpendAndResumesOnlyTheOriginalPoll() throws Exception {
        var fixture = fixture();
        var request = mediaRequest(fixture, Kind.KEYFRAME, fixture.shot(), Task.Kind.IMAGE_GENERATION);
        var operation = generate(fixture, request, operations.quote(owner.userId(), fixture.project(), request));
        String originalProviderId = "synthetic-accepted-comic-provider-id";
        doReturn(new Submission.Accepted(originalProviderId)).when(imageProvider).submit(any());
        var bytes = new ByteArrayOutputStream();
        assertThat(ImageIO.write(new BufferedImage(32, 32, BufferedImage.TYPE_INT_RGB), "png", bytes)).isTrue();
        var polls = new AtomicInteger();
        doAnswer(invocation -> polls.incrementAndGet() <= 6
                ? new Submission.Unknown(ProviderFailureCodes.RESPONSE_LOST)
                : new Submission.Completed(
                        new MediaPayload(new ByteArrayInputStream(bytes.toByteArray()), "image/png")))
                .when(imageProvider)
                .reconcile(argThat(attempt -> originalProviderId.equals(attempt.originalRequestId())));
        assertThat(worker.submitOnce("comic-original-submit")).isEqualTo(1);
        for (int attempt = 0; attempt < 6; attempt++) {
            assertThat(jdbc.sql("update task set next_action_at=now() - interval '1 second' where id=:id")
                    .param("id", operation.taskId()).update()).isOne();
            assertThat(worker.pollOnce("comic-exhaust-poll")).isEqualTo(1);
        }

        var blocked = tasks.get(owner.userId(), fixture.project(), operation.taskId());
        assertThat(blocked.status()).isEqualTo(Task.Status.BLOCKED);
        assertThat(blocked.errorCode()).isEqualTo("PROVIDER_POLL_RETRY_EXHAUSTED");
        assertThat(blocked.providerRequestId()).isEqualTo(originalProviderId);
        var warning = operations.quote(owner.userId(), fixture.project(), request);
        assertThat(warning.mayDuplicate()).isTrue();
        assertThatThrownBy(() -> operations.generate(owner.userId(), fixture.project(), UUID.randomUUID(),
                confirmed(request, warning.token()))).isInstanceOfSatisfying(ApiProblemException.class,
                        failure -> assertThat(failure.code()).isEqualTo("COMIC_DRAMA_UNKNOWN_NOT_CONFIRMED"));
        assertThat(taskCount(fixture.project())).isOne();

        var mvc = webAppContextSetup(web).apply(springSecurity()).build();
        var auth = authentication(new UsernamePasswordAuthenticationToken(owner, null, List.of()));
        String suffix = "/operations/" + operation.id();
        String path = "/api/v1/drama-studio/" + fixture.project() + suffix;
        var receipt = mapper.readValue(mvc.perform(get(path).with(auth)).andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString(), ComicDramaOperations.Operation.class);
        assertThat(receipt.pollRecoveryVersion()).isEqualTo(blocked.version());
        assertThat(polls).hasValue(6);
        var foreign = projects.createComicDrama(owner.userId(), "Another comic");
        String command = "{\"expectedTaskVersion\":" + blocked.version() + "}";
        mvc.perform(post("/api/v1/drama-studio/" + foreign.id() + suffix + "/resume-poll").with(auth).with(csrf())
                .contentType("application/json").content(command)).andExpect(status().isNotFound());
        mvc.perform(post(path + "/resume-poll").with(auth).with(csrf()).contentType("application/json")
                .content("{\"expectedTaskVersion\":" + (blocked.version() - 1) + "}"))
                .andExpect(status().isConflict());
        assertThat(tasks.get(owner.userId(), fixture.project(), operation.taskId())).isEqualTo(blocked);

        var waiting = mapper.readValue(mvc.perform(post(path + "/resume-poll").with(auth).with(csrf())
                .contentType("application/json").content(command)).andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString(), ComicDramaOperations.Operation.class);
        assertThat(waiting.taskId()).isEqualTo(operation.taskId());
        assertThat(waiting.status()).isEqualTo(Task.Status.WAITING_PROVIDER);
        assertThat(waiting.pollRecoveryVersion()).isNull();
        var waitingTask = tasks.get(owner.userId(), fixture.project(), operation.taskId());
        assertThat(waitingTask.providerRequestId()).isEqualTo(originalProviderId);
        assertThat(waitingTask.input()).isEqualTo(blocked.input());
        assertThat(waitingTask.attemptNo()).isEqualTo(blocked.attemptNo());
        assertThat(jdbc.sql("select failure_count from task_provider_poll_retry where task_id=:id")
                .param("id", operation.taskId()).query(Integer.class).optional()).isEmpty();
        mvc.perform(post(path + "/resume-poll").with(auth).with(csrf()).contentType("application/json")
                .content(command)).andExpect(status().isConflict());
        assertThat(worker.submitOnce("comic-no-resubmit")).isZero();
        assertThat(worker.pollOnce("comic-original-poll-recovered")).isEqualTo(1);
        assertThat(operations.get(owner.userId(), fixture.project(), operation.id()).status())
                .isEqualTo(Task.Status.SUCCEEDED);
        assertThat(tasks.listProviderAttempts(owner.userId(), fixture.project(), operation.taskId()))
                .singleElement()
                .satisfies(attempt -> assertThat(attempt.providerRequestId()).isEqualTo(originalProviderId));
        var succeeded = tasks.get(owner.userId(), fixture.project(), operation.taskId());
        assertThatThrownBy(() -> operations.resumePoll(owner.userId(), fixture.project(), operation.id(),
                succeeded.version())).isInstanceOfSatisfying(ApiProblemException.class,
                        failure -> assertThat(failure.code()).isEqualTo("TASK_POLL_RECOVERY_CONFLICT"));
        assertThat(taskCount(fixture.project())).isOne();
        verify(imageProvider, times(1)).submit(any());
        verify(imageProvider, times(7))
                .reconcile(argThat(attempt -> originalProviderId.equals(attempt.originalRequestId())));
    }

    @Test
    void canceledAcceptedTaskStillWarnsWhileARequestBlockedBeforeSubmissionDoesNot() throws Exception {
        var fixture = fixture();
        var request = mediaRequest(fixture, Kind.KEYFRAME, fixture.shot(), Task.Kind.IMAGE_GENERATION);
        var preflight = generate(fixture, request, operations.quote(owner.userId(), fixture.project(), request));
        var lease = tasks.claimBoundMedia("comic-private-preflight", 1).getFirst();
        assertThat(lease.id()).isEqualTo(preflight.taskId());
        tasks.blockPreSubmission(lease, "comic-private-preflight", "MEDIA_CAPABILITY_CHANGED");
        var blocked = operations.get(owner.userId(), fixture.project(), preflight.id());
        assertThat(blocked.pollRecoveryVersion()).isNull();
        var freshQuote = operations.quote(owner.userId(), fixture.project(), request);
        assertThat(freshQuote.mayDuplicate()).isFalse();
        assertThatThrownBy(() -> operations.resumePoll(owner.userId(), fixture.project(), preflight.id(),
                tasks.get(owner.userId(), fixture.project(), blocked.taskId()).version()))
                .isInstanceOfSatisfying(ApiProblemException.class,
                        failure -> assertThat(failure.code()).isEqualTo("TASK_POLL_RECOVERY_CONFLICT"));

        var original = generate(fixture, request, freshQuote);
        doReturn(new Submission.Accepted("synthetic-canceled-comic-provider-id")).when(imageProvider).submit(any());
        assertThat(worker.submitOnce("comic-submitted-before-history-cleanup")).isEqualTo(1);
        events.recordChange(owner.userId(), fixture.project(), () -> {
            historyCleanup.stopFor(List.of(original.taskId()), Instant.now());
            return ProjectEventService.Change.unchanged(null);
        });
        var canceled = operations.get(owner.userId(), fixture.project(), original.id());
        assertThat(canceled.status()).isEqualTo(Task.Status.CANCELED);
        assertThat(canceled.pollRecoveryVersion()).isNull();
        assertThat(operations.quote(owner.userId(), fixture.project(), request).mayDuplicate()).isTrue();
        assertThatThrownBy(() -> operations.resumePoll(owner.userId(), fixture.project(), original.id(),
                tasks.get(owner.userId(), fixture.project(), canceled.taskId()).version()))
                .isInstanceOfSatisfying(ApiProblemException.class,
                        failure -> assertThat(failure.code()).isEqualTo("TASK_POLL_RECOVERY_CONFLICT"));
        assertThat(taskCount(fixture.project())).isEqualTo(2);
        verify(imageProvider, times(1)).submit(any());
        verify(imageProvider, never()).reconcile(any());
    }

    @Test
    void sixVideoEpisodeAdoptsTakesExportsAndCanReplaceOneLineWithoutRerenderingOtherMedia() throws Exception {
        var base = fixture();
        var workspace = workbenches.get(owner.userId(), base.project());
        var first = new Chapter(UUID.randomUUID(), 0, "The rain", "A rainstorm darkens the old workshop.", null);
        var second = new Chapter(UUID.randomUUID(), 0, "The lamp", "The lantern casts a line on the wall.", null);
        var narrator = new Line(base.line(), "The rain stopped.", "", "", LineKind.NARRATION, null, null);
        var speaker = new Line(UUID.randomUUID(), "Then light the lantern.", "Lin", "cast_b", LineKind.DIALOGUE,
                null, null);
        var scene = new Scene(UUID.randomUUID(), "Workshop", "Old workshop", "Night", "A lantern waits.",
                List.of(narrator, speaker));
        var shots = new ArrayList<Shot>();
        for (int i = 0; i < 6; i++) {
            List<UUID> lines = i <= 1 ? List.of(narrator.id()) : i == 2 ? List.of(speaker.id()) : List.of();
            shots.add(new Shot(UUID.randomUUID(), scene.id(), "Panel " + (i + 1), "Lantern view " + (i + 1),
                    "Close-up", 5000, lines, base.image(), null, List.of(), null));
        }
        var episode = new Episode(base.episode(), "Episode 1", "The storm ends", "The wall is illuminated",
                new BigDecimal("30"), List.of(new Source(first.id(), 0, 0, first.text().length())),
                List.of(scene), shots, null);
        var nextEpisode = new Episode(UUID.randomUUID(), "Episode 2", "Follow the line", "", new BigDecimal("30"),
                List.of(new Source(second.id(), 0, 0, second.text().length())), List.of(), List.of(), null);
        workspace = workbenches.save(owner.userId(), base.project(), workspace.version(),
                new Document("Ink", "demo_voice", List.of(first, second), List.of(episode, nextEpisode), List.of()));
        episode = workspace.document().episodes().getFirst();
        nextEpisode = workspace.document().episodes().getLast();
        var prepared = new Fixture(base.project(), workspace.version(), base.episode(), shots.getFirst().id(),
                narrator.id(), base.image());
        UUID image = produce(prepared, Kind.KEYFRAME, shots.getFirst().id(), Task.Kind.IMAGE_GENERATION);
        UUID narratorAudio = produce(prepared, Kind.DUBBING, narrator.id(), Task.Kind.AUDIO_GENERATION);
        UUID speakerAudio = produce(prepared, Kind.DUBBING, speaker.id(), Task.Kind.AUDIO_GENERATION);
        var adopted = new ArrayList<Shot>();
        var clips = new ArrayList<Clip>();
        for (int index = 0; index < shots.size(); index++) {
            Shot shot = shots.get(index);
            UUID video = produce(prepared, Kind.VIDEO, shot.id(), Task.Kind.VIDEO_GENERATION);
            UUID selectedImage = index == 0 ? image : base.image();
            String basis = Sha256.hex(mapper
                    .writeValueAsString(List.of("Ink", shot.title(), shot.description(), shot.framing(),
                            shot.referenceVersionIds(),
                            List.of(scene.title(), scene.location(), scene.time(), scene.action()), List.of())));
            adopted.add(new Shot(shot.id(), shot.sceneId(), shot.title(), shot.description(), shot.framing(),
                    shot.durationMs(), shot.lineIds(), selectedImage, video,
                    shot.referenceVersionIds(), basis, null, null, basis));
            clips.add(new Clip(shot.id(), VisualKind.VIDEO, video, 0, 5000, false));
        }
        var manualCaption = new Caption(UUID.randomUUID(), "  Saved manual caption. ", 20_500, 21_000);
        var edit = new Edit(clips, null, new BigDecimal("0.2"), List.of(
                new Caption(narrator.id(), narrator.text(), 0, 1500),
                new Caption(speaker.id(), speaker.text(), 11_000, 11_500), manualCaption));
        var selectedNarrator = selectVoice(narrator, narratorAudio, "demo_voice");
        var selectedSpeaker = selectVoice(speaker, speakerAudio, speaker.voice());
        episode = withSelections(episode, scene, List.of(selectedNarrator, selectedSpeaker), adopted, edit);
        workspace = saveEpisode(workspace, prepared.project(), episode, nextEpisode);
        var composition = composition(episode);
        var preview = compositions.preview(owner.userId(), prepared.project(), composition);
        assertThat(preview.path("frames").asInt()).isEqualTo(900);
        assertThat(preview.path("durationMs").asInt()).isEqualTo(30_000);
        assertThat(preview.at("/shots/0/lines/0/audioVersionId").asText()).isEqualTo(narratorAudio.toString());
        assertThat(preview.at("/shots/1/lines")).isEmpty();
        assertThat(preview.at("/shots/2/lines/0/audioVersionId").asText()).isEqualTo(speakerAudio.toString());
        boolean subtitleBurn = supportsAss();
        var original = export(workspace, prepared.project(), episode, composition, subtitleBurn);
        if (subtitleBurn)
            assertBurnedCaption(prepared.project(), original.resultAssetId());
        assertRenderedCaptions(prepared.project(), original, speaker.text(), manualCaption, subtitleBurn);

        String revised = "I will light the lantern.";
        var changedLine = new Line(speaker.id(), revised, speaker.speaker(), speaker.voice(), speaker.kind(),
                speakerAudio, selectedSpeaker.audioBasis());
        var changedEpisode = withSelections(episode, scene, List.of(selectedNarrator, changedLine), adopted, edit);
        workspace = saveEpisode(workspace, prepared.project(), changedEpisode, nextEpisode);
        long changedVersion = workspace.version();
        UUID changedEpisodeId = changedEpisode.id();
        assertThatThrownBy(() -> operations.export(owner.userId(), prepared.project(), UUID.randomUUID(),
                new ComicDramaOperations.Export(changedVersion, changedEpisodeId, composition, subtitleBurn)))
                .isInstanceOf(ApiProblemException.class).hasMessageContaining("edit.dialogue");
        assertThat(taskCount(prepared.project())).isEqualTo(10);
        var revision = new Fixture(prepared.project(), changedVersion, changedEpisodeId, prepared.shot(),
                speaker.id(), prepared.image());
        UUID replacement = produce(revision, Kind.DUBBING, speaker.id(), Task.Kind.AUDIO_GENERATION);
        assertThat(replacement).isNotEqualTo(speakerAudio);
        var newSpeaker = selectVoice(changedLine, replacement, speaker.voice());
        var corrected = new Edit(clips, null, edit.musicVolume(), List.of(edit.captions().getFirst(),
                new Caption(speaker.id(), revised, 10_000, 11_500), manualCaption));
        var finalEpisode = withSelections(changedEpisode, scene, List.of(selectedNarrator, newSpeaker), adopted,
                corrected);
        workspace = saveEpisode(workspace, prepared.project(), finalEpisode, nextEpisode);
        var regeneratedComposition = composition(finalEpisode);
        var later = export(workspace, prepared.project(), finalEpisode, regeneratedComposition, false);
        assertRenderedCaptions(prepared.project(), later, revised, manualCaption, false);
        assertThat(later.resultVersionId()).isNotEqualTo(original.resultVersionId());
        assertThat(taskCount(prepared.project())).isEqualTo(12);
        assertThat(operations.list(owner.userId(), prepared.project(), episode.id(), Kind.EXPORT))
                .extracting(ComicDramaOperations.Operation::resultAssetId)
                .containsExactlyInAnyOrder(original.resultAssetId(), later.resultAssetId());
        assertThat(assets.get(owner.userId(), prepared.project(), original.resultAssetId()).asset().durationMs())
                .isEqualTo(30_000);
        assertThat(workbenches.get(owner.userId(), prepared.project()).document().episodes().getLast())
                .isEqualTo(nextEpisode);
        assertThat(workbenches.get(owner.userId(), prepared.project()).document().episodes().getFirst().shots())
                .containsExactlyElementsOf(adopted);
    }

    private boolean supportsAss() throws Exception {
        var proc = new ProcessBuilder(toolsProperties.ffmpeg().toString(), "-hide_banner", "-filters")
                .redirectErrorStream(true).start();
        String filters = new String(proc.getInputStream().readAllBytes(), java.nio.charset.StandardCharsets.UTF_8);
        assertThat(proc.waitFor()).isZero();
        return filters.contains("Render ASS subtitles");
    }

    private void assertBurnedCaption(UUID project, UUID asset) throws Exception {
        var media = assets.get(owner.userId(), project, asset);
        Path frame = verificationFrames.resolve("caption.png");
        mediaTools.ffmpeg(List.of("-v", "error", "-ss", "10.5", "-i", media.path().toString(), "-frames:v", "1",
                "-y", frame.toString()));
        var picture = ImageIO.read(frame.toFile());
        int bright = 0;
        for (int y = picture.getHeight() / 2; y < picture.getHeight(); y++)
            for (int x = 0; x < picture.getWidth(); x++)
                if ((picture.getRGB(x, y) & 0xff) > 180)
                    bright++;
        assertThat(bright).isGreaterThan(100);
    }

    private void assertRenderedCaptions(UUID project, ComicDramaOperations.Operation operation, String text,
            Caption manual, boolean burn) {
        var rendered = artifacts.requireVersionById(owner.userId(), project, operation.resultVersionId())
                .content().at("/parameters/videoComposition");
        assertThat(rendered.path("burnCaptions").asBoolean()).isEqualTo(burn);
        assertThat(rendered.has("subtitleFontFamily")).isEqualTo(burn);
        var cues = rendered.path("subtitles");
        assertThat(cues).hasSize(3);
        var actualVoice = rendered.at("/shots/2/lines/0");
        assertThat(cues.at("/1/text").asText()).isEqualTo(text);
        assertThat(cues.at("/1/startMs").asInt()).isEqualTo(10_000 + actualVoice.path("startMs").asInt());
        assertThat(cues.at("/1/endMs").asInt()).isEqualTo(10_000 + actualVoice.path("endMs").asInt());
        assertThat(cues.at("/2/text").asText()).isEqualTo(manual.text());
        assertThat(cues.at("/2/startMs").asInt()).isEqualTo(manual.startMs());
        assertThat(cues.at("/2/endMs").asInt()).isEqualTo(manual.endMs());
    }

    private ComicDramaOperations.Operation export(ComicDramaWorkspace workspace, UUID project, Episode episode,
            ObjectNode composition, boolean subtitleBurn) {
        UUID key = UUID.randomUUID();
        var request = new ComicDramaOperations.Export(workspace.version(), episode.id(), composition, subtitleBurn);
        var operation = operations.export(owner.userId(), project, key, request);
        assertThat(operations.export(owner.userId(), project, key, request).taskId()).isEqualTo(operation.taskId());
        assertThat(operations.export(owner.userId(), project, UUID.randomUUID(), request).taskId())
                .isEqualTo(operation.taskId());
        assertThat(worker.submitOnce("comic-episode-export")).isEqualTo(1);
        var result = operations.export(owner.userId(), project, key, request);
        assertThat(result.status()).withFailMessage("Export failed: %s", result.errorCode())
                .isEqualTo(Task.Status.SUCCEEDED);
        var output = assets.get(owner.userId(), project, result.resultAssetId()).asset();
        assertThat(output.width()).isEqualTo(720);
        assertThat(output.height()).isEqualTo(1280);
        assertThat(output.durationMs()).isEqualTo(30_000);
        return result;
    }

    private ObjectNode composition(Episode episode) {
        var result = mapper.createObjectNode().put("title", episode.title());
        result.putObject("output").put("aspectRatio", "9:16");
        var lines = episode.scenes().getFirst().lines();
        var placedVoices = new HashSet<UUID>();
        for (Clip clip : episode.edit().clips()) {
            var input = result.withArray("shots").addObject()
                    .put(clip.kind() == VisualKind.IMAGE ? "imageVersionId" : "videoVersionId",
                            clip.versionId().toString())
                    .put("durationMs", clip.durationMs()).put("sourceStartMs", clip.startMs())
                    .put("keepAudio", clip.keepAudio()).put("allowDialogueCarry", true);
            var voices = input.putArray("lines");
            var shot = episode.shots().stream().filter(entry -> entry.id().equals(clip.shotId())).findFirst()
                    .orElseThrow();
            for (UUID lineId : shot.lineIds()) {
                if (placedVoices.add(lineId)) {
                    var line = lines.stream().filter(entry -> lineId.equals(entry.id())).findFirst().orElseThrow();
                    voices.addObject().put("audioVersionId", line.audioVersionId().toString());
                }
            }
        }
        return result;
    }

    private UUID produce(Fixture fixture, Kind kind, UUID target, Task.Kind taskKind) {
        var request = mediaRequest(fixture, kind, target, taskKind);
        var quote = operations.quote(owner.userId(), fixture.project(), request);
        var action = generate(fixture, request, quote);
        assertThat(worker.submitOnce("comic-episode-media")).isEqualTo(1);
        var result = operations.list(owner.userId(), fixture.project(), fixture.episode(), kind).stream()
                .filter(entry -> entry.id().equals(action.id())).findFirst().orElseThrow();
        assertThat(result.status()).withFailMessage("Mock media failed: %s", result.errorCode())
                .isEqualTo(Task.Status.SUCCEEDED);
        assertThat(result.resultVersionId()).isNotNull();
        return result.resultVersionId();
    }

    private Line selectVoice(Line line, UUID versionId, String effectiveVoice) {
        String basis = mapper.writeValueAsString(List.of(line.kind(), line.speaker(), line.text(), effectiveVoice));
        return new Line(line.id(), line.text(), line.speaker(), line.voice(), line.kind(), versionId, basis);
    }

    private Episode withSelections(Episode episode, Scene scene, List<Line> lines, List<Shot> shots, Edit edit) {
        var selectedScene = new Scene(scene.id(), scene.title(), scene.location(), scene.time(), scene.action(), lines);
        return new Episode(episode.id(), episode.title(), episode.outline(), episode.handoff(), episode.targetSeconds(),
                episode.sources(), List.of(selectedScene), shots, edit);
    }

    private ComicDramaWorkspace saveEpisode(ComicDramaWorkspace workspace, UUID project, Episode episode,
            Episode next) {
        var doc = workspace.document();
        return workbenches.save(owner.userId(), project, workspace.version(), new Document(doc.style(),
                doc.narrationVoice(), doc.chapters(), List.of(episode, next), doc.references()));
    }

    private ComicDramaOperations.Operation generate(Fixture fixture, MediaRequest request,
            ComicDramaOperations.QuotedMedia quote) {
        UUID command = UUID.randomUUID();
        MediaRequest confirmed = confirmed(request, quote.token());
        var accepted = operations.generate(owner.userId(), fixture.project(), command, confirmed);
        assertThat(operations.generate(owner.userId(), fixture.project(), command, confirmed).taskId())
                .isEqualTo(accepted.taskId());
        return accepted;
    }

    private MediaRequest mediaRequest(Fixture fixture, Kind kind, UUID target, Task.Kind taskKind) {
        var binding = capabilities.defaultFor(taskKind);
        return new MediaRequest(fixture.version(), fixture.episode(), kind, target, binding.capabilityId(),
                binding.capabilityVersion(), null, null);
    }

    private static MediaRequest confirmed(MediaRequest request, String token) {
        return new MediaRequest(request.expectedVersion(), request.episodeId(), request.kind(), request.targetId(),
                request.capabilityId(), request.expectedCapabilityVersion(), request.parameters(), token);
    }

    /** Workers claim across projects, so a workflow fixture must never reach a later test's submission queue. */
    private tools.jackson.databind.JsonNode inspectWorkflowInput(Fixture fixture, MediaRequest request) {
        var accepted = generate(fixture, request, operations.quote(owner.userId(), fixture.project(), request));
        try {
            return input(fixture, accepted);
        } finally {
            directTasks.cancelQueued(owner.userId(), fixture.project(), accepted.taskId());
        }
    }

    private tools.jackson.databind.JsonNode input(Fixture fixture, ComicDramaOperations.Operation operation) {
        return tasks.get(owner.userId(), fixture.project(), operation.taskId()).input();
    }

    private int taskCount(UUID project) {
        return jdbc.sql("select count(*) from task where project_id=:project").param("project", project)
                .query(Integer.class).single();
    }

    private Fixture fixture() throws Exception {
        return fixture(Project.AspectRatio.PORTRAIT_9_16);
    }

    private Fixture fixture(Project.AspectRatio ratio) throws Exception {
        var project = projects.createComicDrama(owner.userId(), "The Lantern", ratio).id();
        var png = new ByteArrayOutputStream();
        assertThat(ImageIO.write(new BufferedImage(160, 90, BufferedImage.TYPE_INT_RGB), "png", png)).isTrue();
        var asset = assets.archiveImage(owner.userId(), project, new ByteArrayInputStream(png.toByteArray()));
        UUID image = artifacts.create(owner.userId(), project, Artifact.Kind.IMAGE, "Lantern keyframe",
                mapper.createObjectNode().put("assetId", asset.id().toString()).put("sourceType", "UPLOAD"))
                .resourceDefaultVersion().id();
        var line = new ComicDramaWorkspace.Line(UUID.randomUUID(), "The rain stopped.", "", "",
                ComicDramaWorkspace.LineKind.NARRATION, null, null);
        var scene = new ComicDramaWorkspace.Scene(UUID.randomUUID(), "At the window", "Workshop", "Night",
                "A lantern flickers.", List.of(line));
        var shot = new ComicDramaWorkspace.Shot(UUID.randomUUID(), scene.id(), "Lantern", "Close on the wick",
                "Close-up", 2000, List.of(line.id()), image, null, List.of(image), null);
        var episode = new ComicDramaWorkspace.Episode(UUID.randomUUID(), "Episode 1", "", "", BigDecimal.TEN,
                List.of(), List.of(scene), List.of(shot), null);
        var workspace = workbenches.save(owner.userId(), project, 0, new ComicDramaWorkspace.Document(
                "Monochrome ink", "demo_voice", List.of(), List.of(episode), List.of()));
        return new Fixture(project, workspace.version(), episode.id(), shot.id(), line.id(), image);
    }

    private record Fixture(UUID project, long version, UUID episode, UUID shot, UUID line, UUID image) {
    }
}
