package dev.agenvas.comicdrama.application;

import static dev.agenvas.comicdrama.application.ComicDramaOperations.conflict;

import dev.agenvas.artifact.application.ArtifactService;
import dev.agenvas.asset.application.AssetService;
import dev.agenvas.asset.domain.Asset;
import dev.agenvas.comicdrama.application.ComicDramaOperations.Export;
import dev.agenvas.comicdrama.application.DramaProduction.Status;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Clip;
import dev.agenvas.task.domain.Task;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Locale;
import java.util.UUID;
import org.springframework.stereotype.Service;
import tools.jackson.databind.JsonNode;

/** Resolve only final cuts of the selected revision. Never pass a client-supplied file or an
 * arbitrary resource to the concatenation process. No database transaction spans a download. */
@Service
public class DramaMasterService {
    static final int FPS = 30;
    private final DramaProductionService production;
    private final ComicDramaService workbenches;
    private final DramaAssembly assembly;
    private final ComicDramaOperations operations;
    private final ArtifactService artifacts;
    private final AssetService assets;
    private final DramaMasterMuxer muxer;

    DramaMasterService(DramaProductionService production, ComicDramaService workbenches, DramaAssembly assembly,
            ComicDramaOperations operations, ArtifactService artifacts, AssetService assets, DramaMasterMuxer muxer) {
        this.production = production;
        this.workbenches = workbenches;
        this.assembly = assembly;
        this.operations = operations;
        this.artifacts = artifacts;
        this.assets = assets;
        this.muxer = muxer;
    }

    public record Request(UUID owner, UUID project, long expectedVersion, long expectedProductionVersion) {
    }
    public record Chapter(UUID episodeId, String title, int startMs, int durationMs, int captionCount,
            Integer pictureAlerts) {
    }
    public enum MovieStatus {
        READY, BUSY, INSUFFICIENT_SPACE, STORAGE_UNAVAILABLE
    }

    public record Manifest(List<Chapter> chapters, int durationMs, long sourceBytes, int captionCount,
            MovieStatus movieStatus) {
    }
    @FunctionalInterface
    public interface Receiver {
        void send(Path path, long byteSize) throws IOException;
    }

    record Cue(int startMs, int endMs, String text) {
    }
    record Reel(UUID episode, String title, Path path, long bytes, int frames, List<Cue> cues, Integer pictureAlerts) {
        Reel(UUID episode, String title, Path path, long bytes, int frames, List<Cue> cues) {
            this(episode, title, path, bytes, frames, cues, null);
        }
    }

    /** Accumulate frames, not truncated episode milliseconds. The same clock drives chapter
     * markers, the join and the external subtitle file, even for a multi-hour series. */
    static int milliseconds(int frames) {
        return Math.toIntExact(frames * 1000L / FPS);
    }

    public Manifest manifest(Request request) {
        var chapters = new ArrayList<Chapter>();
        int frames = 0;
        int captions = 0;
        long bytes = 0;
        for (var reel : resolve(request)) {
            int start = milliseconds(frames);
            frames = Math.addExact(frames, reel.frames());
            chapters.add(
                    new Chapter(reel.episode(), reel.title(), start, milliseconds(frames) - start, reel.cues().size(),
                            reel.pictureAlerts()));
            bytes = Math.addExact(bytes, reel.bytes());
            captions += reel.cues().size();
        }
        return new Manifest(List.copyOf(chapters), milliseconds(frames), bytes, captions, muxer.availability(bytes));
    }

    public void movie(Request request, Receiver receiver) throws IOException {
        var reels = resolve(request);
        muxer.join(reels, (path, bytes) -> {
            checkVersion(request);
            if (workbenches.get(request.owner(), request.project()).version() != request.expectedVersion())
                throw conflict("DRAMA_MASTER_CHANGED");
            receiver.send(path, bytes);
        });
    }

    public byte[] subtitles(Request request) {
        return srt(resolve(request)).getBytes(StandardCharsets.UTF_8);
    }

