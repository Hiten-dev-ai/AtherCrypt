const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const readline = require("node:readline/promises");
const childProcess = require("node:child_process");

const root = path.resolve(__dirname, "..");
const appDir = path.join(root, ".rapsheet");
const configPath = path.join(appDir, "device.json");

function loadConfig() {
  try {
    return JSON.parse(fs.readFileSync(configPath, "utf8"));
  } catch {
    return {};
  }
}

function saveConfig(config) {
  fs.mkdirSync(appDir, { recursive: true });
  fs.writeFileSync(configPath, JSON.stringify(config, null, 2), "utf8");
}

function listRemovableDrives() {
  const script = "Get-Volume | Where-Object DriveType -eq Removable | ForEach-Object { if ($_.DriveLetter) { \"$($_.DriveLetter):\\\\\" } }";
  try {
    return childProcess
      .execFileSync("powershell.exe", ["-NoProfile", "-Command", script], { encoding: "utf8" })
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
  } catch {
    return [];
  }
}

function createStartupShortcut() {
  const startup = path.join(
    process.env.APPDATA,
    "Microsoft",
    "Windows",
    "Start Menu",
    "Programs",
    "Startup",
  );
  const shortcut = path.join(startup, "Rapsheet.lnk");
  const launcher = path.join(root, "launch_rapsheet.vbs");
  const escapedShortcut = shortcut.replace(/'/g, "''");
  const escapedLauncher = launcher.replace(/'/g, "''");
  const escapedRoot = root.replace(/'/g, "''");
  const ps = [
    "$w = New-Object -ComObject WScript.Shell",
    `$s = $w.CreateShortcut('${escapedShortcut}')`,
    "$s.TargetPath = 'wscript.exe'",
    `$s.Arguments = '"${escapedLauncher}" hidden'`,
    `$s.WorkingDirectory = '${escapedRoot}'`,
    "$s.WindowStyle = 7",
    "$s.Description = 'Start Rapsheet Vault'",
    "$s.Save()",
  ].join("; ");

  childProcess.execFileSync("powershell.exe", ["-NoProfile", "-Command", ps], { stdio: "inherit" });
}

async function main() {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const drives = listRemovableDrives();

  console.log("Rapsheet Windows Setup");
  console.log("======================");

  let selectedDrive = "";
  if (drives.length > 0) {
    drives.forEach((drive, index) => console.log(`${index + 1}. ${drive}`));
    const answer = await rl.question("Select USB drive number for rapsheet.key, or press Enter to skip: ");
    const index = Number(answer) - 1;
    if (Number.isInteger(index) && drives[index]) selectedDrive = drives[index];
  } else {
    console.log("No removable drives detected. USB key setup skipped.");
  }

  const config = {
    name: "Rapsheet USB",
    version: 1,
    testModeCreated: false,
    installedMode: true,
    googleDrive: {
      backend: "rclone",
      remote: loadConfig().googleDrive?.remote || "gdrive",
      encryptedFolder: loadConfig().googleDrive?.encryptedFolder || "rapsheet",
    },
    mount: {
      windowsDrive: loadConfig().mount?.windowsDrive || "R:",
      autoEjectOnExit: false,
    },
    security: {
      requireUsbKey: false,
      usbKeyHash: "",
    },
  };

  if (selectedDrive) {
    const secret = crypto.randomBytes(32).toString("hex");
    const payload = {
      type: "rapsheet-usb-key",
      version: 1,
      createdAt: new Date().toISOString(),
      secret,
    };
    const keyPath = path.join(selectedDrive, "rapsheet.key");
    fs.writeFileSync(keyPath, JSON.stringify(payload, null, 2), "utf8");
    config.security.requireUsbKey = true;
    config.security.usbKeyHash = crypto.createHash("sha256").update(secret, "utf8").digest("hex");
    console.log(`USB key written to ${keyPath}`);
  }

  saveConfig(config);
  console.log(`Config saved to ${configPath}`);

  const startup = (await rl.question("Install Rapsheet in Windows Startup? [y/N]: ")).trim().toLowerCase();
  if (startup === "y" || startup === "yes") {
    createStartupShortcut();
    console.log("Startup shortcut installed.");
  }

  rl.close();
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
