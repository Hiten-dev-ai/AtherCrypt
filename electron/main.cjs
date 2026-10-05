const { app, BrowserWindow, dialog, ipcMain, Menu, Tray, nativeImage, powerMonitor, session } = require("electron");
const path = require("node:path");
const os = require("node:os");
const fs = require("node:fs");
const crypto = require("node:crypto");
const childProcess = require("node:child_process");
const net = require("node:net");
const { fileURLToPath } = require("node:url");
// Use software rendering for the small Windows UI, including hidden login startup.
if (process.platform === "win32") app.disableHardwareAcceleration();
const {
  LEGACY_PROFILE_ID,
  profileDirectory,
  loadCatalog,
  addProfile,
  selectProfile,
  removeProfile,
  renameProfile,
  finishOnboarding,
  profileForUsbPayload,
} = require("./profiles.cjs");
const { safeMetadataFolder, safeCryptRemoteName, isMissingDrivePathResult } = require("./remote-metadata.cjs");
const { ROOT_FOLDER, LEGACY_ROOT_FOLDER, planRootRename, rebaseLegacyFolder } = require("./drive-layout.cjs");
const { createDiagnostics, failureCode } = require("./diagnostics.cjs");
const { LOCAL_COPY, CLOUD_VFS, storageMode, sessionStorageMode, vfsMountArgs } = require("./mount-options.cjs");
const { assertVfsCacheClean } = require("./vfs-cache.cjs");
const { desktopClient, readDesktopClient, connectionStatus, replaceAuthorization } = require("./google-oauth.cjs");

const legacyUserData = path.join(app.getPath("appData"), "Rapsheet");
const userData = fs.existsSync(legacyUserData) ? legacyUserData : path.join(app.getPath("appData"), "AtherCrypt");
fs.mkdirSync(userData, { recursive: true });
app.setPath("userData", userData);
app.setPath("sessionData", userData);
app.setName("AtherCrypt");

const isDev = !app.isPackaged;
const useLocalRenderer = !isDev || process.argv.includes("--local-renderer");
const testMode = process.env.RAPSHEET_TEST_MODE === "1" || process.argv.includes("--test-mode");
const isHiddenLaunch = (argv) => argv.includes("--hidden") || argv.includes("--start-hidden");
const startHidden = isHiddenLaunch(process.argv);
let mountProcess = null;
let mountedDrive = null;
let mainWindow = null;
let mainWindowPainted = false;
let mainRendererReady = false;
let mainWindowShowRequested = !startHidden;
let tray = null;
let isQuitting = false;
let quitAfterUnmount = false;
let googleDriveAuthProc = null;
let autoMounting = false;
let autoLocking = false;
let autoMountTimer = null;
let autoMountSuppressed = false;
let suppressedKeyRoots = new Set();
let trustedUsbWasPresent = false;
let currentSessionRequiresUsb = false;
let currentSessionManualLockOnly = false;
let sessionExpiryTimer = null;
let sessionDeadline = 0;
let sessionExpiryInProgress = false;
let mountState = { state: "idle", message: "" };
let usbWatcherInFlight = false;
let startupTrustedUsbCheckComplete = false;
let backgroundSyncTimer = null;
let backgroundSyncRunning = false;
let removableDriveScanPromise = null;
let removableDriveScanCache = { roots: [], checkedAt: 0 };
let inFlightLockPromise = null;
let inFlightMountPromise = null;
let googleDriveAuthCancelled = false;
let localCiphertextStateAtMount = { count: -1, maxMtime: 0, totalSize: 0 };
let activeTrustedUsbKeyPath = "";
const usbIdentityCache = new Map();
const usbIdentityLookupPromises = new Map();
let observedKeyedUsbRoots = new Set();
let profileCatalog = null;
let activeProfileId = LEGACY_PROFILE_ID;
let setupOperationInFlight = false;
let unlockOperationInFlight = false;
let backgroundSyncPromise = null;
let lockUnmountPromise = null;
let finishLockUnmount = null;
let mountRcConnection = null;
let winFspInstalledCached = false;
let explorerOpenTimer = null;
const gotSingleInstanceLock = app.requestSingleInstanceLock();
const sourceFingerprint = crypto.createHash("sha256");
for (const file of ["main.cjs", "preload.cjs", "diagnostics.cjs", "google-oauth.cjs"]) {
  sourceFingerprint.update(fs.readFileSync(path.join(__dirname, file)));
}
const diagnostics = gotSingleInstanceLock ? createDiagnostics({
  directory: path.join(userData, "diagnostics"),
  runtime: { appVersion: app.getVersion(), packaged: app.isPackaged, arch: process.arch, platform: process.platform, sourceFingerprint: sourceFingerprint.digest("hex") },
}) : null;
process.on("uncaughtExceptionMonitor", (error) => diagnostics?.record("main-failure", { code: failureCode(error) }));

if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on("second-instance", (_event, argv) => {
    if (!isHiddenLaunch(argv)) showMainWindow();
  });
}

const DEFAULT_MOUNT_DRIVE = "R:";
const RAPSHEET_ROOT_FOLDER = ROOT_FOLDER;
const LEGACY_RAPSHEET_ROOT_FOLDER = LEGACY_ROOT_FOLDER;
const LEGACY_RAPSHEET_FOLDER = "rapsheet";
const LEGACY_RAPSHEET_CONFIG_FOLDER = "rapsheet-config";
const LEGACY_NESTED_CONFIG_FOLDER = "rapsheet/config";
const LEGACY_RAPSHEET_ENCRYPTED_FOLDER = "rapsheet-encrypted";
const RAPSHEET_FOLDER = `${RAPSHEET_ROOT_FOLDER}/rapsheet`;
const RAPSHEET_ENCRYPTED_FOLDER = `${RAPSHEET_ROOT_FOLDER}/rapsheet-encrypted`;
const RAPSHEET_CONFIG_FOLDER = `${RAPSHEET_ROOT_FOLDER}/rapsheet-config`;
const LEGACY_ROOT_CONFIG_FOLDER = `${LEGACY_RAPSHEET_ROOT_FOLDER}/rapsheet-config`;
const LEGACY_ROOT_ENCRYPTED_FOLDER = `${LEGACY_RAPSHEET_ROOT_FOLDER}/rapsheet-encrypted`;
const RAPSHEET_REMOTE_META = ".rapsheet.json";
const RAPSHEET_REMOTE = "rapsheet_drive";
const RAPSHEET_CRYPT_REMOTE = "rapsheet_secure";
const DRIVE_LABEL = "ATHERCRYPT";
const RAPSHEET_KEY_ITERATIONS = 310_000;
const NEW_RAPSHEET_KEY_ITERATIONS = 600_000;
const CRYPT_KEY_ITERATIONS = 600_000;
const MOUNT_READY_TIMEOUT_MS = 15_000;
const GOOGLE_DRIVE_AUTH_TIMEOUT_MS = 120_000;
const GOOGLE_DRIVE_REQUEST_TIMEOUT_MS = 90_000;
const SETUP_WINDOW_HEIGHT = 320;
const MAX_USB_KEYS = 3;
const USB_KEY_FILE = "rapsheet.key";
const USB_KEY_TYPE = "rapsheet-usb-key";
const USB_UNLOCK_TYPE = "rapsheet-crypt-unlock";
const USB_UNLOCK_AAD = "rapsheet-usb-unlock-v1";
const USB_DRIVE_SCAN_INTERVAL_MS = 1000;
const USB_IDENTITY_CACHE_TTL_MS = 60_000;
const REMOVABLE_DRIVE_CACHE_TTL_MS = 5_000;
const SESSION_DURATION_MS = 60 * 60 * 1000;
const BACKGROUND_SYNC_INTERVAL_MS = 5 * 60 * 1000;
const CIPHERTEXT_SYNC_TIMEOUT_MS = 20 * 60 * 1000;

function appRoot() {
  return isDev ? path.resolve(__dirname, "..") : path.dirname(app.getPath("exe"));
}

function stateDir() {
  const dir = path.join(app.getPath("userData"), "state");
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function profileStateDir(id = activeProfileId) {
  const dir = profileDirectory(stateDir(), id);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function privateRcloneConfigPath() {
  return path.join(profileStateDir(), "rclone.conf");
}

function rcloneMountLogPath() {
  return path.join(profileStateDir(), "rclone-mount.log");
}

function rcloneVfsCacheDir(mode = LOCAL_COPY) {
  const dir = path.join(profileStateDir(), mode === CLOUD_VFS ? "cloud-vfs-cache" : "vfs-cache");
  assertPathInsideState(dir);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function localSecureDir() {
  const dir = path.join(profileStateDir(), "secure");
  assertPathInsideState(dir);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function localSessionPath() {
  return path.join(profileStateDir(), "local-session.json");
}

function setupRestartPath() {
  return path.join(profileStateDir(), "setup-restart.flag");
}

function setupRestartRequested() {
  return fs.existsSync(setupRestartPath());
}

function clearSetupRestartRequest() {
  try {
    fs.rmSync(setupRestartPath(), { force: true });
  } catch {}
}

function deviceConfigPath(id = activeProfileId) {
  return path.join(profileStateDir(id), "device.json");
}

function legacyDeviceConfigPath() {
  return path.join(appRoot(), ".rapsheet", "device.json");
}

function bundledRclonePath() {
  const winArchFolder = process.arch === "arm64" ? "win-arm64" : process.arch === "x64" ? "win-x64" : "";
  const binaryName = process.platform === "win32" ? "rclone.exe" : "rclone";
  const candidates = [
    winArchFolder ? path.join(appRoot(), "resources", "bin", winArchFolder, binaryName) : "",
    winArchFolder ? path.join(process.resourcesPath ?? appRoot(), "bin", winArchFolder, binaryName) : "",
    path.join(appRoot(), "resources", "bin", binaryName),
    path.join(process.resourcesPath ?? appRoot(), "bin", binaryName),
  ];
  return candidates.find((candidate) => fs.existsSync(candidate)) || "rclone";
}

function appIconPath() {
  const candidates = [
    path.join(appRoot(), "resources", "icons", "rapsheet-icon.png"),
    path.join(process.resourcesPath ?? appRoot(), "icons", "rapsheet-icon.png"),
  ];
  return candidates.find((candidate) => fs.existsSync(candidate)) || "";
}

function appIcon() {
  const iconPath = appIconPath();
  if (!iconPath) return nativeImage.createEmpty();
  return nativeImage.createFromPath(iconPath);
}

function rendererIndexPath() {
  return path.join(isDev ? appRoot() : app.getAppPath(), "dist", "renderer", "index.html");
}

function bundledWinFspInstallerPath() {
  const candidates = [
    path.join(appRoot(), "resources", "installers", "winfsp.msi"),
    path.join(process.resourcesPath ?? appRoot(), "installers", "winfsp.msi"),
  ];
  return candidates.find((candidate) => fs.existsSync(candidate)) || "";
}

function runRclone(args, options = {}) {
  return new Promise((resolve) => {
    const startedAt = Date.now();
    const { timeoutMs = 0, configPath = privateRcloneConfigPath(), ...spawnOptions } = options;
    const proc = childProcess.spawn(bundledRclonePath(), ["--config", configPath, ...args], {
      cwd: appRoot(),
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
      ...spawnOptions,
    });

    let stdout = "";
    let stderr = "";
    let settled = false;
    const timeout = timeoutMs
      ? setTimeout(() => {
          if (settled) return;
          try {
            proc.kill();
          } catch {}
          finish({ status: 124, stdout, stderr: `rclone timed out.\n${stderr}` });
        }, timeoutMs)
      : null;

    const finish = (result) => {
      if (settled) return;
      settled = true;
      if (timeout) clearTimeout(timeout);
      diagnostics?.record("command-finish", {
        operation: `rclone:${args[0]}`,
        status: typeof result.status === "number" ? result.status : -1,
        elapsedMs: Date.now() - startedAt,
        ok: result.status === 0,
        code: result.status === 0 ? "none" : failureCode(result),
      });
      resolve(result);
    };

    proc.stdout?.on("data", (chunk) => {
      stdout += chunk.toString();
    });
    proc.stderr?.on("data", (chunk) => {
      stderr += chunk.toString();
    });
    proc.on("error", (error) => {
      finish({ status: 1, stdout, stderr: error.message });
    });
    proc.on("close", (status) => {
      finish({ status, stdout, stderr });
    });
  });
}

function runCommand(command, args, options = {}) {
  return new Promise((resolve) => {
    const startedAt = Date.now();
    const { timeoutMs = 0, ...spawnOptions } = options;
    let proc;
    let stdout = "";
    let stderr = "";
    let settled = false;
    let timeout = null;

    const finish = (result) => {
      if (settled) return;
      settled = true;
      if (timeout) clearTimeout(timeout);
      if (result.status !== 0 || Date.now() - startedAt >= 500) {
        diagnostics?.record("command-finish", {
          operation: `system:${path.basename(command).toLowerCase()}`,
          status: typeof result.status === "number" ? result.status : -1,
          elapsedMs: Date.now() - startedAt,
          ok: result.status === 0,
          code: result.status === 0 ? "none" : failureCode(result),
        });
      }
      resolve(result);
    };

    try {
      proc = childProcess.spawn(command, args, {
        windowsHide: true,
        stdio: ["ignore", "pipe", "pipe"],
        ...spawnOptions,
      });
    } catch (error) {
      finish({ status: 1, stdout, stderr: error instanceof Error ? error.message : String(error) });
      return;
    }

    proc.stdout?.on("data", (chunk) => {
      stdout += chunk.toString();
    });
    proc.stderr?.on("data", (chunk) => {
      stderr += chunk.toString();
    });
    proc.once("error", (error) => {
      finish({ status: 1, stdout, stderr: stderr || error.message });
    });
    proc.once("close", (status) => {
      finish({ status: typeof status === "number" ? status : 1, stdout, stderr });
    });

    if (timeoutMs) {
      timeout = setTimeout(() => {
        try {
          proc.kill();
        } catch {}
        finish({ status: 124, stdout, stderr: stderr || `${command} timed out.` });
      }, timeoutMs);
    }
  });
}

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function reserveLoopbackPort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const port = server.address().port;
      server.close((error) => error ? reject(error) : resolve(port));
    });
  });
}

