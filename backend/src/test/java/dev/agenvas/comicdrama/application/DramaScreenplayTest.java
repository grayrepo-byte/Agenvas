package dev.agenvas.comicdrama.application;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;

import dev.agenvas.artifact.application.ArtifactService;
import dev.agenvas.asset.application.AssetService;
import dev.agenvas.provider.application.VideoCompositionLimits;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import dev.agenvas.character.application.CharacterModels.CharacterContent;
import dev.agenvas.character.application.CharacterModels.CharacterProfile;
import dev.agenvas.character.application.CharacterModels.CharacterVoice;
import dev.agenvas.comicdrama.application.DramaProduction.Mode;
import dev.agenvas.comicdrama.application.DramaProduction.Rewrite;
import dev.agenvas.comicdrama.application.DramaProduction.Settings;
import dev.agenvas.comicdrama.application.DramaProduction.Stage;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Clip;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Document;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Edit;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Episode;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Line;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.LineKind;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Scene;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Shot;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.VisualKind;
import dev.agenvas.shared.error.ApiProblemException;
import java.math.BigDecimal;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.json.JsonMapper;

class DramaScreenplayTest {
    private final JsonMapper mapper = new JsonMapper();
    private final Settings settings = new Settings(Mode.GUIDED, 1, 15, "16:9", "720P", false);
    private final Line first = line("Wait.");
    private final Line last = line("Come back.");
    private final Scene scene = new Scene(UUID.randomUUID(), "Ferry", "Pier", "Dusk", "A rope drops.",
            List.of(first, last));

    @Test
    void compactScriptKeysCannotNameAnotherScenesSpeechOrUnsubmittedLines() {
        var later = new Scene(UUID.randomUUID(), "Arrival", "", "", "", List.of(line("Here.")));
        var pinned = List.of(scene, later);
        var context = mapper.createObjectNode();
        DramaBoardBudget.fit(mapper, context, pinned, 18000);
        var keys = context.path(DramaBoardBudget.FIELD);
        for (var test : List.of("s1.3", "s2.1", "invented", first.id().toString())) {
            var row = mapper.createObjectNode();
            row.putArray("shots").addObject().put("sceneId", "s1").putArray("lineIds").add(test);
            assertThat(DramaBoardBudget.resolve(mapper, keys, row, pinned)).isNull();
        }
        var duplicate = mapper.createObjectNode();
        duplicate.putArray("shots").addObject().put("sceneId", "s1").putArray("lineIds").add("s1.1").add("s1.1");
        assertThat(DramaBoardBudget.resolve(mapper, keys, duplicate, pinned)).isNull();
    }

    @Test
    void boardsMustKeepTheExactDialogueOrderAndCannotAddIdsAssetsOrInvalidTiming() {
        var doc = story(List.of(scene), List.of(), null);
        var ep = doc.episodes().getFirst();
        var proposal = DramaScreenplay.proposal(new ComicDramaWorkspace(7, doc), Stage.STORYBOARD, settings, ep, null);
        var candidate = mapper.createObjectNode();
        var shot = candidate.putArray("shots").addObject().put("title", "Farewell")
                .put("sceneId", scene.id().toString()).put("description", "A ferry in the mist.").put("framing", "Wide")
                .put("durationMs", 5000).put("imageVersionId", UUID.randomUUID().toString());
        var order = shot.putArray("lineIds");
        for (var invalid : List.of(List.of(first, last, first), List.of(last, first), List.of(first),
                List.of(first, line("Unknown")))) {
            order.removeAll();
            invalid.forEach(line -> order.add(line.id().toString()));
            assertThatThrownBy(() -> DramaScreenplay.accept(doc, proposal, settings, candidate, false, List.of(), null))
                    .isInstanceOf(ApiProblemException.class);
        }
        order.removeAll().add(first.id().toString()).add(last.id().toString());
        shot.put("durationMs", 1234.56);
        assertThatThrownBy(() -> DramaScreenplay.accept(doc, proposal, settings, candidate, false, List.of(), null))
                .isInstanceOf(ApiProblemException.class);
        shot.put("durationMs", 5000);
        var result = DramaScreenplay.accept(doc, proposal, settings, candidate, false, List.of(), null);
        var board = result.episodes().getFirst().shots().getFirst();
        var shots = result.episodes().getFirst().shots();
        assertThat(shots).hasSize(3).extracting(Shot::durationMs).containsExactly(5000, 5000, 5000);
        assertThat(shots).extracting(Shot::id).doesNotHaveDuplicates();
        assertThat(shots).extracting(Shot::framing).doesNotHaveDuplicates();
        assertThat(shots).flatExtracting(Shot::lineIds).containsExactly(first.id(), last.id());
        assertThat(board.imageVersionId()).isNull();
        assertThatThrownBy(() -> DramaScreenplay.accept(doc, proposal, settings, null, false, List.of(), null))
                .isInstanceOf(ApiProblemException.class);
    }

