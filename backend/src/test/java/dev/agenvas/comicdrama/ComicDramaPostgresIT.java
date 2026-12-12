package dev.agenvas.comicdrama;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.authentication;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.security.test.web.servlet.setup.SecurityMockMvcConfigurers.springSecurity;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;
import static org.springframework.test.web.servlet.setup.MockMvcBuilders.webAppContextSetup;

import dev.agenvas.artifact.application.ArtifactService;
import dev.agenvas.artifact.domain.Artifact;
import dev.agenvas.asset.application.AssetService;
import dev.agenvas.bootstrap.AgenvasApplication;
import dev.agenvas.canvas.application.CanvasService;
import dev.agenvas.character.application.CharacterModels.CharacterContent;
import dev.agenvas.character.application.CharacterModels.CharacterLook;
import dev.agenvas.character.application.CharacterModels.CharacterView;
import dev.agenvas.character.application.CharacterModels.SaveCharacter;
import dev.agenvas.character.application.CharacterService;
import dev.agenvas.comicdrama.api.ComicDramaController.SaveRequest;
import dev.agenvas.comicdrama.application.ComicDramaOperations;
import dev.agenvas.comicdrama.application.ComicDramaOperations.Kind;
import dev.agenvas.comicdrama.application.ComicDramaOperations.MediaRequest;
import dev.agenvas.comicdrama.application.ComicDramaOperations.Proposal;
import dev.agenvas.comicdrama.application.ComicDramaSampleService;
import dev.agenvas.comicdrama.application.ComicDramaService;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Chapter;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Document;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Episode;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Line;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.LineKind;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Reference;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.ReferenceKind;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Scene;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Shot;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Source;
import dev.agenvas.identity.application.AdminPrincipal;
import dev.agenvas.identity.application.IdentityService;
import dev.agenvas.project.application.ProjectService;
import dev.agenvas.project.domain.Project;
import dev.agenvas.provider.application.MediaCapabilityService;
import dev.agenvas.shared.error.ApiProblemException;
import dev.agenvas.storyboard.application.StoryboardService;
import dev.agenvas.storyboard.domain.Storyboard.Role;
import dev.agenvas.support.CanvasMediaFixture;
import dev.agenvas.task.application.TaskService;
import dev.agenvas.task.domain.Task;
import java.awt.image.BufferedImage;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.math.BigDecimal;
import java.nio.file.Path;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.stream.IntStream;
import javax.imageio.ImageIO;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.dao.DataAccessException;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.test.annotation.DirtiesContext;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.web.context.WebApplicationContext;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.postgresql.PostgreSQLContainer;
import tools.jackson.databind.ObjectMapper;

/** An isolated real PostgreSQL checks revision atomicity and the authenticated public endpoints. */
@Testcontainers
@DirtiesContext(classMode = DirtiesContext.ClassMode.AFTER_CLASS)
@SpringBootTest(classes = AgenvasApplication.class, properties = {
        "agenvas.llm.scheduler-enabled=false", "agenvas.provider.media.scheduler-enabled=false"})
class ComicDramaPostgresIT {
    @Container
    static final PostgreSQLContainer POSTGRES = new PostgreSQLContainer("postgres:17.11-alpine");
    @TempDir
    static Path storage;

    @DynamicPropertySource
    static void properties(DynamicPropertyRegistry registry) {
        registry.add("agenvas.storage.root", () -> storage.toString());
        registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        registry.add("spring.datasource.username", POSTGRES::getUsername);
        registry.add("spring.datasource.password", POSTGRES::getPassword);
    }

    @Autowired
    ComicDramaService workbenches;
    @Autowired
    ComicDramaOperations operations;
    @Autowired
    TaskService tasks;
    @Autowired
    MediaCapabilityService capabilities;
    @Autowired
    IdentityService identities;
    @Autowired
    ProjectService projects;
    @Autowired
    ArtifactService artifacts;
    @Autowired
    AssetService assets;
    @Autowired
    CanvasService canvas;
    @Autowired
    StoryboardService storyboards;
    @Autowired
    CharacterService characters;
    @Autowired
    ComicDramaSampleService samples;
    @Autowired
    WebApplicationContext context;
    @Autowired
    ObjectMapper mapper;
    @Autowired
    JdbcClient jdbc;
    AdminPrincipal owner;
    UUID project;

