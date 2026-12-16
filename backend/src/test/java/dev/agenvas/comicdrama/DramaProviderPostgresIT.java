package dev.agenvas.comicdrama;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import dev.agenvas.asset.application.AssetService;
import dev.agenvas.asset.infrastructure.MediaToolRunner;
import dev.agenvas.bootstrap.AgenvasApplication;
import dev.agenvas.comicdrama.application.ComicDramaOperations;
import dev.agenvas.comicdrama.application.ComicDramaOperations.Kind;
import dev.agenvas.comicdrama.application.ComicDramaService;
import dev.agenvas.comicdrama.application.DramaProduction.Action;
import dev.agenvas.comicdrama.application.DramaProduction.Control;
import dev.agenvas.comicdrama.application.DramaProduction.Create;
import dev.agenvas.comicdrama.application.DramaProduction.Mode;
import dev.agenvas.comicdrama.application.DramaProduction.Quote;
import dev.agenvas.comicdrama.application.DramaProduction.QuoteRequest;
import dev.agenvas.comicdrama.application.DramaProduction.ShotTarget;
import dev.agenvas.comicdrama.application.DramaProduction.Settings;
import dev.agenvas.comicdrama.application.DramaProduction.Status;
import dev.agenvas.comicdrama.application.DramaProduction.View;
import dev.agenvas.comicdrama.application.DramaProductionService;
import dev.agenvas.comicdrama.application.DramaProductionWorker;
import dev.agenvas.comicdrama.application.DramaVideoModels;
import dev.agenvas.comicdrama.application.DramaMasterService;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Document;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Episode;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Line;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.LineKind;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Scene;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Shot;
import dev.agenvas.identity.application.IdentityService;
import dev.agenvas.provider.infrastructure.KlingClient;
import dev.agenvas.provider.infrastructure.WanClient;
import dev.agenvas.provider.application.MediaCapabilityService;
import dev.agenvas.provider.application.MediaExecutionWorker;
import dev.agenvas.provider.domain.AutoDlWorkflows;
import dev.agenvas.provider.infrastructure.AutoDlClient;
import dev.agenvas.shared.error.ApiProblemException;
import dev.agenvas.task.domain.Task;
import java.io.IOException;
import java.math.BigDecimal;
import java.net.InetSocketAddress;
import java.net.URI;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Base64;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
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

/** Real HTTP codecs, task leases, provider polling, MP4 archive and FFmpeg. Only the remote
 * service is simulated. No customer credentials, external requests or paid jobs. */
@Testcontainers
@DirtiesContext(classMode = DirtiesContext.ClassMode.AFTER_CLASS)
@SpringBootTest(classes = {AgenvasApplication.class, DramaProviderPostgresIT.LocalTransport.class}, properties = {
        "agenvas.comic-drama.scheduler-disabled=true", "agenvas.llm.scheduler-enabled=false",
        "agenvas.provider.media.scheduler-enabled=false"})
class DramaProviderPostgresIT {
    @Container
    static final PostgreSQLContainer POSTGRES = new PostgreSQLContainer("postgres:17.11-alpine");
    @TempDir
    static Path storage;
    private static final ObjectMapper JSON = new ObjectMapper();
    private static final HttpServer SERVER = server();
    private static final List<JsonNode> HUB = new CopyOnWriteArrayList<>();
    private static final List<JsonNode> KLING = new CopyOnWriteArrayList<>();
    private static final List<JsonNode> WAN = new CopyOnWriteArrayList<>();
    private static final List<JsonNode> AUTO = new CopyOnWriteArrayList<>();
    private static final AtomicInteger POLLS = new AtomicInteger();
    private static final AtomicInteger DOWNLOADS = new AtomicInteger();
    private static volatile byte[] footage;
    private static volatile byte[] silent;

