package dev.agenvas.comicdrama.application;

import static dev.agenvas.comicdrama.application.ComicDramaSampleMedia.CUES;
import static dev.agenvas.comicdrama.application.ComicDramaSampleMedia.EPISODES;
import static dev.agenvas.comicdrama.application.ComicDramaSampleMedia.FILES_PER_EPISODE;
import static dev.agenvas.comicdrama.application.ComicDramaSampleMedia.TAKES;
import static dev.agenvas.comicdrama.application.ComicDramaValidation.invalid;
import static dev.agenvas.db.Tables.COMIC_DRAMA_SAMPLE;

import dev.agenvas.artifact.application.ArtifactService;
import dev.agenvas.artifact.domain.Artifact;
import dev.agenvas.artifact.domain.ArtifactVersion;
import dev.agenvas.asset.application.AssetService;
import dev.agenvas.asset.domain.Asset;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Clip;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Document;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Edit;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Episode;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Line;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Caption;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Scene;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Shot;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.VisualKind;
import dev.agenvas.event.application.ProjectEventService;
import dev.agenvas.project.application.ProjectService;
import dev.agenvas.shared.crypto.Sha256;
import dev.agenvas.shared.error.ApiProblemException;
import dev.agenvas.shared.i18n.ApiMessage;
import dev.agenvas.shared.i18n.CreationMessages;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import java.util.stream.Collectors;
import org.jooq.DSLContext;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import tools.jackson.databind.ObjectMapper;

/** Installs a small offline sample using the normal private asset and immutable revision boundaries. */
@Service
public class ComicDramaSampleService {
    private static final int TAKE_MS = 5_000;
    private final ComicDramaService workbenches;
    private final ProjectService projects;
    private final AssetService assets;
    private final ArtifactService artifacts;
    private final ProjectEventService events;
    private final DSLContext database;
    private final ObjectMapper mapper;
    private final CreationMessages messages;
    private final DramaAssembly assembly;

    public ComicDramaSampleService(ComicDramaService workbenches, ProjectService projects, AssetService assets,
            ArtifactService artifacts, ProjectEventService events, DSLContext database, ObjectMapper mapper,
            CreationMessages messages, DramaAssembly assembly) {
        this.assembly = assembly;
        this.workbenches = workbenches;
        this.projects = projects;
        this.assets = assets;
        this.artifacts = artifacts;
        this.events = events;
        this.database = database;
        this.mapper = mapper;
        this.messages = messages;
    }

    public ComicDramaWorkspace install(UUID owner, UUID project, UUID command, long expectedVersion,
            Document document) {
        projects.requireComicDramaProject(owner, project);
        if (command == null || expectedVersion != 0)
            throw invalid("sample.expectedVersion");
        validateSample(document);
        String fingerprint = Sha256.hex(mapper.writeValueAsString(document));
        var original = replay(owner, project, command, fingerprint);
        if (original.isPresent())
            return original.get();
        requireEmpty(owner, project);
        // Preparation may contact configured archive storage. It finishes before the project lock or any transaction.
        var prepared = prepare(owner, project);
        return events.recordChange(owner, project, () -> {
            var current = replay(owner, project, command, fingerprint);
            if (current.isPresent())
                return ProjectEventService.Change.unchanged(current.get());
            requireEmpty(owner, project);
            Document sample = withSelections(document, publish(owner, project, prepared));
            ComicDramaWorkspace response = workbenches.save(owner, project, expectedVersion, sample);
            int inserted = database.insertInto(COMIC_DRAMA_SAMPLE)
                    .set(COMIC_DRAMA_SAMPLE.PROJECT_ID, project).set(COMIC_DRAMA_SAMPLE.COMMAND_ID, command)
                    .set(COMIC_DRAMA_SAMPLE.REQUEST_FINGERPRINT, fingerprint)
                    .set(COMIC_DRAMA_SAMPLE.RESULT_VERSION, response.version()).execute();
            if (inserted != 1)
                throw new IllegalStateException("Comic drama sample receipt was not stored");
            // Asset, Artifact and workspace writes append their events as part of this transaction.
            return ProjectEventService.Change.unchanged(response);
        }).value();
    }

    private Optional<ComicDramaWorkspace> replay(UUID owner, UUID project, UUID command, String fingerprint) {
        return database.selectFrom(COMIC_DRAMA_SAMPLE).where(COMIC_DRAMA_SAMPLE.PROJECT_ID.eq(project)).fetchOptional()
                .map(row -> {
                    if (!row.getCommandId().equals(command) || !row.getRequestFingerprint().equals(fingerprint))
                        throw conflict();
                    return workbenches.revision(owner, project, row.getResultVersion());
                });
    }

    private void requireEmpty(UUID owner, UUID project) {
        projects.requireActiveProject(owner, project);
        if (workbenches.get(owner, project).version() != 0)
            throw conflict();
    }

    private record Prepared(String title, Asset asset) {
    }

