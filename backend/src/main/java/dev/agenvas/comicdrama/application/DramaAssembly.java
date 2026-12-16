package dev.agenvas.comicdrama.application;

import static dev.agenvas.comicdrama.application.ComicDramaValidation.invalid;

import dev.agenvas.artifact.application.ArtifactService;
import dev.agenvas.artifact.domain.Artifact;
import dev.agenvas.asset.application.AssetService;
import dev.agenvas.comicdrama.application.ComicDramaOperations.Kind;
import dev.agenvas.comicdrama.application.ComicDramaOperations.MediaRequest;
import dev.agenvas.comicdrama.application.DramaProduction.Job;
import dev.agenvas.comicdrama.application.DramaProduction.Settings;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Clip;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Document;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Edit;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Episode;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Line;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.LineKind;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Scene;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Shot;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.VisualKind;
import dev.agenvas.provider.application.VideoCompositionLimits;
import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import java.util.function.Function;
import java.util.stream.Collectors;
import org.springframework.stereotype.Component;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.node.ObjectNode;

/** Shared eligibility, result selection and non-destructive assembly rules for both production modes. */
@Component
final class DramaAssembly {
    private static final BigDecimal DEFAULT_MUSIC_VOLUME = new BigDecimal("0.2");
    private final ArtifactService artifacts;
    private final AssetService assets;
    private final ObjectMapper mapper;
    private final VideoCompositionLimits limits;

    DramaAssembly(ArtifactService artifacts, AssetService assets, ObjectMapper mapper, VideoCompositionLimits limits) {
        this.artifacts = artifacts;
        this.assets = assets;
        this.mapper = mapper;
        this.limits = limits;
    }

    record Target(UUID episode, Kind kind, UUID id) {
    }

    record Readiness(List<Target> missing, UUID episodeId, String problem) {
        private static Readiness blocked(Episode episode, String problem) {
            return new Readiness(List.of(), episode.id(), problem);
        }
    }

    /** Validate the complete planned edit (including missing clips) before requesting chargeable media. */
    Readiness inspect(Document document, Settings settings) {
        var result = new ArrayList<Target>();
        if (document.episodes().isEmpty())
            throw invalid("episodes");
        for (var episode : document.episodes()) {
            if (episode.shots().isEmpty())
                throw invalid("episode.shots");
            var lines = lines(episode);
            var clips = clips(episode);
            if (episode.shots().size() > limits.maxShots())
                return Readiness.blocked(episode, "COMIC_DRAMA_SHOT_LIMIT");
            var used = new HashSet<UUID>();
            var voices = new HashSet<UUID>();
            long frames = 0;
            // A line shared by two cuts plays on its first appearance in the actual timeline.
            var shots = episode.shots().stream().collect(Collectors.toMap(Shot::id, Function.identity()));
            for (var shotId : clipOrder(episode)) {
                var shot = shots.get(shotId);
                var clip = clips.get(shot.id());
                var selection = shot.videoVersionId();
                boolean fresh = selection != null
                        && ComicDramaAppearance.matches(shot, episode, ComicDramaAppearance.direction(document),
                                VisualKind.VIDEO, mapper)
                        && (shot.generatedVideoDialogueBasis() == null
                                || shot.generatedVideoDialogueBasis().equals(dialogueBasis(shot, lines)));
                if (!fresh)
                    result.add(new Target(episode.id(), Kind.VIDEO, shot.id()));
                boolean sameCut = fresh && clip != null && clip.kind() == VisualKind.VIDEO
                        && selection.equals(clip.versionId());
                boolean nativeAudio = sameCut
                        ? clip.keepAudio() && dialogueBasis(shot, lines).equals(shot.videoDialogueBasis())
                        : settings.originalAudio() && (!fresh
                                || dialogueBasis(shot, lines).equals(shot.videoDialogueBasis()));
                frames += clip == null ? shot.durationMs() * 30L / 1000 : clip.frames();
                for (var lineId : shot.lineIds()) {
                    var line = lines.get(lineId);
                    if (!used.add(lineId) || line.text().isBlank())
                        continue;
                    if (current(line, document))
                        voices.add(lineId);
                    else if (!nativeAudio) {
                        voices.add(lineId);
                        result.add(new Target(episode.id(), Kind.DUBBING, lineId));
                    }
                }
            }
            if (lines.values().stream().anyMatch(line -> !line.text().isBlank() && !used.contains(line.id())))
                throw invalid("shot.lineIds");
            if (frames > limits.maxFrames())
                return Readiness.blocked(episode, "COMIC_DRAMA_DURATION_LIMIT");
            if (voices.size() > limits.maxLines())
                return Readiness.blocked(episode, "COMIC_DRAMA_VOICE_LIMIT");
            long extra = episode.edit() == null
                    ? 0
                    : episode.edit().captions().stream()
                            .filter(caption -> !voices.contains(caption.id())).count();
            if (voices.size() + extra > limits.maxSubtitles())
                return Readiness.blocked(episode, "COMIC_DRAMA_CAPTION_LIMIT");
        }
        return new Readiness(List.copyOf(result), null, null);
    }

