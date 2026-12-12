import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createBrowserSession } from "./browser-session.mjs";

const testUrl = process.env.AGENVAS_COMIC_DRAMA_E2E_URL;
assert.ok(testUrl, "Set AGENVAS_COMIC_DRAMA_E2E_URL to the isolated test instance");
const origin = new URL(testUrl);
assert.ok(
  ["localhost", "127.0.0.1", "[::1]"].includes(origin.hostname),
  "Run against a disposable local Agenvas instance",
);
const locale = JSON.parse(await readFile(new URL("../src/shared/i18n/locales/zh.json", import.meta.url), "utf8"));
const setup = await fetch(new URL("/api/v1/auth/setup-status", origin)).then(response => {
  assert.ok(response.ok, `Cannot read setup status: ${response.status}`);
  return response.json();
});
const password =
  process.env.AGENVAS_COMIC_DRAMA_E2E_PASSWORD ??
  (setup.setupRequired ? `Agenvas-${randomBytes(24).toString("hex")}` : "");
assert.ok(password, "Supply the isolated administrator password through AGENVAS_COMIC_DRAMA_E2E_PASSWORD");
const browser = await createBrowserSession({ timeoutMs: 90_000 });
const { cdp, page, waitFor } = browser;

function actionPoint(selector, label) {
  const element = [...document.querySelectorAll(selector)].find(
    element =>
      !element.disabled &&
      element.getClientRects().length > 0 &&
      (label == null || (element.getAttribute("aria-label") ?? element.textContent.trim()) === label),
  );
  if (
    !element ||
    element
      .closest('[role="dialog"]')
      ?.getAnimations()
      .some(animation => animation.playState === "running")
  )
    return null;
  element.scrollIntoView({ behavior: "instant", block: "center", inline: "nearest" });
  const bounds = element.getBoundingClientRect();
  const x = bounds.x + bounds.width / 2;
  const y = bounds.y + bounds.height / 2;
  return element.contains(document.elementFromPoint(x, y)) ? { x, y } : null;
}

async function click(selector, label) {
  await waitFor(actionPoint, selector, label);
  const point = await page(actionPoint, selector, label);
  assert.ok(point, `Control moved before click: ${label ?? selector}`);
  for (const type of ["mousePressed", "mouseReleased"]) {
    await cdp("Input.dispatchMouseEvent", { type, ...point, button: "left", clickCount: 1 });
  }
}

async function fill(selector, value, index = 0) {
  await waitFor((selector, index) => Boolean(document.querySelectorAll(selector)[index]), selector, index);
  await page(
    (selector, index) => {
      const input = document.querySelectorAll(selector)[index];
      input.focus();
      input.select();
    },
    selector,
    index,
  );
  await cdp("Input.insertText", { text: value });
}

async function get(path) {
  return page(async path => {
    const response = await fetch(path, { credentials: "same-origin" });
    if (!response.ok) throw new Error(`Read failed (${response.status})`);
    return response.json();
  }, path);
}

async function replayExport(path, key, body) {
  return page(
    async (path, key, body) => {
      const csrf = await fetch("/api/v1/auth/csrf").then(response => response.json());
      const response = await fetch(path, {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": key, [csrf.headerName]: csrf.token },
        body,
      });
      return { status: response.status, view: await response.json() };
    },
    path,
    key,
    body,
  );
}

