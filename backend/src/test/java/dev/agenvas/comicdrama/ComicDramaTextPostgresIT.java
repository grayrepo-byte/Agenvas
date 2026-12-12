package dev.agenvas.comicdrama;

import static org.assertj.core.api.Assertions.assertThat;

import dev.agenvas.agent.application.AgentInstanceService;
import dev.agenvas.bootstrap.AgenvasApplication;
import dev.agenvas.comicdrama.api.ComicDramaController.SaveRequest;
import dev.agenvas.comicdrama.application.ComicDramaOperations.AnalysisStatus;
import dev.agenvas.comicdrama.application.ComicDramaOperations.ChapterProgress;
import dev.agenvas.comicdrama.application.ComicDramaOperations.Kind;
import dev.agenvas.comicdrama.application.ComicDramaOperations.Operation;
import dev.agenvas.comicdrama.application.ComicDramaOperations.Proposal;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Chapter;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Document;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Episode;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Line;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.LineKind;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Scene;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Source;
import dev.agenvas.identity.application.AdminPrincipal;
import dev.agenvas.identity.application.IdentityService;
import dev.agenvas.llm.application.ChatGateway;
import dev.agenvas.llm.application.DirectTextGenerationWorker;
import dev.agenvas.project.application.ProjectService;
import dev.agenvas.project.domain.Project;
import dev.agenvas.task.application.TaskService;
import dev.agenvas.task.domain.Task;
import java.math.BigDecimal;
import java.net.CookieManager;
import java.net.CookiePolicy;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentLinkedQueue;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;
import org.springframework.ai.chat.messages.AssistantMessage;
import org.springframework.ai.chat.messages.Message;
import org.springframework.ai.chat.model.ChatResponse;
import org.springframework.ai.chat.model.Generation;
import org.springframework.ai.tool.ToolCallback;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Primary;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.test.annotation.DirtiesContext;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.postgresql.PostgreSQLContainer;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.node.ArrayNode;

/** Uses a real HTTP session, PostgreSQL and durable direct-text worker with a deterministic gateway. */
@Testcontainers
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
@DirtiesContext(classMode = DirtiesContext.ClassMode.AFTER_CLASS)
@SpringBootTest(classes = {AgenvasApplication.class,
        ComicDramaTextPostgresIT.FakeConfig.class}, webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT, properties = {
                "agenvas.llm.scheduler-enabled=false", "agenvas.provider.media.scheduler-enabled=false"})
class ComicDramaTextPostgresIT {
    private static final String LOGIN = "comic-text-admin";
    private static final String PASSWORD = "synthetic-text-password-321";
    private static final String PROMPT_MARKER = "\nStory input:\n";

    @Container
    static final PostgreSQLContainer POSTGRES = new PostgreSQLContainer("postgres:17.11-alpine");

    @DynamicPropertySource
    static void properties(DynamicPropertyRegistry registry) {
        if (!POSTGRES.isRunning())
            POSTGRES.start();
        registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        registry.add("spring.datasource.username", POSTGRES::getUsername);
        registry.add("spring.datasource.password", POSTGRES::getPassword);
    }

    @LocalServerPort
    int port;
    @Autowired
    IdentityService identities;
    @Autowired
    ProjectService projects;
    @Autowired
    AgentInstanceService agents;
    @Autowired
    DirectTextGenerationWorker worker;
    @Autowired
    TaskService tasks;
    @Autowired
    FakeGateway gateway;
    @Autowired
    ObjectMapper mapper;
    @Autowired
    JdbcClient jdbc;

    private AdminPrincipal owner;
    private UUID project;
    private String workbench;
    private HttpClient client;
    private JsonNode csrf;

    @BeforeAll
    void createOwner() {
        owner = identities.setup(LOGIN, PASSWORD);
    }

    @BeforeEach
    void login() throws Exception {
        gateway.reset();
        project = projects.create(owner.userId(), "A short comic", Project.AspectRatio.PORTRAIT_9_16).id();
        workbench = "/api/v1/projects/" + project + "/comic-drama";
        client = HttpClient.newBuilder().cookieHandler(new CookieManager(null, CookiePolicy.ACCEPT_ALL))
                .connectTimeout(Duration.ofSeconds(10)).build();
        csrf = request("GET", "/api/v1/auth/csrf", null, null, 200);
        request("POST", "/api/v1/auth/login",
                mapper.createObjectNode().put("loginName", LOGIN).put("password", PASSWORD),
                null, 200);
        csrf = request("GET", "/api/v1/auth/csrf", null, null, 200);
    }