async function mountRcRequest(endpoint, body = {}, timeoutMs = 2500) {
  const connection = mountRcConnection;
  if (!connection) throw new Error("Mount control is not available.");
  const response = await fetch(`http://127.0.0.1:${connection.port}/${endpoint}`, {
    method: "POST",
    headers: {
      Authorization: `Basic ${Buffer.from(`${connection.user}:${connection.password}`).toString("base64")}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) throw new Error(`Mount control returned HTTP ${response.status}.`);
  return response.json();
}

async function waitForMountControl(timeoutMs = 3000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      await mountRcRequest("core/pid", {}, 600);
      return true;
    } catch {
      await wait(100);
    }
  }
  return false;
}

async function waitForVfsWrites(timeoutMs = 15000) {
  const initial = await mountRcRequest("vfs/queue", {}, 1500);
  for (const item of initial.queue || []) {
    if (!item.uploading && item.expiry > 0) {
      await mountRcRequest("vfs/queue-set-expiry", { id: item.id, expiry: 0 }, 1500).catch(() => {});
    }
  }
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const status = await mountRcRequest("vfs/stats", {}, 1500);
    const cache = status.diskCache;
    if (cache?.erroredFiles || cache?.outOfSpace) {
      throw new Error("VFS has unfinished file errors. Keep the Drive mounted and resolve them before locking.");
    }
    if (cache && !cache.uploadsQueued && !cache.uploadsInProgress) {
      await assertVfsCacheClean(rcloneVfsCacheDir(sessionStorageMode(readLocalSession())));
      return;
    }
    await wait(150);
  }
  throw new Error("VFS is still writing files. Close open files and retry locking.");
}

function setMountState(state, message = "") {
  if (mountState.state !== state) diagnostics?.record("mount-state", { state });
  mountState = { state, message };
}

function clearSessionCountdown() {
  if (sessionExpiryTimer) clearTimeout(sessionExpiryTimer);
  sessionExpiryTimer = null;
  sessionDeadline = 0;
}

function sessionDurationMs(config = loadDeviceConfig()) {
  return Math.min(180, Math.max(5, Number(config.session?.durationMin) || 60)) * 60 * 1000;
}

function startSessionCountdown(manualLockOnly) {
  clearSessionCountdown();
  if (manualLockOnly) return 0;

  const durationMs = sessionDurationMs();
  sessionDeadline = Date.now() + durationMs;
  sessionExpiryTimer = setTimeout(() => {
    expireSession().catch(() => {});
  }, durationMs);
  sessionExpiryTimer.unref?.();
  return sessionDeadline;
}

async function expireSession() {
  if (sessionExpiryInProgress || !mountedDrive) return;
  sessionExpiryInProgress = true;
  clearSessionCountdown();
  suppressAutoMountUntilUsbChange();
  try {
    await lockAndSyncSession(loadDeviceConfig());
    notifyRenderer("rapsheet:session-expired", { message: "Session expired." });
  } catch (error) {
    notifyRenderer("rapsheet:session-expired", {
      message: error instanceof Error ? error.message : "AtherCrypt session expired.",
      pendingSync: fs.existsSync(localSessionPath()),
    });
  } finally {
    sessionExpiryInProgress = false;
  }
}

async function windowsDriveType(rootPath) {
  if (process.platform !== "win32") return "unknown";
  const drive = path.parse(rootPath).root.replace(/\\$/, "");
  if (!drive) return "unknown";

  try {
    const command = `[System.IO.DriveInfo]::new('${drive}').DriveType`;
    const result = await runCommand("powershell.exe", ["-NoProfile", "-Command", command], { timeoutMs: 4000 });
    return result.stdout.trim() || "unknown";
  } catch {
    return "unknown";
  }
}

async function getDeviceStatus() {
  const root = appRoot();
  const driveType = await windowsDriveType(root);
  const config = loadDeviceConfig();
  const removable = process.platform !== "win32" ? true : driveType === "Removable";
  const allowed = removable || testMode || config.installedMode;

  return {
    allowed,
    testMode,
    removable,
    installedMode: Boolean(config.installedMode),
    root,
    platform: os.platform(),
    driveType,
    manifestPath: deviceConfigPath(),
  };
}

function freshDeviceConfig() {
  return {
    name: "AtherCrypt USB",
    version: 1,
    testModeCreated: testMode,
    installedMode: false,
    googleDrive: {
      backend: "rclone",
      remote: "",
      plainFolder: RAPSHEET_FOLDER,
      encryptedFolder: RAPSHEET_ENCRYPTED_FOLDER,
      cryptRemote: RAPSHEET_CRYPT_REMOTE,
      encryptionMode: "",
      migrationCompletedAt: "",
      setupPreparedAt: "",
    },
    mount: {
      windowsDrive: "R:",
      autoEjectOnExit: false,
      storageMode: CLOUD_VFS,
    },
    session: {
      durationMin: 60,
    },
    setupCompletedAt: "",
    security: {
      requireUsbKey: false,
      usbKeyHash: "",
      usbKeyHashes: [],
      cryptSalt: "",
    },
  };
}

function ensureDeviceLayout() {
  const manifestPath = deviceConfigPath();
  if (!fs.existsSync(manifestPath)) {
    fs.writeFileSync(manifestPath, JSON.stringify(freshDeviceConfig(), null, 2), "utf8");
  }

  const config = loadDeviceConfig();
  saveDeviceConfig(config);
}

async function listRcloneRemotes() {
  const result = await runRclone(["listremotes"], { timeoutMs: 8000 });
  if (result.status !== 0) return [];
  return result.stdout
    .split(/\r?\n/)
    .map((line) => line.trim().replace(/:$/, ""))
    .filter(Boolean);
}

function loadDeviceConfig(profileId = activeProfileId) {
  let rawConfig = {};
  const configPath = deviceConfigPath(profileId);
  if (fs.existsSync(configPath)) {
    try {
      rawConfig = JSON.parse(fs.readFileSync(configPath, "utf8"));
    } catch {
      throw new Error("Drive configuration is unreadable. The original file was not changed.");
    }
  } else {
    if (profileId === LEGACY_PROFILE_ID) {
      try {
        rawConfig = JSON.parse(fs.readFileSync(legacyDeviceConfigPath(), "utf8"));
      } catch {
        rawConfig = {};
      }
    }
  }

  const legacyDrive = rawConfig.google_drive ?? {};
  const modernDrive = rawConfig.googleDrive ?? {};
  const legacyMount = rawConfig.mount ?? {};
  const plainFolder =
    modernDrive.plainFolder ||
    modernDrive.metadataFolder ||
    modernDrive.legacyPlainFolder ||
    legacyDrive.encrypted_folder ||
    (modernDrive.encryptionMode === "crypt" ? RAPSHEET_FOLDER : modernDrive.encryptedFolder) ||
    RAPSHEET_FOLDER;
  const encryptedFolder =
    modernDrive.encryptedDataFolder ||
    modernDrive.cryptFolder ||
    (modernDrive.encryptionMode === "crypt" ? modernDrive.encryptedFolder : "") ||
    RAPSHEET_ENCRYPTED_FOLDER;
  const legacyUsbHash = rawConfig.security?.usbKeyHash || "";
  const usbKeyHashes = Array.isArray(rawConfig.security?.usbKeyHashes)
    ? rawConfig.security.usbKeyHashes.filter((hash) => typeof hash === "string" && /^[a-f0-9]{64}$/i.test(hash))
    : [];
  if (legacyUsbHash && /^[a-f0-9]{64}$/i.test(legacyUsbHash) && !usbKeyHashes.includes(legacyUsbHash)) {
    usbKeyHashes.push(legacyUsbHash);
  }

  return {
    name: rawConfig.name ?? "AtherCrypt USB",
    version: rawConfig.version ?? 1,
    testModeCreated: rawConfig.testModeCreated ?? testMode,
    installedMode: Boolean(rawConfig.installedMode),
    setupCompletedAt: rawConfig.setupCompletedAt || "",
    googleDrive: {
      backend: modernDrive.backend || legacyDrive.mode || "rclone",
      remote: modernDrive.remote || legacyDrive.remote || RAPSHEET_REMOTE,
      plainFolder,
      encryptedFolder,
      cryptRemote: modernDrive.cryptRemote || RAPSHEET_CRYPT_REMOTE,
      encryptionMode: modernDrive.encryptionMode || "",
      migrationCompletedAt: modernDrive.migrationCompletedAt || "",
      setupPreparedAt: modernDrive.setupPreparedAt || "",
    },
    mount: {
      windowsDrive: legacyMount.windowsDrive || legacyMount.windows_drive || DEFAULT_MOUNT_DRIVE,
      autoEjectOnExit: legacyMount.autoEjectOnExit ?? legacyMount.auto_eject_on_exit ?? false,
      storageMode: storageMode(rawConfig),
    },
    session: {
      durationMin: Math.min(180, Math.max(5, Number(rawConfig.session?.durationMin) || 60)),
    },
    startupEnabled: Boolean(rawConfig.startupEnabled ?? rawConfig.system?.startupEnabled),
    security: {
      requireUsbKey: false,
      usbKeyHash: usbKeyHashes[0] || "",
      usbKeyHashes,
      rapsheetKeySalt: rawConfig.security?.rapsheetKeySalt || "",
      rapsheetKeyHash: rawConfig.security?.rapsheetKeyHash || "",
      rapsheetKeyIterations: Number(rawConfig.security?.rapsheetKeyIterations) || RAPSHEET_KEY_ITERATIONS,
      cryptSalt: rawConfig.security?.cryptSalt || "",
    },
  };
}

function saveDeviceConfig(config, profileId = activeProfileId) {
  const manifestPath = deviceConfigPath(profileId);
  const temporary = `${manifestPath}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(temporary, JSON.stringify(config, null, 2), { mode: 0o600 });
    fs.renameSync(temporary, manifestPath);
  } finally {
    try { fs.rmSync(temporary, { force: true }); } catch {}
  }
}

function suppressAutoMountUntilUsbChange() {
  autoMountSuppressed = true;
  suppressedKeyRoots = new Set(driveRootsWithUsbKeyFiles());
}

function usbChangedSinceSuppression() {
  const roots = new Set(driveRootsWithUsbKeyFiles());
  if (roots.size !== suppressedKeyRoots.size || [...roots].some((root) => !suppressedKeyRoots.has(root))) {
    autoMountSuppressed = false;
    suppressedKeyRoots = new Set();
    return true;
  }
  return false;
}

function driveProfilesStatus() {
  return {
    activeId: activeProfileId,
    onboardingComplete: Boolean(profileCatalog.onboardingComplete),
    profiles: profileCatalog.profiles.map((profile) => {
      const profilePath = profileDirectory(stateDir(), profile.id);
      let ready = false;
      let configurationError = false;
      try {
        const config = loadDeviceConfig(profile.id);
        ready = hasCompletedSetup(config) && fs.existsSync(path.join(profilePath, "rclone.conf"));
      } catch {
        configurationError = true;
      }
      return {
        id: profile.id,
        name: profile.name,
        ready,
        configurationError,
        pendingSync: fs.existsSync(path.join(profilePath, "local-session.json")),
      };
    }),
  };
}

function assertProfileCanChange(options = {}) {
  if (
    mountedDrive || mountProcess || autoMounting || autoLocking || inFlightMountPromise ||
    inFlightLockPromise || backgroundSyncRunning || setupOperationInFlight ||
    (unlockOperationInFlight && !options.duringUnlock) || googleDriveAuthProc
  ) {
    throw new Error("Lock the current Drive and wait for sync before switching Drives.");
  }
  if (fs.existsSync(localSessionPath())) {
    throw new Error("This Drive has encrypted changes pending sync. Unlock and lock it successfully before switching.");
  }
}

function activateDriveProfile(id, options = {}) {
  if (id === activeProfileId) return driveProfilesStatus();
  assertProfileCanChange(options);
  loadDeviceConfig(id);
  profileCatalog = selectProfile(stateDir(), profileCatalog, id);
  activeProfileId = profileCatalog.activeId;
  ensureDeviceLayout();
  trustedUsbWasPresent = false;
  activeTrustedUsbKeyPath = "";
  if (!options.automatic) suppressAutoMountUntilUsbChange();
  setMountState("idle");
  const status = driveProfilesStatus();
  notifyRenderer("rapsheet:profile-changed", status);
  return status;
}

function createDriveProfile(name) {
  assertProfileCanChange();
  profileCatalog = addProfile(stateDir(), profileCatalog, name);
  activeProfileId = profileCatalog.activeId;
  ensureDeviceLayout();
  trustedUsbWasPresent = false;
  activeTrustedUsbKeyPath = "";
  suppressAutoMountUntilUsbChange();
  setMountState("idle");
  const status = driveProfilesStatus();
  notifyRenderer("rapsheet:profile-changed", status);
  return status;
}

function renameDriveProfile(id, name) {
  profileCatalog = renameProfile(stateDir(), profileCatalog, id, name);
  const status = driveProfilesStatus();
  notifyRenderer("rapsheet:profile-changed", status);
  return status;
}

async function disconnectDriveProfile(id) {
  if (!profileCatalog.profiles.some((profile) => profile.id === id)) throw new Error("Drive profile not found.");
  const directory = profileDirectory(stateDir(), id);
  assertPathInsideState(directory);
  if (fs.existsSync(path.join(directory, "local-session.json"))) {
    throw new Error("Sync pending changes before removing this Drive. Cached files were preserved.");
  }
  for (const cache of ["vfs-cache", "cloud-vfs-cache"]) await assertVfsCacheClean(path.join(directory, cache));
  const remaining = driveProfilesStatus().profiles.filter((profile) => profile.id !== id);
  const preferred = [activeProfileId, profileCatalog.previousActiveId]
    .find((candidate) => remaining.some((profile) => profile.id === candidate && profile.ready))
    || remaining.find((profile) => profile.ready)?.id;
  const configPath = path.join(directory, "rclone.conf");
  const previous = fs.existsSync(configPath) ? fs.readFileSync(configPath) : null;
  try {
    fs.rmSync(configPath, { force: true });
    profileCatalog = removeProfile(stateDir(), profileCatalog, id, preferred);
  } catch (error) {
    if (previous) fs.writeFileSync(configPath, previous, { mode: 0o600 });
    throw error;
  }
  activeProfileId = profileCatalog.activeId;
  ensureDeviceLayout();
  trustedUsbWasPresent = false;
  activeTrustedUsbKeyPath = "";
  suppressAutoMountUntilUsbChange();
  setMountState("idle");
  const status = driveProfilesStatus();
  notifyRenderer("rapsheet:profile-changed", status);
  return { ok: true, message: "Drive removed. Google Drive files and local caches were preserved.", ...status };
}

function completeDriveOnboarding() {
  if (!hasLocalSetupReady()) throw new Error("Finish setup for the selected Drive first.");
  profileCatalog = finishOnboarding(stateDir(), profileCatalog);
  return driveProfilesStatus();
}

async function runProfileAction(action) {
  if (setupOperationInFlight) return { ok: false, message: "Another Drive operation is in progress." };
  setupOperationInFlight = true;
  try {
    return await action();
  } finally {
    setupOperationInFlight = false;
  }
}

function assertPathInsideState(targetPath) {
  const stateRoot = path.resolve(stateDir());
  const resolved = path.resolve(targetPath);
  if (resolved !== stateRoot && !resolved.startsWith(`${stateRoot}${path.sep}`)) {
    throw new Error(`Refusing to use path outside AtherCrypt state: ${resolved}`);
  }
}

function drivePath(drive) {
  return drive.endsWith(":") ? `${drive}\\` : drive;
}

function isMountedDriveReady(drive) {
  try {
    return fs.existsSync(drivePath(drive));
  } catch {
    return false;
  }
}

async function waitForMountedDriveRelease(drive, timeoutMs = 3000) {
  if (!drive) return true;
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (!isMountedDriveReady(drive)) return true;
    await wait(50);
  }
  return !isMountedDriveReady(drive);
}

function validateDriveConfig(config) {
  if (config.googleDrive.backend !== "rclone") {
    throw new Error("Only the rclone Google Drive backend is implemented right now.");
  }

  if (!config.googleDrive.remote) {
    throw new Error("No rclone remote configured. Connect Google Drive from AtherCrypt setup.");
  }
}

function googleDrivePath(remote, folder) {
  const cleanFolder = String(folder || RAPSHEET_FOLDER).replace(/\\/g, "/").replace(/^\/+/, "").replace(/\/+$/, "");
  return `${remote}:${cleanFolder}`;
}

function normalizeDriveFolder(folder) {
  return String(folder || "").replace(/\\/g, "/").replace(/^\/+/, "").replace(/\/+$/, "");
}

function vaultRootFolder(config) {
  const encryptedFolder = normalizeDriveFolder(config.googleDrive.encryptedFolder);
  return encryptedFolder.startsWith(`${LEGACY_RAPSHEET_ROOT_FOLDER}/`)
    ? LEGACY_RAPSHEET_ROOT_FOLDER
    : RAPSHEET_ROOT_FOLDER;
}

function sameDriveFolder(left, right) {
  return normalizeDriveFolder(left).toLowerCase() === normalizeDriveFolder(right).toLowerCase();
}

function isDriveFolderAncestor(parent, child) {
  const normalizedParent = normalizeDriveFolder(parent).toLowerCase();
  const normalizedChild = normalizeDriveFolder(child).toLowerCase();
  return Boolean(normalizedParent && normalizedChild.startsWith(`${normalizedParent}/`));
}

function usesCanonicalDriveLayout(config) {
  return (
    sameDriveFolder(config.googleDrive.plainFolder, RAPSHEET_FOLDER) &&
    sameDriveFolder(config.googleDrive.encryptedFolder, RAPSHEET_ENCRYPTED_FOLDER)
  );
}

function isIgnorableRcloneWarning(line) {
  const lower = String(line || "").toLowerCase();
  return lower.includes("notice:") && lower.includes("shared google drive client_id");
}

function cleanRcloneOutput(output) {
  return String(output || "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !isIgnorableRcloneWarning(line))
    .join("\n")
    .trim();
}

function formatRapsheetError(raw, fallback = "An unexpected error occurred.") {
  const text = typeof raw === "string" ? raw : raw instanceof Error ? raw.message : "";
  const cleaned = cleanRcloneOutput(text);
  const lower = cleaned.toLowerCase();

  if (!cleaned) return fallback;

  if (failureCode({ message: cleaned }) === "rate-limit") {
    return "Google Drive API quota reached. Cloud operations may stall until Google allows requests again. Check the OAuth project's Drive API quota; cached changes are preserved.";
  }
  if (looksLikeGoogleAuthFailure(lower)) {
    return "Google Drive authorization failed or was cancelled.";
  }
  if (
    lower.includes("no such host") ||
    lower.includes("dial tcp") ||
    lower.includes("network is unreachable") ||
    lower.includes("i/o timeout") ||
    lower.includes("connection reset") ||
    lower.includes("failed to connect")
  ) {
    return "Network connection error. Check your internet connection and try again.";
  }
  if (lower.includes("quota") || lower.includes("user rate limit exceeded")) return "Google Drive quota exceeded or rate limit reached.";
  if (lower.includes("directory not empty") || lower.includes("directory is not empty")) {
    return "Target directory is in use or not empty.";
  }
  if (lower.includes("access is denied") || lower.includes("permission denied")) {
    return "Access denied. Check file permissions or close conflicting apps.";
  }
  if (
    lower.includes("the process cannot access the file") ||
    lower.includes("used by another process") ||
    lower.includes("file locked")
  ) {
    return "A file or drive path is currently in use by another process.";
  }
  if (
    lower.includes("winfsp") ||
    lower.includes("mount failed") ||
    lower.includes("service does not exist") ||
    lower.includes("service is not running")
  ) {
    return "WinFsp mount service issue. Ensure WinFsp is installed and running.";
  }
  if (
    lower.includes("bad password") ||
    lower.includes("password is incorrect") ||
    lower.includes("failed to authenticate") ||
    lower.includes("cipher:")
  ) {
    return "Invalid AtherCrypt key or corrupted encrypted data.";
  }
  if (lower.includes("timed out") || lower.includes("timeout")) {
    return "The operation timed out. Please try again.";
  }

  const lines = cleaned
    .split(/\r?\n/)
    .map((line) =>
      line
        .replace(/^(\d{4}\/\d{2}\/\d{2}\s+\d{2}:\d{2}:\d{2}\s+(ERROR|NOTICE|WARNING)\s*:\s*)/i, "")
        .replace(/^Error:\s*/i, "")
        .trim(),
    )
    .filter((line) => line && !isIgnorableRcloneWarning(line));

  if (lines.length > 0) {
    const candidate = lines[lines.length - 1];
    if (candidate.length > 150) {
      return candidate.slice(0, 147) + "...";
    }
    return candidate;
  }

  return fallback;
}

function rcloneFailureMessage(result, fallback) {
  const raw = cleanRcloneOutput(result?.stderr) || cleanRcloneOutput(result?.stdout) || "";
  return formatRapsheetError(raw, fallback);
}

function recentMountFailureLog() {
  try {
    const cleaned = cleanRcloneOutput(fs.readFileSync(rcloneMountLogPath(), "utf8"));
    const lines = cleaned.split(/\r?\n/).map((l) => l.trim()).filter((line) => line && !line.includes("starting fixed-drive VFS mount"));
    if (!lines.length) return "";
    return formatRapsheetError(lines[lines.length - 1], "");
  } catch {
    return "";
  }
}

function looksLikeGoogleAuthFailure(message) {
  const lower = String(message || "").toLowerCase();
  return [
    "access_denied",
    "authorization",
    "authorize",
    "cancel",
    "context canceled",
    "could not authenticate",
    "could not authorize",
    "couldn't fetch token",
    "failed to configure token",
    "invalid_grant",
    "oauth",
    "token",
  ].some((pattern) => lower.includes(pattern));
}

async function deleteRcloneRemote(remote) {
  await runRclone(["config", "delete", remote], { timeoutMs: 8000 });
}

async function probeGoogleDriveRemote() {
  return runRclone(["lsf", `${RAPSHEET_REMOTE}:`, "--max-depth", "1"], { timeoutMs: GOOGLE_DRIVE_REQUEST_TIMEOUT_MS });
}

async function listRemoteRootEntries(remote, options = {}) {
  const result = await runRclone(["lsjson", `${remote}:`, "--dirs-only", "--no-modtime", "--no-mimetype"], { ...options, timeoutMs: GOOGLE_DRIVE_REQUEST_TIMEOUT_MS });
  if (result.status === 124) throw new Error("Google Drive did not respond while listing folders. Check the connection and retry.");
  if (result.status !== 0) throw new Error(rcloneFailureMessage(result, "Could not inspect Google Drive folders."));
  try {
    const entries = JSON.parse(result.stdout);
    if (!Array.isArray(entries)) throw new Error("Invalid Drive folder listing.");
    return entries.filter((entry) => entry.IsDir && typeof entry.Name === "string")
      .map((entry) => ({ name: entry.Name, id: typeof entry.ID === "string" ? entry.ID : "" }));
  } catch {
    throw new Error("Could not parse the Google Drive folder listing.");
  }
}

async function findRemoteFolder(remote, folder) {
  const remotePath = googleDrivePath(remote, folder);
  const direct = await runRclone(["lsf", remotePath, "--max-depth", "1"], { timeoutMs: GOOGLE_DRIVE_REQUEST_TIMEOUT_MS });
  if (direct.status === 0) return { ok: true, folder, remotePath };

  const root = await runRclone(["lsf", `${remote}:`, "--dirs-only"], { timeoutMs: GOOGLE_DRIVE_REQUEST_TIMEOUT_MS });
  if (root.status !== 0) {
    return {
      ok: false,
      remotePath,
      message: rcloneFailureMessage(root, `Google Drive remote is not reachable: ${remote}:`),
    };
  }

  const folders = root.stdout
    .split(/\r?\n/)
    .map((line) => line.trim().replace(/\/$/, ""))
    .filter(Boolean);
  const exact = folders.find((name) => name === folder);
  const caseMatch = folders.find((name) => name.toLowerCase() === String(folder).toLowerCase());
  const matchedFolder = exact || caseMatch;

  if (matchedFolder) {
    return { ok: true, folder: matchedFolder, remotePath: googleDrivePath(remote, matchedFolder) };
  }

  return {
    ok: false,
    remotePath,
    message: rcloneFailureMessage(direct, `Google Drive folder is not ready: ${remotePath}`),
  };
}

async function remoteFolderHasEntries(remote, folder) {
  const result = await runRclone(["lsf", googleDrivePath(remote, folder), "--max-depth", "1"], { timeoutMs: GOOGLE_DRIVE_REQUEST_TIMEOUT_MS });
  if (isMissingDrivePathResult(result)) return false;
  if (result.status === 124) throw new Error("Google Drive did not respond while checking encrypted storage. Check the connection and retry.");
  if (result.status !== 0) throw new Error(rcloneFailureMessage(result, "Could not check encrypted Google Drive storage."));
  return Boolean(result.stdout.trim());
}

async function hasUnrecognizedEncryptedStorage(remote, rootEntries = null) {
  const roots = (rootEntries || await listRemoteRootEntries(remote)).map((entry) => entry.name);
  const folders = [...new Set([RAPSHEET_ENCRYPTED_FOLDER, LEGACY_ROOT_ENCRYPTED_FOLDER, LEGACY_RAPSHEET_ENCRYPTED_FOLDER])];
  for (const folder of folders) {
    if (roots.includes(folder.split("/")[0]) && await remoteFolderHasEntries(remote, folder)) return true;
  }
  return false;
}

async function ensureRemoteFolder(remote, folder) {
  const remotePath = googleDrivePath(remote, folder);
  const result = await runRclone(["mkdir", remotePath], { timeoutMs: GOOGLE_DRIVE_REQUEST_TIMEOUT_MS });
  if (result.status !== 0) {
    throw new Error(rcloneFailureMessage(result, `Could not create Google Drive folder: ${remotePath}`));
  }
  return { ok: true, folder, remotePath };
}

function remoteSetupMetadataPath(remote = RAPSHEET_REMOTE, folder = RAPSHEET_CONFIG_FOLDER) {
  return googleDrivePath(remote, `${folder}/${RAPSHEET_REMOTE_META}`);
}

function legacyRemoteSetupMetadataPath(remote = RAPSHEET_REMOTE, folder = RAPSHEET_FOLDER) {
  return googleDrivePath(remote, `${folder}/${RAPSHEET_REMOTE_META}`);
}

function hasValidKeyMaterial(security) {
  return (
    typeof security?.rapsheetKeySalt === "string" &&
    /^[a-f0-9]{32}$/i.test(security.rapsheetKeySalt) &&
    typeof security?.rapsheetKeyHash === "string" &&
    /^[a-f0-9]{64}$/i.test(security.rapsheetKeyHash) &&
    Number.isInteger(Number(security?.rapsheetKeyIterations)) &&
    Number(security.rapsheetKeyIterations) >= 100000 &&
    Number(security.rapsheetKeyIterations) <= 2000000
  );
}

function normalizedUsbKeyHashes(security) {
  const hashes = Array.isArray(security?.usbKeyHashes) ? [...security.usbKeyHashes] : [];
  if (security?.usbKeyHash) hashes.push(security.usbKeyHash);
  return [...new Set(hashes.filter((hash) => typeof hash === "string" && /^[a-f0-9]{64}$/i.test(hash)).map((hash) => hash.toLowerCase()))].slice(0, MAX_USB_KEYS);
}

function hashListContains(hashes, candidate) {
  if (typeof candidate !== "string" || !/^[a-f0-9]{64}$/i.test(candidate)) return false;
  const actual = Buffer.from(candidate, "hex");
  return hashes.some((hash) => {
    try {
      const expected = Buffer.from(hash, "hex");
      return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
    } catch {
      return false;
    }
  });
}

function sha256Hex(value) {
  return crypto.createHash("sha256").update(value).digest("hex");
}

function vaultFingerprint(config) {
  const salt = config?.security?.cryptSalt;
  const keyHash = config?.security?.rapsheetKeyHash;
  if (!/^[a-f0-9]{32}$/i.test(salt || "") || !/^[a-f0-9]{64}$/i.test(keyHash || "")) return "";
  return sha256Hex(`${salt.toLowerCase()}:${keyHash.toLowerCase()}`);
}

function safeTimingEqualHex(left, right) {
  if (typeof left !== "string" || typeof right !== "string") return false;
  if (!/^[a-f0-9]+$/i.test(left) || !/^[a-f0-9]+$/i.test(right)) return false;
  try {
    const leftBuffer = Buffer.from(left, "hex");
    const rightBuffer = Buffer.from(right, "hex");
    return leftBuffer.length === rightBuffer.length && crypto.timingSafeEqual(leftBuffer, rightBuffer);
  } catch {
    return false;
  }
}

function usbDriveLetter(root) {
  const match = String(root || "").match(/^([A-Z]):[\\/]*$/i);
  return match ? match[1].toUpperCase() : "";
}

function normalizeUsbRoot(root) {
  const letter = usbDriveLetter(root);
  return letter ? `${letter}:\\` : "";
}

async function usbDriveIdentity(root, options = {}) {
  const normalizedRoot = normalizeUsbRoot(root);
  const letter = usbDriveLetter(normalizedRoot);
  if (!letter) return null;

  if (process.platform !== "win32") {
    return {
      root: normalizedRoot,
      version: 1,
      volumeSerialNumber: "",
      fileSystem: "",
      size: "",
      identityHash: sha256Hex(`portable:${normalizedRoot.toLowerCase()}`),
    };
  }

  if (!options.force) {
    const cached = usbIdentityCache.get(normalizedRoot);
    if (cached && Date.now() < cached.expiresAt) return cached.identity;
  }

  const existingLookup = usbIdentityLookupPromises.get(normalizedRoot);
  if (existingLookup && !options.force) return existingLookup;

  const lookup = (async () => {
    const attempts = options.settle ? 3 : 1;
    const attemptTimeoutMs = 4000;
    for (let attempt = 0; attempt < attempts; attempt += 1) {
      const script = [
        `$disk = Get-CimInstance Win32_LogicalDisk -Filter "DeviceID='${letter}:'" -ErrorAction SilentlyContinue`,
        "$serial = $null; $fs = $null; $size = $null",
        "if ($disk) { $serial = $disk.VolumeSerialNumber; $fs = $disk.FileSystem; $size = [string]$disk.Size }",
        `if (-not $serial -or -not $size) { $volume = Get-CimInstance Win32_Volume -Filter "DriveLetter='${letter}:'" -ErrorAction SilentlyContinue; if ($volume) { if (-not $serial -and $volume.SerialNumber) { $serial = '{0:X8}' -f [uint32]$volume.SerialNumber }; if (-not $fs) { $fs = $volume.FileSystem }; if (-not $size) { $size = [string]$volume.Capacity } } }`,
        "[PSCustomObject]@{ VolumeSerialNumber = $serial; FileSystem = $fs; Size = $size } | ConvertTo-Json -Compress",
      ].join("\n");
      const result = await runCommand("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], { timeoutMs: attemptTimeoutMs });

      if (result.status === 0 && result.stdout.trim()) {
        try {
          const payload = JSON.parse(result.stdout.trim());
          const volumeSerialNumber = String(payload.VolumeSerialNumber || "").toUpperCase().replace(/[^A-F0-9]/g, "");
          const fileSystem = String(payload.FileSystem || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
          const size = String(payload.Size || "").replace(/\D/g, "");
          if (volumeSerialNumber && size) {
            const identity = {
              root: normalizedRoot,
              version: 1,
              volumeSerialNumber,
              fileSystem,
              size,
            };
            identity.identityHash = sha256Hex(JSON.stringify({
              version: identity.version,
              volumeSerialNumber: identity.volumeSerialNumber,
              fileSystem: identity.fileSystem,
              size: identity.size,
            }));
            usbIdentityCache.set(normalizedRoot, { identity, expiresAt: Date.now() + USB_IDENTITY_CACHE_TTL_MS });
            return identity;
          }
        } catch {}
      }

      if (attempt < attempts - 1) await wait(300);
    }

    return null;
  })();

  if (!options.force) usbIdentityLookupPromises.set(normalizedRoot, lookup);
  try {
    return await lookup;
  } finally {
    if (usbIdentityLookupPromises.get(normalizedRoot) === lookup) {
      usbIdentityLookupPromises.delete(normalizedRoot);
    }
  }
}

function deriveUsbUnlockKey(secret, identityHash, saltHex) {
  if (typeof secret !== "string" || !/^[a-f0-9]{64}$/i.test(secret)) {
    throw new Error("USB key secret is invalid.");
  }
  if (typeof identityHash !== "string" || !/^[a-f0-9]{64}$/i.test(identityHash)) {
    throw new Error("USB drive identity is invalid.");
  }
  if (typeof saltHex !== "string" || !/^[a-f0-9]{32}$/i.test(saltHex)) {
    throw new Error("USB unlock salt is invalid.");
  }

  return crypto.scryptSync(`${secret}:${identityHash}`, Buffer.from(saltHex, "hex"), 32, {
    N: 32768,
    r: 8,
    p: 1,
    maxmem: 64 * 1024 * 1024,
  });
}

function encryptUsbUnlockBundle(secret, identityHash, bundle) {
  const salt = crypto.randomBytes(16).toString("hex");
  const iv = crypto.randomBytes(12);
  const key = deriveUsbUnlockKey(secret, identityHash, salt);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(USB_UNLOCK_AAD, "utf8"));
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(bundle), "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();

  return {
    type: USB_UNLOCK_TYPE,
    version: 1,
    algorithm: "aes-256-gcm",
    kdf: "scrypt",
    salt,
    iv: iv.toString("hex"),
    tag: tag.toString("hex"),
    ciphertext: ciphertext.toString("hex"),
  };
}

function decryptUsbUnlockBundle(payload, identityHash) {
  const unlock = payload?.unlock;
  if (!unlock || unlock.type !== USB_UNLOCK_TYPE || unlock.version !== 1) {
    return { ok: false, message: "USB key is trusted but needs to be rekeyed for passwordless unlock." };
  }

  try {
    const key = deriveUsbUnlockKey(payload.secret, identityHash, unlock.salt);
    const decipher = crypto.createDecipheriv("aes-256-gcm", key, Buffer.from(unlock.iv, "hex"));
    decipher.setAAD(Buffer.from(USB_UNLOCK_AAD, "utf8"));
    decipher.setAuthTag(Buffer.from(unlock.tag, "hex"));
    const plaintext = Buffer.concat([decipher.update(Buffer.from(unlock.ciphertext, "hex")), decipher.final()]).toString("utf8");
    const bundle = JSON.parse(plaintext);
    if (
      bundle?.type !== USB_UNLOCK_TYPE ||
      bundle.version !== 1 ||
      typeof bundle.password !== "string" ||
      typeof bundle.password2 !== "string"
    ) {
      return { ok: false, message: "USB key unlock data is invalid." };
    }
    return { ok: true, bundle };
  } catch {
    return { ok: false, message: "USB key unlock data could not be opened on this drive." };
  }
}

function parseRcloneConfig(configPath = privateRcloneConfigPath()) {
  if (!fs.existsSync(configPath)) return {};
  const sections = {};
  let current = "";
  for (const line of fs.readFileSync(configPath, "utf8").split(/\r?\n/)) {
    const sectionMatch = line.match(/^\s*\[([^\]]+)]\s*$/);
    if (sectionMatch) {
      current = sectionMatch[1];
      sections[current] = sections[current] || {};
      continue;
    }

    const valueMatch = line.match(/^\s*([^=]+?)\s*=\s*(.*?)\s*$/);
    if (current && valueMatch) {
      sections[current][valueMatch[1].trim()] = valueMatch[2].trim();
    }
  }
  return sections;
}

function readCryptRemoteConfig(config) {
  const section = parseRcloneConfig()[cryptRemoteName(config)];
  if (!section || section.type !== "crypt" || !section.password || !section.password2) return null;
  return {
    password: section.password,
    password2: section.password2,
  };
}

function writeRcloneConfigSection(sectionName, values, configPath = privateRcloneConfigPath()) {
  if (!/^[a-z0-9][a-z0-9_-]{0,63}$/i.test(sectionName)) {
    throw new Error("Invalid rclone remote name.");
  }
  if (Object.values(values).some((value) => /[\x00\r\n]/.test(String(value)))) {
    throw new Error("Invalid rclone remote configuration value.");
  }
  const lines = fs.existsSync(configPath) ? fs.readFileSync(configPath, "utf8").split(/\r?\n/) : [];
  const nextLines = [];
  let skipping = false;

  for (const line of lines) {
    const sectionMatch = line.match(/^\s*\[([^\]]+)]\s*$/);
    if (sectionMatch) {
      skipping = sectionMatch[1] === sectionName;
      if (skipping) continue;
    }
    if (!skipping) nextLines.push(line);
  }

  while (nextLines.length && !nextLines[nextLines.length - 1].trim()) nextLines.pop();
  if (nextLines.length) nextLines.push("");
  nextLines.push(`[${sectionName}]`);
  for (const [key, value] of Object.entries(values)) {
    nextLines.push(`${key} = ${value}`);
  }
  fs.mkdirSync(path.dirname(configPath), { recursive: true });
  fs.writeFileSync(configPath, `${nextLines.join(os.EOL)}${os.EOL}`, "utf8");
}

function ensureCryptRemoteFromStoredConfig(config, bundle) {
  if (!bundle || bundle.type !== USB_UNLOCK_TYPE || bundle.version !== 1 || !bundle.password || !bundle.password2) {
    throw new Error("USB key unlock data is invalid.");
  }
  if (bundle.vaultId && bundle.vaultId !== vaultFingerprint(config)) {
    throw new Error("USB key belongs to another encrypted Drive.");
  }
  if (!bundle.vaultId && bundle.profileId && bundle.profileId !== activeProfileId) {
    throw new Error("USB key belongs to another Drive profile.");
  }
  if (!safeTimingEqualHex(bundle.rapsheetKeyHash, config.security.rapsheetKeyHash)) {
    throw new Error("USB key belongs to a different AtherCrypt key.");
  }
  if (!safeTimingEqualHex(bundle.cryptSalt, config.security.cryptSalt)) {
    throw new Error("USB key belongs to different encrypted storage.");
  }

  writeRcloneConfigSection(cryptRemoteName(config), {
    type: "crypt",
    remote: localSecureDir(),
    filename_encryption: "standard",
    directory_name_encryption: "true",
    password: bundle.password,
    password2: bundle.password2,
  });
}

function remoteSetupMetadataFromConfig(config) {
  const usbKeyHashes = normalizedUsbKeyHashes(config.security);
  return {
    type: "rapsheet-setup",
    version: 1,
    updatedAt: new Date().toISOString(),
    setupCompletedAt: config.setupCompletedAt || "",
    setupPending: !config.setupCompletedAt,
    googleDrive: {
      folder: config.googleDrive.plainFolder || RAPSHEET_FOLDER,
      plainFolder: config.googleDrive.plainFolder || RAPSHEET_FOLDER,
      encryptedFolder: config.googleDrive.encryptedFolder || RAPSHEET_ENCRYPTED_FOLDER,
      cryptRemote: config.googleDrive.cryptRemote || RAPSHEET_CRYPT_REMOTE,
      encryptionMode: config.googleDrive.encryptionMode || "",
      migrationCompletedAt: config.googleDrive.migrationCompletedAt || "",
    },
    security: {
      rapsheetKeySalt: config.security.rapsheetKeySalt,
      rapsheetKeyHash: config.security.rapsheetKeyHash,
      rapsheetKeyIterations: config.security.rapsheetKeyIterations,
      requireUsbKey: false,
      usbKeyHash: usbKeyHashes[0] || "",
      usbKeyHashes,
      cryptSalt: config.security.cryptSalt || "",
    },
  };
}

function applyRemoteSetupMetadata(config, metadata) {
  if (metadata?.type !== "rapsheet-setup" || !hasValidKeyMaterial(metadata.security)) return false;

  config.installedMode = true;
  config.googleDrive.remote = RAPSHEET_REMOTE;
  config.googleDrive.plainFolder = safeMetadataFolder(
    metadata.googleDrive?.plainFolder || metadata.googleDrive?.folder,
    RAPSHEET_FOLDER,
  );
  config.googleDrive.encryptedFolder = safeMetadataFolder(metadata.googleDrive?.encryptedFolder, RAPSHEET_ENCRYPTED_FOLDER);
  config.googleDrive.cryptRemote = safeCryptRemoteName(metadata.googleDrive?.cryptRemote, RAPSHEET_CRYPT_REMOTE);
  config.googleDrive.encryptionMode = metadata.googleDrive?.encryptionMode || "";
  config.googleDrive.migrationCompletedAt = metadata.googleDrive?.migrationCompletedAt || "";
  config.googleDrive.setupPreparedAt = new Date().toISOString();
  config.mount.windowsDrive = DEFAULT_MOUNT_DRIVE;
  config.setupCompletedAt =
    metadata.setupPending === true
      ? config.setupCompletedAt || ""
      : metadata.setupCompletedAt || metadata.updatedAt || new Date().toISOString();
  config.security.rapsheetKeySalt = metadata.security.rapsheetKeySalt;
  config.security.rapsheetKeyHash = metadata.security.rapsheetKeyHash;
  config.security.rapsheetKeyIterations = Number(metadata.security.rapsheetKeyIterations);
  config.security.requireUsbKey = false;
  config.security.usbKeyHashes = normalizedUsbKeyHashes(metadata.security);
  config.security.usbKeyHash = config.security.usbKeyHashes[0] || "";
  config.security.cryptSalt = metadata.security.cryptSalt || "";
  saveDeviceConfig(config);
  return true;
}

async function parseRemoteSetupMetadataResult(result) {
  if (result.status !== 0) return null;

  try {
    return JSON.parse(result.stdout);
  } catch {
    return null;
  }
}

async function readRemoteSetupMetadata(remote = RAPSHEET_REMOTE, folder = RAPSHEET_CONFIG_FOLDER, rootEntries = null, options = {}) {
  const paths = [
    remoteSetupMetadataPath(remote, folder),
    remoteSetupMetadataPath(remote, RAPSHEET_CONFIG_FOLDER),
    remoteSetupMetadataPath(remote, LEGACY_ROOT_CONFIG_FOLDER),
    remoteSetupMetadataPath(remote, LEGACY_NESTED_CONFIG_FOLDER),
    remoteSetupMetadataPath(remote, LEGACY_RAPSHEET_CONFIG_FOLDER),
    legacyRemoteSetupMetadataPath(remote, LEGACY_RAPSHEET_FOLDER),
  ];

  const roots = (rootEntries || await listRemoteRootEntries(remote, options)).map((entry) => entry.name);
  for (const remotePath of [...new Set(paths)]) {
    const root = remotePath.slice(`${remote}:`.length).split("/")[0];
    if (!roots.includes(root)) continue;
    const result = await runRclone(["cat", remotePath], { ...options, timeoutMs: GOOGLE_DRIVE_REQUEST_TIMEOUT_MS });
    if (result.status === 124) throw new Error("Google Drive did not respond while reading setup metadata. Check the connection and retry.");
    if (result.status !== 0 && !isMissingDrivePathResult(result)) {
      throw new Error(rcloneFailureMessage(result, "Could not read Google Drive setup metadata."));
    }
    const metadata = await parseRemoteSetupMetadataResult(result);
    if (metadata) return metadata;
  }
  return null;
}

async function syncRemoteSetupMetadataToLocal(config = loadDeviceConfig(), rootEntries = null) {
  const metadata = await readRemoteSetupMetadata(config.googleDrive.remote || RAPSHEET_REMOTE, RAPSHEET_CONFIG_FOLDER, rootEntries);
  if (!metadata) return false;
  const incomingVaultId = vaultFingerprint({ security: metadata.security });
  if (incomingVaultId && profileCatalog) {
    const duplicate = profileCatalog.profiles.find((profile) =>
      profile.id !== activeProfileId && vaultFingerprint(loadDeviceConfig(profile.id)) === incomingVaultId,
    );
    if (duplicate) {
      throw new Error(`This encrypted Drive is already connected as ${duplicate.name}. Select it in Drive Manager.`);
    }
  }
  const applied = applyRemoteSetupMetadata(config, metadata);
  return applied;
}

async function resetLocalSetupForUnrecognizedDrive(config) {
  const previousCryptRemote = cryptRemoteName(config);

  config.setupCompletedAt = "";
  config.googleDrive = {
    ...config.googleDrive,
    remote: RAPSHEET_REMOTE,
    plainFolder: RAPSHEET_FOLDER,
    encryptedFolder: RAPSHEET_ENCRYPTED_FOLDER,
    cryptRemote: RAPSHEET_CRYPT_REMOTE,
    encryptionMode: "",
    migrationCompletedAt: "",
    setupPreparedAt: "",
  };
  config.security = {
    requireUsbKey: false,
    usbKeyHash: "",
    usbKeyHashes: [],
    rapsheetKeySalt: "",
    rapsheetKeyHash: "",
    rapsheetKeyIterations: RAPSHEET_KEY_ITERATIONS,
    cryptSalt: "",
  };
  saveDeviceConfig(config);

  // This only removes stale local rclone credentials for the prior Drive account.
  await deleteRcloneRemote(previousCryptRemote);
  if (previousCryptRemote !== RAPSHEET_CRYPT_REMOTE) {
    await deleteRcloneRemote(RAPSHEET_CRYPT_REMOTE);
  }

  return config;
}

async function writeRemoteSetupMetadata(config) {
  if (!hasRapsheetKey(config)) {
    throw new Error("Set an AtherCrypt key before writing setup metadata.");
  }

  const tempPath = path.join(profileStateDir(), "remote-setup.json");
  const remote = config.googleDrive.remote || RAPSHEET_REMOTE;
  const folder = `${vaultRootFolder(config)}/rapsheet-config`;
  await ensureRemoteFolder(remote, folder);
  const remotePath = remoteSetupMetadataPath(remote, folder);
  fs.writeFileSync(tempPath, JSON.stringify(remoteSetupMetadataFromConfig(config), null, 2), "utf8");

  try {
    const result = await runRclone(["copyto", tempPath, remotePath], { timeoutMs: GOOGLE_DRIVE_REQUEST_TIMEOUT_MS });
    if (result.status !== 0) {
      throw new Error(rcloneFailureMessage(result, `Could not write AtherCrypt metadata: ${remotePath}`));
    }
  } finally {
    try {
      fs.unlinkSync(tempPath);
    } catch {}
  }
}

async function copyRemoteFolderToCanonical(remote, sourceFolder, targetFolder, options = {}) {
  const { required = false } = options;
  if (!sourceFolder || sameDriveFolder(sourceFolder, targetFolder)) return false;

  const existingTarget = await findRemoteFolder(remote, targetFolder);
  if (isDriveFolderAncestor(sourceFolder, targetFolder)) {
    if (!existingTarget.ok) await ensureRemoteFolder(remote, targetFolder);
    return false;
  }

  const source = await findRemoteFolder(remote, sourceFolder);
  if (!source.ok) {
    if (existingTarget.ok) return false;
    if (required) {
      throw new Error(`Could not find existing Rapsheet Drive folder: ${googleDrivePath(remote, sourceFolder)}.`);
    }
    return false;
  }

  await ensureRemoteFolder(remote, targetFolder);
  const targetPath = googleDrivePath(remote, targetFolder);
  const result = await runRclone(
    [
      "copy",
      source.remotePath,
      targetPath,
      "--create-empty-src-dirs",
      "--transfers",
      "4",
      "--checkers",
      "8",
    ],
    { timeoutMs: 45 * 60 * 1000 },
  );

  if (result.status !== 0) {
    throw new Error(rcloneFailureMessage(result, `Could not copy ${source.remotePath} to ${targetPath}.`));
  }

  return true;
}

async function migrateLegacyRootFolder(config) {
  if (vaultRootFolder(config) !== LEGACY_RAPSHEET_ROOT_FOLDER || !hasRapsheetKey(config)) return false;
  if (fs.existsSync(localSessionPath())) {
    throw new Error("Encrypted local changes are pending recovery. Unlock the existing vault before renaming its Drive folder.");
  }

  const remote = config.googleDrive.remote || RAPSHEET_REMOTE;
  const folders = await listRemoteRootEntries(remote);
  const plan = planRootRename(config.googleDrive.encryptedFolder, folders.map((entry) => entry.name), true);
  if (!plan) return false;

  const metadataFolder = plan.move ? LEGACY_ROOT_CONFIG_FOLDER : RAPSHEET_CONFIG_FOLDER;
  const metadataResult = await runRclone(["cat", remoteSetupMetadataPath(remote, metadataFolder)], { timeoutMs: GOOGLE_DRIVE_REQUEST_TIMEOUT_MS });
  if (metadataResult.status === 124) throw new Error("Google Drive did not respond while verifying the existing vault. Retry setup; no data was moved.");
  const metadata = await parseRemoteSetupMetadataResult(metadataResult);
  if (
    metadata?.type !== "rapsheet-setup" || !hasValidKeyMaterial(metadata.security) ||
    !safeTimingEqualHex(metadata.security.rapsheetKeyHash, config.security.rapsheetKeyHash) ||
    !safeTimingEqualHex(metadata.security.rapsheetKeySalt, config.security.rapsheetKeySalt) ||
    (metadata.security.cryptSalt && config.security.cryptSalt &&
      !safeTimingEqualHex(metadata.security.cryptSalt, config.security.cryptSalt))
  ) {
    throw new Error("The existing Drive folder does not match this AtherCrypt vault. No data was moved.");
  }

  if (plan.move) {
    const sourceId = folders.find((entry) => entry.name === LEGACY_RAPSHEET_ROOT_FOLDER)?.id;
    if (!sourceId || sourceId.includes("\t")) {
      throw new Error("The Rapsheet folder has no unique Google Drive ID. It was not renamed.");
    }
    const featuresResult = await runRclone(["backend", "features", `${remote}:`], { timeoutMs: GOOGLE_DRIVE_REQUEST_TIMEOUT_MS });
    let supportsDirectoryMove = false;
    try { supportsDirectoryMove = featuresResult.status === 0 && JSON.parse(featuresResult.stdout).Features?.DirMove === true; } catch {}
    if (!supportsDirectoryMove) {
      throw new Error("Google Drive does not support a safe server-side folder rename here. No data was moved.");
    }
    const result = await runRclone([
      "moveto",
      googleDrivePath(remote, LEGACY_RAPSHEET_ROOT_FOLDER),
      googleDrivePath(remote, RAPSHEET_ROOT_FOLDER),
      "--retries", "1",
    ], { timeoutMs: 120000 });
    if (result.status !== 0) {
      throw new Error(rcloneFailureMessage(result, "Could not rename the Rapsheet folder. Check both Drive folders before retrying."));
    }
    const after = await listRemoteRootEntries(remote);
    if (
      after.some((entry) => entry.name === LEGACY_RAPSHEET_ROOT_FOLDER) ||
      after.find((entry) => entry.name === RAPSHEET_ROOT_FOLDER)?.id !== sourceId
    ) {
      throw new Error("The Drive folder rename could not be verified. Local paths were not changed.");
    }
  }

  config.googleDrive.plainFolder = rebaseLegacyFolder(config.googleDrive.plainFolder);
  config.googleDrive.encryptedFolder = rebaseLegacyFolder(config.googleDrive.encryptedFolder);
  saveDeviceConfig(config);
  return true;
}

async function ensureCanonicalDriveLayout(config, options = {}) {
  const { writeMetadata = true } = options;
  const remote = config.googleDrive.remote || RAPSHEET_REMOTE;
  if (!(await listRcloneRemotes()).includes(remote)) {
    return { changed: false, copiedPlain: false, copiedEncrypted: false };
  }

  const renamedLegacy = await migrateLegacyRootFolder(config);
  await ensureRemoteFolder(remote, RAPSHEET_ROOT_FOLDER);
  const copiedPlain = hasEncryptedStorage(config)
    ? false
    : await copyRemoteFolderToCanonical(
        remote,
        safeMetadataFolder(config.googleDrive.plainFolder || LEGACY_RAPSHEET_FOLDER, LEGACY_RAPSHEET_FOLDER),
        RAPSHEET_FOLDER,
      );
  const copiedEncrypted = await copyRemoteFolderToCanonical(
    remote,
    safeMetadataFolder(config.googleDrive.encryptedFolder || LEGACY_RAPSHEET_ENCRYPTED_FOLDER, LEGACY_RAPSHEET_ENCRYPTED_FOLDER),
    RAPSHEET_ENCRYPTED_FOLDER,
    { required: hasEncryptedStorage(config) },
  );

  if (sameDriveFolder(config.googleDrive.plainFolder, RAPSHEET_FOLDER)) {
    await ensureRemoteFolder(remote, RAPSHEET_FOLDER);
  }
  if (sameDriveFolder(config.googleDrive.encryptedFolder, RAPSHEET_ENCRYPTED_FOLDER) || hasEncryptedStorage(config)) {
    await ensureRemoteFolder(remote, RAPSHEET_ENCRYPTED_FOLDER);
  }
  await ensureRemoteFolder(remote, RAPSHEET_CONFIG_FOLDER);

  const changed = renamedLegacy || !usesCanonicalDriveLayout(config);
  if (changed) {
    config.googleDrive.plainFolder = RAPSHEET_FOLDER;
    config.googleDrive.encryptedFolder = RAPSHEET_ENCRYPTED_FOLDER;
    saveDeviceConfig(config);
  }

  if ((changed || copiedPlain || copiedEncrypted) && writeMetadata && hasRapsheetKey(config)) {
    await writeRemoteSetupMetadata(config);
  }

  return { changed, copiedPlain, copiedEncrypted };
}

async function removableDriveRoots(options = {}) {
  if (process.platform !== "win32") return [];
  const maxAgeMs = options.force ? 0 : REMOVABLE_DRIVE_CACHE_TTL_MS;
  if (Date.now() - removableDriveScanCache.checkedAt < maxAgeMs) {
    return removableDriveScanCache.roots;
  }
  if (removableDriveScanPromise) return removableDriveScanPromise;

  removableDriveScanPromise = removableDriveRootsOnce()
    .then((roots) => roots.map(normalizeUsbRoot).filter(Boolean))
    .catch(() => [])
    .then((roots) => [...new Set(roots)].sort())
    .then((roots) => {
      const previous = removableDriveScanCache.roots;
      for (const prevRoot of previous) {
        if (!roots.includes(prevRoot)) usbIdentityCache.delete(prevRoot);
      }
      removableDriveScanCache = { roots, checkedAt: Date.now() };
      return roots;
    })
    .finally(() => {
      removableDriveScanPromise = null;
    });

  return removableDriveScanPromise;
}

async function removableDriveRootsOnce() {
  if (process.platform !== "win32") return [];

  try {
    const script = [
      "$roots = @(Get-CimInstance Win32_LogicalDisk -Filter \"DriveType=2\" -ErrorAction SilentlyContinue | ForEach-Object { \"$($_.DeviceID)\\\" })",
      "if (!$roots.Count) { $roots = @(Get-Volume -ErrorAction SilentlyContinue | Where-Object DriveType -eq Removable | ForEach-Object { if ($_.DriveLetter) { \"$($_.DriveLetter):\\\" } }) }",
      "$roots | Sort-Object -Unique",
    ].join("\n");
    const result = await runCommand("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], { timeoutMs: 3500 });
    return result.stdout
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
  } catch {
    return [];
  }
}

function driveRootsWithUsbKeyFiles() {
  const roots = [];
  for (const letter of "DEFGHIJKLMNOPQRSTUVWXYZ") {
    const root = `${letter}:\\`;
    try {
      if (fs.existsSync(path.join(root, USB_KEY_FILE))) roots.push(root);
    } catch {}
  }
  return roots;
}

async function hasRegisteredUsbKey(config) {
  if (!config.security.requireUsbKey) return true;
  return (await registeredUsbKeys(config)).length > 0;
}

async function hasTrustedUsbKey(config) {
  if (activeTrustedUsbKeyPath) {
    try {
      if (!fs.existsSync(activeTrustedUsbKeyPath)) {
        return false;
      }
    } catch {
      return false;
    }
  }
  const trustedHashes = normalizedUsbKeyHashes(config.security);
  if (!trustedHashes.length) return false;
  const keys = await registeredUsbKeys(config, { settle: true });
  if (keys.length > 0) {
    activeTrustedUsbKeyPath = keys[0].keyPath;
    return true;
  }
  activeTrustedUsbKeyPath = "";
  return false;
}

async function readUsbKey(root, options = {}) {
  const normalizedRoot = normalizeUsbRoot(root);
  if (!normalizedRoot) return null;
  const keyPath = path.join(normalizedRoot, USB_KEY_FILE);
  try {
    const payload = JSON.parse(fs.readFileSync(keyPath, "utf8"));
    const secret = String(payload.secret ?? "");
    if (payload.type !== USB_KEY_TYPE || payload.version !== 2 || !/^[a-f0-9]{64}$/i.test(secret)) return null;
    const identity = await usbDriveIdentity(normalizedRoot, {
      force: Boolean(options.force),
      settle: Boolean(options.settle || options.force),
    });
    const driveIdentityHash = String(payload.driveIdentityHash || "");
    const driveIdentityVerified =
      /^[a-f0-9]{64}$/i.test(driveIdentityHash) &&
      Boolean(identity?.identityHash && safeTimingEqualHex(driveIdentityHash, identity.identityHash));

    return {
      root: normalizedRoot,
      keyPath,
      payload,
      profileId: profileForUsbPayload(profileCatalog, payload, (id) => vaultFingerprint(loadDeviceConfig(id))),
      identity,
      driveIdentityHash,
      driveIdentityVerified,
      hash: sha256Hex(secret),
      portableUnlockReady: Boolean(payload.unlock && driveIdentityVerified),
      createdAt: payload.createdAt || "",
    };
  } catch {
    return null;
  }
}

async function registeredUsbKeys(config, options = {}) {
  const trustedHashes = normalizedUsbKeyHashes(config.security);
  if (!trustedHashes.length) return [];
  const keyedRoots = driveRootsWithUsbKeyFiles();
  const newlyObserved = keyedRoots.some((root) => !observedKeyedUsbRoots.has(root));
  observedKeyedUsbRoots = new Set(keyedRoots);
  if (!keyedRoots.length) return [];
  if (newlyObserved) removableDriveScanCache.checkedAt = 0;
  const removableRoots = await removableDriveRoots({ force: Boolean(options.force) });
  const keys = [];
  for (const root of keyedRoots) {
    if (!removableRoots.includes(root)) continue;
    const key = await readUsbKey(root, options);
    if (!key || !hashListContains(trustedHashes, key.hash) || !key.driveIdentityVerified) continue;
    if ((key.payload.vaultId || key.payload.profileId) && key.profileId !== activeProfileId) continue;
    keys.push(key);
  }
  return keys;
}

function trustedProfileForKey(key) {
  if (!key?.driveIdentityVerified) return null;
  if ((key.payload.vaultId || key.payload.profileId) && !key.profileId) return null;
  const matches = profileCatalog.profiles.filter((profile) => {
    if (key.profileId && profile.id !== key.profileId) return false;
    const config = loadDeviceConfig(profile.id);
    return hasCompletedSetup(config) && hashListContains(normalizedUsbKeyHashes(config.security), key.hash);
  });
  return matches.length === 1 ? matches[0].id : null;
}

async function insertedTrustedProfile() {
  const roots = driveRootsWithUsbKeyFiles();
  if (!roots.length) return null;
  const removableRoots = await removableDriveRoots();
  const matches = [];
  for (const root of roots) {
    if (!removableRoots.includes(root)) continue;
    const key = await readUsbKey(root);
    const profileId = trustedProfileForKey(key);
    if (profileId) matches.push(profileId);
  }
  return matches.includes(activeProfileId) ? activeProfileId : matches[0] || null;
}

async function portableUsbUnlock(config, detectedKeys = null) {
  const keys = Array.isArray(detectedKeys) ? detectedKeys : await registeredUsbKeys(config, { settle: true });
  if (!keys.length) return { ok: false, message: "AtherCrypt key not detected. Reinsert the USB key and try again." };

  for (const key of keys) {
    if (!key.payload.unlock) continue;
    const unlocked = decryptUsbUnlockBundle(key.payload, key.identity?.identityHash || "");
    if (unlocked.ok) return { ok: true, bundle: unlocked.bundle, key };
  }

  return {
    ok: false,
    message: "USB key detected. Unlock once with your password, then rekey this USB for passwordless unlock.",
  };
}

function hasLocalCryptRemoteConfig(config) {
  return Boolean(readCryptRemoteConfig(config));
}

async function ensureCryptRemoteFromTrustedUsb(config, detectedKeys = null) {
  const unlocked = await portableUsbUnlock(config, detectedKeys);
  if (!unlocked.ok) return unlocked;
  try {
    ensureCryptRemoteFromStoredConfig(config, unlocked.bundle);
    return { ok: true };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : "USB key unlock failed." };
  }
}

async function usbKeyManagerStatus(options = {}) {
  const config = loadDeviceConfig();
  const trustedHashes = normalizedUsbKeyHashes(config.security);
  const localCryptReady = hasLocalCryptRemoteConfig(config);
  const includeDrives = Boolean(options && options.includeDrives);
  const removableDrives = includeDrives
    ? await removableDriveRoots({ force: Boolean(options.force) })
    : removableDriveScanCache.roots;
  const insertedKeys = (await registeredUsbKeys(config, { settle: Boolean(options.force) })).map((key) => ({
    root: key.root,
    key,
  }));

  const keys = trustedHashes.map((hash, index) => {
    const insertedKey = insertedKeys.find(
      (entry) => entry.key.hash.toLowerCase() === hash.toLowerCase() && entry.key.driveIdentityVerified,
    );
    const detectedDrive = insertedKey?.root || "";
    return {
      id: hash,
      index: index + 1,
      hashPreview: `${hash.slice(0, 8)}...${hash.slice(-6)}`,
      detected: Boolean(detectedDrive),
      detectedDrive,
      portableUnlockReady: Boolean(insertedKey?.key.portableUnlockReady),
    };
  });

  const usbUnlockReady = keys.some((key) => key.detected && (localCryptReady || key.portableUnlockReady));

  return {
    ok: true,
    profileId: activeProfileId,
    maxKeys: MAX_USB_KEYS,
    keyCount: trustedHashes.length,
    keys,
    removableDrives,
    trustedUsbPresent: keys.some((key) => key.detected),
    usbUnlockReady,
    localCryptReady,
    requiresUsbKey: Boolean(config.security.requireUsbKey),
  };
}

async function removeUsbKeyFromAllowList(hash) {
  if (typeof hash !== "string" || !/^[a-f0-9]{64}$/i.test(hash)) {
    return { ok: false, message: "Invalid USB key id." };
  }

  const config = loadDeviceConfig();
  const trustedHashes = normalizedUsbKeyHashes(config.security);
  const nextHashes = trustedHashes.filter((trustedHash) => trustedHash.toLowerCase() !== hash.toLowerCase());
  if (nextHashes.length === trustedHashes.length) {
    return { ok: false, message: "USB key is not in the allow list." };
  }

  const previousSecurity = {
    ...config.security,
    usbKeyHashes: [...trustedHashes],
    usbKeyHash: trustedHashes[0] || "",
    requireUsbKey: false,
  };

  config.security.usbKeyHashes = nextHashes;
  config.security.usbKeyHash = nextHashes[0] || "";
  config.security.requireUsbKey = false;
  saveDeviceConfig(config);

  try {
    await writeRemoteSetupMetadata(config);
  } catch (error) {
    config.security = previousSecurity;
    saveDeviceConfig(config);
    return { ok: false, message: error instanceof Error ? error.message : "USB key was not removed from Drive metadata." };
  }

  return { ok: true, message: "USB key removed from allow list." };
}

function hashRapsheetKey(key, salt, iterations = RAPSHEET_KEY_ITERATIONS) {
  return crypto.pbkdf2Sync(String(key), salt, iterations, 32, "sha256").toString("hex");
}

function hasRapsheetKey(config) {
  return hasValidKeyMaterial(config.security);
}

function hasEncryptedStorage(config) {
  return Boolean(
    config.googleDrive.encryptionMode === "crypt" &&
      config.googleDrive.encryptedFolder &&
      config.googleDrive.cryptRemote &&
      config.googleDrive.migrationCompletedAt &&
      typeof config.security.cryptSalt === "string" &&
      /^[a-f0-9]{32}$/i.test(config.security.cryptSalt),
  );
}

function hasCompletedSetup(config) {
  return Boolean(config.setupCompletedAt && hasRapsheetKey(config) && config.googleDrive.remote && hasEncryptedStorage(config));
}

function ensureCryptSalt(config) {
  if (typeof config.security.cryptSalt === "string" && /^[a-f0-9]{32}$/i.test(config.security.cryptSalt)) {
    return config.security.cryptSalt;
  }
  config.security.cryptSalt = crypto.randomBytes(16).toString("hex");
  return config.security.cryptSalt;
}

function deriveCryptPassword(key, saltHex, label, iterations = CRYPT_KEY_ITERATIONS) {
  const salt = Buffer.concat([Buffer.from(saltHex, "hex"), Buffer.from(`:${label}`, "utf8")]);
  return crypto.pbkdf2Sync(String(key), salt, iterations, 32, "sha256").toString("hex");
}

function cryptRemoteName(config) {
  return safeCryptRemoteName(config.googleDrive.cryptRemote, RAPSHEET_CRYPT_REMOTE);
}

function encryptedStoragePath(config) {
  return googleDrivePath(config.googleDrive.remote || RAPSHEET_REMOTE, config.googleDrive.encryptedFolder || RAPSHEET_ENCRYPTED_FOLDER);
}

function plainStoragePath(config) {
  return googleDrivePath(config.googleDrive.remote || RAPSHEET_REMOTE, config.googleDrive.plainFolder || RAPSHEET_FOLDER);
}

async function ensureCryptRemote(config, key) {
  const salt = ensureCryptSalt(config);
  const remoteName = cryptRemoteName(config);
  const password = deriveCryptPassword(key, salt, "crypt-password");
  const password2 = deriveCryptPassword(key, salt, "crypt-salt");
  const existing = parseRcloneConfig()[remoteName];
  if (existing && existing.type !== "crypt") throw new Error("The encrypted remote has an unexpected type. Existing configuration was preserved.");
  const command = existing ? ["config", "update", remoteName] : ["config", "create", remoteName, "crypt"];

  const result = await runRclone(
    [
      ...command,
      "remote",
      localSecureDir(),
      "filename_encryption",
      "standard",
      "directory_name_encryption",
      "true",
      "password",
      password,
      "password2",
      password2,
      "--obscure",
      "--non-interactive",
      "--no-output",
    ],
    { timeoutMs: 15000 },
  );

  if (result.status !== 0) {
    throw new Error(rcloneFailureMessage(result, "Could not configure encrypted AtherCrypt storage."));
  }
}

async function migratePlainStorageToEncrypted(config, key) {
  const remote = config.googleDrive.remote || RAPSHEET_REMOTE;
  const plainFolder = config.googleDrive.plainFolder || RAPSHEET_FOLDER;
  const plainSource = await findRemoteFolder(remote, plainFolder);
  await ensureRemoteFolder(remote, config.googleDrive.encryptedFolder || RAPSHEET_ENCRYPTED_FOLDER);

  const secureDir = localSecureDir();
  for (const entry of fs.readdirSync(secureDir, { withFileTypes: true })) {
    fs.rmSync(path.join(secureDir, entry.name), { recursive: true, force: true });
  }

  await ensureCryptRemote(config, key);

  if (plainSource.ok) {
    const result = await runRclone([
      "copy",
      plainSource.remotePath,
      `${cryptRemoteName(config)}:`,
      "--exclude",
      RAPSHEET_REMOTE_META,
      "--transfers",
      "4",
      "--checkers",
      "8",
    ]);

    if (result.status !== 0) {
      throw new Error(rcloneFailureMessage(result, "Could not copy existing data into encrypted storage."));
    }
  }

  const check = await runRclone(["lsf", `${cryptRemoteName(config)}:`, "--max-depth", "1"], { timeoutMs: 12000 });
  if (check.status !== 0) {
    throw new Error(rcloneFailureMessage(check, "Encrypted storage was created, but could not be verified."));
  }

  await pushCiphertextToDrive(config);

  config.googleDrive.encryptionMode = "crypt";
  config.googleDrive.migrationCompletedAt = new Date().toISOString();
  saveDeviceConfig(config);
  await writeRemoteSetupMetadata(config);
}

async function setRapsheetKey(key) {
  if (typeof key !== "string" || key.length < 12) {
    return { ok: false, message: "AtherCrypt key must be at least 12 characters." };
  }

  const existingConfig = loadDeviceConfig();
  if (hasRapsheetKey(existingConfig)) {
    return { ok: false, message: "An AtherCrypt key already exists. Unlock it instead of replacing it." };
  }

  if (!(await remoteExists())) {
    return { ok: false, message: "Connect Google Drive first." };
  }

  try {
    await ensureRemoteFolder(RAPSHEET_REMOTE, RAPSHEET_CONFIG_FOLDER);
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : "Could not prepare AtherCrypt metadata folder." };
  }

  const config = existingConfig;
  const salt = crypto.randomBytes(16).toString("hex");
  config.installedMode = true;
  config.setupCompletedAt = "";
  config.googleDrive.remote = RAPSHEET_REMOTE;
  config.googleDrive.plainFolder = RAPSHEET_FOLDER;
  config.googleDrive.encryptedFolder = RAPSHEET_ENCRYPTED_FOLDER;
  config.googleDrive.cryptRemote = RAPSHEET_CRYPT_REMOTE;
  config.googleDrive.encryptionMode = "";
  config.googleDrive.migrationCompletedAt = "";
  config.mount.windowsDrive = DEFAULT_MOUNT_DRIVE;
  config.security.rapsheetKeySalt = salt;
  config.security.rapsheetKeyIterations = NEW_RAPSHEET_KEY_ITERATIONS;
  config.security.rapsheetKeyHash = hashRapsheetKey(key, salt, NEW_RAPSHEET_KEY_ITERATIONS);
  ensureCryptSalt(config);
  saveDeviceConfig(config);

  try {
    await writeRemoteSetupMetadata(config);
    return { ok: true, message: "AtherCrypt key saved to Drive." };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : "Could not save AtherCrypt metadata to Drive." };
  }
}

