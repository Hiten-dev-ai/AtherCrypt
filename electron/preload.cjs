const { contextBridge, ipcRenderer } = require("electron");

const initialSetupArg = process.argv.find((arg) => arg.startsWith("--rapsheet-initial-setup="));
const initialSetupComplete = initialSetupArg ? initialSetupArg.split("=").pop() === "complete" : true;

contextBridge.exposeInMainWorld("rapsheet", {
  initialSetupComplete,
  googleOAuth: {
    getStatus: () => ipcRenderer.invoke("google-oauth:get-status"),
    reconnect: () => ipcRenderer.invoke("google-oauth:reconnect"),
    usePublisher: () => ipcRenderer.invoke("google-oauth:use-publisher"),
    useCustom: (clientKey, secret) => ipcRenderer.invoke("google-oauth:use-custom", clientKey, secret),
  },
  diagnostics: {
    export: () => ipcRenderer.invoke("diagnostics:export"),
    reportRendererEvent: (code) => ipcRenderer.invoke("diagnostics:renderer-event", code),
  },
  profiles: {
    list: () => ipcRenderer.invoke("profiles:list"),
    create: (name) => ipcRenderer.invoke("profiles:create", name),
    select: (id) => ipcRenderer.invoke("profiles:select", id),
    rename: (id, name) => ipcRenderer.invoke("profiles:rename", id, name),
    disconnect: (id) => ipcRenderer.invoke("profiles:disconnect", id),
    finishOnboarding: () => ipcRenderer.invoke("profiles:finish-onboarding"),
    onChanged: (callback) => {
      const listener = (_event, payload) => callback(payload);
      ipcRenderer.on("rapsheet:profile-changed", listener);
      return () => ipcRenderer.removeListener("rapsheet:profile-changed", listener);
    },
  },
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
    openWinFspDownload: () => ipcRenderer.invoke("setup:open-winfsp-download"),
    resetAccount: () => ipcRenderer.invoke("setup:reset-account"),
  },
  getSessionDuration: () => ipcRenderer.invoke("rapsheet:get-session-duration"),
  setSessionDuration: (minutes) => ipcRenderer.invoke("rapsheet:set-session-duration", minutes),
  getStorageMode: () => ipcRenderer.invoke("rapsheet:get-storage-mode"),
  setStorageMode: (mode) => ipcRenderer.invoke("rapsheet:set-storage-mode", mode),
  getDeviceStatus: () => ipcRenderer.invoke("rapsheet:get-device-status"),
  getMountStatus: () => ipcRenderer.invoke("rapsheet:get-mount-status"),
  unlock: (key, options) => ipcRenderer.invoke("rapsheet:unlock", key, options),
  lockSession: () => ipcRenderer.invoke("rapsheet:lock-session"),
  openMountedDrive: (drive) => ipcRenderer.invoke("rapsheet:open-mounted-drive", drive),
  checkTrustedUsb: () => ipcRenderer.invoke("rapsheet:check-trusted-usb"),
  getUsbKeyStatus: (options) => ipcRenderer.invoke("rapsheet:get-usb-key-status", options),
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
  onDriveUnmounted: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on("rapsheet:drive-unmounted", listener);
    return () => ipcRenderer.removeListener("rapsheet:drive-unmounted", listener);
  },
  onSyncState: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on("rapsheet:sync-state", listener);
    return () => ipcRenderer.removeListener("rapsheet:sync-state", listener);
  },
  minimizeWindow: () => ipcRenderer.invoke("rapsheet:minimize-window"),
  closeWindow: () => ipcRenderer.invoke("rapsheet:close-window"),
  resizeWindow: (height) => ipcRenderer.invoke("rapsheet:resize-window", height),
});
