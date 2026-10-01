const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const LEGACY_PROFILE_ID = "legacy";
const PROFILE_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function validProfileId(id) {
  return id === LEGACY_PROFILE_ID || (typeof id === "string" && PROFILE_ID_PATTERN.test(id));
}

function profileDirectory(stateRoot, id) {
  if (!validProfileId(id)) throw new Error("Invalid Drive profile id.");
  return id === LEGACY_PROFILE_ID ? stateRoot : path.join(stateRoot, "profiles", id);
}

function validateCatalog(value) {
  if (value?.version !== 1 || !Array.isArray(value.profiles) || !value.profiles.length) {
    throw new Error("Drive profile catalog is invalid. Existing data was not changed.");
  }
  const ids = new Set();
  const names = new Set();
  for (const profile of value.profiles) {
    const name = profile?.name;
    if (!validProfileId(profile?.id) || typeof name !== "string" || !name.trim() || name.length > 40 || /[\x00-\x1f]/.test(name)) {
      throw new Error("Drive profile catalog contains an invalid profile. Existing data was not changed.");
    }
    if (ids.has(profile.id) || names.has(name.trim().toLowerCase())) {
      throw new Error("Drive profile catalog contains duplicate profiles. Existing data was not changed.");
    }
    ids.add(profile.id);
    names.add(name.trim().toLowerCase());
  }
  if (!ids.has(value.activeId)) {
    throw new Error("Drive profile catalog has no valid active profile. Existing data was not changed.");
  }
  return value;
}

function writeCatalog(stateRoot, catalog) {
  validateCatalog(catalog);
  fs.mkdirSync(stateRoot, { recursive: true });
  const target = path.join(stateRoot, "profiles.json");
  const temporary = `${target}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
  try {
    fs.writeFileSync(temporary, JSON.stringify(catalog, null, 2), { mode: 0o600 });
    fs.renameSync(temporary, target);
  } finally {
    try { fs.rmSync(temporary, { force: true }); } catch {}
  }
  return catalog;
}

function loadCatalog(stateRoot) {
  const target = path.join(stateRoot, "profiles.json");
  if (!fs.existsSync(target)) {
    let previousSetupComplete = false;
    try {
      previousSetupComplete = Boolean(JSON.parse(fs.readFileSync(path.join(stateRoot, "device.json"), "utf8")).setupCompletedAt);
    } catch {}
    return writeCatalog(stateRoot, {
      version: 1,
      activeId: LEGACY_PROFILE_ID,
      onboardingComplete: previousSetupComplete,
      profiles: [{ id: LEGACY_PROFILE_ID, name: "Drive 1" }],
    });
  }
  try {
    return validateCatalog(JSON.parse(fs.readFileSync(target, "utf8")));
  } catch (error) {
    throw new Error(error instanceof SyntaxError ? "Drive profile catalog is unreadable. Existing data was not changed." : error.message);
  }
}

function normalizedName(name) {
  if (typeof name !== "string") throw new Error("Enter a Drive name.");
  const result = name.trim();
  if (!result || result.length > 40 || /[\x00-\x1f]/.test(result)) {
    throw new Error("Drive name must be 1-40 characters without control characters.");
  }
  return result;
}

function addProfile(stateRoot, catalog, name) {
  const nextName = normalizedName(name);
  if (catalog.profiles.some((profile) => profile.name.toLowerCase() === nextName.toLowerCase())) {
    throw new Error("A Drive with this name already exists.");
  }
  const id = crypto.randomUUID();
  fs.mkdirSync(profileDirectory(stateRoot, id), { recursive: true });
  return writeCatalog(stateRoot, {
    ...catalog,
    activeId: id,
    previousActiveId: catalog.activeId,
    profiles: [...catalog.profiles, { id, name: nextName }],
  });
}

function selectProfile(stateRoot, catalog, id) {
  if (!catalog.profiles.some((profile) => profile.id === id)) throw new Error("Drive profile not found.");
  if (catalog.activeId === id) return catalog;
  return writeCatalog(stateRoot, { ...catalog, activeId: id, previousActiveId: catalog.activeId });
}

function removeProfile(stateRoot, catalog, id, preferredId) {
  if (!catalog.profiles.some((profile) => profile.id === id)) throw new Error("Drive profile not found.");
  const profiles = catalog.profiles.filter((profile) => profile.id !== id);
  if (!profiles.length) {
    const replacement = { id: crypto.randomUUID(), name: "Drive 1" };
    fs.mkdirSync(profileDirectory(stateRoot, replacement.id), { recursive: true });
    return writeCatalog(stateRoot, {
      ...catalog, profiles: [replacement], activeId: replacement.id, previousActiveId: "", onboardingComplete: false,
    });
  }
  const activeId = [preferredId, catalog.activeId, catalog.previousActiveId]
    .find((candidate) => profiles.some((profile) => profile.id === candidate)) || profiles[profiles.length - 1].id;
  return writeCatalog(stateRoot, { ...catalog, profiles, activeId, previousActiveId: "" });
}

function renameProfile(stateRoot, catalog, id, name) {
  const nextName = normalizedName(name);
  if (!catalog.profiles.some((profile) => profile.id === id)) throw new Error("Drive profile not found.");
  if (catalog.profiles.some((profile) => profile.id !== id && profile.name.toLowerCase() === nextName.toLowerCase())) {
    throw new Error("A Drive with this name already exists.");
  }
  return writeCatalog(stateRoot, {
    ...catalog,
    profiles: catalog.profiles.map((profile) => profile.id === id ? { ...profile, name: nextName } : profile),
  });
}

function finishOnboarding(stateRoot, catalog) {
  if (catalog.onboardingComplete) return catalog;
  return writeCatalog(stateRoot, { ...catalog, onboardingComplete: true });
}

function profileForUsbPayload(catalog, payload, vaultIdForProfile) {
  if (typeof payload?.vaultId === "string") {
    if (!/^[a-f0-9]{64}$/i.test(payload.vaultId)) return null;
    const matches = catalog.profiles.filter((profile) => vaultIdForProfile(profile.id) === payload.vaultId);
    return matches.length === 1 ? matches[0].id : null;
  }
  if (payload?.profileId) {
    return catalog.profiles.some((profile) => profile.id === payload.profileId) ? payload.profileId : null;
  }
  return null;
}

module.exports = {
  LEGACY_PROFILE_ID,
  profileDirectory,
  loadCatalog,
  addProfile,
  selectProfile,
  removeProfile,
  renameProfile,
  finishOnboarding,
  profileForUsbPayload,
};
