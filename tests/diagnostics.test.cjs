const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createDiagnostics, failureCode } = require("../electron/diagnostics.cjs");

function logger(t, options = {}) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "athercrypt-diagnostics-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  return createDiagnostics({ directory, ...options });
}

test("diagnostics exclude secrets, arbitrary messages, paths, and unknown fields", (t) => {
  const diagnostics = logger(t, { runtime: { appVersion: "0.1.1", arch: "arm64", sourceFingerprint: "secret" } });
  diagnostics.record("command-finish", {
    operation: "rclone:cat", status: 124, code: "timeout", elapsedMs: 1000,
    password: "fixture-secret", token: "fixture-token", stderr: "fixture-secret", message: "private-email@example.test", path: "C:/private-file",
  });
  diagnostics.record("renderer-failure", { operation: "fixture-secret", code: "fixture-secret" });
  const report = JSON.stringify(diagnostics.report({ password: "fixture-secret", pendingSync: true }));
  assert.doesNotMatch(report, /fixture-secret|fixture-token|private-email|private-file/);
  assert.match(report, /timeout/);
  assert.match(report, /pendingSync/);
  assert.equal(diagnostics.report().runtime.mode, "source-wrapper");
});

test("reports identify storage mode using only the two known values", (t) => {
  const diagnostics = logger(t);
  assert.equal(diagnostics.report({ storageMode: "cloud-vfs" }).state.storageMode, "cloud-vfs");
  assert.equal(diagnostics.report({ storageMode: "local-copy" }).state.storageMode, "local-copy");
  assert.equal(diagnostics.report({ storageMode: "fixture-secret" }).state.storageMode, undefined);
});

test("Drive quota failures have a distinct diagnostic category", () => {
  assert.equal(failureCode({ stderr: 'googleapi: Error 403: Quota exceeded, rateLimitExceeded' }), "rate-limit");
  assert.equal(failureCode({ stderr: 'HTTP 429' }), "rate-limit");
});

test("OAuth support reports sign-in failures and timeouts without credential text", () => {
  assert.equal(failureCode({ message: "Google Drive sign-in failed. Existing connection was kept." }), "authorization");
  assert.equal(failureCode({ message: "Google Drive sign-in timed out. Existing connection was kept." }), "timeout");
});

test("operation failure reports a reference id and category without the error text", (t) => {
  const diagnostics = logger(t);
  const finish = diagnostics.start("rapsheet:unlock");
  const error = new ReferenceError("private vault detail");
  const id = finish(null, error);
  assert.match(id, /^[a-f0-9]{8}-\d+$/);
  const event = diagnostics.report().events.at(-1);
  assert.equal(event.code, "invalid-scope");
  assert.equal(event.ok, false);
  assert.doesNotMatch(JSON.stringify(event), /private vault detail/);
});

test("diagnostic rotation bounds storage and report event count", (t) => {
  const diagnostics = logger(t, { maxBytes: 4096 });
  for (let index = 0; index < 300; index++) diagnostics.record("mount-state", { state: "mounting" });
  assert.ok(fs.statSync(diagnostics.logPath).size < 4500);
  assert.ok(fs.statSync(`${diagnostics.logPath}.1`).size < 4500);
  assert.ok(diagnostics.report().events.length <= 250);
});

test("unwritable diagnostic storage does not crash the app", (t) => {
  const diagnostics = logger(t);
  const directory = path.dirname(diagnostics.logPath);
  fs.rmSync(directory, { recursive: true, force: true });
  fs.writeFileSync(directory, "fixture");
  assert.doesNotThrow(() => diagnostics.record("mount-state", { state: "idle" }));
  assert.equal(diagnostics.report().writable, false);
});

test("transport, auth, mount, and coding failures have distinct codes", () => {
  assert.equal(failureCode({ status: 124, stderr: "a notice" }), "timeout");
  assert.equal(failureCode(new ReferenceError("fixture")), "invalid-scope");
  assert.equal(failureCode(new TypeError("fixture")), "invalid-type");
  assert.equal(failureCode({ message: "invalid_grant" }), "authorization");
  assert.equal(failureCode({ message: "WinFsp missing" }), "winfsp");
  assert.equal(failureCode({ message: "network connection error" }), "network");
});