    @Test
    void rewritingAnEpisodeKeepsTheCreatorsVoiceInsteadOfTrustingModelIdentifiers() {
        var doc = story(List.of(scene), List.of(), null);
        var episode = doc.episodes().getFirst();
        var rewrite = new Rewrite(episode.id(), "Keep the scene at dusk.", null);
        var request = DramaScreenplay.proposal(new ComicDramaWorkspace(2, doc), Stage.SCRIPT, settings, episode,
                rewrite);
        assertThat(request.instruction()).contains(rewrite.instruction());
        var candidate = mapper.readTree("""
                {"scenes":[{"title":"Dusk","action":"A boat arrives.","lines":[
                  {"speaker":"Kai","kind":"DIALOGUE","text":"Here.","voice":"invented","voiceTone":"untrusted"},
                  {"speaker":"Lee","kind":"DIALOGUE","text":"There.","voice":"invented","voiceTone":"MASCULINE_CLEAR"}
                ]}]}
                """);
        var edited = DramaScreenplay.accept(doc, request, settings, candidate, false, List.of(), rewrite);
        assertThat(edited.episodes().getFirst().scenes().getFirst().lines()).extracting(Line::voice)
                .containsExactly("approved-voice", "");
        var roles = edited.episodes().getFirst().scenes().getFirst().lines();
        assertThat(roles.getFirst().voiceTone()).isNull();
        assertThat(roles.getLast().voiceTone().name()).isEqualTo("MASCULINE_CLEAR");
        assertThat(DramaVoiceCasting.plan(edited).values()).containsExactly("en_male_tim_uranus_bigtts");
        var artist = profile("Lee", "lee-voice", false);
        var alternate = profile("Lee", "another-voice", false);
        var archived = profile("Lee", "unavailable", true);
        var assigned = DramaScreenplay.accept(doc, request, settings, candidate, false,
                List.of(artist, archived, profile("Kai", "other-voice", false)), rewrite);
        assertThat(assigned.episodes().getFirst().scenes().getFirst().lines()).extracting(Line::voice)
                .containsExactly("approved-voice", "lee-voice");
        var ambiguous = DramaScreenplay.accept(doc, request, settings, candidate, false,
                List.of(artist, alternate), rewrite);
        assertThat(ambiguous.episodes().getFirst().scenes().getFirst().lines()).extracting(Line::voice)
                .containsExactly("approved-voice", "");
        assertThat(edited.continuity()).isEqualTo(doc.continuity());
        assertThat(doc.episodes().getFirst().scenes()).containsExactly(scene);
    }