    @AfterEach
    void closeClient() {
        if (client != null)
            client.close();
    }

    @Test
    void resumesChapterAcrossTwoExactUnicodeSafeRangesAndOnlyUsesThatVersion() throws Exception {
        String before = "夜".repeat(2_599);
        String after = "🌙旧站";
        String originalText = before + after;
        UUID chapter = UUID.randomUUID();
        var document = story(chapter, originalText);
        assertThat(save(0, document, 200).path("version").asLong()).isEqualTo(1L);
        var outline = new Proposal(1, Kind.OUTLINE, null, null, List.of(chapter), "", null);
        propose(outline, UUID.randomUUID(), 400);
        propose(analysis(chapter, 1, 2_600), UUID.randomUUID(), 400);

        UUID command = UUID.randomUUID();
        Operation first = operation(propose(analysis(chapter, 1, 0), command, 200));
        assertThat(first.rangeStart()).isZero();
        assertThat(first.rangeEnd()).isEqualTo(before.length());
        assertThat(first.chapterVersion()).isEqualTo(1L);
        assertThat(operation(propose(analysis(chapter, 1, 0), command, 200)).taskId()).isEqualTo(first.taskId());
        assertThat(propose(analysis(chapter, 1, first.rangeEnd()), UUID.randomUUID(), 409).path("code").asText())
                .isEqualTo("COMIC_DRAMA_TEXT_ACTIVE");
        complete(first, "{\"summary\":\"夜间站台\",\"events\":[],\"characters\":[],\"questions\":[]}");
        assertThat(taskContext(first).path("text").asText()).isEqualTo(before);
        assertThat(candidate(first).path("operation").path("chapterVersion").asLong()).isEqualTo(1L);
        assertThat(candidate(first).path("operation").path("analysisUsable").asBoolean()).isTrue();
        propose(outline, UUID.randomUUID(), 400);

        Operation second = operation(propose(analysis(chapter, 1, first.rangeEnd()), UUID.randomUUID(), 200));
        assertThat(second.rangeStart()).isEqualTo(first.rangeEnd());
        assertThat(second.rangeEnd()).isEqualTo(originalText.length());
        complete(second, "{\"summary\":\"月亮照亮旧站\",\"events\":[\"旧站出现\"],\"characters\":[],\"questions\":[]}");
        assertThat(taskContext(second).path("text").asText()).isEqualTo(after);
        var history = request("GET", workbench + "/operations?kind=ANALYSIS", null, null, 200);
        assertThat(history).hasSize(2);
        assertThat(history.get(1).path("rangeEnd").asInt()).isEqualTo(history.get(0).path("rangeStart").asInt());

        Operation outlineTask = operation(propose(outline, UUID.randomUUID(), 200));
        var outlineContext = taskContext(outlineTask).at("/chapters/0");
        assertThat(outlineContext.path("text").isMissingNode()).isTrue();
        assertThat(outlineContext.at("/analysis/0/summary").asText()).isEqualTo("夜间站台");
        assertThat(outlineContext.at("/analysis/1/summary").asText()).isEqualTo("月亮照亮旧站");
        complete(outlineTask, "{\"episodes\":[{\"title\":\"旧站\",\"outline\":\"月亮照亮旧站\",\"handoff\":\"\","
                + "\"targetSeconds\":30,\"chapterIds\":[\"" + chapter + "\"]}]}");
        assertThat(
                mapper.readTree(candidate(outlineTask).path("text").asText()).at("/episodes/0/chapterIds/0").asText())
                .isEqualTo(chapter.toString());

        assertThat(save(1, story(chapter, originalText + "改"), 200).at("/document/chapters/0/version").asLong())
                .isEqualTo(2L);
        propose(new Proposal(2, Kind.OUTLINE, null, null, List.of(chapter), "", null), UUID.randomUUID(), 400);
        assertThat(candidate(first).path("operation").path("chapterVersion").asLong()).isEqualTo(1L);
        assertThat(gateway.calls()).isEqualTo(3);
        assertThat(gateway.capturedInputs.get(0)).contains(before).doesNotContain(after);
        assertThat(gateway.capturedInputs.get(1)).contains(after).doesNotContain(before);
        assertThat(jdbc.sql("select count(*) from comic_drama_operation where project_id = :project")
                .param("project", project).query(Long.class).single()).isEqualTo(3L);
    }

