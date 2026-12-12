package dev.agenvas.comicdrama.application;

import java.awt.BasicStroke;
import java.awt.Color;
import java.awt.GradientPaint;
import java.awt.Graphics2D;
import java.awt.RenderingHints;
import java.awt.geom.Path2D;
import java.awt.image.BufferedImage;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.charset.StandardCharsets;
import javax.imageio.ImageIO;

/** Original procedural stills and nonverbal tones for offline product walkthroughs. */
final class ComicDramaSampleMedia {
    private static final int WIDTH = 360;
    private static final int HEIGHT = 640;
    private static final int SAMPLE_RATE = 16_000;
    private static final int[] HORIZONS = {260, 243, 285, 306, 220, 285};
    private static final int[] LANTERNS = {75, 249, 166, 278, 105, 202};
    private static final Color GOLD = new Color(255, 177, 93);
    private static final Color LIGHT = new Color(255, 229, 157);

    private ComicDramaSampleMedia() {
    }

    static InputStream still(int index) {
        var image = new BufferedImage(WIDTH, HEIGHT, BufferedImage.TYPE_INT_RGB);
        var painter = image.createGraphics();
        try {
            painter.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON);
            int horizon = HORIZONS[index];
            int lantern = LANTERNS[index];
            painter.setPaint(new GradientPaint(0, 20, new Color(16 + index * 4, 23, 55 + index * 5), 320, 515,
                    new Color(104, 57 + index * 3, 92)));
            painter.fillRect(0, 0, WIDTH, HEIGHT);
            town(painter, horizon, index);
            pavement(painter, horizon, lantern, index);
            light(painter, horizon, lantern);
            painter.setColor(new Color(234, 184, 132, 155));
            painter.setStroke(new BasicStroke(1.5f));
            painter.drawRoundRect(16, 16, WIDTH - 32, HEIGHT - 32, 6, 6);
        } finally {
            painter.dispose();
        }
        try (var bytes = new ByteArrayOutputStream()) {
            if (!ImageIO.write(image, "PNG", bytes))
                throw new IllegalStateException("PNG encoder unavailable");
            return new ByteArrayInputStream(bytes.toByteArray());
        } catch (IOException failure) {
            throw new IllegalStateException("Unable to create sample image", failure);
        }
    }

    private static void town(Graphics2D painter, int horizon, int index) {
        for (int building = 0; building < 9; building++) {
            int x = 40 * building;
            int y = horizon - 45 - (building * 29 + index * 13) % 105;
            painter.setColor(new Color(28, 33 + building % 3 * 6, 61 + building % 2 * 13));
            painter.fillRect(x + 2, y, 37, horizon + 56 - y);
            painter.setColor(new Color(237, 170, 112, 145));
            for (int row = y + 14; row < horizon + 12; row += 22) {
                for (int column = 11; column <= 24; column += 13) {
                    if ((row + column + index + building) % 4 != 0)
                        painter.fillRoundRect(x + column, row, 5, 10, 1, 1);
                }
            }
        }
    }

    private static void pavement(Graphics2D painter, int horizon, int lantern, int index) {
        painter.setColor(new Color(24, 25, 48));
        painter.fillRect(0, horizon + 48, WIDTH, HEIGHT - horizon - 48);
        painter.setColor(new Color(50, 43, 73));
        var path = new Path2D.Double();
        path.moveTo(lantern - 11, horizon + 46);
        path.lineTo(lantern + 16, horizon + 46);
        path.lineTo(333, HEIGHT);
        path.lineTo(28, HEIGHT);
        path.closePath();
        painter.fill(path);
        painter.setColor(new Color(217, 162, 152, 38));
        for (int y = horizon + 68; y < HEIGHT; y += 26 + index) {
            int spread = (y - horizon) / 6;
            painter.drawLine(lantern - spread, y, lantern + spread, y);
        }
        painter.setColor(new Color(210, 218, 253, 69));
        for (int drop = 0; drop < 157; drop++) {
            int x = Math.floorMod(167 * drop + 31 * index, WIDTH);
            int y = Math.floorMod(97 * drop + 29 * index, HEIGHT);
            painter.drawLine(x, y, x - 6, y + 13);
        }
    }

    private static void light(Graphics2D painter, int horizon, int lantern) {
        for (int radius = 64; radius >= 18; radius -= 5) {
            painter.setColor(new Color(255, 165, 79, 16));
            painter.fillOval(lantern - radius, horizon - radius, radius * 2, radius * 2);
        }
        painter.setColor(new Color(38, 30, 48));
        painter.fillRoundRect(lantern - 24, horizon - 37, 48, 74, 15, 15);
        painter.setColor(GOLD);
        painter.fillRoundRect(lantern - 19, horizon - 29, 38, 56, 12, 12);
        painter.setColor(LIGHT);
        painter.fillOval(lantern - 10, horizon - 14, 20, 28);
        painter.setColor(new Color(80, 55, 65));
        painter.fillRect(lantern - 3, horizon + 37, 6, 118);
    }

    static InputStream tone(int index) {
        int samples = SAMPLE_RATE * 3 / 2;
        int byteCount = samples * Short.BYTES;
        var wav = ByteBuffer.allocate(44 + byteCount).order(ByteOrder.LITTLE_ENDIAN);
        marker(wav, "RIFF").putInt(36 + byteCount);
        marker(wav, "WAVE");
        marker(wav, "fmt ").putInt(16).putShort((short) 1).putShort((short) 1).putInt(SAMPLE_RATE)
                .putInt(SAMPLE_RATE * Short.BYTES).putShort((short) Short.BYTES).putShort((short) 16);
        marker(wav, "data").putInt(byteCount);
        for (int sample = 0; sample < samples; sample++) {
            double t = (double) sample / SAMPLE_RATE;
            double beat = t % 0.45;
            double envelope = Math.min(1, beat * 24) * Math.min(1, Math.max(0, 0.38 - beat) * 12);
            // Deliberately sounds like a cue rather than human speech or somebody's voice.
            double frequency = 260 + index * 80 + 55 * Math.floor(t / 0.45);
            double signal = Math.sin(2 * Math.PI * frequency * t) + 0.25 * Math.sin(4 * Math.PI * frequency * t);
            wav.putShort((short) (7_000 * signal * envelope));
        }
        return new ByteArrayInputStream(wav.array());
    }

    private static ByteBuffer marker(ByteBuffer buffer, String label) {
        return buffer.put(label.getBytes(StandardCharsets.US_ASCII));
    }
}
