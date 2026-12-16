package dev.agenvas.comicdrama.application;

import static dev.agenvas.comicdrama.application.ComicDramaOperations.conflict;

import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Document;

import dev.agenvas.comicdrama.application.ComicDramaOperations.Kind;
import dev.agenvas.comicdrama.application.ComicDramaOperations.MediaRequest;
import dev.agenvas.comicdrama.application.DramaProduction.Checkpoint;
import dev.agenvas.comicdrama.application.DramaProduction.Control;
import dev.agenvas.comicdrama.application.DramaProduction.Stage;
import dev.agenvas.comicdrama.application.DramaProduction.Item;
import dev.agenvas.comicdrama.application.DramaProduction.Job;
import dev.agenvas.comicdrama.application.DramaProduction.LookPlan;
import dev.agenvas.comicdrama.application.DramaProduction.ShotTarget;
import dev.agenvas.comicdrama.application.DramaProduction.Quote;
import dev.agenvas.comicdrama.application.DramaProduction.QuoteRequest;
import dev.agenvas.artifact.application.ArtifactService;
import dev.agenvas.artifact.domain.Artifact;
import dev.agenvas.artifact.domain.MediaDraft.VideoInputMode;
import dev.agenvas.comicdrama.application.DramaProduction.State;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace;
import dev.agenvas.comicdrama.infrastructure.JooqDramaMediaPages;
import dev.agenvas.comicdrama.infrastructure.JooqDramaMediaPages.Page;
import dev.agenvas.comicdrama.infrastructure.JooqDramaMediaPages.Payload;
import dev.agenvas.comicdrama.infrastructure.JooqDramaMediaPages.Pin;
import dev.agenvas.provider.application.MediaCapabilityService;
import dev.agenvas.provider.domain.MediaCapabilityBinding;
import dev.agenvas.shared.crypto.Sha256;
import dev.agenvas.task.domain.Task;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.EnumMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.HashSet;
import java.util.Set;
import java.util.UUID;
import org.springframework.stereotype.Component;
import tools.jackson.databind.ObjectMapper;

/** Prices a bounded, ordered set of missing selections. No client-supplied list of prompts or target IDs is trusted. */
@Component
final class DramaMediaBatch {
    private static final int BATCH_LIMIT = 96;
    private static final int IN_FLIGHT_LIMIT = 3;
    private final ComicDramaOperations operations;
    private final DramaAssembly assembly;
    private final MediaCapabilityService capabilities;
    private final DramaVisualCasting portraits;
    private final ObjectMapper mapper;
    private final JooqDramaMediaPages pages;
    private final ArtifactService artifacts;

    DramaMediaBatch(ComicDramaOperations operations, DramaAssembly assembly, MediaCapabilityService capabilities,
            DramaVisualCasting portraits, ObjectMapper mapper, JooqDramaMediaPages pages, ArtifactService artifacts) {
        this.artifacts = artifacts;
        this.pages = pages;
        this.portraits = portraits;
        this.operations = operations;
        this.assembly = assembly;
        this.capabilities = capabilities;
        this.mapper = mapper;
    }

    record Plan(Quote quote, List<Job> jobs) {
        State approved(State before, String token) {
            if (!quote.token().equals(token) || quote.remaining() != 0 || jobs.isEmpty())
                throw conflict("COMIC_DRAMA_QUOTE_CHANGED");
            // Uncertain submissions need explicit, individual review in the existing task recovery controls.
            if (quote.items().stream().anyMatch(Item::mayDuplicate))
                throw conflict("COMIC_DRAMA_UNKNOWN_NOT_CONFIRMED");
            return State.begin(before.stage(), before.settings(), before.basisVersion(), before.mock() || quote.mock())
                    .batch(jobs);
        }
    }

    State approve(Checkpoint checkpoint, ComicDramaWorkspace snapshot, Control command) {
        var before = checkpoint.state();
        var selection = command.quoteRequest();
        var base = State.begin(Stage.MEDIA, command.visualCapabilityId() == null
                ? before.settings()
                : before.settings().withVideo(command.visualCapabilityId()), snapshot.version(), before.mock());
        String key = key(checkpoint, selection);
        var stored = pages.proposal(checkpoint.project(), key, command.quoteToken());
        var approved = stored.isPresent()
                ? approvePages(checkpoint, base, stored.get())
                : plan(checkpoint, snapshot, selection, 0).approved(base, command.quoteToken());
        if (selection.trialTake() != null)
            return approved.withTrial(new DramaProduction.Trial(selection.trialTake(), null));
        if (command.initialMusicVersionId() == null)
            return approved;
        // The creator chose an existing recording. It cannot add or change a quoted generation.
        assembly.requireInitialMusic(checkpoint.owner(), checkpoint.project(), snapshot.document(),
                command.initialMusicVersionId());
        return approved.withInitialMusic(command.initialMusicVersionId());
    }

