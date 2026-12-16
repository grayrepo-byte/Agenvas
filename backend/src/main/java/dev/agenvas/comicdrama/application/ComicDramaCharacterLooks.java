package dev.agenvas.comicdrama.application;

import static dev.agenvas.comicdrama.application.ComicDramaValidation.invalid;

import dev.agenvas.character.application.CharacterModels.CharacterView;
import dev.agenvas.character.application.CharacterService;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.CharacterLook;
import java.util.List;
import java.util.UUID;
import org.springframework.stereotype.Component;

/** Resolves only authorized character revisions, including looks that have since changed. */
@Component
final class ComicDramaCharacterLooks {
    private final CharacterService characters;

    ComicDramaCharacterLooks(CharacterService characters) {
        this.characters = characters;
    }

    record PinnedLook(List<UUID> versionIds, List<String> description) {
    }

    PinnedLook resolve(UUID owner, UUID project, CharacterLook selection) {
        var profile = characters.getRevision(owner, project, selection.characterId(), selection.characterVersion());
        var look = profile.content().looks().stream().filter(item -> item.id().equals(selection.lookId())).findFirst()
                .orElseThrow(() -> invalid("shot.characterLooks"));
        if (look.views().isEmpty())
            throw invalid("shot.characterLooks");
        return new PinnedLook(look.views().stream().map(CharacterView::versionId).distinct().toList(),
                List.of(profile.content().name(), profile.content().description(), look.name(), look.ageStage(),
                        look.clothing(),
                        look.expression(), look.description()));
    }
}
