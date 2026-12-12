package dev.agenvas.comicdrama.application;

import static dev.agenvas.db.Tables.COMIC_DRAMA_OPERATION;

import dev.agenvas.task.application.TaskExecutionReadService;
import dev.agenvas.task.domain.Task;
import java.util.Set;
import java.util.UUID;
import org.jooq.DSLContext;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** An active direct text task counts as comic work only when the workspace issued its receipt. */
@Service
public class ComicDramaTextActivity {
    private final DSLContext database;
    private final TaskExecutionReadService tasks;

    public ComicDramaTextActivity(DSLContext database, TaskExecutionReadService tasks) {
        this.database = database;
        this.tasks = tasks;
    }

    /** Admission callers hold the same project lock as director Run creation and task completion. */
    @Transactional(readOnly = true)
    public boolean active(UUID owner, UUID project) {
        var occupied = tasks.directTaskIdsByStatus(owner, project, Set.of(Task.Kind.TEXT_GENERATION),
                Set.of(Task.Status.READY, Task.Status.RUNNING, Task.Status.SUBMITTING, Task.Status.WAITING_PROVIDER));
        return !occupied.isEmpty() && database.fetchExists(database.selectOne().from(COMIC_DRAMA_OPERATION)
                .where(COMIC_DRAMA_OPERATION.PROJECT_ID.eq(project)).and(COMIC_DRAMA_OPERATION.TASK_ID.in(occupied)));
    }
}
