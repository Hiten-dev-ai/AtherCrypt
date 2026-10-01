const fs = require("node:fs/promises");
const path = require("node:path");

async function assertVfsCacheClean(cacheDir) {
  const directories = [path.join(cacheDir, "vfsMeta")];
  while (directories.length) {
    const directory = directories.pop();
    let entries;
    try {
      entries = await fs.readdir(directory, { withFileTypes: true });
    } catch (error) {
      if (error.code === "ENOENT") continue;
      throw new Error("Could not verify VFS write-back. Cached changes were preserved.");
    }
    for (const entry of entries) {
      const target = path.join(directory, entry.name);
      if (entry.isDirectory()) { directories.push(target); continue; }
      try {
        if (!entry.isFile() || (await fs.stat(target)).size > 1024 * 1024) throw new Error();
        const metadata = JSON.parse(await fs.readFile(target, "utf8"));
        if (typeof metadata.Dirty !== "boolean") throw new Error();
        if (metadata.Dirty) throw new Error("dirty");
      } catch (error) {
        if (error.code === "ENOENT") continue;
        if (error.message === "dirty") throw new Error("VFS has unsaved files. Close open files and retry locking; cached changes were preserved.");
        throw new Error("Could not verify VFS write-back. Cached changes were preserved.");
      }
    }
  }
}

module.exports = { assertVfsCacheClean };