    private String key(Checkpoint checkpoint, QuoteRequest selection) {
        return Sha256.hex(mapper.writeValueAsString(List.of(checkpoint.project(), checkpoint.version(),
                selection.firstPage())));
    }

    /** Each token commits to its predecessor as well as the exact current page. A partial
     * chain, a stale setting or an ambiguous submission is never a season authorization. */
    private State approvePages(Checkpoint checkpoint, State base, Page last) {
        var chain = pages.plan(checkpoint.project(), last.key());
        if (chain.isEmpty() || !last.token().equals(chain.getLast().token()) || last.end() != last.payload().total())
            throw conflict("COMIC_DRAMA_QUOTE_CHANGED");
        var pins = new HashSet<Pin>();
        int offset = 0;
        String previous = null;
        boolean mock = base.mock();
        for (var page : chain) {
            var data = page.payload();
            if (page.start() != offset || !Objects.equals(data.previous(), previous) || data.total() != last.end())
                throw conflict("COMIC_DRAMA_QUOTE_CHANGED");
            if (data.ambiguous())
                throw conflict("COMIC_DRAMA_UNKNOWN_NOT_CONFIRMED");
            mock |= data.mock();
            pins.addAll(data.pins());
            offset = page.end();
            previous = page.token();
        }
        for (var pin : pins) {
            var binding = capabilities.forDraft(pin.capabilityId(), Task.Kind.valueOf(pin.kind()));
            if (binding.capabilityVersion() != pin.capabilityVersion()
                    || binding.connectionVersion() != pin.connectionVersion())
                throw conflict("COMIC_DRAMA_QUOTE_CHANGED");
        }
        pages.approve(checkpoint.project(), last.key(), chain.size());
        return State.begin(Stage.MEDIA, base.settings(), base.basisVersion(), mock)
                .batch(chain.getFirst().payload().jobs(), 0, last.end());
    }

    Quote price(Checkpoint checkpoint, ComicDramaWorkspace snapshot, QuoteRequest request) {
        String key = key(checkpoint, request);
        var previous = request.afterToken() == null
                ? null
                : pages.proposal(checkpoint.project(), key, request.afterToken())
                        .orElseThrow(() -> conflict("COMIC_DRAMA_QUOTE_CHANGED"));
        int start = previous == null ? 0 : previous.end();
        if (previous != null && start >= previous.payload().total())
            throw conflict("COMIC_DRAMA_QUOTE_CHANGED");
        var priced = plan(checkpoint, snapshot, request, start);
        var quote = priced.quote();
        if (start == 0 && quote.remaining() == 0)
            return quote;
        int total = start + quote.items().size() + quote.remaining();
        if (previous != null && previous.payload().total() != total)
            throw conflict("COMIC_DRAMA_QUOTE_CHANGED");
        var pins = quote.items().stream().map(item -> {
            var details = item.details();
            return new Pin(details.capabilityId(), details.capabilityVersion(), details.connectionVersion(),
                    switch (item.kind()) {
                        case VIDEO -> Task.Kind.VIDEO_GENERATION.name();
                        case DUBBING -> Task.Kind.AUDIO_GENERATION.name();
                        case KEYFRAME -> Task.Kind.IMAGE_GENERATION.name();
                        default -> throw new IllegalStateException("Unexpected media kind");
                    });
        }).distinct().toList();
        var payload = new Payload(1, total, request.afterToken(), quote.items().stream().anyMatch(Item::mayDuplicate),
                quote.mock(), pins, priced.jobs());
        pages.remember(checkpoint.project(), new Page(key, start, quote.token(), payload));
        return quote;
    }