async function encryptStorageWithRapsheetKey(key) {
  const config = loadDeviceConfig();
  if (!(await remoteExists())) {
    return { ok: false, message: "Connect Google Drive first." };
  }

  const keyCheck = verifyRapsheetKey(config, key);
  if (!keyCheck.ok) return keyCheck;

  try {
    config.installedMode = true;
    config.googleDrive.remote = RAPSHEET_REMOTE;
    config.googleDrive.plainFolder = config.googleDrive.plainFolder || RAPSHEET_FOLDER;
    config.googleDrive.encryptedFolder = config.googleDrive.encryptedFolder || RAPSHEET_ENCRYPTED_FOLDER;
    config.googleDrive.cryptRemote = config.googleDrive.cryptRemote || RAPSHEET_CRYPT_REMOTE;
    ensureCryptSalt(config);
    await migratePlainStorageToEncrypted(config, key);
    return {
      ok: true,
      message: "Encrypted storage ready. Existing data was copied; the original Drive folder was not changed.",
    };
  } catch (error) {
    saveDeviceConfig(config);
    return { ok: false, message: error instanceof Error ? error.message : "Could not prepare encrypted storage." };
  }
}

function verifyRapsheetKey(config, key) {
  if (!hasRapsheetKey(config)) return { ok: false, message: "AtherCrypt key has not been set." };
  if (typeof key !== "string" || key.length < 8) {
    return { ok: false, message: "Key must be at least 8 characters." };
  }

  const expected = Buffer.from(config.security.rapsheetKeyHash, "hex");
  const actual = Buffer.from(
    hashRapsheetKey(key, config.security.rapsheetKeySalt, config.security.rapsheetKeyIterations),
    "hex",
  );
  if (expected.length !== actual.length || !crypto.timingSafeEqual(expected, actual)) {
    return { ok: false, message: "Invalid AtherCrypt key." };
  }

  return { ok: true };
}