    @Test
    void castsOnlyUnambiguousRolesAndKeepsTheSameVoiceAcrossEpisodeBoundaries() {
        var actor = new Line(UUID.randomUUID(), "快来。", "小北", "", LineKind.DIALOGUE, null, null);
        var actorAgain = new Line(UUID.randomUUID(), "我们走。", " 小北 ", "", LineKind.DIALOGUE, null, null);
        var friend = new Line(UUID.randomUUID(), "什么？", "徐雨", "", LineKind.DIALOGUE, null, null);
        var preset = new Line(UUID.randomUUID(), "等等。", "徐雨", "approved", LineKind.DIALOGUE, null, null);
        var ambiguous = new Line(UUID.randomUUID(), "来了。", "小南", "", LineKind.DIALOGUE, null, null);
        var other = new Line(UUID.randomUUID(), "さようなら。", "別人", "", LineKind.DIALOGUE, null, null);
        var narration = new Line(UUID.randomUUID(), "大雪。", "", "", LineKind.NARRATION, null, null);
        var scene1 = new Scene(UUID.randomUUID(), "Winter", "", "", "雪",
                List.of(actor, friend, ambiguous, other, narration));
        var scene2 = new Scene(UUID.randomUUID(), "Night", "", "", "夜", List.of(actorAgain, preset,
                new Line(UUID.randomUUID(), "等等。", "小南", "take-1", LineKind.DIALOGUE, null, null),
                new Line(UUID.randomUUID(), "好了。", "小南", "take-2", LineKind.DIALOGUE, null, null)));
        var doc = story(List.of(scene1), List.of(), null);
        var a = doc.episodes().getFirst();
        var b = story(List.of(scene2), List.of(), null).episodes().getFirst();
        var cast = DramaVoiceCasting.plan(doc.withEpisodes(List.of(a, b)));
        assertThat(cast.values()).containsExactlyInAnyOrder("zh_female_xiaohe_uranus_bigtts", "approved",
                "zh_female_xiaohe_uranus_bigtts");
        assertThat(cast.keySet()).extracting(DramaAssembly.Target::id).containsExactlyInAnyOrder(actor.id(),
                actorAgain.id(), friend.id());
        assertThat(DramaVoiceCasting.supports("VOLC_SEED_AUDIO_1")).isTrue();
        assertThat(DramaVoiceCasting.supports("RUNNINGHUB_AUDIO")).isFalse();
    }

    @Test
    void alignsOnlyUnplacedLinesAndAddsANewSceneBesideItsNeighbours() {
        var extra = line("I have the ticket.");
        var added = new Scene(UUID.randomUUID(), "Deck", "", "", "A light comes on.", List.of(line("There you are.")));
        var later = new Scene(UUID.randomUUID(), "River", "", "", "The ferry leaves.", List.of());
        var updated = new Scene(scene.id(), scene.title(), "", "", "", List.of(first, extra, last));
        var a = frame(scene, List.of(first.id()));
        var b = frame(scene, List.of(last.id()));
        var c = frame(later, List.of());
        var cuts = new Edit(List.of(clip(c), clip(a), clip(b)), null, BigDecimal.ZERO, List.of());
        var before = story(List.of(updated, added, later), List.of(a, b, c), cuts);
        var result = DramaDialogueAlignment.fill(before, List::of, false);
        var episode = result.episodes().getFirst();
        var placed = episode.shots();
        assertThat(placed).hasSize(4);
        assertThat(placed.getFirst().lineIds()).containsExactly(first.id(), extra.id());
        assertThat(placed.getFirst().imageVersionId()).isEqualTo(a.imageVersionId());
        assertThat(placed.get(1)).isEqualTo(b);
        assertThat(placed.get(2).sceneId()).isEqualTo(added.id());
        assertThat(placed.get(2).description()).isEqualTo(added.action());
        assertThat(placed.get(2).imageVersionId()).isNull();
        assertThat(placed.getLast()).isEqualTo(c);
        assertThat(DramaAssembly.clipOrder(episode)).containsExactly(placed.get(2).id(), c.id(), a.id(), b.id());
        assertThat(DramaDialogueAlignment.fill(result, List::of, false)).isSameAs(result);
    }