    @Test
    void aggregatesOnlyCanonicalAnalysisForTheCurrentSavedChapterVersion() throws Exception {
        String endpoint = workbench + "/analysis-progress";
        assertThat(request("GET", endpoint, null, null, 200)).isEmpty();
        UUID blank = UUID.randomUUID();
        UUID longChapter = UUID.randomUUID();
        UUID scoped = UUID.randomUUID();
        String opening = "夜".repeat(2_599);
        String fullText = opening + "🌙旧站";
        String shortText = "旧站起风，故人归来。";
        var emptyChapter = new Chapter(blank, 0, "Empty draft", "", null);
        var longSource = new Chapter(longChapter, 0, "Long chapter", fullText, null);
        var scopedSource = new Chapter(scoped, 0, "Selected excerpt", shortText, null);
        save(0, new Document("", "", List.of(emptyChapter, longSource, scopedSource), List.of(), List.of()), 200);
        var initial = request("GET", endpoint, null, null, 200);
        assertThat(initial).hasSize(3);
        assertThat(mapper.treeToValue(initial.get(0), ChapterProgress.class))
                .isEqualTo(new ChapterProgress(blank, 1, AnalysisStatus.EMPTY, 0, 0));
        assertThat(mapper.treeToValue(initial.get(1), ChapterProgress.class))
                .isEqualTo(new ChapterProgress(longChapter, 1, AnalysisStatus.UNANALYZED, 0, fullText.length()));

        var exactExcerpt = new Proposal(1, Kind.ANALYSIS, null, scoped, List.of(), "", 1, 1L, 6);
        complete(operation(propose(exactExcerpt, UUID.randomUUID(), 200)), "{\"summary\":\"选中的片段\"}");
        var afterScope = request("GET", endpoint, null, null, 200);
        assertThat(mapper.treeToValue(afterScope.get(2), ChapterProgress.class))
                .isEqualTo(new ChapterProgress(scoped, 1, AnalysisStatus.UNANALYZED, 0, shortText.length()));

        var first = operation(propose(analysis(longChapter, 1, 0), UUID.randomUUID(), 200));
        assertChapterProgress(endpoint, longChapter, 1, AnalysisStatus.IN_PROGRESS, 0, fullText.length());
        complete(first, "{\"summary\":17}");
        assertChapterProgress(endpoint, longChapter, 1, AnalysisStatus.FAILED, 0, fullText.length());
        complete(operation(propose(analysis(longChapter, 1, 0), UUID.randomUUID(), 200)), "{\"summary\":\"深夜\"}");
        assertChapterProgress(endpoint, longChapter, 1, AnalysisStatus.PARTIAL, opening.length(), fullText.length());

        var second = operation(propose(analysis(longChapter, 1, opening.length()), UUID.randomUUID(), 200));
        assertChapterProgress(endpoint, longChapter, 1, AnalysisStatus.IN_PROGRESS, opening.length(),
                fullText.length());
        complete(second, "{\"summary\":\"月光照亮旧站\"}");
        assertChapterProgress(endpoint, longChapter, 1, AnalysisStatus.COMPLETE, fullText.length(), fullText.length());

        var revised = new Chapter(longChapter, 1, longSource.title(), fullText + "。", null);
        save(1, new Document("", "", List.of(emptyChapter, revised, scopedSource), List.of(), List.of()), 200);
        assertChapterProgress(endpoint, longChapter, 2, AnalysisStatus.UNANALYZED, 0, fullText.length() + 1);
        assertThat(request("GET", workbench + "/operations?kind=ANALYSIS&targetId=" + longChapter + "&chapterVersion=1",
                null, null, 200)).hasSize(2);
        assertThat(gateway.calls()).isEqualTo(4);
    }

    private void assertChapterProgress(String endpoint, UUID chapter, long version, AnalysisStatus status, int covered,
            int total) throws Exception {
        var progress = request("GET", endpoint, null, null, 200).get(1);
        assertThat(mapper.treeToValue(progress, ChapterProgress.class))
                .isEqualTo(new ChapterProgress(chapter, version, status, covered, total));
    }

