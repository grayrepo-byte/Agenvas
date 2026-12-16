package dev.agenvas.comicdrama.application;

import static dev.agenvas.artifact.domain.VideoGenerationParameters.LANDSCAPE_ASPECT_RATIO;
import static dev.agenvas.artifact.domain.VideoGenerationParameters.PORTRAIT_ASPECT_RATIO;
import static dev.agenvas.comicdrama.application.ComicDramaValidation.invalid;

import com.fasterxml.jackson.annotation.JsonInclude;
import dev.agenvas.comicdrama.application.ComicDramaOperations.Kind;
import dev.agenvas.comicdrama.application.ComicDramaOperations.MediaRequest;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Document;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Episode;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Shot;
import dev.agenvas.project.domain.Project;
import dev.agenvas.shared.error.ApiProblemException;
import java.time.Instant;
import java.util.List;
import java.util.Set;
import java.util.UUID;

/** Commands, checkpoints and public projections for a series. A checkpoint contains no credentials or model output. */
public final class DramaProduction {
    private DramaProduction() {
    }

    public enum Stage {
        STORY, OUTLINE, SCRIPT, STORYBOARD, MEDIA, EDIT, EXPORT;

        public Stage next() {
            return switch (this) {
                case STORY -> OUTLINE;
                case OUTLINE -> SCRIPT;
                case SCRIPT -> STORYBOARD;
                case STORYBOARD -> MEDIA;
                case MEDIA -> EDIT;
                case EDIT, EXPORT -> EXPORT;
            };
        }
    }

    public enum Mode {
        GUIDED, CONTINUOUS
    }

    public enum Status {
        IDLE, RUNNING, REVIEW, AWAITING_APPROVAL, PAUSED, BLOCKED, COMPLETED
    }

    public enum Action {
        NEXT, REWRITE, APPROVE, PAUSE, RESUME
    }

    /** A model preference drives the shooting plan. It is never authority to spend or to retry a job. */
    public record Settings(Mode mode, int episodeCount, int targetSeconds, String aspectRatio,
            String resolution, boolean burnCaptions, @JsonInclude(JsonInclude.Include.NON_NULL) UUID videoCapabilityId,
            int shotSeconds, boolean originalAudio) {
        public Settings(Mode mode, int episodeCount, int targetSeconds, String aspectRatio,
                String resolution, boolean burnCaptions) {
            this(mode, episodeCount, targetSeconds, aspectRatio, resolution, burnCaptions, null, 5, false);
        }

        Settings forWindow(int count) {
            return new Settings(mode, count, targetSeconds, aspectRatio, resolution, burnCaptions, videoCapabilityId,
                    shotSeconds, originalAudio);
        }

        public Settings withVideo(UUID id) {
            return new Settings(mode, episodeCount, targetSeconds, aspectRatio, resolution, burnCaptions, id,
                    shotSeconds, originalAudio);
        }

        public Project.AspectRatio projectRatio() {
            return PORTRAIT_ASPECT_RATIO.equals(aspectRatio)
                    ? Project.AspectRatio.PORTRAIT_9_16
                    : Project.AspectRatio.LANDSCAPE_16_9;
        }

        public void validate() {
            if (mode == null || aspectRatio == null
                    || !Set.of(LANDSCAPE_ASPECT_RATIO, PORTRAIT_ASPECT_RATIO).contains(aspectRatio)
                    || episodeCount < 1 || episodeCount > 100 || shotSeconds < 2 || shotSeconds > 15
                    || targetSeconds > shotSeconds * 60
                    || targetSeconds < 15 || targetSeconds > 300 || resolution == null
                    || !Set.of("720P", "1080P", "2160P").contains(resolution))
                throw invalid("settings");
        }
    }

    public record Create(String name, Document document, Settings settings, boolean start) {
    }

    /** Explicitly replace an earlier step only after its new version passes validation. */
    public record Rewrite(UUID episodeId, String instruction, UUID shotId) {
    }

