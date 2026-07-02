const { app, BrowserWindow, ipcMain, Menu, Tray, nativeImage, shell } = require("electron");
const path = require("node:path");
const os = require("node:os");
const fs = require("node:fs");
const crypto = require("node:crypto");
const childProcess = require("node:child_process");

const isDev = !app.isPackaged;
const testMode = process.env.RAPSHEET_TEST_MODE === "1" || process.argv.includes("--test-mode");
const startHidden = process.argv.includes("--hidden") || process.argv.includes("--start-hidden");
let mountProcess = null;
let mountedDrive = null;
let mainWindow = null;
let tray = null;
let isQuitting = false;
let autoMounting = false;
let autoMountTimer = null;
let autoMountSuppressed = false;

const RAPSHEET_REMOTE = "rapsheet_drive";
const RAPSHEET_FOLDER = "rapsheet";
const DEFAULT_MOUNT_DRIVE = "R:";
const VAULT_KEY_ITERATIONS = 310000;
const NORMAL_WINDOW_HEIGHT = 462;
const SETUP_WINDOW_HEIGHT = 540;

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

function deviceConfigPath() {
  return path.join(stateDir(), "device.json");
}

function legacyDeviceConfigPath() {
  return path.join(appRoot(), ".rapsheet", "device.json");
}

function bundledRclonePath() {
  const candidates = [
    path.join(appRoot(), "resources", "bin", process.platform === "win32" ? "rclone.exe" : "rclone"),
    path.join(process.resourcesPath ?? appRoot(), "bin", process.platform === "win32" ? "rclone.exe" : "rclone"),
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
    const { timeoutMs = 0, ...execOptions } = options;
    childProcess.execFile(
      command,
      args,
      { encoding: "utf8", windowsHide: true, timeout: timeoutMs, ...execOptions },
      (error, stdout = "", stderr = "") => {
        resolve({
          status: error?.code ?? 0,
          stdout,
          stderr: stderr || error?.message || "",
        });
      },
    );
  });
}

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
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