    private List<Prepared> prepare(UUID owner, UUID project) {
        // Fixed per-file identities let retries reuse bytes from an interrupted import. Never hold
        // more than one storage lock, even when another project prepares a sample concurrently.
        var prepared = new ArrayList<Prepared>();
        for (var file : ComicDramaSampleMedia.files()) {
            UUID id = UUID.nameUUIDFromBytes(("agenvas:drama-orbit:v1:" + project + ":" + file.file())
                    .getBytes(StandardCharsets.UTF_8));
            var asset = assets.prepareLibraryImport(owner, project, id, file.kind(), file::open);
            prepared.add(new Prepared(messages.text(file.title()), asset));
        }
        return List.copyOf(prepared);
    }

    private List<UUID> publish(UUID owner, UUID project, List<Prepared> prepared) {
        var versions = new ArrayList<UUID>(prepared.size());
        for (var file : prepared) {
            Asset asset = file.asset();
            assets.registerLibraryImport(owner, asset);
            Artifact.Kind kind = Artifact.Kind.valueOf(asset.mediaKind().name());
            var content = mapper.createObjectNode().put("assetId", asset.id().toString())
                    .put("sourceType", ArtifactVersion.MediaSourceType.UPLOAD.name());
            versions.add(artifacts.create(owner, project, kind, file.title(), content).resourceDefaultVersion().id());
        }
        return List.copyOf(versions);
    }

    private Document withSelections(Document document, List<UUID> versions) {
        var episodes = new ArrayList<Episode>(EPISODES);
        for (int index = 0; index < EPISODES; index++) {
            int offset = index * FILES_PER_EPISODE;
            episodes.add(withSelections(document, document.episodes().get(index),
                    versions.subList(offset, offset + FILES_PER_EPISODE)));
        }
        return document.withEpisodes(List.copyOf(episodes));
    }

    private Episode withSelections(Document document, Episode episode, List<UUID> versions) {
        Scene scene = episode.scenes().getFirst();
        var lines = scene.lines().stream().collect(Collectors.toMap(Line::id, line -> line));
        var shots = new ArrayList<Shot>();
        var clips = new ArrayList<Clip>();
        var captions = new ArrayList<Caption>();
        var seen = new java.util.HashSet<UUID>();
        for (int index = 0; index < episode.shots().size(); index++) {
            Shot shot = episode.shots().get(index);
            UUID take = versions.get(index);
            String basis = ComicDramaAppearance.basis(shot, episode, ComicDramaAppearance.direction(document), mapper);
            String dialogue = assembly.dialogueBasis(shot, lines);
            // The optional reference stills stay in the library. Binding them to every shot would
            // force a second, unrelated image generation whenever the director reshoots a video.
            shots.add(new Shot(shot.id(), shot.sceneId(), shot.title(), shot.description(), shot.framing(),
                    TAKE_MS, shot.lineIds(), null, take, shot.referenceVersionIds(), null,
                    shot.sourceVersionId(), dialogue, basis, List.of(), dialogue));
            clips.add(new Clip(shot.id(), VisualKind.VIDEO, take, 0, TAKE_MS, true));
            // The spoken signals are embedded in each take. Translation remains an editable track.
            var cues = shot.lineIds().stream().filter(seen::add).map(lines::get).toList();
            for (int at = 0; at < cues.size(); at++) {
                int start = index * TAKE_MS + 420 + at * 4000 / cues.size();
                captions.add(new Caption(cues.get(at).id(), cues.get(at).text(), start, start + 4000 / cues.size()));
            }
        }
        var edit = new Edit(List.copyOf(clips), versions.getLast(), new BigDecimal("0.6"), List.copyOf(captions));
        return new Episode(episode.id(), episode.title(), episode.outline(), episode.handoff(),
                episode.targetSeconds(), episode.sources(), List.of(scene), List.copyOf(shots), edit,
                episode.reviews());
    }

    private static void validateSample(Document document) {
        var referencedAssets = ComicDramaValidation.validate(document);
        if (!referencedAssets.isEmpty() || document.chapters().size() != EPISODES
                || document.episodes().size() != EPISODES)
            throw invalid("sample.document");
        for (var episode : document.episodes()) {
            if (episode.shots().size() != TAKES || episode.scenes().size() != 1 || episode.edit() != null
                    || episode.shots().stream().anyMatch(shot -> !shot.characterLooks().isEmpty())
                    || episode.shots().stream().anyMatch(shot -> shot.durationMs() != TAKE_MS))
                throw invalid("sample.episodes");
            var scene = episode.scenes().getFirst();
            var lines = scene.lines().stream().map(Line::id).collect(Collectors.toSet());
            var timedLines = episode.shots().stream().flatMap(shot -> shot.lineIds().stream())
                    .collect(Collectors.toSet());
            if (lines.size() != CUES || !timedLines.equals(lines)
                    || scene.lines().stream().anyMatch(line -> line.text().isBlank()))
                throw invalid("sample.lines");
        }
    }

    private static ApiProblemException conflict() {
        return new ApiProblemException(HttpStatus.CONFLICT, "COMIC_DRAMA_VERSION_CONFLICT",
                ApiMessage.of("api.comic-drama.conflict-title"), ApiMessage.of("api.comic-drama.conflict-detail"),
                false);
    }
}