    public record Control(long expectedVersion, long expectedProductionVersion, Action action,
            Stage stage, Settings settings, UUID visualCapabilityId, UUID audioCapabilityId, String quoteToken,
            Rewrite rewrite,
            UUID keyframeCapabilityId, Boolean autoCast, List<ShotTarget> lookSources, UUID initialMusicVersionId,
            ShotTarget trialTake) {
        QuoteRequest quoteRequest() {
            return new QuoteRequest(expectedVersion, expectedProductionVersion, visualCapabilityId,
                    audioCapabilityId, keyframeCapabilityId, autoCast, lookSources, null, trialTake);
        }
    }

    public record QuoteRequest(long expectedVersion, long expectedProductionVersion,
            UUID visualCapabilityId, UUID audioCapabilityId, UUID keyframeCapabilityId, Boolean autoCast,
            List<ShotTarget> lookSources, @JsonInclude(JsonInclude.Include.NON_NULL) String afterToken,
            @JsonInclude(JsonInclude.Include.NON_NULL) ShotTarget trialTake) {
        public QuoteRequest(long expectedVersion, long expectedProductionVersion, UUID visualCapabilityId,
                UUID audioCapabilityId, UUID keyframeCapabilityId, Boolean autoCast, List<ShotTarget> lookSources) {
            this(expectedVersion, expectedProductionVersion, visualCapabilityId, audioCapabilityId,
                    keyframeCapabilityId, autoCast, lookSources, null, null);
        }

        public QuoteRequest firstPage() {
            return new QuoteRequest(expectedVersion, expectedProductionVersion, visualCapabilityId,
                    audioCapabilityId, keyframeCapabilityId, autoCast, lookSources, null, trialTake);
        }
    }

    public record Item(UUID episodeId, UUID targetId, Kind kind, ComicDramaMediaPreparation.Quote details,
            boolean mayDuplicate, boolean mock, @JsonInclude(JsonInclude.Include.NON_NULL) String assignedVoice) {
    }

    public record ShotTarget(UUID episodeId, UUID shotId) {
    }

    /** A trial only follows its own quoted prerequisites. The result pointer is filled from the
     * archived video, never from an ID supplied by the creator or a language model. */
    public record Trial(ShotTarget target, @JsonInclude(JsonInclude.Include.NON_NULL) UUID videoVersionId) {
    }

    /** This is a proposal, not a binding. Only explicitly selected sources enter the signed batch. */
    public record LookPlan(String name, ShotTarget source, List<ShotTarget> targets) {
    }

    public record Quote(String token, List<Item> items, int remaining, int deferredVideos, boolean mock,
            List<LookPlan> lookOptions) {
    }

    /** Only the server constructs jobs, after matching a creator's digest to the current ordered batch. */
    public record Job(MediaRequest request, UUID operationId, UUID resultVersionId, String failure,
            @JsonInclude(JsonInclude.Include.NON_NULL) LookPlan look) {
        public boolean finished() {
            return resultVersionId != null || failure != null;
        }
    }

    /** Only these fixed instructions travel to the next attempt. Never echo rejected output,
     * exception messages or identifiers suggested by a model back into the production prompt. */
    public enum WritingRepair {
        SOURCES("Cite only chapter identifiers or source ranges present in this input, for every episode."), DIALOGUE(
                "Copy only this window's sceneId and lineIds. Cover all scenes in order and each line exactly once under its own scene."), COUNT(
                        "Match the exact episode or shot count requested for this batch. Do not include earlier or later entries."), TIMING(
                                "Use positive integer durationMs within the requested shot limit. Fit all takes to the supplied duration."), SCRIPT(
                                        "Provide scenes with a setting and action. Use only the requested dialogue and narration kinds and required fields."), STRUCTURE(
                                                "Supply all required fields with the specified types and nonempty values. Check counts and identifiers.");

        private final String guidance;

        WritingRepair(String guidance) {
            this.guidance = guidance;
        }

        String instruction() {
            return "Rebuild the requested result once. " + guidance + " Return only valid JSON with no markup.";
        }

