package dev.agenvas.comicdrama.infrastructure;

import static dev.agenvas.db.Tables.COMIC_DRAMA_PRODUCTION;
import static dev.agenvas.db.Tables.COMIC_DRAMA_REVISION;
import static dev.agenvas.db.Tables.COMIC_DRAMA_SAMPLE;
import static dev.agenvas.db.Tables.COMIC_DRAMA_WORKBENCH;

import dev.agenvas.comicdrama.application.DramaProduction.Checkpoint;
import dev.agenvas.comicdrama.application.DramaProduction.State;
import dev.agenvas.comicdrama.application.DramaProduction.Status;
import dev.agenvas.db.tables.records.ComicDramaProductionRecord;
import java.time.Clock;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.Collection;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import org.jooq.DSLContext;
import org.jooq.JSONB;
import org.jooq.Record1;
import org.jooq.Select;
import org.jooq.impl.DSL;
import org.springframework.stereotype.Repository;
import tools.jackson.databind.ObjectMapper;

/** Serializes human commands and background transitions on one short-lived row lock per series. */
@Repository
public class JooqDramaProductionRepository {
    private final DSLContext database;
    private final ObjectMapper mapper;
    private final Clock clock;

    public JooqDramaProductionRepository(DSLContext database, ObjectMapper mapper, Clock clock) {
        this.database = database;
        this.mapper = mapper;
        this.clock = clock;
    }

    public record Created(UUID projectId, String hash) {
    }

    public record Summary(Checkpoint checkpoint, int episodes, int shots, UUID coverVersionId, boolean sample,
            Instant updatedAt) {
    }

    public Optional<Created> creation(UUID owner, UUID key) {
        // The project itself is created in this transaction. Serialize duplicate deliveries before allocating its ID.
        database.select(DSL.field("pg_advisory_xact_lock({0})", Object.class,
                DSL.val(owner.getLeastSignificantBits() ^ key.getMostSignificantBits()
                        ^ key.getLeastSignificantBits())))
                .fetch();
        var p = COMIC_DRAMA_PRODUCTION;
        return database.select(p.PROJECT_ID, p.CREATION_HASH).from(p)
                .where(p.OWNER_ID.eq(owner)).and(p.CREATION_KEY.eq(key))
                .fetchOptional(row -> new Created(row.value1(), row.value2()));
    }

    public void insert(UUID owner, UUID project, UUID key, String hash, Status status, State state) {
        var p = COMIC_DRAMA_PRODUCTION;
        var time = now();
        database.insertInto(p).set(p.PROJECT_ID, project).set(p.OWNER_ID, owner)
                .set(p.CREATION_KEY, key).set(p.CREATION_HASH, hash).set(p.STATUS, status.name())
                .set(p.STATE_JSON, json(state)).set(p.UPDATED_AT, time)
                .set(p.NEXT_ACTION_AT, status == Status.RUNNING ? time : null).execute();
    }

    public Optional<Checkpoint> find(UUID owner, UUID project, boolean lock) {
        var p = COMIC_DRAMA_PRODUCTION;
        var query = database.selectFrom(p).where(p.OWNER_ID.eq(owner)).and(p.PROJECT_ID.eq(project));
        return (lock ? query.forUpdate().fetchOptional() : query.fetchOptional()).map(this::read);
    }

    /** An unevaluated ID projection lets the catalogue filter before its cursor and limit.
     * It never materializes every matching project or exposes the checkpoint to the project module. */
    public Select<Record1<UUID>> matchingProjects(UUID owner, Status status) {
        var p = COMIC_DRAMA_PRODUCTION;
        return database.select(p.PROJECT_ID).from(p).where(p.OWNER_ID.eq(owner)).and(p.STATUS.eq(status.name()));
    }

