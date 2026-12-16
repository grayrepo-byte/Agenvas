package dev.agenvas.comicdrama.application;

import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Caption;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Clip;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Edit;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Line;
import dev.agenvas.comicdrama.domain.ComicDramaWorkspace.Shot;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.function.Predicate;

/** Editing decisions use the same 30 fps clock as the local renderer. No still tail, repeated
 * frame or new generation is used to extend a performance. */
final class DramaEditTiming {
    private static final int FPS = 30;
    private static final double SLOWEST_AUTO_RATE = .8;
    private static final int PAUSE_MS = 100;

    private DramaEditTiming() {
    }

    /** Each group starts on a line and can borrow the following silent cutaways. Use real,
     * untrimmed source footage first, then a small speed adjustment. A retake for newly
     * added speech can change the default cut, never an explicit trim or playback rate. */
    static void fitSpeech(List<Clip> timeline, Map<UUID, Shot> shots, Map<UUID, Line> lines,
            Map<UUID, Integer> voices, Map<UUID, Clip> previous, Map<UUID, Integer> footage, int maxFrames) {
        var placed = new HashSet<UUID>();
        int[] speech = new int[timeline.size()];
        int spare = maxFrames;
        for (int i = 0; i < timeline.size(); i++) {
            var clip = timeline.get(i);
            spare -= clip.frames();
            for (var id : shots.get(clip.shotId()).lineIds()) {
                if (!placed.add(id))
                    continue;
                var voice = lines.get(id).audioVersionId();
                if (voice != null && voices.containsKey(voice))
                    speech[i] += voices.get(voice) + PAUSE_MS;
            }
        }
        for (int first = 0; first < timeline.size() && spare > 0; first++) {
            var clip = timeline.get(first);
            if (clip.keepAudio() || speech[first] == 0)
                continue;
            int end = first + 1;
            int frames = clip.frames();
            while (end < timeline.size() && speech[end] == 0 && !timeline.get(end).keepAudio())
                frames += timeline.get(end++).frames();
            int missing = Math.min(spare, (int) Math.ceil((double) speech[first] * FPS / 1000.0) - frames);
            for (int pass = 0; pass < 2 && missing > 0; pass++) {
                for (int i = first; i < end && missing > 0; i++) {
                    var current = timeline.get(i);
                    var prior = previous.get(current.shotId());
                    if (prior != null && (prior.versionId().equals(current.versionId()) || prior.startMs() != 0
                            || prior.durationMs() != shots.get(current.shotId()).durationMs()
                            || prior.speed() != null || prior.keepAudio()))
                        continue;
                    int source = footage.getOrDefault(current.versionId(), 0) - current.startMs();
                    if (source < current.durationMs())
                        continue;
                    int goal = current.frames() + missing;
                    int length = current.durationMs();
                    Double speed = current.speed();
                    if (pass == 0) {
                        if (current.rate() != 1 || source == length)
                            continue;
                        length = Math.min(source, (int) Math.ceil(goal * 1000.0 / FPS));
                    } else {
                        if (current.rate() <= SLOWEST_AUTO_RATE)
                            continue;
                        speed = Math.max(SLOWEST_AUTO_RATE, Math.floor(length * (double) FPS / goal) / 1000.0);
                    }
                    var extended = new Clip(current.shotId(), current.kind(), current.versionId(), current.startMs(),
                            length, false, speed);
                    int gained = extended.frames() - current.frames();
                    if (gained <= 0 || gained > spare)
                        continue;
                    timeline.set(i, extended);
                    missing -= gained;
                    spare -= gained;
                }
            }
        }
    }

    private record Range(int start, int end) {
        int move(int value, Range target) {
            return target.start()
                    + (int) Math.round((value - start) * (double) (target.end() - target.start()) / (end - start));
        }
    }

    /** The old and new clips may have different real runtimes after a retake. Keep a translated
     * cue on its speaker, preserve manual cues outside that shot and let TTS timing follow the
     * final mix. A line shared by multiple shots is spoken at its first placement only. */
    static List<Caption> captions(List<Clip> timeline, Map<UUID, Shot> shots, Map<UUID, Line> lines,
            Edit previous, Predicate<Line> dubbed) {
        var before = previous == null ? Map.<UUID, Range>of() : nativeWindows(previous.clips(), shots, lines, dubbed);
        var after = nativeWindows(timeline, shots, lines, dubbed);
        var captions = new ArrayList<Caption>();
        var authored = new HashSet<UUID>();
        if (previous != null)
            for (var cue : previous.captions()) {
                authored.add(cue.id());
                var old = before.get(cue.id());
                var target = after.get(cue.id());
                if (old != null && target != null && !old.equals(target) && cue.startMs() >= old.start()
                        && cue.endMs() <= old.end()) {
                    int start = old.move(cue.startMs(), target);
                    int end = old.move(cue.endMs(), target);
                    if (end > start)
                        cue = new Caption(cue.id(), cue.text(), start, end);
                }
                captions.add(cue);
            }
        var groups = new LinkedHashMap<Range, List<UUID>>();
        after.forEach((id, range) -> groups.computeIfAbsent(range, k -> new ArrayList<>()).add(id));
        groups.forEach((range, ids) -> {
            int span = range.end() - range.start();
            for (int index = 0; index < ids.size(); index++) {
                var id = ids.get(index);
                if (authored.add(id))
                    captions.add(new Caption(id, lines.get(id).text(),
                            range.start() + (int) ((long) span * index / ids.size()),
                            range.start() + (int) ((long) span * (index + 1) / ids.size())));
            }
        });
        return List.copyOf(captions);
    }

    private static Map<UUID, Range> nativeWindows(List<Clip> timeline, Map<UUID, Shot> shots, Map<UUID, Line> lines,
            Predicate<Line> dubbed) {
        var ranges = new LinkedHashMap<UUID, Range>();
        var seen = new HashSet<UUID>();
        int frames = 0;
        for (var clip : timeline) {
            int start = frames * 1000 / FPS;
            frames += clip.frames();
            var range = new Range(start, frames * 1000 / FPS);
            var shot = shots.get(clip.shotId());
            if (shot == null)
                continue;
            for (var id : shot.lineIds()) {
                if (!seen.add(id) || !clip.keepAudio())
                    continue;
                var line = lines.get(id);
                if (line != null && !line.text().isBlank() && !dubbed.test(line))
                    ranges.put(id, range);
            }
        }
        return ranges;
    }
}
