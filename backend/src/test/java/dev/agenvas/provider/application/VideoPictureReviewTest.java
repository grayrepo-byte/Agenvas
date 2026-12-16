package dev.agenvas.provider.application;

import static org.assertj.core.api.Assertions.assertThat;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Arrays;
import java.util.function.IntUnaryOperator;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

class VideoPictureReviewTest {
    @TempDir
    Path dir;

    private VideoPictureReview.Check inspect(int duration, IntUnaryOperator luminance) throws Exception {
        int samples = Math.ceilDiv(duration, 200);
        var pixels = new byte[samples * VideoPictureReview.PIXELS];
        for (int i = 0; i < samples; i++)
            Arrays.fill(pixels, i * VideoPictureReview.PIXELS, (i + 1) * VideoPictureReview.PIXELS,
                    (byte) luminance.applyAsInt(i));
        return VideoPictureReview.inspect(Files.write(dir.resolve("film.gray"), pixels), duration * 30 / 1000,
                duration);
    }

    @Test
    void blackoutsOutrankHoldsAndIdentifyTheLongestContinuousRange() throws Exception {
        var impact = inspect(7000, n -> n < 7 || n >= 25 ? 0 : 80);
        assertThat(impact).isEqualTo(new VideoPictureReview.Check(VideoPictureReview.Status.BLACK, 5000, 7000));
        var held = inspect(4900, n -> n < 12 ? 50 + n : 135);
        assertThat(held).isEqualTo(new VideoPictureReview.Check(VideoPictureReview.Status.STATIC, 2400, 4900));
    }

    @Test
    void shortBlackTransitionsAndGentleGradualMovementDoNotTriggerAWarning() throws Exception {
        assertThat(inspect(5000, n -> n < 5 ? 0 : 40 + n / 4).status()).isEqualTo(VideoPictureReview.Status.CLEAR);
        assertThat(inspect(2300, n -> 90).status()).isEqualTo(VideoPictureReview.Status.CLEAR);
        assertThat(VideoPictureReview.inspect(Files.write(dir.resolve("partial.gray"), new byte[100]), 90, 3000))
                .isNull();
    }
}
