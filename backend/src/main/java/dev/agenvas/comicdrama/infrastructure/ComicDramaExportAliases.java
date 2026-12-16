package dev.agenvas.comicdrama.infrastructure;

import static dev.agenvas.db.Tables.IDEMPOTENCY_RECORD;

import dev.agenvas.shared.idempotency.IdempotencyState;
import java.time.Duration;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.Optional;
import java.util.UUID;
import org.jooq.DSLContext;
import org.jooq.JSONB;
import org.springframework.stereotype.Repository;
import tools.jackson.databind.ObjectMapper;

/** Cross-key export coalescing records the caller's command without adding another operation to history. */
@Repository
public class ComicDramaExportAliases {
    private static final Duration RECEIPT_RETENTION = Duration.ofHours(24);

    private final DSLContext database;
    private final ObjectMapper mapper;

    public ComicDramaExportAliases(DSLContext database, ObjectMapper mapper) {
        this.database = database;
        this.mapper = mapper;
    }

    public Optional<UUID> operationId(UUID owner, UUID project, UUID command) {
        return database.select(IDEMPOTENCY_RECORD.RESOURCE_ID).from(IDEMPOTENCY_RECORD)
                .where(IDEMPOTENCY_RECORD.PRINCIPAL_ID.eq(owner)).and(IDEMPOTENCY_RECORD.SCOPE.eq(scope(project)))
                .and(IDEMPOTENCY_RECORD.IDEMPOTENCY_KEY.eq(command.toString()))
                .and(IDEMPOTENCY_RECORD.STATE.eq(IdempotencyState.COMPLETED.name()))
                .fetchOptional(IDEMPOTENCY_RECORD.RESOURCE_ID);
    }

    /** The caller holds the owning project lock and checked that the original request hash matches. */
    public void record(UUID owner, UUID project, UUID command, String hash, UUID operation, Instant now) {
        var writtenAt = OffsetDateTime.ofInstant(now, ZoneOffset.UTC);
        var response = mapper.createObjectNode().put("operationId", operation.toString());
        int inserted = database.insertInto(IDEMPOTENCY_RECORD)
                .set(IDEMPOTENCY_RECORD.PRINCIPAL_ID, owner).set(IDEMPOTENCY_RECORD.SCOPE, scope(project))
                .set(IDEMPOTENCY_RECORD.IDEMPOTENCY_KEY, command.toString()).set(IDEMPOTENCY_RECORD.REQUEST_HASH, hash)
                .set(IDEMPOTENCY_RECORD.STATE, IdempotencyState.COMPLETED.name())
                .set(IDEMPOTENCY_RECORD.RESOURCE_ID, operation).set(IDEMPOTENCY_RECORD.RESPONSE_JSON,
                        JSONB.valueOf(response.toString()))
                .set(IDEMPOTENCY_RECORD.EXPIRES_AT, writtenAt.plus(RECEIPT_RETENTION))
                .set(IDEMPOTENCY_RECORD.CREATED_AT, writtenAt).set(IDEMPOTENCY_RECORD.UPDATED_AT, writtenAt)
                .execute();
        if (inserted != 1)
            throw new IllegalStateException("Comic drama export command alias was not saved");
    }

    private static String scope(UUID project) {
        return "project:" + project + ":comic-drama-export";
    }
}
