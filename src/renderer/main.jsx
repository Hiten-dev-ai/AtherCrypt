import React, { useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  Cloud,
  Download,
  Check,
  FolderOpen,
  HardDrive,
  KeyRound,
  List,
  LockKeyhole,
  LockKeyholeOpen,
  Plus,
  Pencil,
  RefreshCw,
  Rocket,
  Settings,
  ShieldCheck,
  Trash2,
  Usb,
  Unplug,
  X,
} from "lucide-react";
const rapsheetApi =
  window.rapsheet ??
  {
    initialSetupComplete: true,
    googleOAuth: {
      getStatus: async () => ({ ok: true, connected: false, source: "unconfigured", publisherConfigured: false }),
      reconnect: async () => ({ ok: false, message: "Google sign-in requires the desktop app." }),
      usePublisher: async () => ({ ok: false, message: "Google sign-in requires the desktop app." }),
      useCustom: async () => ({ ok: false, message: "Google sign-in requires the desktop app." }),
    },
    diagnostics: { export: async () => ({ ok: false, message: "Diagnostics require the desktop app." }), reportRendererEvent: async () => undefined },
    profiles: {
      list: async () => ({ ok: true, activeId: "legacy", onboardingComplete: true, profiles: [{ id: "legacy", name: "Drive 1", ready: true, pendingSync: false }] }),
      create: async (name) => ({ ok: false, message: `Cannot connect ${name} in browser preview.` }),
      select: async () => ({ ok: true, activeId: "legacy", onboardingComplete: true, profiles: [{ id: "legacy", name: "Drive 1", ready: true, pendingSync: false }] }),
      rename: async () => ({ ok: true, activeId: "legacy", onboardingComplete: true, profiles: [{ id: "legacy", name: "Drive 1", ready: true, pendingSync: false }] }),
      disconnect: async () => ({ ok: false, message: "Disconnect requires the desktop app." }),
      finishOnboarding: async () => ({ ok: true, activeId: "legacy", onboardingComplete: true, profiles: [{ id: "legacy", name: "Drive 1", ready: true, pendingSync: false }] }),
      onChanged: () => () => undefined,
    },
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
    getSessionDuration: async () => 60,
    setSessionDuration: async (durationMin) => ({ ok: true, durationMin }),
    getStorageMode: async () => ({ ok: true, storageMode: "cloud-vfs" }),
    setStorageMode: async (storageMode) => ({ ok: true, storageMode }),
    unlock: async (key, options = {}) =>
      key.trim().length >= 8
        ? {
            ok: true,
            message: "SESSION VERIFIED",
            drive: "R:",
            remotePath: "gdrive:rapsheet",
            manualLockOnly: Boolean(options.manualLockOnly),
            sessionEndsAt: options.manualLockOnly ? 0 : Date.now() + SESSION_SECONDS * 1000,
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
    onDriveUnmounted: () => () => undefined,
    onSyncState: () => () => undefined,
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
        key.length >= 12
          ? { ok: true, message: "AtherCrypt key set." }
          : { ok: false, message: "AtherCrypt key must be at least 12 characters." },
      encryptStorage: async (key) =>
        key.length >= 8
          ? { ok: true, message: "Encrypted storage ready. Existing data was copied; original data was not changed." }
          : { ok: false, message: "Enter the AtherCrypt key first." },
      connectGoogleDrive: async () => ({ ok: true, message: "Google Drive connected." }),
      prepareGoogleDrive: async () => ({ ok: true, message: "Google Drive is ready for final setup." }),
      ensureDriveFolder: async () => ({ ok: true, message: "Drive folder ready." }),
      testMount: async () => ({ ok: true, message: "Mount test passed." }),
      installUsbKey: async () => ({ ok: true, message: "USB key installed." }),
      installStartupShortcut: async () => ({ ok: true, message: "Startup shortcut installed." }),
      setStartupEnabled: async (enabled) => ({ ok: true, message: enabled ? "Startup enabled." : "Startup disabled." }),
      complete: async () => ({ ok: true, message: "Setup complete." }),
      cancelConnect: async () => ({ ok: true }),
      openWinFspDownload: async () => ({ ok: true, message: "WinFsp download page opened." }),
    },
    minimizeWindow: async () => undefined,
    closeWindow: async () => undefined,
    resizeWindow: async () => undefined,
  };

function reportRendererFailure(code) {
  void rapsheetApi.diagnostics?.reportRendererEvent(code).catch(() => {});
}

window.addEventListener("error", () => reportRendererFailure("renderer-error"));
window.addEventListener("unhandledrejection", () => reportRendererFailure("renderer-rejection"));
document.addEventListener("securitypolicyviolation", (event) => {
  const directive = event.effectiveDirective || "";
  if (directive.startsWith("style-src")) reportRendererFailure("csp-style");
  else if (directive.startsWith("script-src")) reportRendererFailure("csp-script");
  else if (directive === "connect-src") reportRendererFailure("csp-connect");
});

function errorMessage(response, fallback) {
  const message = response?.message || fallback;
  return response?.diagnosticId ? `${message} [${response.diagnosticId}]` : message;
}

