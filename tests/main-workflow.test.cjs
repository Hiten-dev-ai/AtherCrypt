const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");
const { EventEmitter } = require("node:events");
const { createRequire } = require("node:module");

const mainPath = path.resolve(__dirname, "../electron/main.cjs");
const source = fs.readFileSync(mainPath, "utf8");
const localRequire = createRequire(mainPath);

function harness(t, { usb = false, mountFails = false, spawnAuth, argv = [], packaged = false } = {}) {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "athercrypt-workflow-"));
  const handlers = new Map();
  const calls = [];
  const appEvents = new Map();
  const startupCalls = [];
  let ready;
  const config = {
    startupEnabled: false,
    session: { durationMin: 5 },
    googleDrive: { remote: "rapsheet_drive", cryptRemote: "rapsheet_secure" },
    mount: { windowsDrive: "R:" },
    security: {},
  };
  const electron = {
    BrowserWindow: class extends EventEmitter {
      constructor(options) {
        super(); this.options = options; this.visible = options.show; this.minimized = false;
        this.webContents = new EventEmitter();
        this.webContents.setWindowOpenHandler = () => {};
        this.webContents.invalidate = () => calls.push("repaint");
        electron.window = this;
      }
      setIcon() {} loadFile() { return Promise.resolve(); } loadURL() { return Promise.resolve(); }
      isDestroyed() { return false; } isMinimized() { return this.minimized; }
      restore() { this.minimized = false; } show() { this.visible = true; calls.push("show"); }
      focus() { calls.push("focus"); } hide() { this.visible = false; calls.push("hide"); }
    },
    app: {
      isPackaged: packaged,
      getPath: () => temp,
      getAppPath: () => path.dirname(mainPath),
      setPath() {}, setName() {}, on(event, callback) { appEvents.set(event, callback); }, quit() {}, setAppUserModelId() {},
      setLoginItemSettings(options) { calls.push(options); },
      disableHardwareAcceleration() { startupCalls.push("disable-hardware-acceleration"); },
      getVersion: () => "test",
      requestSingleInstanceLock: () => true,
      whenReady: () => { startupCalls.push("when-ready"); return { then(callback) { ready = callback; } }; },
    },
    ipcMain: { handle(channel, callback) { handlers.set(channel, callback); } },
    session: { defaultSession: { setPermissionRequestHandler() {}, setPermissionCheckHandler() {} } },
    powerMonitor: { on() {} },
    dialog: { showErrorBox() { assert.fail("Unexpected startup error"); } },
  };
  const context = vm.createContext({
    require: (name) => {
      if (name === "electron") return electron;
      if (name === "node:child_process" && spawnAuth) return { ...localRequire(name), spawn: spawnAuth };
      return localRequire(name);
    },
    __dirname: path.dirname(mainPath), process: { ...process, argv, on() {} }, Buffer, URL, Error, console,
    setTimeout, clearTimeout, setInterval, clearInterval,
    __config: config, __calls: calls, __usb: usb, __mountFails: mountFails,
  });
  vm.runInContext(source, context, { filename: mainPath });
  vm.runInContext(`
    globalThis.__real = { createWindow, loadDeviceConfig, mountGoogleDrive, lockAndSyncSession, recoverPendingLocalSession, ensureCryptRemote };
    ensureDeviceLayout = () => {};
    loadDeviceConfig = () => __config;
    createTray = createWindow = startTrustedUsbWatcher = () => {};
    isTrustedRendererEvent = () => true;
    getDeviceStatus = async () => ({ allowed: true });
    registeredUsbKeys = async () => __usb ? [{ portableUnlockReady: true, keyPath: "X:/fixture.key" }] : [];
    hasLocalCryptRemoteConfig = () => false;
    ensureCryptRemoteFromTrustedUsb = async () => { __calls.push("usb"); return { ok: true }; };
    hasTrustedUsbKey = async () => __usb;
    verifyRapsheetKey = (_config, key) => { __calls.push("verify"); return { ok: key === "fixture-password", message: "Invalid key." }; };
    ensureCryptRemote = async () => { __calls.push("crypt"); };
    mountGoogleDrive = async () => {
      __calls.push("mount");
      if (__mountFails) throw new Error("WinFsp is required");
      mountedDrive = "R:"; mountProcess = {}; setMountState("mounted");
      return { drive: "R:", remotePath: "rapsheet_secure:" };
    };
    isMountedDriveReady = () => Boolean(mountedDrive);
    startBackgroundSync = () => {};
    scheduleExplorerOpen = () => { __calls.push("explorer"); };
    suppressAutoMountUntilUsbChange = () => {};
    lockAndSyncSession = async () => {
      __calls.push("lock"); mountedDrive = null; mountProcess = null;
      clearSessionCountdown(); setMountState("idle");
      lockUnmountPromise = Promise.resolve({ ok: true });
    };
  `, context);
  ready();
  t.after(() => {
    vm.runInContext("clearSessionCountdown()", context);
    fs.rmSync(temp, { recursive: true, force: true });
  });
  return { handlers, calls, startupCalls, appEvents, electron, context, config, temp, invoke: (channel, ...args) => handlers.get(channel)({}, ...args) };
}