    @BeforeEach
    void setup() {
        owner = jdbc.sql("select id from app_user where login_name='comic-drama-admin'").query(UUID.class).optional()
                .map(id -> new AdminPrincipal(id, "comic-drama-admin"))
                .orElseGet(() -> identities.setup("comic-drama-admin", "comic-drama-test-password-123"));
        project = projects.create(owner.userId(), "Comic drama", Project.AspectRatio.PORTRAIT_9_16).id();
    }

    @Test
    void normalizesChapterVersionsAndKeepsHistoricRangesAfterEditAndRemoval() {
        UUID chapterId = UUID.randomUUID();
        var chapter = new Chapter(chapterId, 0, "First chapter", "夜🌙城", null);
        var draft = document(List.of(chapter), List.of(episode(new Source(chapterId, 0, 1, 3))));
        var initial = workbenches.save(owner.userId(), project, 0, draft);
        assertThat(initial.version()).isEqualTo(1);
        assertThat(initial.document().chapters().getFirst().version()).isEqualTo(1);
        assertThat(initial.document().episodes().getFirst().sources())
                .containsExactly(new Source(chapterId, 1, 1, 3));
        assertThat(workbenches.save(owner.userId(), project, 1, initial.document())).isEqualTo(initial);

        var edited = workbenches.save(owner.userId(), project, 1, document(
                List.of(new Chapter(chapterId, 61, "Changed", "城", null)), initial.document().episodes()));
        assertThat(edited.document().chapters().getFirst().version()).isEqualTo(2);
        assertThat(edited.document().episodes()).isEqualTo(initial.document().episodes());

        var removed = workbenches.save(owner.userId(), project, 2, document(List.of(), edited.document().episodes()));
        assertThat(removed.document().chapters()).isEmpty();
        assertThat(workbenches.chapterRevision(owner.userId(), project, chapterId, 1).text()).isEqualTo(chapter.text());
        assertThat(workbenches.revision(owner.userId(), project, 1)).isEqualTo(initial);

        var restored = workbenches.save(owner.userId(), project, 3, draft);
        assertThat(restored.document().chapters().getFirst().version()).isEqualTo(3);
        assertThat(restored.document().episodes().getFirst().sources().getFirst().chapterVersion()).isEqualTo(3);
        assertThat(workbenches.revisions(owner.userId(), project, 4L, 2))
                .extracting(ComicDramaWorkspace.Revision::version)
                .containsExactly(3L, 2L);
        assertThat(jdbc.sql("select count(*) from comic_drama_chapter_revision where project_id = :project")
                .param("project", project).query(Long.class).single()).isEqualTo(3);
        assertThat(eventCount()).isEqualTo(4);
        assertThatThrownBy(() -> jdbc.sql("delete from comic_drama_chapter_revision where project_id = :project")
                .param("project", project).update()).isInstanceOf(DataAccessException.class);
    }

    @Test
    void rejectsInvalidUnicodeRangesAndForeignProjectSourcesWithoutPersistingAnything() {
        UUID chapterId = UUID.randomUUID();
        var ch = new Chapter(chapterId, 1, "Chapter", "夜🌙城", null);
        assertThatThrownBy(() -> workbenches.save(owner.userId(), project, 0,
                document(List.of(ch), List.of(episode(new Source(chapterId, 1, 1, 2))))))
                .extracting(error -> ((ApiProblemException) error).code()).isEqualTo("COMIC_DRAMA_INVALID");
        UUID other = projects.create(owner.userId(), "Other", Project.AspectRatio.PORTRAIT_9_16).id();
        UUID otherSource = text(other, ch.text());
        var link = new Chapter(chapterId, 1, "Chapter", ch.text(), otherSource);
        assertThatThrownBy(() -> workbenches.save(owner.userId(), project, 0, document(List.of(link), List.of())))
                .extracting(error -> ((ApiProblemException) error).code()).isEqualTo("RESOURCE_NOT_FOUND");
        assertThat(workbenches.get(owner.userId(), project)).isEqualTo(ComicDramaWorkspace.empty());
        assertThat(eventCount()).isZero();
    }