const unlockSteps = [
  ["VERIFYING ATHERCRYPT KEY", "CHECKING LOCAL DEVICE TOKEN"],
  ["DERIVING ATHERCRYPT KEY", "EXPANDING ACCESS KEY MATERIAL"],
  ["PULLING ENCRYPTED VAULT", "SYNCING CIPHERTEXT FROM GOOGLE DRIVE"],
  ["MOUNTING ATHERCRYPT", "CREATING ATHERCRYPT DRIVE"],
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
  encryptedFolder: "AtherCrypt/rapsheet-encrypted",
  plainFolder: "AtherCrypt/rapsheet",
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
  const [mountTransition, setMountTransition] = useState(false);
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
  const [settingsView, setSettingsView] = useState("general");
  const [googleConnection, setGoogleConnection] = useState(null);
  const [useMyKey, setUseMyKey] = useState(false);
  const [googleClientKey, setGoogleClientKey] = useState("");
  const [googleClientSecret, setGoogleClientSecret] = useState("");
  const [timeLimitMin, setTimeLimitMin] = useState(60);
  const [confirmDisconnect, setConfirmDisconnect] = useState("");
  const [storageMode, setStorageMode] = useState("local-copy");
  const [sessionTotal, setSessionTotal] = useState(SESSION_SECONDS * 1000);
  const [syncing, setSyncing] = useState(false);
  const [profilesStatus, setProfilesStatus] = useState({ activeId: "legacy", onboardingComplete: true, profiles: [] });
  const [driveManagerOpen, setDriveManagerOpen] = useState(false);
  const [driveManagerBusy, setDriveManagerBusy] = useState(false);
  const [driveManagerMessage, setDriveManagerMessage] = useState("");
  const [newDriveName, setNewDriveName] = useState("");
  const [editingDriveId, setEditingDriveId] = useState("");
  const [editingDriveName, setEditingDriveName] = useState("");
  const activeProfileIdRef = useRef("legacy");
  const usbStatusRefreshRef = useRef(null);
  const mountStatusRefreshRef = useRef(null);
  const mountStatusEpochRef = useRef(0);
  const sessionActiveRef = useRef(false);
  const unlockInFlightRef = useRef(false);
  const setupPreparationRef = useRef(false);

  useEffect(() => {
    if (!settingsOpen) {
      setGoogleClientKey("");
      setGoogleClientSecret("");
    }
  }, [settingsOpen]);

  useEffect(() => {
    if (ready) reportRendererFailure("renderer-ready");
  }, [ready]);

  async function refreshProfiles() {
    const status = await rapsheetApi.profiles.list();
    if (status?.ok) {
      activeProfileIdRef.current = status.activeId;
      setProfilesStatus(status);
    }
    return status;
  }

  async function openDriveManager() {
    if (busy || flushing || setupBusy || startupPending || keyManagerBusy) return;
    setDriveManagerMessage("");
    setConfirmDisconnect("");
    setSettingsOpen(false);
    setKeyManagerOpen(false);
    setDriveManagerOpen(true);
    try { await refreshProfiles(); } catch {}
  }

  async function selectDrive(id) {
    if (id === activeProfileIdRef.current) {
      setDriveManagerOpen(false);
      return;
    }
    setDriveManagerBusy(true);
    try {
      const response = await rapsheetApi.profiles.select(id);
      if (!response.ok) setDriveManagerMessage(response.message || "Could not select Drive.");
      else setDriveManagerOpen(false);
    } catch (error) {
      setDriveManagerMessage(error instanceof Error ? error.message : "Could not select Drive.");
    } finally {
      setDriveManagerBusy(false);
    }
  }

  async function createDrive(name) {
    const nextName = name.trim() || `Drive ${profilesStatus.profiles.length + 1}`;
    setDriveManagerBusy(true);
    try {
      const response = await rapsheetApi.profiles.create(nextName);
      if (!response.ok) {
        setDriveManagerMessage(response.message || "Could not add Drive.");
        return false;
      }
      setNewDriveName("");
      setDriveManagerOpen(false);
      return true;
    } catch (error) {
      setDriveManagerMessage(error instanceof Error ? error.message : "Could not add Drive.");
      return false;
    } finally {
      setDriveManagerBusy(false);
    }
  }

  async function saveDriveName(id) {
    setDriveManagerBusy(true);
    try {
      const response = await rapsheetApi.profiles.rename(id, editingDriveName);
      if (!response.ok) setDriveManagerMessage(response.message || "Could not rename Drive.");
      else {
        setProfilesStatus(response);
        setEditingDriveId("");
      }
    } catch (error) {
      setDriveManagerMessage(error instanceof Error ? error.message : "Could not rename Drive.");
    } finally {
      setDriveManagerBusy(false);
    }
  }

  useEffect(() => {
    (async () => {
      try {
        await refreshProfiles();
        await restoreMountedSession();
        const status = await refreshSetupStatus();
        if (status?.setupComplete) void refreshUsbKeyStatus();
      } catch {
        reportRendererFailure("renderer-rejection");
        setResult({ kind: "error", message: "Could not load app state. Reopen AtherCrypt or export diagnostics." });
      } finally {
        setReady(true);
      }
    })();
  }, []);

  useEffect(() => {
    const removeProfileChanged = rapsheetApi.profiles.onChanged((payload) => {
      const profileChanged = payload.activeId !== activeProfileIdRef.current;
      setProfilesStatus(payload);
      if (!profileChanged) return;
      activeProfileIdRef.current = payload.activeId;
      const switchingDuringUnlock = unlockInFlightRef.current;
      setupPreparationRef.current = false;
      if (!switchingDuringUnlock) setReady(false);
      setDriveManagerOpen(false);
      setSettingsOpen(false);
      setKeyManagerOpen(false);
      if (!switchingDuringUnlock) applyLockedState("", { refreshUsb: false });
      void (async () => {
        await refreshSetupStatus(true);
        await refreshUsbKeyStatus();
        setReady(true);
      })();
    });

    const removeMounted = rapsheetApi.onAutoMounted((payload) => {
      mountStatusEpochRef.current += 1;
      sessionActiveRef.current = true;
      setBusy(false);
      setMountTransition(false);
      setSyncing(false);
      setManualLockOnly(true);
      setMountInfo({
        drive: payload.drive ?? "R:",
        remotePath: payload.remotePath ?? "rapsheet_secure:",
      });
      setSecondsLeft(SESSION_SECONDS);
      setSessionEndsAt(0);
      setSessionTotal(Number(payload.sessionDurationMs) || SESSION_SECONDS * 1000);
      setResult({ kind: "ready", message: "TRUSTED USB VERIFIED" });
      setSessionActive(true);
    });

    const removeState = rapsheetApi.onAutoMountState((payload) => {
      if (payload.state === "mounting" && !sessionActiveRef.current) {
        setMountTransition(true);
        setProcessText(["TRUSTED USB DETECTED", "MOUNTING ATHERCRYPT"]);
        setProcessProgress(70);
        setBusy(true);
        setResult(null);
      }

      if (payload.state === "locking") {
        setMountTransition(false);
        setProcessText(["DISMOUNTING ATHERCRYPT", "SYNCING ENCRYPTED DATA TO GOOGLE DRIVE"]);
        setProcessProgress(50);
        setBusy(true);
        setResult(null);
        setKeyManagerOpen(false);
      }

      if (payload.state === "error") {
        setMountTransition(false);
        void restoreMountedSession().then((mounted) => {
          if (!mounted) {
            applyLockedState(payload.message ?? "AtherCrypt operation failed.", {
              kind: "error",
              refreshUsb: false,
            });
          }
        });
      }
    });

    const removeLocked = rapsheetApi.onAutoLocked((payload) => {
      applyLockedState(payload?.message ?? "AtherCrypt locked.", {
        kind: payload?.pendingSync ? "error" : "locked",
      });
    });

    const removeExpired = rapsheetApi.onSessionExpired((payload) => {
      applyLockedState(payload?.message ?? "Session expired.", {
        kind: payload?.pendingSync ? "error" : "locked",
      });
    });

    const removeUnmounted = rapsheetApi.onDriveUnmounted((payload) => {
      if (payload.profileId !== activeProfileIdRef.current) return;
      applyLockedState("", { refreshUsb: false });
      setSyncing(Boolean(payload.syncing));
    });

    const removeSyncState = rapsheetApi.onSyncState((payload) => {
      if (payload.profileId !== activeProfileIdRef.current) return;
      setSyncing(payload.state === "syncing");
      if (payload.state === "sync-pending") {
        setResult({ kind: "error", message: payload.message || "Encrypted changes are pending sync." });
      }
      void refreshProfiles();
    });

    return () => {
      removeProfileChanged();
      removeMounted();
      removeState();
      removeLocked();
      removeExpired();
      removeUnmounted();
      removeSyncState();
    };
  }, []);

  function applyLockedState(message = "", options = {}) {
    mountStatusEpochRef.current += 1;
    sessionActiveRef.current = false;
    setBusy(false);
    setMountTransition(false);
    setFlushing(false);
    setSessionActive(false);
    setSecondsLeft(SESSION_SECONDS);
    setSessionEndsAt(0);
    setSessionTotal(SESSION_SECONDS * 1000);
    setManualLockOnly(false);
    setMountInfo(null);
    setResult(message ? { kind: options.kind ?? "locked", message } : null);
    setKey("");
    setKeyManagerOpen(false);
    setSettingsOpen(false);
    setDriveManagerOpen(false);
    if (options.refreshUsb !== false) void refreshUsbKeyStatus();
  }

  async function refreshSetupStatus(localOnly = false) {
    try {
      const status = await rapsheetApi.setup.getStatus(localOnly ? { localOnly: true } : undefined);
      setSetupStatus(status);
      if (status.storageMode) setStorageMode(status.storageMode);
      return status;
    } catch (error) {
      setResult({
        kind: "error",
        message: error instanceof Error ? error.message : "Could not read AtherCrypt setup status.",
      });
      return setupStatus;
    }
  }

  async function refreshUsbKeyStatus(options = {}) {
    if (usbStatusRefreshRef.current) {
      if (!options.includeDrives || usbStatusRefreshRef.current.includeDrives) {
        return usbStatusRefreshRef.current.promise;
      }
      await usbStatusRefreshRef.current.promise;
    }

    const refresh = (async () => {
      try {
        const status = { ...EMPTY_USB_STATUS, ...((await rapsheetApi.getUsbKeyStatus(options)) ?? {}) };
        if (status.profileId && status.profileId !== activeProfileIdRef.current) return status;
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

    usbStatusRefreshRef.current = { promise: refresh, includeDrives: Boolean(options.includeDrives) };
    try {
      return await refresh;
    } finally {
      if (usbStatusRefreshRef.current?.promise === refresh) usbStatusRefreshRef.current = null;
    }
  }

  async function restoreMountedSession() {
    if (mountStatusRefreshRef.current) return mountStatusRefreshRef.current;

    const requestEpoch = mountStatusEpochRef.current;
    const requestProfileId = activeProfileIdRef.current;
    const refresh = (async () => {
      try {
        const mountStatus = await rapsheetApi.getMountStatus();
        if (
          requestEpoch !== mountStatusEpochRef.current ||
          requestProfileId !== activeProfileIdRef.current ||
          unlockInFlightRef.current
        ) return false;

        if (mountStatus?.mounted) {
          sessionActiveRef.current = true;
          const restoredManualLockOnly = Boolean(mountStatus.manualLockOnly);
          const restoredEndsAt = Number(mountStatus.sessionEndsAt) || 0;
          setMountInfo({
            drive: mountStatus.drive ?? "R:",
            remotePath: mountStatus.remotePath ?? "rapsheet_secure:",
          });
          setManualLockOnly(restoredManualLockOnly);
          setSessionEndsAt(restoredEndsAt);
          setSessionTotal(Number(mountStatus.sessionDurationMs) || SESSION_SECONDS * 1000);
          setSecondsLeft(restoredEndsAt ? Math.max(0, Math.ceil((restoredEndsAt - Date.now()) / 1000)) : SESSION_SECONDS);
          setResult({ kind: "ready", message: "SESSION VERIFIED" });
          setSessionActive(true);
          setMountTransition(false);
          setSyncing(false);
          setBusy(false);
          setFlushing(false);
          return true;
        }

        if (sessionActiveRef.current && mountStatus?.state !== "error" && mountStatus?.state !== "sync-pending") {
          return true;
        }

        if (mountStatus?.checkingUsb || mountStatus?.mounting) {
          setFlushing(false);
          setProcessText(
            mountStatus.checkingUsb
              ? ["CHECKING ATHERCRYPT KEY", "LOOKING FOR TRUSTED USB"]
              : ["MOUNTING ATHERCRYPT", "PREPARING ATHERCRYPT DRIVE"],
          );
          setProcessProgress(mountStatus.checkingUsb ? 35 : 70);
          setResult(null);
          setBusy(true);
          return true;
        }

        if (!mountStatus?.mounted) {
          if (flushing) {
            return false;
          }
          setSyncing(Boolean(mountStatus?.syncing));
          if (mountStatus?.state === "error" || mountStatus?.state === "sync-pending") {
            applyLockedState(mountStatus.message || "AtherCrypt mount failed.", {
              kind: "error",
              refreshUsb: false,
            });
          } else {
            setBusy(false);
          }
          return false;
        }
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
    mountStatusEpochRef.current += 1;
    unlockInFlightRef.current = true;
    setBusy(true);
    setMountTransition(true);
    setResult(null);
    setProcessText(usingUsbUnlock ? ["USB KEY DETECTED", "OPENING ATHERCRYPT"] : unlockSteps[0]);
    setProcessProgress(18);

    try {
      await delay(40);
      setProcessText(usingUsbUnlock ? ["USB KEY VERIFIED", "RESTORING ENCRYPTED DRIVE"] : unlockSteps[1]);
      setProcessProgress(42);
      await delay(40);
      setProcessText(storageMode === "cloud-vfs" ? ["MOUNTING ATHERCRYPT", "CONNECTING CLOUD VFS"] : unlockSteps[2]);
      setProcessProgress(62);
      const response = await rapsheetApi.unlock(key, { manualLockOnly });

      if (!response.ok) {
        if (response.locked) {
          applyLockedState(errorMessage(response, "Could not unlock this Drive."), { kind: "error" });
        } else {
          setResult({ kind: "error", message: errorMessage(response, "Could not unlock this Drive.") });
        }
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
      setSessionTotal(Number(response.sessionDurationMs) || SESSION_SECONDS * 1000);
      setSecondsLeft(endsAt ? Math.max(0, Math.ceil((endsAt - Date.now()) / 1000)) : SESSION_SECONDS);
      setResult({ kind: "ready", message: response.message ?? "SESSION VERIFIED" });
      mountStatusEpochRef.current += 1;
      sessionActiveRef.current = true;
      setSessionActive(true);
      setSyncing(false);
      setKey("");
      await delay(80);
    } catch {
      reportRendererFailure("renderer-rejection");
      unlockInFlightRef.current = false;
      if (!(await restoreMountedSession())) {
        setResult({ kind: "error", message: "Unlock did not complete. Retry or export diagnostics." });
      }
    } finally {
      unlockInFlightRef.current = false;
      setBusy(false);
      setMountTransition(false);
    }
  }

  async function lockSession(message = "") {
    if (flushing) return;
    setFlushing(true);
    setProcessText(["DISMOUNTING ATHERCRYPT", "SYNCING ENCRYPTED DATA TO GOOGLE DRIVE"]);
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
        if (response.locked) {
          applyLockedState(response.message ?? "AtherCrypt is locked with encrypted changes pending sync.", {
            kind: "error",
          });
        } else {
          setResult({ kind: "error", message: response.message ?? "Could not sync and lock AtherCrypt." });
        }
        return;
      }
      setProcessProgress(100);
      await delay(50);
      applyLockedState(message, { kind: "locked" });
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
      setSetupMessage(errorMessage(response, response.ok ? "Done." : "Setup step failed."));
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
      setSetupMessage("AtherCrypt keys do not match.");
      return;
    }

    const newKey = setupKey;
    setSetupBusy(true);
    setSetupFallbackCommand("");
    try {
      setSetupMessage("Creating AtherCrypt key...");
      const keyResponse = await rapsheetApi.setup.setRapsheetKey(newKey);
      if (!keyResponse.ok) {
        setSetupMessage(keyResponse.message ?? "Could not create the AtherCrypt key.");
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
        setSetupMessage("Install WinFsp from its official download page, then click GET / CHECK WINFSP again.");
        return;
      }
      setSetupMessage("Encrypted storage is ready. Finish setup to continue.");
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
    if (startupPending) return;
    const previous = Boolean(setupStatus.startupInstalled);
    const showMessage = settingsOpen ? setSettingsMessage : setSetupMessage;
    setSetupStatus((current) => ({ ...current, startupInstalled: enabled }));
    setStartupPending(true);
    try {
      const response = await rapsheetApi.setup.setStartupEnabled(enabled);
      if (!response.ok) setSetupStatus((current) => ({ ...current, startupInstalled: previous }));
      showMessage(response.message ?? (response.ok ? "Startup updated." : "Could not update Startup."));
    } catch (error) {
      setSetupStatus((current) => ({ ...current, startupInstalled: previous }));
      showMessage(error instanceof Error ? error.message : "Could not update Startup.");
    } finally {
      setStartupPending(false);
    }
  }

  async function completeSelectedDriveSetup() {
    setSetupBusy(true);
    try {
      const completed = await rapsheetApi.setup.complete();
      if (!completed.ok) {
        setSetupMessage(completed.message || "Could not finish this Drive.");
        return;
      }
      await refreshSetupStatus(true);
    } catch (error) {
      setSetupMessage(error instanceof Error ? error.message : "Could not finish this Drive.");
    } finally {
      setSetupBusy(false);
    }
  }

  async function continueSetup() {
    const response = await rapsheetApi.profiles.finishOnboarding();
    if (!response.ok) {
      setSetupMessage(response.message || "Could not finish first-time setup.");
      return;
    }
    setProfilesStatus(response);
  }

  async function addAnotherDriveFromSetup() {
    await createDrive(`Drive ${profilesStatus.profiles.length + 1}`);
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
    setupPreparationRef.current = true;
    return runSetupStep("Setting up Google Drive...", rapsheetApi.setup.prepareGoogleDrive);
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
      await refreshUsbKeyStatus({ includeDrives: true });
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
      await refreshUsbKeyStatus({ includeDrives: true });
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
  const showDriveChoice = !setupIncomplete && !profilesStatus.onboardingComplete;
  const modeClass = driveManagerOpen ? "manager-mode" : setupIncomplete || showDriveChoice ? "setup-mode" : busy || flushing || mountTransition ? "processing-mode" : sessionActive ? "session-mode" : "locked-mode";
  const activeProfileName = profilesStatus.profiles.find((profile) => profile.id === profilesStatus.activeId)?.name || "Drive 1";
  const canChangeDrive = !sessionActive && !syncing && !busy && !flushing && !setupBusy && !startupPending;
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
    ? { label: "Connect Google Drive", detail: "Link a Google account to this Drive." }
    : !setupDriveReady
      ? { label: "Setting up Google Drive", detail: "Preparing encrypted storage in the linked Drive." }
      : !setupStatus.rapsheetKeyConfigured
        ? { label: "Create AtherCrypt key", detail: "Choose the key you will use to unlock this Drive." }
        : { label: "Final setup", detail: "Complete the remaining local requirement." };

  useEffect(() => {
    if (
      !ready ||
      !setupIncomplete ||
      !setupDriveConnected ||
      setupDriveReady ||
      setupBusy ||
      setupPreparationRef.current
    ) {
      return;
    }

    setupPreparationRef.current = true;
    void runSetupStep("Setting up Google Drive...", rapsheetApi.setup.prepareGoogleDrive);
  }, [ready, setupIncomplete, setupDriveConnected, setupDriveReady, setupBusy]);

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
    if (!sessionActive || busy || flushing || startupPending) return;
    setSettingsOpen(false);
    setKeyManagerOpen(true);
    setKeyManagerView(view);
    setKeyManagerMessage("");
    refreshUsbKeyStatus({ includeDrives: true, force: true });
  }

  function closeKeyManager() {
    setKeyManagerOpen(false);
    setKeyManagerView("add");
    setKeyManagerMessage("");
  }

  async function openSettings() {
    if (busy || flushing || setupBusy || keyManagerBusy || driveManagerBusy) return;
    setDriveManagerOpen(false);
    setKeyManagerOpen(false);
    setSettingsOpen(true);
    setSettingsView("general");
    setSettingsMessage("");
    setGoogleConnection(null);
    setUseMyKey(false);
    setGoogleClientKey("");
    setGoogleClientSecret("");
    try {
      const duration = await rapsheetApi.getSessionDuration();
      setTimeLimitMin(Number(duration) || 60);
      await refreshSetupStatus(true);
      const mode = await rapsheetApi.getStorageMode();
      if (mode.ok) setStorageMode(mode.storageMode);
      const connection = await rapsheetApi.googleOAuth.getStatus();
      if (connection.ok) {
        setGoogleConnection(connection);
        setUseMyKey(connection.source === "custom");
      }
      else setSettingsMessage(errorMessage(connection, "Could not read Google sign-in configuration."));
    } catch {}
  }

  function closeSettings() {
    setSettingsOpen(false);
    setSettingsMessage("");
  }

  async function updateGoogleConnection(action) {
    if (settingsBusy || !canChangeDrive) return;
    setSettingsBusy(true);
    setSettingsMessage("Complete Google sign-in in your browser.");
    try {
      const response = await action();
      setSettingsMessage(errorMessage(response, "Google sign-in did not complete."));
      if (response.ok) {
        const connection = await rapsheetApi.googleOAuth.getStatus();
        setGoogleConnection(connection);
        setUseMyKey(connection.source === "custom");
        setGoogleClientKey("");
        setGoogleClientSecret("");
        if (setupIncomplete) {
          closeSettings();
          await connectAndPrepareGoogleDrive();
        }
      }
    } catch {
      setSettingsMessage("Google sign-in failed. Existing connection was kept.");
    } finally {
      setSettingsBusy(false);
    }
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

  async function exportDiagnostics() {
    setSettingsBusy(true);
    try {
      const response = await rapsheetApi.diagnostics.export();
      if (!response.cancelled) setSettingsMessage(response.message || "Could not export diagnostics.");
    } catch {
      setSettingsMessage("Could not export diagnostics. Reopen the app and retry.");
    } finally {
      setSettingsBusy(false);
    }
  }

  async function changeStorageMode(cloud) {
    if (settingsBusy || !canChangeDrive) return;
    setSettingsBusy(true);
    try {
      const response = await rapsheetApi.setStorageMode(cloud ? "cloud-vfs" : "local-copy");
      if (response.ok) {
        setStorageMode(response.storageMode);
        setSettingsMessage(cloud ? "Cloud VFS selected." : "Local copy selected.");
      } else setSettingsMessage(errorMessage(response, "Could not change storage mode."));
    } catch {
      setSettingsMessage("Could not change storage mode.");
    } finally {
      setSettingsBusy(false);
    }
  }

  async function disconnectAccount(id) {
    if (driveManagerBusy || !canChangeDrive) return;
    setDriveManagerBusy(true);
    setDriveManagerMessage("Disconnecting account...");
    try {
      const response = await rapsheetApi.profiles.disconnect(id);
      if (!response.ok) {
        setDriveManagerMessage(errorMessage(response, "Could not disconnect account."));
        return;
      }
      setReady(false);
      setDriveManagerOpen(false);
      setEditingDriveId("");
      setConfirmDisconnect("");
      setProfilesStatus(response);
      activeProfileIdRef.current = response.activeId;
      applyLockedState("", { refreshUsb: false });
      setUsbStatus(EMPTY_USB_STATUS);
      const status = await refreshSetupStatus(true);
      if (status?.setupComplete) await refreshUsbKeyStatus();
      setSetupMessage("");
      setConfirmDisconnect("");
    } catch (error) {
      setDriveManagerMessage(error instanceof Error ? error.message : "Could not disconnect account.");
    } finally {
      setReady(true);
      setDriveManagerBusy(false);
    }
  }

  function renderSettings() {
    if (!settingsOpen) return null;
    const hasNewClient = Boolean(googleClientKey.trim() && googleClientSecret.trim());
    const useSavedClient = googleConnection?.source === "custom" && !googleClientKey.trim() && !googleClientSecret.trim();
    const canSignIn = useMyKey ? hasNewClient || useSavedClient : googleConnection?.publisherConfigured;
    if (settingsView === "google") return (
      <div className="key-manager-panel settings-panel google-panel" role="dialog" aria-label="Google connection">
        <div className="key-manager-head">
          <strong>GOOGLE CONNECTION</strong>
          <button type="button" aria-label="Close Google connection" title="Close Google connection" disabled={settingsBusy} onClick={closeSettings}><X size={14} /></button>
        </div>
        <div className="settings-body">
          <div className="google-connection-status"><strong>{activeProfileName}</strong><span>{googleConnection?.connected ? { shared: "Using older shared key", athercrypt: "Using app key", custom: "Using my key" }[googleConnection.source] : "Not connected"}</span></div>
          <label className="toggle-row">
            <input type="checkbox" checked={useMyKey} disabled={settingsBusy || !canChangeDrive || !googleConnection} onChange={(event) => { setUseMyKey(event.target.checked); setGoogleClientKey(""); setGoogleClientSecret(""); setSettingsMessage(""); }} />
            <span className="toggle-slider" />
            <strong>Use my key</strong>
          </label>
          {useMyKey && <div className="google-client-fields">
            <div className="settings-field"><label htmlFor="google-client-key">Client key</label><input id="google-client-key" type="text" value={googleClientKey} onChange={(event) => setGoogleClientKey(event.target.value)} autoComplete="off" spellCheck={false} placeholder={useSavedClient ? "Saved key" : "Google client ID"} disabled={settingsBusy || !canChangeDrive} /></div>
            <div className="settings-field"><label htmlFor="google-client-secret">Secret</label><input id="google-client-secret" type="password" value={googleClientSecret} onChange={(event) => setGoogleClientSecret(event.target.value)} autoComplete="off" placeholder={useSavedClient ? "Saved secret" : "Google client secret"} disabled={settingsBusy || !canChangeDrive} /></div>
          </div>}
          <div className="settings-field">
            {settingsBusy ? <button type="button" onClick={() => rapsheetApi.setup.cancelConnect()}>CANCEL SIGN-IN</button> : <button type="button" disabled={!canChangeDrive || !googleConnection || !canSignIn} onClick={() => updateGoogleConnection(useMyKey ? useSavedClient ? rapsheetApi.googleOAuth.reconnect : () => rapsheetApi.googleOAuth.useCustom(googleClientKey, googleClientSecret) : rapsheetApi.googleOAuth.usePublisher)}><Cloud size={16} /> SIGN IN WITH GOOGLE</button>}
          </div>
        </div>
        <div className="key-manager-message google-message" role="status"><em title={settingsMessage}>{settingsMessage || (useMyKey ? useSavedClient ? "Your key is saved. Enter both fields to replace it." : "Enter your Google Desktop app credentials. Works in both storage modes." : !googleConnection?.publisherConfigured ? "Enable Use my key to sign in with your Google credentials." : "Sign in with the app's Google key, or enable Use my key.")}</em></div>
      </div>
    );

    return (
      <div className="key-manager-panel settings-panel" role="dialog" aria-label="AtherCrypt settings">
        <div className="key-manager-head">
          <strong>SETTINGS</strong>
          <button type="button" aria-label="Close settings" title="Close settings" disabled={settingsBusy || startupPending} onClick={closeSettings}>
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

          <label className="toggle-row storage-toggle" title={canChangeDrive ? "On: Cloud VFS. Off: local copy." : "Lock the Drive and finish sync before changing mode."}>
            <input type="checkbox" checked={storageMode === "cloud-vfs"} onChange={(event) => changeStorageMode(event.target.checked)} disabled={settingsBusy || !canChangeDrive} />
            <span className="toggle-slider" />
            <strong>Cloud VFS</strong>
            <span className="setting-value">{storageMode === "cloud-vfs" ? "ON" : "LOCAL COPY"}</span>
          </label>

          <div className="settings-field time-limit-field">
            <label htmlFor="session-limit">Auto-lock (minutes)</label>
            <div className="settings-field-row">
              <input
                id="session-limit"
                type="number"
                min={5}
                max={180}
                value={timeLimitMin}
                onChange={(event) => setTimeLimitMin(event.target.value)}
                disabled={settingsBusy}
              />
              <button type="button" aria-label="Save auto-lock time" title="Save auto-lock time" disabled={settingsBusy || startupPending} onClick={saveTimeLimit}>
                <Check size={17} />
              </button>
            </div>
          </div>

          <div className="settings-field settings-action-row">
            <button type="button" disabled={settingsBusy || startupPending} onClick={() => { setSettingsView("google"); setSettingsMessage(""); }}><Cloud size={15} /> GOOGLE CONNECTION</button>
            <button type="button" disabled={settingsBusy || startupPending} onClick={exportDiagnostics}>
              <Download size={15} /> EXPORT DIAGNOSTICS
            </button>
          </div>
        </div>

        <div className="key-manager-message" role="status"><em title={settingsMessage}>{settingsMessage}</em></div>
      </div>
    );
  }

  function renderDriveManager() {
    return (
      <section className="access-panel drive-manager-page" aria-label="Drive manager">
        <div className="drive-manager-header">
          <strong>DRIVE MANAGER</strong>
          <button type="button" aria-label="Close Drive manager" title="Close Drive manager" disabled={driveManagerBusy} onClick={() => setDriveManagerOpen(false)}>
            <X size={16} />
          </button>
        </div>
        {confirmDisconnect ? (
          <div className="disconnect-confirm">
            <strong>Disconnect {profilesStatus.profiles.find((profile) => profile.id === confirmDisconnect)?.name}?</strong>
            <p>Google Drive files stay intact.</p>
            <div className="drive-choice-actions">
              <button type="button" disabled={driveManagerBusy} onClick={() => setConfirmDisconnect("")}>CANCEL</button>
              <button type="button" className="danger" disabled={driveManagerBusy || !canChangeDrive} onClick={() => disconnectAccount(confirmDisconnect)}><Unplug size={16} /> DISCONNECT</button>
            </div>
          </div>
        ) : <div className="drive-manager-list">
          {profilesStatus.profiles.map((profile) => (
            <div className={`drive-manager-row ${profile.id === profilesStatus.activeId ? "selected" : ""}`} key={profile.id}>
              <HardDrive size={17} />
              <div className="drive-manager-identity">
                {editingDriveId === profile.id ? (
                  <input
                    aria-label="Drive name"
                    value={editingDriveName}
                    maxLength={40}
                    onChange={(event) => setEditingDriveName(event.target.value)}
                    onKeyDown={(event) => { if (event.key === "Enter") void saveDriveName(profile.id); }}
                  />
                ) : <strong>{profile.name}</strong>}
                <em>{profile.configurationError ? "CONFIG ERROR" : profile.pendingSync ? "SYNC PENDING" : profile.ready ? "READY" : "SETUP"}</em>
              </div>
              <button
                type="button"
                className="drive-row-icon"
                aria-label={editingDriveId === profile.id ? "Save Drive name" : `Rename ${profile.name}`}
                title={editingDriveId === profile.id ? "Save Drive name" : `Rename ${profile.name}`}
                disabled={driveManagerBusy}
                onClick={() => {
                  if (editingDriveId === profile.id) void saveDriveName(profile.id);
                  else { setEditingDriveId(profile.id); setEditingDriveName(profile.name); }
                }}
              >
                {editingDriveId === profile.id ? <Check size={16} /> : <Pencil size={16} />}
              </button>
              <button type="button" className="drive-row-icon" aria-label={`Disconnect ${profile.name}`} title={`Disconnect ${profile.name}`} disabled={driveManagerBusy || !canChangeDrive || profile.pendingSync} onClick={() => { setConfirmDisconnect(profile.id); setDriveManagerMessage(""); }}>
                <X size={16} />
              </button>
              <button
                type="button"
                className="drive-row-select"
                disabled={driveManagerBusy || !canChangeDrive || profile.configurationError}
                onClick={() => selectDrive(profile.id)}
              >
                {profile.id === profilesStatus.activeId ? "OPEN" : "SELECT"}
              </button>
            </div>
          ))}
        </div>}
        <form className="drive-manager-add" onSubmit={(event) => { event.preventDefault(); void createDrive(newDriveName); }}>
          <input
            aria-label="New Drive name"
            placeholder={`DRIVE ${profilesStatus.profiles.length + 1}`}
            value={newDriveName}
            maxLength={40}
            onChange={(event) => setNewDriveName(event.target.value)}
            disabled={driveManagerBusy || !canChangeDrive || Boolean(confirmDisconnect)}
          />
          <button type="submit" disabled={driveManagerBusy || !canChangeDrive || Boolean(confirmDisconnect)}>
            <Plus size={16} /> ADD DRIVE
          </button>
        </form>
        <div className="drive-manager-message" title={driveManagerMessage} role="status">{driveManagerMessage}</div>
      </section>
    );
  }

  function renderKeyManager() {
    if (!keyManagerOpen || busy || flushing) return null;
    const keyCount = usbStatus.keyCount ?? 0;
    const maxKeys = usbStatus.maxKeys ?? 3;
    const removableDrives = usbStatus.removableDrives ?? [];
    const canAddKey = Boolean(selectedKeyDrive && (keyCount < maxKeys || selectedDriveHasAllowedKey));

    return (
      <div className="key-manager-panel" role="dialog" aria-label="AtherCrypt key manager">
        <div className="key-manager-head">
          <strong>KEY MANAGER <span className="key-count">{keyCount}/{maxKeys}</span></strong>
          <button type="button" aria-label="Close key manager" title="Close key manager" disabled={keyManagerBusy} onClick={closeKeyManager}>
            <X size={14} />
          </button>
        </div>
        <div className="key-manager-tabs" role="tablist" aria-label="USB keys">
          <button type="button" role="tab" aria-selected={keyManagerView === "add"} aria-controls="key-manager-content" disabled={keyManagerBusy} onClick={() => setKeyManagerView("add")}><Usb size={15} /> ADD USB</button>
          <button type="button" role="tab" aria-selected={keyManagerView === "keys"} aria-controls="key-manager-content" disabled={keyManagerBusy} onClick={() => setKeyManagerView("keys")}><List size={15} /> REGISTERED</button>
        </div>

        <div id="key-manager-content" role="tabpanel" aria-label={keyManagerView === "add" ? "Add USB key" : "Registered USB keys"} className="key-manager-content">
        {keyManagerView === "add" ? (
          <div className="key-manager-body">
            <div className="key-manager-add">
              <select
                aria-label="Removable drive for USB key"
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
              <button
                type="button"
                disabled={keyManagerBusy}
                aria-label="Refresh USB keys"
                title="Refresh USB keys"
                onClick={() => refreshUsbKeyStatus({ includeDrives: true, force: true })}
              >
                <RefreshCw size={14} />
              </button>
            </div>

            <div className="key-manager-actions">
              <button type="button" disabled={keyManagerBusy || !canAddKey} onClick={addUsbKeyFromManager}>
                <Plus size={14} />
                {selectedDriveHasAllowedKey ? "REKEY USB" : "ADD USB"}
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
                    title={`Remove USB key ${usbKey.index}`}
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
        </div>

        <div className={`key-manager-message ${keyManagerMessageIsError ? "danger" : ""}`} role="status">
          <em title={keyManagerMessage}>{keyManagerMessage}</em>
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
            <h1>ATHERCRYPT</h1>
          </div>
          <div className="window-controls">
            <button type="button" className="drive-selector" title="Drive manager" disabled={busy || flushing || setupBusy || startupPending || keyManagerBusy || settingsBusy || driveManagerBusy} aria-label={`Drive manager, ${activeProfileName} selected`} onClick={openDriveManager}>
              <HardDrive size={15} /> <span>{activeProfileName}</span>
            </button>
            <button type="button" aria-label="Settings" title="Settings" disabled={busy || flushing || setupBusy || keyManagerBusy || driveManagerBusy || startupPending} onClick={openSettings}>
              <Settings size={14} />
            </button>
            <button type="button" aria-label="Close" title="Hide to tray" onClick={quitApp}>
              <X size={14} />
            </button>
          </div>
        </div>

        <div className="rapsheet-grid">
          {renderSettings()}
          {renderKeyManager()}
          {!ready ? null : driveManagerOpen ? renderDriveManager() : setupIncomplete ? (
            <section className="access-panel setup-panel">
                <div className="panel-title">
                  <Rocket size={20} />
                  <span>Set up AtherCrypt</span>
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

                {setupDriveConnected && !setupDriveReady && !setupBusy && setupPreparationRef.current ? (
                  <button type="button" onClick={prepareGoogleDrive}>
                    RETRY GOOGLE DRIVE SETUP
                  </button>
                ) : null}

                {setupDriveReady && setupStatus.rapsheetKeyConfigured && encryptedStorageReady ? (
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
                          aria-label="New AtherCrypt key"
                          type="password"
                          value={setupKey}
                          onChange={(event) => setSetupKey(event.target.value)}
                          autoComplete="new-password"
                          placeholder="SET ATHERCRYPT KEY"
                          disabled={setupBusy}
                        />
                      </div>
                      <div className="key-field compact">
                        <KeyRound size={18} />
                        <input
                          type="password"
                          value={setupKeyConfirm}
                          aria-label="Confirm AtherCrypt key"
                          onChange={(event) => setSetupKeyConfirm(event.target.value)}
                          autoComplete="new-password"
                          placeholder="CONFIRM KEY"
                          disabled={setupBusy}
                        />
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={setupBusy || setupKey.length < 12 || setupKeyConfirm.length < 12}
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
                        aria-label="AtherCrypt key for encryption"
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
                    onClick={() => runSetupStep("Opening WinFsp download page...", rapsheetApi.setup.openWinFspDownload)}
                  >
                    GET / CHECK WINFSP
                  </button>
                ) : null}

                {setupReadyForFinish ? (
                  <div className="setup-options">
                    <button type="button" disabled={setupBusy || startupPending} onClick={completeSelectedDriveSetup}>
                      FINISH DRIVE SETUP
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
          ) : showDriveChoice ? (
            <section className="access-panel drive-choice-page">
              <HardDrive size={28} />
              <strong>{activeProfileName} READY</strong>
              <div className="drive-choice-actions">
                <button type="button" disabled={driveManagerBusy} onClick={addAnotherDriveFromSetup}>
                  <Plus size={16} /> ADD ANOTHER DRIVE
                </button>
                <button type="button" disabled={driveManagerBusy} onClick={continueSetup}>CONTINUE</button>
              </div>
              <div className="drive-manager-message" role="status">{driveManagerMessage}</div>
            </section>
          ) : sessionActive && !flushing ? (
            <section className="access-panel session-panel">
              <div className="session-core">
                <div className="session-static-icon">
                  <ShieldCheck size={38} />
                </div>
                <div>
                  <strong>ATHERCRYPT MOUNTED</strong>
                  <em>{activeProfileName}</em>
                </div>
              </div>

              <div className="session-timer">
                <span>{manualLockOnly ? "MANUAL LOCK ONLY" : `DISCONNECT IN ${sessionTime}`}</span>
                <progress className="time-track" max={100} value={timePercent} aria-label="Session time remaining" />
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

            </section>
          ) : (
            <section className="access-panel compact-access-panel">
              {!busy && !flushing && !mountTransition ? (
                <form onSubmit={unlock} className="access-form">
                  <div className="key-field">
                    <KeyRound size={21} />
                    <input
                      id="rapsheet-key"
                      aria-label="AtherCrypt key"
                      type="password"
                      value={key}
                      onChange={(event) => setKey(event.target.value)}
                      autoFocus
                      autoComplete="current-password"
                      placeholder={usbUnlockReady ? "PASSWORD OPTIONAL" : "ENTER ATHERCRYPT KEY"}
                      disabled={syncing}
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
                        checked={(usbUnlockReady && !key) || manualLockOnly}
                        disabled={usbUnlockReady && !key}
                        onChange={(event) => setManualLockOnly(event.target.checked)}
                      />
                      <span className="toggle-slider" />
                      <strong>Manual lock only</strong>
                    </label>
                  )}

                  <div className="access-status">
                  {usbKeyDetected && !syncing ? (
                    <div className="usb-detect-row detected">
                      <Usb size={16} />
                      <strong>ATHERCRYPT KEY DETECTED</strong>
                    </div>
                  ) : null}

                  {syncing ? <div className="sync-notice" role="status">SYNCING ENCRYPTED CHANGES</div> : null}
                  </div>

                  <button className="primary-unlock" disabled={busy || syncing} type="submit">
                    {usbUnlockReady && !key ? "UNLOCK WITH USB" : "UNLOCK"}
                  </button>
                </form>
              ) : null}

              {busy || flushing || mountTransition ? (
                <div className="process-panel active">
                  <div className="process-copy">
                    <strong>{processText[0]}</strong>
                    <em>{processText[1]}</em>
                  </div>
                  <progress className="progress-line" max={100} value={processProgress} aria-label="Drive operation progress" />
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
