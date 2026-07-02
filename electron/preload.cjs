const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("rapsheet", {
  setup: {
    getStatus: () => ipcRenderer.invoke("setup:get-status"),
    setVaultKey: (key) => ipcRenderer.invoke("setup:set-vault-key", key),
    connectGoogleDrive: () => ipcRenderer.invoke("setup:connect-google-drive"),
    ensureDriveFolder: () => ipcRenderer.invoke("setup:ensure-drive-folder"),
    testMount: () => ipcRenderer.invoke("setup:test-mount"),
    installUsbKey: (driveRoot) => ipcRenderer.invoke("setup:install-usb-key", driveRoot),
    installStartupShortcut: () => ipcRenderer.invoke("setup:install-startup-shortcut"),
    installWinFsp: () => ipcRenderer.invoke("setup:install-winfsp"),
  },
  getDeviceStatus: () => ipcRenderer.invoke("rapsheet:get-device-status"),
  unlock: (key) => ipcRenderer.invoke("rapsheet:unlock", key),
  lockSession: () => ipcRenderer.invoke("rapsheet:lock-session"),
  checkTrustedUsb: () => ipcRenderer.invoke("rapsheet:check-trusted-usb"),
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
  minimizeWindow: () => ipcRenderer.invoke("rapsheet:minimize-window"),
  closeWindow: () => ipcRenderer.invoke("rapsheet:close-window"),
  resizeWindow: (height) => ipcRenderer.invoke("rapsheet:resize-window", height),
});