async function checkSource(excerpt) {
  await click("button", locale["comicDrama.sources"]);
  await waitFor(
    text => [...document.querySelectorAll('[role="dialog"] blockquote')].some(block => block.textContent === text),
    excerpt,
  );
  await cdp("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
  await cdp("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
  await waitFor(() => !document.querySelector('[role="dialog"]'));
}

async function checkShotPlanning(path, projectId, episodeId) {
  const before = await get(path);
  const [first] = before.document.episodes;
  await cdp("Page.navigate", {
    url: new URL(`/projects/${projectId}/comic-drama?view=script&episode=${episodeId}`, origin).href,
  });
  await waitFor(
    label => [...document.querySelectorAll("button")].some(button => button.textContent === label),
    locale["comicDrama.importScript"],
  );
  // The activity strip can finish loading above the toolbar between pointer down and up.
  await page(
    label => [...document.querySelectorAll("button")].find(button => button.textContent === label).click(),
    locale["comicDrama.importScript"],
  );
  await fill('[role="dialog"] textarea', "第一场 南站\n林汐：找到了吗？\n林汐撑开旧伞。\n林汐：再找一次。");
  await click('[role="dialog"] button', locale["storyboard.validateImport"]);
  await click('[role="dialog"] button', locale["comicDrama.appendScenes"]);
  await click("[role=tab]", locale["comicDrama.references"]);
  await click(".comic-library-suggestions button", "人物 · 林汐");
  await waitFor(() => document.querySelector('.ui-dialog input[id$="-name"]')?.value === "林汐");
  await fill('.ui-dialog textarea[id$="-description"]', "车站管理员");
  await click(".ui-dialog button", locale["character.addLook"]);
  await fill('.ui-dialog input[id$="-name"]', "制服", 1);
  await fill('.ui-dialog input[id$="-ageStage"]', "青年");
  await click(".ui-dialog button", locale["character.addImage"]);
  await click('.comic-drama-resources[data-kind="IMAGE"] li:first-child button');
  await fill('.ui-dialog input[id$="-purpose"]', "正面");
  await click(".ui-dialog button", locale["character.previewSave"]);
  await click(".ui-dialog button", locale["character.confirmSave"]);
  await waitFor(label => document.querySelector(".ui-dialog")?.innerText.includes(label), locale["character.saved"]);
  await click(".ui-dialog-header button", locale["ui.dialog.close"]);
  const {
    characters: [character],
  } = await get(`/api/v1/projects/${projectId}/characters`);
  const characterId = character.id;
  const lookId = character.content.looks[0].id;
  assert.equal(character.content.name, "林汐");
  assert.equal(character.content.looks[0].ageStage, "青年");
  assert.equal(character.content.looks[0].name, "制服");
  async function addReference(action, index, title, alias) {
    await click("button", locale[action]);
    await click(`.comic-drama-resources[data-kind="IMAGE"] li:nth-child(${index}) button`);
    await waitFor(() => {
      const dialog = document.querySelector("#comic-library-aliases")?.closest('[role="dialog"]');
      const image = dialog?.querySelector("img.comic-drama-resource-preview");
      return (
        image?.complete &&
        image.naturalWidth > 0 &&
        !dialog.getAnimations().some(animation => animation.playState === "running")
      );
    });
    await fill('[role="dialog"] input[data-slot="input"]', title);
    await fill("#comic-library-aliases", alias);
    await fill('[role="dialog"] textarea', "保持雨夜色调");
    await click('[role="dialog"] button', locale["comicDrama.libraryAdd"]);
    await waitFor(() => !document.querySelector('[role="dialog"]'));
  }
  await addReference("comicDrama.libraryAddScene", 2, "站台", "南站");
  await addReference("comicDrama.libraryAddProp", 3, "红伞", "旧伞");
  await waitFor(() => document.querySelectorAll(".comic-library-item").length === 3);
  await click("button", locale["comicDrama.save"]);
  await waitFor(() => document.querySelector(".comic-drama-save-state")?.textContent === "已保存");
  await cdp("Page.reload");
  await waitFor(() => document.querySelectorAll(".comic-library-item").length === 3);
  await click("[role=tab]", locale["comicDrama.script"]);
  await click("button", locale["comicDrama.planShots"]);
  await waitFor(() => document.querySelectorAll(".comic-drama-review-row").length === 3);
  assert.equal(await page(() => document.querySelectorAll('.comic-drama-match [aria-checked="true"]').length), 7);
  const rows = await page(() => Array.from(document.querySelectorAll(".comic-drama-review-row"), row => row.innerText));
  assert.ok(rows[0].includes("找到了吗？") && rows[1].includes("林汐撑开旧伞。") && rows[2].includes("再找一次。"));
  await fill(".comic-drama-shot-timing label:first-child input", "特写");
  await fill('.comic-drama-shot-timing input[type="number"]', "3.25");
  await cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: false });
  await waitFor(() => window.innerWidth === 390);
  await page(async () => {
    const dialog = document.querySelector(".comic-drama-shot-review");
    await Promise.all(dialog.getAnimations().map(animation => animation.finished));
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
  assert.ok(
    await page(() => {
      const dialog = document.querySelector(".comic-drama-shot-review");
      return dialog.scrollWidth <= dialog.clientWidth + 1 && dialog.getBoundingClientRect().right <= innerWidth;
    }),
    "Narrow shot review fits the viewport",
  );
  await cdp("Emulation.setDeviceMetricsOverride", { width: 1440, height: 960, deviceScaleFactor: 1, mobile: false });
  // Keep the two spoken shots. Reopen the plan to fill the action between them without moving the spoken shots.
  await click(".comic-drama-review-row:nth-of-type(2) .comic-drama-check-label [role=checkbox]");
  await click(".comic-drama-match [role=checkbox]");
  await click('[role="dialog"] button', locale["comicDrama.applyShots"].replace("{0}", "2"));
  // Applying from the script tab navigates to a new editor after the dialog closes.
  await waitFor(
    () =>
      !document.querySelector(".comic-drama-shot-review") &&
      new URL(location.href).searchParams.get("view") === "shots" &&
      document.querySelectorAll(".comic-drama-index ol button[aria-pressed]").length === 2,
  );
  await click("button", locale["comicDrama.planShots"]);
  await waitFor(() => document.querySelectorAll(".comic-drama-review-row").length === 1);
  await click('[role="dialog"] button', locale["comicDrama.applyShots"].replace("{0}", "1"));
  await waitFor(() =>
    document.querySelector(".comic-drama-index ol button[aria-pressed=true]")?.textContent.includes("林汐撑开旧伞。"),
  );
  await click("button", locale["comicDrama.matchAssets"]);
  await waitFor(() => document.querySelectorAll(".comic-drama-review-row").length === 1);
  await click('[role="dialog"] button', locale["comicDrama.applyMatches"].replace("{0}", "1"));
  await click("button", locale["comicDrama.save"]);
  await waitFor(() => document.querySelector(".comic-drama-save-state")?.textContent === "已保存");
  const saved = await get(path);
  const [scene, prop] = saved.document.references;
  const episode = saved.document.episodes[1];
  assert.equal(episode.shots.length, 3);
  const [question, action, reply] = episode.shots;
  assert.deepEqual(episode.scenes[0].actionRowsBeforeLines, [0, 1]);
  assert.equal(question.framing, "特写");
  assert.equal(question.durationMs, 3250);
  assert.deepEqual(question.lineIds, [episode.scenes[0].lines[0].id]);
  assert.deepEqual(reply.lineIds, [episode.scenes[0].lines[1].id]);
  assert.equal(action.description, "林汐撑开旧伞。");
  assert.deepEqual(action.lineIds, []);
  assert.deepEqual(scene.aliases, ["南站"]);
  assert.equal(prop.description, "保持雨夜色调");
  assert.deepEqual(action.referenceVersionIds, [scene.versionId, prop.versionId]);
  assert.deepEqual(question.referenceVersionIds, [scene.versionId]);
  assert.deepEqual(reply.referenceVersionIds, [scene.versionId]);
  for (const shot of episode.shots)
    assert.deepEqual(shot.characterLooks, [{ characterId, characterVersion: 1, lookId }]);
  assert.deepEqual(saved.document.episodes[0], first);
  assert.deepEqual(await get(`${path}/operations?episodeId=${episodeId}`), []);
  await click("button", locale["comicDrama.batchSelect"]);
  await waitFor(() => document.querySelectorAll('fieldset [role="checkbox"][aria-checked="true"]').length === 3);
  assert.deepEqual(await get(`${path}/operations?episodeId=${episodeId}`), []);
  await click("button", locale["comicDrama.progress"]);
  await waitFor(() => document.querySelectorAll(".comic-production-issues li").length === 5);
  await cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: false });
  await waitFor(() => window.innerWidth === 390);
  assert.ok(
    await page(() =>
      [".comic-production", ".comic-production-episodes", ".comic-production-detail"].every(selector => {
        const panel = document.querySelector(selector);
        return panel && panel.scrollWidth <= panel.clientWidth + 2;
      }),
    ),
    "The production overview must fit the narrow dialog",
  );
  await click(".comic-production-issues li:nth-child(5) button");
  await waitFor(id => document.activeElement?.closest("li")?.id === `comic-script-line-${id}`, reply.lineIds[0]);
  assert.equal(await page(() => document.activeElement.value), "再找一次。");
  await cdp("Emulation.setDeviceMetricsOverride", { width: 1440, height: 960, deviceScaleFactor: 1, mobile: false });
  await click("button", locale["comicDrama.progress"]);
  await click(".comic-production-issues li:nth-child(3) button");
  await waitFor(id => new URLSearchParams(location.search).get("shot") === id, reply.id);
  assert.deepEqual(await get(`${path}/operations?episodeId=${episodeId}`), []);
  await cdp("Page.reload");
  await waitFor(() => document.querySelectorAll(".comic-drama-reference-tags li").length === 2);
}

