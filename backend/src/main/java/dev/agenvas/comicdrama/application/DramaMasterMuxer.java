package dev.agenvas.comicdrama.application;

import static dev.agenvas.comicdrama.application.DramaMasterService.FPS;

import dev.agenvas.asset.infrastructure.MediaToolRunner;
import dev.agenvas.asset.infrastructure.MediaToolRunner.MediaToolException;
import dev.agenvas.comicdrama.application.DramaMasterService.Receiver;
import dev.agenvas.comicdrama.application.DramaMasterService.MovieStatus;
import dev.agenvas.comicdrama.application.DramaMasterService.Reel;
import dev.agenvas.provider.application.VideoCompositionLimits;
import dev.agenvas.shared.error.ApiProblemException;
import dev.agenvas.shared.i18n.ApiMessage;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.Semaphore;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

/** Join normalized local H.264/AAC episode exports by packet copy. A seekable MP4 with
 * chapter markers needs a finalized sample table. Keep only the temporary result on disk. */
@Component
final class DramaMasterMuxer {
    private static final Duration TIMEOUT = Duration.ofMinutes(25);
    private static final String MOVIE = "master.mp4";
    private static final String LIST = "episodes.ffconcat";
    private static final String CHAPTERS = "chapters.ffmetadata";
    private final Semaphore permit = new Semaphore(1);
    private final MediaToolRunner tools;
    private final ObjectMapper mapper;
    private final VideoCompositionLimits limits;

    DramaMasterMuxer(MediaToolRunner tools, ObjectMapper mapper, VideoCompositionLimits limits) {
        this.limits = limits;
        this.tools = tools;
        this.mapper = mapper;
    }

    /** The browser can still fetch captions and episode files when joining is unavailable.
     * Do not expose the storage path or report the host's remaining disk capacity. */
    MovieStatus availability(long bytes) {
        if (permit.availablePermits() == 0)
            return MovieStatus.BUSY;
        try {
            var root = limits.scratchRoot();
            while (root != null && !Files.exists(root))
                root = root.getParent();
            if (root == null || !Files.isDirectory(root) || !Files.isWritable(root))
                return MovieStatus.STORAGE_UNAVAILABLE;
            return enoughSpace(root, bytes) ? MovieStatus.READY : MovieStatus.INSUFFICIENT_SPACE;
        } catch (IOException | SecurityException unavailable) {
            return MovieStatus.STORAGE_UNAVAILABLE;
        }
    }

    private boolean enoughSpace(Path root, long bytes) throws IOException {
        long available = Files.getFileStore(root).getUsableSpace();
        return bytes > 0 && available - limits.minFreeBytes() - bytes / 20 >= bytes;
    }

    void join(List<Reel> reels, Receiver receiver) throws IOException {
        if (!permit.tryAcquire())
            throw new ApiProblemException(HttpStatus.TOO_MANY_REQUESTS, "DRAMA_MASTER_BUSY",
                    ApiMessage.of("api.comic-drama.master-title"), ApiMessage.of("api.comic-drama.master-busy"), true);
        Path scratch = null;
        try {
            Path movie;
            long size;
            try {
                // The default JVM scratch directory in our containers is a 256 MiB tmpfs. A
                // feature-length movie must use the same disk-backed volume as episode renders.
                Path root = Files.createDirectories(limits.scratchRoot());
                scratch = Files.createTempDirectory(root, "agenvas-episodes-").toAbsolutePath().normalize();
                movie = render(reels, scratch);
                size = Files.size(movie);
            } catch (IOException | MediaToolException failure) {
                throw unavailable();
            }
            receiver.send(movie, size);
        } finally {
            if (scratch != null) {
                for (var file : List.of(MOVIE, CHAPTERS, LIST, ""))
                    try {
                        Files.deleteIfExists(scratch.resolve(file));
                    } catch (IOException ignored) {
                        // The private scratch directory is never a public or reusable asset.
                    }
            }
            permit.release();
        }
    }

