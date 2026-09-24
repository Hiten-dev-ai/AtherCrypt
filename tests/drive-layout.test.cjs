const assert = require("node:assert/strict");
const test = require("node:test");
const { planRootRename, rebaseLegacyFolder } = require("../electron/drive-layout.cjs");

test("recognized legacy vault is renamed only when the target is absent", () => {
  assert.deepEqual(planRootRename("Rapsheet/rapsheet-encrypted", ["Rapsheet"], true), { move: true });
  assert.deepEqual(planRootRename("Rapsheet/rapsheet-encrypted", ["AtherCrypt"], true), { move: false });
  assert.equal(rebaseLegacyFolder("Rapsheet/rapsheet-encrypted"), "AtherCrypt/rapsheet-encrypted");
  assert.equal(rebaseLegacyFolder("Rapsheet/rapsheet"), "AtherCrypt/rapsheet");
});

test("unknown or conflicting Drive folders are never merged or renamed", () => {
  assert.equal(planRootRename("AtherCrypt/rapsheet-encrypted", ["Rapsheet"], true), null);
  assert.equal(planRootRename("Rapsheet/rapsheet-encrypted", ["Rapsheet"], false), null);
  assert.equal(planRootRename("rapsheet-encrypted", ["Rapsheet"], true), null);
  assert.throws(() => planRootRename("Rapsheet/rapsheet-encrypted", ["Rapsheet", "AtherCrypt"], true), /Both/);
  assert.throws(() => planRootRename("Rapsheet/rapsheet-encrypted", ["Rapsheet", "athercrypt"], true), /differently cased/);
  assert.throws(() => planRootRename("Rapsheet/rapsheet-encrypted", [], true), /missing/);
  assert.equal(rebaseLegacyFolder("rapsheet-encrypted"), "rapsheet-encrypted");
});
