package dev.agenvas.comicdrama.application;

import static dev.agenvas.comicdrama.application.ComicDramaValidation.invalid;

import dev.agenvas.artifact.application.ArtifactService;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Chapter;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Document;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Episode;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Revision;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Source;
import dev.agenvas.comicdrama.infrastructure.JooqComicDramaRepository;
import dev.agenvas.comicdrama.infrastructure.JooqComicDramaRepository.ChapterPointer;
import dev.agenvas.comicdrama.infrastructure.JooqComicDramaRepository.StoryboardImport;
import dev.agenvas.event.application.ProjectEventService;
import dev.agenvas.project.application.ProjectService;
import dev.agenvas.shared.error.ApiProblemException;
import dev.agenvas.shared.i18n.ApiMessage;
import dev.agenvas.storyboard.application.StoryboardService;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.LinkedHashMap;
import java.util.UUID;
import java.util.stream.Collectors;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.databind.ObjectMapper;

/** Ownership, revision checks and exact source binding for the project workbench. */
@Service
public class ComicDramaService {
    private static final int MAX_HISTORY_PAGE = 100;
    private static final int HISTORICAL_CHAPTER_PAGE = 16;
    private static final int MAX_DOCUMENT_BYTES = 8 * 1024 * 1024;
    private static final String CHANGE_EVENT = "comic_drama.changed";

    private final JooqComicDramaRepository workbenches;
    private final ProjectService projects;
    private final ProjectEventService events;
    private final ArtifactService artifacts;
    private final StoryboardService storyboards;
    private final ComicDramaCharacterLooks characterLooks;
    private final ObjectMapper mapper;

    public ComicDramaService(JooqComicDramaRepository workbenches, ProjectService projects, ProjectEventService events,
            ArtifactService artifacts, StoryboardService storyboards, ComicDramaCharacterLooks characterLooks,
            ObjectMapper mapper) {
        this.workbenches = workbenches;
        this.projects = projects;
        this.events = events;
        this.artifacts = artifacts;
        this.storyboards = storyboards;
        this.characterLooks = characterLooks;
        this.mapper = mapper;
    }

    @Transactional(readOnly = true)
    public ComicDramaWorkspace get(UUID ownerId, UUID projectId) {
        projects.requireCanvasProject(ownerId, projectId);
        return current(projectId);
    }

    @Transactional(readOnly = true)
    public ComicDramaWorkspace revision(UUID ownerId, UUID projectId, long version) {
        projects.requireCanvasProject(ownerId, projectId);
        return workbenches.revision(projectId, version).orElseThrow(ComicDramaService::notFound);
    }

    @Transactional(readOnly = true)
    public List<Revision> revisions(UUID ownerId, UUID projectId, Long beforeVersion, int limit) {
        projects.requireCanvasProject(ownerId, projectId);
        if (limit < 1 || limit > MAX_HISTORY_PAGE || (beforeVersion != null && beforeVersion < 1))
            throw invalid("revisions");
        return workbenches.revisions(projectId, beforeVersion, limit);
    }

    @Transactional(readOnly = true)
    public Chapter chapterRevision(UUID ownerId, UUID projectId, UUID chapterId, long version) {
        projects.requireCanvasProject(ownerId, projectId);
        var pointer = new ChapterPointer(chapterId, version);
        Chapter chapter = workbenches.chapters(projectId, List.of(pointer)).get(pointer);
        if (chapter == null)
            throw notFound();
        return chapter;
    }

    @Transactional
    public ComicDramaWorkspace save(UUID ownerId, UUID projectId, long expectedVersion, Document document) {
        projects.requireCanvasProject(ownerId, projectId);
        if (expectedVersion < 0)
            throw invalid("expectedVersion");
        var references = validateDocument(document);
        return events.recordChange(ownerId, projectId, () -> {
            projects.requireActiveProject(ownerId, projectId);
            ComicDramaWorkspace previous = current(projectId);
            if (previous.version() != expectedVersion)
                throw conflict();
            return applySave(ownerId, projectId, previous, document, references);
        }).value();
    }