async function isWinFspInstalled() {
  if (process.platform !== "win32") return true;
  if (winFspInstalledCached) return true;
  try {
    const service = await runCommand(
      "sc.exe",
      ["query", "WinFsp.Launcher"],
      { timeoutMs: 2500 },
    );
    if (service.status === 0 && /STATE\s*:\s*\d+\s+RUNNING/i.test(service.stdout)) {
      winFspInstalledCached = true;
      return true;
    }
  } catch {}

  for (const key of ["HKLM\\SOFTWARE\\WOW6432Node\\WinFsp", "HKLM\\SOFTWARE\\WinFsp"]) {
    try {
      const result = await runCommand("reg.exe", ["query", key], { timeoutMs: 2500 });
      if (result.status === 0) {
        winFspInstalledCached = true;
        return true;
      }
    } catch {}
  }

  return false;
}

async function remoteExists() {
  return (await listRcloneRemotes()).includes(RAPSHEET_REMOTE);
}

async function setupStatus(options = {}) {
  let config = loadDeviceConfig();
  const restartSetup = setupRestartRequested();
  const rclonePath = bundledRclonePath();
  const [startupInstalled, winFspInstalled] = await Promise.all([startupShortcutExists(), isWinFspInstalled()]);

  if (!restartSetup && hasCompletedSetup(config) && fs.existsSync(privateRcloneConfigPath())) {
    return {
      setupComplete: winFspInstalled,
      rapsheetKeyConfigured: true,
      remoteMetadataReady: true,
      rclonePath,
      rcloneConfigPath: privateRcloneConfigPath(),
      remoteName: config.googleDrive.remote,
      remoteConfigured: true,
      folderReady: true,
      winFspInstalled,
      mountDrive: config.mount.windowsDrive || DEFAULT_MOUNT_DRIVE,
      storageMode: storageMode(config),
      removableDrives: [],
      startupInstalled,
      requiresUsbKey: config.security.requireUsbKey,
      usbKeyCount: normalizedUsbKeyHashes(config.security).length,
      encryptedStorageReady: true,
      encryptedFolder: config.googleDrive.encryptedFolder || RAPSHEET_ENCRYPTED_FOLDER,
      plainFolder: config.googleDrive.plainFolder || RAPSHEET_FOLDER,
      encryptionMode: config.googleDrive.encryptionMode || "crypt",
      migrationCompletedAt: config.googleDrive.migrationCompletedAt || "",
      setupCompletedAt: config.setupCompletedAt,
      setupRestartRequested: false,
    };
  }

  if (options.localOnly) {
    const remoteConfigured = Boolean(config.googleDrive.remote && fs.existsSync(privateRcloneConfigPath()));
    const folderReady = Boolean(config.googleDrive.setupPreparedAt);
    return {
      setupComplete: !restartSetup && hasCompletedSetup(config) && remoteConfigured && winFspInstalled,
      rapsheetKeyConfigured: hasRapsheetKey(config),
      remoteMetadataReady: folderReady,
      rclonePath,
      rcloneConfigPath: privateRcloneConfigPath(),
      remoteName: config.googleDrive.remote || RAPSHEET_REMOTE,
      remoteConfigured,
      folderReady,
      winFspInstalled,
      mountDrive: config.mount.windowsDrive || DEFAULT_MOUNT_DRIVE,
      storageMode: storageMode(config),
      removableDrives: [],
      startupInstalled,
      requiresUsbKey: false,
      usbKeyCount: normalizedUsbKeyHashes(config.security).length,
      encryptedStorageReady: hasEncryptedStorage(config),
      encryptedFolder: config.googleDrive.encryptedFolder || RAPSHEET_ENCRYPTED_FOLDER,
      plainFolder: config.googleDrive.plainFolder || RAPSHEET_FOLDER,
      encryptionMode: config.googleDrive.encryptionMode || "",
      migrationCompletedAt: config.googleDrive.migrationCompletedAt || "",
      setupCompletedAt: config.setupCompletedAt,
      setupRestartRequested: restartSetup,
    };
  }

  const remotes = await listRcloneRemotes();
  const hasRemote = remotes.includes(RAPSHEET_REMOTE);
  let remoteMetadataReady = false;

  if (hasRemote && !restartSetup) {
    remoteMetadataReady = await syncRemoteSetupMetadataToLocal(config);
    if (remoteMetadataReady) config = loadDeviceConfig();
  }
  const folderReady = hasRemote && (remoteMetadataReady || Boolean(config.googleDrive.setupPreparedAt));

  return {
    setupComplete: !restartSetup && hasCompletedSetup(config) && hasRemote && folderReady && winFspInstalled,
    rapsheetKeyConfigured: hasRapsheetKey(config),
    remoteMetadataReady,
    rclonePath,
    rcloneConfigPath: privateRcloneConfigPath(),
    remoteName: RAPSHEET_REMOTE,
    remoteConfigured: hasRemote,
    folderReady,
    winFspInstalled,
    mountDrive: config.mount.windowsDrive || DEFAULT_MOUNT_DRIVE,
    storageMode: storageMode(config),
    removableDrives: [],
    startupInstalled,
    requiresUsbKey: config.security.requireUsbKey,
    usbKeyCount: normalizedUsbKeyHashes(config.security).length,
    encryptedStorageReady: hasEncryptedStorage(config),
    encryptedFolder: config.googleDrive.encryptedFolder || RAPSHEET_ENCRYPTED_FOLDER,
    plainFolder: config.googleDrive.plainFolder || RAPSHEET_FOLDER,
    encryptionMode: config.googleDrive.encryptionMode || "",
    migrationCompletedAt: config.googleDrive.migrationCompletedAt || "",
    setupCompletedAt: config.setupCompletedAt,
    setupRestartRequested: restartSetup,
  };
}

