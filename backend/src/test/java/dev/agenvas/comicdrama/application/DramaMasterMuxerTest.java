package dev.agenvas.comicdrama.application;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import dev.agenvas.asset.application.MediaToolsProperties;
import dev.agenvas.asset.infrastructure.MediaToolRunner;
import dev.agenvas.comicdrama.application.DramaMasterService.Cue;
import dev.agenvas.comicdrama.application.DramaMasterService.Reel;
import dev.agenvas.comicdrama.application.DramaMasterService.MovieStatus;
import dev.agenvas.provider.application.VideoCompositionLimits;
import dev.agenvas.shared.error.ApiProblemException;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicReference;
import java.util.stream.IntStream;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import tools.jackson.databind.ObjectMapper;

class DramaMasterMuxerTest {
    private final ObjectMapper mapper = new ObjectMapper();
    private final MediaToolRunner tools = new MediaToolRunner(new MediaToolsProperties(null, null, null));
    private DramaMasterMuxer muxer(Path scratch) {
        return new DramaMasterMuxer(tools, mapper,
                new VideoCompositionLimits(null, null, null, null, null, null, null, null, null, null, scratch));
    }

    @Test
    void twoHourMovieKeepsAllChaptersFramesAndAudioAndCanSeekToTheLastSecond(@TempDir Path dir) throws IOException {
        var scratch = dir.resolve("private composition disk");
        var muxer = muxer(scratch);
        var source = dir.resolve("one episode's film.mp4");
        // Low resolution keeps this a small, offline muxing test. 60 real packet sequences,
        // each two minutes long, with a moving H.264 test signal and continuous audio.
        tools.ffmpeg(List.of("-nostdin", "-loglevel", "error", "-f", "lavfi", "-i", "testsrc2=s=96x54:r=30",
                "-f", "lavfi", "-i", "sine=frequency=330:sample_rate=48000", "-t", "120", "-threads", "2",
                "-c:v", "libx264", "-crf", "39", "-preset", "veryfast", "-g", "60", "-c:a", "aac", "-b:a", "32k",
                "-movflags", "+faststart", "-y", source.toString()));
        long bytes = Files.size(source);
        var reels = IntStream.range(0, 60)
                .mapToObj(index -> new Reel(UUID.randomUUID(), "Épisode #" + (index + 1) + " ; =\n [CHAPTER]",
                        source, bytes, 3600, List.of(new Cue(118_100, 119_990, "Return <home> & rest"))))
                .toList();
        assertThat(muxer.availability(bytes * 60)).isEqualTo(MovieStatus.READY);
        assertThat(muxer.availability(Long.MAX_VALUE)).isEqualTo(MovieStatus.INSUFFICIENT_SPACE);
        assertThat(muxer(source).availability(bytes)).isEqualTo(MovieStatus.STORAGE_UNAVAILABLE);
        assertThat(scratch).doesNotExist();
        var output = new AtomicReference<Path>();
        muxer.join(reels, (file, size) -> {
            assertThat(muxer.availability(bytes)).isEqualTo(MovieStatus.BUSY);
            output.set(file);
            assertThat(file.getParent().getParent()).isEqualTo(scratch);
            assertThat(size).isGreaterThan(50 * bytes);
            var report = mapper.readTree(tools.ffprobe(List.of("-v", "error", "-show_entries",
                    "stream=codec_type,codec_name,nb_frames,duration:chapter=start_time,end_time:chapter_tags=title",
                    "-of", "json", file.toString())));
            assertThat(report.at("/streams/0/nb_frames").asInt()).isEqualTo(216_000);
            assertThat(report.at("/streams/1/duration").asDouble()).isBetween(7199.95, 7200.05);
            assertThat(report.at("/chapters/59/start_time").asDouble()).isEqualTo(7080);
            assertThat(report.at("/chapters/59/tags/title").asText()).isEqualTo("Épisode #60 ; =  [CHAPTER]");
            var frame = dir.resolve("end.png");
            tools.ffmpeg(List.of("-nostdin", "-loglevel", "error", "-ss", "7199.60", "-i", file.toString(),
                    "-frames:v", "1", "-y", frame.toString()));
            assertThat(Files.size(frame)).isPositive();
            assertThatThrownBy(() -> muxer.join(reels, (path, length) -> {
            }))
                    .isInstanceOfSatisfying(ApiProblemException.class,
                            error -> assertThat(error.code()).isEqualTo("DRAMA_MASTER_BUSY"));
        });
        assertThat(muxer.availability(bytes * 60)).isEqualTo(MovieStatus.READY);
        assertThat(output.get().getParent()).doesNotExist();
        assertThat(source).isRegularFile();
        assertThat(DramaMasterService.srt(reels)).endsWith(
                "60\n01:59:58,100 --> 01:59:59,990\nReturn &lt;home&gt; &amp; rest\n\n");
    }

    @Test
    void cumulativeFramesPreserveFractionalBoundariesAndAnInvalidSourceCannotBeStreamed(@TempDir Path dir) {
        var muxer = muxer(dir);
        var reel = new Reel(UUID.randomUUID(), "Cut", dir.resolve("missing.mp4"), 50, 31,
                List.of(new Cue(0, 1000, "Sound")));
        assertThat(DramaMasterService.srt(List.of(reel, reel, reel, reel)))
                .contains("4\n00:00:03,100 --> 00:00:04,100");
        assertThatThrownBy(() -> muxer.join(List.of(reel), (file, length) -> {
            throw new AssertionError("Unverified source");
        })).isInstanceOfSatisfying(ApiProblemException.class,
                error -> assertThat(error.code()).isEqualTo("DRAMA_MASTER_UNAVAILABLE"));
    }
}
