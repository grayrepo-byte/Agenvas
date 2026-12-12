package dev.agenvas.comicdrama.infrastructure;

import static dev.agenvas.db.Tables.COMIC_DRAMA_CHAPTER_REVISION;
import static dev.agenvas.db.Tables.COMIC_DRAMA_REVISION;
import static dev.agenvas.db.Tables.COMIC_DRAMA_STORYBOARD_IMPORT;
import static dev.agenvas.db.Tables.COMIC_DRAMA_WORKBENCH;

import dev.agenvas.comicdrama.domain.ComicDramaWorkspace;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Chapter;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Document;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Revision;
import dev.agenvas.db.tables.records.ComicDramaChapterRevisionRecord;
import java.time.Clock;
import java.time.ZoneOffset;
import java.util.Collection;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import org.jooq.DSLContext;
import org.jooq.JSONB;
import org.jooq.impl.DSL;
import org.springframework.stereotype.Repository;
import tools.jackson.databind.ObjectMapper;

/** Chapter bodies are stored once per content version. Project revisions preserve their IDs and order. */
@Repository
public class JooqComicDramaRepository {
    private static final int SCHEMA_VERSION = 1;
    private final DSLContext dsl;
    private final ObjectMapper mapper;
    private final Clock clock;

    public JooqComicDramaRepository(DSLContext dsl, ObjectMapper mapper, Clock clock) {
        this.dsl = dsl;
        this.mapper = mapper;
        this.clock = clock;
    }

    public Optional<ComicDramaWorkspace> current(UUID projectId) {
        return dsl.select(COMIC_DRAMA_REVISION.VERSION, COMIC_DRAMA_REVISION.CONTENT_JSON)
                .from(COMIC_DRAMA_WORKBENCH)
                .join(COMIC_DRAMA_REVISION)
                .on(COMIC_DRAMA_REVISION.PROJECT_ID.eq(COMIC_DRAMA_WORKBENCH.PROJECT_ID))
                .and(COMIC_DRAMA_REVISION.VERSION.eq(COMIC_DRAMA_WORKBENCH.CURRENT_VERSION))
                .where(COMIC_DRAMA_WORKBENCH.PROJECT_ID.eq(projectId))
                .fetchOptional().map(row -> parse(projectId, row.value1(), row.value2()));
    }

    public Optional<ComicDramaWorkspace> revision(UUID projectId, long version) {
        return dsl.select(COMIC_DRAMA_REVISION.CONTENT_JSON).from(COMIC_DRAMA_REVISION)
                .where(COMIC_DRAMA_REVISION.PROJECT_ID.eq(projectId))
                .and(COMIC_DRAMA_REVISION.VERSION.eq(version))
                .fetchOptional().map(row -> parse(projectId, version, row.value1()));
    }

    public List<Revision> revisions(UUID projectId, Long beforeVersion, int limit) {
        return dsl.select(COMIC_DRAMA_REVISION.VERSION, COMIC_DRAMA_REVISION.CREATED_AT).from(COMIC_DRAMA_REVISION)
                .where(COMIC_DRAMA_REVISION.PROJECT_ID.eq(projectId))
                .and(beforeVersion == null ? DSL.noCondition() : COMIC_DRAMA_REVISION.VERSION.lt(beforeVersion))
                .orderBy(COMIC_DRAMA_REVISION.VERSION.desc()).limit(limit)
                .fetch(row -> new Revision(row.value1(), row.value2().toInstant()));
    }

    public Map<ChapterPointer, Chapter> chapters(UUID projectId, Collection<ChapterPointer> keys) {
        if (keys.isEmpty())
            return Map.of();
        var rows = keys.stream().distinct().map(key -> DSL.row(key.id(), key.version())).toList();
        return dsl.selectFrom(COMIC_DRAMA_CHAPTER_REVISION)
                .where(COMIC_DRAMA_CHAPTER_REVISION.PROJECT_ID.eq(projectId))
                .and(DSL.row(COMIC_DRAMA_CHAPTER_REVISION.CHAPTER_ID, COMIC_DRAMA_CHAPTER_REVISION.VERSION).in(rows))
                .fetchMap(row -> new ChapterPointer(row.getChapterId(), row.getVersion()), this::chapter);
    }

    public Map<UUID, Chapter> latestChapters(UUID projectId, Set<UUID> ids) {
        if (ids.isEmpty())
            return Map.of();
        var newer = COMIC_DRAMA_CHAPTER_REVISION.as("newer_chapter");
        return dsl.selectFrom(COMIC_DRAMA_CHAPTER_REVISION).where(COMIC_DRAMA_CHAPTER_REVISION.PROJECT_ID.eq(projectId))
                .and(COMIC_DRAMA_CHAPTER_REVISION.CHAPTER_ID.in(ids))
                .andNotExists(dsl.selectOne().from(newer)
                        .where(newer.PROJECT_ID.eq(COMIC_DRAMA_CHAPTER_REVISION.PROJECT_ID))
                        .and(newer.CHAPTER_ID.eq(COMIC_DRAMA_CHAPTER_REVISION.CHAPTER_ID))
                        .and(newer.VERSION.gt(COMIC_DRAMA_CHAPTER_REVISION.VERSION)))
                .fetchMap(ComicDramaChapterRevisionRecord::getChapterId, this::chapter);
    }