    @Test
    void concurrentSavesHaveExactlyOneWinnerAndOneEvent() throws Exception {
        var release = new CountDownLatch(1);
        try (var concurrent = Executors.newVirtualThreadPerTaskExecutor()) {
            var first = concurrent.submit(() -> saveConcurrently(release, "first"));
            var second = concurrent.submit(() -> saveConcurrently(release, "second"));
            release.countDown();
            assertThat(List.of(first.get(15, TimeUnit.SECONDS), second.get(15, TimeUnit.SECONDS)))
                    .containsExactlyInAnyOrder("SAVED", "COMIC_DRAMA_VERSION_CONFLICT");
        }
        assertThat(workbenches.revisions(owner.userId(), project, null, 10)).hasSize(1);
        assertThat(eventCount()).isEqualTo(1);
    }

    @Test
    void storyboardUsesOnlyNamedVisualAssetsAndFreezesTheirNotesWithoutBindingMedia() {
        var user = owner.userId();
        var initial = samples.install(user, project, UUID.randomUUID(), 0, sample());
        var first = initial.document().episodes().getFirst();
        var image = first.shots().getFirst().imageVersionId();
        var look = new CharacterLook(UUID.randomUUID(), "Journey", "Blue coat", "", "",
                List.of(new CharacterView(image, "Front", "View metadata")));
        characters.save(user, project, UUID.randomUUID(), new SaveCharacter(UUID.randomUUID(), 0,
                new CharacterContent("Traveler", "Short silver hair", List.of(look), null)));
        var scene = new Reference(UUID.randomUUID(), "Platform", ReferenceKind.SCENE,
                first.shots().get(1).imageVersionId(), "Snow at night", List.of("Station", "Depot"));
        var prop = new Reference(UUID.randomUUID(), "Lantern", ReferenceKind.PROP, image,
                "Red silk", List.of());
        var unrelated = new Reference(UUID.randomUUID(), "Piano", ReferenceKind.PROP,
                first.shots().get(2).imageVersionId(), "Unrelated note", List.of());
        var document = new Document("", "", initial.document().chapters(), List.of(first),
                List.of(scene, prop, unrelated));
        var saved = workbenches.save(user, project, initial.version(), document);
        assertThat(workbenches.get(user, project).document().references()).containsExactly(scene, prop, unrelated);
        var request = new Proposal(saved.version(), Kind.STORYBOARD, first.id(), first.scenes().getFirst().id(),
                List.of(), "", null);
        var command = UUID.randomUUID();
        var operation = operations.propose(user, project, command, request);
        var prompt = tasks.get(user, project, operation.taskId()).input().path("prompt").asText();
        assertThat(prompt).contains("lineIds", "durationMs", "targetSeconds").hasSizeLessThanOrEqualTo(20_000);
        var assets = mapper.readTree(prompt.split("\nStory input:\n", 2)[1]).path("assets");
        assertThat(assets).hasSize(3);
        assertThat(assets.toString()).contains("Traveler", "Journey", "Short silver hair", "Platform", "Station",
                "Snow at night", "Lantern", "Red silk")
                .doesNotContain("Depot", "Piano", "View metadata", image.toString(), look.id().toString());
        assertThat(workbenches.get(user, project)).isEqualTo(saved);
        workbenches.save(user, project, saved.version(), initial.document());
        assertThat(operations.propose(user, project, command, request).taskId()).isEqualTo(operation.taskId());
        assertThat(tasks.get(user, project, operation.taskId()).input().path("prompt").asText()).isEqualTo(prompt);
    }

