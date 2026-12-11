"use strict";
const fs = require("fs"), path = require("path"), { spawnSync } = require("child_process");
const AdmZip = require("adm-zip");
const { createHash } = require("crypto");
const root = path.resolve(__dirname, "../integrations/decky");
function ensureDependencies({ pluginRoot = root, run = spawnSync, npmCli = process.env.npm_execpath } = {}) {
  const manifest = fs.readFileSync(path.join(pluginRoot, "package.json"));
  const lock = fs.readFileSync(path.join(pluginRoot, "package-lock.json"));
  const fingerprint = createHash("sha256").update(manifest).update(lock).digest("hex");
  const marker = path.join(pluginRoot, "node_modules/.achievements-build-deps");
  const tools = ["typescript/bin/tsc", "rollup/dist/bin/rollup", "@decky/rollup/package.json", "@decky/ui/package.json", "@decky/api/package.json"];
  let saved = "";
  try { saved = fs.readFileSync(marker, "utf8"); } catch {}
  if (saved === fingerprint && tools.every(file => fs.existsSync(path.join(pluginRoot, "node_modules", file)))) return;
  if (!npmCli || !fs.existsSync(npmCli)) throw new Error("Run npm run build:decky to prepare the plugin's build dependencies automatically.");
  console.log("Preparing Decky plugin build dependencies...");
  const result = run(process.execPath, [npmCli, "ci", "--prefix", pluginRoot, "--include=dev", "--include=optional", "--ignore-scripts", "--no-audit", "--no-fund"], { cwd: pluginRoot, stdio: "inherit" });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`Decky dependency installation failed (exit ${result.status}); the plugin ZIP was not rebuilt.`);
  if (!tools.every(file => fs.existsSync(path.join(pluginRoot, "node_modules", file)))) throw new Error("Decky build dependencies are incomplete after npm ci.");
  fs.writeFileSync(marker, fingerprint);
}
function main() {
  ensureDependencies();
  const commands = [
    [require.resolve("typescript/bin/tsc", { paths: [root] }), "--noEmit"],
    [path.join(path.dirname(require.resolve("rollup/package.json", { paths: [root] })), "dist/bin/rollup"), "-c"],
  ];
  for (const args of commands) {
    const result = spawnSync(process.execPath, args, { cwd: root, stdio: "inherit" });
    if (result.error) throw result.error;
    if (result.status !== 0) throw new Error("Decky plugin build failed");
  }
  const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
  const zip = new AdmZip();
  for (const file of ["main.py", "plugin.json", "package.json", "dist/index.js", "README.md"]) {
    const source = path.join(root, file);
    if (!fs.statSync(source).isFile()) throw new Error(`Missing Decky artifact: ${file}`);
    zip.addFile("Achievements/" + file, fs.readFileSync(source));
  }
  const destination = path.resolve(__dirname, `../dist/Achievements-Decky-${pkg.version}.zip`);
  fs.mkdirSync(path.dirname(destination), { recursive: true }); zip.writeZip(destination);
  console.log(destination);
}
if (require.main === module) try { main(); } catch (error) { console.error(error.message); process.exitCode = 1; }
module.exports = { main, ensureDependencies };