function looksLikeGoogleAuthCancelled(result) {
  if (googleDriveAuthCancelled) return true;
  const raw = `${result?.stdout || ""} ${result?.stderr || ""}`.toLowerCase();
  return (
    result?.status === 124 ||
    raw.includes("context canceled") ||
    raw.includes("access_denied") ||
    raw.includes("canceled") ||
    raw.includes("cancelled") ||
    raw.includes("user canceled")
  );
}

function publisherGoogleClient() {
  const file = isDev
    ? process.env.ATHERCRYPT_GOOGLE_CLIENT_FILE || path.join(appRoot(), "resources", "oauth", "google-client.json")
    : path.join(process.resourcesPath, "oauth", "google-client.json");
  return readDesktopClient(file);
}

function googleConnectionStatus() {
  const config = loadDeviceConfig();
  return { ok: true, ...connectionStatus(parseRcloneConfig()[config.googleDrive.remote || RAPSHEET_REMOTE], publisherGoogleClient()) };
}

async function authenticateGoogleDrive(configPath, remote) {
  const result = await new Promise((resolve) => {
      const proc = childProcess.spawn(
        bundledRclonePath(),
        ["--config", configPath, "config", "reconnect", `${remote}:`, "--auto-confirm"],
        { cwd: appRoot(), windowsHide: true, stdio: ["ignore", "pipe", "pipe"] },
      );
      googleDriveAuthProc = proc;

      let stdout = "";
      let stderr = "";
      let settled = false;
      let timedOut = false;
      const finish = (result) => {
        if (settled) return;
        settled = true;
        googleDriveAuthProc = null;
        resolve(result);
      };

      const authTimeout = setTimeout(() => {
        timedOut = true;
        try { proc.kill(); } catch {}
      }, GOOGLE_DRIVE_AUTH_TIMEOUT_MS);

      proc.stdout?.on("data", (chunk) => { stdout = (stdout + chunk.toString()).slice(-16384); });
      proc.stderr?.on("data", (chunk) => { stderr = (stderr + chunk.toString()).slice(-16384); });
      proc.on("error", (error) => { clearTimeout(authTimeout); finish({ status: 1, stdout, stderr: error.message }); });
      proc.on("close", (status) => { clearTimeout(authTimeout); finish({ status: timedOut ? 124 : status, stdout, stderr }); });
    });

  if (googleDriveAuthCancelled) return { ok: false, cancelled: true, message: "Sign-in cancelled. Existing connection was kept." };
  if (result.status === 124) return { ok: false, message: "Google Drive sign-in timed out. Existing connection was kept. Try again." };
  if (looksLikeGoogleAuthCancelled(result)) {
    return { ok: false, cancelled: true, message: "Sign-in cancelled. Existing connection was kept." };
  }
  if (result.status !== 0) return { ok: false, message: "Google Drive sign-in failed. Existing connection was kept. Try again." };
  return { ok: true };
}

async function verifyGoogleDriveAuthorization(configPath, remote, config) {
  if (!parseRcloneConfig(configPath)[remote]?.token) throw new Error("Google Drive sign-in did not return an authorization token.");
  const options = { configPath };
  const roots = await listRemoteRootEntries(remote, options);
  const expected = vaultFingerprint(config);
  if (expected) {
    const metadata = await readRemoteSetupMetadata(remote, RAPSHEET_CONFIG_FOLDER, roots, options);
    if (!metadata || vaultFingerprint({ security: metadata.security }) !== expected) {
      throw new Error("This Google account does not contain the selected vault. Existing connection was kept. Add a separate Drive for another account.");
    }
  }
}

async function authorizeGoogleDrive(client) {
  if (!client) return { ok: false, message: "App sign-in is not configured in this build. Open Settings > Google Connection and enable Use my key." };
  googleDriveAuthCancelled = false;
  const config = loadDeviceConfig();
  const remote = config.googleDrive.remote || RAPSHEET_REMOTE;
  for (const mode of [LOCAL_COPY, CLOUD_VFS]) await assertVfsCacheClean(rcloneVfsCacheDir(mode));
  return replaceAuthorization({
    configPath: privateRcloneConfigPath(),
    prepare: (staged) => {
      const previous = parseRcloneConfig(staged)[remote] || {};
      const { token, client_id, client_secret, service_account_file, service_account_credentials, env_auth, ...options } = previous;
      writeRcloneConfigSection(remote, { ...options, type: "drive", ...client, scope: "drive", config_is_local: "true" }, staged);
    },
    authenticate: (staged) => googleDriveAuthCancelled
      ? { ok: false, cancelled: true, message: "Sign-in cancelled. Existing connection was kept." }
      : authenticateGoogleDrive(staged, remote),
    verify: async (staged) => {
      await verifyGoogleDriveAuthorization(staged, remote, config);
      if (googleDriveAuthCancelled) throw new Error("Sign-in cancelled. Existing connection was kept.");
    },
  });
}

async function connectGoogleDrive() {
  const existing = parseRcloneConfig()[RAPSHEET_REMOTE];
  let createdRemote = false;
  if (existing?.type === "drive" && existing.token) {
    const probe = await probeGoogleDriveRemote();
    if (probe.status !== 0) return { ok: false, message: "Google Drive could not be reached. Retry, or sign in again from Settings. Existing connection was kept." };
  } else {
    const response = await authorizeGoogleDrive(publisherGoogleClient());
    if (!response.ok) return response;
    createdRemote = true;
  }

  const config = loadDeviceConfig();
  config.installedMode = true;
  config.googleDrive.remote = RAPSHEET_REMOTE;
  config.googleDrive.plainFolder = RAPSHEET_FOLDER;
  config.googleDrive.encryptedFolder = RAPSHEET_ENCRYPTED_FOLDER;
  config.googleDrive.cryptRemote = RAPSHEET_CRYPT_REMOTE;
  config.googleDrive.setupPreparedAt = "";
  config.mount.windowsDrive = DEFAULT_MOUNT_DRIVE;
  saveDeviceConfig(config);

  return {
    ok: true,
    message: createdRemote ? "Google Drive connected." : "Google Drive is already connected.",
  };
}