test("Windows selects software rendering before Electron initializes", (t) => {
  const app = harness(t);
  assert.deepEqual(app.startupCalls, process.platform === "win32"
    ? ["disable-hardware-acceleration", "when-ready"] : ["when-ready"]);
});

for (const hidden of [false, true]) {
  for (const paintFirst of [false, true]) {
    test(`${hidden ? "hidden" : "manual"} startup waits for both React readiness and first paint (${paintFirst ? "paint" : "React"} first)`, async (t) => {
      const app = harness(t, { packaged: true, argv: hidden ? ["--hidden"] : [] });
      vm.runInContext("appIcon = () => ({ isEmpty: () => true }); __real.createWindow()", app.context);
      const window = app.electron.window;
      assert.equal(window.visible, false, "Window appeared before its renderer painted");
      if (paintFirst) window.emit("ready-to-show");
      else await app.invoke("diagnostics:renderer-event", "renderer-ready");
      assert.equal(window.visible, false, "Only one readiness signal exposed the window");
      if (paintFirst) await app.invoke("diagnostics:renderer-event", "renderer-ready");
      else window.emit("ready-to-show");
      assert.equal(window.visible, !hidden);
      if (!hidden) assert.deepEqual(app.calls, ["show", "repaint", "focus"]);
      if (hidden) {
        app.appEvents.get("second-instance")({}, ["AtherCrypt.exe", "--hidden"]);
        assert.equal(window.visible, false);
        app.appEvents.get("second-instance")({}, ["AtherCrypt.exe"]);
        assert.equal(window.visible, true);
        assert.deepEqual(app.calls, ["show", "repaint", "focus"]);
      }
    });
  }
}

test("manual open during hidden startup queues until ready, and hiding cancels the request", async (t) => {
  const app = harness(t, { packaged: true, argv: ["--hidden"] });
  vm.runInContext("appIcon = () => ({ isEmpty: () => true }); __real.createWindow(); showMainWindow()", app.context);
  assert.equal(app.electron.window.visible, false);
  vm.runInContext("hideMainWindowToTray()", app.context);
  app.electron.window.emit("ready-to-show");
  await app.invoke("diagnostics:renderer-event", "renderer-ready");
  assert.equal(app.electron.window.visible, false);
  vm.runInContext("showMainWindow(); hideMainWindowToTray(); showMainWindow()", app.context);
  assert.equal(app.electron.window.visible, true);
  assert.equal(app.calls.filter(call => call === "repaint").length, 2);
});

test("startup duplicate instances stay hidden while manual launches show the window", (t) => {
  const app = harness(t, { argv: ["AtherCrypt.exe", "--hidden"] });
  vm.runInContext("showMainWindow = () => __calls.push('show')", app.context);
  assert.equal(vm.runInContext("startHidden", app.context), true);
  for (const flag of ["--hidden", "--start-hidden"]) app.appEvents.get("second-instance")({}, ["AtherCrypt.exe", flag]);
  assert.deepEqual(app.calls, []);
  app.appEvents.get("second-instance")({}, ["AtherCrypt.exe"]);
  assert.deepEqual(app.calls, ["show"]);
});

