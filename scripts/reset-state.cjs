const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");

if (process.platform !== "win32") {
  console.log("reset:state is only relevant on Windows.");
  process.exit(0);
}

const appData = process.env.APPDATA || path.join(os.homedir(), "AppData", "Roaming");
const legacyRoot = path.join(appData, "Rapsheet");
const dataRoot = fs.existsSync(legacyRoot) ? legacyRoot : path.join(appData, "AtherCrypt");
const stateDir = path.join(dataRoot, "state");
const pendingSession = path.join(stateDir, "local-session.json");

if (!fs.existsSync(stateDir)) {
  console.log("No AtherCrypt state to reset.");
  process.exit(0);
}

const profilesDir = path.join(stateDir, "profiles");
const profilePendingSessions = fs.existsSync(profilesDir)
  ? fs.readdirSync(profilesDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => path.join(profilesDir, entry.name, "local-session.json"))
  : [];

if ([pendingSession, ...profilePendingSessions].some((session) => fs.existsSync(session))) {
  console.error("Refusing to reset while encrypted local changes may still be pending sync.");
  console.error("Open AtherCrypt and lock it successfully before running reset:state again.");
  process.exit(1);
}

fs.rmSync(stateDir, { recursive: true, force: true });
console.log("AtherCrypt state cleared. Next launch will start first-time setup.");
