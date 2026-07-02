import React, { useEffect, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  Check,
  Cloud,
  HardDrive,
  KeyRound,
  LockKeyhole,
  LockKeyholeOpen,
  Minus,
  Play,
  Rocket,
  Usb,
  Vault,
  X,
} from "lucide-react";
import "./styles.css";

const rapsheetApi =
  window.rapsheet ??
  {
    getDeviceStatus: async () => ({
      allowed: true,
      testMode: true,
      removable: false,
      root: "D:\\Projects\\Rapsheet",
      platform: "browser-preview",
      driveType: "Fixed",
      manifestPath: "D:\\Projects\\Rapsheet\\.rapsheet\\device.json",
    }),
    unlock: async (key) =>
      key.trim().length >= 8
        ? {
            ok: true,
            message: "SESSION VERIFIED",
            drive: "R:",
            remotePath: "gdrive:rapsheet",
          }
        : { ok: false, message: "Key must be at least 8 characters." },
    lockSession: async () => ({ ok: true }),
    checkTrustedUsb: async () => ({ trustedUsbPresent: false, autoMountAvailable: false, mounted: false }),
    onAutoMounted: () => () => undefined,
    onAutoMountState: () => () => undefined,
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
        vaultKeyConfigured: true,
        removableDrives: [],
        startupInstalled: false,
        requiresUsbKey: false,
      }),
      setVaultKey: async (key) =>
        key.length >= 8
          ? { ok: true, message: "Vault key set." }
          : { ok: false, message: "Vault key must be at least 8 characters." },
      connectGoogleDrive: async () => ({ ok: true, message: "Google Drive connected." }),
      ensureDriveFolder: async () => ({ ok: true, message: "Drive folder ready." }),
      testMount: async () => ({ ok: true, message: "Mount test passed." }),
      installUsbKey: async () => ({ ok: true, message: "USB key installed." }),
      installStartupShortcut: async () => ({ ok: true, message: "Startup shortcut installed." }),
      installWinFsp: async () => ({ ok: true, message: "WinFsp ready." }),
    },
    minimizeWindow: async () => undefined,
    closeWindow: async () => undefined,
    resizeWindow: async () => undefined,
  };

function StatusPill({ tone, children }) {
  return <span className={`status-pill ${tone}`}>{children}</span>;
}

const unlockSteps = [
  ["VERIFYING USB KEY", "CHECKING LOCAL DEVICE TOKEN"],
  ["DERIVING VAULT KEY", "EXPANDING ACCESS KEY MATERIAL"],
  ["CONNECTING GOOGLE DRIVE", "VALIDATING REMOTE VAULT"],
  ["MOUNTING RAPSHEET VAULT", "CREATING LOCAL DRIVE SESSION"],
];

const SESSION_SECONDS = 60 * 60;

function formatTime(totalSeconds) {
  const mins = String(Math.floor(totalSeconds / 60)).padStart(2, "0");
  const secs = String(totalSeconds % 60).padStart(2, "0");
  return `${mins}:${secs}`;
}