    private String audioBasis(Line line, Document document) {
        String voice = !line.voice().isEmpty()
                ? line.voice()
                : line.kind() == LineKind.NARRATION ? document.narrationVoice() : "";
        return mapper.writeValueAsString(List.of(line.kind(), line.speaker(), line.text(), voice));
    }

    private boolean current(Line line, Document document) {
        return line.audioVersionId() != null && audioBasis(line, document).equals(line.audioBasis());
    }

    String dialogueBasis(Shot shot, Map<UUID, Line> lines) {
        return mapper.writeValueAsString(shot.lineIds().stream().map(lines::get).filter(Objects::nonNull)
                .map(line -> List.of(line.id(), line.kind(), line.speaker(), line.text())).toList());
    }

    /** Compare the approved production input, including any manual selection made while the job was running. */
    boolean sameInput(MediaRequest request, Document before, Document after) {
        var previous = before.episodes().stream().filter(ep -> ep.id().equals(request.episodeId())).findFirst()
                .orElse(null);
        var current = after.episodes().stream().filter(ep -> ep.id().equals(request.episodeId())).findFirst()
                .orElse(null);
        if (previous == null || current == null)
            return false;
        if (request.kind() == Kind.DUBBING) {
            var line = lines(previous).get(request.targetId());
            return line != null && line.equals(lines(current).get(request.targetId()))
                    && audioBasis(line, before).equals(audioBasis(line, after));
        }
        var shot = previous.shots().stream().filter(item -> item.id().equals(request.targetId())).findFirst()
                .orElse(null);
        if (shot == null || !current.shots().contains(shot))
            return false;
        return ComicDramaAppearance.basis(shot, previous, ComicDramaAppearance.direction(before), mapper)
                .equals(ComicDramaAppearance.basis(shot, current, ComicDramaAppearance.direction(after), mapper))
                && (request.kind() != Kind.VIDEO
                        || dialogueBasis(shot, lines(previous)).equals(dialogueBasis(shot, lines(current))));
    }

    Document adopt(Document document, List<Job> batch) {
        return adopt(document, batch, false);
    }

