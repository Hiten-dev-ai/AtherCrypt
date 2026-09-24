const ROOT_FOLDER = "AtherCrypt";
const LEGACY_ROOT_FOLDER = "Rapsheet";

function isLegacyRootPath(folder) {
  return String(folder || "").replace(/\\/g, "/").startsWith(`${LEGACY_ROOT_FOLDER}/`);
}

function planRootRename(encryptedFolder, rootFolders, hasKey) {
  if (!hasKey || !isLegacyRootPath(encryptedFolder)) return null;

  const legacyExists = rootFolders.includes(LEGACY_ROOT_FOLDER);
  const currentExists = rootFolders.includes(ROOT_FOLDER);
  if (rootFolders.some((folder) => folder.toLowerCase() === ROOT_FOLDER.toLowerCase() && !currentExists)) {
    throw new Error("A differently cased AtherCrypt folder already exists. No Drive data was moved.");
  }
  if (legacyExists && currentExists) {
    throw new Error("Both Rapsheet and AtherCrypt folders exist. Resolve the conflict in Google Drive before continuing; no data was merged.");
  }
  if (!legacyExists && !currentExists) {
    throw new Error("The existing Rapsheet Drive folder is missing. No new folder was created.");
  }
  return { move: legacyExists };
}

function rebaseLegacyFolder(folder) {
  const normalized = String(folder || "").replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
  return isLegacyRootPath(normalized)
    ? `${ROOT_FOLDER}${normalized.slice(LEGACY_ROOT_FOLDER.length)}`
    : normalized;
}

module.exports = { ROOT_FOLDER, LEGACY_ROOT_FOLDER, isLegacyRootPath, planRootRename, rebaseLegacyFolder };
