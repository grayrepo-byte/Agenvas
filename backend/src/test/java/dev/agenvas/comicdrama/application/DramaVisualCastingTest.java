package dev.agenvas.comicdrama.application;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import dev.agenvas.character.application.CharacterModels.CharacterContent;
import dev.agenvas.character.application.CharacterModels.CharacterLook;
import dev.agenvas.character.application.CharacterModels.CharacterProfile;
import dev.agenvas.character.application.CharacterModels.CharacterView;
import dev.agenvas.character.application.CharacterService;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Document;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Episode;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Line;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.LineKind;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Reference;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.ReferenceKind;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Scene;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Shot;
import java.math.BigDecimal;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;

class DramaVisualCastingTest {
    private final UUID owner = UUID.randomUUID();
    private final UUID project = UUID.randomUUID();
    private final UUID scene = UUID.randomUUID();

    @Test
    void neverChoosesBetweenDuplicateNamesOrAmbiguousLooks() {
        var rain = look("Rain");
        var summer = look("Summer");
        var multiple = actor("Lin", false, List.of(rain, summer));
        var other = actor("ＬＩＮ", false, List.of(summer));
        assertThat(DramaVisualCasting.existing("Lin on the bridge", List.of(multiple))).isEmpty();
        assertThat(DramaVisualCasting.existing("Lin in the summer rain", List.of(multiple))).isEmpty();
        assertThat(DramaVisualCasting.existing("Lin in a rain coat", List.of(multiple, other))).isEmpty();
        assertThat(DramaVisualCasting.existing("Linden", List.of(other))).isEmpty();
        assertThat(DramaVisualCasting.existing("Lin in a rain coat", List.of(multiple)))
                .singleElement().satisfies(look -> {
                    assertThat(look.lookId()).isEqualTo(rain.id());
                    assertThat(look.characterVersion()).isEqualTo(3);
                });
        assertThat(DramaVisualCasting.existing("Lin", List.of(other, actor("Lin", true, List.of(rain)))))
                .singleElement().satisfies(look -> assertThat(look.lookId()).isEqualTo(summer.id()));
    }

    @Test
    void keepsOnlyDistinctPropsWhenSceneNamesAndAliasesOverlap() {
        var pier = new Reference(UUID.randomUUID(), "海边", ReferenceKind.SCENE, UUID.randomUUID(), "", List.of("码头"));
        var quay = new Reference(UUID.randomUUID(), "码头", ReferenceKind.SCENE, UUID.randomUUID(), "", List.of());
        var a = new Reference(UUID.randomUUID(), "旧伞", ReferenceKind.PROP, UUID.randomUUID(), "", List.of("红伞"));
        var b = new Reference(UUID.randomUUID(), "新伞", ReferenceKind.PROP, UUID.randomUUID(), "", List.of("红伞"));
        var pin = new Reference(UUID.randomUUID(), "发夹", ReferenceKind.PROP, UUID.randomUUID(), "", List.of());
        assertThat(DramaVisualCasting.references("红伞旁的发夹", "码头", List.of(pier, quay, a, b, pin)))
                .containsExactly(pin.versionId());
        assertThat(DramaVisualCasting.references("她拿起红伞", "码头", List.of(pier, a, pin)))
                .containsExactly(pier.versionId(), a.versionId());
    }

    @Test
    void picksASoloPortraitAndLeavesCrowdsManualReferencesAndOffscreenSpeakersUntouched() {
        var close = shot("林汐的微笑", "林汐望向河岸", "特写", List.of());
        var previous = shot("林汐", "林汐正在走路", "远景", List.of());
        var detail = shot("掌心的雨水", "林汐伸手", "特写", List.of());
        var frame = shot("双人", "林汐和许舟", "中景", List.of());
        var empty = shot("小船", "倒影", "中景", List.of());
        var manual = shot("林汐回头", "林汐", "近景", List.of(UUID.randomUUID()));
        var dialogue = List.of("林汐", "许舟").stream()
                .map(name -> new Line(UUID.randomUUID(), "再见", name, "", LineKind.DIALOGUE, null, null)).toList();
        var source = new Scene(scene, "渡口", "河边", "夜", "", dialogue);
        var ep = new Episode(UUID.randomUUID(), "渡口", "", "", BigDecimal.valueOf(30), List.of(),
                List.of(source), List.of(previous, detail, close, frame, empty, manual), null);
        var draft = new Document("", "", List.of(), List.of(ep), List.of());
        var profiles = mock(CharacterService.class);
        var casting = new DramaVisualCasting(profiles, null);
        when(profiles.profiles(owner, project)).thenReturn(List.of());
        var plans = casting.options(owner, project, draft);
        assertThat(plans).singleElement().satisfies(plan -> {
            assertThat(plan.name()).isEqualTo("林汐");
            assertThat(plan.source().shotId()).isEqualTo(close.id());
            assertThat(plan.targets()).extracting(DramaProduction.ShotTarget::shotId)
                    .containsExactly(previous.id(), detail.id());
        });
        when(profiles.profiles(owner, project)).thenReturn(List.of(actor("林汐", true, List.of())));
        assertThat(casting.options(owner, project, draft)).isEmpty();
    }

    private CharacterLook look(String name) {
        return new CharacterLook(UUID.randomUUID(), name, "", "", "",
                List.of(new CharacterView(UUID.randomUUID(), "Front", "")));
    }

    private CharacterProfile actor(String name, boolean archived, List<CharacterLook> looks) {
        return new CharacterProfile(UUID.randomUUID(), project,
                new CharacterContent(name, "", looks, null), 3, archived, null, null);
    }

    private Shot shot(String title, String action, String framing, List<UUID> references) {
        return new Shot(UUID.randomUUID(), scene, title, action, framing, 5_000, List.of(), null, null, references,
                null);
    }
}