    Document adopt(Document document, List<Job> batch, boolean originalAudio) {
        Map<Target, UUID> results = new HashMap<>();
        Map<Target, String> cast = new HashMap<>();
        for (var job : batch) {
            var request = job.request();
            if (job.resultVersionId() == null)
                continue;
            var target = new Target(request.episodeId(), request.kind(), request.targetId());
            results.put(target, job.resultVersionId());
            // Only successful jobs from the approved batch become explicit casting choices.
            if (request.kind() == Kind.DUBBING && request.parameters() != null
                    && request.parameters().path("speaker").isTextual())
                cast.put(target, request.parameters().path("speaker").asText());
        }
        if (results.isEmpty())
            return document;
        return document.withEpisodes(document.episodes().stream().map(episode -> {
            var lines = lines(episode);
            var scenes = episode.scenes().stream().map(scene -> new Scene(scene.id(), scene.title(), scene.location(),
                    scene.time(), scene.action(), scene.lines().stream().map(line -> {
                        var target = new Target(episode.id(), Kind.DUBBING, line.id());
                        var version = results.get(target);
                        if (version == null)
                            return line;
                        String speaker = line.voice().isBlank()
                                ? cast.getOrDefault(target, line.voice())
                                : line.voice();
                        var selected = line.withTake(speaker, version, null);
                        return selected.withTake(speaker, version, audioBasis(selected, document));
                    }).toList(), scene.actionRowsBeforeLines(), scene.weather())).toList();
            var shots = episode.shots().stream().map(shot -> {
                var image = results.get(new Target(episode.id(), Kind.KEYFRAME, shot.id()));
                var video = results.get(new Target(episode.id(), Kind.VIDEO, shot.id()));
                if (image == null && video == null)
                    return shot;
                var appearance = ComicDramaAppearance.basis(shot, episode, ComicDramaAppearance.direction(document),
                        mapper);
                return new Shot(shot.id(), shot.sceneId(), shot.title(), shot.description(), shot.framing(),
                        shot.durationMs(), shot.lineIds(), image == null ? shot.imageVersionId() : image,
                        video == null ? shot.videoVersionId() : video, shot.referenceVersionIds(),
                        image == null ? shot.appearanceBasis() : appearance, shot.sourceVersionId(),
                        video == null ? shot.videoDialogueBasis() : originalAudio ? dialogueBasis(shot, lines) : null,
                        video == null ? shot.videoAppearanceBasis() : appearance,
                        shot.characterLooks(),
                        video == null ? shot.generatedVideoDialogueBasis() : dialogueBasis(shot, lines));
            }).toList();
            return new Episode(episode.id(), episode.title(), episode.outline(), episode.handoff(),
                    episode.targetSeconds(),
                    episode.sources(), scenes, shots, episode.edit(), episode.reviews());
        }).toList());
    }

    /** Even a deliberately silent or empty cut is an editorial decision. Never score over it. */
    void requireInitialMusic(UUID owner, UUID project, Document document, UUID versionId) {
        if (document.episodes().stream().anyMatch(episode -> episode.edit() != null))
            throw invalid("initialMusicVersionId");
        artifacts.requireMediaVersionForTask(owner, project, versionId, Artifact.Kind.AUDIO);
    }

    Document score(Document document, UUID versionId) {
        if (versionId == null || document.episodes().stream().anyMatch(episode -> episode.edit() != null))
            return document;
        var music = new Edit(List.of(), versionId, DEFAULT_MUSIC_VOLUME, List.of(), true);
        return document.withEpisodes(document.episodes().stream().map(episode -> new Episode(
                episode.id(), episode.title(), episode.outline(), episode.handoff(), episode.targetSeconds(),
                episode.sources(), episode.scenes(), episode.shots(), music, episode.reviews())).toList());
    }

    /** Keep all footage, user timing, caption overrides and music. Only dialogue that failed
     * the local activity check moves to dubbing. inspect() prices those missing lines together. */
    Document replaceSilentDialogue(Document document, Episode target, Set<Integer> silent) {
        var previous = target.edit();
        var clips = new ArrayList<>(previous.clips());
        for (int position : silent) {
            var clip = clips.get(position);
            clips.set(position, new Clip(clip.shotId(), clip.kind(), clip.versionId(), clip.startMs(),
                    clip.durationMs(), false, clip.speed()));
        }
        var edit = new Edit(List.copyOf(clips), previous.musicVersionId(), previous.musicVolume(), previous.captions(),
                previous.smartMix());
        var updated = new Episode(target.id(), target.title(), target.outline(), target.handoff(),
                target.targetSeconds(),
                target.sources(), target.scenes(), target.shots(), edit, target.reviews());
        return document.withEpisodes(document.episodes().stream()
                .map(episode -> target.id().equals(episode.id()) ? updated : episode).toList());
    }