async function prepareGoogleDriveSetup() {
  if (!(await remoteExists())) return { ok: false, message: "Connect Google Drive first." };

  const config = loadDeviceConfig();
  config.installedMode = true;
  config.googleDrive.remote = RAPSHEET_REMOTE;
  config.googleDrive.plainFolder = config.googleDrive.plainFolder || RAPSHEET_FOLDER;
  config.googleDrive.encryptedFolder = config.googleDrive.encryptedFolder || RAPSHEET_ENCRYPTED_FOLDER;
  config.googleDrive.cryptRemote = config.googleDrive.cryptRemote || RAPSHEET_CRYPT_REMOTE;

  try {
    const rootEntries = await listRemoteRootEntries(RAPSHEET_REMOTE);
    const restored = await syncRemoteSetupMetadataToLocal(config, rootEntries);
    if (!restored && (await hasUnrecognizedEncryptedStorage(RAPSHEET_REMOTE, rootEntries))) {
      return {
        ok: false,
        message: "Existing encrypted Rapsheet data was found without usable setup metadata. It was left untouched.",
      };
    }
    const preparedConfig = restored ? loadDeviceConfig() : await resetLocalSetupForUnrecognizedDrive(config);
    await ensureCanonicalDriveLayout(preparedConfig, { writeMetadata: restored });
    preparedConfig.googleDrive.setupPreparedAt = new Date().toISOString();
    saveDeviceConfig(preparedConfig);
    return {
      ok: true,
      message: restored ? "Existing encrypted storage found in Drive." : "Google Drive is ready for a new AtherCrypt key.",
      restored,
    };
  } catch (error) {
    return {
      ok: false,
      message: error instanceof Error ? error.message : "Google Drive could not be prepared.",
    };
  }
}

async function ensureDriveFolder() {
  return prepareGoogleDriveSetup();
}

async function testMount() {
  if (!(await isWinFspInstalled())) {
    return { ok: false, message: "WinFsp is required for VFS drive mode." };
  }

  try {
    await mountGoogleDrive(loadDeviceConfig());
    await lockAndSyncSession(loadDeviceConfig());
    return { ok: true, message: "Mount test passed." };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : "Mount test failed." };
  }
}

async function installUsbKey(targetDrive) {
  const drives = await removableDriveRoots({ force: true });
  const driveRoot = normalizeUsbRoot(targetDrive || drives[0]);
  if (!driveRoot || !drives.includes(driveRoot)) {
    return { ok: false, message: "No removable USB drive selected." };
  }

  const config = loadDeviceConfig();
  if (!hasRapsheetKey(config)) {
    return { ok: false, message: "Finish Google Drive setup before installing a USB key." };
  }

  const trustedHashes = normalizedUsbKeyHashes(config.security);
  const previousUsbKey = await readUsbKey(driveRoot);
  const existingKeyPath = path.join(driveRoot, USB_KEY_FILE);
  if (fs.existsSync(existingKeyPath) && !previousUsbKey) {
    return { ok: false, message: "This USB already has an unreadable key file. It was not overwritten." };
  }
  const previousUsbHash = previousUsbKey?.hash || "";
  const replacingAllowedDriveKey =
    previousUsbHash && previousUsbKey?.driveIdentityVerified ? hashListContains(trustedHashes, previousUsbHash) : false;
  if (previousUsbKey && !replacingAllowedDriveKey) {
    return { ok: false, message: "This USB key belongs to another Drive. Select that Drive or use another USB." };
  }
  if (trustedHashes.length >= MAX_USB_KEYS && !replacingAllowedDriveKey) {
    return { ok: false, message: `AtherCrypt supports up to ${MAX_USB_KEYS} USB keys. Remove one before adding another.` };
  }

  const identity = await usbDriveIdentity(driveRoot, { force: true, settle: true });
  if (!identity?.identityHash) {
    return { ok: false, message: "Could not read this removable drive identity. Try another USB drive." };
  }

  const cryptConfig = readCryptRemoteConfig(config);
  if (!cryptConfig) {
    return { ok: false, message: "Unlock AtherCrypt with your password once, then rekey this USB." };
  }

  const keyPath = path.join(driveRoot, USB_KEY_FILE);
  const secret = crypto.randomBytes(32).toString("hex");
  const createdAt = new Date().toISOString();
  const unlockBundle = {
    type: USB_UNLOCK_TYPE,
    version: 1,
    vaultId: vaultFingerprint(config),
    createdAt,
    cryptSalt: config.security.cryptSalt || "",
    rapsheetKeyHash: config.security.rapsheetKeyHash || "",
    password: cryptConfig.password,
    password2: cryptConfig.password2,
  };
  const payload = {
    type: USB_KEY_TYPE,
    version: 2,
    vaultId: vaultFingerprint(config),
    createdAt,
    secret,
    driveIdentityHash: identity.identityHash,
    driveBinding: {
      version: identity.version,
      method: process.platform === "win32" ? "win32-volume" : "portable-root",
    },
    unlock: encryptUsbUnlockBundle(secret, identity.identityHash, unlockBundle),
  };
  const stagedKeyPath = `${keyPath}.new`;
  try {
    fs.writeFileSync(stagedKeyPath, JSON.stringify(payload, null, 2), "utf8");
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : "Could not write the USB key." };
  }

  const previousSecurity = {
    ...config.security,
    usbKeyHashes: [...trustedHashes],
    usbKeyHash: trustedHashes[0] || "",
  };
  config.installedMode = true;
  config.security.requireUsbKey = false;
  const usbHash = sha256Hex(secret);
  config.security.usbKeyHashes = [
    ...new Set([...trustedHashes.filter((hash) => hash.toLowerCase() !== previousUsbHash.toLowerCase()), usbHash]),
  ];
  if (config.security.usbKeyHashes.length > MAX_USB_KEYS) {
    return { ok: false, message: `AtherCrypt supports up to ${MAX_USB_KEYS} USB keys. Remove one before adding another.` };
  }
  config.security.usbKeyHash = config.security.usbKeyHashes[0] || "";
  saveDeviceConfig(config);

  try {
    await writeRemoteSetupMetadata(config);
  } catch (error) {
    config.security = previousSecurity;
    saveDeviceConfig(config);
    try {
      fs.unlinkSync(stagedKeyPath);
    } catch {}
    return { ok: false, message: error instanceof Error ? error.message : "USB key was not added because Drive metadata could not be updated." };
  }

  try {
    fs.renameSync(stagedKeyPath, keyPath);
  } catch (error) {
    config.security = previousSecurity;
    saveDeviceConfig(config);
    try {
      await writeRemoteSetupMetadata(config);
    } catch {}
    try {
      fs.unlinkSync(stagedKeyPath);
    } catch {}
    return { ok: false, message: error instanceof Error ? error.message : "Could not activate the USB key." };
  }

  trustedUsbWasPresent = true;
  return { ok: true, message: `USB key installed. Passwordless unlock enabled for ${driveRoot}` };
}

async function completeFirstRunSetup() {
  const config = loadDeviceConfig();
  if (!hasRapsheetKey(config)) {
    return { ok: false, message: "Set an AtherCrypt key first." };
  }
  if (!config.googleDrive.remote) {
    return { ok: false, message: "Connect Google Drive first." };
  }
  if (!(await isWinFspInstalled())) {
    return { ok: false, message: "Install WinFsp before continuing." };
  }
  if (!hasEncryptedStorage(config)) {
    return { ok: false, message: "Encrypt storage before continuing. Existing Drive data will be copied, not changed." };
  }

  config.installedMode = true;
  config.setupCompletedAt = new Date().toISOString();
  saveDeviceConfig(config);

  try {
    await writeRemoteSetupMetadata(config);
    clearSetupRestartRequest();
    return { ok: true, message: "Setup complete." };
  } catch (error) {
    config.setupCompletedAt = "";
    saveDeviceConfig(config);
    return { ok: false, message: error instanceof Error ? error.message : "Could not finish setup." };
  }
}

function startupShortcutPath() {
  return path.join(
    process.env.APPDATA,
    "Microsoft",
    "Windows",
    "Start Menu",
    "Programs",
    "Startup",
    "AtherCrypt.lnk",
  );
}

function legacyStartupShortcutPath() {
  return path.join(path.dirname(startupShortcutPath()), "Rapsheet.lnk");
}

async function startupShortcutExists() {
  const config = loadDeviceConfig(LEGACY_PROFILE_ID);
  const shortcut = startupShortcutPath();
  const shortcutExists = fs.existsSync(shortcut) || fs.existsSync(legacyStartupShortcutPath());

  if (process.platform === "win32" && !isDev) {
    try {
      const options = { path: app.getPath("exe"), args: ["--hidden"] };
      const loginItem = app.getLoginItemSettings(options);
      if (loginItem.openAtLogin || shortcutExists || config.startupEnabled) {
        return true;
      }
    } catch {}
  }

  if (shortcutExists) return true;
  return Boolean(config.startupEnabled);
}

async function installStartupShortcut() {
  const config = loadDeviceConfig(LEGACY_PROFILE_ID);
  config.startupEnabled = true;
  saveDeviceConfig(config, LEGACY_PROFILE_ID);

  try {
    const startup = path.dirname(startupShortcutPath());
    fs.mkdirSync(startup, { recursive: true });
    const shortcut = startupShortcutPath();
    const target = isDev ? "wscript.exe" : app.getPath("exe");
    const args = isDev ? `"${path.join(appRoot(), "launch_rapsheet.vbs")}" hidden` : "--hidden";
    const workingDirectory = isDev ? appRoot() : path.dirname(app.getPath("exe"));
    const iconLocation = isDev ? appIconPath() : app.getPath("exe");
    const escapedShortcut = shortcut.replace(/'/g, "''");
    const escapedTarget = target.replace(/'/g, "''");
    const escapedArgs = args.replace(/'/g, "''");
    const escapedWorkingDirectory = workingDirectory.replace(/'/g, "''");
    const escapedIconLocation = iconLocation.replace(/'/g, "''");
    const ps = [
      "$w = New-Object -ComObject WScript.Shell",
      `$s = $w.CreateShortcut('${escapedShortcut}')`,
      `$s.TargetPath = '${escapedTarget}'`,
      `$s.Arguments = '${escapedArgs}'`,
      `$s.WorkingDirectory = '${escapedWorkingDirectory}'`,
      "$s.WindowStyle = 7",
      "$s.Description = 'Start AtherCrypt'",
      `$s.IconLocation = '${escapedIconLocation}'`,
      "$s.Save()",
    ].join("; ");

    const result = await runCommand("powershell.exe", ["-NoProfile", "-Command", ps], { timeoutMs: 10000 });
    if (result.status !== 0 || !fs.existsSync(shortcut)) {
      return { ok: false, message: "Could not create the Startup shortcut." };
    }
    // Keep one minimized startup entry and retire duplicate Run entries from older versions.
    if (process.platform === "win32" && !isDev) {
      for (const name of ["AtherCrypt", "Rapsheet"]) {
        app.setLoginItemSettings({ openAtLogin: false, enabled: false, name, path: app.getPath("exe"), args: ["--hidden"] });
      }
    }
    try { fs.rmSync(legacyStartupShortcutPath(), { force: true }); } catch {}
  } catch {
    return { ok: false, message: "Could not update the Startup shortcut." };
  }

  return { ok: true, message: "Startup enabled." };
}

function removeStartupShortcut() {
  const config = loadDeviceConfig(LEGACY_PROFILE_ID);
  config.startupEnabled = false;
  saveDeviceConfig(config, LEGACY_PROFILE_ID);

  try {
    if (process.platform === "win32" && !isDev) {
      for (const name of ["AtherCrypt", "Rapsheet"]) {
        app.setLoginItemSettings({ openAtLogin: false, enabled: false, name, path: app.getPath("exe"), args: ["--hidden"] });
      }
    }
  } catch {}

  try {
    const shortcut = startupShortcutPath();
    if (fs.existsSync(shortcut)) fs.unlinkSync(shortcut);
    if (fs.existsSync(legacyStartupShortcutPath())) fs.unlinkSync(legacyStartupShortcutPath());
  } catch {}

  return { ok: true, message: "Startup disabled." };
}

async function setStartupEnabled(enabled) {
  return enabled ? installStartupShortcut() : removeStartupShortcut();
}

async function installWinFsp() {
  if (await isWinFspInstalled()) return { ok: true, message: "WinFsp is already installed." };
  const installer = bundledWinFspInstallerPath();
  if (!fs.existsSync(installer)) {
    return { ok: false, message: "Bundled WinFsp installer not found. Place winfsp.msi in resources/installers." };
  }
  try {
    childProcess.spawn("msiexec.exe", ["/i", installer], { detached: true, stdio: "ignore", windowsHide: false }).unref();
    return { ok: true, message: "WinFsp installer launched." };
  } catch (error) {
    return { ok: false, message: error.message || "Could not launch WinFsp installer." };
  }
}

function showMainWindow() {
  mainWindowShowRequested = true;
  if (!mainWindow || mainWindow.isDestroyed() || !mainWindowPainted || !mainRendererReady) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.webContents.invalidate();
  mainWindow.focus();
}

function notifyRenderer(channel, payload) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.webContents.send(channel, payload);
}

async function openMountedDrive(drive) {
  if (process.platform !== "win32") return;
  try {
    childProcess.spawn("explorer.exe", [drivePath(drive)], {
      detached: true,
      stdio: "ignore",
      windowsHide: false,
    }).unref();
  } catch {}
}

function cancelScheduledExplorerOpen() {
  if (explorerOpenTimer) clearTimeout(explorerOpenTimer);
  explorerOpenTimer = null;
}

function scheduleExplorerOpen(drive) {
  cancelScheduledExplorerOpen();
  const profileId = activeProfileId;
  explorerOpenTimer = setTimeout(() => {
    explorerOpenTimer = null;
    if (activeProfileId === profileId && mountedDrive === drive && mountState.state === "mounted") {
      void openMountedDrive(drive);
    }
  }, 500);
  explorerOpenTimer.unref?.();
}

function hideMainWindowToTray() {
  mainWindowShowRequested = false;
  if (!mainWindow) return;
  mainWindow.hide();
}

async function resetAccountForReconnect() {
  if (mountedDrive || mountProcess || inFlightLockPromise || inFlightMountPromise || unlockOperationInFlight || autoMounting) {
    throw new Error("Lock the Drive and wait for sync before disconnecting.");
  }
  if (fs.existsSync(localSessionPath())) throw new Error("Sync pending changes before disconnecting. Cached files were preserved.");
  const previous = loadDeviceConfig();
  const next = freshDeviceConfig();
  next.mount.storageMode = storageMode(previous);
  next.startupEnabled = previous.startupEnabled;
  saveDeviceConfig(next);
  fs.rmSync(privateRcloneConfigPath(), { force: true });
  setMountState("idle");
}

function quitApp() {
  if (quitAfterUnmount) return;
  quitAfterUnmount = true;
  isQuitting = true;
  lockAndSyncSession(loadDeviceConfig())
    .then(() => app.quit())
    .catch((error) => {
      if (!mountedDrive && !mountProcess) {
        app.quit();
        return;
      }
      quitAfterUnmount = false;
      isQuitting = false;
      showMainWindow();
      dialog.showErrorBox("AtherCrypt could not dismount", formatRapsheetError(error, "Close open files and retry Quit."));
    });
}

function createTray() {
  if (tray) return tray;

  const icon = appIcon().resize({ width: 16, height: 16 });
  tray = new Tray(icon);
  tray.setToolTip("AtherCrypt");
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: "Show AtherCrypt", click: showMainWindow },
      { type: "separator" },
      { label: "Quit", click: quitApp },
    ]),
  );
  tray.on("double-click", showMainWindow);
  tray.on("click", showMainWindow);
  return tray;
}

async function autoMountFromTrustedUsb() {
  if (autoMounting || autoLocking || usbWatcherInFlight || unlockOperationInFlight || setupOperationInFlight || inFlightLockPromise) return;
  usbWatcherInFlight = true;

  try {
  let config = loadDeviceConfig();
  if (!autoMountSuppressed && !mountedDrive) {
    const keyProfileId = await insertedTrustedProfile();
    if (keyProfileId && keyProfileId !== activeProfileId) {
      try {
        activateDriveProfile(keyProfileId, { automatic: true });
        config = loadDeviceConfig();
      } catch {
        return;
      }
    }
  }
  if (setupRestartRequested() || !hasCompletedSetup(config)) return;
  if (!hasRapsheetKey(config) || !config.googleDrive.remote) return;
  if (mountedDrive && isMountedDriveReady(mountedDrive)) {
    if (!currentSessionRequiresUsb) return;

    if (activeTrustedUsbKeyPath) {
      try {
        if (!fs.existsSync(activeTrustedUsbKeyPath)) {
          trustedUsbWasPresent = false;
          activeTrustedUsbKeyPath = "";
          autoLocking = true;
          autoMountSuppressed = false;
          notifyRenderer("rapsheet:auto-mount-state", { state: "locking", message: "AtherCrypt key removed. Locking." });
          try {
            await lockAndSyncSession(config);
            notifyRenderer("rapsheet:auto-locked", { message: "AtherCrypt key removed." });
           } catch (error) {
             notifyRenderer("rapsheet:auto-locked", {
               message: formatRapsheetError(error, "AtherCrypt key was removed. Encrypted changes are pending sync."),
               pendingSync: fs.existsSync(localSessionPath()),
             });
          } finally {
            autoLocking = false;
          }
          return;
        }
      } catch {}
    }

    if (await hasTrustedUsbKey(config)) {
      trustedUsbWasPresent = true;
      return;
    }
    if (!trustedUsbWasPresent) return;

    autoLocking = true;
    trustedUsbWasPresent = false;
    activeTrustedUsbKeyPath = "";
    autoMountSuppressed = false;
    notifyRenderer("rapsheet:auto-mount-state", { state: "locking", message: "AtherCrypt key removed. Locking." });
    try {
      await lockAndSyncSession(config);
      notifyRenderer("rapsheet:auto-locked", { message: "AtherCrypt key removed." });
    } catch (error) {
      notifyRenderer("rapsheet:auto-locked", {
        message: formatRapsheetError(error, "AtherCrypt key was removed. Encrypted changes are pending sync."),
        pendingSync: fs.existsSync(localSessionPath()),
      });
    } finally {
      autoLocking = false;
    }
    return;
  }

    if (autoMountSuppressed && !usbChangedSinceSuppression()) return;
    const trustedUsbKeys = await registeredUsbKeys(config);
    if (!trustedUsbKeys.length) {
      autoMountSuppressed = false;
      trustedUsbWasPresent = false;
      activeTrustedUsbKeyPath = "";
      return;
    }
    const localCryptReady = hasLocalCryptRemoteConfig(config);
    const portableUnlockAvailable = trustedUsbKeys.some((key) => key.portableUnlockReady);
    if (!localCryptReady && !portableUnlockAvailable) {
      trustedUsbWasPresent = true;
      activeTrustedUsbKeyPath = trustedUsbKeys[0].keyPath;
      return;
    }
  if (autoMountSuppressed || trustedUsbWasPresent) {
    trustedUsbWasPresent = true;
    activeTrustedUsbKeyPath = trustedUsbKeys[0].keyPath;
    return;
  }

    trustedUsbWasPresent = true;
    activeTrustedUsbKeyPath = trustedUsbKeys[0].keyPath;
    autoMounting = true;
    setMountState("mounting", "Mounting AtherCrypt drive.");
    notifyRenderer("rapsheet:auto-mount-state", { state: "mounting" });

    try {
      if (portableUnlockAvailable) {
        const usbUnlock = await ensureCryptRemoteFromTrustedUsb(config, trustedUsbKeys);
        if (!usbUnlock.ok) throw new Error(usbUnlock.message);
      }
    const mountInfo = await mountGoogleDrive(config);
    if (!(await hasTrustedUsbKey(config))) {
      await lockAndSyncSession(config);
      notifyRenderer("rapsheet:auto-locked", { message: "AtherCrypt key was removed during unlock." });
      return;
    }
    currentSessionRequiresUsb = true;
    currentSessionManualLockOnly = true;
    startBackgroundSync();
    notifyRenderer("rapsheet:auto-mounted", {
      profileId: activeProfileId,
      drive: mountInfo.drive,
      remotePath: mountInfo.remotePath,
      sessionDurationMs: sessionDurationMs(config),
    });
    if (mainWindow && mainWindow.isVisible()) {
      showMainWindow();
      scheduleExplorerOpen(mountInfo.drive);
    }
  } catch (error) {
    const message = formatRapsheetError(error, "Trusted USB auto-mount failed.");
    setMountState("error", message);
    notifyRenderer("rapsheet:auto-mount-state", {
      state: "error",
      message,
    });
  } finally {
    autoMounting = false;
  }
  } finally {
    usbWatcherInFlight = false;
    startupTrustedUsbCheckComplete = true;
  }
}

