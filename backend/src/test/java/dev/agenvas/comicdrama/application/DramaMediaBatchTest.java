package dev.agenvas.comicdrama.application;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoMoreInteractions;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import dev.agenvas.comicdrama.application.ComicDramaOperations.Kind;
import dev.agenvas.comicdrama.application.DramaAssembly.Readiness;
import dev.agenvas.comicdrama.application.DramaAssembly.Target;
import dev.agenvas.comicdrama.application.DramaProduction.Checkpoint;
import dev.agenvas.comicdrama.application.DramaProduction.Mode;
import dev.agenvas.comicdrama.application.DramaProduction.QuoteRequest;
import dev.agenvas.comicdrama.application.DramaProduction.Settings;
import dev.agenvas.comicdrama.application.DramaProduction.Stage;
import dev.agenvas.comicdrama.application.DramaProduction.State;
import dev.agenvas.comicdrama.application.DramaProduction.Status;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace;
import dev.agenvas.provider.application.MediaCapabilityService;
import dev.agenvas.task.domain.Task;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Set;
import java.util.UUID;
import org.junit.jupiter.api.Test;

class DramaMediaBatchTest {
    @Test
    void voiceOnlyQuotesNeverRequireImageOrVideoCapabilities() {
        var queue = new ArrayList<Target>();
        var episode = UUID.randomUUID();
        for (int i = 0; i < 96; i++)
            queue.add(new Target(episode, Kind.DUBBING, UUID.randomUUID()));
        var snapshot = ComicDramaWorkspace.empty();
        var settings = new Settings(Mode.GUIDED, 1, 300, "16:9", "720P", false);
        var state = State.begin(Stage.MEDIA, settings, 0, true);
        var row = new Checkpoint(UUID.randomUUID(), UUID.randomUUID(), 1, Status.AWAITING_APPROVAL, state, null, null,
                Instant.now());
        var plan = mock(DramaAssembly.class);
        when(plan.inspect(snapshot.document(), settings)).thenReturn(new Readiness(queue, null, null));
        var connections = mock(MediaCapabilityService.class);
        var audio = UUID.randomUUID();
        var configureAudio = new IllegalArgumentException("Audio capability required");
        when(connections.forDraft(audio, Task.Kind.AUDIO_GENERATION)).thenThrow(configureAudio);
        var batch = new DramaMediaBatch(null, plan, connections, null, null, null,
                org.mockito.Mockito.mock(dev.agenvas.artifact.application.ArtifactService.class));
        var request = new QuoteRequest(0, 1, UUID.randomUUID(), audio, null, false, null);
        assertThatThrownBy(() -> batch.plan(row, snapshot, request, 0)).isSameAs(configureAudio);
        verify(connections).forDraft(audio, Task.Kind.AUDIO_GENERATION);
        verifyNoMoreInteractions(connections);
    }

    @Test
    void frameBoundVideoModelRequiresAFreshFrameBeforePricingVideo() {
        var modes = Set.of("START_END");
        assertThat(DramaMediaBatch.needsKeyframe(modes, false, false, false)).isTrue();
        assertThat(DramaMediaBatch.needsKeyframe(modes, true, false, false)).isTrue();
        assertThat(DramaMediaBatch.needsKeyframe(modes, false, true, false)).isTrue();
        assertThat(DramaMediaBatch.needsKeyframe(modes, false, true, true)).isFalse();
    }

    @Test
    void directGenerationAndReferenceInputsAvoidUnnecessaryImageTasks() {
        var modes = Set.of("TEXT", "GENERAL_REFERENCE", "START_END");
        assertThat(DramaMediaBatch.needsKeyframe(modes, false, false, false)).isFalse();
        assertThat(DramaMediaBatch.needsKeyframe(modes, true, false, false)).isFalse();
        assertThat(DramaMediaBatch.needsKeyframe(modes, true, true, true)).isFalse();
        assertThat(DramaMediaBatch.needsKeyframe(modes, true, true, false)).isTrue();
        assertThat(DramaMediaBatch.needsKeyframe(Set.of("GENERAL_REFERENCE"), false, false, false)).isTrue();
        assertThat(DramaMediaBatch.needsKeyframe(Set.of("TEXT"), true, false, false)).isFalse();
    }
}
