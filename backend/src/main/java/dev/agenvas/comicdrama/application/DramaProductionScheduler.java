package dev.agenvas.comicdrama.application;

import dev.agenvas.shared.lifecycle.BoundedWorkerExecutor;
import dev.agenvas.shared.lifecycle.ShutdownGate;
import dev.agenvas.task.application.TaskProperties;
import jakarta.annotation.PreDestroy;
import org.slf4j.LoggerFactory;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/** Durable progress lives in PostgreSQL. Multiple servers may scan without dispatching the same receipt twice. */
@Component
@ConditionalOnProperty(prefix = "agenvas", name = {"recovery-mode",
        "comic-drama.scheduler-disabled"}, havingValue = "false", matchIfMissing = true)
final class DramaProductionScheduler {
    private final DramaProductionWorker worker;
    private final TaskProperties properties;
    private final BoundedWorkerExecutor executor;

    DramaProductionScheduler(DramaProductionWorker worker, TaskProperties properties, ShutdownGate shutdown) {
        this.worker = worker;
        this.properties = properties;
        this.executor = new BoundedWorkerExecutor(shutdown, "comic-drama-production",
                LoggerFactory.getLogger(DramaProductionScheduler.class), "Series production scan failed: {}");
    }

    @Scheduled(fixedDelay = 450)
    public void scan() {
        executor.execute(() -> {
            for (int index = 0; index < properties.maxClaimBatch(); index++) {
                if (!worker.advanceOne())
                    break;
            }
        });
    }

    @PreDestroy
    void close() {
        executor.close();
    }
}