    @Test
    void persistsImportedLinePositionsAndSendsThemOnlyWhenTheSelectedScriptStillFits() throws Exception {
        var line = new Line(UUID.randomUUID(), "Wait!", "Lin", "", LineKind.DIALOGUE, null, null);
        var opening = new Scene(UUID.randomUUID(), "Opening", "", "", "A clock ticks.", List.of());
        var train = new Scene(UUID.randomUUID(), "Train", "", "", "A whistle.\n\nDoors open.", List.of(line),
                List.of(2));
        var episode = new Episode(UUID.randomUUID(), "Journey", "", "", BigDecimal.TEN, List.of(),
                List.of(opening, train), List.of(), null);
        var document = new Document("", "", List.of(), List.of(episode), List.of());
        JsonNode invalid = mapper.valueToTree(new SaveRequest(0L, document));
        var order = (ArrayNode) invalid.at("/document/episodes/0/scenes/1/actionRowsBeforeLines");
        order.removeAll().add(1.5);
        request("PUT", workbench, invalid, null, 400);
        order.removeAll().add(4);
        assertThat(request("PUT", workbench, invalid, null, 400).path("code").asText())
                .isEqualTo("COMIC_DRAMA_INVALID");
        var saved = save(0, document, 200);
        assertThat(saved.at("/document/episodes/0/scenes/0").has("actionRowsBeforeLines")).isFalse();
        assertThat(saved.at("/document/episodes/0/scenes/1/actionRowsBeforeLines/0").asInt()).isEqualTo(2);
        var first = operation(propose(new Proposal(1, Kind.STORYBOARD, episode.id(), train.id(), List.of(), "", null),
                UUID.randomUUID(), 200));
        assertThat(taskContext(first).path("scenes")).hasSize(1);
        assertThat(taskContext(first).at("/scenes/0/actionRowsBeforeLines/0").asInt()).isEqualTo(2);
        complete(first, "{\"shots\":[]}");

        var longScene = new Scene(train.id(), train.title(), "", "", "路".repeat(19_000), train.lines(), List.of(1));
        var revised = new Episode(episode.id(), episode.title(), "", "", episode.targetSeconds(), List.of(),
                List.of(opening, longScene), List.of(), null);
        save(1, document.withEpisodes(List.of(revised)), 200);
        var second = operation(propose(new Proposal(2, Kind.STORYBOARD, episode.id(), train.id(), List.of(), "", null),
                UUID.randomUUID(), 200));
        assertThat(taskContext(second).at("/scenes/0/action").asText()).isEqualTo(longScene.action());
        assertThat(taskContext(second).at("/scenes/0").has("actionRowsBeforeLines")).isFalse();
        assertThat(taskContext(first).at("/scenes/0/actionRowsBeforeLines/0").asInt()).isEqualTo(2);
        assertThat(request("GET", workbench + "/revisions/1", null, null, 200)).isEqualTo(saved);
        complete(second, "{\"shots\":[]}");
    }

    @Test
    void lateLineProposalLeavesManualScriptAndNewerWorkspaceUntouched() throws Exception {
        UUID chapter = UUID.randomUUID();
        UUID episode = UUID.randomUUID();
        UUID scene = UUID.randomUUID();
        UUID line = UUID.randomUUID();
        assertThat(save(0, script(chapter, episode, scene, line, "I saw the station."), 200).path("version").asLong())
                .isEqualTo(1L);
        var operation = operation(
                propose(new Proposal(1, Kind.SCRIPT, episode, line, List.of(), "Make it briefer", null),
                        UUID.randomUUID(), 200));
        JsonNode input = taskContext(operation);
        assertThat(input.path("targetLineId").asText()).isEqualTo(line.toString());
        assertThat(input.at("/scenes/0/lines/0/text").asText()).isEqualTo("I saw the station.");
        save(1, script(chapter, episode, scene, line, "A manual rewrite."), 200);

        complete(operation, "{\"line\":{\"text\":\"I saw it.\"}}");
        var candidate = candidate(operation);
        assertThat(candidate.path("mock").asBoolean()).isFalse();
        assertThat(candidate.path("operation").path("basisVersion").asLong()).isEqualTo(1L);
        assertThat(candidate.path("operation").path("targetId").asText()).isEqualTo(line.toString());
        assertThat(mapper.readTree(candidate.path("text").asText()).at("/line/text").asText()).isEqualTo("I saw it.");
        save(1, script(chapter, episode, scene, line, "I saw it."), 409);
        var current = mapper.treeToValue(request("GET", workbench, null, null, 200), ComicDramaWorkspace.class);
        assertThat(current.version()).isEqualTo(2);
        assertThat(current.document().episodes().getFirst().scenes().getFirst().lines().getFirst().text())
                .isEqualTo("A manual rewrite.");
    }