function startTrustedUsbWatcher() {
  if (autoMountTimer) return;
  autoMountTimer = setInterval(() => {
    autoMountFromTrustedUsb();
  }, USB_DRIVE_SCAN_INTERVAL_MS);
  autoMountFromTrustedUsb();
}

function ciphertextSyncCommonArgs() {
  return [
    "--create-empty-src-dirs",
    "--transfers", "16",
    "--checkers", "32",
    "--fast-list",
    "--drive-pacer-min-sleep", "10ms",
    "--drive-pacer-burst", "200",
    "--drive-use-trash=false",
    "--drive-chunk-size", "64M",
  ];
}

function remoteHistoryDir(config) {
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const remote = config.googleDrive.remote || RAPSHEET_REMOTE;
  return `${googleDrivePath(remote, vaultRootFolder(config))}/rapsheet-history/${stamp}`;
}

function getDirectoryState(dirPath) {
  try {
    if (!fs.existsSync(dirPath)) return { count: 0, maxMtime: 0, totalSize: 0 };
    let count = 0;
    let maxMtime = 0;
    let totalSize = 0;
    const stack = [dirPath];
    while (stack.length > 0) {
      const current = stack.pop();
      const entries = fs.readdirSync(current, { withFileTypes: true });
      for (const entry of entries) {
        const full = path.join(current, entry.name);
        if (entry.isDirectory()) {
          stack.push(full);
        } else if (entry.isFile()) {
          count++;
          const stat = fs.statSync(full);
          if (stat.mtimeMs > maxMtime) maxMtime = stat.mtimeMs;
          totalSize += stat.size;
        }
      }
    }
    return { count, maxMtime, totalSize };
  } catch {
    return { count: -1, maxMtime: 0, totalSize: 0 };
  }
}

async function pullCiphertextFromDrive(config) {
  setMountState("mounting", "Pulling encrypted vault from Google Drive.");
  const result = await runRclone(
    ["sync", encryptedStoragePath(config), localSecureDir(), ...ciphertextSyncCommonArgs()],
    { timeoutMs: CIPHERTEXT_SYNC_TIMEOUT_MS },
  );

  if (result.status !== 0) {
    throw new Error(rcloneFailureMessage(result, "Could not pull encrypted AtherCrypt data from Google Drive."));
  }
  localCiphertextStateAtMount = getDirectoryState(localSecureDir());
}

async function pushCiphertextToDrive(config, options = {}) {
  const currentState = options.force ? null : getDirectoryState(localSecureDir());
  if (
    !options.force &&
    localCiphertextStateAtMount.count >= 0 &&
    currentState.count === localCiphertextStateAtMount.count &&
    currentState.maxMtime === localCiphertextStateAtMount.maxMtime &&
    currentState.totalSize === localCiphertextStateAtMount.totalSize
  ) {
    return;
  }

  const result = await runRclone(
    [
      "sync",
      localSecureDir(),
      encryptedStoragePath(config),
      "--backup-dir",
      remoteHistoryDir(config),
      ...ciphertextSyncCommonArgs(),
    ],
    { timeoutMs: CIPHERTEXT_SYNC_TIMEOUT_MS },
  );

  if (result.status !== 0) {
    throw new Error(rcloneFailureMessage(result, "Could not sync encrypted AtherCrypt data back to Google Drive."));
  }
  localCiphertextStateAtMount = currentState || getDirectoryState(localSecureDir());
}

function stopBackgroundSync() {
  if (backgroundSyncTimer) clearInterval(backgroundSyncTimer);
  backgroundSyncTimer = null;
}

async function backgroundSyncOnce() {
  if (storageMode(loadDeviceConfig()) === CLOUD_VFS) return;
  if (backgroundSyncPromise) return backgroundSyncPromise;
  if (!mountedDrive || !isMountedDriveReady(mountedDrive)) return;
  backgroundSyncRunning = true;
  backgroundSyncPromise = pushCiphertextToDrive(loadDeviceConfig())
    .catch(() => {
      // The lock-time push retries; the local recovery marker remains until it succeeds.
    })
    .finally(() => {
      backgroundSyncRunning = false;
      backgroundSyncPromise = null;
    });
  return backgroundSyncPromise;
}

function startBackgroundSync() {
  stopBackgroundSync();
  if (storageMode(loadDeviceConfig()) === CLOUD_VFS) return;
  backgroundSyncTimer = setInterval(() => {
    backgroundSyncOnce().catch(() => {});
  }, BACKGROUND_SYNC_INTERVAL_MS);
  backgroundSyncTimer.unref?.();
}

async function lockAndSyncSession(config = loadDeviceConfig()) {
  if (inFlightLockPromise) return inFlightLockPromise;

  cancelScheduledExplorerOpen();
  lockUnmountPromise = new Promise((resolve) => { finishLockUnmount = resolve; });
  inFlightLockPromise = (async () => {
    stopBackgroundSync();
    const runningBackgroundSync = backgroundSyncPromise;
    const hadSession = Boolean(mountProcess || mountedDrive) || fs.existsSync(localSessionPath());
    let mode;
    setMountState("locking", "Unmounting AtherCrypt drive.");
    try {
      mode = sessionStorageMode(readLocalSession() || { storageMode: storageMode(config) });
      if (!mountProcess && fs.existsSync(localSessionPath())) {
        await recoverPendingLocalSession(config);
      }
      await unmountGoogleDrive();
      if (hadSession) await assertVfsCacheClean(rcloneVfsCacheDir(mode));
      markLocalSessionVfsFlushed();
    } catch (error) {
      setMountState("error", formatRapsheetError(error, "Could not unmount Drive."));
      finishLockUnmount?.({ ok: false, message: formatRapsheetError(error, "Could not unmount Drive.") });
      throw error;
    }
    finishLockUnmount?.({ ok: true });
    notifyRenderer("rapsheet:drive-unmounted", { profileId: activeProfileId, syncing: hadSession && mode === LOCAL_COPY });
    setMountState("syncing", "Syncing encrypted data to Google Drive.");
    if (runningBackgroundSync) await runningBackgroundSync;

    if (!hadSession || !hasEncryptedStorage(config) || mode === CLOUD_VFS) {
      clearLocalSession();
      setMountState("idle");
      notifyRenderer("rapsheet:sync-state", { state: "idle", profileId: activeProfileId });
      return;
    }

    try {
      await pushCiphertextToDrive(config, { force: true });
      clearLocalSession();
      setMountState("idle");
      notifyRenderer("rapsheet:sync-state", { state: "idle", profileId: activeProfileId });
    } catch (error) {
      setMountState("sync-pending", "AtherCrypt is locked. Encrypted changes are pending sync to Google Drive.");
      notifyRenderer("rapsheet:sync-state", {
        state: "sync-pending",
        profileId: activeProfileId,
        message: formatRapsheetError(error, "Encrypted changes are pending sync."),
      });
      throw error;
    }
  })();

  try {
    await inFlightLockPromise;
  } finally {
    inFlightLockPromise = null;
    lockUnmountPromise = null;
    finishLockUnmount = null;
  }
}

function writeLocalSession(config, drive) {
  writeLocalSessionRecord({
    startedAt: new Date().toISOString(),
    drive,
    secure: localSecureDir(),
    remotePath: encryptedStoragePath(config),
    profileId: activeProfileId,
    storageMode: storageMode(config),
    vfsFlushed: false,
  });
}