    private Path render(List<Reel> reels, Path scratch) throws IOException {
        long bytes = reels.stream().mapToLong(Reel::bytes).sum();
        if (reels.isEmpty() || !enoughSpace(scratch, bytes))
            throw unavailable();
        var files = new StringBuilder("ffconcat version 1.0\n");
        var metadata = new StringBuilder(";FFMETADATA1\n");
        int frames = 0;
        for (var reel : reels) {
            int end = Math.addExact(frames, reel.frames());
            // Only paths resolved by AssetService, never names or URLs supplied by the browser.
            String path = reel.path().toAbsolutePath().normalize().toString();
            if (path.indexOf('\n') >= 0 || path.indexOf('\r') >= 0 || !Files.isRegularFile(reel.path())
                    || Files.size(reel.path()) != reel.bytes())
                throw unavailable();
            files.append("file 'file:").append(path.replace("'", "'\\''")).append("'\n");
            long us = end * 1_000_000L / FPS - frames * 1_000_000L / FPS;
            files.append("duration ").append(String.format(Locale.ROOT, "%d.%06d", us / 1_000_000L, us % 1_000_000L))
                    .append('\n');
            metadata.append("[CHAPTER]\nTIMEBASE=1/").append(FPS).append("\nSTART=").append(frames)
                    .append("\nEND=").append(end).append("\ntitle=").append(escape(reel.title())).append('\n');
            frames = end;
        }
        Files.writeString(scratch.resolve(LIST), files);
        Files.writeString(scratch.resolve(CHAPTERS), metadata);
        tools.ffmpegExport(List.of("-nostdin", "-hide_banner", "-loglevel", "error", "-protocol_whitelist", "file",
                "-f", "concat", "-safe", "0", "-i", LIST, "-protocol_whitelist", "file", "-f", "ffmetadata", "-i",
                CHAPTERS,
                "-map", "0:v:0", "-map", "0:a:0", "-map_metadata", "1", "-map_chapters", "1", "-c:v", "copy", "-c:a",
                "copy",
                "-video_track_timescale", "30000", "-movflags", "+faststart", "-n", MOVIE),
                scratch, TIMEOUT, () -> false, () -> {
                });
        String report = tools.ffprobeExport(List.of("-v", "error", "-protocol_whitelist", "file", "-show_entries",
                "stream=codec_type,codec_name,nb_frames,duration:chapter=start_time,end_time", "-of", "json", MOVIE),
                scratch, Duration.ofSeconds(45), () -> false, () -> {
                });
        var probe = mapper.readTree(report);
        var video = track(probe, "video");
        var audio = track(probe, "audio");
        double length = frames / (double) FPS;
        if (!"h264".equals(video.path("codec_name").asText()) || !"aac".equals(audio.path("codec_name").asText())
                || video.path("nb_frames").asInt(-1) != frames || probe.path("chapters").size() != reels.size()
                || Math.abs(video.path("duration").asDouble(-1) - length) > .050
                || Math.abs(audio.path("duration").asDouble(-1) - length) > .120)
            throw unavailable();
        return scratch.resolve(MOVIE);
    }

    private static JsonNode track(JsonNode probe, String type) {
        return probe.path("streams").valueStream().filter(node -> type.equals(node.path("codec_type").asText()))
                .findFirst().orElseThrow(DramaMasterMuxer::unavailable);
    }

    private static String escape(String title) {
        return title.replace('\r', ' ').replace('\n', ' ').replace("\\", "\\\\").replace(";", "\\;")
                .replace("#", "\\#").replace("=", "\\=");
    }

    private static ApiProblemException unavailable() {
        return new ApiProblemException(HttpStatus.SERVICE_UNAVAILABLE, "DRAMA_MASTER_UNAVAILABLE",
                ApiMessage.of("api.comic-drama.master-title"), ApiMessage.of("api.comic-drama.master-unavailable"),
                true);
    }
}