function ensureDeviceLayout() {
  const manifestPath = deviceConfigPath();
  if (!fs.existsSync(manifestPath)) {
    fs.writeFileSync(
      manifestPath,
      JSON.stringify(
        {
          name: "Rapsheet USB",
          version: 1,
          testModeCreated: testMode,
          installedMode: false,
          googleDrive: {
            backend: "rclone",
            remote: "",
            encryptedFolder: "rapsheet",
          },
          mount: {
            windowsDrive: "R:",
            autoEjectOnExit: false,
          },
          security: {
            requireUsbKey: false,
            usbKeyHash: "",
          },
        },
        null,
        2,
      ),
      "utf8",
    );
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
  return {
    name: rawConfig.name ?? "Rapsheet USB",
    version: rawConfig.version ?? 1,
    testModeCreated: rawConfig.testModeCreated ?? testMode,
    installedMode: Boolean(rawConfig.installedMode),
    googleDrive: {
      backend: modernDrive.backend || legacyDrive.mode || "rclone",
      remote: modernDrive.remote || legacyDrive.remote || RAPSHEET_REMOTE,
      encryptedFolder: modernDrive.encryptedFolder || legacyDrive.encrypted_folder || RAPSHEET_FOLDER,
    },
    mount: {
      windowsDrive: legacyMount.windowsDrive || legacyMount.windows_drive || DEFAULT_MOUNT_DRIVE,
      autoEjectOnExit: legacyMount.autoEjectOnExit ?? legacyMount.auto_eject_on_exit ?? false,
    },
    security: {
      requireUsbKey: Boolean(rawConfig.security?.requireUsbKey),
      usbKeyHash: rawConfig.security?.usbKeyHash || "",
      vaultKeySalt: rawConfig.security?.vaultKeySalt || "",
      vaultKeyHash: rawConfig.security?.vaultKeyHash || "",
      vaultKeyIterations: Number(rawConfig.security?.vaultKeyIterations) || VAULT_KEY_ITERATIONS,
    },
  };
}

function saveDeviceConfig(config) {
  const manifestPath = deviceConfigPath();
  fs.writeFileSync(manifestPath, JSON.stringify(config, null, 2), "utf8");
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

function validateDriveConfig(config) {
  if (config.googleDrive.backend !== "rclone") {
    throw new Error("Only the rclone Google Drive backend is implemented right now.");
  }

  if (!config.googleDrive.remote) {
    throw new Error("No rclone remote configured. Run setup_rclone_google_drive.bat or `rclone config`.");
  }
}

async function assertRemoteFolderExists(remotePath) {
  const result = await runRclone(["lsf", remotePath], { timeoutMs: 12000 });

  if (result.status !== 0) {
    throw new Error(`Google Drive folder not found: ${remotePath}. Create it with: rclone mkdir ${remotePath}`);
  }
}

async function removableDriveRoots() {
  if (process.platform !== "win32") return [];

  try {
    const script = "Get-Volume | Where-Object DriveType -eq Removable | ForEach-Object { if ($_.DriveLetter) { \"$($_.DriveLetter):\\\\\" } }";
    const result = await runCommand("powershell.exe", ["-NoProfile", "-Command", script], { timeoutMs: 6000 });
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
  if (!config.security.usbKeyHash) return false;

  for (const root of await removableDriveRoots()) {
    const keyPath = path.join(root, "rapsheet.key");
    try {
      const payload = JSON.parse(fs.readFileSync(keyPath, "utf8"));
      const secret = String(payload.secret ?? "");
      const hash = crypto.createHash("sha256").update(secret, "utf8").digest("hex");
      if (hash === config.security.usbKeyHash) return true;
    } catch {}
  }

  return false;
}

async function hasTrustedUsbKey(config) {
  return Boolean(config.security.requireUsbKey && config.security.usbKeyHash && (await hasRegisteredUsbKey(config)));
}

function hashVaultKey(key, salt, iterations = VAULT_KEY_ITERATIONS) {
  return crypto.pbkdf2Sync(String(key), salt, iterations, 32, "sha256").toString("hex");
}

function hasVaultKey(config) {
  return Boolean(config.security.vaultKeySalt && config.security.vaultKeyHash);
}

function setVaultKey(key) {
  if (typeof key !== "string" || key.length < 8) {
    return { ok: false, message: "Vault key must be at least 8 characters." };
  }

  const config = loadDeviceConfig();
  const salt = crypto.randomBytes(16).toString("hex");
  config.installedMode = true;
  config.security.vaultKeySalt = salt;
  config.security.vaultKeyIterations = VAULT_KEY_ITERATIONS;
  config.security.vaultKeyHash = hashVaultKey(key, salt, VAULT_KEY_ITERATIONS);
  saveDeviceConfig(config);

  return { ok: true, message: "Vault key set." };
}

function verifyVaultKey(config, key) {
  if (!hasVaultKey(config)) return { ok: false, message: "Vault key has not been set." };
  if (typeof key !== "string" || key.length < 8) {
    return { ok: false, message: "Key must be at least 8 characters." };
  }

  const expected = Buffer.from(config.security.vaultKeyHash, "hex");
  const actual = Buffer.from(
    hashVaultKey(key, config.security.vaultKeySalt, config.security.vaultKeyIterations),
    "hex",
  );
  if (expected.length !== actual.length || !crypto.timingSafeEqual(expected, actual)) {
    return { ok: false, message: "Invalid vault key." };
  }

  return { ok: true };
}

async function isWinFspInstalled() {
  if (process.platform !== "win32") return true;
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
  return false;
}

async function remoteExists() {
  return (await listRcloneRemotes()).includes(RAPSHEET_REMOTE);
}

async function remoteFolderExists() {
  const result = await runRclone(["lsf", `${RAPSHEET_REMOTE}:${RAPSHEET_FOLDER}`], { timeoutMs: 12000 });
  return result.status === 0;
}

async function setupStatus() {
  const config = loadDeviceConfig();
  const remotes = await listRcloneRemotes();
  const hasRemote = remotes.includes(RAPSHEET_REMOTE);
  const [folderReady, winFspInstalled, removableDrives, startupInstalled] = await Promise.all([
    hasRemote ? remoteFolderExists() : Promise.resolve(false),
    isWinFspInstalled(),
    removableDriveRoots(),
    startupShortcutExists(),
  ]);
  const rclonePath = bundledRclonePath();

  return {
    setupComplete: hasVaultKey(config) && hasRemote && folderReady && winFspInstalled,
    vaultKeyConfigured: hasVaultKey(config),
    rclonePath,
    rcloneConfigPath: privateRcloneConfigPath(),
    remoteName: RAPSHEET_REMOTE,
    remoteConfigured: hasRemote,
    folderReady,
    winFspInstalled,
    mountDrive: config.mount.windowsDrive || DEFAULT_MOUNT_DRIVE,
    removableDrives,
    startupInstalled,
    requiresUsbKey: config.security.requireUsbKey,
  };
}

async function connectGoogleDrive() {
  if (await remoteExists()) {
    return { ok: true, message: "Google Drive already connected." };
  }

  const result = await runRclone([
    "config",
    "create",
    RAPSHEET_REMOTE,
    "drive",
    "scope",
    "drive",
    "config_is_local",
    "true",
    "--auto-confirm",
  ]);

  if (result.status !== 0 || !(await remoteExists())) {
    return {
      ok: false,
      message: result.stderr || result.stdout || "Google Drive authorization did not complete.",
      fallbackCommand: `"${bundledRclonePath()}" --config "${privateRcloneConfigPath()}" config create ${RAPSHEET_REMOTE} drive scope drive config_is_local true --auto-confirm`,
    };
  }

  const config = loadDeviceConfig();
  config.installedMode = true;
  config.googleDrive.remote = RAPSHEET_REMOTE;
  config.googleDrive.encryptedFolder = RAPSHEET_FOLDER;
  config.mount.windowsDrive = DEFAULT_MOUNT_DRIVE;
  saveDeviceConfig(config);

  return { ok: true, message: "Google Drive connected." };
}

async function ensureDriveFolder() {
  if (!(await remoteExists())) return { ok: false, message: "Connect Google Drive first." };

  const result = await runRclone(["mkdir", `${RAPSHEET_REMOTE}:${RAPSHEET_FOLDER}`], { timeoutMs: 30000 });
  if (result.status !== 0) {
    return { ok: false, message: result.stderr || result.stdout || "Could not create Drive folder." };
  }

  return { ok: true, message: "Drive folder ready." };
}

async function testMount() {
  if (!(await isWinFspInstalled())) {
    return { ok: false, message: "WinFsp is required before testing the mount." };
  }

  try {
    await mountGoogleDrive(loadDeviceConfig());
    await unmountGoogleDrive();
    return { ok: true, message: "Mount test passed." };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : "Mount test failed." };
  }
}

async function installUsbKey(targetDrive) {
  const drives = await removableDriveRoots();
  const driveRoot = targetDrive || drives[0];
  if (!driveRoot || !drives.includes(driveRoot)) {
    return { ok: false, message: "No removable USB drive selected." };
  }

  const secret = crypto.randomBytes(32).toString("hex");
  const payload = {
    type: "rapsheet-usb-key",
    version: 1,
    createdAt: new Date().toISOString(),
    secret,
  };
  const keyPath = path.join(driveRoot, "rapsheet.key");
  fs.writeFileSync(keyPath, JSON.stringify(payload, null, 2), "utf8");

  const config = loadDeviceConfig();
  config.installedMode = true;
  config.security.requireUsbKey = true;
  config.security.usbKeyHash = crypto.createHash("sha256").update(secret, "utf8").digest("hex");
  saveDeviceConfig(config);

  return { ok: true, message: `USB key installed to ${keyPath}` };
}

function startupShortcutPath() {
  return path.join(
    process.env.APPDATA,
    "Microsoft",
    "Windows",
    "Start Menu",
    "Programs",
    "Startup",
    "Rapsheet Vault.lnk",
  );
}

async function startupShortcutExists() {
  try {
    const shortcut = startupShortcutPath();
    if (!fs.existsSync(shortcut)) return false;
    const escapedShortcut = shortcut.replace(/'/g, "''");
    const targetPattern = isDev ? "wscript" : app.getPath("exe").replace(/\\/g, "\\\\");
    const result = await runCommand(
      "powershell.exe",
      [
        "-NoProfile",
        "-Command",
        `$w = New-Object -ComObject WScript.Shell; $s = $w.CreateShortcut('${escapedShortcut}'); if ($s.TargetPath -match '${targetPattern}' -and $s.Arguments -match 'hidden') { 'yes' }`,
      ],
      { timeoutMs: 5000 },
    );
    return result.stdout.trim() === "yes";
  } catch {
    return false;
  }
}

async function installStartupShortcut() {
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
    "$s.Description = 'Start Rapsheet Vault'",
    `$s.IconLocation = '${escapedIconLocation}'`,
    "$s.Save()",
  ].join("; ");

  try {
    const result = await runCommand("powershell.exe", ["-NoProfile", "-Command", ps], { timeoutMs: 10000 });
    if (result.status !== 0) return { ok: false, message: result.stderr || "Could not install Startup shortcut." };
    return { ok: true, message: "Startup shortcut installed." };
  } catch (error) {
    return { ok: false, message: error.message || "Could not install Startup shortcut." };
  }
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
    await shell.openPath(drivePath(drive));
  } catch {}
}

function hideMainWindowToTray() {
  if (!mainWindow) return;
  mainWindow.hide();
}

function quitApp() {
  isQuitting = true;
  app.quit();
}

function createTray() {
  if (tray) return tray;

  const icon = appIcon().resize({ width: 16, height: 16 });
  tray = new Tray(icon);
  tray.setToolTip("Rapsheet Vault");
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
  if (autoMounting || mountProcess) return;

  const config = loadDeviceConfig();
  if (!hasVaultKey(config) || !config.googleDrive.remote) return;
  if (!(await hasTrustedUsbKey(config))) {
    autoMountSuppressed = false;
    return;
  }
  if (autoMountSuppressed) return;

  autoMounting = true;
  notifyRenderer("rapsheet:auto-mount-state", { state: "mounting" });

  try {
    const mountInfo = await mountGoogleDrive(config);
    showMainWindow();
    notifyRenderer("rapsheet:auto-mounted", {
      drive: mountInfo.drive,
      remotePath: mountInfo.remotePath,
    });
    await openMountedDrive(mountInfo.drive);
  } catch (error) {
    notifyRenderer("rapsheet:auto-mount-state", {
      state: "error",
      message: error instanceof Error ? error.message : "Trusted USB auto-mount failed.",
    });
  } finally {
    autoMounting = false;
  }
}

function startTrustedUsbWatcher() {
  if (autoMountTimer) return;
  autoMountTimer = setInterval(() => {
    autoMountFromTrustedUsb();
  }, 3000);
  autoMountFromTrustedUsb();
}

async function mountGoogleDrive(config) {
  validateDriveConfig(config);

  const drive = config.mount.windowsDrive || "R:";
  const remotePath = `${config.googleDrive.remote}:${config.googleDrive.encryptedFolder || "rapsheet"}`;
  await assertRemoteFolderExists(remotePath);

  if (mountProcess && mountedDrive === drive && isMountedDriveReady(drive)) {
    return { drive, remotePath };
  }

  await unmountGoogleDrive();

  mountProcess = childProcess.spawn(
    bundledRclonePath(),
    [
      "--config",
      privateRcloneConfigPath(),
      "mount",
      remotePath,
      drive,
      "--vfs-cache-mode",
      "writes",
      "--vfs-write-back",
      "0s",
      "--dir-cache-time",
      "30s",
      "--volname",
      "Rapsheet Vault",
    ],
    {
      cwd: appRoot(),
      windowsHide: true,
      stdio: "ignore",
    },
  );
  mountedDrive = drive;

  mountProcess.once("exit", () => {
    mountProcess = null;
    mountedDrive = null;
  });

  const deadline = Date.now() + 6000;
  while (Date.now() < deadline) {
    if (isMountedDriveReady(drive)) return { drive, remotePath };
    await wait(200);
  }

  await unmountGoogleDrive();
  throw new Error("Google Drive mount did not appear. On Windows, install WinFsp if rclone mount cannot create a drive.");
}

function unmountGoogleDrive() {
  return new Promise((resolve) => {
    if (!mountProcess) {
      mountedDrive = null;
      resolve();
      return;
    }

    const proc = mountProcess;
    let settled = false;

    const finish = () => {
      if (settled) return;
      settled = true;
      mountProcess = null;
      mountedDrive = null;
      resolve();
    };

    proc.once("exit", finish);

    try {
      proc.kill("SIGINT");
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
    }, 4000);
  });
}

