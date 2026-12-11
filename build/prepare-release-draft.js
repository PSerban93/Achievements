"use strict";
const fs = require("fs"), path = require("path"), os = require("os"), cp = require("child_process");
const { validateTag, assertPublicSettings } = require("./release-preflight");
const { collect } = require("./release-artifacts");
const { findRelease } = require("./release-lookup");

async function prepareDraft({ root = path.resolve(__dirname, ".."), env = process.env,
  run = args => cp.execFileSync("gh", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }) } = {}) {
  const repo = env.GITHUB_REPOSITORY, tag = env.RELEASE_TAG, commit = env.RELEASE_COMMIT;
  if (repo?.toLowerCase() !== "pserban93/achievements" || env.RELEASE_REPOSITORY_PRIVATE !== "false") throw Error("Draft publication is restricted to the public Achievements repository");
  const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
  validateTag(tag, pkg.version);
  assertPublicSettings(pkg);
  const result = await collect({ root, input: path.resolve(env.RELEASE_INPUT || ".release-input"),
    output: path.resolve(env.RELEASE_OUTPUT || ".release-assets"), commit });
  const liveCommit = JSON.parse(run(["api", `repos/${repo}/commits/${encodeURIComponent(tag)}`])).sha;
  if (liveCommit !== commit) throw Error("Remote release tag no longer matches the verified builds");
  let release = findRelease({ repo, tag, run });
  if (release && (!release.draft || release.tag_name !== tag)) throw Error("Refusing to modify a published release");
  if (!release) {
    const notes = path.join(os.tmpdir(), `achievements-release-notes-${process.pid}.md`);
    fs.writeFileSync(notes, "Release notes and the Windows installer must be added before publication.\n");
    try { run(["release", "create", tag, "--repo", repo, "--verify-tag", "--draft", "--target", commit,
      "--title", `Achievements ${pkg.version}`, "--notes-file", notes, ...(pkg.version.includes("-") ? ["--prerelease"] : [])]); }
    finally { fs.unlinkSync(notes); }
    release = findRelease({ repo, tag, run });
    if (!release || !release.draft) throw Error("The new draft could not be uniquely identified; no assets were uploaded");
  }
  // A retry can intentionally switch macOS back to manual updates. Never
  // leave a previous channel file pointing to newly replaced unsigned ZIPs.
  for (const asset of release?.assets || []) {
    if (/^[A-Za-z0-9._-]+-(?:mac|linux)\.yml$/.test(asset.name) && !result.files.includes(asset.name))
      run(["release", "delete-asset", tag, asset.name, "--yes", "--repo", repo]);
  }
  // No publish/edit call: reruns replace only this run's validated CI assets.
  const output = path.resolve(env.RELEASE_OUTPUT || ".release-assets");
  run(["release", "upload", tag, ...result.files.map(name => path.join(output, name)), "--repo", repo, "--clobber"]);
  console.log(JSON.stringify({ tag, draft: true, ...result })); return result;
}
if (require.main === module) prepareDraft().catch(error => { console.error(error.message); process.exitCode = 1; });
module.exports = { prepareDraft };
