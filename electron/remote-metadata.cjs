function safeMetadataFolder(folder, fallback) {
  if (folder == null || folder === "") return fallback;
  if (typeof folder !== "string" || folder.length > 240 || /[\x00-\x1f:]/.test(folder)) {
    throw new Error("Drive setup metadata contains an unsafe folder path.");
  }
  const normalized = folder.replace(/\\/g, "/").replace(/^\/+/, "").replace(/\/+$/, "");
  if (!normalized || normalized.split("/").some((part) => !part || part === "." || part === "..")) {
    throw new Error("Drive setup metadata contains an unsafe folder path.");
  }
  return normalized.toLowerCase() === "rapsheet" ? fallback : normalized;
}

function safeCryptRemoteName(name, fallback) {
  if (name == null || name === "") return fallback;
  if (typeof name !== "string" || !/^[a-z0-9][a-z0-9_-]{0,63}$/i.test(name) || name.toLowerCase() === "rapsheet_drive") {
    throw new Error("Drive setup metadata contains an unsafe crypt remote name.");
  }
  return name;
}

function isMissingDrivePathResult(result) {
  return (result?.status === 3 || result?.status === 4) &&
    /\b(?:directory|file|object) not found\b/i.test(result.stderr || "");
}

module.exports = { safeMetadataFolder, safeCryptRemoteName, isMissingDrivePathResult };
