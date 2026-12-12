package dev.agenvas.comicdrama.application;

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
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.LineKind;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Scene;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Shot;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.VisualKind;
import dev.agenvas.event.application.ProjectEventService;
import dev.agenvas.project.application.ProjectService;
import dev.agenvas.shared.crypto.Sha256;
import dev.agenvas.shared.error.ApiProblemException;
import dev.agenvas.shared.i18n.ApiMessage;
import java.io.InputStream;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import java.util.function.Supplier;
import java.util.stream.Collectors;
import org.jooq.DSLContext;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import tools.jackson.databind.ObjectMapper;

/** Installs a small offline sample using the normal private asset and immutable revision boundaries. */
@Service
public class ComicDramaSampleService {
    private static final int FRAME_COUNT = 6;
    private static final int TONE_COUNT = 2;
    private static final int MAX_SAMPLE_DURATION_MS = 60_000;
    private final ComicDramaService workbenches;
    private final ProjectService projects;
    private final AssetService assets;
    private final ArtifactService artifacts;
    private final ProjectEventService events;
    private final DSLContext database;
    private final ObjectMapper mapper;

    public ComicDramaSampleService(ComicDramaService workbenches, ProjectService projects, AssetService assets,
            ArtifactService artifacts, ProjectEventService events, DSLContext database, ObjectMapper mapper) {
        this.workbenches = workbenches;
        this.projects = projects;
        this.assets = assets;
        this.artifacts = artifacts;
        this.events = events;
        this.database = database;
        this.mapper = mapper;
    }

    public ComicDramaWorkspace install(UUID owner, UUID project, UUID command, long expectedVersion,
            Document document) {
        projects.requireCanvasProject(owner, project);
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

    private List<Asset> prepare(UUID owner, UUID project) {
        // Fixed identities allow a retry to reuse bytes from an interrupted install. Hold only one
        // asset lock at a time, even when another project prepares its own copy concurrently.
        var prepared = new ArrayList<Asset>(FRAME_COUNT + TONE_COUNT);
        for (int slot = 0; slot < FRAME_COUNT + TONE_COUNT; slot++) {
            int position = slot;
            boolean image = slot < FRAME_COUNT;
            var kind = image ? Asset.MediaKind.IMAGE : Asset.MediaKind.AUDIO;
            UUID id = UUID.nameUUIDFromBytes(("agenvas:comic-drama-sample:v1:" + project + ":" + slot)
                    .getBytes(StandardCharsets.UTF_8));
            Supplier<InputStream> source = image
                    ? () -> ComicDramaSampleMedia.still(position)
                    : () -> ComicDramaSampleMedia.tone(position - FRAME_COUNT);
            prepared.add(assets.prepareLibraryImport(owner, project, id, kind, source));
        }
        return List.copyOf(prepared);
    }

    private List<UUID> publish(UUID owner, UUID project, List<Asset> prepared) {
        var versions = new ArrayList<UUID>(prepared.size());
        for (int index = 0; index < prepared.size(); index++) {
            Asset asset = prepared.get(index);
            assets.registerLibraryImport(owner, asset);
            Artifact.Kind kind = Artifact.Kind.valueOf(asset.mediaKind().name());
            String title = kind == Artifact.Kind.IMAGE
                    ? "Sample storyboard still " + (index + 1)
                    : "Sample tone " + (index - FRAME_COUNT + 1);
            var content = mapper.createObjectNode().put("assetId", asset.id().toString())
                    .put("sourceType", ArtifactVersion.MediaSourceType.UPLOAD.name());
            versions.add(artifacts.create(owner, project, kind, title, content).resourceDefaultVersion().id());
        }
        return List.copyOf(versions);
    }

    private Document withSelections(Document document, List<UUID> versions) {
        Episode first = document.episodes().getFirst();
        Scene scene = first.scenes().getFirst();
        var lines = new ArrayList<Line>();
        var shots = new ArrayList<Shot>();
        var clips = new ArrayList<Clip>();
        for (int index = 0; index < scene.lines().size(); index++) {
            Line line = scene.lines().get(index);
            String voice = line.voice().isEmpty() && line.kind() == LineKind.NARRATION
                    ? document.narrationVoice()
                    : line.voice();
            String basis = mapper.writeValueAsString(List.of(line.kind(), line.speaker(), line.text(), voice));
            lines.add(new Line(line.id(), line.text(), line.speaker(), line.voice(), line.kind(),
                    versions.get(FRAME_COUNT + index), basis));
        }
        for (int index = 0; index < first.shots().size(); index++) {
            Shot shot = first.shots().get(index);
            UUID version = versions.get(index);
            String basis = ComicDramaAppearance.basis(shot, first, document.style(), mapper);
            shots.add(new Shot(shot.id(), shot.sceneId(), shot.title(), shot.description(), shot.framing(),
                    shot.durationMs(), shot.lineIds(), version, null, shot.referenceVersionIds(), basis,
                    shot.sourceVersionId(), null));
            clips.add(new Clip(shot.id(), VisualKind.IMAGE, version, 0, shot.durationMs(), false));
        }
        var filledScene = new Scene(scene.id(), scene.title(), scene.location(), scene.time(), scene.action(),
                List.copyOf(lines), scene.actionRowsBeforeLines(), scene.weather());
        var edit = new Edit(List.copyOf(clips), null, new BigDecimal("0.2"), List.of());
        var filledEpisode = new Episode(first.id(), first.title(), first.outline(), first.handoff(),
                first.targetSeconds(),
                first.sources(), List.of(filledScene), List.copyOf(shots), edit, first.reviews());
        return document.withEpisodes(List.of(filledEpisode, document.episodes().getLast()));
    }

    private static void validateSample(Document document) {
        var referencedAssets = ComicDramaValidation.validate(document);
        if (!referencedAssets.isEmpty() || document.chapters().size() != 2 || document.episodes().size() != 2)
            throw invalid("sample.document");
        var first = document.episodes().getFirst();
        var second = document.episodes().getLast();
        if (first.shots().size() != FRAME_COUNT || first.scenes().size() != 1 || !second.scenes().isEmpty()
                || !second.shots().isEmpty() || first.edit() != null || second.edit() != null
                || first.shots().stream().anyMatch(shot -> !shot.characterLooks().isEmpty())
                || first.shots().stream().mapToInt(Shot::durationMs).sum() > MAX_SAMPLE_DURATION_MS)
            throw invalid("sample.episodes");
        var scene = first.scenes().getFirst();
        var lines = scene.lines().stream().map(Line::id).collect(Collectors.toSet());
        var timedLines = first.shots().stream().flatMap(shot -> shot.lineIds().stream()).collect(Collectors.toSet());
        if (lines.size() != TONE_COUNT || !timedLines.equals(lines)
                || scene.lines().stream().anyMatch(line -> line.text().isBlank()))
            throw invalid("sample.lines");
    }

    private static ApiProblemException conflict() {
        return new ApiProblemException(HttpStatus.CONFLICT, "COMIC_DRAMA_VERSION_CONFLICT",
                ApiMessage.of("api.comic-drama.conflict-title"), ApiMessage.of("api.comic-drama.conflict-detail"),
                false);
    }
}