    Plan plan(Checkpoint checkpoint, ComicDramaWorkspace snapshot, QuoteRequest selection, int start) {
        var readiness = assembly.inspect(snapshot.document(), checkpoint.state().settings());
        if (readiness.problem() != null)
            throw conflict(readiness.problem());
        var missing = readiness.missing();
        var jobs = new ArrayList<Job>();
        var items = new ArrayList<Item>();
        var bindings = new EnumMap<Kind, MediaCapabilityBinding>(Kind.class);
        var settings = checkpoint.state().settings();
        var options = List.<LookPlan>of();
        var trial = selection.trialTake();
        var upcoming = missing;
        if (trial != null) {
            var single = new DramaAssembly.Target(trial.episodeId(), Kind.VIDEO, trial.shotId());
            // A stale shot or a second scope must never fall back to pricing the whole season.
            if (selection.lookSources() != null || selection.afterToken() != null || !missing.contains(single))
                throw ComicDramaValidation.invalid("trialTake");
            upcoming = List.of(single);
        }
        DramaVideoModels.Profile profile = null;
        Set<String> supported = Set.of();
        if (upcoming.stream().anyMatch(target -> target.kind() == Kind.VIDEO)) {
            UUID selected = selection.visualCapabilityId() == null
                    ? settings.videoCapabilityId()
                    : selection.visualCapabilityId();
            var video = capabilities.forDraft(selected, Task.Kind.VIDEO_GENERATION);
            bindings.put(Kind.VIDEO, video);
            profile = DramaVideoModels.profile(capabilities, video, settings.aspectRatio());
            supported = capabilities.inputPolicy(video).supportedVideoInputModes();
            if (profile.limitation() != null)
                throw conflict(switch (profile.limitation()) {
                    case NO_PROMPT -> "DRAMA_VIDEO_PROMPT_REQUIRED";
                    case MULTIPLE_REFERENCES, VIDEO_REQUIRED -> "DRAMA_VIDEO_REFERENCES_REQUIRED";
                    case PARAMETER_REQUIRED -> "DRAMA_VIDEO_PARAMETER_REQUIRED";
                });
            if (settings.originalAudio() && (profile.audio() > 0 ||
                    DramaVideoTake.forModel(video.adapterId(), capabilities.klingProfile(video))
                            .audio() == DramaVideoTake.Audio.UNAVAILABLE))
                throw conflict("DRAMA_DUBBING_REQUIRED");
            if (trial == null && profile.referenceImages() > 0)
                options = portraits.options(checkpoint.owner(), checkpoint.project(), snapshot.document());
        }
        var first = selectedLooks(options, selection.lookSources());
        var requested = first.isEmpty() ? upcoming : List.copyOf(first.keySet());
        int deferredVideos = 0;
        var ready = new ArrayList<DramaAssembly.Target>();
        // Mixed-input models must satisfy each kind separately. An audio reference cannot stand
        // in for the first frame and a look cannot stand in for a spoken reference.
        Set<UUID> pinned = new HashSet<>();
        if (profile != null)
            snapshot.document().episodes().forEach(e -> e.shots().forEach(s -> pinned.addAll(s.referenceVersionIds())));
        var kinds = artifacts.requireVersionKinds(checkpoint.owner(), checkpoint.project(), pinned);
        if (trial != null && profile != null && profile.audio() > 0) {
            var target = upcoming.getFirst();
            var episode = findEpisode(snapshot, target);
            var shot = findShot(episode, target);
            // For a voice-driven take only the first usable spoken line drives the model. Never
            // attach an unrelated dub or a score to what the creator meant as one camera test.
            if (shot.referenceVersionIds().stream().noneMatch(id -> kinds.get(id) == Artifact.Kind.AUDIO)) {
                var voice = episode.scenes().stream().filter(scene -> scene.id().equals(shot.sceneId()))
                        .flatMap(scene -> scene.lines().stream())
                        .filter(line -> !line.text().isBlank()
                                && (shot.lineIds().isEmpty() || shot.lineIds().contains(line.id())))
                        .map(line -> new DramaAssembly.Target(episode.id(), Kind.DUBBING, line.id()))
                        .findFirst().orElse(null);
                if (voice != null && missing.contains(voice))
                    requested = List.of(target, voice);
            }
        }
        var missingSet = new HashSet<>(requested);
        Map<DramaAssembly.Target, String> casting = Boolean.TRUE.equals(selection.autoCast())
                && requested.stream().anyMatch(target -> target.kind() == Kind.DUBBING)
                        ? DramaVoiceCasting.plan(snapshot.document())
                        : Map.of();
        for (var original : requested) {
            var target = original;
            if (target.kind() == Kind.VIDEO) {
                var episode = findEpisode(snapshot, target);
                var shot = findShot(episode, target);
                boolean hasImageReference = !shot.characterLooks().isEmpty()
                        || shot.referenceVersionIds().stream().anyMatch(id -> kinds.get(id) == Artifact.Kind.IMAGE);
                boolean hasAudioReference = shot.referenceVersionIds().stream()
                        .anyMatch(id -> kinds.get(id) == Artifact.Kind.AUDIO);
                // Check speech before pricing any prerequisite. A completely silent scene
                // cannot drive a voice-conditioned model, even after buying a first frame.
                boolean waiting = profile.audio() > 0 && !hasAudioReference && awaitingVoice(episode, shot, missingSet);
                if (profile.audio() > 0 && !hasAudioReference && !waiting
                        && ComicDramaMediaPreparation.referenceVoice(episode, shot) == null)
                    throw conflict("DRAMA_VOICE_REFERENCE_REQUIRED");
                if (needsKeyframe(snapshot, target, supported, profile, hasImageReference)) {
                    // The future video cannot be priced until its exact first frame exists.
                    target = new DramaAssembly.Target(target.episode(), Kind.KEYFRAME, target.id());
                    deferredVideos++;
                } else if (waiting) {
                    deferredVideos++;
                    continue;
                }
            }
            ready.add(target);
        }
        if (start >= ready.size() && start != 0)
            throw conflict("COMIC_DRAMA_QUOTE_CHANGED");
        int end = Math.min(start + BATCH_LIMIT, ready.size());
        for (var target : ready.subList(start, end)) {
            var binding = bindings.computeIfAbsent(target.kind(), kind -> switch (kind) {
                case KEYFRAME ->
                    capabilities.forDraft(selection.keyframeCapabilityId(),
                            Task.Kind.IMAGE_GENERATION);
                case DUBBING -> capabilities.forDraft(selection.audioCapabilityId(), Task.Kind.AUDIO_GENERATION);
                default -> throw new IllegalStateException("Unexpected production media kind");
            });
            var assigned = DramaVoiceCasting.supports(binding.adapterId()) ? casting.get(target) : null;
            var parameters = mapper.createObjectNode();
            if (assigned != null)
                parameters.put("speaker", assigned);
            if (target.kind() == Kind.VIDEO)
                parameters.put(ComicDramaMediaPreparation.ORIGINAL_AUDIO, settings.originalAudio());
            var request = new MediaRequest(snapshot.version(), target.episode(), target.kind(), target.id(),
                    binding.capabilityId(), binding.capabilityVersion(), parameters, null);
            var quoted = operations.quote(checkpoint.owner(), checkpoint.project(), request, snapshot);
            items.add(new Item(target.episode(), target.id(), target.kind(), quoted.details(), quoted.mayDuplicate(),
                    binding.adapterId().startsWith("MOCK_"), assigned));
            var fixed = new MediaRequest(snapshot.version(), target.episode(), target.kind(), target.id(),
                    binding.capabilityId(), binding.capabilityVersion(), request.parameters(), quoted.token());
            jobs.add(new Job(fixed, null, null, null, first.get(target)));
        }
        if (items.isEmpty() && !missing.isEmpty())
            throw conflict("DRAMA_VOICE_REFERENCE_REQUIRED");
        boolean mock = items.stream().anyMatch(Item::mock);
        String digest = Sha256.hex(mapper.writeValueAsString(List.of(checkpoint.project(), checkpoint.version(),
                snapshot.version(), selection, jobs)));
        return new Plan(
                new Quote(digest, List.copyOf(items), ready.size() - end,
                        deferredVideos, mock, start == 0 ? options : List.of()),
                List.copyOf(jobs));
    }

