package dev.agenvas.comicdrama.application;

import static org.assertj.core.api.Assertions.assertThat;

import dev.agenvas.character.application.CharacterModels.CharacterContent;
import dev.agenvas.character.application.CharacterModels.CharacterLook;
import dev.agenvas.character.application.CharacterModels.CharacterProfile;
import dev.agenvas.character.application.CharacterModels.CharacterView;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Reference;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.ReferenceKind;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import java.util.stream.IntStream;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.node.JsonNodeFactory;
import tools.jackson.databind.node.ObjectNode;

class ComicDramaStoryboardAssetsTest {
    @Test
    void sendsOnlyMentionedCharactersWithActiveVisualLooksAndRecognizesAliases() {
        var context = scene("旧车站里，小雨举起了纸灯。Joanne, 薇薇 and ＳＡＭ wave.");
        var visible = character("小雨", false, true);
        var archived = character("Joanne", true, true);
        var noImages = character("薇薇", false, false);
        var unrelated = character("Ann", false, true);
        var normalized = character("Sam", false, true);
        var lantern = new Reference(UUID.randomUUID(), "花灯", ReferenceKind.PROP, UUID.randomUUID(),
                "红纸糊成", List.of("纸灯", "灯笼"));
        ComicDramaStoryboardAssets.append(context, List.of(lantern),
                List.of(visible, archived, noImages, unrelated, normalized), 4_000);
        var assets = context.path("assets");
        assertThat(assets.valueStream().map(item -> item.path("name").asText())).containsExactly("小雨", "Sam", "花灯");
        assertThat(assets.at("/2/aliases/0").asText()).isEqualTo("纸灯");
        assertThat(assets.toString()).doesNotContain("灯笼", "unused look", "view metadata", "voice");
    }

    @Test
    void onlyCompleteEntriesFitEvenWithJsonEscapesAndUnicodeAtTheLimit() {
        var context = scene("屋里有人打开了柜子");
        var script = context.toString();
        var notes = "\"".repeat(239) + "🌙";
        var references = IntStream.range(0, 100)
                .mapToObj(index -> new Reference(UUID.randomUUID(), "柜子", ReferenceKind.PROP, UUID.randomUUID(),
                        notes, List.of()))
                .toList();
        ComicDramaStoryboardAssets.append(context, references, List.of(), 100);
        assertThat(context.toString()).isEqualTo(script);
        ComicDramaStoryboardAssets.append(context, references, List.of(), 600);
        assertThat(context.toString().length() - script.length()).isLessThanOrEqualTo(600);
        assertThat(context.path("assets")).hasSize(1);
        assertThat(context.at("/assets/0/description").asText()).isEqualTo("\"".repeat(239));

        var large = scene("屋里有人打开了柜子");
        ComicDramaStoryboardAssets.append(large, references, List.of(), 18_000);
        assertThat(large.toString().length() - script.length()).isBetween(3_000, 4_000);
    }

    private ObjectNode scene(String action) {
        var context = JsonNodeFactory.instance.objectNode();
        context.putArray("scenes").addObject().put("title", "").put("location", "").put("time", "")
                .put("action", action).putArray("lines");
        return context;
    }

    private CharacterProfile character(String name, boolean archived, boolean image) {
        var unused = new CharacterLook(UUID.randomUUID(), "unused look", "", "", "", List.of());
        var view = new CharacterView(UUID.randomUUID(), "front", "view metadata");
        var look = new CharacterLook(UUID.randomUUID(), "costume", "", "", "", List.of(view));
        var content = new CharacterContent(name, "", image ? List.of(unused, look) : List.of(unused), null);
        return new CharacterProfile(UUID.randomUUID(), UUID.randomUUID(), content, 1, archived, Instant.EPOCH,
                Instant.EPOCH);
    }
}
