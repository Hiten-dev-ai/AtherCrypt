const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const net = require("node:net");
const { spawn } = require("node:child_process");
const { profileDirectory } = require("../electron/profiles.cjs");
const { CLOUD_VFS, vfsMountArgs } = require("../electron/mount-options.cjs");
const { assertVfsCacheClean } = require("../electron/vfs-cache.cjs");

const appData = process.env.APPDATA || path.join(os.homedir(), "AppData", "Roaming");
const legacy = path.join(appData, "Rapsheet", "state");
const state = fs.existsSync(legacy) ? legacy : path.join(appData, "AtherCrypt", "state");
const catalog = JSON.parse(fs.readFileSync(path.join(state, "profiles.json"), "utf8"));
const active = profileDirectory(state, catalog.activeId);
const device = JSON.parse(fs.readFileSync(path.join(active, "device.json"), "utf8"));
const privateConfig = fs.readFileSync(path.join(active, "rclone.conf"), "utf8");
assert.ok(privateConfig.includes(`${device.googleDrive.remote}:`), "Cloud crypt configuration is required for the live fixture.");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "athercrypt-cloud-test-"));
const config = path.join(temp, "rclone.conf");
fs.writeFileSync(config, privateConfig, { mode: 0o600 });
const cache = path.join(temp, "cache");
const rclone = path.resolve(__dirname, "../resources/bin", process.arch === "arm64" ? "win-arm64" : "win-x64", "rclone.exe");
const fixture = `athercrypt-test-${crypto.randomUUID()}`;
const remote = `${device.googleDrive.cryptRemote}:${fixture}`;
const drive = [..."ZYXWVUTS"].find((letter) => !fs.existsSync(`${letter}:\\`));
assert.ok(drive, "No free test drive letter.");
const user = crypto.randomBytes(8).toString("hex");
const password = crypto.randomBytes(24).toString("hex");
let proc;
let passed = false;

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function measure(label, action) {
  const start = performance.now();
  const result = await action();
  console.log(JSON.stringify({ operation: label, elapsedMs: Math.round(performance.now() - start) }));
  return result;
}
async function command(args) {
  return new Promise((resolve, reject) => {
    const child = spawn(rclone, ["--config", config, ...args, "--retries", "1", "--low-level-retries", "2", "--contimeout", "5s", "--timeout", "15s"], { windowsHide: true });
    const timer = setTimeout(() => child.kill(), 60000);
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => { stdout += chunk; });
    child.stderr.on("data", (chunk) => { stderr += chunk; });
    child.once("error", () => { clearTimeout(timer); reject(new Error("Cloud fixture command failed to start.")); });
    child.once("close", (code) => {
      clearTimeout(timer);
      if (code === 0) resolve(stdout);
      else {
        const reasons = ["rateLimitExceeded", "userRateLimitExceeded", "dailyLimitExceeded", "quotaExceeded", "storageQuotaExceeded", "RATE_LIMIT_EXCEEDED", "RESOURCE_EXHAUSTED", "insufficientPermissions", "invalid_grant"].filter((reason) => stderr.includes(reason));
        const quota = {};
        for (const key of ["quota_limit", "quota_limit_value", "quota_metric", "quota_unit"]) {
          const value = stderr.match(new RegExp(`"${key}"\\s*:\\s*"([a-zA-Z0-9_./ -]{1,120})"`))?.[1];
          if (value) quota[key] = value;
        }
        console.log(JSON.stringify({ failure: "cloud-command", httpStatus: stderr.match(/(?:Error |HTTP )(\d{3})/)?.[1], reasons,
          perMinute: /per minute/i.test(stderr), perUser: /per user/i.test(stderr), quota }));
        reject(new Error(/quota|ratelimit|429/i.test(stderr) ? "Cloud fixture hit a Google API quota limit." : "Cloud fixture command failed; no existing vault files were changed."));
      }
    });
  });
}
async function until(check, timeout, message) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (await check()) return;
    await wait(150);
  }
  throw new Error(message);
}
async function freePort() {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.listen(0, "127.0.0.1", () => { const port = server.address().port; server.close(() => resolve(port)); });
  });
}
async function rc(port, endpoint) {
  const response = await fetch(`http://127.0.0.1:${port}/${endpoint}`, {
    method: "POST", headers: { Authorization: `Basic ${Buffer.from(`${user}:${password}`).toString("base64")}` }, signal: AbortSignal.timeout(2000),
  });
  if (!response.ok) throw new Error("Mount control failed.");
  return response.json();
}

(async () => {
  await measure("fixture-create", () => command(["mkdir", remote]));
  const port = await freePort();
  await measure("mount", async () => {
    proc = spawn(rclone, ["--config", config, "--cache-dir", cache, "--log-file", path.join(temp, "mount.log"), "--log-level", "NOTICE",
      "--rc", "--rc-addr", `127.0.0.1:${port}`, "--rc-user", user, "--rc-pass", password,
      "mount", remote, `${drive}:`, "--volname", "ATHERCRYPT-TEST", ...vfsMountArgs(CLOUD_VFS)], { windowsHide: true, stdio: "ignore" });
    await until(() => fs.existsSync(`${drive}:\\`), 60000, "Cloud fixture mount did not appear.");
  });
  await measure("first-list", () => fs.promises.readdir(`${drive}:\\`));
  await measure("warm-list", () => fs.promises.readdir(`${drive}:\\`));
  await measure("mkdir", () => fs.promises.mkdir(`${drive}:\\folder`));
  await measure("write-64KiB", () => fs.promises.writeFile(`${drive}:\\folder\\proof.bin`, Buffer.alloc(65536, 42)));
  await measure("rename", () => fs.promises.rename(`${drive}:\\folder\\proof.bin`, `${drive}:\\folder\\renamed.bin`));
  await measure("cached-read", async () => {
    assert.equal((await fs.promises.readFile(`${drive}:\\folder\\renamed.bin`)).length, 65536);
  });
  await measure("upload-drain", () => until(async () => {
    const status = await rc(port, "vfs/stats");
    return status.diskCache && !status.diskCache.uploadsQueued && !status.diskCache.uploadsInProgress;
  }, 60000, "Cloud upload did not complete; cache was preserved."));
  await assertVfsCacheClean(cache);
  await measure("dismount", async () => {
    await Promise.race([rc(port, "core/quit").catch(() => {}), wait(200)]);
    await until(() => !fs.existsSync(`${drive}:\\`), 5000, "Test drive did not release.");
  });
  await measure("remote-read-proof", async () => {
    assert.equal((await command(["cat", `${remote}/folder/renamed.bin`])).length, 65536);
  });
  await command(["deletefile", `${remote}/folder/renamed.bin`]);
  await command(["rmdir", `${remote}/folder`]);
  await command(["rmdir", remote]);
  passed = true;
  console.log("Live cloud fixture passed; only its own temporary folder was removed.");
})().catch((error) => { console.error(error.message); process.exitCode = 1; }).finally(async () => {
  if (proc && proc.exitCode === null) { try { proc.kill(); } catch {} }
  fs.rmSync(config, { force: true });
  if (passed) fs.rmSync(temp, { recursive: true, force: true });
  else console.error(`Test cache preserved for recovery: ${temp}`);
});