    /** Called inside the project event transaction so the pointer cannot expose a partial save. */
    public boolean append(UUID projectId, long expectedVersion, ComicDramaWorkspace workspace, List<Chapter> added) {
        int changed = expectedVersion == 0
                ? dsl.insertInto(COMIC_DRAMA_WORKBENCH).set(COMIC_DRAMA_WORKBENCH.PROJECT_ID, projectId)
                        .set(COMIC_DRAMA_WORKBENCH.CURRENT_VERSION, workspace.version())
                        .onConflict(COMIC_DRAMA_WORKBENCH.PROJECT_ID).doNothing().execute()
                : dsl.update(COMIC_DRAMA_WORKBENCH).set(COMIC_DRAMA_WORKBENCH.CURRENT_VERSION, workspace.version())
                        .where(COMIC_DRAMA_WORKBENCH.PROJECT_ID.eq(projectId))
                        .and(COMIC_DRAMA_WORKBENCH.CURRENT_VERSION.eq(expectedVersion)).execute();
        if (changed != 1)
            return false;
        for (Chapter chapter : added) {
            dsl.insertInto(COMIC_DRAMA_CHAPTER_REVISION).set(COMIC_DRAMA_CHAPTER_REVISION.PROJECT_ID, projectId)
                    .set(COMIC_DRAMA_CHAPTER_REVISION.CHAPTER_ID, chapter.id())
                    .set(COMIC_DRAMA_CHAPTER_REVISION.VERSION, chapter.version())
                    .set(COMIC_DRAMA_CHAPTER_REVISION.TITLE, chapter.title())
                    .set(COMIC_DRAMA_CHAPTER_REVISION.BODY, chapter.text())
                    .set(COMIC_DRAMA_CHAPTER_REVISION.SOURCE_VERSION_ID, chapter.sourceVersionId()).execute();
        }
        var pointers = workspace.document().chapters().stream()
                .map(chapter -> new Chapter(chapter.id(), chapter.version(), null, null, null)).toList();
        var content = mapper.createObjectNode().put("schemaVersion", SCHEMA_VERSION);
        content.set("document", mapper.valueToTree(workspace.document().withChapters(pointers)));
        dsl.insertInto(COMIC_DRAMA_REVISION).set(COMIC_DRAMA_REVISION.PROJECT_ID, projectId)
                .set(COMIC_DRAMA_REVISION.VERSION, workspace.version())
                .set(COMIC_DRAMA_REVISION.CONTENT_JSON, JSONB.valueOf(content.toString()))
                .set(COMIC_DRAMA_REVISION.CREATED_AT, clock.instant().atOffset(ZoneOffset.UTC)).execute();
        return true;
    }

    private ComicDramaWorkspace parse(UUID projectId, long version, JSONB json) {
        var tree = mapper.readTree(json.data());
        if (tree.path("schemaVersion").asInt() != SCHEMA_VERSION)
            throw new IllegalStateException("Unsupported comic drama workspace schema");
        Document document = mapper.treeToValue(tree.path("document"), Document.class);
        var order = document.chapters().stream().map(chapter -> new ChapterPointer(chapter.id(), chapter.version()))
                .toList();
        var byPointer = chapters(projectId, order);
        return new ComicDramaWorkspace(version, document.withChapters(order.stream()
                .map(key -> Objects.requireNonNull(byPointer.get(key), "Missing pinned chapter revision")).toList()));
    }

    private Chapter chapter(ComicDramaChapterRevisionRecord row) {
        return new Chapter(row.getChapterId(), row.getVersion(), row.getTitle(), row.getBody(),
                row.getSourceVersionId());
    }

    public Optional<StoryboardImport> storyboardImport(UUID projectId, UUID commandId) {
        return dsl.selectFrom(COMIC_DRAMA_STORYBOARD_IMPORT)
                .where(COMIC_DRAMA_STORYBOARD_IMPORT.PROJECT_ID.eq(projectId))
                .and(COMIC_DRAMA_STORYBOARD_IMPORT.COMMAND_ID.eq(commandId))
                .fetchOptional(row -> new StoryboardImport(row.getEpisodeId(), row.getExpectedVersion(),
                        row.getStoryboardVersion(), row.getResultVersion()));
    }

    public void saveStoryboardImport(UUID projectId, UUID commandId, StoryboardImport receipt) {
        int changed = dsl.insertInto(COMIC_DRAMA_STORYBOARD_IMPORT)
                .set(COMIC_DRAMA_STORYBOARD_IMPORT.PROJECT_ID, projectId)
                .set(COMIC_DRAMA_STORYBOARD_IMPORT.COMMAND_ID, commandId)
                .set(COMIC_DRAMA_STORYBOARD_IMPORT.EPISODE_ID, receipt.episodeId())
                .set(COMIC_DRAMA_STORYBOARD_IMPORT.EXPECTED_VERSION, receipt.expectedVersion())
                .set(COMIC_DRAMA_STORYBOARD_IMPORT.STORYBOARD_VERSION, receipt.storyboardVersion())
                .set(COMIC_DRAMA_STORYBOARD_IMPORT.RESULT_VERSION, receipt.resultVersion()).execute();
        if (changed != 1)
            throw new IllegalStateException("Storyboard import receipt was not stored");
    }

    public record ChapterPointer(UUID id, long version) {
    }

    public record StoryboardImport(UUID episodeId, long expectedVersion, long storyboardVersion, long resultVersion) {
    }
}