    /** Selecting portraits narrows this approval to the listed existing shots. A stale or invented
     * selection must never silently authorize the rest of the batch. */
    private static Map<DramaAssembly.Target, LookPlan> selectedLooks(List<LookPlan> options, List<ShotTarget> sources) {
        if (sources == null)
            return Map.of();
        if (sources.isEmpty() || sources.size() > DramaVisualCasting.MAX_SELECTIONS)
            throw conflict("COMIC_DRAMA_QUOTE_CHANGED");
        var selected = new LinkedHashMap<DramaAssembly.Target, LookPlan>();
        for (var option : options) {
            var source = option.source();
            if (sources.contains(source))
                selected.put(new DramaAssembly.Target(source.episodeId(), Kind.KEYFRAME, source.shotId()), option);
        }
        if (selected.size() != sources.size())
            throw conflict("COMIC_DRAMA_QUOTE_CHANGED");
        return selected;
    }

    /** One lightweight projection when the studio opens, then only completed pages. The
     * active page continues to arrive on the small regular production progress response. */
    DramaProduction.MediaIndex mediaIndex(Checkpoint checkpoint, long runVersion, Integer settledFrom) {
        var state = checkpoint.state();
        if (state.stage() != Stage.MEDIA || state.runVersion() != runVersion || state.jobs().isEmpty()
                || state.total() <= state.jobs().size())
            throw conflict("COMIC_DRAMA_PRODUCTION_CONFLICT");
        int offset = state.offset();
        if (settledFrom != null && (settledFrom < 0 || settledFrom > offset || settledFrom % BATCH_LIMIT != 0))
            throw ComicDramaValidation.invalid("settledFrom");
        var all = new ArrayList<>(pages.approvedRange(checkpoint.project(), settledFrom == null ? 0 : settledFrom,
                settledFrom == null ? state.total() : offset));
        if (settledFrom == null) {
            for (int i = 0; i < state.jobs().size(); i++)
                all.set(offset + i, state.jobs().get(i));
        }
        return new DramaProduction.MediaIndex(runVersion, offset,
                all.stream().map(DramaProduction.MediaProgress::from).toList());
    }

