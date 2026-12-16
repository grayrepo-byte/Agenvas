package dev.agenvas.task.application;

import dev.agenvas.task.domain.Task;
import java.util.Set;
import java.util.UUID;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** Owner-scoped status lookups that omit task payloads. */
@Service
public class TaskExecutionReadService {
    private final TaskRepository tasks;

    public TaskExecutionReadService(TaskRepository tasks) {
        this.tasks = tasks;
    }

    @Transactional(readOnly = true)
    public Set<UUID> directTaskIdsByStatus(UUID owner, UUID project, Set<Task.Kind> kinds, Set<Task.Status> statuses) {
        return tasks.directTaskIdsByStatus(owner, project, kinds, statuses);
    }

    /** A stopped poll may still correspond to paid work accepted by the provider. */
    @Transactional(readOnly = true)
    public boolean hasUnresolvedDirectSubmission(UUID owner, UUID project, Set<UUID> taskIds) {
        return tasks.hasUnresolvedDirectSubmission(owner, project, taskIds);
    }
}
