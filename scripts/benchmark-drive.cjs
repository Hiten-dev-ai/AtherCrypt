const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { profileDirectory } = require("../electron/profiles.cjs");

const appData = process.env.APPDATA || path.join(os.homedir(), "AppData", "Roaming");
const legacy = path.join(appData, "Rapsheet", "state");
const state = fs.existsSync(legacy) ? legacy : path.join(appData, "AtherCrypt", "state");
const catalog = JSON.parse(fs.readFileSync(path.join(state, "profiles.json"), "utf8"));
const active = profileDirectory(state, catalog.activeId);
const config = JSON.parse(fs.readFileSync(path.join(active, "device.json"), "utf8"));
const rcloneConfig = path.join(active, "rclone.conf");
const rclone = path.resolve(__dirname, "../resources/bin", process.arch === "arm64" ? "win-arm64" : "win-x64", "rclone.exe");
const drive = `${config.googleDrive.remote}:${config.googleDrive.encryptedFolder}`;
const crypt = `${config.googleDrive.cryptRemote}:`;

async function probe(label, remote, flags = []) {
  const started = performance.now();
  const result = await new Promise((resolve) => {
    const child = spawn(rclone, ["--config", rcloneConfig, "lsjson", remote, "--max-depth", "1",
      "--retries", "1", "--low-level-retries", "1", "--contimeout", "10s", "--timeout", "30s", ...flags],
    { windowsHide: true });
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => child.kill(), 65000);
    child.stdout.on("data", (chunk) => { if (stdout.length < 4 * 1024 * 1024) stdout += chunk; });
    child.stderr.on("data", (chunk) => { if (stderr.length < 16384) stderr += chunk; });
    child.once("error", () => { clearTimeout(timer); resolve({ status: "spawn-failed" }); });
    child.once("close", (code) => {
      clearTimeout(timer);
      let entries;
      try { entries = JSON.parse(stdout).length; } catch {}
      const reasons = ["rateLimitExceeded", "userRateLimitExceeded", "dailyLimitExceeded", "quotaExceeded", "storageQuotaExceeded", "RATE_LIMIT_EXCEEDED", "RESOURCE_EXHAUSTED", "invalid_grant", "accessNotConfigured"].filter((reason) => stderr.includes(reason));
      resolve({ status: code, entries, timeout: /timeout|timed out/i.test(stderr), rateLimited: /429|rateLimit|quota/i.test(stderr), reasons });
    });
  });
  console.log(JSON.stringify({ label, elapsedMs: Math.round(performance.now() - started), ...result }));
}

(async () => {
  await probe("drive-ciphertext", drive);
  await probe("crypt-default", crypt);
  if (process.argv.includes("--transport")) {
    await probe("crypt-ipv4", crypt, ["--bind", "0.0.0.0"]);
    await probe("crypt-http2", crypt, ["--drive-disable-http2=false"]);
  }
})().catch(() => { console.error("Read-only benchmark could not load the active Drive configuration."); process.exitCode = 1; });
