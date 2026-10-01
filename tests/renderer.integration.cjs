const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { chromium } = require(process.env.ATHERCRYPT_PLAYWRIGHT_ROOT
  ? path.join(process.env.ATHERCRYPT_PLAYWRIGHT_ROOT, "playwright") : "playwright");

const root = path.resolve(__dirname, "../dist/renderer");
const proof = fs.mkdtempSync(path.join(os.tmpdir(), "athercrypt-ui-proof-"));
const server = http.createServer((request, response) => {
  const file = path.resolve(root, `.${new URL(request.url, "http://localhost").pathname === "/" ? "/index.html" : new URL(request.url, "http://localhost").pathname}`);
  if (!file.startsWith(root + path.sep) || !fs.existsSync(file)) {
    response.writeHead(404); response.end(); return;
  }
  response.setHeader("Content-Type", { ".html": "text/html", ".js": "text/javascript", ".css": "text/css" }[path.extname(file)] || "application/octet-stream");
  response.end(fs.readFileSync(file));
});

function fixture({ stage = "complete" } = {}) {
  const subscribers = {};
  const subscribe = (name) => (callback) => { subscribers[name] = callback; return () => {}; };
  const status = {
    setupComplete: stage === "complete", remoteConfigured: stage !== "clean",
    folderReady: stage !== "clean", rapsheetKeyConfigured: ["final", "complete"].includes(stage),
    encryptedStorageReady: ["final", "complete"].includes(stage), winFspInstalled: true,
    startupInstalled: false, storageMode: "cloud-vfs",
  };
  const profiles = { ok: true, activeId: "legacy", onboardingComplete: stage === "complete", profiles: [
    { id: "legacy", name: "Drive 1", ready: stage === "complete" },
    { id: "fixture-2", name: "Second account", ready: true },
  ] };
  const mount = { mounted: false, mounting: false, checkingUsb: false, manualLockOnly: false, sessionEndsAt: 0, state: "idle" };
  const keys = [1, 2, 3].map((index) => ({ id: String(index), index, detected: index === 1, detectedDrive: index === 1 ? "E:\\" : "" }));
  let removed = false;
  const calls = [];
  window.__fixture = { status, calls, subscribers, mount };
  window.rapsheet = {
    initialSetupComplete: status.setupComplete,
    diagnostics: { export: async () => ({ ok: true, message: "Report saved." }), reportRendererEvent: async (code) => calls.push(code) },
    profiles: {
      list: async () => profiles, onChanged: subscribe("profile"),
      create: async () => ({ ok: false, message: "Fixture: no real account." }),
      select: async () => profiles,
      rename: async (id, name) => {
        profiles.profiles.find((profile) => profile.id === id).name = name;
        const payload = { ...profiles };
        subscribers.profile?.(payload);
        return payload;
      },
      finishOnboarding: async () => { profiles.onboardingComplete = true; return { ...profiles }; },
      disconnect: async (id) => { calls.push(`disconnect:${id}`); return { ok: false, message: "Fixture disconnect blocked." }; },
    },
    getSessionDuration: async () => 60,
    setSessionDuration: async (durationMin) => ({ ok: true, durationMin }),
    getStorageMode: async () => ({ ok: true, storageMode: status.storageMode }),
    setStorageMode: async (mode) => { status.storageMode = mode; calls.push(mode); return { ok: true, storageMode: mode }; },
    getMountStatus: async () => ({ ...mount }),
    getUsbKeyStatus: async () => ({ ok: true, profileId: "legacy", maxKeys: 3, keyCount: keys.length, keys: [...keys], removableDrives: removed ? [] : ["E:\\"], trustedUsbPresent: false, usbUnlockReady: false }),
    removeUsbKey: async (id) => { keys.splice(keys.findIndex((key) => key.id === id), 1); removed = true; return { ok: true }; },
    unlock: async (_password, options) => {
      mount.mounting = true;
      await new Promise((resolve) => setTimeout(resolve, 200));
      Object.assign(mount, { mounted: true, mounting: false, drive: "R:", state: "mounted", manualLockOnly: options.manualLockOnly, sessionEndsAt: options.manualLockOnly ? 0 : Date.now() + 300000, sessionDurationMs: 300000 });
      return { ok: true, ...mount };
    },
    lockSession: async () => { mount.mounted = false; mount.state = "idle"; return { ok: true }; },
    openMountedDrive: async () => ({ ok: true }),
    onAutoMounted: subscribe("mounted"), onAutoMountState: subscribe("state"), onAutoLocked: subscribe("locked"),
    onSessionExpired: subscribe("expired"), onDriveUnmounted: subscribe("unmounted"), onSyncState: subscribe("sync"),
    setup: {
      getStatus: async () => ({ ...status }),
      setStartupEnabled: async (enabled) => { status.startupInstalled = enabled; return { ok: true }; },
      connectGoogleDrive: async () => { status.remoteConfigured = true; return { ok: true }; },
      prepareGoogleDrive: async () => { status.folderReady = true; return { ok: true }; },
      setRapsheetKey: async () => { status.rapsheetKeyConfigured = true; return { ok: true }; },
      encryptStorage: async () => { status.encryptedStorageReady = true; return { ok: true }; },
      installUsbKey: async () => ({ ok: true }), installWinFsp: async () => ({ ok: true }),
      cancelConnect: async () => ({ ok: true }),
      complete: async () => { status.setupComplete = true; return { ok: true }; },
    },
    resizeWindow: async () => {}, closeWindow: async () => {},
  };
}

