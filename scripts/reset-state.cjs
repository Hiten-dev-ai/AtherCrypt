const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");

if (process.platform !== "win32") {
  console.log("reset:state is only relevant on Windows.");
  process.exit(0);
}

const appData = process.env.APPDATA || path.join(os.homedir(), "AppData", "Roaming");
const stateDir = path.join(appData, "Rapsheet", "state");

if (!fs.existsSync(stateDir)) {
  console.log("No Rapsheet state to reset.");
  process.exit(0);
}

fs.rmSync(stateDir, { recursive: true, force: true });
console.log("Rapsheet state cleared. Next launch will start first-time setup.");