test("enabling startup refreshes an existing minimized shortcut and retires duplicate login entries", async (t) => {
  const app = harness(t, { packaged: true });
  vm.runInContext(`
    startupShortcutPath = () => path.join(userData, 'AtherCrypt.lnk');
    fs.writeFileSync(startupShortcutPath(), 'old shortcut');
    runCommand = async (_command, args) => { __calls.push(args.join(' ')); return { status: 0 }; };
  `, app.context);
  assert.equal((await app.invoke("setup:set-startup-enabled", true)).ok, true);
  const script = app.calls.find(value => typeof value === "string");
  assert.ok(script, "Existing shortcut was not refreshed");
  assert.match(script, /Arguments = '--hidden'/);
  assert.match(script, /WindowStyle = 7/);
  assert.deepEqual(app.calls.filter(value => typeof value === "object").map(value => [value.name, value.openAtLogin]), [["AtherCrypt", false], ["Rapsheet", false]]);
});

for (const mode of ["local-copy", "cloud-vfs"]) {
  test(`personal Google credentials authorize through the staged config in ${mode} mode`, async (t) => {
    const app = harness(t);
    app.config.mount.storageMode = mode;
    vm.runInContext(`
      writeRcloneConfigSection('rapsheet_drive', { type: 'drive', token: 'old-token' });
      writeRcloneConfigSection('rapsheet_secure', { type: 'crypt', password: 'unchanged' });
      authenticateGoogleDrive = async file => {
        const section = parseRcloneConfig(file).rapsheet_drive;
        __calls.push({ ...section });
        writeRcloneConfigSection('rapsheet_drive', { ...section, token: 'new-token' }, file);
        return { ok: true };
      };
      runRclone = async () => ({ status: 0, stdout: '[]' });
    `, app.context);
    const response = await app.invoke("google-oauth:use-custom", " 123456789-fixture.apps.googleusercontent.com ", " fixture-secret ");
    assert.equal(response.ok, true, response.message);
    assert.equal(app.calls[0].client_id, "123456789-fixture.apps.googleusercontent.com");
    assert.equal(app.calls[0].client_secret, "fixture-secret");
    assert.equal(app.calls[0].token, undefined);
    assert.equal(vm.runInContext("parseRcloneConfig().rapsheet_drive.token", app.context), "new-token");
    assert.equal(vm.runInContext("parseRcloneConfig().rapsheet_secure.password", app.context), "unchanged");
    const status = await app.invoke("google-oauth:get-status");
    assert.equal(status.source, "custom");
    assert.doesNotMatch(JSON.stringify(status), /fixture-secret|123456789|new-token/);
    await app.invoke("google-oauth:reconnect");
    assert.equal(app.calls[1].client_id, app.calls[0].client_id);
  });
}

test("invalid personal credentials never start authentication or replace working credentials", async (t) => {
  const app = harness(t);
  vm.runInContext(`
    writeRcloneConfigSection('rapsheet_drive', { type: 'drive', token: 'old-token' });
    globalThis.__original = fs.readFileSync(privateRcloneConfigPath(), 'utf8');
    authenticateGoogleDrive = async () => { __calls.push('auth'); return { ok: true }; };
  `, app.context);
  for (const [key, secret] of [["bad-key", "secret"], ["123456789-fixture.apps.googleusercontent.com", ""], [null, {}]]) {
    const response = await app.invoke("google-oauth:use-custom", key, secret);
    assert.equal(response.ok, false);
    assert.doesNotMatch(response.message, /bad-key|\bsecret\b/);
  }
  assert.deepEqual(app.calls, []);
  assert.equal(vm.runInContext("fs.readFileSync(privateRcloneConfigPath(), 'utf8') === __original", app.context), true);
});

test("password unlock reports the successful mount and its backend deadline", async (t) => {
  const app = harness(t);
  const result = await app.invoke("rapsheet:unlock", "fixture-password");
  assert.equal(result.ok, true, result.message);
  assert.equal(result.drive, "R:");
  assert.equal(result.manualLockOnly, false);
  assert.ok(result.sessionEndsAt > Date.now());
  assert.equal(result.sessionDurationMs, 300000);
  assert.equal((await app.invoke("rapsheet:get-mount-status")).mounted, true);
});

