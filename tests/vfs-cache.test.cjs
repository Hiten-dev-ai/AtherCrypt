const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { assertVfsCacheClean } = require("../electron/vfs-cache.cjs");

test("clean or missing VFS metadata permits lock without reading cached file contents", async (t) => {
  const cache = fs.mkdtempSync(path.join(os.tmpdir(), "athercrypt-cache-test-"));
  t.after(() => fs.rmSync(cache, { recursive: true, force: true }));
  await assertVfsCacheClean(cache);
  fs.mkdirSync(path.join(cache, "vfsMeta", "fixture"), { recursive: true });
  fs.writeFileSync(path.join(cache, "vfsMeta", "fixture", "file"), JSON.stringify({ Dirty: false }));
  await assertVfsCacheClean(cache);
});

test("dirty, damaged or unknown VFS metadata blocks lock and remains untouched", async (t) => {
  const cache = fs.mkdtempSync(path.join(os.tmpdir(), "athercrypt-cache-test-"));
  t.after(() => fs.rmSync(cache, { recursive: true, force: true }));
  fs.mkdirSync(path.join(cache, "vfsMeta"));
  const file = path.join(cache, "vfsMeta", "file");
  for (const content of ['{"Dirty":true}', "damaged fixture", "{}"] ) {
    fs.writeFileSync(file, content);
    await assert.rejects(assertVfsCacheClean(cache), /preserved/);
    assert.equal(fs.readFileSync(file, "utf8"), content);
  }
});
