package dev.agenvas.comicdrama.application;

import dev.agenvas.asset.domain.Asset.MediaKind;
import dev.agenvas.shared.i18n.ApiMessage;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Objects;

/** The first half contains actual video takes. Their extracted reference frames never enter the cut. */
record ComicDramaSampleMedia(String file, MediaKind kind, ApiMessage title) {
    static final int EPISODES = 2;
    static final int TAKES = 6;
    static final int CUES = 2;
    static final int FILES_PER_EPISODE = 2 * TAKES + 1;

    static List<ComicDramaSampleMedia> files() {
        var files = new ArrayList<ComicDramaSampleMedia>();
        for (int episode = 0; episode < EPISODES; episode++) {
            for (int shot = 1; shot <= TAKES; shot++) {
                int number = episode * TAKES + shot;
                files.add(new ComicDramaSampleMedia(String.format(Locale.ROOT, "%02d.mp4", number),
                        MediaKind.VIDEO, ApiMessage.of("creation.comic-drama.take", episode + 1, shot)));
            }
            for (int shot = 1; shot <= TAKES; shot++) {
                int number = episode * TAKES + shot;
                files.add(new ComicDramaSampleMedia(String.format(Locale.ROOT, "%02d.jpg", number),
                        MediaKind.IMAGE, ApiMessage.of("creation.comic-drama.frame", episode + 1, shot)));
            }
            files.add(new ComicDramaSampleMedia(String.format(Locale.ROOT, "score-%02d.mp3", episode + 1),
                    MediaKind.AUDIO,
                    ApiMessage.of(episode == 0 ? "creation.comic-drama.silence" : "creation.comic-drama.signal")));
        }
        return List.copyOf(files);
    }

    InputStream open() {
        return Objects.requireNonNull(ComicDramaSampleMedia.class.getResourceAsStream("/comic-drama/" + file),
                "Missing sample file " + file);
    }
}
