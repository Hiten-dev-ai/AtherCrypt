const fs = require("node:fs");
const https = require("node:https");
const path = require("node:path");
const childProcess = require("node:child_process");

const root = path.resolve(__dirname, "..");
const binDir = path.join(root, "resources", "bin");
const installerDir = path.join(root, "resources", "installers");

function ensureDirs() {
  fs.mkdirSync(binDir, { recursive: true });
  fs.mkdirSync(installerDir, { recursive: true });
}

function copyRclone() {
  const command = process.platform === "win32" ? "where" : "which";
  const result = childProcess.spawnSync(command, ["rclone"], { encoding: "utf8" });
  const source = result.stdout.split(/\r?\n/).map((line) => line.trim()).find(Boolean);
  if (!source || !fs.existsSync(source)) {
    throw new Error("rclone was not found on PATH. Install rclone first, then rerun vendor:deps.");
  }

  const target = path.join(binDir, process.platform === "win32" ? "rclone.exe" : "rclone");
  fs.copyFileSync(source, target);
  console.log(`Copied ${source} -> ${target}`);
}

function fetchJson(url) {
  return new Promise((resolve, reject) => {
    https
      .get(url, { headers: { "User-Agent": "Rapsheet vendor script" } }, (response) => {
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
  });
}

function download(url, target) {
  return new Promise((resolve, reject) => {
    https
      .get(url, { headers: { "User-Agent": "Rapsheet vendor script" } }, (response) => {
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
  });
}

async function downloadWinFsp() {
  const release = await fetchJson("https://api.github.com/repos/winfsp/winfsp/releases/latest");
  const asset = release.assets.find((item) => /\.msi$/i.test(item.name));
  if (!asset) throw new Error("No WinFsp MSI asset found in the latest GitHub release.");

  const target = path.join(installerDir, "winfsp.msi");
  await download(asset.browser_download_url, target);
  console.log(`Downloaded ${asset.name} -> ${target}`);
}

async function main() {
  ensureDirs();
  copyRclone();
  await downloadWinFsp();
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