test("manual-lock unlock returns a zero deadline without reporting a mount failure", async (t) => {
  const app = harness(t);
  const result = await app.invoke("rapsheet:unlock", "fixture-password", { manualLockOnly: true });
  assert.equal(result.ok, true, result.message);
  assert.equal(result.manualLockOnly, true);
  assert.equal(result.sessionEndsAt, 0);
});

test("portable USB unlock never requests or verifies a password", async (t) => {
  const app = harness(t, { usb: true });
  vm.runInContext('insertedTrustedProfile = async () => "legacy"', app.context);
  const result = await app.invoke("rapsheet:unlock", "");
  assert.equal(result.ok, true, result.message);
  assert.equal(result.manualLockOnly, true);
  assert.equal(result.sessionEndsAt, 0);
  assert.equal(app.calls.includes("verify"), false);
  assert.equal(app.calls.includes("usb"), true);
});

test("password unlock stays optional-USB and lock permits another unlock", async (t) => {
  const app = harness(t, { usb: true });
  assert.equal((await app.invoke("rapsheet:unlock", "fixture-password")).ok, true);
  assert.equal(vm.runInContext("currentSessionRequiresUsb", app.context), false);
  assert.equal((await app.invoke("rapsheet:lock-session")).ok, true);
  assert.equal((await app.invoke("rapsheet:unlock", "fixture-password")).ok, true);
});

test("wrong password does not start a mount", async (t) => {
  const app = harness(t);
  assert.equal((await app.invoke("rapsheet:unlock", "wrong-fixture")).ok, false);
  assert.equal(app.calls.includes("mount"), false);
});

test("mount failure releases the unlock guard", async (t) => {
  const app = harness(t, { mountFails: true });
  assert.equal((await app.invoke("rapsheet:unlock", "fixture-password")).ok, false);
  assert.equal(vm.runInContext("unlockOperationInFlight", app.context), false);
});

test("untrusted renderer cannot unlock", async (t) => {
  const app = harness(t);
  vm.runInContext("isTrustedRendererEvent = () => false", app.context);
  assert.equal((await app.invoke("rapsheet:unlock", "fixture-password")).ok, false);
  assert.equal(app.calls.length, 0);
});

test("Drive setup transport failure must not reset or rename a vault", async (t) => {
  const app = harness(t);
  vm.runInContext(`
    remoteExists = async () => true;
    listRemoteRootEntries = async () => { throw new Error("Google Drive timed out"); };
    resetLocalSetupForUnrecognizedDrive = async () => { __calls.push("reset"); };
    ensureCanonicalDriveLayout = async () => { __calls.push("rename"); };
  `, app.context);
  const result = await app.invoke("setup:prepare-google-drive");
  assert.equal(result.ok, false);
  assert.match(result.message, /timed out/);
  assert.equal(app.calls.includes("reset"), false);
  assert.equal(app.calls.includes("rename"), false);
});

test("Google API rate limits are actionable and do not expose raw quota metadata", (t) => {
  const app = harness(t);
  for (const error of ["Error 403: rateLimitExceeded", "RATE_LIMIT_EXCEEDED consumer: projects/private-project", "HTTP 429"]) {
    app.context.__error = error;
    const message = vm.runInContext("formatRapsheetError(__error)", app.context);
    assert.match(message, /Google Drive API quota reached/);
    assert.match(message, /cached changes are preserved/);
    assert.doesNotMatch(message, /private-project/);
  }
});

