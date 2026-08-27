const { app, BrowserWindow, ipcMain, Menu, Tray, nativeImage, powerMonitor } = require("electron");
const path = require("node:path");
const os = require("node:os");
const fs = require("node:fs");
const crypto = require("node:crypto");
const childProcess = require("node:child_process");
const { fileURLToPath } = require("node:url");

const isDev = !app.isPackaged;
const testMode = process.env.RAPSHEET_TEST_MODE === "1" || process.argv.includes("--test-mode");
const startHidden = process.argv.includes("--hidden") || process.argv.includes("--start-hidden");
let mountProcess = null;
let mountedDrive = null;
let mainWindow = null;
let tray = null;
let isQuitting = false;
let quitAfterUnmount = false;
let googleDriveAuthProc = null;
let autoMounting = false;
let autoLocking = false;
let autoMountTimer = null;
let autoMountSuppressed = false;
let trustedUsbWasPresent = false;
let currentSessionRequiresUsb = false;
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
const gotSingleInstanceLock = app.requestSingleInstanceLock();

if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on("second-instance", () => {
    showMainWindow();
  });
}

const DEFAULT_MOUNT_DRIVE = "R:";
const RAPSHEET_ROOT_FOLDER = "rapsheet";
const LEGACY_RAPSHEET_FOLDER = "rapsheet";
const LEGACY_RAPSHEET_CONFIG_FOLDER = "rapsheet-config";
const LEGACY_RAPSHEET_ENCRYPTED_FOLDER = "rapsheet-encrypted";
const RAPSHEET_FOLDER = "rapsheet";
const RAPSHEET_ENCRYPTED_FOLDER = "rapsheet-encrypted";
const RAPSHEET_CONFIG_FOLDER = "rapsheet/config";
const RAPSHEET_REMOTE_META = ".rapsheet.json";
const RAPSHEET_REMOTE = "rapsheet_drive";
const RAPSHEET_CRYPT_REMOTE = "rapsheet_secure";
const DRIVE_LABEL = "RAPSHEET";
const RAPSHEET_KEY_ITERATIONS = 310_000;
const CRYPT_KEY_ITERATIONS = 600_000;
const MOUNT_READY_TIMEOUT_MS = 15_000;
const GOOGLE_DRIVE_AUTH_TIMEOUT_MS = 120_000;
const SETUP_WINDOW_HEIGHT = 320;
const MAX_USB_KEYS = 3;
const USB_KEY_FILE = "rapsheet.key";
const USB_KEY_TYPE = "rapsheet-usb-key";
const USB_UNLOCK_TYPE = "rapsheet-crypt-unlock";
const USB_UNLOCK_AAD = "rapsheet-usb-unlock-v1";
const USB_DRIVE_SCAN_INTERVAL_MS = 500;
const USB_IDENTITY_CACHE_TTL_MS = 60_000;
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

function privateRcloneConfigPath() {
  return path.join(stateDir(), "rclone.conf");
}

function rcloneMountLogPath() {
  return path.join(stateDir(), "rclone-mount.log");
}

