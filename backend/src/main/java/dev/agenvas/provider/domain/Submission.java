package dev.agenvas.provider.domain;

import java.util.List;

/** Submission outcomes must be recorded by the task state machine, never by adapters. */
public sealed interface Submission {
    record Accepted(String requestId) implements Submission {
    }
    /** Synchronous multi-output responses are acknowledged together with their durable results. */
    record AcceptedResults(String requestId, ProviderResultManifest manifest) implements Submission {
    }
    record Completed(MediaPayload payload) implements Submission {
    }
    record CompletedArtifact(tools.jackson.databind.JsonNode content) implements Submission {
    }
    record CompletedResults(ProviderResultManifest manifest) implements Submission {
    }
    record Pending(java.time.Instant nextActionAt) implements Submission {
    }
    record Blocked(String code) implements Submission {
    }
    /** Only a local composition may report the exact positions of silent cuts. */
    record Rejected(String code, ProviderFailure providerFailure, List<Integer> silentClips) implements Submission {
        public Rejected {
            silentClips = List.copyOf(silentClips);
            if (!silentClips.isEmpty()
                    && (providerFailure != null || !"VIDEO_COMPOSITION_ORIGINAL_AUDIO_MISSING".equals(code)))
                throw new IllegalArgumentException("Invalid silent clip report");
        }
        public Rejected(String code) {
            this(code, null, List.of());
        }
        public Rejected(String code, ProviderFailure providerFailure) {
            this(code, providerFailure, List.of());
        }
    }
    record Unknown(String code, ProviderFailure providerFailure) implements Submission {
        public Unknown(String code) {
            this(code, null);
        }
    }
}
