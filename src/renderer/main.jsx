import React, { useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  Cloud,
  ArrowLeft,
  FolderOpen,
  KeyRound,
  List,
  LockKeyhole,
  LockKeyholeOpen,
  Plus,
  RefreshCw,
  Rocket,
  Settings,
  ShieldCheck,
  Trash2,
  Usb,
  X,
} from "lucide-react";
import "./styles.css";

const rapsheetApi =
  window.rapsheet ??
  {
    initialSetupComplete: true,
    getDeviceStatus: async () => ({
      allowed: true,
      testMode: true,
      removable: false,
      root: "D:\\Projects\\Rapsheet",
      platform: "browser-preview",
      driveType: "Fixed",
      manifestPath: "D:\\Projects\\Rapsheet\\.rapsheet\\device.json",
    }),
    getMountStatus: async () => ({
      mounted: false,
      mounting: false,
      checkingUsb: false,
      drive: null,
      remotePath: null,
      manualLockOnly: false,
      sessionEndsAt: 0,
    }),
    unlock: async (key) =>
      key.trim().length >= 8
        ? {
            ok: true,
            message: "SESSION VERIFIED",
            drive: "R:",
            remotePath: "gdrive:rapsheet",
            manualLockOnly: false,
            sessionEndsAt: Date.now() + SESSION_SECONDS * 1000,
          }
        : { ok: false, message: "Key must be at least 8 characters." },
    lockSession: async () => ({ ok: true }),
    openMountedDrive: async () => ({ ok: true }),
    checkTrustedUsb: async () => ({ trustedUsbPresent: false, autoMountAvailable: false, mounted: false }),
    getUsbKeyStatus: async () => ({
      ok: true,
      maxKeys: 3,
      keyCount: 0,
      keys: [],
      removableDrives: [],
      trustedUsbPresent: false,
      usbUnlockReady: false,
      localCryptReady: false,
      requiresUsbKey: false,
    }),
    removeUsbKey: async () => ({ ok: true, message: "USB key removed." }),
    onAutoMounted: () => () => undefined,
    onAutoMountState: () => () => undefined,
    onAutoLocked: () => () => undefined,
    onSessionExpired: () => () => undefined,
    setup: {
      getStatus: async () => ({
        setupComplete: true,
        rclonePath: "browser-preview",
        rcloneConfigPath: "browser-preview",
        remoteName: "rapsheet_drive",
        remoteConfigured: true,
        folderReady: true,
        winFspInstalled: true,
        mountDrive: "R:",
        rapsheetKeyConfigured: true,
        removableDrives: [],
        startupInstalled: false,
        usbKeyCount: 0,
        requiresUsbKey: false,
        encryptedStorageReady: true,
      }),
      setRapsheetKey: async (key) =>
        key.length >= 8
          ? { ok: true, message: "Rapsheet key set." }
          : { ok: false, message: "Rapsheet key must be at least 8 characters." },
      encryptStorage: async (key) =>
        key.length >= 8
          ? { ok: true, message: "Encrypted storage ready. Existing data was copied; original data was not changed." }
          : { ok: false, message: "Enter the Rapsheet key first." },
      connectGoogleDrive: async () => ({ ok: true, message: "Google Drive connected." }),
      prepareGoogleDrive: async () => ({ ok: true, message: "Google Drive is ready for final setup." }),
      ensureDriveFolder: async () => ({ ok: true, message: "Drive folder ready." }),
      testMount: async () => ({ ok: true, message: "Mount test passed." }),
      installUsbKey: async () => ({ ok: true, message: "USB key installed." }),
      installStartupShortcut: async () => ({ ok: true, message: "Startup shortcut installed." }),
      setStartupEnabled: async (enabled) => ({ ok: true, message: enabled ? "Startup enabled." : "Startup disabled." }),
      complete: async () => ({ ok: true, message: "Setup complete." }),
      cancelConnect: async () => ({ ok: true }),
      installWinFsp: async () => ({ ok: true, message: "WinFsp ready." }),
    },
    minimizeWindow: async () => undefined,
    closeWindow: async () => undefined,
    resizeWindow: async () => undefined,
  };

const unlockSteps = [
  ["VERIFYING RAPSHEET KEY", "CHECKING LOCAL DEVICE TOKEN"],
  ["DERIVING RAPSHEET KEY", "EXPANDING ACCESS KEY MATERIAL"],
  ["PULLING ENCRYPTED VAULT", "SYNCING CIPHERTEXT FROM GOOGLE DRIVE"],
  ["MOUNTING RAPSHEET", "CREATING RAPSHEET DRIVE"],
];

const SESSION_SECONDS = 60 * 60;
const SETUP_WINDOW_HEIGHT = 320;

const READY_SETUP_STATUS = {
  setupComplete: true,
  rclonePath: "",
  rcloneConfigPath: "",
  remoteName: "rapsheet_drive",
  remoteConfigured: true,
  folderReady: true,
  winFspInstalled: true,
  mountDrive: "R:",
  rapsheetKeyConfigured: true,
  removableDrives: [],
  startupInstalled: false,
  requiresUsbKey: false,
  usbKeyCount: 0,
  encryptedStorageReady: true,
  encryptedFolder: "Rapsheet/rapsheet-encrypted",
  plainFolder: "Rapsheet/rapsheet",
  encryptionMode: "crypt",
  migrationCompletedAt: "",
  setupCompletedAt: "",
};

