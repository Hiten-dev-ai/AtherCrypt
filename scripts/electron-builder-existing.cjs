const { build } = require("../package.json");

module.exports = {
  ...build,
  extraMetadata: { athercryptBuild: "existing-accounts" },
  nsis: {
    ...build.nsis,
    artifactName: "AtherCrypt-Setup-${version}-${arch}-existing-accounts.${ext}",
  },
};
