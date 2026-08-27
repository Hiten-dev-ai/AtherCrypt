const { contextBridge, ipcRenderer } = require("electron");

const initialSetupArg = process.argv.find((arg) => arg.startsWith("--rapsheet-initial-setup="));
const initialSetupComplete = initialSetupArg ? initialSetupArg.split("=").pop() === "complete" : true;

contextBridge.exposeInMainWorld("rapsheet", {
  initialSetupComplete,
  setup: {
    getStatus: (options) => ipcRenderer.invoke("setup:get-status", options),
    setRapsheetKey: (key) => ipcRenderer.invoke("setup:set-rapsheet-key", key),
    encryptStorage: (key) => ipcRenderer.invoke("setup:encrypt-storage", key),
    connectGoogleDrive: () => ipcRenderer.invoke("setup:connect-google-drive"),
    cancelConnect: () => ipcRenderer.invoke("setup:cancel-connect"),
    prepareGoogleDrive: () => ipcRenderer.invoke("setup:prepare-google-drive"),
    ensureDriveFolder: () => ipcRenderer.invoke("setup:ensure-drive-folder"),
    testMount: () => ipcRenderer.invoke("setup:test-mount"),
    installUsbKey: (driveRoot) => ipcRenderer.invoke("setup:install-usb-key", driveRoot),
    installStartupShortcut: () => ipcRenderer.invoke("setup:install-startup-shortcut"),
    setStartupEnabled: (enabled) => ipcRenderer.invoke("setup:set-startup-enabled", enabled),
    complete: () => ipcRenderer.invoke("setup:complete"),
    installWinFsp: () => ipcRenderer.invoke("setup:install-winfsp"),
    resetAccount: () => ipcRenderer.invoke("setup:reset-account"),
  },
  getSessionDuration: () => ipcRenderer.invoke("rapsheet:get-session-duration"),
  setSessionDuration: (minutes) => ipcRenderer.invoke("rapsheet:set-session-duration", minutes),
  getDeviceStatus: () => ipcRenderer.invoke("rapsheet:get-device-status"),
  getMountStatus: () => ipcRenderer.invoke("rapsheet:get-mount-status"),
  unlock: (key) => ipcRenderer.invoke("rapsheet:unlock", key),
  lockSession: () => ipcRenderer.invoke("rapsheet:lock-session"),
  openMountedDrive: (drive) => ipcRenderer.invoke("rapsheet:open-mounted-drive", drive),
  checkTrustedUsb: () => ipcRenderer.invoke("rapsheet:check-trusted-usb"),
  getUsbKeyStatus: () => ipcRenderer.invoke("rapsheet:get-usb-key-status"),
  removeUsbKey: (hash) => ipcRenderer.invoke("rapsheet:remove-usb-key", hash),
  onAutoMounted: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on("rapsheet:auto-mounted", listener);
    return () => ipcRenderer.removeListener("rapsheet:auto-mounted", listener);
  },
  onAutoMountState: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on("rapsheet:auto-mount-state", listener);
    return () => ipcRenderer.removeListener("rapsheet:auto-mount-state", listener);
  },
  onAutoLocked: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on("rapsheet:auto-locked", listener);
    return () => ipcRenderer.removeListener("rapsheet:auto-locked", listener);
  },
  onSessionExpired: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on("rapsheet:session-expired", listener);
    return () => ipcRenderer.removeListener("rapsheet:session-expired", listener);
  },
  minimizeWindow: () => ipcRenderer.invoke("rapsheet:minimize-window"),
  closeWindow: () => ipcRenderer.invoke("rapsheet:close-window"),
  resizeWindow: (height) => ipcRenderer.invoke("rapsheet:resize-window", height),
});
