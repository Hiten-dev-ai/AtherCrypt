const fs = require("node:fs");
const path = require("node:path");

const projectRoot = path.resolve(__dirname, "..");
const targets = ["dist", ".electron-dist", path.join("build", "icon.ico")];
let removed = 0;

for (const relativeTarget of targets) {
  const target = path.resolve(projectRoot, relativeTarget);
  const relative = path.relative(projectRoot, target);
  if (!relative || relative.startsWith("..") || path.isAbsolute(relative)) {
    throw new Error(`Refusing to clean path outside the project: ${target}`);
  }
  if (!fs.existsSync(target)) continue;
  fs.rmSync(target, { recursive: true, force: true });
  removed++;
}

console.log(removed ? `Removed ${removed} build artifact(s).` : "No build artifacts to clean.");
console.log("The release directory was not changed.");