    static String srt(List<Reel> reels) {
        var result = new StringBuilder();
        int frames = 0;
        int n = 0;
        for (var reel : reels) {
            int offset = milliseconds(frames);
            for (var cue : reel.cues()) {
                result.append(++n).append('\n').append(time(offset + cue.startMs())).append(" --> ")
                        .append(time(offset + cue.endMs())).append('\n')
                        .append(cue.text().replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;"))
                        .append("\n\n");
            }
            frames = Math.addExact(frames, reel.frames());
        }
        return result.toString();
    }

    private static String time(int ms) {
        return String.format(Locale.ROOT, "%02d:%02d:%02d,%03d", ms / 3_600_000,
                ms / 60_000 % 60, ms / 1000 % 60, ms % 1000);
    }

    private DramaProduction.View checkVersion(Request request) {
        var state = production.view(request.owner(), request.project());
        if (state.version() != request.expectedProductionVersion() || state.status() != Status.COMPLETED
                || state.basisVersion() != request.expectedVersion())
            throw conflict("DRAMA_MASTER_CHANGED");
        return state;
    }

    private List<Reel> resolve(Request request) {
        var owner = request.owner();
        var project = request.project();
        var state = checkVersion(request);
        var snapshot = workbenches.get(owner, project);
        if (snapshot.version() != request.expectedVersion() || snapshot.document().episodes().isEmpty())
            throw conflict("DRAMA_MASTER_CHANGED");
        var reels = new ArrayList<Reel>();
        var settings = state.settings();
        for (var episode : snapshot.document().episodes()) {
            var desired = new Export(snapshot.version(), episode.id(),
                    assembly.composition(snapshot.document(), episode, settings), settings.burnCaptions());
            var receipt = operations.reusableExport(owner, project, snapshot, desired)
                    .filter(op -> op.status() == Task.Status.SUCCEEDED)
                    .orElseThrow(() -> conflict("DRAMA_MASTER_CHANGED"));
            var content = artifacts.requireVersionById(owner, project, receipt.resultVersionId()).content();
            var timeline = content.at("/parameters/videoComposition");
            int frames = episode.edit().clips().stream().mapToInt(Clip::frames).sum();
            if (!receipt.resultAssetId().toString().equals(content.path("assetId").asText())
                    || !receipt.taskId().toString().equals(content.path("sourceTaskId").asText())
                    || !timeline.isObject() || frames < 1 || timeline.path("frameRate").asInt(-1) != FPS
                    || timeline.path("durationMs").asInt(-1) != milliseconds(frames))
                throw conflict("DRAMA_MASTER_CHANGED");
            var file = assets.get(owner, project, receipt.resultAssetId());
            var asset = file.asset();
            if (asset.mediaKind() != Asset.MediaKind.VIDEO || !"video/mp4".equals(asset.contentType())
                    || asset.durationMs() == null || Math.abs(asset.durationMs() - milliseconds(frames)) > 80)
                throw conflict("DRAMA_MASTER_CHANGED");
            reels.add(new Reel(episode.id(), episode.title(), file.path(), asset.byteSize(), frames,
                    cues(timeline.path("subtitles"), milliseconds(frames)),
                    pictureAlerts(timeline.path("shots"), episode.edit().clips())));
        }
        checkVersion(request);
        return List.copyOf(reels);
    }

    /** Never claim that a missing check passed or borrow a flag from a different edit. */
    static Integer pictureAlerts(JsonNode shots, List<Clip> clips) {
        if (!shots.isArray() || clips.isEmpty() || shots.size() != clips.size())
            return null;
        int count = 0;
        for (int index = 0; index < clips.size(); index++) {
            var shot = shots.get(index);
            if (!clips.get(index).versionId().toString().equals(shot.path("videoVersionId").asText()))
                return null;
            var check = shot.path("pictureReview");
            switch (check.path("status").asText("")) {
                case "BLACK", "STATIC" -> {
                    int start = check.path("startMs").asInt(-1), end = check.path("endMs").asInt(-1);
                    if (start < 0 || end <= start || end > shot.path("durationMs").asInt(-1))
                        return null;
                    count++;
                }
                case "CLEAR" -> {
                }
                default -> {
                    return null;
                }
            }
        }
        return count;
    }

    private static List<Cue> cues(JsonNode subtitles, int duration) {
        if (subtitles.isMissingNode())
            return List.of();
        if (!subtitles.isArray())
            throw conflict("DRAMA_MASTER_CHANGED");
        var result = new ArrayList<Cue>();
        for (var item : subtitles) {
            int start = item.path("startMs").asInt(-1);
            int end = item.path("endMs").asInt(-1);
            String text = item.path("text").asText("");
            if (start < 0 || end <= start || end > duration || text.isBlank())
                throw conflict("DRAMA_MASTER_CHANGED");
            result.add(new Cue(start, end, text));
        }
        result.sort(Comparator.comparingInt(Cue::startMs).thenComparingInt(Cue::endMs));
        return List.copyOf(result);
    }
}