    @DynamicPropertySource
    static void properties(DynamicPropertyRegistry r) {
        r.add("agenvas.storage.root", () -> storage.toString());
        r.add("agenvas.credentials.master-key-base64", () -> Base64.getEncoder().encodeToString(new byte[32]));
        r.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        r.add("spring.datasource.username", POSTGRES::getUsername);
        r.add("spring.datasource.password", POSTGRES::getPassword);
    }

    @AfterAll
    static void close() {
        SERVER.stop(0);
    }

    @TestConfiguration
    static class LocalTransport {
        @Bean
        @Primary
        KlingClient localKling(ObjectMapper mapper) {
            return new KlingClient(mapper, URI.create(origin()));
        }
        @Bean
        @Primary
        WanClient localWan(ObjectMapper mapper) {
            return new WanClient(mapper, URI.create(origin()));
        }
        @Bean
        @Primary
        AutoDlClient localAutoDl(ObjectMapper mapper) {
            return new AutoDlClient(mapper, URI.create(origin()));
        }
    }

    private static String origin() {
        return "http://127.0.0.1:" + SERVER.getAddress().getPort();
    }

    private static HttpServer server() {
        try {
            HttpServer http = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
            http.createContext("/", DramaProviderPostgresIT::serve);
            http.start();
            return http;
        } catch (IOException error) {
            throw new ExceptionInInitializerError(error);
        }
    }

    private static void serve(HttpExchange exchange) throws IOException {
        try (exchange) {
            var path = exchange.getRequestURI().getPath();
            String href = origin() + "/comfyui/outputs/take.mp4";
            if (path.equals("/comfyui/outputs/take.mp4") || path.equals("/comfyui/outputs/silent.mp4")) {
                var bytes = path.endsWith("/silent.mp4") ? silent : footage;
                DOWNLOADS.incrementAndGet();
                exchange.getResponseHeaders().set("Content-Type", "video/mp4");
                exchange.sendResponseHeaders(200, bytes.length);
                exchange.getResponseBody().write(bytes);
                return;
            }
            var data = JSON.createObjectNode();
            if (path.startsWith("/text-to-video/")) {
                KLING.add(JSON.readTree(exchange.getRequestBody().readAllBytes()));
                data.put("code", 0).putObject("data").put("id", "local-kling").put("status", "submitted");
            } else if (path.equals("/tasks")) {
                POLLS.incrementAndGet();
                data.put("code", 0).putArray("data").addObject().put("id", "local-kling").put("status", "succeeded")
                        .putArray("outputs").addObject().put("type", "video").put("id", "v0").put("url", href)
                        .put("duration", "5");
            } else if (path.equals(WanClient.VIDEO_PATH)) {
                WAN.add(JSON.readTree(exchange.getRequestBody().readAllBytes()));
                data.putObject("output").put("task_id", "local-wan").put("task_status", "RUNNING");
            } else if (path.equals("/api/v1/tasks/local-wan")) {
                POLLS.incrementAndGet();
                data.putObject("output").put("task_id", "local-wan").put("task_status", "SUCCEEDED").put("video_url",
                        href);
                data.putObject("usage").put("video_count", 1).put("duration", 5).put("output_video_duration", 5)
                        .put("input_video_duration", 0).put("fps", 30).put("SR", 720);
            } else if (path.startsWith("/openapi/v2/run/")) {
                HUB.add(JSON.readTree(exchange.getRequestBody().readAllBytes()));
                data.put("taskId", "hub-" + HUB.size()).put("status", "QUEUED");
            } else if (path.equals("/openapi/v2/query")) {
                POLLS.incrementAndGet();
                var ref = JSON.readTree(exchange.getRequestBody().readAllBytes()).path("taskId").asText();
                if (ref.startsWith("hub-")
                        && HUB.get(Integer.parseInt(ref.substring(4)) - 1).toString().contains("SilentTest"))
                    href = origin() + "/comfyui/outputs/silent.mp4";
                data.put("status", "SUCCESS").putArray("results").addObject().put("nodeId", "9")
                        .put("outputType", "mp4").put("url", href);
            } else {
                var detail = data.put("code", "Success").putObject("data");
                if (exchange.getRequestMethod().equals("POST")) {
                    AUTO.add(JSON.readTree(exchange.getRequestBody().readAllBytes()));
                    detail.put("task_id", "auto-" + AUTO.size()).put("status", "QUEUED");
                } else {
                    POLLS.incrementAndGet();
                    detail.put("task_id", path.substring(path.lastIndexOf('/') + 1)).put("status", "SUCCESS")
                            .putArray("results").addObject().put("type", "video").put("output_type", "output")
                            .put("url", href);
                }
            }
            var bytes = JSON.writeValueAsBytes(data);
            exchange.getResponseHeaders().set("Content-Type", "application/json");
            exchange.sendResponseHeaders(200, bytes.length);
            exchange.getResponseBody().write(bytes);
        }
    }