test("manual lock accelerates only delayed closed uploads and still checks cache status", async (t) => {
  const app = harness(t);
  vm.runInContext(`
    mountRcRequest = async (endpoint, body) => {
      __calls.push(endpoint + (body.id ? ':' + body.id + ':' + body.expiry : ''));
      if (endpoint === 'vfs/queue') return { queue: [
        { id: 1, expiry: 2, uploading: false }, { id: 2, expiry: 2, uploading: true }, { id: 3, expiry: 0 },
      ] };
      if (endpoint === 'vfs/queue-set-expiry') throw new Error('Upload already started');
      return { diskCache: { uploadsQueued: 0, uploadsInProgress: 0 } };
    };
  `, app.context);
  await vm.runInContext("waitForVfsWrites()", app.context);
  assert.deepEqual(app.calls, ['vfs/queue', 'vfs/queue-set-expiry:1:0', 'vfs/stats']);
});

test("accelerating cloud uploads never clears a marker when the cache reports errors", async (t) => {
  const app = harness(t);
  vm.runInContext(`
    writeLocalSession(__config, 'R:');
    mountRcRequest = async (endpoint) => endpoint === 'vfs/queue' ? { queue: [] } : { diskCache: { erroredFiles: 1 } };
  `, app.context);
  await assert.rejects(vm.runInContext("waitForVfsWrites()", app.context), /unfinished file errors/);
  assert.notEqual(vm.runInContext("readLocalSession()", app.context), null);
});

test("new profiles default to cloud while legacy configuration keeps local-copy mode", (t) => {
  const app = harness(t);
  assert.equal(vm.runInContext("freshDeviceConfig().mount.storageMode", app.context), "cloud-vfs");
  assert.equal(vm.runInContext("__real.loadDeviceConfig().mount.storageMode", app.context), "local-copy");
});

test("storage mode is saved only while locked and without pending recovery", async (t) => {
  const app = harness(t);
  vm.runInContext("saveDeviceConfig = () => __calls.push('save')", app.context);
  assert.equal((await app.invoke("rapsheet:set-storage-mode", "cloud-vfs")).ok, true);
  assert.equal(app.config.mount.storageMode, "cloud-vfs");
  assert.equal((await app.invoke("rapsheet:set-storage-mode", "invalid")).ok, false);
  vm.runInContext("mountedDrive = 'R:'", app.context);
  assert.equal((await app.invoke("rapsheet:set-storage-mode", "local-copy")).ok, false);
  vm.runInContext("mountedDrive = null; writeLocalSession(__config, 'R:')", app.context);
  assert.equal((await app.invoke("rapsheet:set-storage-mode", "local-copy")).ok, false);
  assert.equal((await app.invoke("profiles:disconnect", "legacy")).ok, false);
  assert.equal(app.config.mount.storageMode, "cloud-vfs");
  assert.equal(app.calls.filter((call) => call === "save").length, 1);
});

for (const mode of ["cloud-vfs", "local-copy"]) {
  test(`${mode} mount uses the selected backend and recovers before any pull`, async (t) => {
    const app = harness(t);
    app.config.mount.storageMode = mode;
    vm.runInContext(`
      mountGoogleDrive = __real.mountGoogleDrive;
      validateDriveConfig = () => {};
      hasEncryptedStorage = usesCanonicalDriveLayout = () => true;
      isWinFspInstalled = async () => true;
      unmountGoogleDrive = async () => __calls.push('unmount');
      recoverPendingLocalSession = async () => __calls.push('recover');
      pullCiphertextFromDrive = async () => __calls.push('pull');
      writeLocalSession = () => __calls.push('marker');
      ensureCryptRemoteTarget = () => __calls.push('target');
      startFixedDriveMount = async () => { __calls.push('vfs'); return { drive: 'R:' }; };
    `, app.context);
    const result = await vm.runInContext("mountGoogleDrive(__config)", app.context);
    assert.equal(result.drive, "R:");
    assert.deepEqual(app.calls, mode === "cloud-vfs"
      ? ["unmount", "recover", "marker", "target", "vfs"]
      : ["unmount", "recover", "pull", "marker", "target", "vfs"]);
  });
}