    @Test
    void pinsAProjectCharacterLookAndNarrativePreferenceInTheExactWorkbenchRevision() {
        var initial = samples.install(owner.userId(), project, UUID.randomUUID(), 0, sample());
        var first = initial.document().episodes().getFirst();
        var shot = first.shots().getFirst();
        var character = UUID.randomUUID();
        var lookId = UUID.randomUUID();
        var look = new CharacterLook(lookId, "On the platform", "Blue coat", "", "",
                List.of(new CharacterView(shot.imageVersionId(), "Front", "")));
        var profile = characters.save(owner.userId(), project, character, new SaveCharacter(UUID.randomUUID(), 0,
                new CharacterContent("Traveler", "", List.of(look), null)));
        var selection = new ComicDramaWorkspace.CharacterLook(profile.id(), profile.version(), lookId);
        var setting = new Reference(UUID.randomUUID(), "Platform", ReferenceKind.SCENE,
                first.shots().get(1).imageVersionId(), "", List.of("Station"));
        var prop = new Reference(UUID.randomUUID(), "Lantern", ReferenceKind.PROP,
                first.shots().get(2).imageVersionId(), "Red paper", List.of());
        var pinned = new Shot(shot.id(), shot.sceneId(), shot.title(), shot.description(), shot.framing(),
                shot.durationMs(), shot.lineIds(), shot.imageVersionId(), null,
                List.of(setting.versionId(), prop.versionId()),
                shot.appearanceBasis(), null, null, null, List.of(selection));
        var episode = new Episode(first.id(), first.title(), first.outline(), first.handoff(), first.targetSeconds(),
                first.sources(), first.scenes(), List.of(pinned), null);
        var draft = new Document("Ink", "", initial.document().chapters(), List.of(episode), List.of(setting, prop),
                "Reveal the answer only in the final shot.");
        var saved = workbenches.save(owner.userId(), project, initial.version(), draft);
        characters.save(owner.userId(), project, character, new SaveCharacter(UUID.randomUUID(), profile.version(),
                new CharacterContent("Later revision", "", List.of(), null)));
        assertThat(workbenches.revision(owner.userId(), project, saved.version()).document().narrativePreference())
                .isEqualTo(draft.narrativePreference());
        assertThat(workbenches.save(owner.userId(), project, saved.version(), saved.document())).isEqualTo(saved);
        assertThat(saved.document().episodes().getFirst().shots().getFirst().characterLooks())
                .containsExactly(selection);

        var binding = capabilities.defaultFor(Task.Kind.IMAGE_GENERATION);
        var request = new MediaRequest(saved.version(), episode.id(), Kind.KEYFRAME, pinned.id(),
                binding.capabilityId(), binding.capabilityVersion(), null, null);
        var quote = operations.quote(owner.userId(), project, request);
        assertThat(quote.details().inputVersionIds()).containsExactly(setting.versionId(), prop.versionId(),
                shot.imageVersionId());
        assertThat(quote.details().prompt()).contains("Traveler", "Blue coat").doesNotContain("Later revision");

        var foreign = projects.create(owner.userId(), "Foreign workbench", Project.AspectRatio.PORTRAIT_9_16).id();
        var foreignShot = new Shot(UUID.randomUUID(), null, "Shot", "", "", 5000, List.of(), null, null, List.of(),
                null, null, null, null, List.of(selection));
        var foreignEpisode = new Episode(UUID.randomUUID(), "Episode", "", "", BigDecimal.valueOf(45),
                List.of(), List.of(), List.of(foreignShot), null);
        assertThatThrownBy(
                () -> workbenches.save(owner.userId(), foreign, 0, document(List.of(), List.of(foreignEpisode))))
                .isInstanceOf(ApiProblemException.class);
        assertThat(workbenches.get(owner.userId(), foreign).version()).isZero();
    }

