const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { _electron } = require(process.env.ATHERCRYPT_PLAYWRIGHT_ROOT
  ? path.join(process.env.ATHERCRYPT_PLAYWRIGHT_ROOT, "playwright") : "playwright");

const root = path.resolve(__dirname, "..");
const fixture = fs.mkdtempSync(path.join(os.tmpdir(), "athercrypt-startup-"));
const appData = path.join(fixture, "app-data");
fs.mkdirSync(appData);
const entry = path.join(fixture, "main.cjs");
fs.writeFileSync(entry, `
  const { app, BrowserWindow } = require("electron");
  app.setPath("appData", ${JSON.stringify(appData)});
  app.setPath("userData", ${JSON.stringify(path.join(appData, "AtherCrypt"))});
  globalThis.__startupProbe = { beforeLoad: null };
  const load = BrowserWindow.prototype.loadFile;
  BrowserWindow.prototype.loadFile = async function(...args) {
    await new Promise(resolve => setTimeout(resolve, 750));
    globalThis.__startupProbe.beforeLoad = this.isVisible();
    return load.apply(this, args);
  };
  require(${JSON.stringify(path.join(root, "electron/main.cjs"))});
`);

async function run(hidden) {
  const app = await _electron.launch({ executablePath: path.join(root, "node_modules/electron/dist/electron.exe"),
    args: [entry, "--local-renderer", ...(hidden ? ["--hidden"] : [])], timeout: 30000 });
  try {
    const userData = await app.evaluate(({ app }) => app.getPath("userData"));
    assert.ok(path.resolve(userData).startsWith(path.resolve(fixture) + path.sep), "Fixture must not use real app data");
    const page = await app.firstWindow();
    const errors = [];
    page.on("pageerror", error => errors.push(error.name));
    await page.getByRole("button", { name: "CONNECT GOOGLE DRIVE", exact: true }).waitFor();
    const graphics = await app.evaluate(async ({ app }) => {
      await app.getGPUInfo("basic");
      return { accelerated: app.isHardwareAccelerationEnabled(), compositing: app.getGPUFeatureStatus().gpu_compositing };
    });
    console.log(`Graphics: ${JSON.stringify(graphics)}`);
    if (process.platform === "win32") {
      assert.equal(graphics.accelerated, false, "Windows UI still depends on hardware acceleration");
      assert.equal(graphics.compositing, "disabled_software", "Windows compositor did not select software rendering");
    }
    assert.equal(await app.evaluate(() => globalThis.__startupProbe.beforeLoad), false, "Window showed the delayed blank document");
    assert.equal(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isVisible()), !hidden);
    if (hidden) {
      await app.evaluate(({ app }) => app.emit("second-instance", {}, ["AtherCrypt.exe", "--hidden"]));
      assert.equal(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isVisible()), false);
      await app.evaluate(({ app }) => app.emit("second-instance", {}, ["AtherCrypt.exe"]));
    }
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await page.locator("#session-limit").fill("47");
    for (let cycle = 0; cycle < 8; cycle++) {
      await page.getByRole("button", { name: "Close", exact: true }).click();
      assert.equal(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isVisible()), false);
      await app.evaluate(({ app }) => app.emit("second-instance", {}, ["AtherCrypt.exe"]));
      assert.equal(await page.locator("#session-limit").inputValue(), "47", "Reopen reset renderer state");
      const painted = await app.evaluate(async ({ BrowserWindow }) => {
        const image = await BrowserWindow.getAllWindows()[0].webContents.capturePage();
        const pixels = image.toBitmap();
        let green = 0;
        for (let i = 0; i < pixels.length; i += 16) if (pixels[i + 1] > 100 && pixels[i + 1] > pixels[i] * 1.5) green++;
        return !image.isEmpty() && green > 500;
      });
      assert.equal(painted, true, `Cycle ${cycle} produced a blank frame`);
    }
    assert.deepEqual(errors, []);
    console.log(`${hidden ? "Hidden" : "Manual"} startup: delayed document stayed hidden; 8 reopen frames painted without resetting UI.`);
  } finally { await app.close(); }
}

(async () => { await run(false); await run(true); })()
  .catch(error => { console.error(error); process.exitCode = 1; })
  .finally(() => fs.rmSync(fixture, { recursive: true, force: true }));