    /** Aggregate within PostgreSQL so listing a library never retrieves chapters, scripts or per-task tokens. */
    public Map<UUID, Summary> summaries(UUID owner, Collection<UUID> ids) {
        if (ids.isEmpty())
            return Map.of();
        var p = COMIC_DRAMA_PRODUCTION;
        var w = COMIC_DRAMA_WORKBENCH;
        var r = COMIC_DRAMA_REVISION;
        var episodes = DSL.field("coalesce(jsonb_array_length({0} -> 'document' -> 'episodes'), 0)",
                Integer.class, r.CONTENT_JSON);
        var shots = DSL.field(
                "coalesce((select sum(jsonb_array_length(ep -> 'shots')) " +
                        "from jsonb_array_elements({0} -> 'document' -> 'episodes') as ep), 0)::int",
                Integer.class, r.CONTENT_JSON);
        // Prefer the opening cut, including a video-only episode. A series not yet cut can
        // still show a selected picture or an archived video poster without loading the film.
        var cover = DSL.field(
                "coalesce({0} -> 'document' -> 'episodes' -> 0 -> 'edit' -> 'clips' -> 0 ->> 'versionId', "
                        + "jsonb_path_query_first({0}, '$.document.episodes[*].shots[*].videoVersionId ? (@.type() == \"string\")') #>> array[]::text[], "
                        + "jsonb_path_query_first({0}, '$.document.episodes[*].shots[*].imageVersionId ? (@.type() == \"string\")') #>> array[]::text[])::uuid",
                UUID.class, r.CONTENT_JSON);
        var state = DSL.field("{0} - 'jobs' - 'rewrite' - 'writing'", JSONB.class, p.STATE_JSON);
        return database.select(p.PROJECT_ID, p.VERSION, p.STATUS, p.UPDATED_AT, state, r.CREATED_AT,
                episodes, shots, cover, COMIC_DRAMA_SAMPLE.PROJECT_ID)
                .from(p).leftJoin(w).on(w.PROJECT_ID.eq(p.PROJECT_ID))
                .leftJoin(COMIC_DRAMA_SAMPLE).on(COMIC_DRAMA_SAMPLE.PROJECT_ID.eq(p.PROJECT_ID))
                .leftJoin(r).on(r.PROJECT_ID.eq(w.PROJECT_ID)).and(r.VERSION.eq(w.CURRENT_VERSION))
                .where(p.OWNER_ID.eq(owner)).and(p.PROJECT_ID.in(ids))
                .fetchMap(p.PROJECT_ID, row -> new Summary(
                        new Checkpoint(owner, row.get(p.PROJECT_ID), row.get(p.VERSION),
                                Status.valueOf(row.get(p.STATUS)),
                                parse(row.get(state)), null, null, row.get(p.UPDATED_AT).toInstant()),
                        row.get(episodes), row.get(shots), row.get(cover),
                        row.get(COMIC_DRAMA_SAMPLE.PROJECT_ID) != null,
                        row.get(r.CREATED_AT) == null ? Instant.EPOCH : row.get(r.CREATED_AT).toInstant()));
    }

    public Optional<Checkpoint> claim() {
        var p = COMIC_DRAMA_PRODUCTION;
        return database.selectFrom(p).where(p.STATUS.eq(Status.RUNNING.name())).and(p.NEXT_ACTION_AT.le(now()))
                .orderBy(p.NEXT_ACTION_AT, p.PROJECT_ID).limit(1).forUpdate().skipLocked()
                .fetchOptional().map(this::read);
    }

    /** An unchanged receipt only shifts the next poll, so a pause never races an invisible version bump. */
    public void waitForTask(Checkpoint before) {
        var p = COMIC_DRAMA_PRODUCTION;
        int count = database.update(p).set(p.NEXT_ACTION_AT, now().plusNanos(750_000_000))
                .where(p.PROJECT_ID.eq(before.project())).and(p.VERSION.eq(before.version()))
                .and(p.STATUS.eq(Status.RUNNING.name())).execute();
        if (count != 1)
            throw new IllegalStateException("Lost locked production checkpoint");
    }

    public Checkpoint update(Checkpoint before, Status status, State state, UUID command, String hash) {
        var p = COMIC_DRAMA_PRODUCTION;
        var time = now();
        return database.update(p).set(p.VERSION, Math.addExact(before.version(), 1L))
                .set(p.STATUS, status.name()).set(p.STATE_JSON, json(state)).set(p.UPDATED_AT, time)
                .set(p.LAST_COMMAND, command == null ? before.lastCommand() : command)
                .set(p.LAST_COMMAND_HASH, command == null ? before.lastCommandHash() : hash)
                .set(p.NEXT_ACTION_AT, status == Status.RUNNING ? time : null)
                .where(p.PROJECT_ID.eq(before.project())).and(p.OWNER_ID.eq(before.owner()))
                .and(p.VERSION.eq(before.version())).returning().fetchOptional().map(this::read)
                .orElseThrow(() -> new IllegalStateException("Lost locked production checkpoint"));
    }

    private Checkpoint read(ComicDramaProductionRecord row) {
        return new Checkpoint(row.getOwnerId(), row.getProjectId(), row.getVersion(), Status.valueOf(row.getStatus()),
                parse(row.getStateJson()), row.getLastCommand(), row.getLastCommandHash(),
                row.getUpdatedAt().toInstant());
    }

    private State parse(JSONB value) {
        var state = mapper.readValue(value.data(), State.class);
        if (state.schemaVersion() != 1)
            throw new IllegalStateException("Unsupported production checkpoint");
        return state;
    }

    private JSONB json(State state) {
        return JSONB.valueOf(mapper.writeValueAsString(state));
    }

    private OffsetDateTime now() {
        return clock.instant().atOffset(ZoneOffset.UTC);
    }
}
