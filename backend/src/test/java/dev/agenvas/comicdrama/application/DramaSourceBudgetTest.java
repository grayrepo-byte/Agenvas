package dev.agenvas.comicdrama.application;

import static org.assertj.core.api.Assertions.assertThat;

import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Chapter;
import java.util.List;
import java.util.UUID;
import java.util.stream.IntStream;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.json.JsonMapper;

class DramaSourceBudgetTest {
    private final JsonMapper mapper = new JsonMapper();

    @Test
    void keepsTheFullCatalogueInScopeWithEscapesAndSupplementaryCharacters() {
        var chapters = IntStream.range(0, 500).mapToObj(index -> new Chapter(UUID.randomUUID(), 1,
                "Page " + index, "🌧\\\"\n".repeat(350) + "last", null)).toList();
        var context = mapper.createObjectNode().put("creatorInstruction", "Review all chapters");
        var rows = context.putArray("chapters");
        for (var chapter : chapters)
            rows.addObject().put("id", chapter.id().toString()).put("length", chapter.text().length())
                    .put("title", chapter.title()).put("text", chapter.text());
        DramaSourceBudget.outline(mapper, context, chapters, 18000);
        assertThat(context.toString().length()).isLessThanOrEqualTo(18000);
        assertThat(context.path("chapterSnippets").size()).isEqualTo(500);
        assertThat(context.path("chapterSnippets").path("c500").asText()).contains("Page 499", "last");
        assertThat(context.toString().codePoints().noneMatch(code -> code >= 0xd800 && code <= 0xdfff)).isTrue();
    }

    @Test
    void shortKeysCannotSelectUnsubmittedChaptersOrInventRanges() {
        var pinned = List.of(new Chapter(UUID.randomUUID(), 1, "A", "old", null),
                new Chapter(UUID.randomUUID(), 1, "B", "new", null));
        var keys = mapper.createObjectNode().put("c2", "new");
        for (String claim : List.of("{\"chapterIds\":[\"c1\"]}", "{\"chapterIds\":[\"c2\",\"c2\"]}",
                "{\"chapterIds\":[\"c2\"],\"sources\":[{}]}", "{\"chapterIds\":[\"c3\"]}")) {
            var json = mapper.readTree("{\"episodes\":[" + claim + "]}");
            assertThat(DramaSourceBudget.resolve(mapper, keys, json, pinned)).isNull();
        }
        var accepted = mapper.readTree("{\"episodes\":[{\"chapterIds\":[\"c2\"]}]}");
        assertThat(DramaSourceBudget.resolve(mapper, keys, accepted, pinned))
                .contains(pinned.getLast().id().toString());
    }
}
