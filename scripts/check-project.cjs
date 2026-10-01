const fs = require("node:fs");
const path = require("node:path");
const { readDesktopClient } = require("../electron/google-oauth.cjs");

const root = path.resolve(__dirname, "..");
const read = (relativePath) => fs.readFileSync(path.join(root, relativePath), "utf8");
const failures = [];
const requireFile = (relativePath) => {
  if (!fs.existsSync(path.join(root, relativePath))) failures.push(`Missing required file: ${relativePath}`);
};
const requireSource = (source, text, description) => {
  if (!source.includes(text)) failures.push(`Missing project invariant: ${description}`);
};
const requirePattern = (source, pattern, description) => {
  if (!pattern.test(source)) failures.push(`Missing project invariant: ${description}`);
};

const packageJson = JSON.parse(read("package.json"));
const mainSource = read("electron/main.cjs");
const mountOptionsSource = read("electron/mount-options.cjs");
const driveLayoutSource = read("electron/drive-layout.cjs");
const installerSource = read("scripts/installer.nsh");
const rendererSource = read("src/renderer/main.jsx");
const htmlSource = read("index.html");

if (packageJson.main !== "electron/main.cjs") failures.push("package.json must use electron/main.cjs as its only entry point.");
if (packageJson.build?.productName !== "AtherCrypt") failures.push("Windows product name must be AtherCrypt.");
if (packageJson.build?.appId !== "com.rapsheet.app") failures.push("Keep the existing app ID for NSIS upgrade compatibility.");
if (fs.existsSync(path.join(root, "main.cjs"))) failures.push("Duplicate root main.cjs must not exist.");
if (process.argv.includes("--release") || process.argv.includes("--existing-accounts")) {
  try {
    if (!readDesktopClient(path.join(root, "resources/oauth/google-client.json"))) {
      if (process.argv.includes("--release")) {
        failures.push("Publisher Desktop OAuth client missing: resources/oauth/google-client.json. See docs/GOOGLE_OAUTH.md.");
      } else {
        console.log("Existing-account update only: default new-account sign-in is unavailable until publisher OAuth is configured.");
      }
    }
  } catch (error) { failures.push(error.message); }
}

if (packageJson.version !== JSON.parse(read("package-lock.json")).version ||
    packageJson.version !== JSON.parse(read("package-lock.json")).packages[""].version) {
  failures.push("Package and lockfile versions must match.");
}

requireSource(driveLayoutSource, 'const ROOT_FOLDER = "AtherCrypt";', "canonical AtherCrypt Drive folder");
requireSource(driveLayoutSource, 'const LEGACY_ROOT_FOLDER = "Rapsheet";', "legacy Drive folder compatibility");
requirePattern(mountOptionsSource, /"--vfs-cache-mode",\s*"full"/, "full VFS cache mode");
requireSource(mainSource, "...vfsMountArgs(mode)", "shared mode-specific VFS options");
requireSource(htmlSource, '<link rel="stylesheet" href="/src/renderer/styles.css"', "CSP-safe external development stylesheet");
if (/style=\{/.test(rendererSource)) failures.push("Use native progress values, not inline styles blocked by the CSP.");
requireSource(rendererSource, '<progress className="time-track"', "CSP-safe session timer progress");
if ((mainSource + mountOptionsSource).includes('"--network-mode"')) failures.push("The fixed-drive mount must not use --network-mode.");
if (mainSource.includes("InterfaceType -eq 'USB'")) {
  failures.push("USB interface disks must not bypass Windows removable-drive classification.");
}
if (packageJson.build?.nsis?.deleteAppDataOnUninstall !== false) {
  failures.push("Normal uninstall must preserve Rapsheet app data.");
}
if (/RMDir\s+\/r\s+"\$(?:LOCAL)?APPDATA\\Rapsheet"/i.test(installerSource)) {
  failures.push("The NSIS uninstaller must not remove Rapsheet app data.");
}

for (const required of [
  "electron/preload.cjs",
  "electron/profiles.cjs",
  "electron/google-oauth.cjs",
  "scripts/electron-builder-existing.cjs",
  "electron/remote-metadata.cjs",
  "electron/drive-layout.cjs",
  "electron/diagnostics.cjs",
  "electron/mount-options.cjs",
  "electron/vfs-cache.cjs",
  "tests/diagnostics.test.cjs",
  "tests/main-workflow.test.cjs",
  "tests/drive-layout.test.cjs",
  "tests/profiles.test.cjs",
  "tests/google-oauth.test.cjs",
  "tests/remote-metadata.test.cjs",
  "src/renderer/main.jsx",
  "resources/bin/win-arm64/rclone.exe",
  "resources/bin/win-x64/rclone.exe",
  "resources/installers/winfsp.msi",
  "resources/icons/rapsheet-icon.png",
  ".github/workflows/ci.yml",
]) {
  requireFile(required);
}

if (failures.length) {
  console.error(failures.map((failure) => `- ${failure}`).join("\n"));
  process.exit(1);
}

console.log("Project workflow invariants verified.");