test("disconnect removes the last entry without resetting its metadata or reusing old caches", async (t) => {
  const app = harness(t);
  vm.runInContext(`
    saveDeviceConfig(__config);
    fs.mkdirSync(localSecureDir(), { recursive: true });
    fs.writeFileSync(path.join(localSecureDir(), 'fixture.bin'), 'ciphertext-fixture');
    fs.writeFileSync(path.join(rcloneVfsCacheDir(), 'fixture.bin'), 'cache-fixture');
    fs.writeFileSync(privateRcloneConfigPath(), 'fixture-config');
    fs.mkdirSync(profileStateDir('11111111-1111-1111-1111-111111111111'), { recursive: true });
    fs.writeFileSync(deviceConfigPath('11111111-1111-1111-1111-111111111111'), 'other-profile-fixture');
  `, app.context);
  const response = await app.invoke("profiles:disconnect", "legacy");
  assert.equal(response.ok, true, response.message);
  assert.notEqual(response.activeId, "legacy");
  assert.equal(response.profiles.length, 1);
  assert.equal(response.onboardingComplete, false);
  assert.equal(vm.runInContext("fs.readFileSync(path.join(profileStateDir('legacy'), 'secure', 'fixture.bin'), 'utf8')", app.context), "ciphertext-fixture");
  assert.equal(vm.runInContext("fs.readFileSync(path.join(profileStateDir('legacy'), 'vfs-cache', 'fixture.bin'), 'utf8')", app.context), "cache-fixture");
  assert.equal(vm.runInContext("fs.readFileSync(deviceConfigPath('11111111-1111-1111-1111-111111111111'), 'utf8')", app.context), "other-profile-fixture");
  assert.equal(vm.runInContext("fs.existsSync(path.join(profileStateDir('legacy'), 'rclone.conf'))", app.context), false);
  assert.equal(vm.runInContext("__real.loadDeviceConfig('legacy').googleDrive.remote", app.context), "rapsheet_drive");
});

test("disconnect of Drive 2 returns to the previous ready Drive without transient profile events", async (t) => {
  const app = harness(t);
  vm.runInContext(`
    createDriveProfile('Drive 2');
    driveProfilesStatus = () => ({ activeId: profileCatalog.activeId, onboardingComplete: true,
      profiles: profileCatalog.profiles.map(profile => ({ ...profile, ready: true })) });
    notifyRenderer = (event, status) => __calls.push(event + ':' + status.activeId);
  `, app.context);
  const id = vm.runInContext("activeProfileId", app.context);
  const response = await app.invoke("profiles:disconnect", id);
  assert.equal(response.ok, true, response.message);
  assert.equal(response.activeId, "legacy");
  assert.equal(response.profiles.length, 1);
  assert.deepEqual(app.calls, ["rapsheet:profile-changed:legacy"]);
});

test("disconnect refuses an inactive Drive with a pending recovery record", async (t) => {
  const app = harness(t);
  vm.runInContext(`
    createDriveProfile('Drive 2');
    globalThis.__second = activeProfileId;
    fs.writeFileSync(localSessionPath(), '{}');
    activeProfileId = 'legacy';
  `, app.context);
  const id = vm.runInContext("__second", app.context);
  const response = await app.invoke("profiles:disconnect", id);
  assert.equal(response.ok, false);
  assert.match(response.message, /pending changes/);
  assert.equal(vm.runInContext("profileCatalog.profiles.length", app.context), 2);
});

test("missing publisher configuration fails before launching Google sign-in", async (t) => {
  const app = harness(t);
  vm.runInContext("publisherGoogleClient = () => null", app.context);
  const response = await app.invoke("setup:connect-google-drive");
  assert.equal(response.ok, false);
  assert.match(response.message, /enable Use my key/);
  assert.equal(vm.runInContext("googleDriveAuthProc", app.context), null);
});

test("dirty inactive Drive caches block removal without changing credentials or catalog", async (t) => {
  const app = harness(t);
  vm.runInContext(`
    createDriveProfile('Drive 2');
    globalThis.__second = activeProfileId;
    fs.writeFileSync(privateRcloneConfigPath(), 'preserved-credential');
    const metadata = path.join(rcloneVfsCacheDir(CLOUD_VFS), 'vfsMeta');
    fs.mkdirSync(metadata, { recursive: true });
    fs.writeFileSync(path.join(metadata, 'fixture'), JSON.stringify({ Dirty: true }));
    activeProfileId = 'legacy';
  `, app.context);
  const response = await app.invoke("profiles:disconnect", vm.runInContext("__second", app.context));
  assert.equal(response.ok, false);
  assert.match(response.message, /unsaved files/);
  assert.equal(vm.runInContext("profileCatalog.profiles.length", app.context), 2);
  assert.equal(vm.runInContext("fs.readFileSync(path.join(profileStateDir(__second), 'rclone.conf'), 'utf8')", app.context), "preserved-credential");
});

