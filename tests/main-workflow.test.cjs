const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");
const { createRequire } = require("node:module");

const mainPath = path.resolve(__dirname, "../electron/main.cjs");
const source = fs.readFileSync(mainPath, "utf8");
const localRequire = createRequire(mainPath);

function harness(t, { usb = false, mountFails = false } = {}) {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "athercrypt-workflow-"));
  const handlers = new Map();
  const calls = [];
  let ready;
  const config = {
    startupEnabled: false,
    session: { durationMin: 5 },
    googleDrive: { remote: "rapsheet_drive", cryptRemote: "rapsheet_secure" },
    mount: { windowsDrive: "R:" },
    security: {},
  };
  const electron = {
    app: {
      getPath: () => temp,
      setPath() {}, setName() {}, on() {}, quit() {}, setAppUserModelId() {},
      getVersion: () => "test",
      requestSingleInstanceLock: () => true,
      whenReady: () => ({ then(callback) { ready = callback; } }),
    },
    ipcMain: { handle(channel, callback) { handlers.set(channel, callback); } },
    session: { defaultSession: { setPermissionRequestHandler() {}, setPermissionCheckHandler() {} } },
    powerMonitor: { on() {} },
    dialog: { showErrorBox() { assert.fail("Unexpected startup error"); } },
  };
  const context = vm.createContext({
    require: (name) => {
      if (name === "electron") return electron;
      if (name === "./profiles.cjs") return { ...localRequire(name), loadCatalog: () => ({ activeId: "legacy", profiles: [] }) };
      return localRequire(name);
    },
    __dirname: path.dirname(mainPath), process: { ...process, on() {} }, Buffer, URL, Error, console,
    setTimeout, clearTimeout, setInterval, clearInterval,
    __config: config, __calls: calls, __usb: usb, __mountFails: mountFails,
  });
  vm.runInContext(source, context, { filename: mainPath });
  vm.runInContext(`
    globalThis.__real = { loadDeviceConfig, mountGoogleDrive, lockAndSyncSession, recoverPendingLocalSession, ensureCryptRemote };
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
  return { handlers, calls, context, config, temp, invoke: (channel, ...args) => handlers.get(channel)({}, ...args) };
}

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

test("disconnect preserves local files and other profiles while resetting only selected setup", async (t) => {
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
  assert.equal(vm.runInContext("fs.readFileSync(path.join(localSecureDir(), 'fixture.bin'), 'utf8')", app.context), "ciphertext-fixture");
  assert.equal(vm.runInContext("fs.readFileSync(path.join(rcloneVfsCacheDir(), 'fixture.bin'), 'utf8')", app.context), "cache-fixture");
  assert.equal(vm.runInContext("fs.readFileSync(deviceConfigPath('11111111-1111-1111-1111-111111111111'), 'utf8')", app.context), "other-profile-fixture");
  assert.equal(vm.runInContext("fs.existsSync(privateRcloneConfigPath())", app.context), false);
  assert.equal(vm.runInContext("__real.loadDeviceConfig().googleDrive.encryptionMode", app.context), "");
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
