const LOCAL_COPY = "local-copy";
const CLOUD_VFS = "cloud-vfs";

function storageMode(config) {
  return config?.mount?.storageMode === CLOUD_VFS ? CLOUD_VFS : LOCAL_COPY;
}

function sessionStorageMode(session) {
  if (session?.storageMode && ![LOCAL_COPY, CLOUD_VFS].includes(session.storageMode)) {
    throw new Error("Unknown pending-session storage mode. Cached changes were preserved.");
  }
  return session?.storageMode || LOCAL_COPY;
}

function vfsMountArgs(mode) {
  return [
    "--vfs-cache-mode", "full",
    "--vfs-write-back", mode === CLOUD_VFS ? "2s" : "0s",
    "--vfs-cache-max-size", "2G",
    "--vfs-cache-max-age", "24h",
    "--vfs-cache-poll-interval", "5m",
    "--vfs-fast-fingerprint",
    "--vfs-links",
    "--vfs-read-ahead", "16M",
    "--vfs-read-chunk-size", "16M",
    "--vfs-read-chunk-size-limit", "128M",
    "--buffer-size", "4M",
    "--dir-cache-time", mode === CLOUD_VFS ? "1h" : "24h",
    "--poll-interval", "1m",
    "--attr-timeout", mode === CLOUD_VFS ? "5s" : "1h",
    ...(mode === CLOUD_VFS ? [
      "--tpslimit", "4", "--tpslimit-burst", "4",
      "--contimeout", "5s", "--timeout", "15s", "--low-level-retries", "2",
    ] : []),
  ];
}

module.exports = { LOCAL_COPY, CLOUD_VFS, storageMode, sessionStorageMode, vfsMountArgs };
