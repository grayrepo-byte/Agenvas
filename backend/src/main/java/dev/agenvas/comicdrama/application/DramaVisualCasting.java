package dev.agenvas.comicdrama.application;

import static dev.agenvas.comicdrama.application.ComicDramaStoryboardAssets.mentions;
import static dev.agenvas.comicdrama.application.ComicDramaStoryboardAssets.normalize;

import dev.agenvas.character.application.CharacterModels;
import dev.agenvas.character.application.CharacterModels.CharacterContent;
import dev.agenvas.character.application.CharacterModels.CharacterProfile;
import dev.agenvas.character.application.CharacterModels.CharacterView;
import dev.agenvas.character.application.CharacterModels.SaveCharacter;
import dev.agenvas.character.application.CharacterService;
import dev.agenvas.comicdrama.application.DramaProduction.Job;
import dev.agenvas.comicdrama.application.DramaProduction.LookPlan;
import dev.agenvas.comicdrama.application.DramaProduction.ShotTarget;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.CharacterLook;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Document;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Episode;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.LineKind;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Shot;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Reference;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.ReferenceKind;
import java.util.stream.Stream;
import dev.agenvas.event.application.ProjectEventService;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.regex.Pattern;
import java.util.stream.Collectors;
import org.springframework.stereotype.Component;

/** A portrait comes from a planned shot. It is never an extra generation. A second, independent
 * quote is required before that immutable image can be sent to a provider as a reference. */
@Component
final class DramaVisualCasting {
    static final int MAX_SELECTIONS = 8;
    private static final Pattern CLOSE = Pattern.compile("近景|特写|特寫|半身|胸像|クローズ|アップ|close|portrait|крупн");
    private static final Pattern UNSUITABLE = Pattern.compile(
            "远景|遠景|掌心|指尖|鞋尖|脚步|手腕|背影|背面|剪影|空镜|細部|细节|手部|大全景|后脑|俯瞰|引き|シルエット|後ろ姿|"
                    + "detail|insert|wide|silhouette|from behind|establishing|over.the.shoulder|общий план|со спины");
    private final CharacterService characters;
    private final ProjectEventService events;

    DramaVisualCasting(CharacterService characters, ProjectEventService events) {
        this.characters = characters;
        this.events = events;
    }

    /** A same-name collision or multiple unspecified looks must never silently select the first entry. */
    static List<CharacterLook> existing(String visible, List<CharacterProfile> cast) {
        var named = cast.stream().filter(profile -> !profile.archived() && mentions(visible, profile.content().name()))
                .collect(Collectors.groupingBy(profile -> normalize(profile.content().name()),
                        LinkedHashMap::new, Collectors.toList()));
        var result = new ArrayList<CharacterLook>();
        for (var profiles : named.values()) {
            if (profiles.size() != 1)
                continue;
            var profile = profiles.getFirst();
            var available = profile.content().looks().stream().filter(look -> !look.views().isEmpty()).toList();
            var selected = available.size() == 1
                    ? available
                    : available.stream().filter(look -> mentions(visible, look.name())).toList();
            if (selected.size() == 1)
                result.add(new CharacterLook(profile.id(), profile.version(), selected.getFirst().id()));
            if (result.size() == 4)
                break;
        }
        return List.copyOf(result);
    }

    /** As in the manual matcher, two competing settings or a shared prop alias need creator input. */
    static List<UUID> references(String visible, String location, List<Reference> references) {
        record Match(Reference reference, Set<String> terms) {
        }
        var found = new ArrayList<Match>();
        for (var reference : references) {
            String text = reference.kind() == ReferenceKind.SCENE ? visible + "\n" + location : visible;
            var terms = Stream.concat(Stream.of(reference.title()), reference.aliases().stream())
                    .filter(term -> mentions(text, term)).map(ComicDramaStoryboardAssets::normalize)
                    .collect(Collectors.toSet());
            if (!terms.isEmpty())
                found.add(new Match(reference, terms));
        }
        return found.stream()
                .filter(match -> found.stream()
                        .noneMatch(other -> !other.reference().versionId().equals(match.reference().versionId())
                                && other.reference().kind() == match.reference().kind()
                                && (match.reference().kind() == ReferenceKind.SCENE ||
                                        other.terms().stream().anyMatch(match.terms()::contains))))
                .map(match -> match.reference().versionId()).distinct().limit(4).toList();
    }

    List<LookPlan> options(UUID owner, UUID project, Document document) {
        var names = new LinkedHashMap<String, String>();
        for (var episode : document.episodes())
            for (var scene : episode.scenes())
                for (var line : scene.lines())
                    if (line.kind() == LineKind.DIALOGUE && !line.speaker().isBlank())
                        names.putIfAbsent(normalize(line.speaker()), line.speaker().strip());
        if (names.isEmpty() || names.size() > CharacterService.MAX_CHARACTERS)
            return List.of();
        return propose(document, names, characters.profiles(owner, project));
    }

    private record Candidate(ShotTarget target, int rank) {
    }