async function capture(page, name) {
  const panel = page.locator(".rapsheet");
  const box = await panel.boundingBox();
  assert.equal(box.width, 560);
  assert.equal(box.height, 320);
  const faults = await page.evaluate(() => {
    const faults = [];
    for (const element of document.querySelectorAll("button, input, select, .key-manager-body, .settings-body, .session-actions")) {
      if (!element.getClientRects().length) continue;
      const rect = element.getBoundingClientRect();
      if (rect.top < 0 || rect.bottom > 320 || rect.left < 0 || rect.right > 560) faults.push(`${element.tagName}.${element.className}: outside window`);
      if (element.tagName === "BUTTON" && (element.scrollWidth > element.clientWidth + 1 || element.scrollHeight > element.clientHeight + 1)) faults.push(`Button clipped: ${element.textContent}`);
    }
    return faults;
  });
  assert.deepEqual(faults, [], `${name}: ${faults.join(", ")}`);
  assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector("h1")).fontFamily.includes("Segoe")), true, "Stylesheet did not load.");
  await page.screenshot({ path: path.join(proof, `${name}.png`) });
}

async function main() {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${server.address().port}/`;
  const browser = await chromium.launch({ channel: process.env.ATHERCRYPT_TEST_BROWSER || "msedge", headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 560, height: 320 }, deviceScaleFactor: 1 });
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.addInitScript(fixture);
    await page.goto(url);
    await page.getByRole("button", { name: "UNLOCK", exact: true }).waitFor();
    assert.equal(await page.locator("label[for='rapsheet-key']").count(), 0);
    await capture(page, "password");
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    const settings = page.getByRole("dialog", { name: "AtherCrypt settings" });
    assert.equal(await settings.getByText("DISCONNECT ACCOUNT").count(), 0);
    await settings.getByRole("checkbox", { name: "Cloud VFS" }).uncheck();
    await page.waitForFunction(() => window.__fixture.status.storageMode === "local-copy");
    await settings.getByRole("checkbox", { name: "Cloud VFS" }).check();
    await capture(page, "settings");
    await page.getByRole("button", { name: "Close settings" }).click();
    await page.getByRole("button", { name: /^Drive manager,/ }).click();
    await page.getByRole("button", { name: "Rename Drive 1" }).click();
    await page.getByRole("textbox", { name: "Drive name", exact: true }).fill("Renamed vault");
    await page.getByRole("button", { name: "Save Drive name" }).click();
    await page.getByRole("button", { name: "Rename Renamed vault" }).waitFor();
    assert.equal(await page.getByRole("button", { name: "Close Drive manager" }).isVisible(), true, "Rename closed Drive Manager.");
    await page.getByRole("button", { name: "Disconnect Second account" }).click();
    await capture(page, "disconnect");
    await page.getByRole("button", { name: "CANCEL", exact: true }).click();
    await page.getByRole("button", { name: "Close Drive manager" }).click();
    await page.locator("#rapsheet-key").fill("fixture-password");
    await page.evaluate(() => {
      window.__flash = false;
      let sawProcessing = false;
      new MutationObserver(() => {
        if (document.querySelector(".process-panel")) sawProcessing = true;
        if (sawProcessing && document.querySelector("#rapsheet-key")) window.__flash = true;
      }).observe(document.getElementById("root"), { childList: true, subtree: true });
    });
    await page.getByRole("button", { name: "UNLOCK", exact: true }).click();
    await page.getByText("ATHERCRYPT MOUNTED", { exact: true }).waitFor();
    assert.equal(await page.evaluate(() => window.__flash), false, "Password page flashed during mount.");
    await page.waitForTimeout(1400);
    assert.ok(Number(await page.locator(".time-track").getAttribute("value")) < 100, "Session timer bar did not decrease.");
    await capture(page, "mounted");
    await page.getByRole("button", { name: "KEYS", exact: true }).click();
    await capture(page, "keys-add");
    await page.getByRole("tab", { name: "REGISTERED" }).click();
    await page.getByRole("button", { name: "Remove USB key 2" }).click();
    await page.getByText("USB key removed.").waitFor();
    await capture(page, "keys-removed");
    await page.getByRole("button", { name: "Close key manager" }).click();
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    assert.equal(await page.getByRole("checkbox", { name: "Cloud VFS" }).isDisabled(), true);
    await page.getByRole("button", { name: "Close settings" }).click();
    await page.getByRole("button", { name: "LOCK", exact: true }).click();
    await page.getByRole("button", { name: "UNLOCK", exact: true }).waitFor();
    assert.deepEqual(errors, []);

    const firstRun = await browser.newPage({ viewport: { width: 560, height: 320 } });
    firstRun.on("pageerror", (error) => errors.push(error.message));
    await firstRun.addInitScript(fixture, { stage: "clean" });
    await firstRun.goto(url);
    await firstRun.getByRole("button", { name: "CONNECT GOOGLE DRIVE" }).waitFor();
    assert.equal(await firstRun.locator("#rapsheet-key").count(), 0);
    await capture(firstRun, "setup-connect");
    await firstRun.getByRole("button", { name: "CONNECT GOOGLE DRIVE" }).click();
    await firstRun.locator("#setup-key").waitFor();
    assert.equal(await firstRun.getByRole("checkbox", { name: "Start with Windows" }).count(), 0);
    await firstRun.locator("#setup-key").fill("fixture-new-password");
    await firstRun.getByLabel("Confirm AtherCrypt key").fill("fixture-new-password");
    await capture(firstRun, "setup-password");
    await firstRun.getByRole("button", { name: "CONTINUE", exact: true }).click();
    await firstRun.getByRole("button", { name: "FINISH DRIVE SETUP" }).waitFor();
    await firstRun.getByRole("checkbox", { name: "Start with Windows" }).check();
    await capture(firstRun, "setup-final");
    await firstRun.getByRole("button", { name: "FINISH DRIVE SETUP" }).click();
    await firstRun.getByRole("button", { name: "ADD ANOTHER DRIVE" }).waitFor();
    await firstRun.getByRole("button", { name: "CONTINUE", exact: true }).click();
    await firstRun.getByRole("button", { name: "UNLOCK", exact: true }).waitFor();
    assert.deepEqual(errors, []);
    for (const target of [page, firstRun]) {
      assert.equal(await target.evaluate(() => window.__fixture.calls.some((code) => /^(csp-|renderer-error|renderer-rejection)/.test(code))), false);
    }
    console.log(`Renderer workflow fixtures passed. Screenshots: ${proof}`);
  } finally {
    await browser.close();
  }
}

main().catch((error) => { console.error(error); process.exitCode = 1; }).finally(() => server.close());
