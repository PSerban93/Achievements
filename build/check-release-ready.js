"use strict";
const fs = require("fs"), path = require("path"), cp = require("child_process"), yaml = require("yaml");
const { validateTag, preflight, assertPublicSettings } = require("./release-preflight");
const { findRelease } = require("./release-lookup");

function checkWindowsMetadata(info, version, assets) {
  if (info?.version !== version || !Array.isArray(info.files) || !info.files.length) throw Error("Windows update metadata has the wrong version or no files");
  const expected = `Achievements-Setup-${version}.exe`;
  if (decodeURIComponent(info.path || "") !== expected) throw Error("Windows update metadata points to another installer");
  for (const file of info.files) {
    const name = decodeURIComponent(file.url || ""), asset = assets.find(row => row.name === name);
    if (name !== expected || !asset || file.size !== asset.size || !/^[A-Za-z0-9+/]{86}==$/.test(file.sha512 || "")) throw Error("Windows update metadata does not match the attached installer");
  }
  if (info.sha512 !== info.files[0].sha512) throw Error("Windows primary update hash differs from its file entry");
}
function checkChannelMetadata(info, version, assets, platform) {
  if (info?.version !== version || !Array.isArray(info.files) || !info.files.length) throw Error(`Invalid ${platform} update metadata`);
  for (const file of info.files) {
    const name = decodeURIComponent(file.url || ""), asset = assets.find(row => row.name === name);
    const allowed = platform === "linux" ? name === `Achievements-${version}-linux-x86_64.AppImage` :
      ["x64", "arm64"].some(arch => ["zip", "dmg"].some(ext => name === `Achievements-${version}-mac-${arch}.${ext}`));
    if (!allowed || !asset || file.size !== asset.size || !/^[A-Za-z0-9+/]{86}==$/.test(file.sha512 || "")) throw Error(`${platform} update metadata does not match attached packages`);
  }
  const primary = info.files.find(file => file.url === info.path);
  if (!primary || primary.sha512 !== info.sha512) throw Error(`Invalid ${platform} primary update reference`);
  if (platform === "mac") for (const arch of ["x64", "arm64"])
    if (!info.files.some(file => decodeURIComponent(file.url) === `Achievements-${version}-mac-${arch}.zip`)) throw Error(`Missing ${arch} ZIP in macOS update metadata`);
}
async function check({ root = path.resolve(__dirname, ".."), tag = process.argv[2], repo = "PSerban93/Achievements",
  run = args => cp.execFileSync("gh", args, { encoding: "utf8" }) } = {}) {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")); validateTag(tag, pkg.version);
  assertPublicSettings(pkg);
  const plugin = JSON.parse(fs.readFileSync(path.join(root, "integrations/decky/package.json"), "utf8"));
  const release = findRelease({ repo, tag, run });
  if (!release) throw Error(`No release exists for ${tag}`);
  if (!release.draft) throw Error("Expected a draft release before publication");
  const required = [`Achievements-Setup-${pkg.version}.exe`, `Achievements-Setup-${pkg.version}.exe.blockmap`, "latest.yml", "SHA256SUMS-linux-macos-decky.txt",
    `Achievements-${pkg.version}-linux-x86_64.AppImage`, `Achievements-${pkg.version}-linux-x64.tar.gz`,
    `Achievements-Decky-${plugin.version}.zip`,
    ...["x64", "arm64"].flatMap(arch => ["dmg", "zip"].map(ext => `Achievements-${pkg.version}-mac-${arch}.${ext}`))];
  const assets = release.assets || [];
  for (const name of required) if (!assets.some(row => row.name === name && row.size > 0)) throw Error(`Missing release asset: ${name}`);
  const channels = assets.filter(row => /^[A-Za-z0-9._-]+-(?:mac|linux)\.yml$/.test(row.name));
  if (!channels.some(row => row.name.endsWith("-linux.yml"))) throw Error("Missing Linux update metadata");
  // Verify the exact tag checkout, not a newer main branch.
  await preflight({ root, tag, env: {} });
  const id = assets.find(row => row.name === "latest.yml").id;
  const info = yaml.parse(run(["api", `repos/${repo}/releases/assets/${id}`, "-H", "Accept: application/octet-stream"]));
  checkWindowsMetadata(info, pkg.version, assets);
  for (const asset of channels) {
    const channel = yaml.parse(run(["api", `repos/${repo}/releases/assets/${asset.id}`, "-H", "Accept: application/octet-stream"]));
    checkChannelMetadata(channel, pkg.version, assets, asset.name.endsWith("-linux.yml") ? "linux" : "mac");
  }
  console.log("Draft contains Windows, Linux, Decky and both macOS architectures. Attached update references match. Complete installed-app tests and release notes before publishing.");
  return true;
}
if (require.main === module) check().catch(error => { console.error(error.message); process.exitCode = 1; });
module.exports = { check, checkWindowsMetadata, checkChannelMetadata };