function createWindow() {
  const win = new BrowserWindow({
    width: 560,
    height: NORMAL_WINDOW_HEIGHT,
    minWidth: 560,
    minHeight: NORMAL_WINDOW_HEIGHT,
    maxWidth: 560,
    maxHeight: SETUP_WINDOW_HEIGHT,
    useContentSize: true,
    resizable: false,
    backgroundColor: "#090907",
    title: "Rapsheet",
    icon: appIconPath(),
    frame: false,
    show: !startHidden,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  mainWindow = win;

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

app.whenReady().then(() => {
  ensureDeviceLayout();
  createTray();

  ipcMain.handle("setup:get-status", () => setupStatus());
  ipcMain.handle("setup:set-vault-key", (_event, key) => setVaultKey(key));
  ipcMain.handle("setup:connect-google-drive", () => connectGoogleDrive());
  ipcMain.handle("setup:ensure-drive-folder", () => ensureDriveFolder());
  ipcMain.handle("setup:test-mount", () => testMount());
  ipcMain.handle("setup:install-usb-key", (_event, driveRoot) => installUsbKey(driveRoot));
  ipcMain.handle("setup:install-startup-shortcut", () => installStartupShortcut());
  ipcMain.handle("setup:install-winfsp", () => installWinFsp());

  ipcMain.handle("rapsheet:get-device-status", () => getDeviceStatus());
  ipcMain.handle("rapsheet:unlock", async (_event, key) => {
    const status = await getDeviceStatus();
    const config = loadDeviceConfig();
    if (!status.allowed) {
      return {
        ok: false,
        message: "Run Rapsheet from USB or complete installed setup.",
      };
    }

    if (!(await hasRegisteredUsbKey(config))) {
      return { ok: false, message: "Registered USB key not detected." };
    }

    const keyCheck = verifyVaultKey(config, key);
    if (!keyCheck.ok) return keyCheck;

    let mountInfo;
    try {
      mountInfo = await mountGoogleDrive(config);
      autoMountSuppressed = false;
      await openMountedDrive(mountInfo.drive);
    } catch (error) {
      return {
        ok: false,
        message: error instanceof Error ? error.message : "Google Drive mount failed.",
      };
    }

    return {
      ok: true,
      message: "SESSION VERIFIED",
      drive: mountInfo.drive,
      remotePath: mountInfo.remotePath,
    };
  });
  ipcMain.handle("rapsheet:lock-session", async () => {
    autoMountSuppressed = true;
    await unmountGoogleDrive();
    return { ok: true };
  });
  ipcMain.handle("rapsheet:check-trusted-usb", async () => {
    const config = loadDeviceConfig();
    return {
      trustedUsbPresent: await hasTrustedUsbKey(config),
      autoMountAvailable: hasVaultKey(config) && Boolean(config.googleDrive.remote),
      mounted: Boolean(mountProcess && mountedDrive),
      drive: mountedDrive,
    };
  });
  ipcMain.handle("rapsheet:minimize-window", (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (win) hideMainWindowToTray();
  });
  ipcMain.handle("rapsheet:close-window", (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win) return;
    isQuitting = true;
    win.close();
  });
  ipcMain.handle("rapsheet:resize-window", (event, height) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win || typeof height !== "number") return;
    const nextHeight = Math.round(height) === SETUP_WINDOW_HEIGHT ? SETUP_WINDOW_HEIGHT : NORMAL_WINDOW_HEIGHT;
    win.setContentSize(560, nextHeight);
  });

  createWindow();
  startTrustedUsbWatcher();
});

app.on("before-quit", () => {
  isQuitting = true;
  if (autoMountTimer) {
    clearInterval(autoMountTimer);
    autoMountTimer = null;
  }
});

app.on("window-all-closed", () => {
  unmountGoogleDrive();
  if (process.platform !== "darwin") app.quit();
});