    Document assemble(UUID owner, UUID project, Document document, Settings settings, boolean fitSpeech) {
        var readiness = inspect(document, settings);
        if (readiness.problem() != null || !readiness.missing().isEmpty())
            throw invalid("edit.media");
        var retakes = new HashSet<UUID>();
        for (var episode : document.episodes()) {
            var previous = clips(episode);
            for (var shot : episode.shots()) {
                var clip = previous.get(shot.id());
                if (clip == null || clip.kind() != VisualKind.VIDEO || !shot.videoVersionId().equals(clip.versionId()))
                    retakes.add(shot.videoVersionId());
            }
        }
        var files = artifacts.requireMediaAssets(owner, project, retakes, Artifact.Kind.VIDEO);
        var durations = assets.durations(owner, project, new HashSet<>(files.values()));
        var footage = files.entrySet().stream().collect(Collectors.toUnmodifiableMap(Map.Entry::getKey,
                file -> durations.get(file.getValue())));
        var voiceDurations = fitSpeech ? voiceDurations(owner, project, document) : Map.<UUID, Integer>of();
        return document.withEpisodes(document.episodes().stream().map(episode -> {
            var previous = episode.edit();
            var clips = clips(episode);
            var shots = episode.shots().stream().collect(Collectors.toMap(Shot::id, Function.identity()));
            var order = clipOrder(episode);
            var lines = lines(episode);
            var timeline = new ArrayList<Clip>();
            for (var id : order) {
                var shot = shots.get(id);
                var prior = clips.get(id);
                UUID version = shot.videoVersionId();
                boolean hasDialogue = dialogueBasis(shot, lines).equals(shot.videoDialogueBasis());
                if (prior != null && prior.kind() == VisualKind.VIDEO && version.equals(prior.versionId())) {
                    timeline.add(!prior.keepAudio() || hasDialogue
                            ? prior
                            : new Clip(id, VisualKind.VIDEO, version, prior.startMs(), prior.durationMs(), false,
                                    prior.speed()));
                    continue;
                }
                // A retake occupies the same slot. Never fill a missing tail with a frozen frame.
                int ms = prior == null ? shot.durationMs() : prior.durationMs();
                int available = footage.get(version);
                if (available < 100)
                    throw invalid("asset.durationMs");
                int length = Math.min(ms, available);
                Double rate = prior == null ? null : prior.speed();
                if (length < ms && rate == null && !settings.originalAudio())
                    rate = Math.max(.8, (double) length / ms);
                // Preserve a custom in-point if the replacement can still cover the selected range.
                int start = prior == null ? 0 : Math.min(prior.startMs(), available - length);
                timeline.add(new Clip(id, VisualKind.VIDEO, version, start, length,
                        settings.originalAudio() && hasDialogue, rate));
            }
            if (!voiceDurations.isEmpty())
                DramaEditTiming.fitSpeech(timeline, shots, lines, voiceDurations, clips, footage, limits.maxFrames());
            var edit = new Edit(List.copyOf(timeline), previous == null ? null : previous.musicVersionId(),
                    previous == null ? DEFAULT_MUSIC_VOLUME : previous.musicVolume(),
                    DramaEditTiming.captions(timeline, shots, lines, previous, line -> current(line, document)),
                    previous != null && previous.smartMix());
            return new Episode(episode.id(), episode.title(), episode.outline(), episode.handoff(),
                    episode.targetSeconds(),
                    episode.sources(), episode.scenes(), episode.shots(), edit, episode.reviews());
        }).toList());
    }