    State nextPage(Checkpoint checkpoint, State current) {
        int next = current.offset() + current.jobs().size();
        if (next == current.total())
            return null;
        pages.settle(checkpoint.project(), current.offset(), current.jobs());
        var following = pages.current(checkpoint.project(), next);
        if (following.payload().total() != current.total())
            throw conflict("COMIC_DRAMA_QUOTE_CHANGED");
        return current.batch(following.payload().jobs(), next, current.total());
    }

    List<Job> receipts(Checkpoint checkpoint, State current) {
        if (current.offset() == 0)
            return current.jobs();
        var all = new ArrayList<>(pages.receiptsBefore(checkpoint.project(), current.offset()));
        all.addAll(current.jobs());
        return List.copyOf(all);
    }

    void retire(Checkpoint checkpoint) {
        pages.retire(checkpoint.project());
    }

    Document adopt(Checkpoint checkpoint, Document snapshot, List<Job> batch) {
        var document = portraits.apply(checkpoint.owner(), checkpoint.project(),
                assembly.adopt(snapshot, batch, checkpoint.state().settings().originalAudio()),
                batch);
        if (checkpoint.state().initialMusicVersionId() != null
                && batch.stream().anyMatch(job -> job.resultVersionId() != null))
            return assembly.score(document, checkpoint.state().initialMusicVersionId());
        return document;
    }

    private static ComicDramaWorkspace.Episode findEpisode(ComicDramaWorkspace snapshot, DramaAssembly.Target target) {
        return snapshot.document().episodes().stream().filter(ep -> ep.id().equals(target.episode()))
                .findFirst().orElseThrow();
    }

    private static ComicDramaWorkspace.Shot findShot(ComicDramaWorkspace.Episode episode, DramaAssembly.Target target) {
        return episode.shots().stream().filter(item -> item.id().equals(target.id())).findFirst().orElseThrow();
    }

    private static boolean awaitingVoice(ComicDramaWorkspace.Episode episode, ComicDramaWorkspace.Shot shot,
            Set<DramaAssembly.Target> missing) {
        return episode.scenes().stream().filter(scene -> scene.id().equals(shot.sceneId()))
                .flatMap(scene -> scene.lines().stream())
                .filter(line -> shot.lineIds().isEmpty() || shot.lineIds().contains(line.id()))
                .anyMatch(line -> missing.contains(new DramaAssembly.Target(episode.id(), Kind.DUBBING, line.id())));
    }