    private static List<LookPlan> propose(Document document, Map<String, String> names,
            List<CharacterProfile> profiles) {
        int capacity = Math.min(MAX_SELECTIONS, CharacterService.MAX_CHARACTERS - profiles.size());
        if (capacity < 1)
            return List.of();
        var known = profileNames(profiles);
        var allNames = new HashSet<>(names.keySet());
        allNames.addAll(known);
        var candidates = new LinkedHashMap<String, List<Candidate>>();
        for (var episode : document.episodes()) {
            for (var shot : episode.shots()) {
                if (!unassigned(shot))
                    continue;
                // A speaker can be off screen. Only explicit visual mentions count. Exclude ensemble
                // shots and overlaps such as "Lin" and "young Lin" to avoid conflating two identities.
                String visible = normalize(shot.title() + "\n" + shot.description());
                var subjects = allNames.stream().filter(name -> !name.isBlank() && visible.contains(name))
                        .filter(name -> mentions(visible, name)).limit(2).toList();
                if (subjects.size() != 1 || known.contains(subjects.getFirst()))
                    continue;
                var role = names.get(subjects.getFirst());
                if (role.length() > 120 || role.codePointCount(0, role.length()) < 2 || role.indexOf('\uFFFC') >= 0)
                    continue;
                String framing = normalize(shot.framing());
                int rank = UNSUITABLE.matcher(framing + "\n" + normalize(shot.title())).find()
                        ? -1
                        : (CLOSE.matcher(framing).find() ? 2 : 1) + (mentions(shot.title(), role) ? 2 : 0);
                candidates.computeIfAbsent(role, ignored -> new ArrayList<>())
                        .add(new Candidate(new ShotTarget(episode.id(), shot.id()), rank));
            }
        }
        var results = new ArrayList<LookPlan>();
        for (var entry : candidates.entrySet()) {
            var shots = entry.getValue();
            if (shots.size() < 2)
                continue;
            var source = shots.stream().filter(item -> item.rank() > 0)
                    .max(java.util.Comparator.comparingInt(Candidate::rank)).orElse(null);
            if (source == null)
                continue;
            var targets = shots.stream().filter(item -> !item.equals(source)).map(Candidate::target).toList();
            results.add(new LookPlan(entry.getKey(), source.target(), targets));
            if (results.size() == capacity)
                break;
        }
        return List.copyOf(results);
    }

    private static boolean unassigned(Shot shot) {
        return shot.imageVersionId() == null && shot.videoVersionId() == null
                && shot.referenceVersionIds().isEmpty() && shot.characterLooks().isEmpty();
    }

    private static Set<String> profileNames(List<CharacterProfile> profiles) {
        // Do not recreate an archived character under the same name.
        return profiles.stream().map(profile -> normalize(profile.content().name())).collect(Collectors.toSet());
    }

    Document apply(UUID owner, UUID project, Document document, List<Job> batch) {
        var portraits = batch.stream().filter(job -> job.look() != null && job.resultVersionId() != null).toList();
        if (portraits.isEmpty())
            return document;
        // The creator may have added a profile while the image was rendering. Recheck under the
        // same project lock used for manual character saves, and never overwrite a creative choice.
        return events.recordChange(owner, project, () -> {
            var profiles = characters.profiles(owner, project);
            var names = new HashSet<>(profileNames(profiles));
            int slots = CharacterService.MAX_CHARACTERS - profiles.size();
            var pins = new HashMap<ShotTarget, CharacterLook>();
            for (var portrait : portraits) {
                var proposal = portrait.look();
                if (slots < 1 || !names.add(normalize(proposal.name())))
                    continue;
                var look = new CharacterModels.CharacterLook(UUID.randomUUID(), proposal.name(), "", "", "",
                        List.of(new CharacterView(portrait.resultVersionId(), proposal.name(), "")));
                var content = new CharacterContent(proposal.name(), "", List.of(look), null);
                var profile = characters.save(owner, project, UUID.randomUUID(),
                        new SaveCharacter(UUID.randomUUID(), 0, content));
                slots--;
                var selection = new CharacterLook(profile.id(), profile.version(), look.id());
                for (var target : proposal.targets())
                    pins.put(target, selection);
            }
            var linked = document.episodes().stream().map(episode -> pin(episode, pins)).toList();
            // CharacterService appends its own events. The caller saves the linked document in this same transaction.
            return ProjectEventService.Change.unchanged(document.withEpisodes(linked));
        }).value();
    }

    private static Episode pin(Episode episode, Map<ShotTarget, CharacterLook> pins) {
        var shots = episode.shots().stream().map(shot -> {
            var look = pins.get(new ShotTarget(episode.id(), shot.id()));
            if (look == null || !unassigned(shot))
                return shot;
            return new Shot(shot.id(), shot.sceneId(), shot.title(), shot.description(), shot.framing(),
                    shot.durationMs(), shot.lineIds(), null, null, shot.referenceVersionIds(), null,
                    shot.sourceVersionId(), null, null, List.of(look));
        }).toList();
        return new Episode(episode.id(), episode.title(), episode.outline(), episode.handoff(),
                episode.targetSeconds(), episode.sources(), episode.scenes(), shots, episode.edit(), episode.reviews());
    }
}