    @Test
    void aFailedProjectEventRollsBackThePointerAndChapterRevision() {
        var draft = document(List.of(new Chapter(UUID.randomUUID(), 0, "New chapter", "Original", null)), List.of());
        jdbc.sql("""
                CREATE FUNCTION comic_drama_test_reject_event() RETURNS trigger LANGUAGE plpgsql AS $$
                BEGIN
                    IF NEW.type = 'comic_drama.changed' THEN RAISE EXCEPTION 'injected persistence failure'; END IF;
                    RETURN NEW;
                END;
                $$
                """).update();
        jdbc.sql("""
                CREATE TRIGGER comic_drama_test_reject_event BEFORE INSERT ON project_event
                FOR EACH ROW EXECUTE FUNCTION comic_drama_test_reject_event()
                """).update();
        try {
            assertThatThrownBy(() -> workbenches.save(owner.userId(), project, 0, draft))
                    .isInstanceOf(org.jooq.exception.DataAccessException.class)
                    .hasMessageContaining("injected persistence failure");
        } finally {
            jdbc.sql("DROP TRIGGER comic_drama_test_reject_event ON project_event").update();
            jdbc.sql("DROP FUNCTION comic_drama_test_reject_event()").update();
        }
        assertThat(workbenches.get(owner.userId(), project).version()).isZero();
        assertThat(workbenches.revisions(owner.userId(), project, null, 10)).isEmpty();
        assertThat(eventCount()).isZero();
        assertThat(workbenches.save(owner.userId(), project, 0, draft).document().chapters().getFirst().version())
                .isEqualTo(1L);
    }

    @Test
    void httpContractChecksAuthenticationAndPersistsStoryboardImportReceipt() throws Exception {
        var mvc = webAppContextSetup(context).apply(springSecurity()).build();
        var auth = authentication(new UsernamePasswordAuthenticationToken(owner, null, List.of()));
        String base = "/api/v1/projects/" + project + "/comic-drama";
        var target = episode();
        var second = episode();
        var draft = document(List.of(), List.of(target, second));
        var body = mapper.writeValueAsString(new SaveRequest(0L, draft));

        mvc.perform(get(base)).andExpect(status().isUnauthorized());
        mvc.perform(put(base).with(auth).contentType("application/json").content(body))
                .andExpect(status().isForbidden());
        mvc.perform(put(base).with(auth).with(csrf()).contentType("application/json").content(body))
                .andExpect(status().isOk());
        mvc.perform(put(base).with(auth).with(csrf()).contentType("application/json").content(body))
                .andExpect(status().isConflict());

        var source = text(project, "Scene 1");
        var shot = new StoryboardService.ShotInput(UUID.randomUUID(), "S-1", "Station", "First shot",
                "An empty platform",
                "Is anyone there?", BigDecimal.valueOf(3), source, List.of(), List.of());
        var board = storyboards.save(owner.userId(), project, new StoryboardService.Save(0, List.of(shot), null));
        UUID key = UUID.randomUUID();
        String url = base + "/episodes/" + target.id() + "/import-storyboard";
        String importBody = "{\"expectedVersion\":1,\"storyboardVersion\":1}";
        var response = mvc.perform(post(url).with(auth).with(csrf()).header("Idempotency-Key", key)
                .contentType("application/json").content(importBody)).andExpect(status().isOk()).andReturn()
                .getResponse();
        var imported = mapper.readValue(response.getContentAsByteArray(), ComicDramaWorkspace.class);
        assertThat(imported.document().episodes().getFirst().shots()).hasSize(1);
        assertThat(imported.document().episodes().getFirst().shots().getFirst().sourceVersionId()).isEqualTo(source);
        assertThat(imported.document().episodes().getFirst().shots().getFirst().id()).isNotEqualTo(shot.id());
        assertThat(imported.document().episodes().getFirst().scenes().getFirst().lines().getFirst().text())
                .isEqualTo(shot.dialogue());
        assertThat(imported.document().episodes().get(1)).isEqualTo(second);

        workbenches.save(owner.userId(), project, imported.version(), new Document("retouched", "", List.of(),
                imported.document().episodes(), List.of()));
        assertThat(workbenches.importStoryboard(owner.userId(), project, target.id(), key, 1, board.version()))
                .isEqualTo(imported);
        assertThat(workbenches.get(owner.userId(), project).document().style()).isEqualTo("retouched");
        assertThat(storyboards.get(owner.userId(), project)).isEqualTo(board);
        assertThat(eventCount()).isEqualTo(3);
        assertThatThrownBy(
                () -> workbenches.importStoryboard(owner.userId(), project, second.id(), key, 1, board.version()))
                .extracting(error -> ((ApiProblemException) error).code()).isEqualTo("COMIC_DRAMA_VERSION_CONFLICT");
    }

