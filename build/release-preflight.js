"use strict";
const fs = require("fs"), path = require("path"), cp = require("child_process");

function validateTag(tag, version) {
  if (!/^v\d+\.\d+\.\d+(?:-[0-9A-Za-z]+(?:[.-][0-9A-Za-z]+)*)?$/.test(tag) || tag !== `v${version}`)
    throw Error(`Release tag must be v${version}; received ${tag}`);
}
function assertPublicSettings(pkg) {
  if (pkg.appUpdatesEnabled === false || !Array.isArray(pkg.build?.publish) ||
      !pkg.build.publish.some(p => p.owner?.toLowerCase() === "pserban93" && p.repo?.toLowerCase() === "achievements"))
    throw Error("A public release cannot use private-repository update settings");
}
async function preflight({ root = path.resolve(__dirname, ".."), tag = "", env = process.env,
  git = args => cp.execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim() } = {}) {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
  const lock = JSON.parse(fs.readFileSync(path.join(root, "package-lock.json"), "utf8"));
  if (lock.version !== pkg.version || lock.packages?.[""]?.version !== pkg.version) throw Error("Package and lockfile versions differ");
  for (const [name, wanted] of [["electron", pkg.devDependencies.electron], ["koffi", pkg.dependencies.koffi]]) {
    if (lock.packages[`node_modules/${name}`]?.version !== wanted) throw Error(`${name} lockfile version differs`);
  }
  if (tag) validateTag(tag, pkg.version);
  const commit = git(["rev-parse", "HEAD"]);
  if (!/^[a-f0-9]{40,64}$/.test(commit)) throw Error("Cannot resolve source commit");
  if (tag && git(["rev-parse", `refs/tags/${tag}^{commit}`]) !== commit) throw Error("Checkout does not match the release tag");
  const publicRelease = !!tag && env.GITHUB_REPOSITORY?.toLowerCase() === "pserban93/achievements" && env.RELEASE_REPOSITORY_PRIVATE === "false";
  if (publicRelease) assertPublicSettings(pkg);
  for (const file of ["build/build-platform.js", "build/build-decky-plugin.js", "build/prepare-macos.js", "build/macos-signing-policy.js",
    "build/worker-runtime.js", "build/verify-platform-package.js", "build/release-artifacts.js", "build/prepare-release-draft.js", "build/release-lookup.js",
    "build/linux-recorder-sources.json", "tools/schema_parse.zip",
    "integrations/decky/package-lock.json", "integrations/decky/src/index.tsx", "native/macos/controller.swift", "native/macos/recorder.swift"]) {
    if (!fs.statSync(path.join(root, file)).isFile()) throw Error(`Missing release input: ${file}`);
  }
  await require("./verify-schema-parse-linux").verify({ projectDir: root });
  const macosArches = env.SCHEMA_PARSE_MACOS_ARCHES
    ? env.SCHEMA_PARSE_MACOS_ARCHES.split(",").map(arch => arch.trim())
    : tag ? ["x64", "arm64"] : [];
  for (const arch of new Set(macosArches)) {
    require("./prepare-macos").verifySchemaRuntime({ arch, directory: path.join(root, "tools") });
  }
  const result = { version: pkg.version, ref: commit, tag, publishDraft: publicRelease };
  if (env.GITHUB_OUTPUT) fs.appendFileSync(env.GITHUB_OUTPUT, `ref=${commit}\ntag=${tag}\npublish_draft=${publicRelease}\n`);
  console.log(JSON.stringify(result)); return result;
}
if (require.main === module) preflight({ tag: process.env.RELEASE_TAG || "" }).catch(error => { console.error(error.message); process.exitCode = 1; });
module.exports = { preflight, validateTag, assertPublicSettings };
