const fs = require("node:fs");
const https = require("node:https");
const path = require("node:path");
const childProcess = require("node:child_process");

const root = path.resolve(__dirname, "..");
const binDir = path.join(root, "resources", "bin");
const installerDir = path.join(root, "resources", "installers");
const tempDir = path.join(root, "resources", ".vendor-tmp");
const DOWNLOAD_TIMEOUT_MS = 45000;

const rcloneDownloads = [
  {
    name: "win-arm64",
    url: "https://downloads.rclone.org/rclone-current-windows-arm64.zip",
  },
  {
    name: "win-x64",
    url: "https://downloads.rclone.org/rclone-current-windows-amd64.zip",
  },
];

function ensureDirs() {
  fs.mkdirSync(binDir, { recursive: true });
  fs.mkdirSync(installerDir, { recursive: true });
  fs.mkdirSync(tempDir, { recursive: true });
}

function hasUsableFile(filePath, minimumBytes) {
  try {
    const stat = fs.statSync(filePath);
    return stat.isFile() && stat.size >= minimumBytes;
  } catch {
    return false;
  }
}

function fetchJson(url) {
  return new Promise((resolve, reject) => {
    const request = https.get(url, { headers: { "User-Agent": "Rapsheet vendor script" } }, (response) => {
        if (response.statusCode >= 300 && response.statusCode < 400 && response.headers.location) {
          fetchJson(response.headers.location).then(resolve, reject);
          return;
        }

        let body = "";
        response.on("data", (chunk) => {
          body += chunk;
        });
        response.on("end", () => {
          try {
            resolve(JSON.parse(body));
          } catch (error) {
            reject(error);
          }
        });
      })
      .on("error", reject);
    request.setTimeout(DOWNLOAD_TIMEOUT_MS, () => {
      request.destroy(new Error(`Download timed out: ${url}`));
    });
  });
}

function download(url, target) {
  return new Promise((resolve, reject) => {
    const request = https.get(url, { headers: { "User-Agent": "Rapsheet vendor script" } }, (response) => {
        if (response.statusCode >= 300 && response.statusCode < 400 && response.headers.location) {
          download(response.headers.location, target).then(resolve, reject);
          return;
        }

        if (response.statusCode !== 200) {
          reject(new Error(`Download failed with status ${response.statusCode}`));
          return;
        }

        const file = fs.createWriteStream(target);
        response.pipe(file);
        file.on("finish", () => {
          file.close(resolve);
        });
      })
      .on("error", reject);
    request.setTimeout(DOWNLOAD_TIMEOUT_MS, () => {
      request.destroy(new Error(`Download timed out: ${url}`));
    });
  });
}

function expandZip(zipPath, destination) {
  fs.rmSync(destination, { recursive: true, force: true });
  fs.mkdirSync(destination, { recursive: true });

  const result = childProcess.spawnSync(
    "powershell.exe",
    [
      "-NoProfile",
      "-Command",
      `Expand-Archive -LiteralPath '${zipPath.replace(/'/g, "''")}' -DestinationPath '${destination.replace(/'/g, "''")}' -Force`,
    ],
    { encoding: "utf8" },
  );

  if (result.status !== 0) {
    throw new Error(result.stderr || result.stdout || `Could not extract ${zipPath}`);
  }
}

function findFile(rootDir, fileName) {
  for (const entry of fs.readdirSync(rootDir, { withFileTypes: true })) {
    const fullPath = path.join(rootDir, entry.name);
    if (entry.isDirectory()) {
      const found = findFile(fullPath, fileName);
      if (found) return found;
    } else if (entry.name.toLowerCase() === fileName.toLowerCase()) {
      return fullPath;
    }
  }
  return "";
}

async function downloadRcloneBuild({ name, url }) {
  const zipPath = path.join(tempDir, `${name}.zip`);
  const extractDir = path.join(tempDir, name);
  const archBinDir = path.join(binDir, name);
  const target = path.join(archBinDir, "rclone.exe");

  if (hasUsableFile(target, 10 * 1024 * 1024)) {
    console.log(`Using existing ${name} rclone -> ${target}`);
    return;
  }

  await download(url, zipPath);
  expandZip(zipPath, extractDir);

  const source = findFile(extractDir, "rclone.exe");
  if (!source) throw new Error(`Downloaded ${name} rclone archive did not contain rclone.exe.`);

  fs.mkdirSync(archBinDir, { recursive: true });
  fs.copyFileSync(source, target);
  console.log(`Downloaded ${name} rclone -> ${target}`);
}

async function downloadWinFsp() {
  const target = path.join(installerDir, "winfsp.msi");
  if (hasUsableFile(target, 1024 * 1024)) {
    console.log(`Using existing WinFsp installer -> ${target}`);
    return;
  }

  const release = await fetchJson("https://api.github.com/repos/winfsp/winfsp/releases/latest");
  const asset = release.assets.find((item) => /\.msi$/i.test(item.name));
  if (!asset) throw new Error("No WinFsp MSI asset found in the latest GitHub release.");

  await download(asset.browser_download_url, target);
  console.log(`Downloaded ${asset.name} -> ${target}`);
}

async function main() {
  ensureDirs();
  try {
    for (const rcloneDownload of rcloneDownloads) {
      await downloadRcloneBuild(rcloneDownload);
    }
    await downloadWinFsp();
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