    @Test
    void importsTheFullLegacyLimitWithDistinctScenesAndExactReferences() throws Exception {
        var target = episode();
        var second = episode();
        var workspace = workbenches.save(owner.userId(), project, 0, document(List.of(), List.of(target, second)));
        var source = text(project, "Original text for the first shot");
        var png = new ByteArrayOutputStream();
        ImageIO.write(new BufferedImage(32, 32, BufferedImage.TYPE_INT_RGB), "png", png);
        var asset = assets.archiveImage(owner.userId(), project, new ByteArrayInputStream(png.toByteArray()));
        var image = artifacts.create(owner.userId(), project, Artifact.Kind.IMAGE, "Original keyframe",
                mapper.createObjectNode().put("sourceType", "UPLOAD").put("assetId", asset.id().toString()));
        var version = image.resourceDefaultVersion().id();
        var canvasItem = CanvasMediaFixture.place(canvas, owner.userId(), project, image.artifact().id());
        var selection = new StoryboardService.ProductionInput(Role.KEYFRAME, canvasItem, version, false);
        var inputs = IntStream.rangeClosed(1, 200).mapToObj(index -> new StoryboardService.ShotInput(UUID.randomUUID(),
                "S-" + index, "Scene " + index, "Shot " + index, "Scene description", "Spoken line " + index,
                BigDecimal.valueOf(3), index == 1 ? source : null, index == 1 ? List.of(version) : List.of(),
                index == 1 ? List.of(selection) : List.of())).toList();
        var board = storyboards.save(owner.userId(), project, new StoryboardService.Save(0, inputs, null));
        var command = UUID.randomUUID();

        var imported = workbenches.importStoryboard(owner.userId(), project, target.id(), command,
                workspace.version(), board.version());
        var episode = imported.document().episodes().getFirst();
        assertThat(episode.id()).isEqualTo(target.id());
        assertThat(episode.scenes()).extracting(Scene::title)
                .containsExactlyElementsOf(inputs.stream().map(StoryboardService.ShotInput::scene).toList());
        assertThat(episode.shots()).extracting(Shot::title)
                .containsExactlyElementsOf(inputs.stream().map(StoryboardService.ShotInput::title).toList());
        assertThat(episode.shots()).extracting(Shot::sceneId)
                .containsExactlyElementsOf(episode.scenes().stream().map(Scene::id).toList());
        var first = episode.shots().getFirst();
        assertThat(first.sourceVersionId()).isEqualTo(source);
        assertThat(first.imageVersionId()).isEqualTo(version);
        assertThat(first.referenceVersionIds()).containsExactly(version);
        assertThat(first.id()).isNotEqualTo(inputs.getFirst().id());
        assertThat(episode.scenes().getLast().lines()).extracting(Line::text).containsExactly("Spoken line 200");
        assertThat(imported.document().episodes().getLast()).isEqualTo(second);
        assertThat(workbenches.importStoryboard(owner.userId(), project, target.id(), command,
                workspace.version(), board.version())).isEqualTo(imported);
        assertThat(storyboards.get(owner.userId(), project)).isEqualTo(board);
    }

