package dev.agenvas.provider.application;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;

/**
 * Flag possible blackouts and held images on the edited clock, before subtitles obscure them.
 * Only a small luminance sample is compared. An intentional hold is a valid creative decision:
 * a flag never fails delivery or authorizes regeneration. No pixels are retained in the receipt.
 */
final class VideoPictureReview {
    private static final int STEP = 6;
    private static final int PERIOD_MS = 1000 * STEP / VideoCompositionPlanner.FPS;
    private static final int WIDTH = 48;
    private static final int HEIGHT = 28;
    static final int PIXELS = WIDTH * HEIGHT;

    enum Status {
        CLEAR, BLACK, STATIC
    }

    record Check(Status status, int startMs, int endMs) {
        int length() {
            return endMs - startMs;
        }
    }

    private VideoPictureReview() {
    }

    /** Split the normalized stream to avoid opening a second decoder. The bounded MP4 output
     * must stay last so the normal scratch and output file limits still apply. */
    static void map(List<String> args, String filters, Path sample) {
        String graph = "[0:v:0]" + filters + ",split=2[scene][sample];[sample]framestep=" + STEP + ",scale="
                + WIDTH + ":" + HEIGHT + ":flags=area:out_range=full,format=gray[review]";
        args.addAll(List.of("-filter_complex", graph, "-map", "[review]", "-an", "-fps_mode", "passthrough",
                "-c:v", "rawvideo", "-threads", "1", "-f", "rawvideo", "-y", sample.toString(),
                "-map", "[scene]", "-an"));
    }

    static Check inspect(Path samples, int frames, int durationMs) throws IOException {
        int count = Math.ceilDiv(frames, STEP);
        // An incomplete probe must never be reported as all clear.
        if (count <= 0 || Files.size(samples) != (long) count * PIXELS)
            return null;
        Check black = new Check(Status.CLEAR, 0, 0);
        Check still = black;
        int darkStart = 0, anchorStart = 0;
        var anchor = new byte[PIXELS];
        var frame = new byte[PIXELS];
        try (var input = Files.newInputStream(samples)) {
            for (int n = 0; n < count; n++) {
                if (input.readNBytes(frame, 0, PIXELS) != PIXELS)
                    return null;
                int start = n * PERIOD_MS;
                int end = Math.min(durationMs, start + PERIOD_MS);
                int delta = 0, changed = 0, lit = 0;
                for (int px = 0; px < PIXELS; px++) {
                    int level = Byte.toUnsignedInt(frame[px]);
                    if (level > 7)
                        lit++;
                    int difference = Math.abs(level - Byte.toUnsignedInt(anchor[px]));
                    if (difference >= 8)
                        changed++;
                    delta += difference;
                }
                if (lit > PIXELS / 200)
                    darkStart = end;
                else if (end - darkStart >= 1200 && end - darkStart > black.length())
                    black = new Check(Status.BLACK, darkStart, end);

                // Compare to the beginning of the hold, not just the previous sample. A gentle
                // push-in can be almost identical on consecutive frames but visibly change over time.
                if (n == 0 || changed > 2 || delta > PIXELS / 2) {
                    System.arraycopy(frame, 0, anchor, 0, PIXELS);
                    anchorStart = start;
                } else if (end - anchorStart >= 2400 && end - anchorStart > still.length()) {
                    still = new Check(Status.STATIC, anchorStart, end);
                }
            }
        }
        return black.status() == Status.BLACK ? black : still;
    }
}
