package dev.agenvas.comicdrama;

import static org.assertj.core.api.Assertions.assertThat;

import java.sql.DriverManager;
import java.util.UUID;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.postgresql.PostgreSQLContainer;

@Testcontainers
class ComicDramaMigrationPostgresIT {
    @Container
    static final PostgreSQLContainer POSTGRES = new PostgreSQLContainer("postgres:17.11-alpine");

    @Test
    void upgradesV69AndLeavesExistingProjectAndStoryboardAvailable() throws Exception {
        flyway("69").migrate();
        UUID owner = UUID.randomUUID();
        UUID project = UUID.randomUUID();
        try (var connection = DriverManager.getConnection(POSTGRES.getJdbcUrl(), POSTGRES.getUsername(),
                POSTGRES.getPassword())) {
            try (var insert = connection.prepareStatement("""
                    INSERT INTO app_user(id, login_name, password_hash, status, created_at)
                    VALUES (?, 'comic-drama-upgrade', 'synthetic', 'ACTIVE', now())
                    """)) {
                insert.setObject(1, owner);
                insert.executeUpdate();
            }
            try (var insert = connection.prepareStatement("""
                    INSERT INTO project(id, owner_id, name, aspect_ratio, status, created_at, updated_at)
                    VALUES (?, ?, 'Original project', 'PORTRAIT_9_16', 'ACTIVE', now(), now())
                    """)) {
                insert.setObject(1, project);
                insert.setObject(2, owner);
                insert.executeUpdate();
            }
            try (var insert = connection.prepareStatement("INSERT INTO storyboard VALUES (?, 1)")) {
                insert.setObject(1, project);
                insert.executeUpdate();
            }
            try (var insert = connection.prepareStatement("""
                    INSERT INTO storyboard_revision VALUES (?, 1, '{"schemaVersion":1,"shots":[]}'::jsonb, now())
                    """)) {
                insert.setObject(1, project);
                insert.executeUpdate();
            }
        }

        assertThat(flyway("73").migrate().migrationsExecuted).isEqualTo(4);
        assertThat(flyway("74").migrate().migrationsExecuted).isEqualTo(1);
        assertThat(flyway("75").migrate().migrationsExecuted).isEqualTo(1);
        assertThat(flyway("76").migrate().migrationsExecuted).isEqualTo(1);

        try (var connection = DriverManager.getConnection(POSTGRES.getJdbcUrl(), POSTGRES.getUsername(),
                POSTGRES.getPassword()); var query = connection.createStatement()) {
            try (var original = query.executeQuery("""
                    SELECT p.name, b.current_version, r.content_json -> 'shots'
                    FROM project p JOIN storyboard b ON b.project_id = p.id
                    JOIN storyboard_revision r ON r.project_id = p.id AND r.version = b.current_version
                    """)) {
                assertThat(original.next()).isTrue();
                assertThat(original.getString(1)).isEqualTo("Original project");
                assertThat(original.getLong(2)).isEqualTo(1L);
                assertThat(original.getString(3)).isEqualTo("[]");
            }
            try (var workbenches = query.executeQuery("SELECT count(*) FROM comic_drama_workbench")) {
                assertThat(workbenches.next()).isTrue();
                assertThat(workbenches.getLong(1)).isZero();
            }
            try (var comments = query.executeQuery("""
                    SELECT count(*) FROM pg_constraint
                    WHERE conrelid IN ('comic_drama_workbench'::regclass, 'comic_drama_revision'::regclass,
                        'comic_drama_chapter_revision'::regclass, 'comic_drama_production'::regclass,
                        'comic_drama_sample'::regclass, 'comic_drama_media_page'::regclass)
                    AND obj_description(oid, 'pg_constraint') IS NULL
                    """)) {
                assertThat(comments.next()).isTrue();
                assertThat(comments.getLong(1)).isZero();
            }
        }
    }

    private Flyway flyway(String target) {
        return Flyway.configure().dataSource(POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword())
                .locations("classpath:db/migration").target(target).load();
    }
}