    /** Insert new panels beside their storyboard neighbours without moving the editor's existing cuts. */
    static List<UUID> clipOrder(Episode episode) {
        var board = episode.shots().stream().map(Shot::id).toList();
        if (episode.edit() == null)
            return board;
        // Match the editor timeline. Preserve the creator's cut and insert each unplaced
        // passage immediately before the next placed shot in script order.
        var placed = clips(episode);
        var before = new HashMap<UUID, List<UUID>>();
        var passage = new ArrayList<UUID>();
        for (var id : board) {
            if (placed.containsKey(id)) {
                before.put(id, passage);
                passage = new ArrayList<>();
            } else
                passage.add(id);
        }
        var order = new ArrayList<UUID>(board.size());
        for (var clip : episode.edit().clips()) {
            var preceding = before.get(clip.shotId());
            if (preceding == null)
                continue;
            order.addAll(preceding);
            order.add(clip.shotId());
        }
        order.addAll(passage);
        return List.copyOf(order);
    }

    private Map<UUID, Integer> voiceDurations(UUID owner, UUID project, Document document) {
        var ids = document.episodes().stream().flatMap(episode -> episode.scenes().stream())
                .flatMap(scene -> scene.lines().stream()).filter(line -> current(line, document))
                .map(Line::audioVersionId).collect(Collectors.toSet());
        if (ids.isEmpty())
            return Map.of();
        var files = artifacts.requireMediaAssets(owner, project, ids, Artifact.Kind.AUDIO);
        var measured = assets.durations(owner, project, new HashSet<>(files.values()));
        return files.entrySet().stream().collect(Collectors.toUnmodifiableMap(Map.Entry::getKey,
                file -> measured.get(file.getValue())));
    }

    /** Produces the same restricted composition as the editor. Export validation still runs on the server. */
    ObjectNode composition(Document doc, Episode episode, Settings settings) {
        var edit = episode.edit();
        if (edit == null || edit.clips().isEmpty())
            throw invalid("edit");
        String title = episode.title().strip();
        if (title.length() > 160)
            title = title.substring(0, Character.isHighSurrogate(title.charAt(159)) ? 159 : 160);
        var request = mapper.createObjectNode().put("title", title.isEmpty() ? "Episode" : title)
                .put("originalAudioMode", "MUTE");
        request.putObject("output").put("resolution", settings.resolution()).put("aspectRatio", settings.aspectRatio());
        var shots = episode.shots().stream().collect(Collectors.toMap(Shot::id, Function.identity()));
        var lines = lines(episode);
        var seen = new HashSet<UUID>();
        var timeline = request.putArray("shots");
        for (var clip : edit.clips()) {
            var shot = shots.get(clip.shotId());
            if (shot == null || clip.kind() != VisualKind.VIDEO || !clip.versionId().equals(shot.videoVersionId()))
                throw invalid("edit.clips");
            var cut = timeline.addObject()
                    .put("videoVersionId", clip.versionId().toString())
                    .put("keepAudio", clip.keepAudio()).put("allowDialogueCarry", true)
                    .put("sourceStartMs", clip.startMs()).put("durationMs", clip.durationMs()).put("speed", clip.rate())
                    .put("fadeMs", 0);
            var voices = cut.putArray("lines");
            for (var lineId : shot.lineIds()) {
                var line = lines.get(lineId);
                if (!seen.add(lineId) || line.text().isBlank())
                    continue;
                if (current(line, doc))
                    voices.addObject().put("audioVersionId", line.audioVersionId().toString());
                else if (clip.keepAudio())
                    cut.put("requireOriginalAudio", true);
                else
                    throw invalid("edit.dialogue");
            }
        }
        if (edit.musicVersionId() != null)
            request.putObject("music").put("audioVersionId", edit.musicVersionId().toString())
                    .put("volume", edit.musicVolume()).put("sourceStartMs", 0);
        return request;
    }

    private static Map<UUID, Clip> clips(Episode episode) {
        return episode.edit() == null
                ? Map.of()
                : episode.edit().clips().stream()
                        .collect(Collectors.toMap(Clip::shotId, Function.identity()));
    }

    private static Map<UUID, Line> lines(Episode episode) {
        return episode.scenes().stream().flatMap(scene -> scene.lines().stream())
                .collect(Collectors.toMap(Line::id, Function.identity()));
    }
}
