const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const EVENTS = new Set(["runtime-start", "operation-start", "operation-finish", "command-finish", "mount-state", "renderer-failure", "renderer-loaded", "renderer-ready", "renderer-exit", "main-failure"]);
const STATES = new Set(["idle", "mounting", "mounted", "locking", "syncing", "sync-pending", "error"]);
const CODES = new Set(["none", "timeout", "rate-limit", "authorization", "network", "not-found", "winfsp", "busy", "invalid-key", "invalid-scope", "invalid-type", "syntax", "operation-failed", "renderer-error", "renderer-rejection", "csp-script", "csp-style", "csp-connect", "renderer-load", "renderer-crash"]);
const OPERATIONS = new Set([
  "google-oauth:get-status", "google-oauth:reconnect", "google-oauth:use-publisher", "google-oauth:use-custom",
  "profiles:list", "profiles:create", "profiles:select", "profiles:rename", "profiles:disconnect", "profiles:finish-onboarding",
  "setup:get-status", "setup:set-rapsheet-key", "setup:encrypt-storage", "setup:connect-google-drive", "setup:cancel-connect", "setup:prepare-google-drive", "setup:ensure-drive-folder", "setup:test-mount", "setup:install-usb-key", "setup:install-startup-shortcut", "setup:set-startup-enabled", "setup:complete", "setup:open-winfsp-download", "setup:reset-account",
  "rapsheet:unlock", "rapsheet:lock-session", "rapsheet:open-mounted-drive", "rapsheet:remove-usb-key", "rapsheet:set-session-duration", "rapsheet:set-storage-mode",
  ...["cat", "lsf", "lsjson", "mkdir", "copy", "copyto", "sync", "moveto", "backend", "listremotes", "obscure", "config", "version"].map((verb) => `rclone:${verb}`),
  ...["powershell.exe", "reg.exe", "taskkill.exe", "explorer.exe", "msiexec.exe"].map((command) => `system:${command}`),
]);

function failureCode(value) {
  if (value?.status === 124) return "timeout";
  if (value?.name === "ReferenceError") return "invalid-scope";
  if (value?.name === "TypeError") return "invalid-type";
  if (value?.name === "SyntaxError") return "syntax";
  const text = String(value?.message || value?.stderr || "").toLowerCase();
  if (/ratelimitexceeded|quota exceeded|quotaexceeded|resource_exhausted|rate_limit_exceeded|\b429\b/.test(text)) return "rate-limit";
  if (/timed out|timeout/.test(text)) return "timeout";
  if (/invalid_grant|oauth|authorization|access_denied|google.*sign-in/.test(text)) return "authorization";
  if (/dial tcp|network|no such host|connection reset|failed to connect/.test(text)) return "network";
  if (/winfsp|mount service/.test(text)) return "winfsp";
  if (/not found|enoent/.test(text)) return "not-found";
  if (/in progress|in use|occupied|locked by/.test(text)) return "busy";
  if (/invalid.*key|incorrect.*key|password/.test(text)) return "invalid-key";
  return "operation-failed";
}

function safeRecord(event, fields = {}) {
  if (!EVENTS.has(event)) return null;
  const record = { event };
  if (OPERATIONS.has(fields.operation)) record.operation = fields.operation;
  if (CODES.has(fields.code)) record.code = fields.code;
  if (STATES.has(fields.state)) record.state = fields.state;
  for (const key of ["elapsedMs", "status"]) {
    if (Number.isFinite(fields[key])) record[key] = Math.max(-1, Math.min(86400000, Math.round(fields[key])));
  }
  if (typeof fields.ok === "boolean") record.ok = fields.ok;
  if (/^[a-f0-9-]{36}$/.test(fields.runId || "")) record.runId = fields.runId;
  if (/^[a-f0-9]{8}-\d{1,9}$/.test(fields.id || "")) record.id = fields.id;
  if (/^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/.test(fields.at || "")) record.at = fields.at;
  return record;
}

function createDiagnostics({ directory, runtime = {}, maxBytes = 512 * 1024 }) {
  const runId = crypto.randomUUID();
  const logPath = path.join(directory, "events.jsonl");
  let sequence = 0;
  let writable = true;
  const runtimeInfo = {
    appVersion: /^\d+\.\d+\.\d+(?:-[a-z0-9.-]+)?$/i.test(runtime.appVersion || "") ? runtime.appVersion : "unknown",
    mode: runtime.packaged ? "installed" : "source-wrapper",
    arch: ["arm64", "x64", "ia32"].includes(runtime.arch) ? runtime.arch : "unknown",
    platform: ["win32", "darwin", "linux"].includes(runtime.platform) ? runtime.platform : "unknown",
    sourceFingerprint: /^[a-f0-9]{64}$/.test(runtime.sourceFingerprint || "") ? runtime.sourceFingerprint : "unknown",
  };

  function record(event, fields = {}) {
    const entry = safeRecord(event, fields);
    if (!entry) return "";
    const id = `${runId.slice(0, 8)}-${++sequence}`;
    Object.assign(entry, { at: new Date().toISOString(), runId, id });
    try {
      fs.mkdirSync(directory, { recursive: true });
      if (fs.existsSync(logPath) && fs.statSync(logPath).size >= maxBytes) {
        fs.rmSync(`${logPath}.1`, { force: true });
        fs.renameSync(logPath, `${logPath}.1`);
      }
      fs.appendFileSync(logPath, `${JSON.stringify(entry)}\n`, { mode: 0o600 });
      writable = true;
    } catch {
      writable = false;
    }
    return id;
  }

  function start(operation) {
    const startedAt = performance.now();
    record("operation-start", { operation });
    return (result, error) => record("operation-finish", {
      operation,
      elapsedMs: performance.now() - startedAt,
      ok: !error && result?.ok !== false,
      code: error || result?.ok === false ? failureCode(error || result) : "none",
    });
  }

  function report(snapshot = {}) {
    const events = [];
    for (const file of [`${logPath}.1`, logPath]) {
      try {
        if (fs.statSync(file).size > maxBytes + 4096) continue;
        for (const line of fs.readFileSync(file, "utf8").split("\n")) {
          try {
            const raw = JSON.parse(line);
            const safe = safeRecord(raw.event, raw);
            if (safe) events.push(safe);
          } catch {}
        }
      } catch {}
    }
    const state = {};
    for (const key of ["mounted", "mounting", "syncing", "pendingSync", "winFspInstalled", "setupComplete", "remoteConfigured", "usbDetected"]) {
      if (typeof snapshot[key] === "boolean") state[key] = snapshot[key];
    }
    if (STATES.has(snapshot.state)) state.state = snapshot.state;
    if (["local-copy", "cloud-vfs"].includes(snapshot.storageMode)) state.storageMode = snapshot.storageMode;
    if (Number.isInteger(snapshot.profileCount)) state.profileCount = Math.max(0, Math.min(1000, snapshot.profileCount));
    return { schemaVersion: 1, runtime: runtimeInfo, runId, writable, state, events: events.slice(-250) };
  }

  record("runtime-start");
  return { record, start, report, logPath };
}

module.exports = { createDiagnostics, failureCode, safeRecord };