    @Test
    void newActionOnlySceneGetsAStandalonePanelDuringStoryboardingButNotAfterAnIntentionalCut() {
        var original = frame(scene, List.of(first.id(), last.id()));
        var action = new Scene(UUID.randomUUID(), "", "", "", "The ferry vanishes into a bank of fog.", List.of());
        var blank = new Scene(UUID.randomUUID(), "", "", "", " ", List.of());
        var document = story(List.of(scene, action, blank), List.of(original), null);
        assertThat(DramaDialogueAlignment.fill(document, List::of, false)).isSameAs(document);
        var result = DramaDialogueAlignment.fill(document, List::of, true);
        var shots = result.episodes().getFirst().shots();
        assertThat(shots).hasSize(2);
        assertThat(shots.getFirst()).isEqualTo(original);
        assertThat(shots.getLast().sceneId()).isEqualTo(action.id());
        assertThat(shots.getLast().description()).isEqualTo(action.action());
        assertThat(shots.getLast().title()).isNotBlank();
        assertThat(shots.getLast().durationMs()).isEqualTo(3000);
        assertThat(shots.getLast().lineIds()).isEmpty();
        assertThat(DramaDialogueAlignment.fill(result, List::of, true)).isSameAs(result);
        ComicDramaValidation.validate(result);
    }

    @Test
    void keepsVideoTrimsAndRequiresMotionEvenWhenAnApprovedFirstFrameExists() {
        var assembly = new DramaAssembly(mock(ArtifactService.class), mock(AssetService.class), mapper,
                VideoCompositionLimits.defaults());
        var pier = new Scene(UUID.randomUUID(), "Pier", "Dock", "", "", List.of());
        var still = frame(pier, List.of());
        UUID video = UUID.randomUUID();
        var trim = new Clip(still.id(), VisualKind.VIDEO, video, 350, 2100, false);
        var edit = new Edit(List.of(trim), null, BigDecimal.ZERO, List.of());
        var doc = story(List.of(pier), List.of(still), edit);
        var ep = doc.episodes().getFirst();
        var fingerprint = ComicDramaAppearance.basis(still, ep, ComicDramaAppearance.direction(doc), mapper);
        var selected = new Shot(still.id(), still.sceneId(), still.title(), still.description(), still.framing(),
                still.durationMs(), List.of(), still.imageVersionId(), video, List.of(), fingerprint, null, null,
                fingerprint);
        var assembled = assembly.assemble(UUID.randomUUID(), UUID.randomUUID(),
                storyWithShots(doc, ep, List.of(selected)), settings, true);
        var clip = assembled.episodes().getFirst().edit().clips().getFirst();
        assertThat(clip).isEqualTo(trim);
        var imageOnly = new Shot(still.id(), still.sceneId(), still.title(), still.description(), still.framing(),
                still.durationMs(), List.of(), still.imageVersionId(), null, List.of(), fingerprint);
        var missing = storyWithShots(doc, ep, List.of(imageOnly));
        assertThat(assembly.inspect(missing, settings).missing()).extracting(DramaAssembly.Target::kind)
                .containsExactly(ComicDramaOperations.Kind.VIDEO);
        assertThatThrownBy(() -> assembly.assemble(UUID.randomUUID(), UUID.randomUUID(), missing, settings, true))
                .isInstanceOf(ApiProblemException.class);
    }

    @Test
    void rewritesOneShotWithoutReorderingTheCutOrLettingTextSelectItsReplacementMedia() {
        var a = frame(scene, List.of(first.id()));
        var b = frame(scene, List.of(last.id()));
        var c = frame(scene, List.of());
        var cut = new Edit(List.of(clip(c), clip(b), clip(a)), UUID.randomUUID(), BigDecimal.valueOf(0.25), List.of());
        var document = story(List.of(scene), List.of(a, b, c), cut);
        var episode = document.episodes().getFirst();
        var scope = new Rewrite(episode.id(), "Show the rope splashing into the water.", b.id());
        var proposal = DramaScreenplay.proposal(new ComicDramaWorkspace(3, document), Stage.STORYBOARD, settings,
                episode, scope);
        var candidate = mapper.createObjectNode().put("id", a.id().toString()).put("title", "Splash")
                .put("description", "Kai lets go of a rope.").put("framing", "Close-up")
                .put("durationMs", 6).put("imageVersionId", UUID.randomUUID().toString())
                .put("approve", true).put("continuity", "Replace the whole cast.");
        candidate.putArray("lineIds").add(first.id().toString());
        var updated = DramaScreenplay.accept(document, proposal, settings, candidate, false, List.of(), scope);
        assertThat(updated).isEqualTo(storyWithShots(document, episode, List.of(a,
                b.withDirection("Splash", "Kai lets go of a rope.", "Close-up"), c)));
        var offline = DramaScreenplay.accept(document, proposal, settings, null, true, List.of(), scope);
        assertThat(offline.episodes().getFirst().shots()).containsExactly(a,
                b.withDirection(b.title(), scope.instruction(), b.framing()), c);
        candidate.remove("framing");
        assertThatThrownBy(
                () -> DramaScreenplay.accept(document, proposal, settings, candidate, false, List.of(), scope))
                .isInstanceOf(ApiProblemException.class);
        assertThatThrownBy(() -> DramaScreenplay.accept(document, proposal, settings, candidate, true, List.of(),
                new Rewrite(episode.id(), "Wrong scope", c.id()))).isInstanceOf(ApiProblemException.class);
    }