function rcloneVfsCacheDir() {
  const dir = path.join(stateDir(), "vfs-cache");
  assertPathInsideState(dir);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function localSecureDir() {
  const dir = path.join(stateDir(), "secure");
  assertPathInsideState(dir);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function localSessionPath() {
  return path.join(stateDir(), "local-session.json");
}

function setupRestartPath() {
  return path.join(stateDir(), "setup-restart.flag");
}

function setupRestartRequested() {
  return fs.existsSync(setupRestartPath());
}

function clearSetupRestartRequest() {
  try {
    fs.rmSync(setupRestartPath(), { force: true });
  } catch {}
}

function deviceConfigPath() {
  return path.join(stateDir(), "device.json");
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
    const { timeoutMs = 0, ...spawnOptions } = options;
    const proc = childProcess.spawn(bundledRclonePath(), ["--config", privateRcloneConfigPath(), ...args], {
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
          settled = true;
          try {
            proc.kill();
          } catch {}
          resolve({ status: 124, stdout, stderr: stderr || "rclone timed out." });
        }, timeoutMs)
      : null;

    const finish = (result) => {
      if (settled) return;
      settled = true;
      if (timeout) clearTimeout(timeout);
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

function setMountState(state, message = "") {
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
  autoMountSuppressed = true;
  try {
    await lockAndSyncSession(loadDeviceConfig());
    notifyRenderer("rapsheet:session-expired", { message: "Session expired." });
  } catch (error) {
    notifyRenderer("rapsheet:session-expired", {
      message: error instanceof Error ? error.message : "Rapsheet session expired.",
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
    name: "Rapsheet USB",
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

function loadDeviceConfig() {
  let rawConfig = {};

  try {
    rawConfig = JSON.parse(fs.readFileSync(deviceConfigPath(), "utf8"));
  } catch {
    try {
      rawConfig = JSON.parse(fs.readFileSync(legacyDeviceConfigPath(), "utf8"));
    } catch {
      rawConfig = {};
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
    name: rawConfig.name ?? "Rapsheet USB",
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

function saveDeviceConfig(config) {
  const manifestPath = deviceConfigPath();
  fs.writeFileSync(manifestPath, JSON.stringify(config, null, 2), "utf8");
}

function assertPathInsideState(targetPath) {
  const stateRoot = path.resolve(stateDir());
  const resolved = path.resolve(targetPath);
  if (resolved !== stateRoot && !resolved.startsWith(`${stateRoot}${path.sep}`)) {
    throw new Error(`Refusing to use path outside Rapsheet state: ${resolved}`);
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
    throw new Error("No rclone remote configured. Connect Google Drive from Rapsheet setup.");
  }
}

function googleDrivePath(remote, folder) {
  const cleanFolder = String(folder || RAPSHEET_FOLDER).replace(/\\/g, "/").replace(/^\/+/, "").replace(/\/+$/, "");
  return `${remote}:${cleanFolder}`;
}

function normalizeDriveFolder(folder) {
  return String(folder || "").replace(/\\/g, "/").replace(/^\/+/, "").replace(/\/+$/, "");
}

function sameDriveFolder(left, right) {
  return normalizeDriveFolder(left).toLowerCase() === normalizeDriveFolder(right).toLowerCase();
}

function isDriveFolderAncestor(parent, child) {
  const normalizedParent = normalizeDriveFolder(parent).toLowerCase();
  const normalizedChild = normalizeDriveFolder(child).toLowerCase();
  return Boolean(normalizedParent && normalizedChild.startsWith(`${normalizedParent}/`));
}

function safeMetadataFolder(folder, fallback) {
  const normalized = normalizeDriveFolder(folder);
  if (!normalized || sameDriveFolder(normalized, RAPSHEET_ROOT_FOLDER)) return fallback;
  return normalized;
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
  if (lower.includes("quota") || lower.includes("user rate limit exceeded") || lower.includes("quotaexceeded")) {
    return "Google Drive quota exceeded or rate limit reached.";
  }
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
    return "Invalid Rapsheet key or corrupted encrypted data.";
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
    const lines = cleaned.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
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

function googleDriveAuthMessage(result) {
  if (result.status === 124) {
    return "Google Drive sign-in timed out or was cancelled. Try Connect Google Drive again.";
  }

  const message = rcloneFailureMessage(result, "Google Drive authorization did not complete.");
  if (looksLikeGoogleAuthFailure(message)) {
    return "Google Drive sign-in was cancelled or did not complete. Try Connect Google Drive again.";
  }

  return message;
}

async function deleteRcloneRemote(remote) {
  await runRclone(["config", "delete", remote], { timeoutMs: 8000 });
}

async function discardBrokenGoogleDriveRemote() {
  await deleteRcloneRemote(RAPSHEET_REMOTE);
  const config = loadDeviceConfig();
  if (config.googleDrive.remote === RAPSHEET_REMOTE) {
    config.googleDrive.remote = "";
    saveDeviceConfig(config);
  }
}

async function probeGoogleDriveRemote() {
  return runRclone(["lsf", `${RAPSHEET_REMOTE}:`, "--max-depth", "1"], { timeoutMs: 12000 });
}

async function findRemoteFolder(remote, folder) {
  const remotePath = googleDrivePath(remote, folder);
  const direct = await runRclone(["lsf", remotePath, "--max-depth", "1"], { timeoutMs: 12000 });
  if (direct.status === 0) return { ok: true, folder, remotePath };

  const root = await runRclone(["lsf", `${remote}:`, "--dirs-only"], { timeoutMs: 12000 });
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
  const result = await runRclone(["lsf", googleDrivePath(remote, folder), "--max-depth", "1"], { timeoutMs: 12000 });
  return result.status === 0 && Boolean(result.stdout.trim());
}

async function hasUnrecognizedEncryptedStorage(remote) {
  const folders = [...new Set([RAPSHEET_ENCRYPTED_FOLDER, LEGACY_RAPSHEET_ENCRYPTED_FOLDER])];
  const checks = await Promise.all(folders.map((folder) => remoteFolderHasEntries(remote, folder)));
  return checks.some(Boolean);
}

async function ensureRemoteFolder(remote, folder) {
  const existing = await findRemoteFolder(remote, folder);
  if (existing.ok) return existing;

  const remotePath = googleDrivePath(remote, folder);
  const result = await runRclone(["mkdir", remotePath], { timeoutMs: 30000 });
  if (result.status !== 0) {
    throw new Error(rcloneFailureMessage(result, `Could not create Google Drive folder: ${remotePath}`));
  }

  const created = await findRemoteFolder(remote, folder);
  if (created.ok) return created;

  throw new Error(created.message || `Google Drive folder is not ready: ${remotePath}`);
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
    Number(security.rapsheetKeyIterations) >= 100000
  );
}

function normalizedUsbKeyHashes(security) {
  const hashes = Array.isArray(security?.usbKeyHashes) ? [...security.usbKeyHashes] : [];
  if (security?.usbKeyHash) hashes.push(security.usbKeyHash);
  return [...new Set(hashes.filter((hash) => typeof hash === "string" && /^[a-f0-9]{64}$/i.test(hash)).map((hash) => hash.toLowerCase()))];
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
    const attempts = options.settle ? 5 : 1;
    const attemptTimeoutMs = 8000;
    for (let attempt = 0; attempt < attempts; attempt += 1) {
      const script = [
        `$disk = Get-CimInstance Win32_LogicalDisk -Filter "DeviceID='${letter}:'" -ErrorAction SilentlyContinue`,
        "$serial = $null; $fs = $null; $size = $null",
        "if ($disk) { $serial = $disk.VolumeSerialNumber; $fs = $disk.FileSystem; $size = [string]$disk.Size }",
        `else { $vol = Get-Volume -DriveLetter '${letter}' -ErrorAction SilentlyContinue; if ($vol) { $fs = $vol.FileSystemType; $size = [string]$vol.Size } }`,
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

      if (attempt < attempts - 1) await wait(600);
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

function parseRcloneConfig() {
  const configPath = privateRcloneConfigPath();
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

function writeRcloneConfigSection(sectionName, values) {
  const configPath = privateRcloneConfigPath();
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

async function cacheGoogleDriveRootFolderId(config) {
  const remoteName = config.googleDrive.remote || RAPSHEET_REMOTE;
  const initialSection = parseRcloneConfig()[remoteName];
  if (!initialSection || initialSection.type !== "drive" || initialSection.root_folder_id) return false;

  const result = await runRclone(["lsf", `${remoteName}:`, "--max-depth", "0", "--log-level", "DEBUG"], {
    timeoutMs: 45 * 1000,
  });
  const output = `${result.stdout}\n${result.stderr}`;
  const match = output.match(/root_folder_id\s*=\s*['"]?([A-Za-z0-9_-]+)['"]?\s*-\s*save this in the config/i);
  if (!match) return false;

  const refreshedSection = parseRcloneConfig()[remoteName];
  if (!refreshedSection || refreshedSection.type !== "drive" || refreshedSection.root_folder_id) return false;
  writeRcloneConfigSection(remoteName, { ...refreshedSection, root_folder_id: match[1] });
  return true;
}

function ensureCryptRemoteFromStoredConfig(config, bundle) {
  if (!bundle || bundle.type !== USB_UNLOCK_TYPE || bundle.version !== 1 || !bundle.password || !bundle.password2) {
    throw new Error("USB key unlock data is invalid.");
  }
  if (!safeTimingEqualHex(bundle.rapsheetKeyHash, config.security.rapsheetKeyHash)) {
    throw new Error("USB key belongs to a different Rapsheet key.");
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
  config.googleDrive.cryptRemote = metadata.googleDrive?.cryptRemote || RAPSHEET_CRYPT_REMOTE;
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

async function readRemoteSetupMetadata(remote = RAPSHEET_REMOTE, folder = RAPSHEET_CONFIG_FOLDER) {
  const paths = [
    remoteSetupMetadataPath(remote, folder),
    remoteSetupMetadataPath(remote, RAPSHEET_CONFIG_FOLDER),
    remoteSetupMetadataPath(remote, LEGACY_RAPSHEET_CONFIG_FOLDER),
    legacyRemoteSetupMetadataPath(remote, LEGACY_RAPSHEET_FOLDER),
  ];

  for (const remotePath of [...new Set(paths)]) {
    const result = await runRclone(["cat", remotePath], { timeoutMs: 12000 });
    const metadata = await parseRemoteSetupMetadataResult(result);
    if (metadata) return metadata;
  }

  return null;
}

async function syncRemoteSetupMetadataToLocal(config = loadDeviceConfig()) {
  const metadata = await readRemoteSetupMetadata(config.googleDrive.remote || RAPSHEET_REMOTE);
  if (!metadata) return false;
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
    throw new Error("Set a Rapsheet key before writing setup metadata.");
  }

  const tempPath = path.join(stateDir(), "remote-setup.json");
  const remote = config.googleDrive.remote || RAPSHEET_REMOTE;
  await ensureRemoteFolder(remote, RAPSHEET_CONFIG_FOLDER);
  const remotePath = remoteSetupMetadataPath(remote, RAPSHEET_CONFIG_FOLDER);
  fs.writeFileSync(tempPath, JSON.stringify(remoteSetupMetadataFromConfig(config), null, 2), "utf8");

  try {
    const result = await runRclone(["copyto", tempPath, remotePath], { timeoutMs: 30000 });
    if (result.status !== 0) {
      throw new Error(rcloneFailureMessage(result, `Could not write Rapsheet metadata: ${remotePath}`));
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

async function ensureCanonicalDriveLayout(config, options = {}) {
  const { writeMetadata = true } = options;
  const remote = config.googleDrive.remote || RAPSHEET_REMOTE;
  if (!(await listRcloneRemotes()).includes(remote)) {
    return { changed: false, copiedPlain: false, copiedEncrypted: false };
  }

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

  const changed = !usesCanonicalDriveLayout(config);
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
  const maxAgeMs = options.force ? 0 : USB_DRIVE_SCAN_INTERVAL_MS;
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

  const fastLetters = [];
  const candidateLetters = ["D", "E", "F", "G", "H", "I", "J", "K", "L", "M", "N", "O", "P", "Q", "R", "S", "T", "U", "V", "W", "X", "Y", "Z"];
  for (const letter of candidateLetters) {
    const root = `${letter}:\\`;
    try {
      if (fs.existsSync(path.join(root, USB_KEY_FILE)) || fs.existsSync(root)) {
        fastLetters.push(root);
      }
    } catch {}
  }
  if (fastLetters.length > 0) {
    return fastLetters;
  }

  try {
    const script = [
      "$roots = @(Get-CimInstance Win32_LogicalDisk -Filter \"DriveType=2\" -ErrorAction SilentlyContinue | ForEach-Object { \"$($_.DeviceID)\\\" })",
      "if (!$roots.Count) {",
      "  $usbDisks = @(Get-CimInstance Win32_DiskDrive -ErrorAction SilentlyContinue | Where-Object { $_.InterfaceType -eq 'USB' } | ForEach-Object { $_.DeviceID })",
      "  foreach ($disk in $usbDisks) {",
      "    $parts = @(Get-CimInstance -Query \"ASSOCIATORS OF {$disk} WHERE AssocClass = Win32_DiskDriveToDiskPartition\" -ErrorAction SilentlyContinue)",
      "    foreach ($part in $parts) {",
      "      $logicals = @(Get-CimInstance -Query \"ASSOCIATORS OF {$($part.DeviceID)} WHERE AssocClass = Win32_LogicalDiskToPartition\" -ErrorAction SilentlyContinue)",
      "      foreach ($logical in $logicals) { if ($logical.DeviceID) { $roots += \"$($logical.DeviceID)\\\" } }",
      "    }",
      "  }",
      "}",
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

async function readUsbKey(root) {
  const normalizedRoot = normalizeUsbRoot(root);
  if (!normalizedRoot) return null;
  const keyPath = path.join(normalizedRoot, USB_KEY_FILE);
  try {
    const payload = JSON.parse(fs.readFileSync(keyPath, "utf8"));
    const secret = String(payload.secret ?? "");
    if (payload.type !== USB_KEY_TYPE || payload.version !== 2 || !/^[a-f0-9]{64}$/i.test(secret)) return null;
    const identity = await usbDriveIdentity(normalizedRoot);
    const driveIdentityHash = String(payload.driveIdentityHash || "");
    const driveIdentityVerified =
      /^[a-f0-9]{64}$/i.test(driveIdentityHash) &&
      Boolean(identity?.identityHash && safeTimingEqualHex(driveIdentityHash, identity.identityHash));

    return {
      root: normalizedRoot,
      keyPath,
      payload,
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
  const keys = [];
  for (const root of await removableDriveRoots(options)) {
    const key = await readUsbKey(root);
    if (!key || !hashListContains(trustedHashes, key.hash) || !key.driveIdentityVerified) continue;
    keys.push(key);
  }
  return keys;
}

async function portableUsbUnlock(config, detectedKeys = null) {
  const keys = Array.isArray(detectedKeys) ? detectedKeys : await registeredUsbKeys(config, { settle: true });
  if (!keys.length) return { ok: false, message: "Rapsheet key not detected. Reinsert the USB key and try again." };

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

async function usbKeyManagerStatus() {
  const config = loadDeviceConfig();
  const trustedHashes = normalizedUsbKeyHashes(config.security);
  const localCryptReady = hasLocalCryptRemoteConfig(config);
  const removableDrives = await removableDriveRoots();
  const insertedKeys = [];
  for (const root of removableDrives) {
    const key = await readUsbKey(root);
    if (key?.hash) insertedKeys.push({ root, key });
  }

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
  return config.googleDrive.cryptRemote || RAPSHEET_CRYPT_REMOTE;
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
  const remotes = await listRcloneRemotes();
  if (remotes.includes(remoteName)) {
    await deleteRcloneRemote(remoteName);
  }

  const result = await runRclone(
    [
      "config",
      "create",
      remoteName,
      "crypt",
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
    ],
    { timeoutMs: 15000 },
  );

  if (result.status !== 0) {
    throw new Error(rcloneFailureMessage(result, "Could not configure encrypted Rapsheet storage."));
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
  if (typeof key !== "string" || key.length < 8) {
    return { ok: false, message: "Rapsheet key must be at least 8 characters." };
  }

  const existingConfig = loadDeviceConfig();
  if (hasRapsheetKey(existingConfig)) {
    return { ok: false, message: "A Rapsheet key already exists. Unlock it instead of replacing it." };
  }

  if (!(await remoteExists())) {
    return { ok: false, message: "Connect Google Drive first." };
  }

  try {
    await ensureRemoteFolder(RAPSHEET_REMOTE, RAPSHEET_CONFIG_FOLDER);
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : "Could not prepare Rapsheet metadata folder." };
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
  config.security.rapsheetKeyIterations = RAPSHEET_KEY_ITERATIONS;
  config.security.rapsheetKeyHash = hashRapsheetKey(key, salt, RAPSHEET_KEY_ITERATIONS);
  ensureCryptSalt(config);
  saveDeviceConfig(config);

  try {
    await writeRemoteSetupMetadata(config);
    return { ok: true, message: "Rapsheet key saved to Drive." };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : "Could not save Rapsheet metadata to Drive." };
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
  if (!hasRapsheetKey(config)) return { ok: false, message: "Rapsheet key has not been set." };
  if (typeof key !== "string" || key.length < 8) {
    return { ok: false, message: "Key must be at least 8 characters." };
  }

  const expected = Buffer.from(config.security.rapsheetKeyHash, "hex");
  const actual = Buffer.from(
    hashRapsheetKey(key, config.security.rapsheetKeySalt, config.security.rapsheetKeyIterations),
    "hex",
  );
  if (expected.length !== actual.length || !crypto.timingSafeEqual(expected, actual)) {
    return { ok: false, message: "Invalid Rapsheet key." };
  }

  return { ok: true };
}

async function isWinFspInstalled() {
  if (process.platform !== "win32") return true;
  try {
    const service = await runCommand(
      "sc.exe",
      ["query", "WinFsp.Launcher"],
      { timeoutMs: 2500 },
    );
    if (service.status === 0 && /STATE\s*:\s*\d+\s+RUNNING/i.test(service.stdout)) return true;
  } catch {}

  const registryPaths = ["HKLM:\\SOFTWARE\\WOW6432Node\\WinFsp", "HKLM:\\SOFTWARE\\WinFsp"];
  for (const registryPath of registryPaths) {
    try {
      const result = await runCommand(
        "powershell.exe",
        ["-NoProfile", "-Command", `if (Test-Path '${registryPath}') { 'yes' }`],
        { timeoutMs: 4000 },
      );
      if (result.stdout.trim() === "yes") return true;
    } catch {}
  }
  for (const key of ["HKLM\\SOFTWARE\\WOW6432Node\\WinFsp", "HKLM\\SOFTWARE\\WinFsp"]) {
    try {
      const result = await runCommand("reg.exe", ["query", key], { timeoutMs: 2500 });
      if (result.status === 0) return true;
    } catch {}
  }

  return false;
}

async function remoteExists() {
  return (await listRcloneRemotes()).includes(RAPSHEET_REMOTE);
}

async function remoteFolderExists() {
  return (
    (await findRemoteFolder(RAPSHEET_REMOTE, RAPSHEET_CONFIG_FOLDER)).ok ||
    (await findRemoteFolder(RAPSHEET_REMOTE, LEGACY_RAPSHEET_CONFIG_FOLDER)).ok ||
    (await findRemoteFolder(RAPSHEET_REMOTE, LEGACY_RAPSHEET_FOLDER)).ok
  );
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
  const folderReady = hasRemote ? await remoteFolderExists() : false;
  let remoteMetadataReady = false;

  if (hasRemote && folderReady && !restartSetup) {
    remoteMetadataReady = await syncRemoteSetupMetadataToLocal(config);
    if (remoteMetadataReady) config = loadDeviceConfig();
  }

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

async function connectGoogleDrive() {
  googleDriveAuthCancelled = false;
  let createdRemote = false;

  if (await remoteExists()) {
    const probe = await probeGoogleDriveRemote();
    if (probe.status !== 0 && looksLikeGoogleAuthFailure(rcloneFailureMessage(probe, ""))) {
      await discardBrokenGoogleDriveRemote();
    }
  }

  if (!(await remoteExists())) {
    const result = await new Promise((resolve) => {
      const proc = childProcess.spawn(
        bundledRclonePath(),
        ["--config", privateRcloneConfigPath(), "config", "create", RAPSHEET_REMOTE, "drive", "scope", "drive", "config_is_local", "true", "--auto-confirm"],
        { cwd: appRoot(), windowsHide: true, stdio: ["ignore", "pipe", "pipe"] },
      );
      googleDriveAuthProc = proc;

      let stdout = "";
      let stderr = "";
      let settled = false;
      const finish = (result) => {
        if (settled) return;
        settled = true;
        googleDriveAuthProc = null;
        resolve(result);
      };

      const authTimeout = setTimeout(() => {
        try { proc.kill(); } catch {}
        finish({ status: 124, stdout, stderr: "cancelled" });
      }, GOOGLE_DRIVE_AUTH_TIMEOUT_MS);

      proc.stdout?.on("data", (chunk) => { stdout += chunk.toString(); });
      proc.stderr?.on("data", (chunk) => { stderr += chunk.toString(); });
      proc.on("error", (error) => { clearTimeout(authTimeout); finish({ status: 1, stdout, stderr: error.message }); });
      proc.on("close", (status) => { clearTimeout(authTimeout); finish({ status, stdout, stderr }); });
    });

    if (googleDriveAuthCancelled || looksLikeGoogleAuthCancelled(result)) {
      await discardBrokenGoogleDriveRemote();
      return {
        ok: false,
        cancelled: true,
        message: "",
      };
    }

    if (result.status !== 0 || !(await remoteExists())) {
      await discardBrokenGoogleDriveRemote();
      return {
        ok: false,
        message: googleDriveAuthMessage(result),
        fallbackCommand: `"${bundledRclonePath()}" --config "${privateRcloneConfigPath()}" config create ${RAPSHEET_REMOTE} drive scope drive config_is_local true --auto-confirm`,
      };
    }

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
    await ensureRemoteFolder(RAPSHEET_REMOTE, RAPSHEET_ROOT_FOLDER);
    await ensureRemoteFolder(RAPSHEET_REMOTE, RAPSHEET_CONFIG_FOLDER);
    await ensureRemoteFolder(RAPSHEET_REMOTE, RAPSHEET_ENCRYPTED_FOLDER);
    await cacheGoogleDriveRootFolderId(config);
    const restored = await syncRemoteSetupMetadataToLocal(config);
    if (!restored && (await hasUnrecognizedEncryptedStorage(RAPSHEET_REMOTE))) {
      return {
        ok: false,
        message: "Existing encrypted Rapsheet data was found without usable setup metadata. It was left untouched.",
      };
    }
    const preparedConfig = restored ? loadDeviceConfig() : await resetLocalSetupForUnrecognizedDrive(config);
    if (!restored) {
      await ensureRemoteFolder(RAPSHEET_REMOTE, RAPSHEET_FOLDER);
    }
    preparedConfig.googleDrive.setupPreparedAt = new Date().toISOString();
    saveDeviceConfig(preparedConfig);
    return {
      ok: true,
      message: restored ? "Existing Rapsheet storage found in Drive." : "Google Drive is ready for a new Rapsheet key.",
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
  const previousUsbHash = previousUsbKey?.hash || "";
  const replacingAllowedDriveKey =
    previousUsbHash && previousUsbKey?.driveIdentityVerified ? hashListContains(trustedHashes, previousUsbHash) : false;
  if (trustedHashes.length >= MAX_USB_KEYS && !replacingAllowedDriveKey) {
    return { ok: false, message: `Rapsheet supports up to ${MAX_USB_KEYS} USB keys. Remove one before adding another.` };
  }

  const identity = await usbDriveIdentity(driveRoot, { force: true, settle: true });
  if (!identity?.identityHash) {
    return { ok: false, message: "Could not read this removable drive identity. Try another USB drive." };
  }

  const cryptConfig = readCryptRemoteConfig(config);
  if (!cryptConfig) {
    return { ok: false, message: "Unlock Rapsheet with your password once, then rekey this USB." };
  }

  const keyPath = path.join(driveRoot, USB_KEY_FILE);
  const secret = crypto.randomBytes(32).toString("hex");
  const createdAt = new Date().toISOString();
  const unlockBundle = {
    type: USB_UNLOCK_TYPE,
    version: 1,
    createdAt,
    cryptSalt: config.security.cryptSalt || "",
    rapsheetKeyHash: config.security.rapsheetKeyHash || "",
    password: cryptConfig.password,
    password2: cryptConfig.password2,
  };
  const payload = {
    type: USB_KEY_TYPE,
    version: 2,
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
    return { ok: false, message: `Rapsheet supports up to ${MAX_USB_KEYS} USB keys. Remove one before adding another.` };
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
    return { ok: false, message: "Set a Rapsheet key first." };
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
    "Rapsheet.lnk",
  );
}

async function startupShortcutExists() {
  const config = loadDeviceConfig();
  const shortcut = startupShortcutPath();
  const shortcutExists = fs.existsSync(shortcut);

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
  const config = loadDeviceConfig();
  config.startupEnabled = true;
  saveDeviceConfig(config);

  if (process.platform === "win32" && !isDev) {
    try {
      app.setLoginItemSettings({
        openAtLogin: true,
        enabled: true,
        name: "Rapsheet",
        path: app.getPath("exe"),
        args: ["--hidden"],
      });
    } catch {}
  }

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
      "$s.Description = 'Start Rapsheet'",
      `$s.IconLocation = '${escapedIconLocation}'`,
      "$s.Save()",
    ].join("; ");

    await runCommand("powershell.exe", ["-NoProfile", "-Command", ps], { timeoutMs: 10000 });
  } catch {}

  return { ok: true, message: "Startup enabled." };
}

function removeStartupShortcut() {
  const config = loadDeviceConfig();
  config.startupEnabled = false;
  saveDeviceConfig(config);

  try {
    if (process.platform === "win32" && !isDev) {
      app.setLoginItemSettings({
        openAtLogin: false,
        enabled: false,
        name: "Rapsheet",
        path: app.getPath("exe"),
        args: ["--hidden"],
      });
    }
  } catch {}

  try {
    const shortcut = startupShortcutPath();
    if (fs.existsSync(shortcut)) fs.unlinkSync(shortcut);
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
  if (!mainWindow) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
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

function hideMainWindowToTray() {
  if (!mainWindow) return;
  mainWindow.hide();
}

function emergencyPushCiphertext(config) {
  try {
    if (!hasEncryptedStorage(config)) return false;
    const result = childProcess.spawnSync(
      bundledRclonePath(),
      [
        "--config",
        privateRcloneConfigPath(),
        "sync",
        localSecureDir(),
        encryptedStoragePath(config),
        "--transfers",
        "4",
        "--checkers",
        "8",
        "--fast-list",
      ],
      { timeout: 5000, windowsHide: true, stdio: "ignore" },
    );
    if (result.status === 0) {
      clearLocalSession();
      return true;
    }
  } catch {}
  return false;
}

async function resetAccountForReconnect() {
  stopBackgroundSync();
  await unmountGoogleDrive();

  for (const target of [privateRcloneConfigPath(), localSessionPath()]) {
    try { fs.rmSync(target, { force: true }); } catch {}
  }
  for (const dir of [localSecureDir(), rcloneVfsCacheDir()]) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      fs.rmSync(path.join(dir, entry.name), { recursive: true, force: true });
    }
  }
  fs.writeFileSync(deviceConfigPath(), JSON.stringify(freshDeviceConfig(), null, 2), "utf8");
  setMountState("idle");
}

function quitApp() {
  if (quitAfterUnmount) return;
  quitAfterUnmount = true;
  isQuitting = true;
  lockAndSyncSession(loadDeviceConfig())
    .catch(() => {})
    .finally(() => app.quit());
}

function createTray() {
  if (tray) return tray;

  const icon = appIcon().resize({ width: 16, height: 16 });
  tray = new Tray(icon);
  tray.setToolTip("Rapsheet");
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: "Show Rapsheet", click: showMainWindow },
      { type: "separator" },
      { label: "Quit", click: quitApp },
    ]),
  );
  tray.on("double-click", showMainWindow);
  tray.on("click", showMainWindow);
  return tray;
}

async function autoMountFromTrustedUsb() {
  if (autoMounting || autoLocking || usbWatcherInFlight) return;
  usbWatcherInFlight = true;

  try {
  const config = loadDeviceConfig();
  if (setupRestartRequested() || !hasCompletedSetup(config)) return;
  if (!hasRapsheetKey(config) || !config.googleDrive.remote) return;
  if (mountedDrive && isMountedDriveReady(mountedDrive)) {
    if (activeTrustedUsbKeyPath) {
      try {
        if (!fs.existsSync(activeTrustedUsbKeyPath)) {
          trustedUsbWasPresent = false;
          activeTrustedUsbKeyPath = "";
          autoLocking = true;
          autoMountSuppressed = false;
          notifyRenderer("rapsheet:auto-mount-state", { state: "locking", message: "Rapsheet key removed. Locking." });
          try {
            await lockAndSyncSession(config);
            notifyRenderer("rapsheet:auto-locked", { message: "Rapsheet key removed." });
          } catch (error) {
            notifyRenderer("rapsheet:auto-mount-state", {
              state: "error",
              message: formatRapsheetError(error, "Rapsheet key was removed, but lock failed."),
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
    notifyRenderer("rapsheet:auto-mount-state", { state: "locking", message: "Rapsheet key removed. Locking." });
    try {
      await lockAndSyncSession(config);
      notifyRenderer("rapsheet:auto-locked", { message: "Rapsheet key removed." });
    } catch (error) {
      notifyRenderer("rapsheet:auto-mount-state", {
        state: "error",
        message: formatRapsheetError(error, "Rapsheet key was removed, but lock failed."),
      });
    } finally {
      autoLocking = false;
    }
    return;
  }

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
    setMountState("mounting", "Mounting Rapsheet drive.");
    notifyRenderer("rapsheet:auto-mount-state", { state: "mounting" });

    try {
      if (portableUnlockAvailable) {
        const usbUnlock = await ensureCryptRemoteFromTrustedUsb(config, trustedUsbKeys);
        if (!usbUnlock.ok) throw new Error(usbUnlock.message);
      }
    const mountInfo = await mountGoogleDrive(config);
    if (!(await hasTrustedUsbKey(config))) {
      await lockAndSyncSession(config);
      notifyRenderer("rapsheet:auto-locked", { message: "Rapsheet key was removed during unlock." });
      return;
    }
    currentSessionRequiresUsb = true;
    startBackgroundSync();
    notifyRenderer("rapsheet:auto-mounted", {
      drive: mountInfo.drive,
      remotePath: mountInfo.remotePath,
    });
    if (mainWindow && mainWindow.isVisible()) {
      showMainWindow();
      openMountedDrive(mountInfo.drive);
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
  return `${googleDrivePath(remote, RAPSHEET_ROOT_FOLDER)}/rapsheet-history/${stamp}`;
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
    throw new Error(rcloneFailureMessage(result, "Could not pull encrypted Rapsheet data from Google Drive."));
  }
  localCiphertextStateAtMount = getDirectoryState(localSecureDir());
}

async function pushCiphertextToDrive(config) {
  const currentState = getDirectoryState(localSecureDir());
  if (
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
      ...ciphertextSyncCommonArgs(),
    ],
    { timeoutMs: CIPHERTEXT_SYNC_TIMEOUT_MS },
  );

  if (result.status !== 0) {
    throw new Error(rcloneFailureMessage(result, "Could not sync encrypted Rapsheet data back to Google Drive."));
  }
  localCiphertextStateAtMount = currentState;
}

function stopBackgroundSync() {
  if (backgroundSyncTimer) clearInterval(backgroundSyncTimer);
  backgroundSyncTimer = null;
}

async function backgroundSyncOnce() {
  if (backgroundSyncRunning) return;
  if (!mountedDrive || !isMountedDriveReady(mountedDrive)) return;
  backgroundSyncRunning = true;
  try {
    await pushCiphertextToDrive(loadDeviceConfig());
  } catch {
    // Transient conflicts with in-flight mount writes are tolerated; the lock-time push is authoritative.
  } finally {
    backgroundSyncRunning = false;
  }
}

function startBackgroundSync() {
  stopBackgroundSync();
  backgroundSyncTimer = setInterval(() => {
    backgroundSyncOnce().catch(() => {});
  }, BACKGROUND_SYNC_INTERVAL_MS);
  backgroundSyncTimer.unref?.();
}

async function lockAndSyncSession(config = loadDeviceConfig()) {
  if (inFlightLockPromise) return inFlightLockPromise;

  inFlightLockPromise = (async () => {
    stopBackgroundSync();
    const hadSession = Boolean(mountProcess || mountedDrive) || fs.existsSync(localSessionPath());
    setMountState("locking", "Syncing encrypted data to Google Drive.");
    try {
      await unmountGoogleDrive();

      if (!hadSession || !hasEncryptedStorage(config)) {
        return;
      }

      try {
        await pushCiphertextToDrive(config);
      } catch (error) {
        console.error("Failed to push ciphertext during lock:", error);
      }
    } finally {
      clearLocalSession();
      setMountState("idle");
    }
  })();

  try {
    await inFlightLockPromise;
  } finally {
    inFlightLockPromise = null;
  }
}

function writeLocalSession(config, drive) {
  fs.writeFileSync(
    localSessionPath(),
    JSON.stringify(
      {
        startedAt: new Date().toISOString(),
        drive,
        secure: localSecureDir(),
        remotePath: encryptedStoragePath(config),
      },
      null,
      2,
    ),
    "utf8",
  );
}

function clearLocalSession() {
  try {
    fs.rmSync(localSessionPath(), { force: true });
  } catch {}
}

function hasLocalSetupReady() {
  try {
    return !setupRestartRequested() && hasCompletedSetup(loadDeviceConfig()) && fs.existsSync(privateRcloneConfigPath());
  } catch {
    return false;
  }
}

function ensureCryptRemotePointsLocal(config) {
  const remoteName = cryptRemoteName(config);
  const section = parseRcloneConfig()[remoteName];
  if (!section || section.type !== "crypt" || !section.password || !section.password2) return;

  const target = path.resolve(localSecureDir());
  if (path.resolve(String(section.remote || "")) === target) return;

  writeRcloneConfigSection(remoteName, { ...section, remote: target });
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
    const mountLogPath = rcloneMountLogPath();
    const cacheDir = rcloneVfsCacheDir();

    if (mountProcess && mountedDrive === drive && isMountedDriveReady(drive)) {
      setMountState("mounted");
      return { drive, remotePath };
    }

    setMountState("mounting", "Preparing Rapsheet drive.");
    await lockAndSyncSession(config);
    setMountState("mounting", "Syncing encrypted vault from Google Drive.");
    await pullCiphertextFromDrive(config);
    writeLocalSession(config, drive);
    ensureCryptRemotePointsLocal(config);
    setMountState("mounting", "Starting fixed-drive VFS mount.");

    const baseArgs = [
      "--config",
      privateRcloneConfigPath(),
      "--cache-dir",
      cacheDir,
      "--log-file",
      mountLogPath,
      "--log-level",
      "NOTICE",
      "--transfers",
      "4",
      "--checkers",
      "8",
      "mount",
      remotePath,
      drive,
      "--volname",
      DRIVE_LABEL,
      "--vfs-cache-mode",
      "full",
      "--vfs-write-back",
      "3s",
      "--vfs-cache-max-size",
      "2G",
      "--vfs-cache-max-age",
      "24h",
      "--vfs-cache-poll-interval",
      "5m",
      "--vfs-fast-fingerprint",
      "--vfs-links",
      "--vfs-read-ahead",
      "128M",
      "--vfs-read-chunk-size",
      "64M",
      "--vfs-read-chunk-size-limit",
      "512M",
      "--buffer-size",
      "24M",
      "--dir-cache-time",
      "24h",
      "--poll-interval",
      "1m",
      "--attr-timeout",
      "1h",
    ];

    const startMount = () => {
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

      const appendOutput = (chunk) => {
        try {
          fs.appendFileSync(mountLogPath, chunk.toString(), "utf8");
        } catch {}
      };
      proc.stdout?.on("data", appendOutput);
      proc.stderr?.on("data", appendOutput);

      proc.once("exit", (code, signal) => {
        mountExit = { code, signal };
        if (mountProcess === proc) {
          mountProcess = null;
          mountedDrive = null;
          setMountState(code === 0 ? "idle" : "error", code === 0 ? "" : "Rapsheet mount stopped unexpectedly.");
        }
      });
      proc.once("error", (error) => {
        mountExit = { code: 1, signal: "", error };
      });

      return { getExit: () => mountExit };
    };

    const waitForMount = async (attempt) => {
      const deadline = Date.now() + MOUNT_READY_TIMEOUT_MS;
      while (Date.now() < deadline) {
        if (isMountedDriveReady(drive)) return true;
        if (attempt.getExit()) return false;
        await wait(150);
      }
      return isMountedDriveReady(drive);
    };

    const mountAttempt = startMount();
    if (await waitForMount(mountAttempt)) {
      setMountState("mounted");
      return { drive, remotePath };
    }

    const detail = recentMountFailureLog();
    await unmountGoogleDrive();
    const message = detail
      ? `Rapsheet drive mount failed: ${detail}`
      : "Rapsheet drive mount did not appear. Ensure WinFsp is installed, then try again.";
    setMountState("error", message);
    throw new Error(message);
  })();

  try {
    return await inFlightMountPromise;
  } finally {
    inFlightMountPromise = null;
  }
}

async function unmountGoogleDrive() {
  clearSessionCountdown();
  const drive = mountedDrive;
  const proc = mountProcess;
  mountedDrive = null;
  mountProcess = null;
  currentSessionRequiresUsb = false;

  if (!proc) {
    await waitForMountedDriveRelease(drive, 1000);
    return;
  }

  await new Promise((resolve) => {
    let settled = false;

    const finish = () => {
      if (settled) return;
      settled = true;
      resolve();
    };

    proc.once("exit", finish);

    try {
      if (process.platform === "win32") {
        childProcess.spawn("taskkill", ["/F", "/PID", String(proc.pid), "/T"], {
          windowsHide: true,
          stdio: "ignore",
        });
      }
      proc.kill();
    } catch {
      try {
        proc.kill();
      } catch {}
    }

    setTimeout(() => {
      if (settled) return;
      try {
        proc.kill();
      } catch {}
      finish();
    }, 400);
  });
  await waitForMountedDriveRelease(drive, 2000);
}

function mountedSessionStatus() {
  const config = loadDeviceConfig();
  const drive = mountedDrive;
  const mounted = Boolean(drive && mountProcess && isMountedDriveReady(drive));
  const mounting = !mounted && (mountState.state === "mounting" || autoMounting || Boolean(inFlightMountPromise));
  return {
    mounted,
    mounting,
    checkingUsb: false,
    state: mountState.state,
    message: mountState.message,
    drive: mounted ? drive : null,
    remotePath: mounted ? `${cryptRemoteName(loadDeviceConfig())}:` : null,
    manualLockOnly: mounted && currentSessionRequiresUsb,
    sessionEndsAt: mounted && !currentSessionRequiresUsb ? sessionDeadline : 0,
  };
}

function isTrustedRendererUrl(url) {
  if (typeof url !== "string" || !url) return false;
  if (isDev) return url.startsWith("http://127.0.0.1:5288/");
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
  ipcMain.handle(channel, (event, ...args) => {
    if (!isTrustedRendererEvent(event)) {
      return { ok: false, message: "Blocked request from an untrusted page." };
    }
    return handler(event, ...args);
  });
}

function createWindow() {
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
    title: "Rapsheet",
    icon: appIcon(),
    frame: false,
    show: !startHidden,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      additionalArguments: [`--rapsheet-initial-setup=${initialSetupState}`],
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
      allowRunningInsecureContent: false,
      devTools: isDev,
    },
  });
  mainWindow = win;
  try {
    const iconImg = appIcon();
    if (!iconImg.isEmpty()) win.setIcon(iconImg);
  } catch {}

  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", (event, url) => {
    if (!isTrustedRendererUrl(url)) event.preventDefault();
  });
  win.webContents.on("will-attach-webview", (event) => event.preventDefault());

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

  if (isDev) {
    win.loadURL("http://127.0.0.1:5288");
  } else {
    win.loadFile(rendererIndexPath());
  }
}

if (gotSingleInstanceLock) {
app.whenReady().then(() => {
  if (process.platform === "win32") {
    app.setAppUserModelId("com.rapsheet.app");
  }
  ensureDeviceLayout();
  createTray();

  registerTrustedHandler("setup:get-status", (_event, options) => setupStatus(options));
  registerTrustedHandler("setup:set-rapsheet-key", (_event, key) => setRapsheetKey(key));
  registerTrustedHandler("setup:encrypt-storage", (_event, key) => encryptStorageWithRapsheetKey(key));
  registerTrustedHandler("setup:connect-google-drive", () => connectGoogleDrive());
  registerTrustedHandler("setup:cancel-connect", () => {
    googleDriveAuthCancelled = true;
    if (googleDriveAuthProc) {
      try { googleDriveAuthProc.kill(); } catch {}
      googleDriveAuthProc = null;
    }
    return { ok: true };
  });
  registerTrustedHandler("setup:prepare-google-drive", () => prepareGoogleDriveSetup());
  registerTrustedHandler("setup:ensure-drive-folder", () => ensureDriveFolder());
  registerTrustedHandler("setup:test-mount", () => testMount());
  registerTrustedHandler("setup:install-usb-key", (_event, driveRoot) => installUsbKey(driveRoot));
  registerTrustedHandler("setup:install-startup-shortcut", () => installStartupShortcut());
  registerTrustedHandler("setup:set-startup-enabled", (_event, enabled) => setStartupEnabled(Boolean(enabled)));
  registerTrustedHandler("setup:complete", () => completeFirstRunSetup());
  registerTrustedHandler("setup:install-winfsp", () => installWinFsp());
  registerTrustedHandler("setup:reset-account", async () => {
    try {
      await resetAccountForReconnect();
      return { ok: true, message: "Rapsheet data reset. Connect Google Drive to set up another account." };
    } catch (error) {
      return { ok: false, message: formatRapsheetError(error, "Could not reset Rapsheet data.") };
    }
  });
  registerTrustedHandler("rapsheet:get-session-duration", () => loadDeviceConfig().session?.durationMin || 60);
  registerTrustedHandler("rapsheet:set-session-duration", (_event, minutes) => {
    const clamped = Math.min(180, Math.max(5, Math.round(Number(minutes)) || 60));
    const config = loadDeviceConfig();
    config.session = { ...(config.session || {}), durationMin: clamped };
    saveDeviceConfig(config);
    return { ok: true, durationMin: clamped };
  });

  registerTrustedHandler("rapsheet:get-device-status", () => getDeviceStatus());
  registerTrustedHandler("rapsheet:get-mount-status", () => mountedSessionStatus());
  registerTrustedHandler("rapsheet:get-usb-key-status", () => usbKeyManagerStatus());
  registerTrustedHandler("rapsheet:remove-usb-key", (_event, hash) => removeUsbKeyFromAllowList(hash));
  registerTrustedHandler("rapsheet:unlock", async (_event, key) => {
    const status = await getDeviceStatus();
    const config = loadDeviceConfig();
    const keyProvided = typeof key === "string" && key.length > 0;
    const detectedUsbKeys = await registeredUsbKeys(config, { force: true });
    const localCryptReady = hasLocalCryptRemoteConfig(config);
    const portableUnlockAvailable = detectedUsbKeys.some((usbKey) => usbKey.portableUnlockReady);
    const unlockingWithUsb = !keyProvided && detectedUsbKeys.length > 0 && (localCryptReady || portableUnlockAvailable);
    const usbPresent = detectedUsbKeys.length > 0;
    if (!status.allowed) {
      return {
        ok: false,
        message: "Run Rapsheet from USB or complete installed setup.",
      };
    }

    let mountInfo;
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
            message: "This USB key needs to be rekeyed before it can unlock a new device. Enter your Rapsheet key instead.",
          };
        }
        const keyCheck = verifyRapsheetKey(config, key);
        if (!keyCheck.ok) return keyCheck;
        await ensureCryptRemote(config, key);
      }
      setMountState("mounting", "Mounting Rapsheet drive.");
      mountInfo = await mountGoogleDrive(config);
      if (usbPresent) {
        activeTrustedUsbKeyPath = detectedUsbKeys[0].keyPath;
        trustedUsbWasPresent = true;
        currentSessionRequiresUsb = true;
      } else {
        activeTrustedUsbKeyPath = "";
        trustedUsbWasPresent = false;
        currentSessionRequiresUsb = false;
      }
      if (unlockingWithUsb && !(await hasTrustedUsbKey(config))) {
        await lockAndSyncSession(config);
        return { ok: false, message: "Rapsheet key was removed during unlock." };
      }
      autoMountSuppressed = false;
      const sessionEndsAt = startSessionCountdown(currentSessionRequiresUsb);
      startBackgroundSync();
      openMountedDrive(mountInfo.drive);
    } catch (error) {
      const message = formatRapsheetError(error, "Google Drive mount failed.");
      setMountState("error", message);
      return {
        ok: false,
        message,
      };
    }

    return {
      ok: true,
      message: "SESSION VERIFIED",
      drive: mountInfo.drive,
      remotePath: mountInfo.remotePath,
      manualLockOnly: currentSessionRequiresUsb,
      sessionEndsAt,
    };
  });
  registerTrustedHandler("rapsheet:lock-session", async () => {
    autoMountSuppressed = true;
    try {
      await lockAndSyncSession(loadDeviceConfig());
      return { ok: true };
    } catch (error) {
      return {
        ok: false,
        message: formatRapsheetError(error, "Could not sync and lock Rapsheet."),
      };
    }
  });
  registerTrustedHandler("rapsheet:open-mounted-drive", async (_event, requestedDrive) => {
    const requested = typeof requestedDrive === "string" && /^[A-Z]:$/i.test(requestedDrive) ? requestedDrive.toUpperCase() : null;
    const drive = mountedDrive;
    if (!drive || (requested && requested !== drive) || !isMountedDriveReady(drive)) {
      return { ok: false, message: "Rapsheet is not mounted." };
    }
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
    autoMountSuppressed = true;
    notifyRenderer("rapsheet:auto-mount-state", { state: "locking", message: "System locked. Locking Rapsheet." });
    lockAndSyncSession(loadDeviceConfig())
      .then(() => notifyRenderer("rapsheet:auto-locked", { message: "Locked because the system locked." }))
      .catch((error) =>
        notifyRenderer("rapsheet:auto-mount-state", {
          state: "error",
          message: error instanceof Error ? error.message : "Rapsheet lock on system lock failed.",
        }),
      );
  });

  powerMonitor.on("shutdown", () => {
    stopBackgroundSync();
    emergencyPushCiphertext(loadDeviceConfig());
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
  lockAndSyncSession(loadDeviceConfig())
    .catch(() => {})
    .finally(() => {
      if (process.platform !== "darwin") app.quit();
    });
});
