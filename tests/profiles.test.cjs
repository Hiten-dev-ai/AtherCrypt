const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const {
  LEGACY_PROFILE_ID,
  profileDirectory,
  loadCatalog,
  addProfile,
  selectProfile,
  renameProfile,
  profileForUsbPayload,
} = require("../electron/profiles.cjs");

function withState(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "athercrypt-profiles-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}

test("legacy state is left in place when the profile catalog is created", (t) => {
  const root = withState(t);
  const legacy = path.join(root, "device.json");
  fs.writeFileSync(legacy, "existing-state");
  const catalog = loadCatalog(root);
  assert.equal(catalog.activeId, LEGACY_PROFILE_ID);
  assert.equal(profileDirectory(root, LEGACY_PROFILE_ID), root);
  assert.equal(fs.readFileSync(legacy, "utf8"), "existing-state");
  assert.deepEqual(loadCatalog(root), catalog);
});

test("additional profiles have isolated directories and stable selection", (t) => {
  const root = withState(t);
  const original = loadCatalog(root);
  const added = addProfile(root, original, "Personal Drive");
  const id = added.activeId;
  assert.notEqual(profileDirectory(root, id), root);
  assert.ok(fs.statSync(profileDirectory(root, id)).isDirectory());
  assert.equal(selectProfile(root, added, LEGACY_PROFILE_ID).activeId, LEGACY_PROFILE_ID);
  assert.equal(loadCatalog(root).activeId, LEGACY_PROFILE_ID);
  assert.equal(renameProfile(root, loadCatalog(root), id, "Work Drive").profiles[1].name, "Work Drive");
  assert.throws(() => addProfile(root, loadCatalog(root), "work drive"));
});

test("USB key payloads resolve only to their registered profile", (t) => {
  const root = withState(t);
  const catalog = addProfile(root, loadCatalog(root), "Second Drive");
  const fingerprint = "a".repeat(64);
  const fingerprints = (id) => id === catalog.activeId ? fingerprint : "b".repeat(64);
  assert.equal(profileForUsbPayload(catalog, {}), null);
  assert.equal(profileForUsbPayload(catalog, { vaultId: fingerprint }, fingerprints), catalog.activeId);
  assert.equal(profileForUsbPayload(catalog, { profileId: catalog.activeId }, fingerprints), catalog.activeId);
  assert.equal(profileForUsbPayload(catalog, { profileId: "missing" }, fingerprints), null);
  assert.equal(profileForUsbPayload(catalog, { vaultId: "invalid" }, fingerprints), null);
  assert.equal(profileForUsbPayload(catalog, { vaultId: fingerprint }, () => fingerprint), null);
});

test("existing completed setup skips first-run Drive choice", (t) => {
  const root = withState(t);
  fs.writeFileSync(path.join(root, "device.json"), JSON.stringify({ setupCompletedAt: "2026-01-01" }));
  assert.equal(loadCatalog(root).onboardingComplete, true);
});

test("invalid catalog and profile ids fail without replacing data", (t) => {
  const root = withState(t);
  assert.throws(() => profileDirectory(root, "../escape"));
  const catalog = loadCatalog(root);
  const target = path.join(root, "profiles.json");
  fs.writeFileSync(target, "not-json");
  assert.throws(() => loadCatalog(root), /unreadable/);
  assert.equal(fs.readFileSync(target, "utf8"), "not-json");
  assert.equal(catalog.activeId, LEGACY_PROFILE_ID);
});