    @Test
    void installsAnOfflineSampleWithoutTasksAndReplaysTheOriginalDocumentAfterLaterEdits() throws Exception {
        var draft = sample();
        var mvc = webAppContextSetup(context).apply(springSecurity()).build();
        var auth = authentication(new UsernamePasswordAuthenticationToken(owner, null, List.of()));
        String url = "/api/v1/projects/" + project + "/comic-drama/sample";
        var body = mapper.writeValueAsString(new SaveRequest(0L, draft));
        UUID command = UUID.randomUUID();
        var created = mvc.perform(post(url).with(auth).with(csrf()).header("Idempotency-Key", command)
                .contentType("application/json").content(body)).andExpect(status().isOk()).andReturn().getResponse();
        var sample = mapper.readValue(created.getContentAsByteArray(), ComicDramaWorkspace.class);
        assertThat(sample.version()).isEqualTo(1);
        assertThat(sample.document().episodes().getFirst().edit().clips()).hasSize(6);
        assertThat(sample.document().episodes().getLast().shots()).isEmpty();
        assertThat(sample.document().episodes().getFirst().scenes().getFirst().lines())
                .allMatch(line -> line.audioVersionId() != null);
        assertThat(assets.listProjectAssets(owner.userId(), project)).hasSize(8);
        assertThat(eventCount()).isEqualTo(1);
        assertThat(jdbc.sql("select count(*) from task where project_id = :project").param("project", project)
                .query(Long.class).single()).isZero();
        workbenches.save(owner.userId(), project, 1, new Document("edited", "", sample.document().chapters(),
                sample.document().episodes(), List.of()));
        var replay = mvc.perform(post(url).with(auth).with(csrf()).header("Idempotency-Key", command)
                .contentType("application/json").content(body)).andExpect(status().isOk()).andReturn().getResponse();
        assertThat(mapper.readValue(replay.getContentAsByteArray(), ComicDramaWorkspace.class)).isEqualTo(sample);
        mvc.perform(post(url).with(auth).with(csrf()).header("Idempotency-Key", UUID.randomUUID())
                .contentType("application/json").content(body)).andExpect(status().isConflict());
        assertThat(assets.listProjectAssets(owner.userId(), project)).hasSize(8);
        assertThat(workbenches.get(owner.userId(), project).document().style()).isEqualTo("edited");
    }

    private Document sample() {
        var first = new Chapter(UUID.randomUUID(), 1, "Old station", "The last train arrived.", null);
        var next = new Chapter(UUID.randomUUID(), 1, "A new station", "Somewhere unfamiliar.", null);
        var narrator = new Line(UUID.randomUUID(), "The last train arrived.", "", "", LineKind.NARRATION, null, null);
        var dialogue = new Line(UUID.randomUUID(), "You are here.", "Traveler", "", LineKind.DIALOGUE, null, null);
        var scene = new Scene(UUID.randomUUID(), "Old station", "Station", "Night", "A lantern lights up.",
                List.of(narrator, dialogue));
        var shots = IntStream.range(0, 6).mapToObj(index -> new Shot(UUID.randomUUID(), scene.id(), "Shot " + index,
                "A lantern", "Close", 5_000, index == 0
                        ? List.of(narrator.id())
                        : index == 2 ? List.of(dialogue.id()) : List.of(),
                null, null, List.of(), null)).toList();
        var episode = new Episode(UUID.randomUUID(), "First episode", "A lantern wakes", "", BigDecimal.valueOf(30),
                List.of(new Source(first.id(), 1, 0, first.text().length())), List.of(scene), shots, null);
        var second = episode(new Source(next.id(), 1, 0, next.text().length()));
        return document(List.of(first, next), List.of(episode, second));
    }

    private Document document(List<Chapter> chapters, List<Episode> episodes) {
        return new Document("", "", chapters, episodes, List.of());
    }

    private Episode episode(Source... sources) {
        return new Episode(UUID.randomUUID(), "Episode", "", "", BigDecimal.valueOf(30), List.of(sources),
                List.of(), List.of(), null);
    }

    private UUID text(UUID scope, String text) {
        return artifacts.create(owner.userId(), scope, Artifact.Kind.TEXT, "Original",
                mapper.createObjectNode().put("format", "MARKDOWN").put("text", text)).resourceDefaultVersion().id();
    }

    private String saveConcurrently(CountDownLatch release, String title) throws InterruptedException {
        release.await();
        try {
            workbenches.save(owner.userId(), project, 0, document(
                    List.of(new Chapter(UUID.randomUUID(), 0, title, "Synthetic chapter", null)), List.of()));
            return "SAVED";
        } catch (ApiProblemException conflict) {
            return conflict.code();
        }
    }

    private long eventCount() {
        return jdbc
                .sql("select count(*) from project_event where project_id = :project and type = 'comic_drama.changed'")
                .param("project", project).query(Long.class).single();
    }
}