    @Test
    void malformedTextDoesNotAdvanceChapterCoverageAndTheSameOffsetCanBeRetried() throws Exception {
        UUID chapter = UUID.randomUUID();
        save(0, story(chapter, "A".repeat(3_000)), 200);
        var first = operation(propose(analysis(chapter, 1, 0), UUID.randomUUID(), 200));
        complete(first, "A prose note without the required structured summary.");
        var bad = request("GET", workbench + "/operations/" + first.id(), null, null, 200);
        assertThat(bad.path("status").asText()).isEqualTo("SUCCEEDED");
        assertThat(bad.path("analysisUsable").asBoolean()).isFalse();
        propose(new Proposal(1, Kind.OUTLINE, null, null, List.of(chapter), "", null), UUID.randomUUID(), 400);

        var retry = operation(propose(analysis(chapter, 1, 0), UUID.randomUUID(), 200));
        assertThat(retry.taskId()).isNotEqualTo(first.taskId());
        assertThat(retry.rangeStart()).isEqualTo(first.rangeStart());
        assertThat(retry.rangeEnd()).isEqualTo(first.rangeEnd());
        complete(retry, "{\"summary\":\"A planned scene\",\"events\":[],\"characters\":[],\"questions\":[]}");
        assertThat(request("GET", workbench + "/operations/" + retry.id(), null, null, 200)
                .path("analysisUsable").asBoolean()).isTrue();
    }

    @Test
    void analyzesAnExactRetainedExcerptAfterItsChapterWasRemoved() throws Exception {
        UUID chapterId = UUID.randomUUID();
        UUID episodeId = UUID.randomUUID();
        String unselected = "X".repeat(2_550);
        String selected = "Y".repeat(3_100);
        String original = unselected + selected + "Z".repeat(2_000);
        var chapter = new Chapter(chapterId, 0, "Old station", original, null);
        var scope = new Source(chapterId, 1, unselected.length(), unselected.length() + selected.length());
        var episode = new Episode(episodeId, "Old station", "A story from the retained source", "", BigDecimal.ONE,
                List.of(scope), List.of(), List.of(), null);
        save(0, new Document("", "", List.of(chapter), List.of(episode), List.of()), 200);
        save(1, new Document("", "", List.of(), List.of(episode), List.of()), 200);

        var absentCurrent = new Proposal(2, Kind.ANALYSIS, null, chapterId, List.of(), "", scope.start());
        propose(absentCurrent, UUID.randomUUID(), 400);
        int next = scope.start();
        for (int count = 0; count < 3; count++) {
            var request = new Proposal(2, Kind.ANALYSIS, null, chapterId, List.of(), "", next, 1L, scope.end());
            var accepted = operation(propose(request, UUID.randomUUID(), 200));
            assertThat(accepted.rangeStart()).isEqualTo(next);
            assertThat(accepted.rangeEnd()).isLessThanOrEqualTo(scope.end());
            assertThat(accepted.chapterVersion()).isEqualTo(1L);
            var sent = taskContext(accepted).path("text").asText();
            assertThat(sent).isEqualTo(original.substring(next, accepted.rangeEnd())).doesNotContain("X", "Z");
            complete(accepted, "{\"summary\":\"Retained segment " + count + "\"}");
            next = accepted.rangeEnd();
        }
        assertThat(next).isEqualTo(scope.end());
        String filters = "?kind=ANALYSIS&targetId=" + chapterId + "&chapterVersion=1";
        assertThat(request("GET", workbench + "/operations" + filters + "&rangeStart=" + scope.start()
                + "&rangeEnd=" + scope.end(), null, null, 200)).hasSize(3);
        assertThat(request("GET", workbench + "/operations" + filters, null, null, 200)).hasSize(1);
        var script = operation(propose(new Proposal(2, Kind.SCRIPT, episodeId, null, List.of(), "", null),
                UUID.randomUUID(), 200));
        var snippets = taskContext(script).at("/sourceExcerpts/0/analysis");
        assertThat(snippets).hasSize(3);
        assertThat(snippets.get(0).path("summary").asText()).isEqualTo("Retained segment 0");
        assertThat(snippets.get(2).path("summary").asText()).isEqualTo("Retained segment 2");
        complete(script, "{\"scenes\":[]}");
    }

