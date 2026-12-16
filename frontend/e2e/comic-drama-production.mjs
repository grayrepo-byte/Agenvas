import assert from "node:assert/strict";

/** Both the UI and the API are exercised against a disposable local server with mock providers. */
export async function checkProduction({
  browser,
  locale,
  click,
  fill,
  get,
  reloadPage,
  seasonOnly,
  reviewOnly,
  twoHours = false,
}) {
  const { cdp, waitFor, page } = browser;
  const diagnostics = await get("/api/v1/settings/diagnostics");
  assert.equal(diagnostics.llmMode, "MOCK", "The automatic production smoke requires offline text");
  assert.equal(diagnostics.mediaMode, "MOCK", "The automatic production smoke requires offline media");
  const choose = async (selector, label, value) => {
    await click(`${selector} [data-slot=select-trigger]`, label);
    await click(`[role=option][data-value="${value}"]`);
  };
  const escape = async () => {
    for (const type of ["keyDown", "keyUp"])
      await cdp("Input.dispatchKeyEvent", { type, key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
  };
  const begin = async (
    name,
    episodes,
    mode,
    {
      portrait = false,
      targetSeconds = 15,
      text = "雨后的码头，林汐发现一张明天的船票。远处的渡轮鸣响，她向前跑去。",
    } = {},
  ) => {
    await waitFor(() => Boolean(document.querySelector(".drama-gallery")));
    await fill(".drama-composer textarea", text);
    await click(".drama-composer-tools button", locale["drama.settings"]);
    await fill("#series-name", name);
    if (episodes > 1) await choose(".drama-settings-popover", locale["drama.count"], String(episodes));
    await choose(".drama-settings-popover", locale["drama.length"], String(targetSeconds));
    await escape();
    await waitFor(() => !document.querySelector(".drama-settings-popover"));
    if (portrait) await choose(".drama-composer", locale["drama.aspectRatio"], "9:16");
    if (mode !== "CONTINUOUS") await choose(".drama-composer", locale["drama.mode"], mode);
    await click(".drama-composer button[type=submit]");
    await waitFor(() => !!document.querySelector(".drama-editor"));
    const id = await page(() => location.pathname.split("/")[2]);
    const path = `/api/v1/drama-studio/${id}`;
    const series = await get(`${path}/info`);
    assert.equal(series.name, name);
    assert.equal(series.sample, false);
    assert.equal(series.production.settings.episodeCount, episodes);
    assert.equal(series.production.settings.targetSeconds, targetSeconds);
    assert.equal(series.production.settings.mode, mode);
    assert.equal(series.production.settings.aspectRatio, portrait ? "9:16" : "16:9");
    assert.ok(series.production.settings.videoCapabilityId);
    assert.equal(series.production.settings.shotSeconds, 5);
    return { id, path };
  };
  const stepReady = async stage =>
    waitFor(
      stage =>
        document.querySelector(".drama-stage")?.dataset.stage === stage &&
        document.querySelector(".drama-footer")?.dataset.running === "false" &&
        !!document.querySelector(".drama-next:enabled"),
      stage,
    );
  const statuses = async (id, paths) =>
    page(
      async (id, paths) => Promise.all(paths.map(async path => (await fetch(`/api/v1/projects/${id}${path}`)).status)),
      id,
      paths,
    );
  const next = async () => click(".drama-next");
  const storyTitle = `逐步制作 ${Date.now()}`;
  await click('a[href="/drama-studio"]');
  if (seasonOnly) return checkMultiBatchSeason({ begin, click, choose, get, waitFor, locale, twoHours, escape });
  if (!reviewOnly) {
    const guided = await begin(storyTitle, 1, "GUIDED", { portrait: true });
    await stepReady("outline");
    assert.deepEqual(await statuses(guided.id, ["", "/snapshot", "/drama-studio"]), [404, 404, 404]);
    assert.ok(!(await get("/api/v1/projects")).items.some(item => item.id === guided.id));
    await fill(".drama-outline-row .drama-inline-title", "明天的船票");
    await next();
    await stepReady("script");
    const script = await get(guided.path);
    assert.equal(script.document.episodes[0].title, "明天的船票");
    const scene = script.document.episodes[0].scenes[0];
    await click(".drama-rewrite");
    await fill("#drama-rewrite-brief", "保留开场");
    await click(".ui-dialog button[type=submit]");
    await waitFor(
      async (path, prior) => {
        const data = await (await fetch(path)).json();
        return data.version > prior && !!document.querySelector(".drama-scene");
      },
      guided.path,
      script.version,
    );
    await stepReady("script");
    assert.notEqual((await get(guided.path)).document.episodes[0].scenes[0].id, scene.id);
    assert.deepEqual(await get(`${guided.path}/revisions/${script.version}`), script);
    const line = "她认出了明天的日期。";
    await fill(".drama-script-line textarea", line);
    await next();
    await stepReady("shots");
    assert.equal((await get(guided.path)).document.episodes[0].scenes[0].lines[0].text, line);
    assert.equal(await page(() => document.querySelectorAll(".drama-frame").length), 3);
    await click(".drama-guide");
    await fill("#drama-guide-continuity", "林汐穿着深蓝大衣，戴有一对银色耳饰。");
    await click(".ui-dialog button[type=submit]", locale["drama.guideApply"]);
    await fill(".drama-shot-panel input", "渡口的灯");
    await next();
    await stepReady("media");
    await waitFor(() => !!document.querySelector(".drama-cost-row"));
    assert.equal((await get(`${guided.path}/production`)).status, "AWAITING_APPROVAL");
    assert.deepEqual(await get(`${guided.path}/operations`), []);
    await click(".drama-cost-row summary");
    const prompt = await page(() => document.querySelector(".drama-cost-row p").textContent);
    assert.ok(prompt.includes("渡口的灯") && prompt.includes("一对银色耳饰"));
    const quoted = await page(() => document.querySelectorAll(".drama-cost-row").length);
    assert.equal(quoted, 5);
    // Turning off the suggested soundtrack must stay off through a pause and a page reload.
    await choose(".drama-initial-music", locale["drama.initialMusic"], "");
    await waitFor(() => !document.querySelector(".drama-initial-music audio"));
    await next();
    await waitFor(async path => {
      const state = await (await fetch(path + "/production")).json();
      return (
        state.operationId && state.status === "RUNNING" && !!document.querySelector(".drama-footer[data-running=true]")
      );
    }, guided.path);
    await waitFor(
      () =>
        document.querySelectorAll(".drama-live-frame").length === 3 &&
        document.querySelectorAll(".drama-live-voice").length === 2,
    );
    await click(".drama-next", locale["drama.pause"]);
    await waitFor(text => document.querySelector(".drama-next")?.textContent === text, locale["drama.resume"]);
    await reloadPage();
    await waitFor(text => document.querySelector(".drama-next")?.textContent === text, locale["drama.resume"]);
    assert.equal((await get(`${guided.path}/production`)).status, "PAUSED");
    await next();
    await waitFor(() => document.querySelector(".drama-screen video")?.videoWidth > 0);
    await stepReady("media");
    assert.equal((await get(`${guided.path}/operations`)).length, quoted);
    await next();
    await stepReady("edit");
    assert.equal(await page(() => document.querySelectorAll(".drama-cut-row").length), 3);
    await fill(".drama-cut-row input[type=number]", "4");
    await next();
    await waitFor(() => document.querySelector(".drama-final-screen video")?.videoWidth > 0);
    await stepReady("export");
    const produced = (await get(guided.path)).document.episodes[0];
    assert.equal(produced.edit.clips[0].durationMs, 4000);
    assert.equal(produced.edit.musicVersionId, null);
    assert.equal(await page(() => document.querySelector(".drama-final-screen video").videoHeight), 1280);
    assert.equal((await get(`${guided.path}/production`)).status, "COMPLETED");
    assert.equal((await get(`${guided.path}/operations`)).length, quoted + 1);
    await waitFor(() => {
      const track = document.querySelector(".drama-final-screen video").textTracks[0];
      return track?.mode === "showing" && track.cues?.length === 2;
    });
    await waitFor(text => document.body.innerText.includes(text), locale["comicDrama.downloadArchivedSrt"]);
    await click(".drama-back");
    await waitFor(title => document.querySelector(".drama-series-grid")?.innerText.includes(title), storyTitle);
    await fill(".drama-search input", storyTitle);
    await choose(".drama-shelf-filters", locale["drama.filterStatus"], "AWAITING_APPROVAL");
    await waitFor(() => Boolean(document.querySelector(".drama-filter-empty button")));
    await choose(".drama-shelf-filters", locale["drama.filterStatus"], "COMPLETED");
    await waitFor(id => {
      const cards = document.querySelectorAll(".drama-series-link");
      return cards.length === 1 && cards[0].getAttribute("href") === "/drama-studio/" + id;
    }, guided.id);
    await choose(".drama-shelf-filters", locale["drama.filterStatus"], "BLOCKED");
    await click(".drama-filter-empty button", locale["drama.clearFilters"]);
    await waitFor(() => document.querySelector(".drama-search input")?.value === "");
    console.log(
      "Guided production passed, including edits before Next, selective rewrite, pause/reload, MP4, SRT and library filters.",
    );
    const continuous = await begin(`连续制作 ${Date.now()}`, 2, "CONTINUOUS");
    await waitFor(() => document.querySelectorAll(".drama-cost-row").length === 8);
    await stepReady("media");
    const before = await get(continuous.path);
    assert.equal(before.document.episodes.length, 2);
    assert.ok(before.document.episodes.every(ep => ep.scenes.length === 1 && ep.shots.length === 3));
    assert.deepEqual(await get(`${continuous.path}/operations`), []);
    const soundtrack = await page(
      () => document.querySelector(".drama-initial-music [data-slot=select-trigger]")?.textContent,
    );
    assert.ok(soundtrack?.includes(locale["drama.rainfall"]));
    await click(
      ".drama-initial-music button",
      locale["audio.voiceLibrary.previewNamed"].replace("{0}", locale["drama.rainfall"]),
    );
    await waitFor(() => document.querySelector(".drama-initial-music audio")?.currentTime > 0.15);
    assert.deepEqual(await get(`${continuous.path}/operations`), []);
    await choose(".drama-batch-view", locale["drama.batchView"], before.document.episodes[1].id);
    await waitFor(() => document.querySelectorAll(".drama-cost-row").length === 4);
    assert.equal(
      await page(() => document.querySelector(".drama-next").textContent),
      locale["drama.approveAll"].replace("{count}", "8"),
    );
    assert.ok(await page(() => document.querySelector(".drama-batch-view").textContent.includes("8")));
    await next();
    await waitFor(() => !!document.querySelector(".drama-footer[data-running=true]"));
    await waitFor(() => document.querySelectorAll(".drama-live-frame").length === 3);
    await choose(".drama-batch-view", locale["drama.batchView"], "all");
    await waitFor(() => document.querySelectorAll(".drama-live-frame").length === 6);
    await click(".drama-back");
    await waitFor(() => !!document.querySelector(".drama-gallery"));
    await waitFor(async path => {
      const result = await (await fetch(path + "/production")).json();
      return result.status === "COMPLETED" || result.status === "BLOCKED";
    }, continuous.path);
    const done = await get(`${continuous.path}/production`);
    assert.equal(
      done.status,
      "COMPLETED",
      done.problem ?? "Continuous production should complete without an open editor",
    );
    const scored = (await get(continuous.path)).document.episodes;
    assert.ok(scored[0].edit.musicVersionId);
    assert.equal(scored[0].edit.musicVersionId, scored[1].edit.musicVersionId);
    assert.ok(scored.every(episode => episode.edit.musicVolume === 0.2 && episode.edit.smartMix));
    const operations = await get(`${continuous.path}/operations`);
    assert.equal(operations.length, 10);
    assert.equal(operations.filter(op => op.kind === "EXPORT" && op.status === "SUCCEEDED").length, 2);
    for (const master of operations.filter(op => op.kind === "EXPORT")) {
      assert.deepEqual(master.exportSettings, { resolution: "720P", burnCaptions: false });
    }
    await click(`.drama-gallery a[href="/drama-studio/${continuous.id}"]`);
    await waitFor(() => document.querySelectorAll(".drama-delivery-list a[download]").length === 2);
    await waitFor(() => document.querySelector(".drama-final-screen video")?.duration > 0);
    const episodes = await page(() =>
      [...document.querySelectorAll(".drama-delivery-list article > button > strong")].map(item => item.textContent),
    );
    assert.equal(episodes.length, 2);
    async function playEnding() {
      await page(async () => {
        const player = document.querySelector(".drama-final-screen video");
        player.currentTime = player.duration - 0.3;
        await player.play();
      });
    }
    assert.equal(await page(() => document.querySelector(".drama-final-screen video").paused), true);
    await click(".drama-delivery-list article > button");
    await click(".drama-play-through [role=checkbox]");
    await playEnding();
    await waitFor(() => document.querySelector(".drama-final-screen video").ended);
    assert.equal(
      await page(
        () => document.querySelector(".drama-delivery-list article[data-active=true] > button > strong").textContent,
      ),
      episodes[0],
    );
    await click(".drama-play-through [role=checkbox]");
    await playEnding();
    await waitFor(title => {
      const player = document.querySelector(".drama-final-screen video");
      return (
        player?.getAttribute("aria-label") === title &&
        !player.paused &&
        player.currentTime > 0 &&
        player.textTracks[0]?.mode === "showing"
      );
    }, episodes[1]);
    await click(".drama-back");
    await waitFor(() => !!document.querySelector(".drama-gallery"));
    console.log(
      "Continuous production passed with one approval, the editor closed, native captions and sequential playback.",
    );

    const motion = await begin(`动态制作 ${Date.now()}`, 1, "CONTINUOUS");
    // In a one-episode adaptation both input sentences become spoken lines.
    await waitFor(() => document.querySelectorAll(".drama-cost-row").length === 5);
    await click(".drama-try-one");
    await waitFor(
      () => !!document.querySelector(".drama-trial") && document.querySelectorAll(".drama-cost-row").length === 1,
    );
    await click(".drama-trial button", locale["drama.trialExit"]);
    await waitFor(() => document.querySelectorAll(".drama-cost-row").length === 5);
    assert.deepEqual(await get(`${motion.path}/operations`), []);
    const chosenIndex = await page(
      label => [...document.querySelectorAll(".drama-cost-row")].findLastIndex(row => row.textContent.includes(label)),
      locale["drama.trialThis"],
    );
    assert.ok(chosenIndex >= 0);
    const chosenRow = `.drama-cost-row:nth-of-type(${chosenIndex + 1})`;
    await click(chosenRow + " summary");
    await click(chosenRow + " button", locale["drama.trialThis"]);
    await waitFor(() => document.querySelectorAll(".drama-cost-row").length === 1);
    await stepReady("media");
    assert.equal(
      await page(() => document.querySelector(".drama-next").textContent),
      locale["drama.trialApprove"].replace("{count}", "1"),
    );
    assert.equal(await page(() => !!document.querySelector(".drama-initial-music")), false);
    await next();
    await waitFor(() => document.querySelector(".drama-trial-player video")?.videoWidth > 0);
    const take = (await get(motion.path + "/production")).trial;
    const shot = (await get(motion.path)).document.episodes[0].shots[2];
    assert.equal(take.target.shotId, shot.id);
    assert.ok(take.videoVersionId && take.videoVersionId === shot.videoVersionId);
    await reloadPage();
    await waitFor(
      () =>
        document.querySelector(".drama-trial-player video")?.videoHeight > 0 &&
        document.querySelectorAll(".drama-cost-row").length === 4,
    );
    assert.deepEqual(
      (await get(motion.path + "/operations")).map(op => op.kind),
      ["VIDEO"],
    );
    console.log("After a scoped trial and reload, the player shows the chosen shot and only four jobs remain.");
    await choose(".drama-initial-music", locale["drama.initialMusic"], "drama.silk");
    await next();
    await waitFor(() => !!document.querySelector(".drama-footer[data-running=true]"));
    await waitFor(() => document.querySelector(".drama-final-screen video")?.videoHeight > 0);
    const motionEpisode = (await get(motion.path)).document.episodes[0];
    assert.ok(motionEpisode.edit.musicVersionId);
    assert.equal(motionEpisode.edit.clips[2].versionId, take.videoVersionId);
    assert.ok(motionEpisode.shots.every(shot => !!shot.videoVersionId && !shot.imageVersionId));
    assert.deepEqual(
      motionEpisode.edit.clips.map(clip => clip.kind),
      ["VIDEO", "VIDEO", "VIDEO"],
    );
    const motionOperations = await get(`${motion.path}/operations`);
    assert.equal(motionOperations.length, 6);
    assert.equal(motionOperations.filter(item => item.kind === "DUBBING").length, 2);
    assert.equal(motionOperations.filter(item => item.kind === "VIDEO").length, 3);
    await click(".drama-step-rail [role=tab]", locale["drama.stageMedia"]);
    await waitFor(() => !!document.querySelector(".drama-frame"));
    const spokenIndex = motionEpisode.shots.findIndex(shot => shot.lineIds.length > 0);
    await click(`.drama-frame:nth-child(${spokenIndex + 1})`);
    await click(".drama-retake-voice");
    await waitFor(() => !!document.querySelector(".drama-line-review small"));
    await click(".drama-retake-voice");
    await waitFor(() => !document.querySelector(".drama-line-review small"));
    await click(".drama-step-rail [role=tab]", locale["drama.stageBoard"]);
    await waitFor(() => document.querySelector(".drama-screen video")?.videoWidth > 0);
    await waitFor(
      () => [...document.querySelectorAll(".drama-frame img")].filter(image => image.naturalWidth).length === 3,
    );
    assert.equal(await page(() => document.querySelectorAll(".drama-frame video").length), 0);
    await click(".drama-back");
    await waitFor(
      id => document.querySelector('a[href="/drama-studio/' + id + '"] .drama-series-cover img')?.naturalWidth > 0,
      motion.id,
    );
    console.log(
      "Motion production passed with a selected score, three video shots, two voices, one export and archived posters.",
    );

    await click(".drama-composer [role=tab]", locale["drama.screenplay"]);
    const screenplay = [
      "两集都在旧船坞。",
      "第1集 风起",
      "第一场 码头",
      "小雨：今天没有船。",
      "她收起木桨。",
      "许舟：那就等潮汐。",
      "第2集 风停",
      "第一场 船舱",
      "小雨：那条船回来啦！",
      "许舟：我们出发吧。",
    ].join("\n");
    await fill(".drama-composer textarea", screenplay);
    const estimate = () => page(() => document.querySelector(".drama-plan-count")?.textContent);
    const planned = await estimate();
    await click(".drama-composer-tools button", locale["drama.settings"]);
    await choose(".drama-settings-popover", locale["drama.length"], "180");
    assert.notEqual(await estimate(), planned);
    await choose(".drama-settings-popover", locale["drama.length"], "AUTO");
    assert.equal(await estimate(), planned);
    await escape();
    await waitFor(() => !document.querySelector(".drama-settings-popover"));
    await choose(".drama-composer", locale["drama.mode"], "GUIDED");
    await waitFor(() => !!document.querySelector(".drama-composer-note strong"));
    await click(".drama-composer button[type=submit]");
    await stepReady("script");
    const imported = await page(() => `/api/v1${location.pathname}`);
    const original = await get(imported);
    assert.equal(original.document.continuity, "两集都在旧船坞。");
    assert.deepEqual(
      original.document.episodes.map(ep => ep.title),
      ["风起", "风停"],
    );
    assert.deepEqual(
      original.document.episodes.map(ep => ep.targetSeconds),
      [15, 15],
    );
    const scriptRows = await page(() =>
      [...document.querySelectorAll(".drama-script-lines textarea")].map(field => field.value),
    );
    assert.deepEqual(scriptRows, ["今天没有船。", "她收起木桨。", "那就等潮汐。"]);
    await click(".drama-casting");
    await click(".drama-cast-controls [data-slot=select-trigger][aria-label^='小雨']");
    await click('[role=option][data-value="voice-zh_male_m191_uranus_bigtts"]');
    await click(".ui-dialog button[type=submit]", locale["drama.castApply"]);
    await next();
    await stepReady("shots");
    const boards = await get(imported);
    for (const [index, episode] of boards.document.episodes.entries()) {
      const prior = original.document.episodes[index];
      assert.equal(episode.scenes[0].id, prior.scenes[0].id);
      assert.equal(episode.scenes[0].lines[0].voice, "zh_male_m191_uranus_bigtts");
      assert.deepEqual(
        episode.shots.flatMap(shot => shot.lineIds),
        prior.scenes[0].lines.map(line => line.id),
      );
    }
    await next();
    await stepReady("media");
    await waitFor(() => !!document.querySelector(".drama-auto-cast [data-state=checked]"));
    const role = await page(() => document.querySelector(".drama-auto-cast")?.textContent);
    assert.ok(
      role.includes("许舟") && !role.includes("小雨"),
      "Only the role without a pinned voice should be assigned",
    );
    await click(".drama-auto-cast [role=checkbox]");
    await waitFor(() => !!document.querySelector(".drama-auto-cast [data-state=unchecked]"));
    await stepReady("media");
    await click(".drama-auto-cast [role=checkbox]");
    await waitFor(() => !!document.querySelector(".drama-auto-cast [data-state=checked]"));
    const index = await page(() =>
      [...document.querySelectorAll(".drama-cost-row summary")].findIndex(row =>
        row.textContent.includes("我们出发吧。"),
      ),
    );
    assert.ok(index >= 0);
    const row = `.drama-cost-row:nth-of-type(${index + 1})`;
    await click(row + " summary");
    await click(row + " button", locale["drama.editLine"]);
    await waitFor(() => document.activeElement?.value === "我们出发吧。");
    await stepReady("script");
    await next();
    await stepReady("media");
    // A local soundtrack attaches one private version to both episodes. It never approves model work.
    const beforeScore = await get(imported + "/production");
    await click(".drama-stage-tools .drama-music-open");
    await click(".drama-score-library button:nth-child(2)");
    await waitFor(() => !!document.querySelector(".drama-score-dialog .drama-smart-mix [data-state=checked]"));
    await click(".drama-score-dialog .audio-player-play");
    await waitFor(() => document.querySelector(".drama-score-dialog audio")?.currentTime > 0.2);
    await click(".drama-score-dialog button[type=submit]", locale["drama.castApply"]);
    await waitFor(() => !document.querySelector(".drama-score-dialog"));
    await waitFor(label => document.querySelector(".drama-next")?.textContent === label, locale["drama.refreshPrice"]);
    await next();
    await waitFor(
      async (path, version) => {
        const f = await fetch(path + "/production").then(x => x.json());
        return (
          f.status === "AWAITING_APPROVAL" &&
          f.basisVersion > version &&
          document.querySelectorAll(".drama-cost-row").length > 0
        );
      },
      imported,
      beforeScore.basisVersion,
    );
    await stepReady("media");
    const music = (await get(imported)).document.episodes.map(item => item.edit?.musicVersionId);
    assert.ok(music[0] && music[0] === music[1]);
    const recordedAudio = await get(`/api/v1/projects/${imported.split("/").pop()}/resources?kind=AUDIO`);
    assert.deepEqual(
      recordedAudio.items.map(item => item.versionId),
      [music[0]],
    );
    assert.deepEqual(await get(`${imported}/operations`), []);
    await click(".drama-back");
    await waitFor(() => !!document.querySelector(".drama-gallery"));
    console.log(
      "Imported a multi-episode script, preserved casting, previewed automatic voices, opened the exact quoted line, and scored two episodes with one recording.",
    );
  }
  await click(".drama-demo");
  await waitFor(() => !!document.querySelector(".drama-screen video")?.videoWidth);
  const sample = await page(() => "/api/v1/drama-studio/" + location.pathname.split("/")[2]);
  await stepReady("shots");
  await choose(".drama-footer", locale["drama.mode"], "GUIDED");
  await click(".drama-episodes ol li:nth-child(2) button");
  await waitFor(() => document.querySelector(".drama-episodes ol li:nth-child(2) button")?.ariaPressed === "true");
  await click(".drama-frame:nth-child(5)");
  await waitFor(() => document.querySelector(".drama-frame:nth-child(5)")?.ariaPressed === "true");
  await next();
  await stepReady("media");
  await waitFor(
    () =>
      document.querySelector(".drama-episodes ol li:nth-child(2) button")?.ariaPressed === "true" &&
      document.querySelector(".drama-frame:nth-child(5)")?.ariaPressed === "true",
  );
  assert.deepEqual(await get(sample + "/operations"), []);
  await next();
  await stepReady("edit");
  await waitFor(() => !!document.querySelector(".drama-cut-row:nth-child(5)[data-active=true]"));
  assert.deepEqual(await get(sample + "/operations"), []);
  await waitFor(() => !!document.querySelector(".drama-cut .comic-drama-preview-controls"));
  await waitFor(() => !!document.querySelector(".drama-cut .drama-smart-mix [data-state=unchecked]"));
  await click(".drama-cut .drama-smart-mix [role=switch]");
  await waitFor(async path => {
    const body = await fetch(path).then(r => r.json());
    return body.document.episodes[1].edit.smartMix === true;
  }, sample);
  await page(() => document.querySelector(".drama-playback-rail input").focus());
  for (const type of ["keyDown", "keyUp"])
    await cdp("Input.dispatchKeyEvent", { type, key: "ArrowRight", code: "ArrowRight", windowsVirtualKeyCode: 39 });
  await waitFor(() => document.querySelector(".drama-playback-rail input").valueAsNumber === 20033);
  const viewport = await page(() => ({ width: innerWidth, height: innerHeight }));
  for (const [width, height] of [
    [390, 844],
    [320, 680],
  ]) {
    await cdp("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
    await waitFor(
      () => document.documentElement.scrollWidth <= innerWidth && document.documentElement.scrollHeight <= innerHeight,
    );
  }
  await cdp("Emulation.setDeviceMetricsOverride", { ...viewport, deviceScaleFactor: 1, mobile: false });
  await click(".drama-cut-row:first-child > button");
  await waitFor(() => !!document.querySelector(".drama-cut-row:first-child[data-active=true]"));
  await waitFor(() => document.querySelector(".comic-drama-monitor video[hidden]")?.readyState >= 1);
  const nextSource = await page(() => document.querySelector(".comic-drama-monitor video[hidden]").src);
  await click(".drama-cut .comic-drama-preview-controls button");
  await waitFor(() => !!document.querySelector(".drama-cut-row:nth-child(2)[data-active=true]"));
  await waitFor(src => {
    const active = document.querySelector(".comic-drama-monitor video:not([hidden])");
    const loading = document.querySelector(".comic-drama-monitor video[hidden]");
    return active?.src === src && active.currentTime > 0 && !active.paused && loading?.paused && loading.volume === 0;
  }, nextSource);
  await click(".drama-cut-row:first-child > button");
  await waitFor(() => !!document.querySelector(".drama-cut-row:first-child[data-active=true]"));
  await next();
  await stepReady("export");
  await waitFor(() => document.querySelectorAll(".drama-delivery-list a[download]").length === 2);
  assert.equal((await get(sample + "/info")).sample, true);
  assert.ok(
    await page(
      label => document.querySelector(".drama-demo-label").textContent.includes(label),
      locale["drama.sample"],
    ),
  );
  const sampleOps = await get(sample + "/operations");
  assert.equal(sampleOps.length, 2);
  await waitFor(
    label => document.querySelector(".drama-next:enabled")?.textContent === label,
    locale["drama.downloadMaster"],
  );
  await page(() => {
    window.showSaveFilePicker = undefined;
    const native = URL.createObjectURL;
    URL.createObjectURL = blob => {
      if (blob.type === "application/zip") window.seasonZip = blob;
      return native(blob);
    };
  });
  await click(".drama-downloads .drama-next");
  await waitFor(() => document.querySelectorAll(".drama-master-info li").length === 2);
  const master = await page(async () => {
    const href = ext => document.querySelector('.drama-master a[href*=".' + ext + '"]').href;
    const mp4 = await fetch(href("mp4"));
    const sub = await fetch(href("srt"));
    return [
      mp4.status,
      mp4.headers.get("content-type"),
      new TextDecoder().decode((await mp4.arrayBuffer()).slice(4, 8)),
      await sub.text(),
    ];
  });
  assert.deepEqual(master.slice(0, 3), [200, "video/mp4", "ftyp"]);
  assert.ok(master[3].includes("00:00:30,420"));
  await escape();
  await click(".drama-downloads .drama-zip");
  await waitFor(() => !!window.seasonZip);
  const directory = await page(async () => new TextDecoder().decode(await window.seasonZip.slice(-4096).arrayBuffer()));
  // The new mix is a saved edit. Both episode filenames must refer to their actual export basis.
  const frozen = (await get(sample)).document.episodes;
  assert.equal(frozen[1].edit.smartMix, true);
  for (const [index, episode] of ["EP01", "EP02"].entries()) {
    const op = sampleOps.find(item => item.episodeId === frozen[index].id);
    assert.ok(op?.basisVersion > 1);
    const stem = episode + "_v" + String(op.basisVersion).padStart(2, "0") + "_720P";
    for (const file of [stem + ".mp4", stem + ".srt", episode + "/cover.png", episode + ".txt", episode + ".csv"]) {
      assert.ok(directory.includes(file), file);
    }
  }
  assert.deepEqual(await get(sample + "/operations"), sampleOps);
  assert.ok(sampleOps.every(op => op.kind === "EXPORT" && op.status === "SUCCEEDED"));
  await waitFor(() => {
    const player = document.querySelector(".drama-final-screen video");
    return Math.abs(player?.duration - 30) < 0.1 && player.textTracks[0]?.cues?.length === 2;
  });
  await waitFor(() => document.querySelectorAll(".drama-review-strip > button:enabled").length === 6);
  await waitFor(() => document.querySelectorAll(".drama-review-strip > button[data-review=CLEAR]").length === 6);
  assert.ok(await page(() => !!document.querySelector(".drama-picture-clear")));
  await click(".drama-review-cues > button:nth-child(2)");
  await waitFor(() => {
    const player = document.querySelector(".drama-final-screen video");
    const start = player?.textTracks[0]?.cues?.[1]?.startTime;
    return (
      !player.seeking &&
      Math.abs(player.currentTime - start) < 0.1 &&
      !!document.querySelector(".drama-review-cues > button:nth-child(2)[aria-current=time]")
    );
  });
  await click(".drama-review-strip > button:nth-child(5)");
  await waitFor(() => {
    const player = document.querySelector(".drama-final-screen video");
    return player && !player.seeking && player.currentTime >= 20 && player.currentTime < 20.1;
  });
  await click(".drama-review-heading button");
  await stepReady("edit");
  await waitFor(() => !!document.querySelector(".drama-cut-row:nth-child(5)[data-active=true]"));
  assert.deepEqual(await get(sample + "/operations"), sampleOps);
  await click(".drama-back");
  await waitFor(() => !!document.querySelector(".drama-gallery"));
  console.log(
    "Both animated episodes reached delivery with Next and only local exports, including mobile playback and rewind.",
  );
  // A single-shot text change keeps the timeline, voices, soundtracks and current immutable take.
  await click(".drama-demo");
  await waitFor(() => !!document.querySelector(".drama-screen video")?.videoWidth);
  await stepReady("shots");
  const retakePath = await page(() => "/api/v1/drama-studio/" + location.pathname.split("/")[2]);
  await choose(".drama-footer", locale["drama.mode"], "GUIDED");
  const priorEdit = await get(retakePath);
  await click(".drama-episodes ol li:nth-child(2) button");
  await waitFor(() => document.querySelector(".drama-episodes ol li:nth-child(2) button")?.ariaPressed === "true");
  await click(".drama-frame:nth-child(5)");
  await waitFor(() => document.querySelector(".drama-frame:nth-child(5)")?.ariaPressed === "true");
  await click(".drama-rewrite");
  await waitFor(() => !!document.querySelector(".drama-rewrite-target"));
  assert.ok(await page(() => document.querySelector(".ui-dialog button[type=submit]")?.disabled));
  const direction = "两台机器人的轮廓映在舷窗上，太阳从地平线升起。";
  await fill("#drama-rewrite-brief", direction);
  await click(".ui-dialog button[type=submit]");
  await waitFor(
    text =>
      document.querySelector(".drama-shot-panel textarea")?.value === text &&
      !!document.querySelector(".drama-retake-hint"),
    direction,
  );
  await stepReady("shots");
  const changed = structuredClone(priorEdit.document);
  const previousPicture = changed.episodes[1].shots[4];
  previousPicture.description = direction;
  assert.deepEqual((await get(retakePath)).document, changed);
  assert.deepEqual(await get(retakePath + "/operations"), []);
  await click(".drama-retake-visual");
  await waitFor(() => !document.querySelector(".drama-retake-hint"));
  assert.equal(
    await page(() => !!document.querySelector(".drama-retake-voice")),
    false,
    "The demo keeps audio in its video clips",
  );
  await click(".drama-frame:nth-child(6)");
  await click(".drama-frame:nth-child(5)");
  await waitFor(() => document.querySelector(".drama-frame:nth-child(5)")?.ariaPressed === "true");
  await fill(".drama-shot-panel input[type=number]", "4.7");
  await click(".drama-retake-visual");
  await waitFor(() => !!document.querySelector(".drama-retake-hint"));
  await next();
  await stepReady("media");
  await waitFor(() => !!document.querySelector(".drama-quote-list"));
  assert.equal((await get(retakePath + "/production")).status, "AWAITING_APPROVAL");
  assert.deepEqual(await get(retakePath + "/operations"), []);
  await next();
  await waitFor(() => !!document.querySelector(".drama-retake-visual"));
  await stepReady("media");
  await waitFor(
    () =>
      document.querySelector(".drama-episodes ol li:nth-child(2) button")?.ariaPressed === "true" &&
      document.querySelector(".drama-frame:nth-child(5)")?.ariaPressed === "true",
  );
  const takes = await get(retakePath + "/operations");
  assert.deepEqual(
    takes.map(op => [op.kind, op.targetId, op.status]),
    [["VIDEO", previousPicture.id, "SUCCEEDED"]],
  );
  await next();
  await stepReady("edit");
  const result = (await get(retakePath)).document;
  const newPicture = result.episodes[1].shots[4];
  assert.notEqual(newPicture.videoVersionId, previousPicture.videoVersionId);
  assert.equal(result.episodes[1].edit.clips[4].durationMs, 4700);
  assert.equal(result.episodes[1].edit.clips[4].versionId, newPicture.videoVersionId);
  assert.deepEqual(result.episodes[1].scenes, changed.episodes[1].scenes);
  assert.deepEqual(result.episodes[0], changed.episodes[0]);
  await click(".drama-back");
  await waitFor(() => !!document.querySelector(".drama-gallery"));
  console.log("Revised one selected frame, kept or retook takes and voices, and updated only one clip after approval.");

  // An optional portrait reserves an existing frame. It must not silently approve the second quote.
  await click(".drama-composer [role=tab]", locale["drama.screenplay"]);
  await fill(
    ".drama-composer textarea",
    [
      "第1集 幻灯片",
      "第一场 地铁站",
      "林汐拾起雨伞。",
      "林汐：你收到信了吗？",
      "第2集 收信人",
      "第一场 旧书店",
      "林汐将信翻到背面。",
      "林汐：那是我自己的信。",
    ].join("\n"),
  );
  await click(".drama-composer-tools button", locale["drama.settings"]);
  await choose(".drama-settings-popover", locale["drama.length"], "15");
  await escape();
  await waitFor(() => !document.querySelector(".drama-settings-popover"));
  await click(".drama-composer button[type=submit]");
  await waitFor(() => document.querySelectorAll(".drama-cost-row").length === 8);
  const castPath = await page(() => "/api/v1/drama-studio/" + location.pathname.split("/")[2]);
  await click(".drama-look-intro [role=checkbox]");
  await waitFor(() => document.querySelectorAll(".drama-cost-row").length === 1);
  assert.equal(await page(() => !!document.querySelector(".drama-initial-music")), false);
  await click(".drama-look-option summary");
  await waitFor(() => document.querySelectorAll(".drama-look-scope button").length === 5);
  assert.deepEqual(await get(castPath + "/operations"), []);
  await next();
  await waitFor(() => !!document.querySelector(".drama-applied-looks button"));
  assert.equal((await get(castPath + "/operations")).length, 1);
  await click(".drama-applied-looks button");
  await waitFor(() => !!document.querySelector(".drama-portrait-body img")?.naturalWidth);
  await click(".drama-portrait-dialog button[type=submit]");
  await waitFor(
    () => !document.querySelector(".drama-portrait-dialog") && !!document.querySelector(".drama-next:enabled"),
  );
  await next();
  await waitFor(
    () => document.querySelectorAll(".drama-cost-row").length === 8 && !document.querySelector(".drama-applied-looks"),
  );
  const updated = (await get(castPath)).document;
  assert.equal(updated.episodes.flatMap(ep => ep.shots).filter(shot => shot.characterLooks?.length).length, 0);
  assert.equal(updated.episodes.flatMap(ep => ep.shots).filter(shot => shot.imageVersionId).length, 1);
  assert.equal((await get(castPath + "/operations")).length, 1);
  await click(".drama-back");
  await waitFor(() => !!document.querySelector(".drama-gallery"));
  console.log(
    "Approved one portrait and removed the proposed references across two episodes without submitting another task.",
  );
}

/** Opt-in local rendering. --season-only covers 18 minutes, --two-hours covers 24 five-minute
 * episodes. Keep the editor unmounted after the single approval. */
async function checkMultiBatchSeason({ begin, click, choose, get, waitFor, locale, twoHours, escape }) {
  const count = 24;
  const targetSeconds = twoHours ? 300 : 45;
  const perEpisode = targetSeconds / 5;
  const total = count * (perEpisode + 1);
  const text = Array.from({ length: count }, (_, i) => `入夜后，林汐在海边找到了第${i + 1}封信。`).join("");
  const { id, path } = await begin(`整季制作 ${Date.now()}`, count, "CONTINUOUS", { targetSeconds, text });
  const reopen = () => click(`.drama-gallery a[href="/drama-studio/${id}"]`);
  async function receipts() {
    const all = [];
    const seen = new Set();
    for (;;) {
      const cursor = all.at(-1)?.id;
      const items = await get(`${path}/operations${cursor ? "?beforeOperationId=" + cursor : ""}`);
      if (!items.length) return all;
      for (const item of items) {
        assert.equal(item.status, "SUCCEEDED");
        assert.ok(item.taskId && !seen.has(item.taskId), "Each production task must have one receipt");
        seen.add(item.taskId);
        all.push(item);
      }
    }
  }
  let last = -1,
    stage,
    checkedPrevious = false;
  async function settle() {
    const deadline = Date.now() + (twoHours ? 210 : 45) * 60_000;
    while (Date.now() < deadline) {
      const production = await get(`${path}/production`);
      if (production.status !== "RUNNING") return production;
      if (!checkedPrevious && production.stage === "MEDIA" && production.mediaOffset >= 96) {
        // A reload must still find the first episode after the worker has advanced its queue.
        await reopen();
        await waitFor(() => !!document.querySelector(".drama-live-frame"));
        await choose(".drama-batch-view", locale["drama.batchView"], scope[0].id);
        await waitFor(() => document.querySelector(".drama-live-frame:enabled")?.innerText.includes("EP01"));
        await click(".drama-live-frame:enabled");
        await waitFor(() => document.querySelector(".drama-lightbox video")?.readyState >= 1);
        await escape();
        await click(".drama-back");
        await waitFor(() => !!document.querySelector(".drama-gallery"));
        checkedPrevious = true;
      }
      if (production.completed !== last || production.stage !== stage) {
        last = production.completed;
        stage = production.stage;
        console.log(stage, production.completed, production.total);
      }
      await new Promise(resolve => setTimeout(resolve, 2000));
    }
    assert.fail("Timed out waiting for the season batch");
  }
  // One price list linked across server pages. Off-screen rows cannot narrow this confirmation.
  await waitFor(
    count => document.querySelector(".drama-next:enabled")?.textContent.replace(/\D/g, "").includes(count),
    String(total),
  );
  assert.deepEqual(await receipts(), []);
  await waitFor(() => document.querySelectorAll(".drama-cost-row").length === 48);
  await click(".drama-batch-pages button", locale["drama.batchNext"]);
  await waitFor(() =>
    document.querySelector(".drama-batch-pages [data-slot=select-trigger]")?.textContent.includes("49"),
  );
  await choose(".drama-batch-pages", locale["drama.batchSegment"], String(Math.ceil(total / 48) - 1));
  await waitFor(() => document.querySelector(".drama-cost-row:last-of-type")?.textContent.includes("EP24"));
  await waitFor(
    count => document.querySelector(".drama-next:enabled")?.textContent.replace(/\D/g, "").includes(count),
    String(total),
  );
  const scope = (await get(path)).document.episodes;
  assert.equal(scope.length, count);
  await click(".drama-next");
  await waitFor(() => !!document.querySelector(".drama-live-frame"));
  await choose(".drama-batch-view", locale["drama.batchView"], "all");
  await waitFor(() => document.querySelectorAll(".drama-live-frame,.drama-live-voice").length === 48);
  await waitFor(
    n => document.querySelector(".drama-batch-pages [data-slot=select-trigger]")?.textContent.includes(n),
    String(total),
  );
  await choose(".drama-batch-view", locale["drama.batchView"], scope.at(-1).id);
  await waitFor(() => document.querySelector(".drama-live-frame")?.innerText.includes("EP24"));
  await click(".drama-back");
  await waitFor(() => !!document.querySelector(".drama-gallery"));
  const state = await settle();
  assert.equal(state.status, "COMPLETED", state.problem ?? "A page transition must not need another confirmation");
  assert.ok(checkedPrevious, "Verify a settled result after crossing the first queue page");
  await reopen();
  const operations = await receipts();
  for (const [kind, expected] of [
    ["VIDEO", count * perEpisode],
    ["DUBBING", 24],
    ["EXPORT", 24],
  ]) {
    assert.equal(operations.filter(op => op.kind === kind).length, expected, kind);
  }
  assert.equal(operations.length, total + count);
  const episodes = (await get(path)).document.episodes;
  assert.equal(episodes.length, count);
  assert.ok(
    episodes.every(
      ep =>
        ep.edit.musicVersionId &&
        ep.edit.musicVolume === 0.2 &&
        ep.edit.smartMix &&
        ep.edit.clips.length === perEpisode,
    ),
  );
  assert.equal(new Set(episodes.map(ep => ep.edit.musicVersionId)).size, 1);
  await waitFor(expected => document.querySelectorAll(".drama-delivery-list a[download]").length === expected, count);
  await click(".drama-delivery-list article:last-child > button");
  await waitFor(
    () =>
      !!document.querySelector(
        ".drama-delivery-list article:last-child[data-active=true] .drama-review-cues button:enabled",
      ),
  );
  await click(".drama-review-cues button:enabled");
  await waitFor(() => {
    const video = document.querySelector(".drama-final-screen video");
    const cue = video?.textTracks[0]?.cues?.[0];
    return cue && !video.seeking && Math.abs(video.currentTime - cue.startTime) < 0.45;
  });
  const manifest = await get(
    `${path}/master?expectedVersion=${state.basisVersion}&expectedProductionVersion=${state.version}`,
  );
  assert.equal(manifest.chapters.length, count);
  assert.equal(manifest.durationMs, count * targetSeconds * 1000);
  assert.equal(manifest.captionCount, count);
  assert.equal(manifest.chapters.at(-1).startMs, (count - 1) * targetSeconds * 1000);
  assert.equal(manifest.movieStatus, "READY");
  console.log(
    `Long season passed with one approval across ${Math.ceil(total / 96)} quote pages, ${total + count} distinct tasks, ${count} downloads and last-episode subtitle seek. ${manifest.durationMs / 60000} minutes of video.`,
  );
}
