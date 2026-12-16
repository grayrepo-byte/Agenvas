package dev.agenvas.comicdrama.application;

import dev.agenvas.character.application.CharacterModels.CharacterProfile;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Document;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Episode;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Line;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Scene;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Shot;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.UUID;
import java.util.function.Supplier;

/** Fill gaps left by a screenplay edit without changing an existing cut, shot, or explicit line placement. */
final class DramaDialogueAlignment {
    private DramaDialogueAlignment() {
    }

    static Document fill(Document document, Supplier<List<CharacterProfile>> cast, boolean buildingBoards) {
        var updated = document.episodes().stream().map(ep -> fill(document, ep, cast, buildingBoards)).toList();
        return updated.equals(document.episodes()) ? document : document.withEpisodes(updated);
    }

    private static Episode fill(Document document, Episode episode, Supplier<List<CharacterProfile>> cast,
            boolean buildingBoards) {
        // A completely new storyboard is a model step, not a collection of placeholder panels.
        if (episode.shots().isEmpty() || episode.scenes().isEmpty())
            return episode;
        var linked = new HashSet<UUID>();
        var shots = new ArrayList<>(episode.shots());
        shots.forEach(shot -> linked.addAll(shot.lineIds()));
        var sceneIndex = new HashMap<UUID, Integer>();
        for (int i = 0; i < episode.scenes().size(); i++)
            sceneIndex.put(episode.scenes().get(i).id(), i);
        for (var scene : episode.scenes()) {
            var voiced = scene.lines().stream().filter(line -> !line.text().isBlank()).toList();
            var missing = voiced.stream().filter(line -> !linked.contains(line.id())).toList();
            // Going from the script into storyboards also covers a new silent scene. Later
            // stages must not reinsert a panel the editor deliberately removed from the board.
            boolean silent = buildingBoards && voiced.isEmpty() && !scene.action().isBlank();
            if (missing.isEmpty() && !silent)
                continue;
            var slots = new ArrayList<Integer>();
            for (int i = 0; i < shots.size(); i++) {
                var shot = shots.get(i);
                if (scene.id().equals(shot.sceneId()) || episode.scenes().size() == 1 && shot.sceneId() == null)
                    slots.add(i);
            }
            if (slots.isEmpty()) {
                // New panels use the scene's own wording. Media must still be quoted.
                int at = 0;
                while (at < shots.size()
                        && sceneIndex.getOrDefault(shots.get(at).sceneId(), -1) <= sceneIndex.get(scene.id()))
                    at++;
                shots.add(at, panel(document, scene, missing, cast.get()));
            } else {
                attach(shots, slots, voiced, linked);
            }
        }
        return shots.equals(episode.shots())
                ? episode
                : new Episode(episode.id(), episode.title(), episode.outline(),
                        episode.handoff(), episode.targetSeconds(), episode.sources(), episode.scenes(),
                        List.copyOf(shots),
                        episode.edit(), episode.reviews());
    }

    private static Shot panel(Document document, Scene scene, List<Line> lines, List<CharacterProfile> cast) {
        String title = scene.title().isBlank()
                ? DramaScreenplay.firstChars(lines.isEmpty() ? scene.action().strip() : lines.getFirst().text(), 36)
                : scene.title();
        String action = scene.action().isBlank() ? title : scene.action();
        return DramaScreenplay.shot(document, cast, scene, title, action, "",
                Math.clamp(3_000 * lines.size(), 3_000, 12_000),
                lines.stream().map(Line::id).toList());
    }

    private static void attach(List<Shot> shots, List<Integer> slots, List<Line> lines, HashSet<UUID> linked) {
        var positions = new HashMap<UUID, Integer>();
        var assigned = new HashMap<UUID, Integer>();
        for (int i = 0; i < lines.size(); i++)
            positions.put(lines.get(i).id(), i);
        for (var index : slots)
            for (var id : shots.get(index).lineIds())
                assigned.putIfAbsent(id, index);
        int first = slots.getFirst();
        for (int i = 0; i < lines.size(); i++) {
            var id = lines.get(i).id();
            if (linked.contains(id)) {
                first = assigned.getOrDefault(id, first);
                continue;
            }
            // Stay between the surrounding dialogue cues, distributing a new passage over available shots.
            int last = slots.getLast();
            for (int j = i + 1; j < lines.size(); j++) {
                Integer anchor = assigned.get(lines.get(j).id());
                if (anchor != null) {
                    last = anchor;
                    break;
                }
            }
            int index = Math.max(first, Math.min(last, slots.get(i * slots.size() / lines.size())));
            var shot = shots.get(index);
            var ids = new ArrayList<>(shot.lineIds());
            int at = 0;
            while (at < ids.size() && positions.getOrDefault(ids.get(at), -1) < i)
                at++;
            ids.add(at, id);
            shots.set(index, new Shot(shot.id(), shot.sceneId(), shot.title(), shot.description(), shot.framing(),
                    shot.durationMs(), List.copyOf(ids), shot.imageVersionId(), shot.videoVersionId(),
                    shot.referenceVersionIds(), shot.appearanceBasis(), shot.sourceVersionId(),
                    shot.videoDialogueBasis(), shot.videoAppearanceBasis(), shot.characterLooks(),
                    shot.generatedVideoDialogueBasis()));
            first = index;
        }
    }
}
