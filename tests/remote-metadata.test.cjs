const assert = require("node:assert/strict");
const test = require("node:test");
const { safeMetadataFolder, safeCryptRemoteName, isMissingDrivePathResult } = require("../electron/remote-metadata.cjs");

test("remote metadata accepts canonical and legacy folder paths", () => {
  assert.equal(safeMetadataFolder("AtherCrypt/rapsheet-encrypted", "fallback"), "AtherCrypt/rapsheet-encrypted");
  assert.equal(safeMetadataFolder("Rapsheet/rapsheet-encrypted", "fallback"), "Rapsheet/rapsheet-encrypted");
  assert.equal(safeMetadataFolder("rapsheet-encrypted", "fallback"), "rapsheet-encrypted");
  assert.equal(safeMetadataFolder("Rapsheet", "fallback"), "fallback");
  assert.equal(safeMetadataFolder("", "fallback"), "fallback");
});

test("remote metadata rejects traversal and control characters", () => {
  for (const value of ["../other", "Rapsheet/../other", "Rapsheet//other", "other:secret", "other\nremote", 10]) {
    assert.throws(() => safeMetadataFolder(value, "fallback"), /unsafe folder/);
  }
});

test("crypt remote names cannot inject or replace the Google Drive section", () => {
  assert.equal(safeCryptRemoteName("rapsheet_secure", "fallback"), "rapsheet_secure");
  assert.equal(safeCryptRemoteName("", "fallback"), "fallback");
  for (const value of ["rapsheet_drive", "foo\n[bad]", "foo:bar", "with space", "../foo"]) {
    assert.throws(() => safeCryptRemoteName(value, "fallback"), /unsafe crypt remote/);
  }
});

test("only missing Drive paths count as absent setup metadata", () => {
  assert.equal(isMissingDrivePathResult({ status: 3, stderr: "Failed to cat: directory not found" }), true);
  assert.equal(isMissingDrivePathResult({ status: 4, stderr: "Failed to cat: object not found" }), true);
  assert.equal(isMissingDrivePathResult({ status: 124, stderr: "rclone timed out." }), false);
  assert.equal(isMissingDrivePathResult({ status: 1, stderr: "Google Drive access denied" }), false);
  assert.equal(isMissingDrivePathResult({ status: 3, stderr: "Google Drive access denied" }), false);
});