function delay(ms) {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

function App() {
  const [device, setDevice] = useState(null);
  const [key, setKey] = useState("");
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false);
  const [flushing, setFlushing] = useState(false);
  const [processText, setProcessText] = useState(unlockSteps[0]);
  const [processProgress, setProcessProgress] = useState(0);
  const [sessionActive, setSessionActive] = useState(false);
  const [secondsLeft, setSecondsLeft] = useState(SESSION_SECONDS);
  const [manualLockOnly, setManualLockOnly] = useState(false);
  const [mountInfo, setMountInfo] = useState(null);
  const [setupStatus, setSetupStatus] = useState(null);
  const [setupBusy, setSetupBusy] = useState(false);
  const [setupMessage, setSetupMessage] = useState("");
  const [setupFallbackCommand, setSetupFallbackCommand] = useState("");
  const [selectedUsbDrive, setSelectedUsbDrive] = useState("");
  const [setupKey, setSetupKey] = useState("");
  const [setupKeyConfirm, setSetupKeyConfirm] = useState("");

  useEffect(() => {
    rapsheetApi.getDeviceStatus().then(setDevice);
    refreshSetupStatus();
  }, []);

  useEffect(() => {
    const removeMounted = rapsheetApi.onAutoMounted((payload) => {
      setBusy(false);
      setMountInfo({
        drive: payload.drive ?? "R:",
        remotePath: payload.remotePath ?? "rapsheet_drive:rapsheet",
      });
      setSecondsLeft(SESSION_SECONDS);
      setResult({ kind: "ready", message: "TRUSTED USB VERIFIED" });
      setSessionActive(true);
    });

    const removeState = rapsheetApi.onAutoMountState((payload) => {
      if (payload.state === "mounting") {
        setProcessText(["TRUSTED USB DETECTED", "MOUNTING RAPSHEET VAULT"]);
        setProcessProgress(70);
        setBusy(true);
        setResult(null);
      }

      if (payload.state === "error") {
        setBusy(false);
        setResult({ kind: "error", message: payload.message ?? "Trusted USB auto-mount failed." });
      }
    });

    return () => {
      removeMounted();
      removeState();
    };
  }, []);

  async function refreshSetupStatus() {
    const status = await rapsheetApi.setup.getStatus();
    setSetupStatus(status);
    if (!selectedUsbDrive && status.removableDrives?.length) {
      setSelectedUsbDrive(status.removableDrives[0]);
    }
    return status;
  }

  useEffect(() => {
    if (!sessionActive || manualLockOnly || flushing) return undefined;
    setSecondsLeft(SESSION_SECONDS);
    const timer = window.setInterval(() => {
      setSecondsLeft((current) => {
        if (current <= 1) {
          window.clearInterval(timer);
          lockSession("SESSION EXPIRED");
          return 0;
        }
        return current - 1;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [sessionActive, manualLockOnly, flushing]);

  useEffect(() => {
    const setupIncomplete = setupStatus && !setupStatus.setupComplete;
    const height = setupIncomplete ? 540 : 462;
    rapsheetApi.resizeWindow(height);
  }, [setupStatus]);

  const sessionTime = useMemo(() => formatTime(secondsLeft), [secondsLeft]);
  const timePercent = manualLockOnly ? 100 : Math.max(0, (secondsLeft / SESSION_SECONDS) * 100);

  async function unlock(event) {
    event.preventDefault();
    setBusy(true);
    setResult(null);
    setProcessProgress(6);

    try {
      for (let i = 0; i < unlockSteps.length - 1; i += 1) {
        setProcessText(unlockSteps[i]);
        setProcessProgress(10 + i * 20);
        await delay(420);
      }

      setProcessText(unlockSteps[3]);
      setProcessProgress(76);
      const response = await rapsheetApi.unlock(key);

      if (!response.ok) {
        setResult({ kind: "error", message: response.message });
        return;
      }

      setProcessProgress(100);
      await delay(260);
      setMountInfo({
        drive: response.drive ?? "R:",
        remotePath: response.remotePath ?? "gdrive:rapsheet",
      });
      setSecondsLeft(SESSION_SECONDS);
      setResult({ kind: "ready", message: response.message ?? "SESSION VERIFIED" });
      setSessionActive(true);
    } finally {
      setBusy(false);
    }
  }

  async function lockSession(message = "SESSION LOCKED") {
    if (flushing) return;
    setFlushing(true);
    setProcessText(["FLUSHING DRIVE CHANGES", "WRITING CACHED DATA TO GOOGLE DRIVE"]);
    setProcessProgress(12);

    let progress = 12;
    const progressTimer = window.setInterval(() => {
      progress = Math.min(88, progress + 9);
      setProcessProgress(progress);
    }, 160);

    try {
      await rapsheetApi.lockSession();
      setProcessProgress(100);
      await delay(260);
      setSessionActive(false);
      setSecondsLeft(SESSION_SECONDS);
      setMountInfo(null);
      setResult({ kind: "locked", message });
      setKey("");
    } finally {
      window.clearInterval(progressTimer);
      setFlushing(false);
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
      await refreshSetupStatus();
    } finally {
      setSetupBusy(false);
    }
  }

  async function saveSetupKey() {
    if (setupKey !== setupKeyConfirm) {
      setSetupMessage("Vault keys do not match.");
      return;
    }

    await runSetupStep("Saving vault key...", () => rapsheetApi.setup.setVaultKey(setupKey));
    setSetupKey("");
    setSetupKeyConfirm("");
  }

  const setupIncomplete = setupStatus && !setupStatus.setupComplete;
  const modeClass = setupIncomplete ? "setup-mode" : busy || flushing ? "processing-mode" : sessionActive ? "session-mode" : "locked-mode";
  const idleIsError = result?.kind === "error";

  return (
    <main className={`shell ${modeClass}`}>
      <section className="rapsheet">
        <div className="scanlines" />
        <div className="top-bar">
          <div>
            <p className="eyebrow">SECURE VAULT SPACE</p>
            <h1>RAPSHEET</h1>
          </div>
          <div className="window-controls">
            <button type="button" aria-label="Minimize" onClick={() => rapsheetApi.minimizeWindow()}>
              <Minus size={14} />
            </button>
            <button type="button" aria-label="Close" onClick={quitApp}>
              <X size={14} />
            </button>
          </div>
        </div>

        <div className="vault-grid">
          {setupIncomplete ? (
            <section className="access-panel setup-panel">
              <div className="panel-title">
                <Rocket size={20} />
                <span>Setup</span>
                <StatusPill tone={setupStatus.vaultKeyConfigured ? "ok" : "danger"}>
                  {setupStatus.vaultKeyConfigured ? "KEY READY" : "KEY NEEDED"}
                </StatusPill>
              </div>

              <div className="setup-keybox">
                <label htmlFor="setup-key">VAULT KEY</label>
                <div className="setup-key-grid">
                  <div className="key-field compact">
                    <KeyRound size={18} />
                    <input
                      id="setup-key"
                      type="password"
                      value={setupKey}
                      onChange={(event) => setSetupKey(event.target.value)}
                      autoComplete="new-password"
                      placeholder="SET VAULT KEY"
                      disabled={setupBusy || setupStatus.vaultKeyConfigured}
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
                      disabled={setupBusy || setupStatus.vaultKeyConfigured}
                    />
                  </div>
                </div>
                <button
                  type="button"
                  disabled={setupBusy || setupStatus.vaultKeyConfigured || setupKey.length < 8 || setupKeyConfirm.length < 8}
                  onClick={saveSetupKey}
                >
                  {setupStatus.vaultKeyConfigured ? <Check size={18} /> : <LockKeyholeOpen size={18} />}
                  {setupStatus.vaultKeyConfigured ? "VAULT KEY SET" : "SET VAULT KEY"}
                </button>
              </div>

              <div className="setup-steps">
                <button
                  type="button"
                  disabled={setupBusy || !setupStatus.vaultKeyConfigured || setupStatus.remoteConfigured}
                  onClick={() => runSetupStep("Opening Google Drive login...", rapsheetApi.setup.connectGoogleDrive)}
                >
                  {setupStatus.remoteConfigured ? <Check size={18} /> : <Cloud size={18} />}
                  {setupStatus.remoteConfigured ? "DRIVE LINKED" : "CONNECT DRIVE"}
                </button>

                <button
                  type="button"
                  disabled={setupBusy || !setupStatus.vaultKeyConfigured || !setupStatus.remoteConfigured || setupStatus.folderReady}
                  onClick={() => runSetupStep("Creating Rapsheet folder...", rapsheetApi.setup.ensureDriveFolder)}
                >
                  {setupStatus.folderReady ? <Check size={18} /> : <HardDrive size={18} />}
                  {setupStatus.folderReady ? "FOLDER READY" : "PREPARE FOLDER"}
                </button>

                {!setupStatus.winFspInstalled ? (
                  <button
                    type="button"
                    disabled={setupBusy}
                    onClick={() => runSetupStep("Launching WinFsp installer...", rapsheetApi.setup.installWinFsp)}
                  >
                    <Play size={18} />
                    INSTALL WINFSP
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={setupBusy || !setupStatus.vaultKeyConfigured || !setupStatus.folderReady}
                    onClick={() => runSetupStep("Testing local mount...", rapsheetApi.setup.testMount)}
                  >
                    <Play size={18} />
                    TEST MOUNT
                  </button>
                )}
              </div>

              <div className="setup-options">
                <label htmlFor="usb-drive">USB KEY</label>
                <div className="setup-row">
                  <select
                    id="usb-drive"
                    value={selectedUsbDrive}
                    onChange={(event) => setSelectedUsbDrive(event.target.value)}
                  >
                    <option value="">NO USB SELECTED</option>
                    {setupStatus.removableDrives.map((drive) => (
                      <option value={drive} key={drive}>
                        {drive}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    disabled={setupBusy || !selectedUsbDrive}
                    onClick={() => runSetupStep("Installing USB key...", () => rapsheetApi.setup.installUsbKey(selectedUsbDrive))}
                  >
                    <Usb size={18} />
                    INSTALL KEY
                  </button>
                </div>

                <button
                  type="button"
                  disabled={setupBusy || setupStatus.startupInstalled}
                  onClick={() => runSetupStep("Installing startup shortcut...", rapsheetApi.setup.installStartupShortcut)}
                >
                  {setupStatus.startupInstalled ? <Check size={18} /> : <Rocket size={18} />}
                  {setupStatus.startupInstalled ? "STARTUP INSTALLED" : "START WITH WINDOWS"}
                </button>
              </div>

              <div className={`setup-status ${setupMessage.includes("failed") || setupMessage.includes("not found") ? "danger" : ""}`}>
                <strong>{setupBusy ? "SETUP RUNNING" : "READY FOR SETUP"}</strong>
                <em>{setupMessage || "Set a key, link Drive, then prepare the mount."}</em>
              </div>

              {setupFallbackCommand ? (
                <div className="fallback-command">{setupFallbackCommand}</div>
              ) : null}
            </section>
          ) : sessionActive && !flushing ? (
            <section className="access-panel session-panel">
              <div className="session-core">
                <div className="session-static-icon">
                  <Vault size={38} />
                </div>
                <div>
                  <strong>{mountInfo?.drive ? `${mountInfo.drive} MOUNTED` : "DRIVE MOUNTED"}</strong>
                  <em>{mountInfo?.remotePath ?? "GOOGLE DRIVE SESSION ACTIVE"}</em>
                </div>
              </div>

              <div className="session-timer">
                <span>{manualLockOnly ? "MANUAL LOCK ONLY" : `DISCONNECT IN ${sessionTime}`}</span>
                <div className="time-track">
                  <i style={{ width: `${timePercent}%` }} />
                </div>
              </div>

              <div className="session-actions single">
                <button type="button" onClick={() => lockSession()}>
                  <LockKeyhole size={18} />
                  LOCK
                </button>
              </div>
            </section>
          ) : (
            <section className="access-panel">
              <div className="panel-title">
                <LockKeyhole size={20} />
                <span>Vault Access</span>
                {device?.allowed ? <StatusPill tone="ok">READY</StatusPill> : <StatusPill tone="danger">LOCKED</StatusPill>}
              </div>

              {!busy && !flushing ? (
                <form onSubmit={unlock} className="access-form">
                  <label htmlFor="vault-key">ENTER VAULT KEY</label>
                  <div className="key-field">
                    <KeyRound size={21} />
                    <input
                      id="vault-key"
                      type="password"
                      value={key}
                      onChange={(event) => setKey(event.target.value)}
                      autoFocus
                      autoComplete="current-password"
                      placeholder="ENTER VAULT KEY"
                    />
                  </div>

                  <label className="toggle-row">
                    <input
                      type="checkbox"
                      checked={manualLockOnly}
                      onChange={(event) => setManualLockOnly(event.target.checked)}
                    />
                    <span className="toggle-slider" />
                    <strong>Manual lock only</strong>
                  </label>

                  <button disabled={busy} type="submit">
                    <LockKeyholeOpen size={19} />
                    UNLOCK
                  </button>
                </form>
              ) : null}

              {busy || flushing ? (
                <div className="process-panel active">
                  <div className="pulse-ring">
                    <span />
                  </div>
                  <div className="process-copy">
                    <strong>{processText[0]}</strong>
                    <em>{processText[1]}</em>
                  </div>
                  <div className="progress-line determinate">
                    <span style={{ width: `${processProgress}%` }} />
                  </div>
                </div>
              ) : (
                <div className={`idle-panel ${idleIsError ? "danger" : ""}`}>
                  <span />
                  <strong>{idleIsError ? "ACCESS DENIED" : "VAULT LOCKED"}</strong>
                  <em>{result?.message ?? "AWAITING KEY INPUT"}</em>
                </div>
              )}
            </section>
          )}
        </div>
      </section>
    </main>
  );
}

createRoot(document.getElementById("root")).render(<App />);