test("native Google sign-in cancellation kills only the auth child and preserves working credentials", async (t) => {
  let child;
  let args;
  const app = harness(t, { spawnAuth: (_command, input) => {
    args = input;
    child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.kill = () => { child.emit("close", null); return true; };
    return child;
  } });
  vm.runInContext(`
    publisherGoogleClient = () => ({ client_id: '123456789-fixture.apps.googleusercontent.com', client_secret: 'fixture-secret' });
    writeRcloneConfigSection('rapsheet_drive', { type: 'drive', token: 'old-token' });
    globalThis.__original = fs.readFileSync(privateRcloneConfigPath(), 'utf8');
  `, app.context);
  const attempt = app.invoke("google-oauth:use-publisher");
  for (let index = 0; !child && index < 100; index++) await new Promise(resolve => setTimeout(resolve, 5));
  assert.ok(child, "Native authentication child did not start.");
  assert.deepEqual(Array.from(args.slice(2)), ["config", "reconnect", "rapsheet_drive:", "--auto-confirm"]);
  assert.doesNotMatch(args.join(" "), /fixture-secret|old-token/);
  assert.equal((await app.invoke("rapsheet:unlock", "fixture-password")).ok, false);
  assert.equal((await app.invoke("profiles:disconnect", "legacy")).ok, false);
  await app.invoke("setup:cancel-connect");
  const response = await attempt;
  assert.equal(response.ok, false);
  assert.equal(response.cancelled, true);
  assert.equal(vm.runInContext("fs.readFileSync(privateRcloneConfigPath(), 'utf8') === __original", app.context), true);
  assert.equal(vm.runInContext("fs.readdirSync(profileStateDir()).some(file => file.includes('.auth-'))", app.context), false);
});

test("a nominal auth success without a token cannot replace working credentials", async (t) => {
  const app = harness(t);
  vm.runInContext(`
    publisherGoogleClient = () => ({ client_id: '123456789-fixture.apps.googleusercontent.com', client_secret: 'fixture-secret' });
    writeRcloneConfigSection('rapsheet_drive', { type: 'drive', token: 'old-token' });
    authenticateGoogleDrive = async () => ({ ok: true });
  `, app.context);
  const response = await app.invoke("google-oauth:use-publisher");
  assert.equal(response.ok, false);
  assert.match(response.message, /authorization/);
  assert.equal(vm.runInContext("parseRcloneConfig().rapsheet_drive.token", app.context), "old-token");
});

test("reauthorization checks the same vault and preserves device and crypt data", async (t) => {
  const app = harness(t);
  vm.runInContext(`
    __config.security = { cryptSalt: 'a'.repeat(32), rapsheetKeyHash: 'b'.repeat(64), usbKeyHashes: ['c'.repeat(64)] };
    saveDeviceConfig(__config);
    globalThis.__before = fs.readFileSync(deviceConfigPath(), 'utf8');
    writeRcloneConfigSection('rapsheet_drive', { type: 'drive', token: 'old-token' });
    writeRcloneConfigSection('rapsheet_secure', { type: 'crypt', password: 'crypt-secret', password2: 'salt-secret' });
    publisherGoogleClient = () => ({ client_id: '123456789-fixture.apps.googleusercontent.com', client_secret: 'fixture-secret' });
    authenticateGoogleDrive = async file => {
      const section = parseRcloneConfig(file).rapsheet_drive;
      writeRcloneConfigSection('rapsheet_drive', { ...section, token: 'new-token' }, file);
      return { ok: true };
    };
    runRclone = async (args, options) => {
      if (args[0] === 'lsjson') return { status: 0, stdout: JSON.stringify([{ IsDir: true, Name: 'AtherCrypt' }]) };
      if (args[0] === 'cat') return { status: 0, stdout: JSON.stringify({ security: __config.security }) };
      throw new Error('Unexpected command');
    };
  `, app.context);
  const response = await app.invoke("google-oauth:use-publisher");
  assert.equal(response.ok, true, response.message);
  assert.equal(vm.runInContext("parseRcloneConfig().rapsheet_drive.token", app.context), "new-token");
  assert.equal(vm.runInContext("parseRcloneConfig().rapsheet_secure.password", app.context), "crypt-secret");
  assert.equal(vm.runInContext("fs.readFileSync(deviceConfigPath(), 'utf8') === __before", app.context), true);
  vm.runInContext("readRemoteSetupMetadata = async () => ({ security: { cryptSalt: 'd'.repeat(32), rapsheetKeyHash: 'e'.repeat(64) } })", app.context);
  const wrong = await app.invoke("google-oauth:use-publisher");
  assert.equal(wrong.ok, false);
  assert.match(wrong.message, /does not contain the selected vault/);
  assert.equal(vm.runInContext("parseRcloneConfig().rapsheet_drive.token", app.context), "new-token");
  assert.equal(vm.runInContext("fs.readFileSync(deviceConfigPath(), 'utf8') === __before", app.context), true);
});