const FIRST_RUN_SETUP_STATUS = {
  ...READY_SETUP_STATUS,
  setupComplete: false,
  remoteMetadataReady: false,
  remoteConfigured: false,
  folderReady: false,
  winFspInstalled: false,
  rapsheetKeyConfigured: false,
  encryptedStorageReady: false,
  encryptionMode: "",
};

const EMPTY_USB_STATUS = {
  ok: true,
  maxKeys: 3,
  keyCount: 0,
  keys: [],
  removableDrives: [],
  trustedUsbPresent: false,
  usbUnlockReady: false,
  localCryptReady: false,
  requiresUsbKey: false,
};

function formatTime(totalSeconds) {
  const mins = String(Math.floor(totalSeconds / 60)).padStart(2, "0");
  const secs = String(totalSeconds % 60).padStart(2, "0");
  return `${mins}:${secs}`;
}

function delay(ms) {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

function App() {
  const [key, setKey] = useState("");
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false);
  const [flushing, setFlushing] = useState(false);
  const [processText, setProcessText] = useState(unlockSteps[0]);
  const [processProgress, setProcessProgress] = useState(0);
  const [sessionActive, setSessionActive] = useState(false);
  const [secondsLeft, setSecondsLeft] = useState(SESSION_SECONDS);
  const [sessionEndsAt, setSessionEndsAt] = useState(0);
  const [manualLockOnly, setManualLockOnly] = useState(false);
  const [mountInfo, setMountInfo] = useState(null);
  const [setupStatus, setSetupStatus] = useState(() =>
    rapsheetApi.initialSetupComplete === false ? FIRST_RUN_SETUP_STATUS : READY_SETUP_STATUS,
  );
  const [setupBusy, setSetupBusy] = useState(false);
  const [setupMessage, setSetupMessage] = useState("");
  const [setupFallbackCommand, setSetupFallbackCommand] = useState("");
  const [usbStatus, setUsbStatus] = useState(EMPTY_USB_STATUS);
  const [selectedKeyDrive, setSelectedKeyDrive] = useState("");
  const [keyManagerOpen, setKeyManagerOpen] = useState(false);
  const [keyManagerView, setKeyManagerView] = useState("add");
  const [keyManagerBusy, setKeyManagerBusy] = useState(false);
  const [keyManagerMessage, setKeyManagerMessage] = useState("");
  const [setupKey, setSetupKey] = useState("");
  const [setupKeyConfirm, setSetupKeyConfirm] = useState("");
  const [startupPending, setStartupPending] = useState(false);
  const [ready, setReady] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsBusy, setSettingsBusy] = useState(false);
  const [settingsMessage, setSettingsMessage] = useState("");
  const [timeLimitMin, setTimeLimitMin] = useState(60);
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);
  const [sessionTotal, setSessionTotal] = useState(SESSION_SECONDS * 1000);
  const usbStatusRefreshRef = useRef(null);
  const mountStatusRefreshRef = useRef(null);
  const unlockInFlightRef = useRef(false);

  useEffect(() => {
    (async () => {
      await restoreMountedSession();
      const status = await refreshSetupStatus();
      if (status?.setupComplete) refreshUsbKeyStatus();
      setReady(true);
    })();
  }, []);

  useEffect(() => {
    const removeMounted = rapsheetApi.onAutoMounted((payload) => {
      setBusy(false);
      setManualLockOnly(true);
      setMountInfo({
        drive: payload.drive ?? "R:",
        remotePath: payload.remotePath ?? "rapsheet_drive:rapsheet",
      });
      setSecondsLeft(SESSION_SECONDS);
      setSessionEndsAt(0);
      setResult({ kind: "ready", message: "TRUSTED USB VERIFIED" });
      setSessionActive(true);
    });

    const removeState = rapsheetApi.onAutoMountState((payload) => {
      if (payload.state === "mounting") {
        setProcessText(["TRUSTED USB DETECTED", "MOUNTING RAPSHEET"]);
        setProcessProgress(70);
        setBusy(true);
        setResult(null);
      }

      if (payload.state === "locking") {
        setProcessText(["DISMOUNTING RAPSHEET", "SYNCING ENCRYPTED DATA TO GOOGLE DRIVE"]);
        setProcessProgress(50);
        setBusy(true);
        setResult(null);
        setKeyManagerOpen(false);
      }

      if (payload.state === "error") {
        setBusy(false);
        setResult({ kind: "error", message: payload.message ?? "Rapsheet operation failed." });
      }
    });

    const removeLocked = rapsheetApi.onAutoLocked((payload) => {
      setBusy(false);
      setFlushing(false);
      setSessionActive(false);
      setSecondsLeft(SESSION_SECONDS);
      setSessionEndsAt(0);
      setManualLockOnly(false);
      setMountInfo(null);
      setResult({ kind: "locked", message: payload?.message ?? "Rapsheet locked." });
      setKey("");
      setKeyManagerOpen(false);
      refreshUsbKeyStatus();
    });

    const removeExpired = rapsheetApi.onSessionExpired((payload) => {
      setBusy(false);
      setFlushing(false);
      setSessionActive(false);
      setSecondsLeft(SESSION_SECONDS);
      setSessionEndsAt(0);
      setManualLockOnly(false);
      setMountInfo(null);
      setResult({ kind: "locked", message: payload?.message ?? "Session expired." });
      setKey("");
      setKeyManagerOpen(false);
      refreshUsbKeyStatus();
    });

    return () => {
      removeMounted();
      removeState();
      removeLocked();
      removeExpired();
    };
  }, []);

  async function refreshSetupStatus(localOnly = false) {
    try {
      const status = await rapsheetApi.setup.getStatus(localOnly ? { localOnly: true } : undefined);
      setSetupStatus(status);
      return status;
    } catch (error) {
      setResult({
        kind: "error",
        message: error instanceof Error ? error.message : "Could not read Rapsheet setup status.",
      });
      return setupStatus;
    }
  }

  async function refreshUsbKeyStatus() {
    if (usbStatusRefreshRef.current) return usbStatusRefreshRef.current;

    const refresh = (async () => {
      try {
        const status = { ...EMPTY_USB_STATUS, ...((await rapsheetApi.getUsbKeyStatus()) ?? {}) };
        setUsbStatus(status);
        setSelectedKeyDrive((current) => {
          const drives = status.removableDrives ?? [];
          return current && drives.includes(current) ? current : drives[0] || "";
        });
        return status;
      } catch (error) {
        const message = error instanceof Error ? error.message : "Could not read USB key status.";
        setKeyManagerMessage(message);
        return usbStatus;
      }
    })();

    usbStatusRefreshRef.current = refresh;
    try {
      return await refresh;
    } finally {
      if (usbStatusRefreshRef.current === refresh) usbStatusRefreshRef.current = null;
    }
  }

  async function restoreMountedSession() {
    if (mountStatusRefreshRef.current) return mountStatusRefreshRef.current;

    const refresh = (async () => {
      try {
        const mountStatus = await rapsheetApi.getMountStatus();
        if (mountStatus?.mounting) {
          if (!unlockInFlightRef.current) {
            setSessionActive(false);
            setFlushing(false);
            setProcessText(["MOUNTING RAPSHEET", "PREPARING RAPSHEET DRIVE"]);
            setProcessProgress(70);
            setResult(null);
            setBusy(true);
          }
          return true;
        }

        if (!mountStatus?.mounted) {
          if (unlockInFlightRef.current || flushing) {
            return false;
          }
          if (sessionActive) {
            setSessionActive(false);
            setMountInfo(null);
            setManualLockOnly(false);
          }
          if (mountStatus?.state === "error") {
            setBusy(false);
            setResult({ kind: "error", message: mountStatus.message || "Rapsheet mount failed." });
          } else {
            setBusy(false);
          }
          return false;
        }

        const restoredManualLockOnly = Boolean(mountStatus.manualLockOnly);
        const restoredEndsAt = Number(mountStatus.sessionEndsAt) || 0;
        setMountInfo({
          drive: mountStatus.drive ?? "R:",
          remotePath: mountStatus.remotePath ?? "rapsheet_secure:",
        });
        setManualLockOnly(restoredManualLockOnly);
        setSessionEndsAt(restoredEndsAt);
        setSessionTotal(restoredEndsAt ? Math.max(1, restoredEndsAt - Date.now()) : SESSION_SECONDS * 1000);
        setSecondsLeft(restoredEndsAt ? Math.max(0, Math.ceil((restoredEndsAt - Date.now()) / 1000)) : SESSION_SECONDS);
        setResult({ kind: "ready", message: "SESSION VERIFIED" });
        setSessionActive(true);
        setBusy(false);
        setFlushing(false);
        return true;
      } catch {
        return false;
      }
    })();

    mountStatusRefreshRef.current = refresh;
    try {
      return await refresh;
    } finally {
      if (mountStatusRefreshRef.current === refresh) mountStatusRefreshRef.current = null;
    }
  }

  useEffect(() => {
    if (!sessionActive || manualLockOnly || flushing || !sessionEndsAt) return undefined;
    const updateClock = () => {
      setSecondsLeft(Math.max(0, Math.ceil((sessionEndsAt - Date.now()) / 1000)));
    };
    updateClock();
    const timer = window.setInterval(updateClock, 1000);
    return () => window.clearInterval(timer);
  }, [sessionActive, manualLockOnly, flushing, sessionEndsAt]);

  useEffect(() => {
    const updateVisibleClock = () => {
      if (document.visibilityState !== "hidden" && sessionEndsAt) {
        setSecondsLeft(Math.max(0, Math.ceil((sessionEndsAt - Date.now()) / 1000)));
      }
    };
    window.addEventListener("focus", updateVisibleClock);
    document.addEventListener("visibilitychange", updateVisibleClock);
    return () => {
      window.removeEventListener("focus", updateVisibleClock);
      document.removeEventListener("visibilitychange", updateVisibleClock);
    };
  }, [sessionEndsAt]);

  useEffect(() => {
    rapsheetApi.resizeWindow(SETUP_WINDOW_HEIGHT);
  }, [setupStatus.setupComplete]);

  const sessionTime = useMemo(() => formatTime(secondsLeft), [secondsLeft]);
  const timePercent = manualLockOnly ? 100 : Math.max(0, Math.min(100, (secondsLeft * 1000 * 100) / sessionTotal));

  async function unlock(event) {
    event.preventDefault();
    const usingUsbUnlock = usbUnlockReady && !key;
    unlockInFlightRef.current = true;
    setBusy(true);
    setResult(null);
    setProcessText(usingUsbUnlock ? ["USB KEY DETECTED", "OPENING RAPSHEET"] : unlockSteps[0]);
    setProcessProgress(18);

    try {
      await delay(40);
      setProcessText(usingUsbUnlock ? ["USB KEY VERIFIED", "RESTORING ENCRYPTED DRIVE"] : unlockSteps[1]);
      setProcessProgress(42);
      await delay(40);
      setProcessText(usingUsbUnlock ? ["MOUNTING RAPSHEET", "STARTING FIXED DRIVE"] : unlockSteps[2]);
      setProcessProgress(62);
      const response = await rapsheetApi.unlock(key);

      if (!response.ok) {
        setResult({ kind: "error", message: response.message });
        return;
      }

      setProcessText(unlockSteps[3]);
      setProcessProgress(100);
      setMountInfo({
        drive: response.drive ?? "R:",
        remotePath: response.remotePath ?? "rapsheet_secure:",
      });
      const responseManualLockOnly = Boolean(response.manualLockOnly ?? usingUsbUnlock);
      const endsAt = Number(response.sessionEndsAt) || (responseManualLockOnly ? 0 : Date.now() + SESSION_SECONDS * 1000);
      setManualLockOnly(responseManualLockOnly);
      setSessionEndsAt(endsAt);
      setSessionTotal(endsAt ? Math.max(1, endsAt - Date.now()) : SESSION_SECONDS * 1000);
      setSecondsLeft(endsAt ? Math.max(0, Math.ceil((endsAt - Date.now()) / 1000)) : SESSION_SECONDS);
      setResult({ kind: "ready", message: response.message ?? "SESSION VERIFIED" });
      setSessionActive(true);
      await delay(80);
    } finally {
      unlockInFlightRef.current = false;
      setBusy(false);
    }
  }

  async function lockSession(message = "") {
    if (flushing) return;
    setFlushing(true);
    setProcessText(["DISMOUNTING RAPSHEET", "SYNCING ENCRYPTED DATA TO GOOGLE DRIVE"]);
    setProcessProgress(12);

    let progress = 12;
    const progressTimer = window.setInterval(() => {
      progress = Math.min(88, progress + 9);
      setProcessProgress(progress);
    }, 100);

    try {
      const response = await rapsheetApi.lockSession();
      if (response && !response.ok) {
        setProcessProgress(0);
        setResult({ kind: "error", message: response.message ?? "Could not sync and lock Rapsheet." });
        return;
      }
      setProcessProgress(100);
      await delay(50);
      setSessionActive(false);
      setSecondsLeft(SESSION_SECONDS);
      setSessionEndsAt(0);
      setManualLockOnly(false);
      setMountInfo(null);
      setResult({ kind: "locked", message });
      setKeyManagerOpen(false);
      setKey("");
      await refreshUsbKeyStatus();
    } finally {
      window.clearInterval(progressTimer);
      setFlushing(false);
    }
  }

  async function openMountedDrive() {
    const response = await rapsheetApi.openMountedDrive(mountInfo?.drive);
    if (response && !response.ok) {
      setResult({ kind: "error", message: response.message ?? "Could not open mounted drive." });
    }
  }

  function quitApp() {
    rapsheetApi.closeWindow();
  }

  async function runSetupStep(label, action) {
    setSetupBusy(true);
    setSetupMessage(label);
    setSetupFallbackCommand("");
    try {
      const response = await action();
      setSetupMessage(response.message ?? (response.ok ? "Done." : "Setup step failed."));
      setSetupFallbackCommand(response.fallbackCommand ?? "");
      if (response.ok) await refreshSetupStatus(true);
      return response;
    } catch (error) {
      setSetupMessage(error instanceof Error ? error.message : "Setup step failed.");
    } finally {
      setSetupBusy(false);
    }
  }

  async function saveSetupKey() {
    if (setupKey !== setupKeyConfirm) {
      setSetupMessage("Rapsheet keys do not match.");
      return;
    }

    const newKey = setupKey;
    setSetupBusy(true);
    setSetupFallbackCommand("");
    try {
      setSetupMessage("Creating Rapsheet key...");
      const keyResponse = await rapsheetApi.setup.setRapsheetKey(newKey);
      if (!keyResponse.ok) {
        setSetupMessage(keyResponse.message ?? "Could not create the Rapsheet key.");
        return;
      }

      setSetupMessage("Preparing encrypted storage...");
      const encryptionResponse = await rapsheetApi.setup.encryptStorage(newKey);
      if (!encryptionResponse.ok) {
        setSetupMessage(encryptionResponse.message ?? "Could not prepare encrypted storage.");
        return;
      }

      setSetupKey("");
      setSetupKeyConfirm("");
      const status = await refreshSetupStatus(true);
      if (!status?.winFspInstalled) {
        setSetupMessage("Install WinFsp to finish setup.");
        return;
      }

      setSetupMessage("Finishing setup...");
      const completed = await rapsheetApi.setup.complete();
      setSetupMessage(completed.message ?? (completed.ok ? "Setup complete." : "Could not finish setup."));
      if (completed.ok) await refreshSetupStatus(true);
    } catch (error) {
      setSetupMessage(error instanceof Error ? error.message : "Could not finish first-time setup.");
    } finally {
      setSetupBusy(false);
    }
  }

  async function encryptStorage() {
    await runSetupStep("Copying data into encrypted storage...", () => rapsheetApi.setup.encryptStorage(setupKey));
    setSetupKey("");
    setSetupKeyConfirm("");
  }

  async function toggleStartup(enabled) {
    const previous = Boolean(setupStatus.startupInstalled);
    setSetupStatus((current) => ({ ...current, startupInstalled: enabled }));
    setStartupPending(true);
    try {
      const response = await rapsheetApi.setup.setStartupEnabled(enabled);
      if (!response.ok) setSetupStatus((current) => ({ ...current, startupInstalled: previous }));
      setSetupMessage(response.message ?? (response.ok ? "Startup updated." : "Could not update Startup."));
    } catch (error) {
      setSetupStatus((current) => ({ ...current, startupInstalled: previous }));
      setSetupMessage(error instanceof Error ? error.message : "Could not update Startup.");
    } finally {
      setStartupPending(false);
    }
  }

  async function finishSetup() {
    await runSetupStep("Finishing setup...", rapsheetApi.setup.complete);
  }

  async function connectAndPrepareGoogleDrive() {
    setSetupBusy(true);
    setSetupFallbackCommand("");
    setSetupMessage("Complete Google Drive sign-in in your browser.");
    try {
      const connected = await rapsheetApi.setup.connectGoogleDrive();
      if (!connected.ok) {
        if (connected.cancelled) {
          setSetupMessage("");
          setSetupFallbackCommand("");
          return;
        }
        setSetupMessage(connected.message ?? "Google Drive sign-in did not complete.");
        setSetupFallbackCommand(connected.fallbackCommand ?? "");
        return;
      }

      setSetupStatus((current) => ({ ...current, remoteConfigured: true, folderReady: false }));
      setSetupMessage("Setting up Google Drive...");
      const prepared = await rapsheetApi.setup.prepareGoogleDrive();
      setSetupMessage(prepared.message ?? (prepared.ok ? "Google Drive is ready for final setup." : "Google Drive setup failed."));
      setSetupFallbackCommand(prepared.fallbackCommand ?? "");
      if (prepared.ok) await refreshSetupStatus(true);
    } catch (error) {
      setSetupMessage(error instanceof Error ? error.message : "Google Drive setup failed.");
    } finally {
      setSetupBusy(false);
    }
  }

  async function prepareGoogleDrive() {
    await runSetupStep("Setting up Google Drive...", rapsheetApi.setup.prepareGoogleDrive);
  }

  async function addUsbKeyFromManager() {
    if (!selectedKeyDrive) {
      setKeyManagerMessage("Select a removable drive first.");
      return;
    }

    setKeyManagerBusy(true);
    setKeyManagerMessage("Adding USB key...");
    try {
      const response = await rapsheetApi.setup.installUsbKey(selectedKeyDrive);
      setKeyManagerMessage(response.ok ? "USB key added." : response.message ?? "USB key could not be added.");
      if (response.ok) setKeyManagerView("keys");
      await refreshSetupStatus();
      await refreshUsbKeyStatus();
    } catch (error) {
      setKeyManagerMessage(error instanceof Error ? error.message : "USB key could not be added.");
    } finally {
      setKeyManagerBusy(false);
    }
  }

  async function removeUsbKeyFromManager(hash) {
    setKeyManagerBusy(true);
    setKeyManagerMessage("Removing USB key...");
    try {
      const response = await rapsheetApi.removeUsbKey(hash);
      setKeyManagerMessage(response.ok ? "USB key removed." : response.message ?? "USB key could not be removed.");
      if (response.ok) setKeyManagerView("keys");
      await refreshSetupStatus();
      await refreshUsbKeyStatus();
    } catch (error) {
      setKeyManagerMessage(error instanceof Error ? error.message : "USB key could not be removed.");
    } finally {
      setKeyManagerBusy(false);
    }
  }

  const setupIncomplete = !setupStatus.setupComplete;
  const setupDriveConnected = Boolean(setupStatus?.remoteConfigured);
  const setupDriveReady = Boolean(setupStatus?.remoteConfigured && setupStatus?.folderReady);
  const encryptedStorageReady = Boolean(setupStatus?.encryptedStorageReady);
  const modeClass = setupIncomplete ? "setup-mode" : busy || flushing ? "processing-mode" : sessionActive ? "session-mode" : "locked-mode";
  const idleIsError = result?.kind === "error";
  const setupMessageIsError = Boolean(setupMessage && !setupBusy && /could not|denied|failed|invalid|not found|error/i.test(setupMessage));
  const keyManagerMessageIsError = /could not|denied|failed|invalid|not|remove one|supports/i.test(keyManagerMessage);
  const setupReadyForFinish = Boolean(setupStatus.rapsheetKeyConfigured && encryptedStorageReady && setupStatus.winFspInstalled);
  const usbKeyDetected = Boolean(usbStatus.trustedUsbPresent);
  const usbUnlockReady = Boolean(usbStatus.usbUnlockReady);
  const selectedDriveHasAllowedKey = Boolean(
    selectedKeyDrive && usbStatus.keys?.some((usbKey) => usbKey.detectedDrive === selectedKeyDrive),
  );
  const activeSetupStep = !setupDriveConnected
    ? { label: "Connect Google Drive", detail: "Link the Drive account used for Rapsheet." }
    : !setupDriveReady
      ? { label: "Setting up Google Drive", detail: "Preparing Rapsheet storage in the linked Drive." }
      : !setupStatus.rapsheetKeyConfigured
        ? { label: "Create Rapsheet key", detail: "Choose the key you will use to unlock this Drive." }
        : { label: "Final setup", detail: "Complete the remaining local requirement." };

  useEffect(() => {
    if (setupIncomplete || sessionActive || flushing) return undefined;
    restoreMountedSession();
    const timer = window.setInterval(restoreMountedSession, 750);
    return () => window.clearInterval(timer);
  }, [setupIncomplete, sessionActive, flushing]);

  useEffect(() => {
    if (setupIncomplete || sessionActive || busy || flushing) return undefined;
    refreshUsbKeyStatus();
    const timer = window.setInterval(refreshUsbKeyStatus, 2500);
    return () => window.clearInterval(timer);
  }, [setupIncomplete, sessionActive, busy, flushing]);

  useEffect(() => {
    const refreshVisibleUsb = () => {
      if (document.visibilityState !== "hidden") {
        refreshUsbKeyStatus();
        restoreMountedSession();
      }
    };
    window.addEventListener("focus", refreshVisibleUsb);
    document.addEventListener("visibilitychange", refreshVisibleUsb);
    return () => {
      window.removeEventListener("focus", refreshVisibleUsb);
      document.removeEventListener("visibilitychange", refreshVisibleUsb);
    };
  }, []);

  function openKeyManager(view = "add") {
    setKeyManagerOpen(true);
    setKeyManagerView(view);
    setKeyManagerMessage("");
    refreshUsbKeyStatus();
  }

  function closeKeyManager() {
    setKeyManagerOpen(false);
    setKeyManagerView("add");
    setKeyManagerMessage("");
  }

  async function openSettings() {
    setSettingsOpen(true);
    setSettingsMessage("");
    setConfirmDisconnect(false);
    try {
      const duration = await rapsheetApi.getSessionDuration();
      setTimeLimitMin(Number(duration) || 60);
      await refreshSetupStatus(true);
    } catch {}
  }

  function closeSettings() {
    setSettingsOpen(false);
    setSettingsMessage("");
    setConfirmDisconnect(false);
  }

  async function saveTimeLimit() {
    setSettingsBusy(true);
    try {
      const response = await rapsheetApi.setSessionDuration(timeLimitMin);
      if (response?.ok) {
        setTimeLimitMin(response.durationMin);
        setSettingsMessage(`Session time limit set to ${response.durationMin} minutes.`);
      } else {
        setSettingsMessage(response?.message || "Could not save the time limit.");
      }
    } catch (error) {
      setSettingsMessage(error instanceof Error ? error.message : "Could not save the time limit.");
    } finally {
      setSettingsBusy(false);
    }
  }

  async function disconnectAccount() {
    if (!confirmDisconnect) {
      setConfirmDisconnect(true);
      setSettingsMessage("Click again to reset Rapsheet and set up another account.");
      return;
    }
    setSettingsBusy(true);
    setSettingsMessage("Resetting Rapsheet data...");
    try {
      const response = await rapsheetApi.setup.resetAccount();
      setSettingsBusy(false);
      setSettingsOpen(false);
      setKeyManagerOpen(false);
      setSessionActive(false);
      setManualLockOnly(false);
      setMountInfo(null);
      setKey("");
      setResult(response?.ok ? null : { kind: "error", message: response?.message || "Could not reset Rapsheet data." });
      await refreshSetupStatus(true);
    } catch (error) {
      setSettingsBusy(false);
      setSettingsMessage(error instanceof Error ? error.message : "Could not reset Rapsheet data.");
    }
  }

  function renderSettings() {
    if (!settingsOpen) return null;

    return (
      <div className="key-manager-panel settings-panel" role="dialog" aria-label="Rapsheet settings">
        <div className="key-manager-head">
          <strong>SETTINGS</strong>
          <button type="button" aria-label="Close settings" onClick={closeSettings}>
            <X size={14} />
          </button>
        </div>

        <div className="settings-body">
          <label className="toggle-row setup-toggle">
            <input
              type="checkbox"
              checked={Boolean(setupStatus.startupInstalled)}
              onChange={(event) => toggleStartup(event.target.checked)}
              disabled={settingsBusy || startupPending}
            />
            <span className="toggle-slider" />
            <strong>Start with Windows</strong>
          </label>

          <div className="settings-field">
            <strong>Session time limit (5–180 min)</strong>
            <div className="settings-field-row">
              <input
                type="number"
                min={5}
                max={180}
                value={timeLimitMin}
                onChange={(event) => setTimeLimitMin(event.target.value)}
                disabled={settingsBusy}
              />
              <button type="button" disabled={settingsBusy} onClick={saveTimeLimit}>
                SAVE
              </button>
            </div>
          </div>

          <div className="settings-field">
            <strong>Google Drive Account</strong>
            <button
              type="button"
              className={`disconnect-btn ${confirmDisconnect ? "danger" : ""}`}
              disabled={settingsBusy}
              onClick={disconnectAccount}
            >
              {confirmDisconnect ? "CONFIRM DISCONNECT & RESET" : "DISCONNECT ACCOUNT"}
            </button>
          </div>
        </div>

        {settingsMessage ? (
          <div className="key-manager-message">
            <em>{settingsMessage}</em>
          </div>
        ) : null}
      </div>
    );
  }

  function renderKeyManager() {
    if (!keyManagerOpen || busy || flushing) return null;
    const keyCount = usbStatus.keyCount ?? 0;
    const maxKeys = usbStatus.maxKeys ?? 3;
    const removableDrives = usbStatus.removableDrives ?? [];
    const canAddKey = Boolean(selectedKeyDrive && (keyCount < maxKeys || selectedDriveHasAllowedKey));

    return (
      <div className="key-manager-panel" role="dialog" aria-label="Rapsheet key manager">
        <div className="key-manager-head">
          {keyManagerView === "keys" ? (
            <button type="button" aria-label="Back to add key" onClick={() => setKeyManagerView("add")}>
              <ArrowLeft size={14} />
            </button>
          ) : null}
          <strong>{keyManagerView === "keys" ? "EXISTING KEYS" : `KEY MANAGER ${keyCount}/${maxKeys}`}</strong>
          <button type="button" aria-label="Close key manager" onClick={closeKeyManager}>
            <X size={14} />
          </button>
        </div>

        {keyManagerView === "add" ? (
          <div className="key-manager-body">
            <div className="key-manager-add">
              <select
                value={selectedKeyDrive}
                onChange={(event) => setSelectedKeyDrive(event.target.value)}
                disabled={keyManagerBusy}
              >
                <option value="">NO REMOVABLE DRIVE</option>
                {removableDrives.map((drive) => (
                  <option value={drive} key={drive}>
                    {drive}
                  </option>
                ))}
              </select>
              <button type="button" disabled={keyManagerBusy} aria-label="Refresh USB keys" onClick={refreshUsbKeyStatus}>
                <RefreshCw size={14} />
              </button>
            </div>

            <div className="key-manager-actions">
              <button type="button" disabled={keyManagerBusy || !canAddKey} onClick={addUsbKeyFromManager}>
                <Plus size={14} />
                {selectedDriveHasAllowedKey ? "REKEY USB" : "ADD USB"}
              </button>
              <button type="button" disabled={keyManagerBusy} onClick={() => setKeyManagerView("keys")}>
                <List size={14} />
                EXISTING KEYS
              </button>
            </div>
          </div>
        ) : (
          <div className="key-list">
            {usbStatus.keys?.length ? (
              usbStatus.keys.map((usbKey) => (
                <div className={`key-row ${usbKey.detected ? "detected" : ""}`} key={usbKey.id}>
                  <div>
                    <strong>KEY {usbKey.index}</strong>
                    <em>{usbKey.detected ? usbKey.detectedDrive : "OFFLINE"}</em>
                  </div>
                  <button
                    type="button"
                    disabled={keyManagerBusy}
                    aria-label={`Remove USB key ${usbKey.index}`}
                    onClick={() => removeUsbKeyFromManager(usbKey.id)}
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              ))
            ) : (
              <div className="key-empty">NO USB KEYS ALLOWED</div>
            )}
          </div>
        )}

        <div className={`key-manager-message ${keyManagerMessageIsError ? "danger" : ""}`}>
          <em>{keyManagerMessage || (keyManagerView === "keys" ? "Remove old keys here." : "Choose a drive.")}</em>
        </div>
      </div>
    );
  }

  return (
    <main className={`shell ${modeClass}`}>
      <section className="rapsheet">
        <div className="scanlines" />
        <div className="top-bar">
          <div>
            <h1>RAPSHEET</h1>
          </div>
          <div className="window-controls">
            <button type="button" aria-label="Settings" onClick={openSettings}>
              <Settings size={14} />
            </button>
            <button type="button" aria-label="Close" onClick={quitApp}>
              <X size={14} />
            </button>
          </div>
        </div>

        <div className="rapsheet-grid">
          {renderSettings()}
          {!ready ? null : setupIncomplete ? (
            <section className="access-panel setup-panel">
                <div className="panel-title">
                  <Rocket size={20} />
                  <span>Set up Rapsheet</span>
              </div>

              <div className="setup-action">
                <strong>{activeSetupStep.label}</strong>
                <em>{activeSetupStep.detail}</em>

                {!setupDriveConnected ? (
                  <button
                    type="button"
                    disabled={setupBusy}
                    onClick={connectAndPrepareGoogleDrive}
                  >
                    <Cloud size={18} />
                    CONNECT GOOGLE DRIVE
                  </button>
                ) : null}

                {setupBusy && !setupDriveConnected ? (
                  <button
                    type="button"
                    onClick={async () => {
                      await rapsheetApi.setup.cancelConnect();
                      setSetupBusy(false);
                      setSetupMessage("");
                      setSetupFallbackCommand("");
                    }}
                  >
                    CANCEL
                  </button>
                ) : null}

                {setupDriveConnected && !setupDriveReady ? (
                  <button type="button" disabled={setupBusy} onClick={prepareGoogleDrive}>
                    SET UP GOOGLE DRIVE
                  </button>
                ) : null}

                {setupDriveReady ? (
                  <label className="toggle-row setup-toggle">
                    <input
                      type="checkbox"
                      checked={Boolean(setupStatus.startupInstalled)}
                      onChange={(event) => toggleStartup(event.target.checked)}
                      disabled={setupBusy || startupPending}
                    />
                    <span className="toggle-slider" />
                    <strong>Start with Windows</strong>
                  </label>
                ) : null}

                {setupDriveReady && !setupStatus.rapsheetKeyConfigured ? (
                  <div className="setup-keybox">
                    <div className="setup-key-grid">
                      <div className="key-field compact">
                        <KeyRound size={18} />
                        <input
                          id="setup-key"
                          type="password"
                          value={setupKey}
                          onChange={(event) => setSetupKey(event.target.value)}
                          autoComplete="new-password"
                          placeholder="SET RAPSHEET KEY"
                          disabled={setupBusy}
                        />
                      </div>
                      <div className="key-field compact">
                        <KeyRound size={18} />
                        <input
                          type="password"
                          value={setupKeyConfirm}
                          onChange={(event) => setSetupKeyConfirm(event.target.value)}
                          autoComplete="new-password"
                          placeholder="CONFIRM KEY"
                          disabled={setupBusy}
                        />
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={setupBusy || setupKey.length < 8 || setupKeyConfirm.length < 8}
                      onClick={saveSetupKey}
                    >
                      <LockKeyholeOpen size={18} />
                      CONTINUE
                    </button>
                  </div>
                ) : null}

                {setupDriveReady && setupStatus.rapsheetKeyConfigured && !encryptedStorageReady ? (
                  <div className="setup-keybox">
                    <div className="key-field compact">
                      <KeyRound size={18} />
                      <input
                        id="encrypt-key"
                        type="password"
                        value={setupKey}
                        onChange={(event) => setSetupKey(event.target.value)}
                        autoComplete="current-password"
                        placeholder="ENTER KEY TO ENCRYPT STORAGE"
                        disabled={setupBusy}
                      />
                    </div>
                    <button type="button" disabled={setupBusy || setupKey.length < 8} onClick={encryptStorage}>
                      <ShieldCheck size={18} />
                      ENCRYPT STORAGE
                    </button>
                  </div>
                ) : null}

                {setupStatus.rapsheetKeyConfigured && encryptedStorageReady && !setupStatus.winFspInstalled ? (
                  <button
                    type="button"
                    disabled={setupBusy}
                    onClick={() => runSetupStep("Launching WinFsp installer...", rapsheetApi.setup.installWinFsp)}
                  >
                    INSTALL WINFSP
                  </button>
                ) : null}

                {setupReadyForFinish ? (
                  <div className="setup-options">
                    <button type="button" disabled={setupBusy} onClick={finishSetup}>
                      FINISH SETUP
                    </button>
                  </div>
                ) : null}
              </div>

              <div className={`setup-status ${setupMessageIsError ? "danger" : ""}`}>
                <strong>{setupBusy ? "SETUP RUNNING" : "SETUP"}</strong>
                <em>{setupMessage || "Existing Drive data is left unchanged."}</em>
              </div>

              {setupFallbackCommand ? (
                <div className="fallback-command">{setupFallbackCommand}</div>
              ) : null}
            </section>
          ) : sessionActive && !flushing ? (
            <section className="access-panel session-panel">
              <div className="session-core">
                <div className="session-static-icon">
                  <ShieldCheck size={38} />
                </div>
                <div>
                  <strong>RAPSHEET MOUNTED</strong>
                </div>
              </div>

              <div className="session-timer">
                <span>{manualLockOnly ? "MANUAL LOCK ONLY" : `DISCONNECT IN ${sessionTime}`}</span>
                <div className="time-track">
                  <i style={{ width: `${timePercent}%` }} />
                </div>
              </div>

              <div className="session-actions">
                <button type="button" onClick={openMountedDrive}>
                  <FolderOpen size={18} />
                  OPEN
                </button>
                <button type="button" onClick={() => openKeyManager("add")}>
                  <KeyRound size={18} />
                  KEYS
                </button>
                <button type="button" onClick={() => lockSession()}>
                  <LockKeyhole size={18} />
                  LOCK
                </button>
              </div>

              {renderKeyManager()}
            </section>
          ) : (
            <section className="access-panel compact-access-panel">
              {!busy && !flushing ? (
                <form onSubmit={unlock} className="access-form">
                  <label htmlFor="rapsheet-key">ENTER RAPSHEET KEY</label>
                  <div className="key-field">
                    <KeyRound size={21} />
                    <input
                      id="rapsheet-key"
                      type="password"
                      value={key}
                      onChange={(event) => setKey(event.target.value)}
                      autoFocus
                      autoComplete="current-password"
                      placeholder={usbUnlockReady ? "PASSWORD OPTIONAL" : "ENTER RAPSHEET KEY"}
                    />
                  </div>

                  {idleIsError ? (
                    <div className="inline-error" role="alert">
                      <strong>ACCESS DENIED</strong>
                      <em>{result?.message}</em>
                    </div>
                  ) : (
                    <label className="toggle-row">
                      <input
                        type="checkbox"
                        checked={manualLockOnly}
                        onChange={(event) => setManualLockOnly(event.target.checked)}
                      />
                      <span className="toggle-slider" />
                      <strong>Manual lock only</strong>
                    </label>
                  )}

                  {usbKeyDetected ? (
                    <div className="usb-detect-row detected">
                      <Usb size={16} />
                      <strong>RAPSHEET KEY DETECTED</strong>
                    </div>
                  ) : null}

                  <button className="primary-unlock" disabled={busy} type="submit">
                    {usbUnlockReady && !key ? "UNLOCK WITH USB" : "UNLOCK"}
                  </button>
                </form>
              ) : null}

              {busy || flushing ? (
                <div className="process-panel active">
                  <div className="process-copy">
                    <strong>{processText[0]}</strong>
                    <em>{processText[1]}</em>
                  </div>
                  <div className="progress-line determinate">
                    <span style={{ width: `${processProgress}%` }} />
                  </div>
                </div>
              ) : null}
            </section>
          )}
        </div>
      </section>
    </main>
  );
}

createRoot(document.getElementById("root")).render(<App />);