    @Test
    void refusesOutlineCandidatesThatCiteUnrequestedChaptersOrInventExactOffsets() throws Exception {
        UUID requested = UUID.randomUUID();
        UUID excluded = UUID.randomUUID();
        var chapters = List.of(new Chapter(requested, 0, "Selected", "A selected chapter", null),
                new Chapter(excluded, 0, "Excluded", "An unselected chapter", null));
        save(0, new Document("", "", chapters, List.of(), List.of()), 200);
        var request = new Proposal(1, Kind.OUTLINE, null, null, List.of(requested), "", null);
        var wrongChapter = operation(propose(request, UUID.randomUUID(), 200));
        assertThat(taskContext(wrongChapter).path("chapters")).hasSize(1);
        complete(wrongChapter, "{\"episodes\":[{\"chapterIds\":[\"" + excluded + "\"]}]}");
        assertThat(candidate(wrongChapter).path("text").isNull()).isTrue();

        var wrongRange = operation(propose(request, UUID.randomUUID(), 200));
        complete(wrongRange, "{\"episodes\":[{\"sources\":[{\"chapterId\":\"" + requested
                + "\",\"start\":2,\"end\":7}]}]}");
        assertThat(candidate(wrongRange).path("text").isNull()).isTrue();

        var valid = operation(propose(request, UUID.randomUUID(), 200));
        complete(valid, "{\"episodes\":[{\"chapterIds\":[\"" + requested + "\"]}]}");
        assertThat(candidate(valid).path("text").isTextual()).isTrue();
    }

    @Test
    void queuedDirectorBlocksNewComicWorkButExistingComicReceiptCanReplay() throws Exception {
        UUID chapter = UUID.randomUUID();
        save(0, story(chapter, "The old station."), 200);
        var proposal = analysis(chapter, 1, 0);
        UUID command = UUID.randomUUID();
        var first = operation(propose(proposal, command, 200));
        complete(first, "{\"summary\":\"The station\"}");

        String runs = runPath();
        var director = request("POST", runs, directorRequest(), UUID.randomUUID(), 202);
        assertThat(director.path("status").asText()).isEqualTo("QUEUED");
        assertThat(operation(propose(proposal, command, 200)).taskId()).isEqualTo(first.taskId());
        assertThat(propose(proposal, UUID.randomUUID(), 409).path("code").asText()).isEqualTo("ACTIVE_RUN_EXISTS");
        request("POST", runs + "/" + director.path("id").asText() + "/cancel", Map.of(), null, 200);
        complete(operation(propose(proposal, UUID.randomUUID(), 200)), "{\"summary\":\"The station again\"}");
    }

    @Test
    void queuedComicBlocksDirectorPreflightAndAdmissionUntilItsTaskFails() throws Exception {
        UUID chapter = UUID.randomUUID();
        save(0, story(chapter, "The old station."), 200);
        var accepted = operation(propose(analysis(chapter, 1, 0), UUID.randomUUID(), 200));
        String runs = runPath();
        var director = directorRequest();
        assertThat(request("GET", runs + "/preflight?agentId=" + director.get("agentId"), null, null, 409)
                .path("code").asText()).isEqualTo("ACTIVE_RUN_EXISTS");
        UUID key = UUID.randomUUID();
        assertThat(request("POST", runs, director, key, 409).path("code").asText()).isEqualTo("ACTIVE_RUN_EXISTS");

        // An empty structured response fails the ordinary worker and releases the shared admission boundary.
        gateway.responses.add("");
        assertThat(worker.runOnce("comic-text-test")).isEqualTo(1);
        assertThat(tasks.get(owner.userId(), project, accepted.taskId()).status()).isEqualTo(Task.Status.FAILED);
        var created = request("POST", runs, director, key, 202);
        request("POST", runs + "/" + created.path("id").asText() + "/cancel", Map.of(), null, 200);
    }