    @Autowired
    IdentityService identities;
    @Autowired
    MediaCapabilityService catalog;
    @Autowired
    DramaVideoModels models;
    @Autowired
    DramaMasterService masters;
    @Autowired
    DramaProductionService production;
    @Autowired
    DramaProductionWorker coordinator;
    @Autowired
    MediaExecutionWorker worker;
    @Autowired
    ComicDramaOperations operations;
    @Autowired
    ComicDramaService workbenches;
    @Autowired
    AssetService assets;
    @Autowired
    MediaToolRunner tools;
    @Autowired
    JdbcClient jdbc;
    private static UUID owner;

    @BeforeEach
    void setup() throws IOException {
        if (owner == null) {
            owner = identities.setup("studio-admin", "synthetic-studio-password-123").userId();
            var file = storage.resolve("reference.mp4");
            tools.ffmpeg(List.of("-hide_banner", "-loglevel", "error", "-nostdin", "-f", "lavfi",
                    "-i", "testsrc2=s=320x180:r=30", "-f", "lavfi", "-i", "sine=frequency=450:sample_rate=48000",
                    "-t", "5", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-y", file.toString()));
            footage = Files.readAllBytes(file);
            var mute = storage.resolve("silent.mp4");
            tools.ffmpeg(List.of("-nostdin", "-loglevel", "error", "-i", file.toString(), "-an", "-c:v", "copy", "-y",
                    mute.toString()));
            silent = Files.readAllBytes(mute);
        }
        HUB.clear();
        KLING.clear();
        WAN.clear();
        AUTO.clear();
        DOWNLOADS.set(0);
        POLLS.set(0);
    }

    @Test
    void nativeKlingSoundIsExplicitOnTheWireAndTheRealTakeIsAssembled() throws IOException {
        var connection = catalog.createConnection("series-kling", "Local Kling fixture", "KLING", null,
                "synthetic-kling-key");
        var video = catalog.publishCapability(connection.id(), "Native take", "KLING_VIDEO",
                JSON.createObjectNode().put("model", "kling-3.0"));
        var model = model(video.id());
        assertThat(model.nativeAudio().name()).isEqualTo("SELECTABLE");
        assertThat(model.textToVideo()).isTrue();
        var project = series(video.id(), true);
        var pending = progress(project);
        var plan = quote(project, pending);
        assertThat(plan.items()).hasSize(1);
        assertThat(KLING).isEmpty();
        approve(project, pending, plan);
        assertMaster(project);
        assertThat(KLING).singleElement().satisfies(body -> {
            assertThat(body.at("/settings/audio").asText()).isEqualTo("native");
            assertThat(body.at("/settings/duration").asInt()).isEqualTo(5);
            assertThat(body.at("/settings/aspect_ratio").asText()).isEqualTo("16:9");
            assertThat(body.at("/settings/multi_shot").asBoolean(true)).isFalse();
            assertThat(body.toString()).contains("靠岸了。", "lighthouse");
        });
    }

    @Test
    void wanReceivesTheActualDialogueAndAudioFlagBeforeItsResultIsDownloaded() throws IOException {
        // The profile has a syntactically valid fixture identity. LocalTransport routes every
        // create and poll to this class's loopback server and every result URL is loopback too.
        var connection = catalog.createConnection("series-wan", "Local Wan fixture", "WAN",
                "https://synthetic.cn-beijing.maas.aliyuncs.com", "synthetic-wan-key");
        var video = catalog.publishCapability(connection.id(), "Wan take", "WAN_VIDEO",
                JSON.createObjectNode().put("model", "wan3.0-video"));
        var model = model(video.id());
        assertThat(model.textToVideo()).isTrue();
        assertThat(model.nativeAudio().name()).isEqualTo("SELECTABLE");
        var project = series(video.id(), true);
        var pending = progress(project);
        var plan = quote(project, pending);
        assertThat(plan.items()).hasSize(1);
        assertThat(WAN).isEmpty();
        approve(project, pending, plan);
        assertMaster(project);
        assertThat(WAN).singleElement().satisfies(body -> {
            assertThat(body.at("/input/prompt").asText()).contains("靠岸了。", "lighthouse");
            assertThat(body.at("/parameters/audio").asBoolean()).isTrue();
            assertThat(body.at("/parameters/duration").asInt()).isEqualTo(5);
            assertThat(body.at("/parameters/ratio").asText()).isEqualTo("16:9");
        });
    }

    @Test
    void directsRunningHubFromAShotThroughARealHttpRoundTripAndCutsTheReturnedMovie() throws IOException {
        var connection = catalog.createConnection("series-rh", "RH studio fixture", "RUNNINGHUB",
                origin(), "fake-runninghub-key");
        var settings = JSON.readTree("""
                {"runningHub":{"schemaVersion":1,"protocolVersion":"V2","targetType":"WORKFLOW","targetId":"123456",
                "usePersonalQueue":false,"addMetadata":false,"fields":[
                 {"key":"prompt","label":"Story","type":"STRING","source":"PROMPT","required":true,
                  "nodeId":"1","fieldName":"prompt","maxLength":260},
                 {"key":"length","label":"Length","type":"INTEGER","source":"DURATION_SECONDS","required":true,
                  "minimum":1,"maximum":10,"nodeId":"2","fieldName":"seconds"},
                 {"key":"input6","label":"Frame","type":"SELECT","required":true,"defaultValue":"9:16 (vertical)",
                 "options":[{"label":"Wide","value":"16:9 (wide)"},{"label":"Vertical","value":"9:16 (vertical)"}],
                 "nodeId":"3","fieldName":"aspect_ratio"}],
                "outputs":[{"kind":"VIDEO","primary":true,"maxCount":1}]}}
                """);
        var video = catalog.publishCapability(connection.id(), "Tidal workflow", "RUNNINGHUB_VIDEO", settings);
        var model = model(video.id());
        assertThat(model.mock()).isFalse();
        assertThat(model.textToVideo()).isTrue();
        assertThat(model.timed()).isTrue();
        assertThat(model.limitation()).isNull();
        var project = series(video.id(), true);
        var pending = progress(project);
        assertThat(pending.status()).as("before model call %s", pending.problem()).isEqualTo(Status.AWAITING_APPROVAL);
        var quote = quote(project, pending);
        assertThat(quote.items()).singleElement().satisfies(item -> {
            assertThat(item.kind()).isEqualTo(Kind.VIDEO);
            assertThat(item.details().prompt()).hasSizeLessThanOrEqualTo(260).contains("lighthouse", "靠岸了。");
            assertThat(item.mock()).isFalse();
        });
        assertThat(HUB).isEmpty();
        assertThat(operations.list(owner, project, null, null)).isEmpty();
        approve(project, pending, quote);
        assertMaster(project);
        assertThat(HUB).singleElement().satisfies(submission -> {
            var nodes = submission.path("nodeInfoList");
            assertThat(nodes.toString()).contains("lighthouse", "16:9 (wide)").doesNotContain("9:16 (vertical)");
            assertThat(nodes.valueStream().filter(node -> "seconds".equals(node.path("fieldName").asText()))
                    .map(node -> node.path("fieldValue").asText()).toList()).containsExactly("5");
        });
        assertThat(AUTO).isEmpty();
    }

    @Test
    void automaticallyStagesAndPinsAnImageAndSpokenLineBeforeCallingAMixedInputVideoModel() throws IOException {
        var connection = catalog.createConnection("series-auto", "AutoDL studio fixture", "AUTODL", null,
                "fake-autodl-key");
        var settings = JSON.createObjectNode().put("workflowId", "minimax_h3_z0903").put("videoResolution", "480p");
        var video = catalog.publishCapability(connection.id(), "H3 mixed", AutoDlWorkflows.ADAPTER_ID, settings);
        var model = model(video.id());
        assertThat(model.mock()).isFalse();
        assertThat(model.requiredImages()).isEqualTo(1);
        assertThat(model.requiredAudio()).isEqualTo(1);
        assertThat(model.textToVideo()).isFalse();
        var project = series(video.id(), false);
        var pending = progress(project);
        var inputs = quote(project, pending);
        assertThat(inputs.items()).extracting(item -> item.kind()).containsExactlyInAnyOrder(Kind.KEYFRAME,
                Kind.DUBBING);
        assertThat(inputs.deferredVideos()).isOne();
        approve(project, pending, inputs);
        var ready = progress(project);
        assertThat(ready.status()).as("prerequisites %s", ready.problem()).isEqualTo(Status.AWAITING_APPROVAL);
        assertThat(AUTO).isEmpty();
        var shots = quote(project, ready);
        assertThat(shots.items()).singleElement().satisfies(item -> {
            assertThat(item.kind()).isEqualTo(Kind.VIDEO);
            assertThat(item.mock()).isFalse();
        });
        approve(project, ready, shots);
        assertMaster(project);
        assertThat(HUB).isEmpty();
        assertThat(AUTO).singleElement().satisfies(request -> {
            assertThat(request.path("ref_audio_0").asText()).startsWith("data:audio/");
            assertThat(request.path("ref_image_0").asText()).startsWith("data:image/");
            assertThat(request.path("resolution").asText()).isEqualTo("480p横(864*480)");
            assertThat(request.path("prompt").asText()).contains("lighthouse");
        });
    }

    @Test
    void aVoiceConditionedTrialRequestsItsOwnFrameAndOneReferenceBeforeSubmittingVideo() {
        var connection = catalog.createConnection("trial-auto", "Trial fixture", "AUTODL", null, "local-trial");
        var settings = JSON.createObjectNode().put("workflowId", "minimax_h3_z0903").put("videoResolution", "480p");
        var model = catalog.publishCapability(connection.id(), "Trial mixed", AutoDlWorkflows.ADAPTER_ID, settings);
        var project = series(model.id(), false);
        var pending = progress(project);
        var picture = quote(project, pending).items().stream().filter(item -> item.kind() == Kind.KEYFRAME)
                .findFirst().orElseThrow();
        var target = new ShotTarget(picture.episodeId(), picture.targetId());
        for (int phase = 0; phase < 2; phase++) {
            var priced = production.quote(owner, project, new QuoteRequest(pending.basisVersion(), pending.version(),
                    null, null, null, true, null, null, target));
            if (phase == 0)
                assertThat(priced.items()).extracting(item -> item.kind())
                        .containsExactlyInAnyOrder(Kind.KEYFRAME, Kind.DUBBING);
            else
                assertThat(priced.items()).extracting(item -> item.kind()).containsExactly(Kind.VIDEO);
            assertThat(AUTO).isEmpty();
            var request = new Control(pending.basisVersion(), pending.version(), Action.APPROVE, null, null,
                    null, null, priced.token(), null, null, true, null, null, target);
            production.command(owner, project, UUID.randomUUID(), request);
            pending = progress(project);
            if (phase == 0) {
                assertThat(pending.status()).isEqualTo(Status.AWAITING_APPROVAL);
                assertThat(pending.trial().target()).isEqualTo(target);
                assertThat(pending.trial().videoVersionId()).isNull();
            }
        }
        assertThat(AUTO).hasSize(1);
        assertThat(pending.status()).isEqualTo(Status.COMPLETED);
    }

    @Test
    void repairsMissingOriginalDialogueAcrossEpisodesWithOneVoiceApprovalAndNoVideoResubmission() {
        var connection = catalog.createConnection("series-repair", "Repair studio", "RUNNINGHUB",
                origin(), "fake-runninghub-key");
        var spec = JSON.readTree("""
                {"runningHub":{"schemaVersion":1,"protocolVersion":"V2","targetType":"WORKFLOW","targetId":"123456",
                "usePersonalQueue":false,"addMetadata":false,"fields":[
                 {"key":"prompt","label":"Story","type":"STRING","source":"PROMPT","required":true,
                  "nodeId":"1","fieldName":"prompt"}],
                "outputs":[{"kind":"VIDEO","primary":true,"maxCount":1}]}}
                """);
        var video = catalog.publishCapability(connection.id(), "Repair video", "RUNNINGHUB_VIDEO", spec);
        var episodes = new java.util.ArrayList<Episode>();
        for (int i = 0; i < 3; i++) {
            var line = new Line(UUID.randomUUID(), "靠岸了。", "阿青", "", LineKind.DIALOGUE, null, null);
            var scene = new Scene(UUID.randomUUID(), "Pier " + i, "Ferry", "Night", "The fog lifts.", List.of(line));
            var shot = new Shot(UUID.randomUUID(), scene.id(), "Beacon",
                    i == 1 ? "Study the lighthouse" : "SilentTest lighthouse",
                    "Wide", 5000, List.of(line.id()), null, null, List.of(), null);
            episodes.add(new Episode(UUID.randomUUID(), "Landing " + i, "", "", BigDecimal.valueOf(15), List.of(),
                    List.of(scene), List.of(shot), null));
        }
        var request = new Create("Storm", new Document("Cinema", "", List.of(), episodes, List.of()),
                new Settings(Mode.CONTINUOUS, 3, 15, "16:9", "720P", false, video.id(), 5, true), true);
        var project = production.create(owner, UUID.randomUUID(), request).id();
        var first = progress(project);
        var takes = quote(project, first);
        assertThat(takes.items()).hasSize(3).allSatisfy(item -> assertThat(item.kind()).isEqualTo(Kind.VIDEO));
        approve(project, first, takes);
        var next = progress(project);
        assertThat(next.status()).as("%s / %s", next.stage(), next.problem()).isEqualTo(Status.AWAITING_APPROVAL);
        assertThat(next.problem()).isEqualTo("DRAMA_SILENT_DIALOGUE");
        var draft = workbenches.get(owner, project).document();
        assertThat(draft.episodes()).extracting(ep -> ep.edit().clips().getFirst().keepAudio())
                .containsExactly(false, true, false);
        var repair = quote(project, next);
        assertThat(repair.items()).hasSize(2).allSatisfy(item -> assertThat(item.kind()).isEqualTo(Kind.DUBBING));
        assertThat(repair.items()).extracting(item -> item.episodeId()).containsExactlyInAnyOrder(
                episodes.getFirst().id(), episodes.getLast().id());
        assertThat(operations.list(owner, project, null, null)).noneMatch(op -> op.kind() == Kind.DUBBING);
        approve(project, next, repair);
        var done = progress(project);
        assertThat(done.status()).as("%s / %s", done.stage(), done.problem()).isEqualTo(Status.COMPLETED);
        assertThat(HUB).hasSize(3);
        assertThat(DOWNLOADS).hasValue(3);
        var output = workbenches.get(owner, project).document();
        assertThat(output.episodes()).extracting(ep -> ep.edit().clips()).containsExactlyElementsOf(
                draft.episodes().stream().map(ep -> ep.edit().clips()).toList());
        var receipts = operations.list(owner, project, null, null);
        assertThat(receipts).filteredOn(op -> op.kind() == Kind.EXPORT && op.status() == Task.Status.SUCCEEDED)
                .hasSize(3);
        assertThat(receipts).filteredOn(op -> op.kind() == Kind.EXPORT && op.status() == Task.Status.FAILED).hasSize(2);
        var master = masters
                .manifest(new DramaMasterService.Request(owner, project, done.basisVersion(), done.version()));
        assertThat(master.durationMs()).isEqualTo(15_000);
        assertThat(master.captionCount()).isEqualTo(3);
    }

    @Test
    void checksTheActiveInputsForTheSelectedAspectRatioBeforeChargingForAnyFirstFrame() {
        var connection = catalog.createConnection("series-conditional", "Conditional", "RUNNINGHUB",
                origin(), "fake-runninghub-key");
        var settings = JSON.readTree("""
                {"runningHub":{"schemaVersion":1,"protocolVersion":"V2","targetType":"WORKFLOW","targetId":"123456",
                "usePersonalQueue":false,"addMetadata":false,"fields":[
                 {"key":"prompt","label":"Story","type":"STRING","source":"PROMPT","required":true,
                  "nodeId":"1","fieldName":"prompt"},
                 {"key":"input6","label":"Frame","type":"SELECT","required":true,"defaultValue":"9:16 (vertical)",
                 "options":[{"label":"Wide","value":"16:9 (wide)"},{"label":"Vertical","value":"9:16 (vertical)"}],
                 "nodeId":"3","fieldName":"aspect_ratio"},
                 {"key":"subject","label":"Scene","type":"IMAGE","required":true,"nodeId":"4","fieldName":"image",
                 "enabledWhen":{"field":"input6","value":"9:16 (vertical)"}}],
                "outputs":[{"kind":"VIDEO","primary":true,"maxCount":1}]}}
                """);
        var video = catalog.publishCapability(connection.id(), "Conditional camera", "RUNNINGHUB_VIDEO", settings);
        var horizontal = model(video.id());
        assertThat(horizontal.requiredImages()).isZero();
        assertThat(horizontal.timed()).isFalse();
        var vertical = models.catalog("9:16").stream().filter(candidate -> candidate.id().equals(video.id()))
                .findFirst().orElseThrow();
        assertThat(vertical.requiredImages()).isOne();
        assertThat(vertical.timed()).isFalse();
        assertThat(HUB).isEmpty();
    }

    @Test
    void neverOrdersAFirstFrameWhenTheRequiredVoiceCannotBeSupplied() {
        var connection = catalog.createConnection("series-silent", "Silent shot", "AUTODL", null, "fake-autodl-key");
        var settings = JSON.createObjectNode().put("workflowId", "minimax_h3_z0903").put("videoResolution", "480p");
        var video = catalog.publishCapability(connection.id(), "H3 silent", AutoDlWorkflows.ADAPTER_ID, settings);
        for (boolean naturalSound : List.of(false, true)) {
            var project = series(video.id(), naturalSound, true);
            var pending = progress(project);
            assertThat(pending.status()).isEqualTo(Status.AWAITING_APPROVAL);
            assertThatThrownBy(() -> quote(project, pending)).isInstanceOfSatisfying(ApiProblemException.class,
                    error -> assertThat(error.code())
                            .isEqualTo(naturalSound ? "DRAMA_DUBBING_REQUIRED" : "DRAMA_VOICE_REFERENCE_REQUIRED"));
            assertThat(operations.list(owner, project, null, null)).isEmpty();
        }
        assertThat(AUTO).isEmpty();
        assertThat(HUB).isEmpty();
    }

    private DramaVideoModels.Model model(UUID id) {
        return models.catalog("16:9").stream().filter(candidate -> candidate.id().equals(id)).findFirst().orElseThrow();
    }

    private UUID series(UUID id, boolean naturalSound) {
        return series(id, naturalSound, false);
    }

    private UUID series(UUID id, boolean naturalSound, boolean silent) {
        var line = new Line(UUID.randomUUID(), "靠岸了。", "阿青", "", LineKind.DIALOGUE, null, null);
        var scene = new Scene(UUID.randomUUID(), "Pier", "Ferry", "Night", "The fog lifts.",
                silent ? List.of() : List.of(line));
        var shot = new Shot(UUID.randomUUID(), scene.id(), "Light", "Track towards the lighthouse.", "Wide", 5000,
                silent ? List.of() : List.of(line.id()), null, null, List.of(), null);
        var episode = new Episode(UUID.randomUUID(), "Landfall", "", "", BigDecimal.valueOf(15), List.of(),
                List.of(scene),
                List.of(shot), null);
        var request = new Create("Storm", new Document("Cinematic", "", List.of(), List.of(episode), List.of()),
                new Settings(Mode.CONTINUOUS, 1, 15, "16:9", "720P", false, id, 5, naturalSound), true);
        return production.create(owner, UUID.randomUUID(), request).id();
    }

    private Quote quote(UUID project, View pending) {
        return production.quote(owner, project, new QuoteRequest(pending.basisVersion(), pending.version(),
                null, null, null, true, null));
    }

    private void approve(UUID project, View pending, Quote quote) {
        var request = new Control(pending.basisVersion(), pending.version(), Action.APPROVE, null, null,
                null, null, quote.token(), null, null, true, null, null, null);
        var key = UUID.randomUUID();
        production.command(owner, project, key, request);
        production.command(owner, project, key, request);
    }

    private View progress(UUID project) {
        for (int step = 0; step < 32; step++) {
            var current = production.view(owner, project);
            if (current.status() != Status.RUNNING)
                return current;
            coordinator.advanceOne();
            worker.submitOnce("studio-http");
            jdbc.sql(
                    "update task set next_action_at=now() - interval '1 second' where project_id=:id and status='WAITING_PROVIDER'")
                    .param("id", project).update();
            worker.pollOnce("studio-http");
        }
        throw new AssertionError("No production checkpoint");
    }

    private void assertMaster(UUID project) throws IOException {
        var done = progress(project);
        var receipts = operations.list(owner, project, null, null);
        assertThat(done.status()).as("stage %s, problem %s, receipts %s", done.stage(), done.problem(),
                receipts.stream().map(op -> op.kind() + ":" + op.status() + ":" + op.errorCode()).toList())
                .isEqualTo(Status.COMPLETED);
        assertThat(POLLS).hasValue(1);
        assertThat(DOWNLOADS).hasValue(1);
        assertThat(receipts).allSatisfy(op -> assertThat(op.status()).isEqualTo(Task.Status.SUCCEEDED));
        var episode = workbenches.get(owner, project).document().episodes().getFirst();
        var take = episode.shots().getFirst().videoVersionId();
        assertThat(take).isNotNull();
        assertThat(episode.edit().clips()).singleElement()
                .satisfies(clip -> assertThat(clip.versionId()).isEqualTo(take));
        var master = receipts.stream().filter(op -> op.kind() == Kind.EXPORT).findFirst().orElseThrow();
        assertThat(assets.metadata(owner, project, master.resultAssetId()).contentType()).isEqualTo("video/mp4");
        var request = new DramaMasterService.Request(owner, project, done.basisVersion(), done.version());
        var manifest = masters.manifest(request);
        assertThat(manifest.durationMs()).isEqualTo(5000);
        assertThat(manifest.chapters()).hasSize(1);
        assertThat(manifest.captionCount()).isEqualTo(1);
        assertThat(new String(masters.subtitles(request), java.nio.charset.StandardCharsets.UTF_8)).contains("靠岸了。");
        masters.movie(request, (path, size) -> assertThat(Files.size(path)).isEqualTo(size).isPositive());
    }
}