async function closeDialog() {
  for (const type of ["keyDown", "keyUp"])
    await cdp("Input.dispatchKeyEvent", { type, key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
  await waitFor(() => !document.querySelector('[role="dialog"]'));
}

async function checkDelivery(version) {
  const stem = `EP01_v${String(version).padStart(2, "0")}_1080P`;
  await click(".comic-drama-export button", locale["comicDrama.viewArchivedCaptions"]);
  await waitFor(file => document.querySelector(".comic-drama-export a[download]")?.download === file, stem + ".mp4");
  await page(() => {
    window.showSaveFilePicker = undefined;
    const native = URL.createObjectURL;
    URL.createObjectURL = blob => {
      if (blob.type === "application/zip") window.testArchive = blob;
      return native(blob);
    };
  });
  await click("button", locale["comicDrama.progress"]);
  await click(".comic-production button", locale["comicDrama.seasonPartial"].replace("{0}", "1"));
  await waitFor(() => !!window.testArchive || !!document.querySelector(".comic-production [role=alert]"));
  const archive = await page(async () => {
    if (!window.testArchive) return { error: document.querySelector(".comic-production")?.innerText };
    const bytes = new Uint8Array(await window.testArchive.slice(-4096).arrayBuffer());
    return { size: window.testArchive.size, tail: new TextDecoder().decode(bytes) };
  });
  assert.ok(archive.size > 4096, archive.error);
  for (const file of [stem + ".mp4", stem + ".srt", "EP01/cover.png", "EP01.txt", "EP01.csv"])
    assert.ok(archive.tail.includes(file), file);
  assert.ok(!archive.tail.includes("EP02/"));
  await closeDialog();
}

async function checkStudio(path) {
  const before = await get(path);
  const episode = before.document.episodes[1];
  const outline = "保留这张票，等雨停再出发。";
  await fill(".comic-drama-episode-fields textarea", outline);
  await waitFor(
    async (path, outline) => (await (await fetch(path)).json()).document.episodes[1].outline === outline,
    path,
    outline,
  );
  const auto = await get(path);
  assert.equal(auto.version, before.version + 1);
  await click("button", locale["comicDrama.progress"]);
  await waitFor(() => document.querySelector(".comic-production-episodes")?.innerText.includes("需重新导出"));
  await click(".comic-production [role=tab]", locale["comicDrama.costTitle"]);
  await fill('.comic-cost-fields input[inputmode="decimal"]', "126.50");
  await click(".comic-production button", locale["comicDrama.costAddBudget"]);
  await closeDialog();
  await click("button", locale["comicDrama.save"]);
  await waitFor(() => document.querySelector(".comic-drama-save-state")?.textContent === "已保存");
  const budget = await get(path);
  assert.equal(budget.document.budgets[0].amount, "126.50");
  await click("[role=tab]", locale["comicDrama.shots"]);
  await click("button", locale["comicDrama.screenTitle"]);
  await waitFor(() => document.querySelectorAll(".comic-screening-wall li").length === 3);
  await click(".comic-screening-wall li:nth-child(3) [role=checkbox]");
  await fill(".comic-screening input[maxlength='500']", "伞的位置需要复核");
  await click(".comic-screening button", locale["comicDrama.screenMark"]);
  await waitFor(() => document.querySelector(".comic-screening input[maxlength='500']")?.value === "");
  await closeDialog();
  await click("[role=tab]", locale["comicDrama.edit"]);
  await click("button", locale["comicDrama.splitTitle"]);
  await setNumericControl("[role=dialog] input[type=number]", 2);
  await click("[role=dialog] button", locale["comicDrama.splitApply"]);
  await waitFor(() => !document.querySelector("[role=dialog]"));
  // Wait for IndexedDB completion, then force a fresh JavaScript context before any server save.
  await waitFor(async () => {
    const db = await new Promise(resolve => {
      const open = indexedDB.open("agenvas-comic-drama");
      open.onsuccess = () => resolve(open.result);
    });
    const copies = await new Promise(resolve => {
      const read = db.transaction("drafts").objectStore("drafts").getAll();
      read.onsuccess = () => resolve(read.result);
    });
    db.close();
    return copies.some(copy => copy.document.episodes.length === 3);
  });
  assert.equal((await get(path)).document.episodes.length, 2);
  const reloading = cdp("Page.reload");
  await new Promise(resolve => setTimeout(resolve, 120));
  await cdp("Page.handleJavaScriptDialog", { accept: true }).catch(error => {
    if (!String(error).includes("No dialog")) throw error;
  });
  await reloading;
  await click("button", locale["comicDrama.backupRecover"]);
  await click("button", locale["comicDrama.save"]);
  await waitFor(() => document.querySelector(".comic-drama-save-state")?.textContent === "已保存");
  const recovered = await get(path);
  const pieces = recovered.document.episodes.slice(1);
  assert.equal(pieces.length, 2);
  assert.deepEqual(
    pieces.flatMap(part => part.shots),
    episode.shots,
  );
  assert.deepEqual(
    pieces.flatMap(part => part.reviews ?? []).map(item => [item.shotId, item.reason]),
    [[episode.shots[2].id, "伞的位置需要复核"]],
  );
  assert.deepEqual(await get(`${path}/operations?episodeId=${pieces[1].id}`), []);
  await cdp("Page.reload");
  await waitFor(() => !!document.querySelector(".comic-drama-edit"));
  assert.ok(!(await page(label => document.body.innerText.includes(label), locale["comicDrama.backupFound"])));
}

async function checkEpisodeMerge(path) {
  const before = await get(path);
  const [first, second] = before.document.episodes;
  const outline = "旅人发现了夹在车票里的信。";
  const handoff = "信上的日期正好是明天。";
  await click("[role=tab]", locale["comicDrama.story"]);
  await waitFor(id => new URLSearchParams(location.search).get("episode") === id, second.id);
  await fill(".comic-drama-episode-fields textarea", outline);
  await waitFor(
    label => document.querySelector(".comic-drama-save-state")?.textContent === label,
    locale["common.unsavedChanges"],
  );
  // Publish a separate first-episode change while the editor holds an unsaved second episode.
  const changed = await page(
    async (path, handoff) => {
      const csrf = await fetch("/api/v1/auth/csrf").then(response => response.json());
      const saved = await fetch(path).then(response => response.json());
      saved.document.episodes[0].handoff = handoff;
      const response = await fetch(path, {
        method: "PUT",
        headers: { "Content-Type": "application/json", [csrf.headerName]: csrf.token },
        body: JSON.stringify({ expectedVersion: saved.version, document: saved.document }),
      });
      if (!response.ok) throw new Error(`Concurrent save failed (${response.status})`);
      return response.json();
    },
    path,
    handoff,
  );
  assert.equal(changed.version, before.version + 1);
  await click("button", locale["comicDrama.compareSaved"]);
  await click('[role="dialog"] button', locale["comicDrama.mergeDraft"]);
  assert.equal((await get(path)).version, changed.version);
  await click("button", locale["comicDrama.save"]);
  await waitFor(
    label => document.querySelector(".comic-drama-save-state")?.textContent === label,
    locale["common.saved"],
  );
  const merged = await get(path);
  assert.equal(merged.version, changed.version + 1);
  assert.deepEqual(merged.document.episodes, [
    { ...first, handoff },
    { ...second, outline },
  ]);
}

async function checkReadOnlyProject(projectId, episodeId, excerpt, originalCaptions) {
  const projectPath = `/api/v1/projects/${projectId}`;
  const project = await get(projectPath);
  const result = await page(
    async (path, expectedVersion) => {
      const csrf = await fetch("/api/v1/auth/csrf").then(response => response.json());
      const response = await fetch(`${path}/archive`, {
        method: "POST",
        headers: { "Content-Type": "application/json", [csrf.headerName]: csrf.token },
        body: JSON.stringify({ expectedVersion }),
      });
      return { status: response.status, project: await response.json() };
    },
    projectPath,
    project.version,
  );
  assert.equal(result.status, 200);
  assert.equal(result.project.status, "ARCHIVED");

  const route = new URL(`/projects/${projectId}/comic-drama`, origin);
  route.search = new URLSearchParams({ view: "script", episode: episodeId }).toString();
  await cdp("Page.navigate", { url: route.href });
  await waitFor(text => document.body?.innerText.includes(text), locale["comicDrama.archived"]);
  await click("[role=tab]", locale["comicDrama.script"]);
  await checkSource(excerpt);
  await page(() => {
    const native = window.fetch;
    window.fetch = async (input, init) => {
      const response = await native(input, init);
      if (typeof input === "string" && input.endsWith("/video-compositions/preview")) {
        window.comicDramaArchivedPreviewStatus = response.status;
      }
      return response;
    };
  });
  await click("[role=tab]", locale["comicDrama.edit"]);
  await waitFor(() => window.comicDramaArchivedPreviewStatus !== undefined);
  assert.equal(await page(() => window.comicDramaArchivedPreviewStatus), 200);
  await click("button", locale["video.edit.playComposition"]);
  await waitFor(() => Number(document.querySelector('.comic-drama-preview-controls input[type="range"]').value) > 150);
  await click("button", locale["video.edit.pauseComposition"]);

  const download = await page(() => {
    const link = document.querySelector(".comic-drama-export a[download]");
    return link && !link.closest("[inert]") ? link.href : null;
  });
  assert.ok(download, "An archived project still provides a usable MP4 link");
  assert.equal(
    await page(async href => (await fetch(href, { headers: { Range: "bytes=0-31" } })).status, download),
    206,
  );
  assert.deepEqual(await readArchivedSrt(), originalCaptions);
  assert.ok(
    await page(
      labels =>
        labels.every(
          label =>
            ![...document.querySelectorAll("button:enabled")].some(button => button.textContent.trim() === label),
        ),
      [locale["comicDrama.save"], locale["comicDrama.exportMp4"]],
    ),
  );
}

function findControl(panel, label) {
  const sections = [...document.querySelectorAll(".comic-drama-edit .ui-panel")];
  const section = sections.find(element => element.querySelector(":scope > header h2")?.textContent === panel);
  const fieldLabel = [...(section?.querySelectorAll("label") ?? [])].find(element => element.textContent === label);
  return fieldLabel?.htmlFor || null;
}

async function control(panel, label) {
  await waitFor(findControl, panel, label);
  const id = await page(findControl, panel, label);
  return `[id=${JSON.stringify(id)}]`;
}

async function setNumericControl(selector, value) {
  await waitFor(selector => Boolean(document.querySelector(selector)), selector);
  await page(
    (selector, value) => {
      const input = document.querySelector(selector);
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, String(value));
      input.dispatchEvent(new Event("input", { bubbles: true }));
    },
    selector,
    value,
  );
}

async function checkEditContinuity(path, projectId, episode, exportVersionId) {
  const lastShot = episode.shots.at(-1);
  const firstShot = episode.shots[0];
  const editPanel = locale["video.edit.clipSettings"];
  const captionPanel = locale["video.edit.captionsTab"];
  const musicPanel = locale["video.edit.music"];
  const manualText = "车站的灯还亮着。";
  const resources = `/api/v1/projects/${projectId}/resources`;

  async function chooseExact(kind, versionId) {
    const { items } = await get(`${resources}?kind=${kind}&limit=30`);
    const item = items.find(resource => resource.versionId === versionId);
    assert.ok(item, `Project resource ${kind} has the requested exact version`);
    await waitFor(
      (title, version) =>
        [...document.querySelectorAll('[role="dialog"] .comic-drama-resources button')].some(
          button => button.firstElementChild.textContent === title && button.lastElementChild.textContent === version,
        ),
      item.title,
      `v${item.versionNo}`,
    );
    const label = await page(
      (title, version) =>
        [...document.querySelectorAll('[role="dialog"] .comic-drama-resources button')]
          .find(
            button => button.firstElementChild.textContent === title && button.lastElementChild.textContent === version,
          )
          .textContent.trim(),
      item.title,
      `v${item.versionNo}`,
    );
    await click('[role="dialog"] .comic-drama-resources button', label);
    await waitFor(() => !document.querySelector('[role="dialog"]'));
  }

  const shotsUrl = new URL(`/projects/${projectId}/comic-drama?view=shots&episode=${episode.id}`, origin);
  await cdp("Page.navigate", { url: shotsUrl.href });
  const selectedShotLabel = `${episode.shots.length}. ${lastShot.title}`;
  await click(".comic-drama-index ol button[aria-pressed]", selectedShotLabel);
  await waitFor(
    (id, label) =>
      new URLSearchParams(location.search).get("shot") === id &&
      document.querySelector('.comic-drama-index ol button[aria-pressed="true"]')?.textContent.trim() === label,
    lastShot.id,
    selectedShotLabel,
  );
  await click("button", locale["comicDrama.chooseVideo"]);
  await chooseExact("VIDEO", exportVersionId);
  await click("button", locale["comicDrama.openEdit"]);
  await waitFor(
    id =>
      new URLSearchParams(location.search).get("shot") === id &&
      document.getElementById(`comic-clip-title-${id}`)?.getAttribute("aria-pressed") === "true",
    lastShot.id,
  );
  await click(`[id="comic-source-${lastShot.id}"]`);
  await click('[role="option"]', locale["comicDrama.mediaVideo"]);
  await setNumericControl(await control(editPanel, locale["comicDrama.clipStart"]), 1300);
  await setNumericControl(await control(editPanel, locale["comicDrama.durationMs"]), 4200);
  await click(".comic-drama-edit-list button", locale["comicDrama.moveUp"].replace("{0}", lastShot.title));
  await click(`[id="comic-clip-title-${firstShot.id}"]`);
  await setNumericControl(await control(editPanel, locale["comicDrama.durationMs"]), 5700);

  const musicVersionId = episode.scenes[0].lines[0].audioVersionId;
  await click("button", locale["comicDrama.chooseMusic"]);
  await chooseExact("AUDIO", musicVersionId);
  await setNumericControl(await control(musicPanel, locale["comicDrama.musicVolume"]), 0.4);
  await click("button", locale["video.edit.addSubtitle"]);
  const manualEnd = await control(captionPanel, locale["comicDrama.captionEnd"]);
  const manualTextField = await page(selector => {
    const row = document.querySelector(selector).closest("li");
    return `[id=${JSON.stringify(row.querySelector('input[type="text"], input:not([type])').id)}]`;
  }, manualEnd);
  await fill(manualTextField, manualText);
  await setNumericControl(manualEnd, 2600);
  await setNumericControl(await control(captionPanel, locale["comicDrama.clipStart"]), 1600);
  await click("button", locale["comicDrama.save"]);
  await waitFor(() => document.querySelector(".comic-drama-save-state")?.textContent === "已保存");

  const saved = await get(path);
  const current = saved.document.episodes.find(item => item.id === episode.id);
  const edit = current.edit;
  const originalOrder = episode.edit.clips.map(clip => clip.shotId);
  const swappedOrder = [...originalOrder.slice(0, -2), lastShot.id, originalOrder.at(-2)];
  assert.deepEqual(
    edit.clips.map(clip => clip.shotId),
    swappedOrder,
  );
  assert.equal(edit.clips[0].durationMs, 5700);
  const video = edit.clips.find(clip => clip.shotId === lastShot.id);
  assert.deepEqual(video, {
    shotId: lastShot.id,
    kind: "VIDEO",
    versionId: exportVersionId,
    startMs: 1300,
    durationMs: 4200,
    keepAudio: false,
  });
  assert.equal(edit.musicVersionId, musicVersionId);
  assert.equal(edit.musicVolume, 0.4);
  const manual = edit.captions.find(caption => caption.text === manualText);
  assert.ok(manual);
  assert.equal(manual.startMs, 1600);
  assert.equal(manual.endMs, 2600);

  const editUrl = new URL(
    `/projects/${projectId}/comic-drama?view=edit&episode=${episode.id}&shot=${firstShot.id}`,
    origin,
  );
  await cdp("Page.navigate", { url: editUrl.href });
  await waitFor(
    id =>
      new URLSearchParams(location.search).get("shot") === id &&
      document.getElementById(`comic-clip-title-${id}`)?.getAttribute("aria-pressed") === "true" &&
      document.querySelector(".comic-drama-monitor img")?.naturalWidth > 0,
    firstShot.id,
  );
  const restored = await get(path);
  assert.deepEqual(restored.document.episodes.find(item => item.id === episode.id).edit, edit);
  assert.deepEqual(
    await page(() =>
      [...document.querySelectorAll('button[id^="comic-clip-title-"]')].map(button =>
        button.id.slice("comic-clip-title-".length),
      ),
    ),
    swappedOrder,
  );
  assert.equal(
    await page(
      selector => document.querySelector(selector).valueAsNumber,
      await control(editPanel, locale["comicDrama.durationMs"]),
    ),
    5700,
  );
  assert.equal(
    await page(
      selector => document.querySelector(selector).valueAsNumber,
      await control(musicPanel, locale["comicDrama.musicVolume"]),
    ),
    0.4,
  );
  assert.equal(
    await page(
      selector => document.querySelector(selector).valueAsNumber,
      await control(captionPanel, locale["comicDrama.captionEnd"]),
    ),
    2600,
  );
  assert.equal(
    await page(
      selector => document.querySelector(selector).valueAsNumber,
      await control(captionPanel, locale["comicDrama.clipStart"]),
    ),
    1600,
  );
  assert.ok(
    await page(
      text => [...document.querySelectorAll(".comic-drama-edit input")].some(input => input.value === text),
      manualText,
    ),
  );

  const scrubber = '.comic-drama-preview-controls input[type="range"]';
  const timelineStart = edit.clips
    .slice(0, swappedOrder.indexOf(lastShot.id))
    .reduce((sum, clip) => sum + clip.durationMs, 0);
  assert.equal(await page(() => document.querySelector(".comic-drama-monitor video").getAttribute("src")), null);
  await setNumericControl(scrubber, timelineStart + 700);
  await waitFor(
    (selector, value) => document.querySelector(selector)?.valueAsNumber === value,
    scrubber,
    timelineStart + 700,
  );
  await waitFor(() => {
    const element = document.querySelector(".comic-drama-monitor video");
    return element.readyState >= 2 && !element.seeking && element.paused && Math.abs(element.currentTime - 2) < 0.08;
  });
  await click(`[id="comic-clip-title-${lastShot.id}"]`);
  assert.equal(
    await page(
      selector => document.querySelector(selector).valueAsNumber,
      await control(editPanel, locale["comicDrama.clipStart"]),
    ),
    1300,
  );
  assert.equal(
    await page(
      selector => document.querySelector(selector).valueAsNumber,
      await control(editPanel, locale["comicDrama.durationMs"]),
    ),
    4200,
  );
}

async function readArchivedSrt() {
  await page(() => {
    window.comicDramaSrt = null;
    const native = URL.createObjectURL;
    URL.createObjectURL = blob => {
      if (blob.type.startsWith("application/x-subrip")) void blob.text().then(text => (window.comicDramaSrt = text));
      return native(blob);
    };
  });
  const ready = await page(
    label =>
      [...document.querySelectorAll(".comic-drama-export button")].some(button => button.textContent.trim() === label),
    locale["comicDrama.downloadArchivedSrt"],
  );
  if (!ready) await click(".comic-drama-export button", locale["comicDrama.viewArchivedCaptions"]);
  await click(".comic-drama-export button", locale["comicDrama.downloadArchivedSrt"]);
  await waitFor(() => window.comicDramaSrt !== null);
  return parseSrt(await page(() => window.comicDramaSrt));
}

function parseSrt(text) {
  function milliseconds(timestamp) {
    assert.match(timestamp, /^\d\d:\d\d:\d\d,\d{3}$/);
    const [hours, minutes, seconds, millis] = timestamp.split(/[:,]/).map(Number);
    return ((hours * 60 + minutes) * 60 + seconds) * 1000 + millis;
  }
  return text
    .trimEnd()
    .split("\n\n")
    .map((block, index) => {
      const [number, timing, ...lines] = block.split("\n");
      assert.equal(number, String(index + 1));
      const [start, end] = timing.split(" --> ");
      return { startMs: milliseconds(start), endMs: milliseconds(end), text: lines.join("\n") };
    });
}

try {
  await cdp("Page.addScriptToEvaluateOnNewDocument", {
    source: 'try { localStorage.setItem("agenvas.locale.v1", "zh"); } catch {}',
  });
  await cdp("Emulation.setDeviceMetricsOverride", { width: 1440, height: 960, deviceScaleFactor: 1, mobile: false });
  if (setup.setupRequired) {
    await cdp("Page.navigate", { url: new URL("/setup", origin).href });
    await fill('input[autocomplete="new-password"]', password);
    await click("form button[type=submit]");
    await waitFor(() => location.pathname === "/login");
  } else {
    await cdp("Page.navigate", { url: new URL("/login", origin).href });
  }
  await fill('input[autocomplete="current-password"]', password);
  await click("form button[type=submit]");
  await waitFor(() => location.pathname === "/projects");
  await click(".projects-create-actions button", locale["comicDrama.newProject"]);
  await fill('.projects-create input[data-slot="input"]', `漫剧浏览器验收 ${Date.now()}`);
  await click('.projects-create button[type="submit"]', locale["comicDrama.newProject"]);
  await waitFor(() => /\/projects\/[^/]+\/comic-drama$/.test(location.pathname));
  const projectId = await page(() => location.pathname.split("/")[2]);
  const sampleStart = performance.now();
  await click("button", locale["comicDrama.openExample"]);
  await waitFor(() => document.querySelector(".comic-drama-episode-list")?.children.length === 2);
  const path = `/api/v1/projects/${projectId}/comic-drama`;
  const original = await get(path);
  const first = original.document.episodes[0];
  assert.equal(first.shots.length, 6);
  assert.equal(first.edit.clips.length, 6);
  assert.ok(first.shots.every(shot => shot.imageVersionId));
  assert.ok(first.scenes[0].lines.every(line => line.audioVersionId));
  assert.equal(original.document.episodes[1].shots.length, 0);
  await click("[role=tab]", locale["comicDrama.edit"]);
  await waitFor(() => document.querySelector(".comic-drama-monitor img")?.naturalWidth > 0);
  await click("button", locale["video.edit.playComposition"]);
  await waitFor(() => Number(document.querySelector('.comic-drama-preview-controls input[type="range"]').value) > 150);
  const previewMs = Math.round(performance.now() - sampleStart);
  await click("button", locale["video.edit.pauseComposition"]);
  await click(await control(locale["video.edit.outputSettings"], locale["video.edit.resolution"]));
  await click('[role="option"][data-value="1080P"]');
  await click("#comic-burn-captions");
  assert.equal(await page(() => document.querySelector("#comic-burn-captions").getAttribute("aria-checked")), "false");
  await page(() => {
    const native = window.fetch;
    window.fetch = (input, init) => {
      if (typeof input === "string" && input.endsWith("/comic-drama/exports") && init?.method === "POST") {
        window.comicDramaExportBody = init.body;
      }
      return native(input, init);
    };
  });
  const exportStart = performance.now();
  await click("button", locale["comicDrama.exportMp4"]);
  await waitFor(() => Boolean(document.querySelector(".comic-drama-export a[download]")));
  const exportMs = Math.round(performance.now() - exportStart);
  const originalExports = await get(`${path}/operations?episodeId=${first.id}&kind=EXPORT`);
  assert.equal(originalExports.length, 1);
  assert.equal(originalExports[0].status, "SUCCEEDED");
  const exportBody = await page(() => window.comicDramaExportBody);
  assert.equal(typeof exportBody, "string");
  assert.deepEqual(JSON.parse(exportBody).composition.output, { resolution: "1080P", aspectRatio: "9:16" });
  const duplicateCommand = randomUUID();
  const coalesced = await replayExport(`${path}/exports`, duplicateCommand, exportBody);
  assert.ok(coalesced.status >= 200 && coalesced.status < 300);
  assert.equal(coalesced.view.taskId, originalExports[0].taskId);
  const task = await get(`/api/v1/projects/${projectId}/tasks/${originalExports[0].taskId}`);
  const versions = await get(`/api/v1/projects/${projectId}/artifacts/${task.output.artifactId}/versions`);
  const archived = versions.items.find(version => version.id === originalExports[0].resultVersionId);
  assert.ok(archived, "The completed export has an immutable result version");
  const archive = archived.content.parameters.videoComposition;
  assert.equal(archive.burnCaptions, false);
  assert.deepEqual(
    archive.subtitles.map(cue => cue.text),
    first.scenes[0].lines.map(line => line.text),
    "The unburned export still archives its full subtitle track",
  );
  const video = await page(async () => {
    const result = document.querySelector(".comic-drama-export a[download]");
    const preview = document.createElement("video");
    preview.preload = "auto";
    return new Promise((resolve, reject) => {
      preview.addEventListener(
        "loadeddata",
        () => resolve({ width: preview.videoWidth, height: preview.videoHeight, duration: preview.duration }),
        { once: true },
      );
      preview.addEventListener("error", () => reject(new Error("Cannot decode the archived MP4")), { once: true });
      preview.src = result.href;
    });
  });
  assert.equal(video.width, 1080);
  assert.equal(video.height, 1920);
  assert.ok(video.duration >= 30 && video.duration <= 60, `Unexpected sample duration: ${video.duration}`);

  await cdp("Page.reload");
  await waitFor(() => Boolean(document.querySelector(".comic-drama-export a[download]")));
  await checkDelivery(originalExports[0].basisVersion);
  const source = first.sources[0];
  const excerpt = original.document.chapters
    .find(chapter => chapter.id === source.chapterId)
    .text.slice(source.start, source.end);
  await click("[role=tab]", locale["comicDrama.shots"]);
  await checkSource(excerpt);
  await click("[role=tab]", locale["comicDrama.script"]);
  await checkSource(excerpt);
  await fill(".comic-drama-edit-list textarea", "这把伞怎么会滴水？", 1);
  await click("button", locale["comicDrama.save"]);
  await waitFor(() => document.querySelector(".comic-drama-save-state")?.textContent === "已保存");
  const edited = await get(path);
  assert.equal(edited.document.episodes[0].scenes[0].lines[1].text, "这把伞怎么会滴水？");
  assert.deepEqual(edited.document.episodes[0].shots, first.shots);
  assert.deepEqual(edited.document.episodes[1], original.document.episodes[1]);
  assert.equal((await get(`${path}/operations/${duplicateCommand}`)).taskId, originalExports[0].taskId);
  const reattached = await replayExport(`${path}/exports`, duplicateCommand, exportBody);
  assert.ok(reattached.status >= 200 && reattached.status < 300);
  assert.equal(reattached.view.taskId, originalExports[0].taskId);
  const operationsAfterEdit = await get(`${path}/operations?episodeId=${first.id}`);
  assert.deepEqual(
    operationsAfterEdit.map(item => item.taskId),
    originalExports.map(item => item.taskId),
  );
  await click("[role=tab]", locale["comicDrama.edit"]);
  await waitFor(() => document.body.innerText.includes("台词需要配音或关联镜头"));
  assert.ok(await page(() => Boolean(document.querySelector(".comic-drama-export a[download]"))));
  assert.deepEqual(await readArchivedSrt(), archive.subtitles);
  assert.ok(
    await page(
      label => [...document.querySelectorAll("button")].find(button => button.textContent.trim() === label).disabled,
      locale["comicDrama.exportMp4"],
    ),
  );

  // Move the last sentence across the boundary and update each episode's exact citation separately.
  await click("[role=tab]", locale["comicDrama.story"]);
  // Progress badges arrive separately and change the chapter buttons' positions.
  await waitFor(label => {
    const chapters = document.querySelectorAll(".comic-drama-index ol button[aria-pressed]");
    return chapters.length === 2 && Array.from(chapters).every(button => button.textContent.includes(label));
  }, locale["comicDrama.chapterProgressUnanalyzed"]);
  const [chapterOne, chapterTwo] = edited.document.chapters;
  const boundary = chapterOne.text.lastIndexOf("。", chapterOne.text.length - 2) + 1;
  assert.ok(boundary > 0 && boundary < chapterOne.text.length);
  const boundaryTexts = [chapterOne.text.slice(0, boundary), `${chapterOne.text.slice(boundary)}${chapterTwo.text}`];
  for (const [index, body] of boundaryTexts.entries()) {
    // The editor is shared by both chapters. Verify selection and the loaded
    // source before typing so a fast second edit cannot target the first one.
    const chapterButton = `.comic-drama-index ol li:nth-child(${index + 1}) button[aria-pressed]`;
    if (index > 0) await click(chapterButton);
    await waitFor(
      (selector, text) =>
        document.querySelector(selector)?.getAttribute("aria-pressed") === "true" &&
        document.querySelector("textarea.comic-drama-source-editor")?.value === text,
      chapterButton,
      edited.document.chapters[index].text,
    );
    await fill("textarea.comic-drama-source-editor", body);
    await waitFor(
      (text, state) =>
        document.querySelector("textarea.comic-drama-source-editor")?.value === text &&
        document.querySelector(".comic-drama-save-state")?.textContent === state,
      body,
      locale["common.unsavedChanges"],
    );
  }
  await click("button", locale["comicDrama.save"]);
  await waitFor(() => document.querySelector(".comic-drama-save-state")?.textContent === "已保存");
  const changedChapters = await get(path);
  assert.deepEqual(
    changedChapters.document.chapters.map(chapter => chapter.text),
    boundaryTexts,
  );
  assert.deepEqual(
    changedChapters.document.episodes.map(episode => episode.sources),
    edited.document.episodes.map(episode => episode.sources),
  );
  for (const [index] of boundaryTexts.entries()) {
    await click(`.comic-drama-episode-list li:nth-child(${index + 1}) button[aria-pressed]`);
    await click("button", locale["comicDrama.sourceUpgradeReview"]);
    await waitFor(
      text => document.querySelector('[role="dialog"] .comic-drama-diff section:first-child pre')?.textContent === text,
      edited.document.chapters[index].text,
    );
    await click('[role="dialog"] button', locale["comicDrama.sourceUpgradeWhole"]);
    await click('[role="dialog"] button', locale["comicDrama.sourceUpgradeApply"]);
    await waitFor(() => !document.querySelector('[role="dialog"]'));
  }
  await click("button", locale["comicDrama.save"]);
  await waitFor(() => document.querySelector(".comic-drama-save-state")?.textContent === "已保存");
  const remapped = await get(path);
  for (const [index, chapter] of remapped.document.chapters.entries()) {
    assert.equal(chapter.version, edited.document.chapters[index].version + 1);
    assert.deepEqual(remapped.document.episodes[index].sources, [
      { chapterId: chapter.id, chapterVersion: chapter.version, start: 0, end: boundaryTexts[index].length },
    ]);
  }
  assert.equal(remapped.document.episodes[1].scenes.length, 0);
  await click("[role=tab]", locale["comicDrama.script"]);
  await checkSource(boundaryTexts[1]);
  await checkEditContinuity(path, projectId, remapped.document.episodes[0], originalExports[0].resultVersionId);

  await cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: false });
  await waitFor(() => window.innerWidth === 390);
  assert.ok(
    await page(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 2),
    "Narrow editor has horizontal document overflow",
  );
  await cdp("Emulation.setDeviceMetricsOverride", { width: 1440, height: 960, deviceScaleFactor: 1, mobile: false });
  await checkShotPlanning(path, projectId, remapped.document.episodes[1].id);
  await checkEpisodeMerge(path);
  await checkStudio(path);
  await checkReadOnlyProject(projectId, first.id, boundaryTexts[0], archive.subtitles);
  assert.deepEqual(browser.exceptions, []);
  console.log(
    "Comic drama browser smoke passed: two-chapter remapping, pinned sources, 1080 × 1920 export and SRT, receipt replay, restored clip order and settings, cold paused trim seek, mobile layout, shared assets, screenplay order, timing edits, incremental storyboarding, batch reference matching, untried selection, production overview navigation, independent episode merge, budget, screening, autosave, recovery, episode split, ZIP, archived preview and downloads.",
  );
  console.log(
    `Sample preview ${previewMs} ms, local export ${exportMs} ms, zero manual media transfers and zero automatic generation tasks after edit.`,
  );
} finally {
  await browser.close();
}
