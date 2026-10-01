const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { LOCAL_COPY, CLOUD_VFS, vfsMountArgs } = require("../electron/mount-options.cjs");
const { assertVfsCacheClean } = require("../electron/vfs-cache.cjs");

const root = path.resolve(__dirname, "..");
const arch = process.arch === "arm64" ? "win-arm64" : "win-x64";
const rclone = path.join(root, "resources", "bin", arch, "rclone.exe");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "athercrypt-mount-test-"));
const source = path.join(temp, "source");
const cache = path.join(temp, "cache");
const config = path.join(temp, "rclone.conf");
const log = path.join(temp, "mount.log");
const drive = [..."ZYXWVUTS"].find((letter) => !fs.existsSync(`${letter}:\\`));
const user = crypto.randomBytes(8).toString("hex");
const password = crypto.randomBytes(24).toString("hex");
let proc = null;
let passed = false;

function wait(ms) { return new Promise((resolve) => setTimeout(resolve, ms)); }

async function command(args) {
  return new Promise((resolve, reject) => {
    const child = spawn(rclone, ["--config", config, ...args], { windowsHide: true });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => { stdout += chunk; });
    child.stderr.on("data", (chunk) => { stderr += chunk; });
    child.once("error", reject);
    child.once("close", (code) => code === 0 ? resolve(stdout) : reject(new Error(stderr)));
  });
}

async function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const port = server.address().port;
      server.close((error) => error ? reject(error) : resolve(port));
    });
  });
}

async function rc(port, endpoint, body = {}) {
  const response = await fetch(`http://127.0.0.1:${port}/${endpoint}`, {
    method: "POST",
    headers: {
      Authorization: `Basic ${Buffer.from(`${user}:${password}`).toString("base64")}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(2000),
  });
  if (!response.ok) throw new Error(`${endpoint}: HTTP ${response.status} ${(await response.text()).slice(0, 300)}`);
  return response.json();
}

async function until(check, timeoutMs, message) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await check()) return;
    await wait(100);
  }
  throw new Error(message);
}

async function main() {
  assert.ok(fs.existsSync(rclone), `Missing ${rclone}`);
  assert.ok(drive, "No free drive letter for isolated mount test.");
  fs.mkdirSync(source);
  fs.mkdirSync(cache);
  fs.writeFileSync(config, "");
  await command(["config", "create", "fixture", "crypt", "remote", source, "password", "test-fixture-password", "password2", "test-fixture-salt", "--obscure", "--non-interactive", "--no-output"]);
  await command(["config", "update", "fixture", "remote", source, "password", "test-fixture-password", "password2", "test-fixture-salt", "--obscure", "--non-interactive", "--no-output"]);
  const fixtureConfig = fs.readFileSync(config, "utf8");
  assert.ok(fixtureConfig.includes("type = crypt"));
  assert.ok(!fixtureConfig.includes("test-fixture-password"), "Crypt update wrote a plaintext password.");

  for (const mode of [LOCAL_COPY, CLOUD_VFS]) {
  const port = await freePort();
  const mountStartedAt = Date.now();
  proc = spawn(rclone, [
    "--config", config, "--cache-dir", path.join(cache, mode), "--log-file", log, "--log-level", "NOTICE",
    "--rc", "--rc-addr", `127.0.0.1:${port}`, "--rc-user", user, "--rc-pass", password,
    "mount", "fixture:", `${drive}:`, "--volname", "ATHERCRYPT-TEST",
    ...vfsMountArgs(mode),
  ], { windowsHide: true, stdio: "ignore" });

  await until(async () => fs.existsSync(`${drive}:\\`), 15000, "Local test drive did not mount.");
  await until(async () => {
    try { await rc(port, "core/pid"); return true; } catch { return false; }
  }, 5000, "Mount control did not respond.");
  const mountMs = Date.now() - mountStartedAt;
  const unauthenticated = await fetch(`http://127.0.0.1:${port}/core/pid`, {
    method: "POST",
    signal: AbortSignal.timeout(2000),
  });
  assert.equal(unauthenticated.status, 401, "Mount control accepted an unauthenticated request.");

  const handle = fs.openSync(`${drive}:\\open-file.txt`, "w");
  try {
    fs.writeSync(handle, "open writer fixture");
    await assert.rejects(assertVfsCacheClean(path.join(cache, mode)), /unsaved/);
  } finally {
    fs.closeSync(handle);
  }

  const proof = `local VFS proof ${mode}`;
  fs.writeFileSync(`${drive}:\\proof.txt`, proof);
  assert.equal(fs.readFileSync(`${drive}:\\proof.txt`, "utf8"), proof);
  fs.renameSync(`${drive}:\\proof.txt`, `${drive}:\\renamed.txt`);
  fs.writeFileSync(`${drive}:\\delete-me.txt`, "temporary fixture");
  fs.unlinkSync(`${drive}:\\delete-me.txt`);
  await until(async () => {
    const status = await rc(port, "vfs/stats");
    return status.diskCache && !status.diskCache.uploadsQueued && !status.diskCache.uploadsInProgress;
  }, 15000, "VFS write-back did not settle.");
  await assertVfsCacheClean(path.join(cache, mode));
  const dismountStartedAt = Date.now();
  await Promise.race([rc(port, "core/quit").catch(() => {}), wait(200)]);
  await until(async () => !fs.existsSync(`${drive}:\\`), 5000, "Local test drive did not unmount.");
  const dismountMs = Date.now() - dismountStartedAt;
  await assertVfsCacheClean(path.join(cache, mode));
  assert.equal(await command(["cat", "fixture:renamed.txt"]), proof);
  assert.equal(fs.existsSync(path.join(source, "renamed.txt")), false);
  const entries = JSON.parse(await command(["lsjson", "fixture:"]));
  assert.deepEqual(entries.map((entry) => entry.Name).sort(), ["open-file.txt", "renamed.txt"]);
  assert.equal(await command(["cat", "fixture:open-file.txt"]), "open writer fixture");
  await command(["deletefile", "fixture:renamed.txt"]);
  await command(["deletefile", "fixture:open-file.txt"]);
  console.log(`${mode} encrypted VFS read/write/rename/delete/unmount passed on ${drive}: (mount ${mountMs}ms, dismount ${dismountMs}ms)`);
  }
  passed = true;
}

main().catch((error) => {
  console.error(error.message);
  if (fs.existsSync(log)) console.error(fs.readFileSync(log, "utf8").slice(-2000));
  process.exitCode = 1;
}).finally(async () => {
  if (proc && proc.exitCode === null) {
    try { proc.kill(); } catch {}
  }
  if (passed) {
    const relative = path.relative(os.tmpdir(), temp);
    if (relative && !relative.startsWith("..") && !path.isAbsolute(relative)) {
      fs.rmSync(temp, { recursive: true, force: true });
    }
  } else {
    console.error(`Test files kept for inspection: ${temp}`);
  }
});
