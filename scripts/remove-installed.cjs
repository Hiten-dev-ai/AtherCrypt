const fs = require("node:fs");
const path = require("node:path");
const childProcess = require("node:child_process");
const os = require("node:os");
const purgeData = process.argv.includes("--purge-data");

if (process.platform !== "win32") {
  console.log("No installed Windows copy to remove on this platform.");
  process.exit(0);
}

const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
const appData = process.env.APPDATA || path.join(os.homedir(), "AppData", "Roaming");
const desktopDirs = [
  path.join(os.homedir(), "Desktop"),
  path.join(os.homedir(), "OneDrive", "Desktop"),
  process.env.USERPROFILE ? path.join(process.env.USERPROFILE, "Desktop") : "",
  process.env.USERPROFILE ? path.join(process.env.USERPROFILE, "OneDrive", "Desktop") : "",
].filter(Boolean);
const programsDir = path.join(appData, "Microsoft", "Windows", "Start Menu", "Programs");
const startupDir = path.join(appData, "Microsoft", "Windows", "Start Menu", "Programs", "Startup");

const installDirs = [
  path.join(localAppData, "Programs", "AtherCrypt"),
  path.join(localAppData, "Programs", "Rapsheet"),
  path.join(localAppData, "Programs", "Rapsheet Vault"),
];

const settingsDirs = [
  path.join(appData, "AtherCrypt"),
  path.join(localAppData, "AtherCrypt"),
  path.join(appData, "rapsheet"),
  path.join(appData, "Rapsheet"),
  path.join(localAppData, "rapsheet"),
  path.join(localAppData, "Rapsheet"),
];

const startupShortcuts = [
  path.join(startupDir, "AtherCrypt.lnk"),
  path.join(startupDir, "Rapsheet.lnk"),
  path.join(startupDir, "Rapsheet Vault.lnk"),
];

const appShortcuts = [
  path.join(programsDir, "AtherCrypt.lnk"),
  path.join(programsDir, "Rapsheet.lnk"),
  path.join(programsDir, "Rapsheet Vault.lnk"),
  ...desktopDirs.flatMap((desktopDir) => [
    path.join(desktopDir, "AtherCrypt.lnk"),
    path.join(desktopDir, "Rapsheet.lnk"),
    path.join(desktopDir, "Rapsheet Vault.lnk"),
  ]),
];

const removalTargets = [
  ...startupShortcuts,
  ...appShortcuts,
  ...installDirs,
  ...(purgeData ? settingsDirs : []),
];
const allowedTargets = new Set(removalTargets.map((target) => path.resolve(target).toLowerCase()));

function isInside(parent, target) {
  const relative = path.relative(parent, target);
  return Boolean(relative) && !relative.startsWith("..") && !path.isAbsolute(relative);
}

function removePath(target) {
  if (!fs.existsSync(target)) return false;
  const resolved = fs.realpathSync(target);
  const normalizedTarget = path.resolve(target).toLowerCase();
  const allowedRoots = [path.join(localAppData, "Programs"), appData, localAppData, startupDir, programsDir, ...desktopDirs];
  if (!allowedTargets.has(normalizedTarget)) {
    throw new Error(`Refusing to remove unexpected Rapsheet target: ${target}`);
  }
  if (!allowedRoots.some((root) => fs.existsSync(root) && (resolved === fs.realpathSync(root) || isInside(fs.realpathSync(root), resolved)))) {
    throw new Error(`Refusing to remove path outside allowed install/startup roots: ${resolved}`);
  }
  fs.rmSync(resolved, {
    recursive: true,
    force: true,
    maxRetries: 30,
    retryDelay: 200,
  });
  return true;
}

function stopInstalledProcesses() {
  childProcess.spawnSync("taskkill.exe", ["/F", "/IM", "AtherCrypt.exe", "/T"], {
    encoding: "utf8",
    windowsHide: true,
    stdio: "ignore",
  });
  childProcess.spawnSync("taskkill.exe", ["/F", "/IM", "Rapsheet.exe", "/T"], {
    encoding: "utf8",
    windowsHide: true,
    stdio: "ignore",
  });
  const script = [
    "Get-Process -ErrorAction SilentlyContinue",
    "Where-Object { $_.ProcessName -in @('AtherCrypt', 'Rapsheet', 'Rapsheet Vault') }",
    "Stop-Process -Force -ErrorAction SilentlyContinue",
  ].join(" | ");
  childProcess.spawnSync("powershell.exe", ["-NoProfile", "-Command", script], {
    encoding: "utf8",
    windowsHide: true,
  });
}

function removeRegistryEntries() {
  const script = `
$removed = 0
$uninstallRoots = @(
  'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall',
  'HKLM:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall',
  'HKLM:\\Software\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall'
)
foreach ($root in $uninstallRoots) {
  if (!(Test-Path $root)) { continue }
  Get-ChildItem $root -ErrorAction SilentlyContinue | ForEach-Object {
    $props = Get-ItemProperty $_.PSPath -ErrorAction SilentlyContinue
    $isRapsheet = $props.DisplayName -match '^(AtherCrypt|Rapsheet)(\\s|$)' -or $props.UninstallString -match '\\\\(AtherCrypt|Rapsheet)\\\\' -or $_.PSChildName -match '(athercrypt|rapsheet)'
    if ($isRapsheet) {
      try {
        Remove-Item -LiteralPath $_.PSPath -Recurse -Force -ErrorAction Stop
        $removed += 1
      } catch {
        Write-Warning "Could not remove registry key $($_.Name): $($_.Exception.Message)"
      }
    }
  }
}
$startupApproved = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved\\StartupFolder'
if (Test-Path $startupApproved) {
  foreach ($name in @('AtherCrypt.lnk', 'Rapsheet.lnk', 'Rapsheet Vault.lnk')) {
    if ($null -ne (Get-ItemProperty -LiteralPath $startupApproved -Name $name -ErrorAction SilentlyContinue)) {
      try {
        Remove-ItemProperty -LiteralPath $startupApproved -Name $name -Force -ErrorAction Stop
        $removed += 1
      } catch {
        Write-Warning "Could not remove startup approval value $($name): $($_.Exception.Message)"
      }
    }
  }
}
Write-Output $removed
`;
  const result = childProcess.spawnSync("powershell.exe", ["-NoProfile", "-Command", script], {
    encoding: "utf8",
    windowsHide: true,
  });
  if (result.stderr) process.stderr.write(result.stderr);
  return Number.parseInt(result.stdout.trim(), 10) || 0;
}

stopInstalledProcesses();

let removed = 0;
for (const target of removalTargets) {
  if (removePath(target)) removed += 1;
}

const removedRegistry = removeRegistryEntries();

console.log(
  removed || removedRegistry
    ? `Removed ${removed} installed AtherCrypt/Rapsheet path(s) and ${removedRegistry} registry item(s).`
    : "No installed AtherCrypt copy found.",
);
console.log(purgeData ? "AtherCrypt app data was purged." : "AtherCrypt app data was preserved for reinstall.");
