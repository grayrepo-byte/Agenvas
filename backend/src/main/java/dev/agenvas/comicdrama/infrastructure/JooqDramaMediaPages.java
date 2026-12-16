package dev.agenvas.comicdrama.infrastructure;

import static dev.agenvas.db.Tables.COMIC_DRAMA_MEDIA_PAGE;

import dev.agenvas.comicdrama.application.DramaProduction.Job;
import dev.agenvas.db.tables.records.ComicDramaMediaPageRecord;
import java.time.Clock;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.jooq.DSLContext;
import org.jooq.JSONB;
import org.springframework.stereotype.Repository;
import tools.jackson.databind.ObjectMapper;

/** All mutations run under the parent production checkpoint lock. Only approved pages can
 * become the active queue. Pending quotes are replaceable, confirmed pages are not. */
@Repository
public class JooqDramaMediaPages {
    private final DSLContext db;
    private final ObjectMapper mapper;
    private final Clock clock;

    public JooqDramaMediaPages(DSLContext db, ObjectMapper mapper, Clock clock) {
        this.db = db;
        this.mapper = mapper;
        this.clock = clock;
    }

    public record Pin(UUID capabilityId, int capabilityVersion, int connectionVersion, String kind) {
    }

    public record Payload(int schemaVersion, int total, String previous, boolean ambiguous, boolean mock,
            List<Pin> pins,
            List<Job> jobs) {
        public Payload withReceipts(List<Job> finished) {
            if (finished.size() != jobs.size())
                throw new IllegalArgumentException("Incomplete page");
            return new Payload(schemaVersion, total, previous, ambiguous, mock, pins, finished);
        }
    }

    public record Page(String key, int start, String token, Payload payload) {
        public int end() {
            return start + payload.jobs().size();
        }
    }

    public Optional<Page> proposal(UUID project, String key, String token) {
        var p = COMIC_DRAMA_MEDIA_PAGE;
        return db.selectFrom(p).where(p.PROJECT_ID.eq(project)).and(p.PLAN_KEY.eq(key)).and(p.TOKEN.eq(token))
                .and(p.APPROVED.isFalse()).fetchOptional().map(this::page);
    }

    public void remember(UUID project, Page page) {
        var p = COMIC_DRAMA_MEDIA_PAGE;
        var now = OffsetDateTime.now(clock);
        // Superseding a quote must invalidate every page depending on the old digest.
        var previous = proposal(project, page.key(), page.token());
        if (previous.isPresent())
            return;
        db.deleteFrom(p).where(p.PROJECT_ID.eq(project)).and(p.APPROVED.isFalse())
                .and(p.UPDATED_AT.lt(now.minusDays(1))
                        .or(p.PLAN_KEY.eq(page.key()).and(p.ITEM_OFFSET.ge(page.start()))))
                .execute();
        check(db.insertInto(p).set(p.PROJECT_ID, project).set(p.PLAN_KEY, page.key()).set(p.ITEM_OFFSET, page.start())
                .set(p.TOKEN, page.token()).set(p.PAYLOAD, json(page.payload())).set(p.UPDATED_AT, now)
                .execute(), 1);
    }

    public List<Page> plan(UUID project, String key) {
        var p = COMIC_DRAMA_MEDIA_PAGE;
        return db.selectFrom(p).where(p.PROJECT_ID.eq(project)).and(p.PLAN_KEY.eq(key)).and(p.APPROVED.isFalse())
                .orderBy(p.ITEM_OFFSET).fetch(this::page);
    }

    public void approve(UUID project, String key, int pageCount) {
        var p = COMIC_DRAMA_MEDIA_PAGE;
        check(db.update(p).set(p.APPROVED, true).set(p.UPDATED_AT, OffsetDateTime.now(clock))
                .where(p.PROJECT_ID.eq(project)).and(p.PLAN_KEY.eq(key)).and(p.APPROVED.isFalse()).execute(),
                pageCount);
        db.deleteFrom(p).where(p.PROJECT_ID.eq(project)).and(p.APPROVED.isFalse()).execute();
    }

    public Page current(UUID project, int offset) {
        var p = COMIC_DRAMA_MEDIA_PAGE;
        return db.selectFrom(p).where(p.PROJECT_ID.eq(project)).and(p.APPROVED.isTrue()).and(p.ITEM_OFFSET.eq(offset))
                .fetchOptional().map(this::page).orElseThrow(() -> new IllegalStateException("Missing approved page"));
    }

    public void settle(UUID project, int offset, List<Job> finished) {
        var page = current(project, offset);
        var p = COMIC_DRAMA_MEDIA_PAGE;
        check(db.update(p).set(p.PAYLOAD, json(page.payload().withReceipts(finished)))
                .set(p.UPDATED_AT, OffsetDateTime.now(clock))
                .where(p.PROJECT_ID.eq(project)).and(p.TOKEN.eq(page.token())).and(p.APPROVED.isTrue()).execute(), 1);
    }

    /** Never expose unapproved alternatives, even if they use the same episode and targets. */
    public List<Job> approvedRange(UUID project, int from, int end) {
        var p = COMIC_DRAMA_MEDIA_PAGE;
        var items = db.selectFrom(p).where(p.PROJECT_ID.eq(project)).and(p.APPROVED.isTrue())
                .and(p.ITEM_OFFSET.ge(from)).and(p.ITEM_OFFSET.lt(end)).orderBy(p.ITEM_OFFSET)
                .fetch(this::page).stream().flatMap(page -> page.payload().jobs().stream()).toList();
        if (items.size() != end - from)
            throw new IllegalStateException("Missing approved media page");
        return items;
    }

    public List<Job> receiptsBefore(UUID project, int offset) {
        var items = approvedRange(project, 0, offset);
        if (items.stream().anyMatch(job -> job.resultVersionId() == null))
            throw new IllegalStateException("Missing settled receipts");
        return items;
    }

    public void retire(UUID project) {
        var p = COMIC_DRAMA_MEDIA_PAGE;
        db.deleteFrom(p).where(p.PROJECT_ID.eq(project)).execute();
    }

    private Page page(ComicDramaMediaPageRecord row) {
        var data = mapper.readValue(row.getPayload().data(), Payload.class);
        if (data.schemaVersion() != 1)
            throw new IllegalStateException("Unsupported media page");
        return new Page(row.getPlanKey(), row.getItemOffset(), row.getToken(), data);
    }

    private JSONB json(Payload payload) {
        return JSONB.valueOf(mapper.writeValueAsString(payload));
    }

    private static void check(int affected, int expected) {
        if (affected != expected)
            throw new IllegalStateException("Media page changed during production");
    }
}