test("cloud lock does not push a stale local vault and retains marker when uploads fail", async (t) => {
  const app = harness(t);
  app.config.mount.storageMode = "cloud-vfs";
  vm.runInContext(`
    lockAndSyncSession = __real.lockAndSyncSession;
    mountedDrive = 'R:'; mountProcess = {};
    writeLocalSession(__config, 'R:');
    hasEncryptedStorage = () => true;
    pushCiphertextToDrive = async () => __calls.push('push');
    unmountGoogleDrive = async () => { throw new Error('Upload pending'); };
  `, app.context);
  await assert.rejects(vm.runInContext("lockAndSyncSession(__config)", app.context), /Upload pending/);
  assert.equal(vm.runInContext("readLocalSession().vfsFlushed", app.context), false);
  assert.equal(app.calls.includes("push"), false);
  vm.runInContext("unmountGoogleDrive = async () => { mountProcess = null; mountedDrive = null; }", app.context);
  await vm.runInContext("lockAndSyncSession(__config)", app.context);
  assert.equal(vm.runInContext("readLocalSession()", app.context), null);
  assert.equal(app.calls.includes("push"), false);
});

test("locking a crashed cloud session replays the original cloud cache before clearing its marker", async (t) => {
  const app = harness(t);
  app.config.mount.storageMode = "cloud-vfs";
  vm.runInContext(`
    lockAndSyncSession = __real.lockAndSyncSession;
    writeLocalSession(__config, 'R:');
    __config.mount.storageMode = 'local-copy';
    stopRecordedMountProcess = async () => __calls.push('stop');
    ensureCryptRemoteTarget = (_config, mode) => __calls.push('target:' + mode);
    startFixedDriveMount = async (_config, _drive, mode) => __calls.push('mount:' + mode);
    waitForVfsWrites = async () => __calls.push('flush');
    unmountGoogleDrive = async () => __calls.push('unmount');
    pushCiphertextToDrive = async () => __calls.push('push');
    hasEncryptedStorage = () => true;
  `, app.context);
  await vm.runInContext("lockAndSyncSession(__config)", app.context);
  assert.deepEqual(app.calls, ["stop", "target:cloud-vfs", "mount:cloud-vfs", "flush", "unmount", "unmount"]);
  assert.equal(vm.runInContext("readLocalSession()", app.context), null);
});

test("a damaged or unknown pending mode cannot hang lock or clear cached writes", async (t) => {
  const app = harness(t);
  vm.runInContext(`
    lockAndSyncSession = __real.lockAndSyncSession;
    writeLocalSessionRecord({ storageMode: 'unknown' });
  `, app.context);
  const response = await app.invoke("rapsheet:lock-session");
  assert.equal(response.ok, false);
  assert.equal(response.pendingSync, true);
  assert.equal(vm.runInContext("readLocalSession().storageMode", app.context), "unknown");
});