    private boolean needsKeyframe(ComicDramaWorkspace snapshot, DramaAssembly.Target target, Set<String> modes,
            DramaVideoModels.Profile profile, boolean hasImageReference) {
        var episode = findEpisode(snapshot, target);
        var shot = findShot(episode, target);
        boolean supplied = !shot.referenceVersionIds().isEmpty() || !shot.characterLooks().isEmpty();
        boolean hasImage = shot.imageVersionId() != null;
        boolean currentImage = hasImage
                && ComicDramaAppearance.matches(shot, episode, ComicDramaAppearance.direction(snapshot.document()),
                        ComicDramaWorkspace.VisualKind.IMAGE, mapper);
        if (profile.images() > 0 && !hasImageReference && !currentImage)
            return true;
        return needsKeyframe(modes, supplied, hasImage, currentImage);
    }

    static boolean needsKeyframe(Set<String> modes, boolean references, boolean hasImage, boolean currentImage) {
        boolean acceptsFrame = modes.contains(VideoInputMode.START_END.name());
        boolean acceptsReferences = modes.contains(VideoInputMode.GENERAL_REFERENCE.name());
        if (currentImage || !acceptsFrame && !acceptsReferences)
            return false;
        if (hasImage)
            return true;
        if (references && acceptsReferences)
            return false;
        return references || !modes.contains(VideoInputMode.TEXT.name());
    }

    record Pass(State state, boolean drained, String problem) {
    }

    /** Once a failure is known we drain only submitted jobs and preserve their successful outputs for the next quote. */
    Pass reconcile(Checkpoint checkpoint) {
        return reconcile(checkpoint, true);
    }

    /**
     * Starting a new step after editing a paused production retires the old approval. Read its existing
     * receipts without admitting any new tasks, and only carry over results whose inputs are unchanged.
     */
    Document recover(Checkpoint checkpoint, Document approved, Document latest) {
        var pass = reconcile(checkpoint, false);
        if (!pass.drained())
            throw conflict("COMIC_DRAMA_MEDIA_ACTIVE");
        // A changed script retires the old propagation plan. Reuse a matching portrait as its
        // original shot only, never pin it to a different set of appearances after a pause.
        var completed = receipts(checkpoint, pass.state());
        if (approved.equals(latest))
            return adopt(checkpoint, latest, completed);
        return assembly.adopt(latest, completed.stream()
                .filter(job -> job.resultVersionId() != null && assembly.sameInput(job.request(), approved, latest))
                .toList(), checkpoint.state().settings().originalAudio());
    }

    private Pass reconcile(Checkpoint checkpoint, boolean admit) {
        var jobs = new ArrayList<>(checkpoint.state().jobs());
        int active = 0;
        String failure = checkpoint.state().problem();
        for (int index = 0; index < jobs.size(); index++) {
            var job = jobs.get(index);
            if (job.operationId() == null)
                continue;
            if (!job.finished()) {
                var op = operations.get(checkpoint.owner(), checkpoint.project(), job.operationId());
                if (active(op.status())) {
                    active++;
                    continue;
                }
                var version = op.status() == Task.Status.SUCCEEDED
                        ? op.results().stream()
                                .filter(result -> !result.late()).findFirst()
                                .map(ComicDramaTaskResults.Result::versionId)
                                .orElse(null)
                        : null;
                job = new Job(job.request(), op.id(), version, version == null ? problem(op.status()) : null,
                        job.look());
                jobs.set(index, job);
            }
            if (job.failure() != null && (failure == null || job.failure().equals("TASK_UNKNOWN")))
                failure = job.failure();
        }
        if (admit && failure == null && active < IN_FLIGHT_LIMIT) {
            // A single admission per transaction limits lock time. Receipt and cursor commit atomically.
            for (int index = 0; index < jobs.size(); index++) {
                var job = jobs.get(index);
                if (job.operationId() == null) {
                    var op = operations.generate(checkpoint.owner(), checkpoint.project(), UUID.randomUUID(),
                            job.request());
                    jobs.set(index, new Job(job.request(), op.id(), null, null, job.look()));
                    active++;
                    break;
                }
            }
        }
        return new Pass(checkpoint.state().batch(jobs), active == 0, failure);
    }

    static boolean active(Task.Status status) {
        return switch (status) {
            case READY, RUNNING, SUBMITTING, WAITING_PROVIDER -> true;
            default -> false;
        };
    }

    static String problem(Task.Status status) {
        return status == Task.Status.SUCCEEDED ? "RESULT_MISSING" : "TASK_" + status.name();
    }
}