    private static Document storyWithShots(Document document, Episode episode, List<Shot> shots) {
        return document.withEpisodes(List.of(new Episode(episode.id(), episode.title(), episode.outline(),
                episode.handoff(), episode.targetSeconds(), episode.sources(), episode.scenes(), shots,
                episode.edit(), episode.reviews())));
    }

    @Test
    void fullLengthRevisionRequestsStayWithinTheTextServiceInstructionLimit() {
        var doc = story(List.of(scene), List.of(), null);
        var episode = doc.episodes().getFirst();
        var proposal = DramaScreenplay.proposal(new ComicDramaWorkspace(1, doc), Stage.STORYBOARD, settings, episode,
                new Rewrite(episode.id(), "甲".repeat(360), null));
        assertThat(proposal.instruction().length()).isLessThanOrEqualTo(1000);
    }

    @Test
    void offlinePreviewDividesEachChapterWithoutDroppingTheNextOpening() {
        var one = new ComicDramaWorkspace.Chapter(UUID.randomUUID(), 1, "A", "雾中。灯亮。", null);
        var two = new ComicDramaWorkspace.Chapter(UUID.randomUUID(), 1, "B", "有人。开门。", null);
        var doc = new Document("Ink", "", List.of(one, two), List.of(), List.of());
        var season = new Settings(Mode.GUIDED, 4, 15, "16:9", "720P", false);
        var proposal = DramaScreenplay.proposal(new ComicDramaWorkspace(0, doc), Stage.OUTLINE, season, null, null);
        var episodes = DramaScreenplay.accept(doc, proposal, season, null, true, List.of(), null).episodes();
        assertThat(episodes).extracting(Episode::outline).containsExactly("雾中。", "灯亮。", "有人。", "开门。");
    }

    private static CharacterProfile profile(String name, String voice, boolean archived) {
        return new CharacterProfile(UUID.randomUUID(), UUID.randomUUID(),
                new CharacterContent(name, "", List.of(), new CharacterVoice(null, voice, "")), 1, archived, null,
                null);
    }

    private static Line line(String text) {
        return new Line(UUID.randomUUID(), text, "Kai", "approved-voice", LineKind.DIALOGUE, null, null);
    }

    private static Shot frame(Scene scene, List<UUID> dialogue) {
        return new Shot(UUID.randomUUID(), scene.id(), "Still", "A light.", "Wide", 3500, dialogue, UUID.randomUUID(),
                null, List.of(), "approved");
    }

    private static Clip clip(Shot shot) {
        return new Clip(shot.id(), VisualKind.IMAGE, shot.imageVersionId(), 0, shot.durationMs(), false);
    }

    private static Document story(List<Scene> scenes, List<Shot> shots, Edit cut) {
        var ep = new Episode(UUID.randomUUID(), "Harbour", "Ferry arrives.", "Lights out.",
                BigDecimal.valueOf(15), List.of(), scenes, shots, cut);
        return new Document("Ink", "", List.of(), List.of(ep), List.of()).withContinuity("Kai wears a blue coat.");
    }
}