        static WritingRepair diagnose(Stage stage, ApiProblemException problem) {
            // An unreadable candidate may have already failed the frozen source/line binding check.
            if (problem != null && "COMIC_DRAMA_INVALID".equals(problem.code())
                    && "api.comic-drama.invalid-detail".equals(problem.detail().key())
                    && problem.detail().arguments().size() == 1) {
                switch (problem.detail().arguments().getFirst()) {
                    case "chapterIds", "sources", "episode.sources" -> {
                        return SOURCES;
                    }
                    case "shot.lineIds", "lineIds", "shot.sceneId", "sceneId" -> {
                        return DIALOGUE;
                    }
                    case "episodes", "shots", "shot.count", "episode.shots" -> {
                        return COUNT;
                    }
                    case "shot.durationMs", "durationMs" -> {
                        return TIMING;
                    }
                    case "scenes", "line.kind", "lines", "line", "voiceTone" -> {
                        return SCRIPT;
                    }
                    case "candidate", "id" -> {
                    }
                    default -> {
                        return STRUCTURE;
                    }
                }
            }
            return switch (stage) {
                case OUTLINE -> SOURCES;
                case STORYBOARD -> DIALOGUE;
                case SCRIPT -> SCRIPT;
                default -> STRUCTURE;
            };
        }
    }

    /** Validated outline and video planning windows survive a restart without replacing the
     * author's work until the requested revision is complete. Never store private reasoning. */
    public record Writing(List<Episode> episodes, String continuity,
            @JsonInclude(JsonInclude.Include.NON_EMPTY) List<Shot> takes,
            @JsonInclude(JsonInclude.Include.NON_NULL) WritingRepair repair) {
        public Writing {
            takes = takes == null ? List.of() : List.copyOf(takes);
        }

        public boolean correction() {
            return repair != null;
        }

        public Writing correcting(WritingRepair reason) {
            return new Writing(episodes, continuity, takes, reason);
        }

        public static Writing empty() {
            return new Writing(List.of(), "", List.of(), null);
        }
    }

    public record State(int schemaVersion, Stage stage, Settings settings, long basisVersion,
            int completed, int total, UUID episodeId, UUID operationId, boolean mock, String problem, List<Job> jobs,
            Rewrite rewrite, long runVersion, UUID initialMusicVersionId,
            @JsonInclude(JsonInclude.Include.NON_NULL) Writing writing,
            @JsonInclude(JsonInclude.Include.NON_NULL) Trial trial) {
        public static State begin(Stage stage, Settings settings, long version, boolean mock) {
            return new State(1, stage, settings, version, 0, 0, null, null, mock, null, List.of(), null, 1, null, null,
                    null);
        }

        /** Progress may advance between rendering Pause and taking the lock. Only a new human
         * command changes this fence, including a resume of the very same batch. */
        public State inRun(long started) {
            return new State(schemaVersion, stage, settings, basisVersion, completed, total, episodeId, operationId,
                    mock, problem, jobs, rewrite, started, initialMusicVersionId, writing, trial);
        }

        public State rewriting(Rewrite scope) {
            return new State(1, stage, settings, basisVersion, 0,
                    stage == Stage.OUTLINE ? settings.episodeCount() : 1, scope.episodeId(), null,
                    mock, null, List.of(), scope, runVersion, null, null, null);
        }

        public State progress(long version, int done, int count, UUID episode, UUID operation, boolean usingMock) {
            return new State(1, stage, settings, version, done, count, episode, operation, mock || usingMock, null,
                    jobs, rewrite, runVersion, initialMusicVersionId, writing, trial);
        }

        /** The recording is a local edit, never a provider request. Pin it only for this approval. */
        public State withInitialMusic(UUID versionId) {
            return new State(schemaVersion, stage, settings, basisVersion, completed, total, episodeId, operationId,
                    mock, problem, jobs, rewrite, runVersion, versionId, writing, trial);
        }

        public State withTrial(Trial take) {
            return new State(schemaVersion, stage, settings, basisVersion, completed, total, episodeId, operationId,
                    mock, problem, jobs, rewrite, runVersion, initialMusicVersionId, writing, take);
        }

        public int offset() {
            return completed - (int) jobs.stream().filter(job -> job.resultVersionId() != null).count();
        }

        public State batch(List<Job> batch) {
            return batch(batch, jobs.isEmpty() ? 0 : offset(), jobs.isEmpty() ? batch.size() : total);
        }

        public State batch(List<Job> batch, int start, int size) {
            var active = batch.stream().filter(job -> job.operationId() != null && !job.finished()).findFirst();
            int done = (int) batch.stream().filter(job -> job.resultVersionId() != null).count();
            return new State(1, stage, settings, basisVersion, start + done, size,
                    active.map(job -> job.request().episodeId()).orElse(null),
                    active.map(Job::operationId).orElse(null), mock, problem, List.copyOf(batch), null, runVersion,
                    initialMusicVersionId, writing, trial);
        }

        public State writing(Writing draft) {
            return new State(schemaVersion, stage, settings, basisVersion, completed, total, episodeId, operationId,
                    mock, problem, jobs, rewrite, runVersion, initialMusicVersionId, draft, trial);
        }

        public State problem(String code) {
            return new State(1, stage, settings, basisVersion, completed, total, episodeId, operationId, mock, code,
                    jobs, rewrite, runVersion, initialMusicVersionId, writing, trial);
        }
    }