function writeLocalSessionRecord(session) {
  const target = localSessionPath();
  const temporary = `${target}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(temporary, JSON.stringify(session, null, 2), { mode: 0o600 });
    fs.renameSync(temporary, target);
  } finally {
    try { fs.rmSync(temporary, { force: true }); } catch {}
  }
}

function clearLocalSession() {
  try {
    fs.rmSync(localSessionPath(), { force: true });
  } catch {}
}

function readLocalSession() {
  try {
    return JSON.parse(fs.readFileSync(localSessionPath(), "utf8"));
  } catch {
    return null;
  }
}

function markLocalSessionVfsFlushed() {
  const session = readLocalSession();
  if (!session) return;
  session.vfsFlushed = true;
  writeLocalSessionRecord(session);
}

function recordLocalMountProcess(pid) {
  const session = readLocalSession();
  if (!session || !Number.isInteger(pid) || pid <= 0) return;
  session.mountPid = pid;
  session.rclonePath = path.resolve(bundledRclonePath());
  try {
    writeLocalSessionRecord(session);
  } catch {}
}

async function stopRecordedMountProcess() {
  if (process.platform !== "win32") return false;
  const session = readLocalSession();
  const pid = Number(session?.mountPid);
  const expectedPath = String(session?.rclonePath || "");
  if (!Number.isInteger(pid) || pid <= 0 || !expectedPath) return false;

  const result = await runCommand(
    "powershell.exe",
    [
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      `$process = Get-CimInstance Win32_Process -Filter 'ProcessId = ${pid}' -ErrorAction SilentlyContinue; if ($process) { $process | Select-Object ExecutablePath,CommandLine | ConvertTo-Json -Compress }`,
    ],
    { timeoutMs: 4000 },
  );
  let recordedProcess = null;
  try {
    recordedProcess = JSON.parse(result.stdout.trim());
  } catch {}
  const sameExecutable = recordedProcess?.ExecutablePath &&
    path.resolve(recordedProcess.ExecutablePath).toLowerCase() === path.resolve(expectedPath).toLowerCase();
  const commandLine = String(recordedProcess?.CommandLine || "").toLowerCase();
  if (
    !sameExecutable ||
    !commandLine.includes(privateRcloneConfigPath().toLowerCase()) ||
    !commandLine.includes(String(session.drive || "R:").toLowerCase()) ||
    !/\bmount\b/.test(commandLine)
  ) return false;

  await runCommand("taskkill.exe", ["/F", "/PID", String(pid), "/T"], { timeoutMs: 5000 });
  if (!(await waitForMountedDriveRelease(session.drive, 3000))) {
    throw new Error("The previous AtherCrypt mount is still active. Restart Windows, then unlock again.");
  }
  return true;
}

async function recoverPendingLocalSession(config) {
  if (!fs.existsSync(localSessionPath())) return false;

  setMountState("syncing", "Recovering encrypted changes from the previous session.");
  try {
    const session = readLocalSession();
    if (!session) throw new Error("The pending sync record is damaged. Local encrypted data has been preserved.");
    const mode = sessionStorageMode(session);
    if (
      path.resolve(String(session.secure || "")) !== path.resolve(localSecureDir()) ||
      session.remotePath !== encryptedStoragePath(config) ||
      (session.profileId && session.profileId !== activeProfileId)
    ) {
      throw new Error("The pending sync belongs to a different Drive. No local data has been changed.");
    }
    await stopRecordedMountProcess();
    if (!session.vfsFlushed) {
      ensureCryptRemoteTarget(config, mode);
      await startFixedDriveMount(config, config.mount.windowsDrive || "R:", mode);
      await waitForVfsWrites(60000);
      await unmountGoogleDrive();
      await assertVfsCacheClean(rcloneVfsCacheDir(mode));
      markLocalSessionVfsFlushed();
    }
    if (mode === LOCAL_COPY) await pushCiphertextToDrive(config, { force: true });
    clearLocalSession();
    setMountState("idle");
    return true;
  } catch (error) {
    setMountState("sync-pending", "Encrypted local changes could not be synced to Google Drive.");
    throw error;
  }
}

function hasLocalSetupReady() {
  try {
    return !setupRestartRequested() && hasCompletedSetup(loadDeviceConfig()) && fs.existsSync(privateRcloneConfigPath());
  } catch {
    return false;
  }
}

function ensureCryptRemotePointsLocal(config) {
  ensureCryptRemoteTarget(config, LOCAL_COPY);
}

function ensureCryptRemoteTarget(config, mode = storageMode(config)) {
  const remoteName = cryptRemoteName(config);
  const section = parseRcloneConfig()[remoteName];
  if (!section || section.type !== "crypt" || !section.password || !section.password2) return;

  const target = mode === CLOUD_VFS ? encryptedStoragePath(config) : path.resolve(localSecureDir());
  if (String(section.remote || "") === target) return;

  writeRcloneConfigSection(remoteName, { ...section, remote: target });
}

async function startFixedDriveMount(config, drive, mode = storageMode(config)) {
  if (isMountedDriveReady(drive)) throw new Error(`Drive ${drive} is already in use.`);
  const remotePath = `${cryptRemoteName(config)}:`;
  const mountLogPath = rcloneMountLogPath();
  const mountControl = {
    port: await reserveLoopbackPort(),
    user: crypto.randomBytes(12).toString("hex"),
    password: crypto.randomBytes(32).toString("hex"),
  };
  const baseArgs = [
    "--config", privateRcloneConfigPath(),
    "--cache-dir", rcloneVfsCacheDir(mode),
    "--log-file", mountLogPath,
    "--log-level", "NOTICE",
    "--rc", "--rc-addr", `127.0.0.1:${mountControl.port}`,
    "--rc-user", mountControl.user,
    "--rc-pass", mountControl.password,
    "--transfers", "4",
    "--checkers", "8",
    "mount", remotePath, drive,
    "--volname", DRIVE_LABEL,
    ...vfsMountArgs(mode),
  ];

  try {
    fs.writeFileSync(mountLogPath, `[${new Date().toISOString()}] starting fixed-drive VFS mount\n`, "utf8");
  } catch {}

  let mountExit = null;
  const proc = childProcess.spawn(bundledRclonePath(), baseArgs, {
    cwd: appRoot(),
    windowsHide: true,
    stdio: ["ignore", "pipe", "pipe"],
  });
  mountProcess = proc;
  mountedDrive = drive;
  mountRcConnection = mountControl;
  recordLocalMountProcess(proc.pid);

  const appendOutput = (chunk) => {
    try { fs.appendFileSync(mountLogPath, chunk.toString(), "utf8"); } catch {}
  };
  proc.stdout?.on("data", appendOutput);
  proc.stderr?.on("data", appendOutput);
  proc.once("exit", (code, signal) => {
    mountExit = { code, signal };
    if (mountProcess === proc) {
      const unexpected = mountState.state !== "locking" && mountState.state !== "syncing";
      mountProcess = null;
      mountedDrive = null;
      if (mountRcConnection === mountControl) mountRcConnection = null;
      if (unexpected) {
        cancelScheduledExplorerOpen();
        setMountState("error", "AtherCrypt mount stopped unexpectedly.");
        notifyRenderer("rapsheet:auto-mount-state", {
          state: "error",
          message: "AtherCrypt mount stopped unexpectedly. Local encrypted changes were preserved for recovery.",
        });
      }
    }
  });
  proc.once("error", (error) => { mountExit = { code: 1, signal: "", error }; });

  const deadline = Date.now() + (mode === CLOUD_VFS ? GOOGLE_DRIVE_REQUEST_TIMEOUT_MS : MOUNT_READY_TIMEOUT_MS);
  while (Date.now() < deadline) {
    if (isMountedDriveReady(drive)) break;
    if (mountExit) break;
    await wait(150);
  }
  if (isMountedDriveReady(drive) && (await waitForMountControl())) return { drive, remotePath };

  const detail = recentMountFailureLog();
  await unmountGoogleDrive({ force: true });
  throw new Error(detail ? `AtherCrypt drive mount failed: ${detail}` : "AtherCrypt drive mount did not appear. Ensure WinFsp is installed, then try again.");
}

async function mountGoogleDrive(config) {
  if (inFlightMountPromise) return inFlightMountPromise;

  inFlightMountPromise = (async () => {
    validateDriveConfig(config);
    if (!hasEncryptedStorage(config)) {
      throw new Error("Encrypted storage is not ready. Run setup encryption first; existing Drive data will not be changed.");
    }

    if (!(await isWinFspInstalled())) {
      throw new Error("WinFsp is required for VFS drive mode. Install WinFsp from setup, then unlock again.");
    }

    const drive = config.mount.windowsDrive || "R:";
    const remotePath = `${cryptRemoteName(config)}:`;

    if (mountProcess && mountedDrive === drive && isMountedDriveReady(drive)) {
      setMountState("mounted");
      return { drive, remotePath };
    }

    setMountState("mounting", "Preparing AtherCrypt drive.");
    await unmountGoogleDrive();
    await recoverPendingLocalSession(config);
    if (!usesCanonicalDriveLayout(config)) {
      setMountState("mounting", "Consolidating the Google Drive layout.");
      await ensureCanonicalDriveLayout(config);
    }
    if (storageMode(config) === LOCAL_COPY) {
      setMountState("mounting", "Syncing encrypted vault from Google Drive.");
      await pullCiphertextFromDrive(config);
    }
    writeLocalSession(config, drive);
    ensureCryptRemoteTarget(config);
    setMountState("mounting", "Starting fixed-drive VFS mount.");
    const mounted = await startFixedDriveMount(config, drive);
    setMountState("mounted");
    return mounted;
  })();

  try {
    return await inFlightMountPromise;
  } finally {
    inFlightMountPromise = null;
  }
}

async function unmountGoogleDrive(options = {}) {
  cancelScheduledExplorerOpen();
  const drive = mountedDrive;
  const proc = mountProcess;

  if (!proc) {
    if (!(await waitForMountedDriveRelease(drive, 1000))) {
      throw new Error("Drive R: is still occupied. Close its open files and retry.");
    }
    clearSessionCountdown();
    return;
  }

  if (!options.force && isMountedDriveReady(drive)) {
    const cloud = sessionStorageMode(readLocalSession()) === CLOUD_VFS;
    setMountState("locking", cloud ? "Uploading pending file changes." : "Finishing local VFS writes.");
    await waitForVfsWrites(cloud ? 60000 : 15000);
    await Promise.race([
      mountRcRequest("core/quit", {}, 3000).catch(() => {}),
      wait(200),
    ]);
    if (!(await waitForMountedDriveRelease(drive, 5000))) {
      throw new Error("AtherCrypt drive is still in use. Close open files and retry locking.");
    }
  } else {
    try { proc.kill(); } catch {}
    if (!(await waitForMountedDriveRelease(drive, 2000))) {
      throw new Error("AtherCrypt drive did not release after a failed mount.");
    }
  }
  clearSessionCountdown();
  mountedDrive = null;
  mountProcess = null;
  mountRcConnection = null;
  currentSessionRequiresUsb = false;
  currentSessionManualLockOnly = false;
}

function mountedSessionStatus() {
  const config = loadDeviceConfig();
  const drive = mountedDrive;
  const mountProcessActive = Boolean(drive && mountProcess);
  const mounted = Boolean(mountProcessActive && (isMountedDriveReady(drive) || mountState.state === "mounted"));
  const mounting = !mounted && (mountState.state === "mounting" || autoMounting || Boolean(inFlightMountPromise));
  const checkingUsb = Boolean(
    !startupTrustedUsbCheckComplete &&
    !setupRestartRequested() &&
    hasCompletedSetup(config) &&
    normalizedUsbKeyHashes(config.security).length > 0
  );
  return {
    profileId: activeProfileId,
    mounted,
    mounting,
    syncing: Boolean(inFlightLockPromise),
    checkingUsb,
    state: mountState.state,
    message: mountState.message,
    drive: mounted ? drive : null,
    remotePath: mounted ? `${cryptRemoteName(config)}:` : null,
    manualLockOnly: mounted && currentSessionManualLockOnly,
    sessionEndsAt: mounted && !currentSessionManualLockOnly ? sessionDeadline : 0,
    sessionDurationMs: sessionDurationMs(config),
    storageMode: storageMode(config),
  };
}

function isTrustedRendererUrl(url) {
  if (typeof url !== "string" || !url) return false;
  if (!useLocalRenderer) return url.startsWith("http://127.0.0.1:5288/");
  try {
    const parsed = new URL(url);
    return parsed.protocol === "file:" && path.resolve(fileURLToPath(parsed)) === path.resolve(rendererIndexPath());
  } catch {
    return false;
  }
}

function isTrustedRendererEvent(event) {
  if (!mainWindow || event.sender !== mainWindow.webContents) return false;
  return isTrustedRendererUrl(event.senderFrame?.url || event.sender.getURL());
}

function registerTrustedHandler(channel, handler) {
  ipcMain.handle(channel, async (event, ...args) => {
    if (!isTrustedRendererEvent(event)) {
      return { ok: false, message: "Blocked request from an untrusted page." };
    }
    const quiet = channel.startsWith("diagnostics:") || /:(get-|list$|check-|resize-|minimize-|close-)/.test(channel);
    const finish = quiet ? null : diagnostics?.start(channel);
    try {
      const result = await handler(event, ...args);
      const diagnosticId = finish?.(result);
      return result?.ok === false && diagnosticId ? { ...result, diagnosticId } : result;
    } catch (error) {
      const diagnosticId = finish?.(null, error) || diagnostics?.record("main-failure", { code: failureCode(error) });
      if (quiet) throw error;
      return { ok: false, message: formatRapsheetError(error, "The operation failed."), diagnosticId };
    }
  });
}

function diagnosticReport() {
  const config = loadDeviceConfig();
  const status = mountedSessionStatus();
  return diagnostics.report({
    ...status,
    pendingSync: fs.existsSync(localSessionPath()),
    winFspInstalled: winFspInstalledCached,
    setupComplete: hasCompletedSetup(config),
    remoteConfigured: Boolean(parseRcloneConfig()[config.googleDrive.remote]?.type === "drive"),
    usbDetected: Boolean(activeTrustedUsbKeyPath),
    profileCount: profileCatalog?.profiles?.length || 0,
  });
}

function createWindow() {
  mainWindowPainted = false;
  mainRendererReady = false;
  const initialSetupState = hasLocalSetupReady() ? "complete" : "incomplete";
  const win = new BrowserWindow({
    width: 560,
    height: SETUP_WINDOW_HEIGHT,
    minWidth: 560,
    minHeight: SETUP_WINDOW_HEIGHT,
    maxWidth: 560,
    maxHeight: SETUP_WINDOW_HEIGHT,
    useContentSize: true,
    resizable: false,
    backgroundColor: "#090907",
    title: "AtherCrypt",
    icon: appIcon(),
    frame: false,
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      additionalArguments: [`--rapsheet-initial-setup=${initialSetupState}`],
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      webviewTag: false,
      allowRunningInsecureContent: false,
      devTools: isDev,
    },
  });
  mainWindow = win;
  win.once("ready-to-show", () => {
    if (mainWindow !== win) return;
    mainWindowPainted = true;
    if (mainWindowShowRequested && mainRendererReady) showMainWindow();
  });
  try {
    const iconImg = appIcon();
    if (!iconImg.isEmpty()) win.setIcon(iconImg);
  } catch {}

  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", (event, url) => {
    if (!isTrustedRendererUrl(url)) event.preventDefault();
  });
  win.webContents.on("will-attach-webview", (event) => event.preventDefault());
  win.webContents.on("did-finish-load", () => diagnostics?.record("renderer-loaded"));
  win.webContents.on("did-fail-load", (_event, code) => diagnostics?.record("renderer-failure", { code: "renderer-load", status: code }));
  win.webContents.on("render-process-gone", () => diagnostics?.record("renderer-exit", { code: "renderer-crash" }));

  win.on("minimize", (event) => {
    event.preventDefault();
    hideMainWindowToTray();
  });

  win.on("close", (event) => {
    if (isQuitting) return;
    event.preventDefault();
    hideMainWindowToTray();
  });

  win.on("closed", () => {
    if (mainWindow === win) mainWindow = null;
  });

  if (!useLocalRenderer) {
    win.loadURL("http://127.0.0.1:5288");
  } else {
    win.loadFile(rendererIndexPath());
  }
}

if (gotSingleInstanceLock) {
app.whenReady().then(() => {
  session.defaultSession.setPermissionRequestHandler((_webContents, _permission, callback) => callback(false));
  session.defaultSession.setPermissionCheckHandler(() => false);
  if (process.platform === "win32") {
    app.setAppUserModelId("com.rapsheet.app");
  }
  try {
    profileCatalog = loadCatalog(stateDir());
    activeProfileId = profileCatalog.activeId;
  } catch (error) {
    dialog.showErrorBox("AtherCrypt Drive catalog error", error instanceof Error ? error.message : String(error));
    app.quit();
    return;
  }
  try {
    ensureDeviceLayout();
  } catch (error) {
    dialog.showErrorBox("AtherCrypt Drive configuration error", error instanceof Error ? error.message : String(error));
    app.quit();
    return;
  }
  if (loadDeviceConfig(LEGACY_PROFILE_ID).startupEnabled) {
    installStartupShortcut().catch(() => {});
  }
  createTray();

  let lastRendererDiagnosticAt = 0;
  let rendererReadyReported = false;
  registerTrustedHandler("diagnostics:renderer-event", (_event, code) => {
    if (code === "renderer-ready") {
      if (!rendererReadyReported) diagnostics?.record("renderer-ready");
      rendererReadyReported = true;
      if (!mainRendererReady) {
        mainRendererReady = true;
        if (mainWindowShowRequested && mainWindowPainted) showMainWindow();
      }
      return { ok: true };
    }
    if (!["renderer-error", "renderer-rejection", "csp-script", "csp-style", "csp-connect"].includes(code)) return { ok: false };
    if (Date.now() - lastRendererDiagnosticAt >= 1000) {
      diagnostics?.record("renderer-failure", { code });
      lastRendererDiagnosticAt = Date.now();
    }
    return { ok: true };
  });
  registerTrustedHandler("diagnostics:export", async () => {
    const result = await dialog.showSaveDialog(mainWindow, {
      title: "Export AtherCrypt diagnostics",
      defaultPath: `AtherCrypt-diagnostics-${new Date().toISOString().slice(0, 10)}.json`,
      filters: [{ name: "Diagnostic report", extensions: ["json"] }],
    });
    if (result.canceled || !result.filePath) return { ok: true, cancelled: true };
    try {
      fs.writeFileSync(result.filePath, JSON.stringify(diagnosticReport(), null, 2), { mode: 0o600 });
      return { ok: true, message: "Diagnostic report saved." };
    } catch {
      return { ok: false, message: "Could not save the diagnostic report. Choose another location." };
    }
  });

  registerTrustedHandler("profiles:list", () => ({ ok: true, ...driveProfilesStatus() }));
  registerTrustedHandler("profiles:create", (_event, name) => {
    try { return { ok: true, ...createDriveProfile(name) }; }
    catch (error) { return { ok: false, message: error.message }; }
  });
  registerTrustedHandler("profiles:select", (_event, id) => {
    try { return { ok: true, ...activateDriveProfile(id) }; }
    catch (error) { return { ok: false, message: error.message }; }
  });
  registerTrustedHandler("profiles:rename", (_event, id, name) => {
    try { return { ok: true, ...renameDriveProfile(id, name) }; }
    catch (error) { return { ok: false, message: error.message }; }
  });
  registerTrustedHandler("profiles:disconnect", async (_event, id) => {
    assertProfileCanChange();
    return runProfileAction(() => disconnectDriveProfile(id));
  });
  registerTrustedHandler("profiles:finish-onboarding", () => {
    try { return { ok: true, ...completeDriveOnboarding() }; }
    catch (error) { return { ok: false, message: error.message }; }
  });

  registerTrustedHandler("setup:get-status", (_event, options) => setupStatus(options));
  registerTrustedHandler("setup:set-rapsheet-key", (_event, key) => runProfileAction(() => setRapsheetKey(key)));
  registerTrustedHandler("setup:encrypt-storage", (_event, key) => runProfileAction(() => encryptStorageWithRapsheetKey(key)));
  registerTrustedHandler("setup:connect-google-drive", () => {
    assertProfileCanChange();
    return runProfileAction(() => connectGoogleDrive());
  });
  registerTrustedHandler("google-oauth:get-status", () => googleConnectionStatus());
  registerTrustedHandler("google-oauth:reconnect", () => {
    assertProfileCanChange();
    return runProfileAction(() => {
      const current = parseRcloneConfig()[loadDeviceConfig().googleDrive.remote || RAPSHEET_REMOTE];
      const publisher = publisherGoogleClient();
      const client = current?.client_id && !/^202264815644(?:[.-])/.test(current.client_id)
        ? desktopClient({ installed: current }) : publisher;
      return authorizeGoogleDrive(client);
    });
  });
  registerTrustedHandler("google-oauth:use-publisher", () => {
    assertProfileCanChange();
    return runProfileAction(() => authorizeGoogleDrive(publisherGoogleClient()));
  });
  registerTrustedHandler("google-oauth:use-custom", (_event, clientKey, secret) => {
    assertProfileCanChange();
    const client = desktopClient({ installed: { client_id: typeof clientKey === "string" ? clientKey.trim() : clientKey, client_secret: typeof secret === "string" ? secret.trim() : secret } });
    return runProfileAction(() => authorizeGoogleDrive(client));
  });
  registerTrustedHandler("setup:cancel-connect", () => {
    googleDriveAuthCancelled = true;
    if (googleDriveAuthProc) {
      try { googleDriveAuthProc.kill(); } catch {}
      googleDriveAuthProc = null;
    }
    return { ok: true };
  });
  registerTrustedHandler("setup:prepare-google-drive", () => runProfileAction(() => prepareGoogleDriveSetup()));
  registerTrustedHandler("setup:ensure-drive-folder", () => runProfileAction(() => ensureDriveFolder()));
  registerTrustedHandler("setup:test-mount", () => runProfileAction(() => testMount()));
  registerTrustedHandler("setup:install-usb-key", (_event, driveRoot) => runProfileAction(() => installUsbKey(driveRoot)));
  registerTrustedHandler("setup:install-startup-shortcut", () => installStartupShortcut());
  registerTrustedHandler("setup:set-startup-enabled", (_event, enabled) => runProfileAction(() => setStartupEnabled(Boolean(enabled))));
  registerTrustedHandler("setup:complete", () => runProfileAction(() => completeFirstRunSetup()));
  registerTrustedHandler("setup:install-winfsp", () => installWinFsp());
  registerTrustedHandler("setup:reset-account", () => runProfileAction(async () => {
    try {
      await resetAccountForReconnect();
      return { ok: true, message: "This Drive's local setup was reset. Connect Google Drive again." };
    } catch (error) {
      return { ok: false, message: formatRapsheetError(error, "Could not reset AtherCrypt data.") };
    }
  }));
  registerTrustedHandler("rapsheet:get-session-duration", () => loadDeviceConfig().session?.durationMin || 60);
  registerTrustedHandler("rapsheet:get-storage-mode", () => ({ ok: true, storageMode: storageMode(loadDeviceConfig()) }));
  registerTrustedHandler("rapsheet:set-storage-mode", (_event, mode) => {
    if (![LOCAL_COPY, CLOUD_VFS].includes(mode)) return { ok: false, message: "Invalid storage mode." };
    assertProfileCanChange();
    const config = loadDeviceConfig();
    config.mount.storageMode = mode;
    saveDeviceConfig(config);
    return { ok: true, storageMode: mode };
  });
  registerTrustedHandler("rapsheet:set-session-duration", (_event, minutes) => {
    const clamped = Math.min(180, Math.max(5, Math.round(Number(minutes)) || 60));
    const config = loadDeviceConfig();
    config.session = { ...(config.session || {}), durationMin: clamped };
    saveDeviceConfig(config);
    return { ok: true, durationMin: clamped };
  });

  registerTrustedHandler("rapsheet:get-device-status", () => getDeviceStatus());
  registerTrustedHandler("rapsheet:get-mount-status", () => mountedSessionStatus());
  registerTrustedHandler("rapsheet:get-usb-key-status", (_event, options) => usbKeyManagerStatus(options));
  registerTrustedHandler("rapsheet:remove-usb-key", (_event, hash) => runProfileAction(() => removeUsbKeyFromAllowList(hash)));
  registerTrustedHandler("rapsheet:unlock", async (_event, key, options = {}) => {
    if (unlockOperationInFlight || inFlightLockPromise || setupOperationInFlight) {
      return { ok: false, message: "A Drive operation is still in progress. Wait for it to finish." };
    }
    unlockOperationInFlight = true;
    try {
    const keyProvided = typeof key === "string" && key.length > 0;
    if (!keyProvided) {
      const keyProfileId = await insertedTrustedProfile();
      if (keyProfileId && keyProfileId !== activeProfileId) {
        activateDriveProfile(keyProfileId, { automatic: true, duringUnlock: true });
      }
    }
    const status = await getDeviceStatus();
    const config = loadDeviceConfig();
    const manualLockRequested = Boolean(options && options.manualLockOnly);
    const detectedUsbKeys = await registeredUsbKeys(config, { force: true });
    const localCryptReady = hasLocalCryptRemoteConfig(config);
    const portableUnlockAvailable = detectedUsbKeys.some((usbKey) => usbKey.portableUnlockReady);
    const unlockingWithUsb = !keyProvided && detectedUsbKeys.length > 0 && (localCryptReady || portableUnlockAvailable);
    const usbPresent = detectedUsbKeys.length > 0;
    if (!status.allowed) {
      return {
        ok: false,
        message: "Complete AtherCrypt setup before unlocking.",
      };
    }

    let mountInfo;
    let sessionEndsAt = 0;
    try {
      if (unlockingWithUsb) {
        if (portableUnlockAvailable) {
          const usbUnlock = await ensureCryptRemoteFromTrustedUsb(config, detectedUsbKeys);
          if (!usbUnlock.ok) return usbUnlock;
        }
      } else {
        if (!keyProvided && detectedUsbKeys.length > 0 && !localCryptReady) {
          return {
            ok: false,
            message: "This USB key needs to be rekeyed before it can unlock a new device. Enter your AtherCrypt key instead.",
          };
        }
        const keyCheck = verifyRapsheetKey(config, key);
        if (!keyCheck.ok) return keyCheck;
        await ensureCryptRemote(config, key);
      }
      setMountState("mounting", "Mounting AtherCrypt drive.");
      mountInfo = await mountGoogleDrive(config);
      if (unlockingWithUsb) {
        activeTrustedUsbKeyPath = detectedUsbKeys[0].keyPath;
        trustedUsbWasPresent = true;
        currentSessionRequiresUsb = true;
      } else {
        activeTrustedUsbKeyPath = "";
        trustedUsbWasPresent = usbPresent;
        currentSessionRequiresUsb = false;
      }
      currentSessionManualLockOnly = unlockingWithUsb || manualLockRequested;
      if (unlockingWithUsb && !(await hasTrustedUsbKey(config))) {
        await lockAndSyncSession(config);
        return { ok: false, message: "AtherCrypt key was removed during unlock." };
      }
      autoMountSuppressed = false;
      sessionEndsAt = startSessionCountdown(currentSessionManualLockOnly);
      startBackgroundSync();
      scheduleExplorerOpen(mountInfo.drive);
    } catch (error) {
      const message = formatRapsheetError(error, "Google Drive mount failed.");
      if (mountState.state !== "sync-pending") setMountState("error", message);
      return {
        ok: false,
        message,
        locked: !mountedDrive,
        pendingSync: fs.existsSync(localSessionPath()),
      };
    }

    return {
      ok: true,
      message: "SESSION VERIFIED",
      profileId: activeProfileId,
      drive: mountInfo.drive,
      remotePath: mountInfo.remotePath,
      manualLockOnly: currentSessionManualLockOnly,
      sessionEndsAt,
      sessionDurationMs: sessionDurationMs(config),
    };
    } catch (error) {
      diagnostics?.record("main-failure", { code: failureCode(error) });
      return { ok: false, message: formatRapsheetError(error, "Could not unlock this Drive."), locked: !mountedDrive };
    } finally {
      unlockOperationInFlight = false;
    }
  });
  registerTrustedHandler("rapsheet:lock-session", async () => {
    suppressAutoMountUntilUsbChange();
    try {
      const sync = lockAndSyncSession(loadDeviceConfig());
      const released = await lockUnmountPromise;
      void sync.catch(() => {});
      if (!released.ok) {
        return {
          ok: false,
          message: released.message,
          locked: !mountedDrive,
          pendingSync: fs.existsSync(localSessionPath()),
        };
      }
      return { ok: true, syncing: Boolean(inFlightLockPromise) };
    } catch (error) {
      return {
        ok: false,
        message: formatRapsheetError(error, "Could not sync and lock AtherCrypt."),
        locked: !mountedDrive,
        pendingSync: fs.existsSync(localSessionPath()),
      };
    }
  });
  registerTrustedHandler("rapsheet:open-mounted-drive", async (_event, requestedDrive) => {
    const requested = typeof requestedDrive === "string" && /^[A-Z]:$/i.test(requestedDrive) ? requestedDrive.toUpperCase() : null;
    const drive = mountedDrive;
    if (!drive || (requested && requested !== drive) || !isMountedDriveReady(drive)) {
      return { ok: false, message: "AtherCrypt is not mounted." };
    }
    cancelScheduledExplorerOpen();
    await openMountedDrive(drive);
    return { ok: true };
  });
  registerTrustedHandler("rapsheet:check-trusted-usb", async () => {
    const config = loadDeviceConfig();
    return {
      trustedUsbPresent: await hasTrustedUsbKey(config),
      autoMountAvailable: hasRapsheetKey(config) && Boolean(config.googleDrive.remote),
      mounted: Boolean(mountedDrive && isMountedDriveReady(mountedDrive)),
      drive: mountedDrive,
    };
  });
  registerTrustedHandler("rapsheet:minimize-window", (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (win) hideMainWindowToTray();
  });
  registerTrustedHandler("rapsheet:close-window", (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win) return;
    hideMainWindowToTray();
  });
  registerTrustedHandler("rapsheet:resize-window", (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win) return;
    win.setContentSize(560, SETUP_WINDOW_HEIGHT);
  });

  createWindow();
  startTrustedUsbWatcher();

  powerMonitor.on("lock-screen", () => {
    if (!mountedDrive || sessionExpiryInProgress) return;
    suppressAutoMountUntilUsbChange();
    notifyRenderer("rapsheet:auto-mount-state", { state: "locking", message: "System locked. Locking AtherCrypt." });
    lockAndSyncSession(loadDeviceConfig())
      .then(() => notifyRenderer("rapsheet:auto-locked", { message: "Locked because the system locked." }))
      .catch((error) =>
        notifyRenderer("rapsheet:auto-locked", {
          message: error instanceof Error ? error.message : "AtherCrypt lock on system lock failed.",
          pendingSync: fs.existsSync(localSessionPath()),
        }),
      );
  });

  powerMonitor.on("shutdown", () => {
    stopBackgroundSync();
  });
});
}

app.on("before-quit", () => {
  isQuitting = true;
  stopBackgroundSync();
  if (autoMountTimer) {
    clearInterval(autoMountTimer);
    autoMountTimer = null;
  }
});

app.on("window-all-closed", () => {
  if (isQuitting) return;
  lockAndSyncSession(loadDeviceConfig())
    .then(() => { if (process.platform !== "darwin") app.quit(); })
    .catch((error) => {
      if (!mountedDrive && !mountProcess) {
        if (process.platform !== "darwin") app.quit();
        return;
      }
      createWindow();
      dialog.showErrorBox("AtherCrypt could not dismount", formatRapsheetError(error, "Close open files and retry Quit."));
    });
});