    @Test
    void simultaneousDirectorAndComicCommandsAdmitExactlyOne() throws Exception {
        UUID chapter = UUID.randomUUID();
        save(0, story(chapter, "The old station."), 200);
        var proposal = analysis(chapter, 1, 0);
        var director = directorRequest();
        var start = new CountDownLatch(1);
        try (var executor = Executors.newVirtualThreadPerTaskExecutor()) {
            var comic = executor.submit(() -> {
                start.await();
                return response("POST", workbench + "/proposals", proposal, UUID.randomUUID());
            });
            var run = executor.submit(() -> {
                start.await();
                return response("POST", runPath(), director, UUID.randomUUID());
            });
            start.countDown();
            var comicResult = comic.get(15, TimeUnit.SECONDS);
            var runResult = run.get(15, TimeUnit.SECONDS);
            if (comicResult.statusCode() == 200) {
                assertThat(runResult.statusCode()).isEqualTo(409);
                complete(operation(mapper.readTree(comicResult.body())), "{\"summary\":\"The station\"}");
            } else {
                assertThat(comicResult.statusCode()).isEqualTo(409);
                assertThat(runResult.statusCode()).withFailMessage(runResult.body()).isEqualTo(202);
                String id = mapper.readTree(runResult.body()).path("id").asText();
                request("POST", runPath() + "/" + id + "/cancel", Map.of(), null, 200);
            }
        }
    }

    @Test
    void findsActiveWorkBehindHistoryAndPagesPastOperationsWithTheSameTimestamp() throws Exception {
        UUID chapter = UUID.randomUUID();
        save(0, story(chapter, "The old station."), 200);
        var active = operation(propose(analysis(chapter, 1, 0), UUID.randomUUID(), 200));
        int seeded = jdbc.sql("""
                with past_tasks as (
                    insert into task (id, project_id, step_key, kind, status, input_json, input_hash, attempt_no,
                        next_action_at, created_at, updated_at, completed_at)
                    select gen_random_uuid(), project_id, 'history-fixture-' || n, kind, 'FAILED', input_json,
                        input_hash, 1, created_at, created_at + interval '1 second', updated_at, updated_at
                    from task cross join generate_series(1, 61) as n where id = :task
                    returning id, project_id, created_at
                )
                insert into comic_drama_operation (project_id, id, kind, target_id, basis_version, request_fingerprint,
                    task_id, created_at)
                select project_id, gen_random_uuid(), 'ANALYSIS', :chapter, 1, repeat('a', 64), id, created_at
                from past_tasks
                """).param("task", active.taskId()).param("chapter", chapter).update();
        assertThat(seeded).isEqualTo(61);

        String path = workbench + "/operations";
        var recent = request("GET", path, null, null, 200);
        assertThat(recent).hasSize(60).allSatisfy(item -> assertThat(item.path("id").asText())
                .isNotEqualTo(active.id().toString()));
        var running = request("GET", path + "?activeOnly=true", null, null, 200);
        assertThat(running).hasSize(1);
        assertThat(running.get(0).path("id").asText()).isEqualTo(active.id().toString());

        String cursor = recent.get(59).path("id").asText();
        var older = request("GET", path + "?beforeOperationId=" + cursor, null, null, 200);
        assertThat(older).hasSize(2);
        assertThat(older.get(1).path("id").asText()).isEqualTo(active.id().toString());
        var latestIds = recent.valueStream().map(item -> item.path("id").asText()).toList();
        assertThat(latestIds).doesNotContain(older.get(0).path("id").asText());
        request("GET", path + "?kind=OUTLINE&beforeOperationId=" + cursor, null, null, 400);
        request("GET", path + "?kind=ANALYSIS&targetId=" + chapter + "&chapterVersion=1&activeOnly=true",
                null, null, 400);

        complete(active, "{\"summary\":\"The station\"}");
        assertThat(request("GET", path + "?activeOnly=true", null, null, 200)).isEmpty();
    }

    private String runPath() {
        return "/api/v1/projects/" + project + "/runs";
    }

    private Map<String, String> directorRequest() {
        return Map.of("agentId", agents.ensureDirector(owner.userId(), project).id().toString(),
                "instruction", "Review the story.");
    }

    private Proposal analysis(UUID chapter, long version, int offset) {
        return new Proposal(version, Kind.ANALYSIS, null, chapter, List.of(), "", offset);
    }

    private Document story(UUID chapter, String text) {
        return new Document("Night illustration", "", List.of(new Chapter(chapter, 0, "Old station", text, null)),
                List.of(), List.of());
    }