    @Transactional
    public ComicDramaWorkspace importStoryboard(UUID ownerId, UUID projectId, UUID episodeId, UUID commandId,
            long expectedVersion, long storyboardVersion) {
        projects.requireCanvasProject(ownerId, projectId);
        if (episodeId == null || commandId == null || expectedVersion < 1 || storyboardVersion < 1)
            throw invalid("importStoryboard");
        return events.recordChange(ownerId, projectId, () -> {
            var replay = workbenches.storyboardImport(projectId, commandId);
            if (replay.isPresent()) {
                StoryboardImport receipt = replay.get();
                if (!receipt.episodeId().equals(episodeId) || receipt.expectedVersion() != expectedVersion
                        || receipt.storyboardVersion() != storyboardVersion)
                    throw conflict();
                return ProjectEventService.Change.unchanged(workbenches.revision(projectId, receipt.resultVersion())
                        .orElseThrow(ComicDramaService::notFound));
            }
            projects.requireActiveProject(ownerId, projectId);
            ComicDramaWorkspace previous = current(projectId);
            if (previous.version() != expectedVersion)
                throw conflict();
            var board = storyboards.get(ownerId, projectId);
            if (board.version() != storyboardVersion)
                throw conflict();
            if (board.shots().isEmpty())
                throw invalid("storyboard.shots");
            Document old = previous.document();
            var target = old.episodes().stream().filter(episode -> episode.id().equals(episodeId)).findFirst()
                    .orElseThrow(ComicDramaService::notFound);
            var imported = ComicDramaStoryboardCopy.append(target, board, mapper);
            var next = old.withEpisodes(old.episodes().stream()
                    .map(episode -> episode.id().equals(episodeId) ? imported : episode).toList());
            var change = applySave(ownerId, projectId, previous, next, validateDocument(next));
            workbenches.saveStoryboardImport(projectId, commandId,
                    new StoryboardImport(episodeId, expectedVersion, storyboardVersion, change.value().version()));
            return change;
        }).value();
    }

    private List<ComicDramaValidation.ReferenceCheck> validateDocument(Document document) {
        var references = ComicDramaValidation.validate(document);
        if (mapper.writeValueAsBytes(document).length > MAX_DOCUMENT_BYTES)
            throw invalid("document");
        return references;
    }

    private ProjectEventService.Change<ComicDramaWorkspace> applySave(UUID ownerId, UUID projectId,
            ComicDramaWorkspace previous, Document document, List<ComicDramaValidation.ReferenceCheck> references) {
        validateArtifactReferences(ownerId, projectId, references);
        document.episodes().stream().flatMap(episode -> episode.shots().stream())
                .flatMap(shot -> shot.characterLooks().stream()).distinct()
                .forEach(selection -> characterLooks.resolve(ownerId, projectId, selection));
        List<Chapter> appended = new ArrayList<>();
        Document normalized = normalizeSources(normalizeChapters(projectId, previous.document(), document, appended));
        validateSources(projectId, normalized);
        if (normalized.equals(previous.document()))
            return ProjectEventService.Change.unchanged(previous);
        var next = new ComicDramaWorkspace(Math.addExact(previous.version(), 1), normalized);
        if (!workbenches.append(projectId, previous.version(), next, appended))
            throw conflict();
        var payload = mapper.createObjectNode().put("projectId", projectId.toString()).put("version", next.version());
        var event = new ProjectEventService.EventDraft(CHANGE_EVENT, 1, projectId, next.version(), payload);
        return ProjectEventService.Change.changed(next, event);
    }

    private ComicDramaWorkspace current(UUID projectId) {
        return workbenches.current(projectId).orElseGet(ComicDramaWorkspace::empty);
    }

    private Document normalizeChapters(UUID projectId, Document previous, Document next, List<Chapter> appended) {
        Map<UUID, Chapter> latest = previous.chapters().stream()
                .collect(Collectors.toMap(Chapter::id, chapter -> chapter, (first, ignored) -> first, HashMap::new));
        var introduced = next.chapters().stream().map(Chapter::id).filter(id -> !latest.containsKey(id))
                .collect(Collectors.toSet());
        latest.putAll(workbenches.latestChapters(projectId, introduced));
        var normalized = new ArrayList<Chapter>(next.chapters().size());
        for (Chapter chapter : next.chapters()) {
            Chapter last = latest.get(chapter.id());
            if (chapter.sameContent(last)) {
                normalized.add(last);
            } else {
                long version = last == null ? 1 : Math.addExact(last.version(), 1);
                var nextChapter = chapter.withVersion(version);
                normalized.add(nextChapter);
                appended.add(nextChapter);
            }
        }
        return next.withChapters(List.copyOf(normalized));
    }

