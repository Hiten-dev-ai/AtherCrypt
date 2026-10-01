const assert = require("node:assert/strict");
const test = require("node:test");
const { LOCAL_COPY, CLOUD_VFS, storageMode, sessionStorageMode, vfsMountArgs } = require("../electron/mount-options.cjs");

test("legacy config and recovery records keep their original local backend", () => {
  assert.equal(storageMode({}), LOCAL_COPY);
  assert.equal(sessionStorageMode({}), LOCAL_COPY);
  assert.equal(storageMode({ mount: { storageMode: CLOUD_VFS } }), CLOUD_VFS);
  assert.throws(() => sessionStorageMode({ storageMode: "unknown" }), /preserved/);
});

test("both modes preserve full VFS caching and fixed-drive behavior", () => {
  for (const mode of [LOCAL_COPY, CLOUD_VFS]) {
    const args = vfsMountArgs(mode);
    const option = (name) => args[args.indexOf(name) + 1];
    assert.equal(option("--vfs-cache-mode"), "full");
    assert.equal(option("--vfs-write-back"), mode === CLOUD_VFS ? "2s" : "0s");
    assert.equal(option("--poll-interval"), "1m");
    assert.equal(args.includes("--network-mode"), false);
    assert.equal(option("--attr-timeout"), mode === CLOUD_VFS ? "5s" : "1h");
    if (mode === CLOUD_VFS) {
      assert.equal(option("--low-level-retries"), "2");
      assert.equal(option("--tpslimit"), "4");
    }
  }
});
