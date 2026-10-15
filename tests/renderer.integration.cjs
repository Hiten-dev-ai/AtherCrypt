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

function fixture({ stage = "complete", driveCount = 2, activeSecond = false, publisherConfigured = true, storageMode = "cloud-vfs" } = {}) {
  const subscribers = {};
  const subscribe = (name) => (callback) => { subscribers[name] = callback; return () => {}; };
  const status = {
    setupComplete: stage === "complete", remoteConfigured: stage !== "clean",
    folderReady: stage !== "clean", rapsheetKeyConfigured: ["final", "complete"].includes(stage),
    encryptedStorageReady: ["final", "complete"].includes(stage), winFspInstalled: true,
    startupInstalled: false, storageMode,
  };
  const profiles = { ok: true, activeId: activeSecond ? "fixture-2" : "legacy", onboardingComplete: stage === "complete", profiles: [
    { id: "legacy", name: "Drive 1", ready: stage === "complete" },
    { id: "fixture-2", name: "Second account", ready: true },
  ].slice(0, driveCount) };
  const mount = { mounted: false, mounting: false, checkingUsb: false, manualLockOnly: false, sessionEndsAt: 0, state: "idle" };
  const keys = [1, 2, 3].map((index) => ({ id: String(index), index, detected: index === 1, detectedDrive: index === 1 ? "E:\\" : "" }));
  let removed = false;
  let source = "shared";
  const calls = [];
  window.__fixture = { status, calls, subscribers, mount, profiles, oauthResult: { ok: true, message: "Google Drive sign-in updated." } };
  window.rapsheet = {
    initialSetupComplete: status.setupComplete,
    googleOAuth: {
      getStatus: async () => ({ ok: true, connected: status.remoteConfigured, source, publisherConfigured }),
      reconnect: async () => { calls.push("oauth-reconnect"); return window.__fixture.oauthResult; },
      usePublisher: async () => { calls.push("oauth-publisher"); if (window.__fixture.oauthResult.ok) source = "athercrypt"; return window.__fixture.oauthResult; },
      useCustom: async (clientKey, secret) => {
        calls.push({ clientKey, secret, storageMode: status.storageMode });
        const response = window.__fixture.deferOAuth ? await new Promise(resolve => { window.__fixture.finishOAuth = resolve; }) : window.__fixture.oauthResult;
        if (response.ok) { source = "custom"; status.remoteConfigured = true; }
        return response;
      },
    },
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
      disconnect: async (id) => {
        calls.push(`disconnect:${id}`);
        profiles.profiles = profiles.profiles.filter((profile) => profile.id !== id);
        if (!profiles.profiles.length) {
          profiles.profiles = [{ id: "fresh-fixture", name: "Drive 1", ready: false }];
          profiles.activeId = "fresh-fixture";
          profiles.onboardingComplete = false;
          Object.assign(status, { setupComplete: false, remoteConfigured: false, folderReady: false, rapsheetKeyConfigured: false, encryptedStorageReady: false });
        } else if (profiles.activeId === id) profiles.activeId = profiles.profiles[0].id;
        const payload = { ...profiles };
        subscribers.profile?.(payload);
        return payload;
      },
    },
    getSessionDuration: async () => 60,
    setSessionDuration: async (durationMin) => ({ ok: true, durationMin }),
    getStorageMode: async () => ({ ok: true, storageMode: status.storageMode }),
    setStorageMode: async (mode) => { status.storageMode = mode; calls.push(mode); return { ok: true, storageMode: mode }; },
    getMountStatus: async () => ({ ...mount }),
    getUsbKeyStatus: async () => ({ ok: true, profileId: profiles.activeId, maxKeys: 3, keyCount: keys.length, keys: [...keys], removableDrives: removed ? [] : ["E:\\"], trustedUsbPresent: false, usbUnlockReady: false }),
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
      installUsbKey: async () => ({ ok: true }), openWinFspDownload: async () => ({ ok: true }),
      cancelConnect: async () => { calls.push("oauth-cancel"); window.__fixture.finishOAuth?.({ ok: false, cancelled: true, message: "Sign-in cancelled. Existing connection was kept." }); return { ok: true }; },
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
  const coveredGoogleControls = await page.evaluate(() => {
    const body = document.querySelector(".google-panel .settings-body");
    if (!body) return [];
    const bounds = body.getBoundingClientRect();
    return Array.from(body.querySelectorAll('button, input:not([type="checkbox"])')).filter(element => {
      const rect = element.getBoundingClientRect();
      const top = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
      return rect.bottom > bounds.bottom + 1 || !element.contains(top);
    }).map(element => element.id || element.textContent);
  });
  assert.deepEqual(coveredGoogleControls, [], `${name}: Google controls are obscured`);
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
    await settings.getByRole("button", { name: "GOOGLE CONNECTION", exact: true }).click();
    const connection = page.getByRole("dialog", { name: "Google connection" });
    assert.equal(await connection.getByRole("textbox").count(), 0);
    assert.equal(await connection.getByRole("button", { name: "IMPORT CLIENT JSON" }).isVisible(), false);
    await capture(page, "google-connection");
    await connection.getByRole("checkbox", { name: "Use my key", exact: true }).check();
    assert.equal(await connection.getByRole("button", { name: "SIGN IN WITH GOOGLE", exact: true }).isDisabled(), true);
    await connection.getByLabel("Client key", { exact: true }).fill("123456789-fixture.apps.googleusercontent.com");
    assert.equal(await connection.getByRole("button", { name: "SIGN IN WITH GOOGLE", exact: true }).isDisabled(), true);
    await connection.getByLabel("Secret", { exact: true }).fill("fixture-secret");
    assert.equal(await connection.getByLabel("Secret", { exact: true }).getAttribute("type"), "password");
    await capture(page, "google-my-key");
    await page.evaluate(() => { window.__fixture.deferOAuth = true; });
    await connection.getByRole("button", { name: "SIGN IN WITH GOOGLE", exact: true }).click();
    await connection.getByRole("button", { name: "CANCEL SIGN-IN", exact: true }).waitFor();
    assert.equal(await connection.getByRole("checkbox", { name: "Use my key", exact: true }).isDisabled(), true);
    assert.equal(await connection.getByLabel("Secret", { exact: true }).isDisabled(), true);
    await capture(page, "google-sign-in-pending");
    await connection.getByRole("button", { name: "CANCEL SIGN-IN", exact: true }).click();
    await connection.getByText("Sign-in cancelled. Existing connection was kept.", { exact: true }).waitFor();
    assert.equal(await page.evaluate(() => window.__fixture.calls.includes("oauth-cancel")), true);
    assert.equal(await page.evaluate(() => window.__fixture.status.setupComplete), true);
    assert.equal(await connection.getByText("Using older shared key", { exact: true }).isVisible(), true);
    await page.getByRole("button", { name: "Close Google connection" }).click();
    await page.getByRole("button", { name: "Settings", exact: true }).click();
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
    await firstRun.addInitScript(fixture, { stage: "clean", driveCount: 1 });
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
    await firstRun.getByRole("button", { name: /^Drive manager,/ }).click();
    await firstRun.getByRole("button", { name: "Disconnect Drive 1" }).click();
    await firstRun.getByRole("button", { name: "DISCONNECT", exact: true }).click();
    await firstRun.getByRole("button", { name: "CONNECT GOOGLE DRIVE" }).waitFor();
    assert.equal(await firstRun.getByRole("button", { name: "Close Drive manager" }).count(), 0);
    assert.equal(await firstRun.evaluate(() => window.__fixture.profiles.activeId), "fresh-fixture");
    await capture(firstRun, "disconnect-last-setup");

    const secondDrive = await browser.newPage({ viewport: { width: 560, height: 320 } });
    secondDrive.on("pageerror", (error) => errors.push(error.message));
    await secondDrive.addInitScript(fixture, { activeSecond: true });
    await secondDrive.goto(url);
    await secondDrive.getByRole("button", { name: "UNLOCK", exact: true }).waitFor();
    await secondDrive.getByRole("button", { name: /^Drive manager,/ }).click();
    await secondDrive.getByRole("button", { name: "Disconnect Second account" }).click();
    await secondDrive.getByRole("button", { name: "DISCONNECT", exact: true }).click();
    await secondDrive.getByRole("button", { name: "UNLOCK", exact: true }).waitFor();
    await capture(secondDrive, "disconnect-second-return");
    assert.equal(await secondDrive.getByRole("button", { name: "CONNECT GOOGLE DRIVE" }).count(), 0);
    assert.equal(await secondDrive.getByRole("button", { name: "Drive manager, Drive 1 selected" }).isVisible(), true);
    await secondDrive.getByRole("button", { name: /^Drive manager,/ }).click();
    assert.equal(await secondDrive.getByRole("button", { name: "Disconnect Second account" }).count(), 0);

    const missingClient = await browser.newPage({ viewport: { width: 560, height: 320 } });
    missingClient.on("pageerror", (error) => errors.push(error.message));
    await missingClient.addInitScript(fixture, { stage: "clean", driveCount: 1, publisherConfigured: false });
    await missingClient.goto(url);
    await missingClient.getByRole("button", { name: "CONNECT GOOGLE DRIVE" }).waitFor();
    await missingClient.getByRole("button", { name: "Settings", exact: true }).click();
    await missingClient.getByRole("button", { name: "GOOGLE CONNECTION", exact: true }).click();
    assert.equal(await missingClient.getByRole("button", { name: "SIGN IN WITH GOOGLE", exact: true }).isDisabled(), true);
    await missingClient.getByRole("checkbox", { name: "Use my key", exact: true }).check();
    await capture(missingClient, "publisher-not-configured");
    const personalKeys = [];
    for (const storageMode of ["local-copy", "cloud-vfs"]) {
      const personalKey = await browser.newPage({ viewport: { width: 560, height: 320 } });
      personalKeys.push(personalKey);
      personalKey.on("pageerror", (error) => errors.push(error.message));
      await personalKey.addInitScript(fixture, { publisherConfigured: false, storageMode });
      await personalKey.goto(url);
      await personalKey.getByRole("button", { name: "Settings", exact: true }).click();
      await personalKey.getByRole("button", { name: "GOOGLE CONNECTION", exact: true }).click();
      await personalKey.getByRole("checkbox", { name: "Use my key", exact: true }).check();
      await personalKey.getByLabel("Client key", { exact: true }).fill("123456789-fixture.apps.googleusercontent.com");
      await personalKey.getByLabel("Secret", { exact: true }).fill("fixture-secret");
      await capture(personalKey, `google-my-key-${storageMode}`);
      await personalKey.getByRole("button", { name: "SIGN IN WITH GOOGLE", exact: true }).click();
      await personalKey.getByText("Using my key", { exact: true }).waitFor();
      assert.deepEqual(await personalKey.evaluate(() => window.__fixture.calls.find(call => typeof call === "object")), { clientKey: "123456789-fixture.apps.googleusercontent.com", secret: "fixture-secret", storageMode });
      assert.equal(await personalKey.getByLabel("Secret", { exact: true }).inputValue(), "");
      await personalKey.getByRole("button", { name: "Close Google connection" }).click();
      await personalKey.getByRole("button", { name: "Settings", exact: true }).click();
      await personalKey.getByRole("button", { name: "GOOGLE CONNECTION", exact: true }).click();
      assert.equal(await personalKey.getByRole("checkbox", { name: "Use my key", exact: true }).isChecked(), true);
      await personalKey.getByRole("button", { name: "SIGN IN WITH GOOGLE", exact: true }).click();
      await personalKey.waitForFunction(() => window.__fixture.calls.includes("oauth-reconnect"));
      await personalKey.getByRole("checkbox", { name: "Use my key", exact: true }).uncheck();
      assert.equal(await personalKey.getByLabel("Client key", { exact: true }).count(), 0);
      assert.equal(await personalKey.getByRole("button", { name: "SIGN IN WITH GOOGLE", exact: true }).isDisabled(), true);
    }
    assert.deepEqual(errors, []);
    for (const target of [page, firstRun, secondDrive, missingClient, ...personalKeys]) {
      assert.equal(await target.evaluate(() => window.__fixture.calls.some((code) => /^(csp-|renderer-error|renderer-rejection)/.test(code))), false);
    }
    console.log(`Renderer workflow fixtures passed. Screenshots: ${proof}`);
  } finally {
    await browser.close();
  }
}

main().catch((error) => { console.error(error); process.exitCode = 1; }).finally(() => server.close());