    public record Checkpoint(UUID owner, UUID project, long version, Status status, State state,
            UUID lastCommand, String lastCommandHash, Instant updatedAt) {
        public View view() {
            return new View(version, status, state.stage(), state.settings(), state.basisVersion(), state.completed(),
                    state.total(), state.episodeId(), state.operationId(), state.mock(), state.problem(), updatedAt,
                    state.jobs() == null ? List.of() : state.jobs().stream().map(MediaProgress::from).toList(),
                    state.writing() == null ? 0 : state.writing().takes().size(),
                    state.writing() != null && state.writing().correction(),
                    state.jobs() != null && !state.jobs().isEmpty() && state.total() > state.jobs().size()
                            ? state.runVersion()
                            : 0,
                    state.jobs() == null || state.jobs().isEmpty() ? 0 : state.offset(), state.trial());
        }
    }

    /** The live view only exposes the current execution page. Totals span all approved pages. */
    public record MediaProgress(UUID episodeId, UUID targetId, Kind kind, UUID operationId, UUID resultVersionId,
            String problem) {
        static MediaProgress from(Job job) {
            var request = job.request();
            return new MediaProgress(request.episodeId(), request.targetId(), request.kind(), job.operationId(),
                    job.resultVersionId(), job.failure());
        }
    }

    /** The initial index covers the whole approved run. Deltas contain only sealed pages,
     * so a running receipt cannot be mistaken for its settled result after reconnecting. */
    public record MediaIndex(long runVersion, int settled, List<MediaProgress> items) {
    }

    /** Media tokens are private to the coordinator and never part of progress events or gallery reads. */
    public record View(long version, Status status, Stage stage, Settings settings, long basisVersion, int completed,
            int total, UUID episodeId, UUID operationId, boolean mock, String problem, Instant updatedAt,
            List<MediaProgress> mediaProgress, @JsonInclude(JsonInclude.Include.NON_DEFAULT) int plannedShots,
            @JsonInclude(JsonInclude.Include.NON_DEFAULT) boolean correcting,
            @JsonInclude(JsonInclude.Include.NON_DEFAULT) long mediaRunVersion,
            @JsonInclude(JsonInclude.Include.NON_DEFAULT) int mediaOffset,
            @JsonInclude(JsonInclude.Include.NON_NULL) Trial trial) {
    }

    public record Series(UUID id, String name, Project.Status status, long version, long eventSeq,
            Instant createdAt, Instant updatedAt, int episodeCount, int shotCount, UUID coverAssetId, boolean sample,
            View production) {
    }

    public record Page(List<Series> items, String nextCursor) {
    }
}
