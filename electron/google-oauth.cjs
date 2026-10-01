const crypto = require("node:crypto");
const fs = require("node:fs");

function desktopClient(value) {
  const client = value?.installed;
  if (!client || value.web || typeof client.client_id !== "string" || !/^\d+(?:-[a-z0-9_-]+)?\.apps\.googleusercontent\.com$/i.test(client.client_id) ||
      typeof client.client_secret !== "string" || !/^[a-z0-9_-]{1,256}$/i.test(client.client_secret)) {
    throw new Error("Choose a Google Desktop app client JSON, not a Web or service-account credential.");
  }
  if (/^202264815644(?:[.-])/.test(client.client_id)) {
    throw new Error("The retired shared rclone client cannot be used as the AtherCrypt sign-in client.");
  }
  return { client_id: client.client_id, client_secret: client.client_secret };
}

function readDesktopClient(file) {
  if (!fs.existsSync(file)) return null;
  let stats;
  try { stats = fs.statSync(file); }
  catch { throw new Error("Google client JSON could not be read."); }
  if (!stats.isFile() || stats.size > 16384) throw new Error("Google client JSON is too large or is not a file.");
  let value;
  try { value = JSON.parse(fs.readFileSync(file, "utf8")); }
  catch { throw new Error("Google client JSON could not be read."); }
  return desktopClient(value);
}

function connectionStatus(section, publisher) {
  const connected = section?.type === "drive" && Boolean(section.token);
  let source = "unconfigured";
  if (connected) {
    source = !section.client_id || /^202264815644(?:[.-])/.test(section.client_id) ? "shared"
      : section.client_id === publisher?.client_id ? "athercrypt" : "custom";
  }
  return { connected, source, publisherConfigured: Boolean(publisher) };
}

// Authenticate and verify a separate file; never replace working credentials on failure.
async function replaceAuthorization({ configPath, prepare, authenticate, verify }) {
  const staged = `${configPath}.auth-${crypto.randomUUID()}`;
  try {
    fs.writeFileSync(staged, fs.existsSync(configPath) ? fs.readFileSync(configPath) : "", { mode: 0o600, flag: "wx" });
    prepare(staged);
    const result = await authenticate(staged);
    if (!result.ok) return result;
    await verify(staged);
    fs.renameSync(staged, configPath);
    return { ok: true, message: "Google Drive sign-in updated." };
  } finally {
    fs.rmSync(staged, { force: true });
  }
}

module.exports = { desktopClient, readDesktopClient, connectionStatus, replaceAuthorization };
