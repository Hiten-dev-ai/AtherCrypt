const fs = require("node:fs");
const path = require("node:path");
const pngToIcoModule = require("png-to-ico");
const pngToIco = pngToIcoModule.default || pngToIcoModule;

const root = path.resolve(__dirname, "..");
const source = path.join(root, "resources", "icons", "rapsheet-icon.png");
const buildDir = path.join(root, "build");
const target = path.join(buildDir, "icon.ico");

async function main() {
  if (!fs.existsSync(source)) {
    throw new Error(`Missing icon source: ${source}`);
  }

  fs.mkdirSync(buildDir, { recursive: true });
  const ico = await pngToIco(source);
  fs.writeFileSync(target, ico);
  console.log(`Wrote ${target}`);
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