    private Document script(UUID chapterId, UUID episodeId, UUID sceneId, UUID lineId, String dialogue) {
        String original = "A stranger appears at the old station.";
        var chapter = new Chapter(chapterId, 0, "Old station", original, null);
        var line = new Line(lineId, dialogue, "Lin", "", LineKind.DIALOGUE, null, null);
        var scene = new Scene(sceneId, "Night", "Station", "Night", "The train arrives.", List.of(line));
        var episode = new Episode(episodeId, "Old station", "Something appears", "", BigDecimal.valueOf(30),
                List.of(new Source(chapterId, 1, 0, original.length())), List.of(scene), List.of(), null);
        return new Document("Illustration", "", List.of(chapter), List.of(episode), List.of());
    }

    private JsonNode save(long version, Document document, int status) throws Exception {
        return request("PUT", workbench, new SaveRequest(version, document), null, status);
    }

    private JsonNode propose(Proposal proposal, UUID command, int status) throws Exception {
        return request("POST", workbench + "/proposals", proposal, command, status);
    }

    private Operation operation(JsonNode response) {
        return mapper.treeToValue(response, Operation.class);
    }

    private JsonNode candidate(Operation operation) throws Exception {
        return request("GET", workbench + "/proposals/" + operation.id(), null, null, 200);
    }

    private void complete(Operation operation, String result) {
        gateway.responses.add(result);
        assertThat(worker.runOnce("comic-text-test")).isEqualTo(1);
        assertThat(tasks.get(owner.userId(), project, operation.taskId()).status()).isEqualTo(Task.Status.SUCCEEDED);
    }

    private JsonNode taskContext(Operation operation) {
        String prompt = tasks.get(owner.userId(), project, operation.taskId()).input().path("prompt").asText();
        int start = prompt.indexOf(PROMPT_MARKER);
        assertThat(start).isGreaterThanOrEqualTo(0);
        return mapper.readTree(prompt.substring(start + PROMPT_MARKER.length()));
    }

    private JsonNode request(String method, String path, Object body, UUID key, int expected) throws Exception {
        var response = response(method, path, body, key);
        assertThat(response.statusCode()).as("%s %s: %s", method, path, response.body()).isEqualTo(expected);
        return mapper.readTree(response.body());
    }

    private HttpResponse<String> response(String method, String path, Object body, UUID key) throws Exception {
        var http = HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + path))
                .timeout(Duration.ofSeconds(10));
        if (key != null)
            http.header("Idempotency-Key", key.toString());
        if (body != null) {
            http.header(csrf.path("headerName").asText(), csrf.path("token").asText());
            http.header("Content-Type", "application/json");
        }
        var request = http.method(method, body == null
                ? HttpRequest.BodyPublishers.noBody()
                : HttpRequest.BodyPublishers.ofString(mapper.writeValueAsString(body))).build();
        return client.send(request, HttpResponse.BodyHandlers.ofString());
    }

    @TestConfiguration
    static class FakeConfig {
        @Bean
        @Primary
        FakeGateway fakeGateway() {
            return new FakeGateway();
        }
    }

    static class FakeGateway implements ChatGateway {
        private final ConcurrentLinkedQueue<String> responses = new ConcurrentLinkedQueue<>();
        private final List<String> capturedInputs = java.util.Collections.synchronizedList(new ArrayList<>());

        void reset() {
            responses.clear();
            capturedInputs.clear();
        }

        int calls() {
            return capturedInputs.size();
        }

        @Override
        public Exchange call(List<Message> messages, List<ToolCallback> tools, Map<String, Object> toolContext) {
            assertThat(tools).isEmpty();
            capturedInputs.add(messages.getLast().getText());
            String scripted = responses.poll();
            if (scripted == null)
                throw new IllegalStateException("Structured response fixture is empty");
            return new Exchange(1, new ChatResponse(List.of(new Generation(new AssistantMessage(scripted)))));
        }

        @Override
        public Capabilities capabilities() {
            return new Capabilities(false, false, false);
        }

        @Override
        public ModelDetails modelDetails() {
            return new ModelDetails(true, "TEST", "comic-text-fixture", false);
        }

        @Override
        public int configVersion() {
            return 1;
        }

        @Override
        public String configSource() {
            return "comic-text-fake";
        }
    }
}