    private Document normalizeSources(Document document) {
        var chapters = document.chapters().stream().collect(Collectors.toMap(Chapter::id, Chapter::version));
        List<Episode> episodes = document.episodes().stream()
                .map(episode -> episode.withSources(episode.sources().stream()
                        .map(source -> currentSource(source, chapters)).distinct().toList()))
                .toList();
        return document.withEpisodes(episodes);
    }

    private Source currentSource(Source source, Map<UUID, Long> chapters) {
        if (source.chapterVersion() != 0)
            return source;
        Long version = chapters.get(source.chapterId());
        if (version == null)
            throw invalid("episode.sources");
        return new Source(source.chapterId(), version, source.start(), source.end());
    }

    private void validateSources(UUID projectId, Document document) {
        var current = document.chapters().stream()
                .collect(Collectors.toMap(chapter -> new ChapterPointer(chapter.id(), chapter.version()),
                        chapter -> chapter));
        var sources = document.episodes().stream().flatMap(episode -> episode.sources().stream()).distinct()
                .collect(Collectors.groupingBy(ComicDramaService::pointer, LinkedHashMap::new, Collectors.toList()));
        var historical = new ArrayList<ChapterPointer>();
        for (var entry : sources.entrySet()) {
            Chapter chapter = current.get(entry.getKey());
            if (chapter == null)
                historical.add(entry.getKey());
            else
                validateRanges(chapter, entry.getValue());
        }
        // A small save can reference a long history. Keep old chapter bodies bounded in memory.
        for (int offset = 0; offset < historical.size(); offset += HISTORICAL_CHAPTER_PAGE) {
            var page = historical.subList(offset, Math.min(offset + HISTORICAL_CHAPTER_PAGE, historical.size()));
            var lookup = workbenches.chapters(projectId, page);
            for (var key : page)
                validateRanges(lookup.get(key), sources.get(key));
        }
    }

    private void validateRanges(Chapter chapter, List<Source> ranges) {
        if (chapter == null)
            throw invalid("episode.sources");
        for (Source source : ranges) {
            if (source.end() > chapter.text().length() || splitsSurrogatePair(chapter.text(), source.start())
                    || splitsSurrogatePair(chapter.text(), source.end()))
                throw invalid("episode.sources");
        }
    }

    private static ChapterPointer pointer(Source source) {
        return new ChapterPointer(source.chapterId(), source.chapterVersion());
    }

    private static boolean splitsSurrogatePair(String text, int offset) {
        return offset > 0 && offset < text.length() && Character.isHighSurrogate(text.charAt(offset - 1))
                && Character.isLowSurrogate(text.charAt(offset));
    }

    private void validateArtifactReferences(UUID ownerId, UUID projectId,
            List<ComicDramaValidation.ReferenceCheck> references) {
        for (var reference : references) {
            var version = artifacts.requireVersionById(ownerId, projectId, reference.id());
            var kind = artifacts.get(ownerId, projectId, version.artifactId()).artifact().kind();
            if (!reference.kinds().contains(kind))
                throw invalid("versionId");
        }
    }

    private static ApiProblemException conflict() {
        return new ApiProblemException(HttpStatus.CONFLICT, "COMIC_DRAMA_VERSION_CONFLICT",
                ApiMessage.of("api.comic-drama.conflict-title"), ApiMessage.of("api.comic-drama.conflict-detail"),
                false);
    }

    private static ApiProblemException notFound() {
        var message = ApiMessage.of("api.comic-drama.revision-not-found");
        return new ApiProblemException(HttpStatus.NOT_FOUND, "RESOURCE_NOT_FOUND", message, message, false);
    }
}
