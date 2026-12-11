"use strict";
const path = require("path");

// Native modules and signing must be prepared on the target OS. Calling this
// from Windows must not quietly produce an untested Linux/macOS package.
function platformConfig(platform, packaged = true) {
  const pkg = require("../package.json");
  const files = [...pkg.build.files,
    "!**/node_modules/@vscode/windows-process-tree/**", "!**/node_modules/node-pty/**", "!**/node_modules/uiohook-napi/**",
    "!utils/native/**", "!utils/vendor/replay-media/**"];
  const extraResources = pkg.build.extraResources.filter(item => !/schema_parse|icon\.ico/.test(item.from));
  const common = { files, extraResources, npmRebuild: true };
  // Linux packages exclude the three Windows integration modules above.
  // File filters are applied after @electron/rebuild; rebuilding the entire
  // installed tree would still compile unused uiohook/X11 sources. Koffi uses
  // Node-API prebuilds installed by npm ci and is checked by beforePack instead.
  // Supported by electron-builder 26.18: static runtime avoids a host libfuse2
  // dependency. Mounting still needs /dev/fuse; extract-and-run remains available.
  if (platform === "linux") return { ...common, npmRebuild: false,
    toolsets: { ...pkg.build.toolsets, appimage: "1.0.3" }, linux: {
    files, target: packaged ? ["AppImage", "tar.gz"] : ["dir"], icon: "assets/icon.png", category: "Game",
    executableName: "achievements", syncDesktopName: true,
    desktop: { entry: { StartupWMClass: pkg.desktopName.replace(/\.desktop$/, "") } },
    artifactName: "${productName}-${version}-linux-${arch}.${ext}",
  }, extraResources: [...extraResources, { from: "tools/schema_parse_linux.tar.gz", to: "tools/schema_parse_linux.tar.gz" },
    { from: "tools/schema_parse_linux.provenance.json", to: "tools/schema_parse_linux.provenance.json" },
    { from: "utils/vendor/linux-recorder", to: "linux-recorder" }] };
  if (platform === "darwin") {
    const signing = require("./macos-signing-policy").macosSigningPolicy(process.env, packaged);
    // Rebuild runs before file exclusions and would compile Windows-only
    // integrations such as node-pty. Koffi uses its Node-API prebuild from
    // npm ci; beforePack verifies that it can load on this Mac.
    return { ...common, ...signing.config, npmRebuild: false, mac: {
    ...signing.config.mac,
    files, target: packaged ? ["dmg", "zip"] : ["dir"], icon: "assets/icon.png", category: "public.app-category.games",
    minimumSystemVersion: "13.0",
    artifactName: "${productName}-${version}-mac-${arch}.${ext}",
    extendInfo: { NSAudioCaptureUsageDescription: "Achievements uses system audio when you enable recording.", NSScreenCaptureUsageDescription: "Achievements records the notification screen when you enable recording." },
  }, extraResources: [...extraResources,
    { from: `tools/schema_parse_macos_${process.arch}.tar.gz`, to: `tools/schema_parse_macos_${process.arch}.tar.gz` },
    { from: `tools/schema_parse_macos_${process.arch}.provenance.json`, to: `tools/schema_parse_macos_${process.arch}.provenance.json` },
    { from: `utils/vendor/macos-native/${process.arch}`, to: "macos-native" }] };
  }
  throw new Error("Use the existing Windows build commands on Windows.");
}
async function main() {
  const platform = process.argv[2];
  if (!["linux", "darwin"].includes(platform) || platform !== process.platform) throw new Error("Build on the target OS: linux or darwin.");
  if (platform === "darwin") {
    require("./macos-signing-policy").prepareMacosSigningEnvironment(process.env, !process.argv.includes("--dir"));
  }
  const { build, Platform, Arch } = require("electron-builder");
  const dir = process.argv.includes("--dir");
  const archArg = process.argv.find(value => value.startsWith("--arch="))?.slice(7) || process.arch;
  if (!["x64", "arm64"].includes(archArg) || platform === "linux" && archArg !== "x64") throw new Error("Unsupported build architecture");
  if (platform === "linux" && !dir) require("./build-decky-plugin").main();
  if (platform === "darwin") await require("./prepare-macos").prepare({ arch: archArg });
  // Common checks run on all targets; Windows binary checks stay Windows-only.
  require("./verify-x360-lzx").verifyX360Lzx();
  if (platform === "linux") {
    await require("./verify-schema-parse-linux").verify();
    await require("./prepare-linux-recorder").prepare();
  }
  const artifacts = await build({ projectDir: path.resolve(__dirname, ".."), publish: "never",
    targets: (platform === "linux" ? Platform.LINUX : Platform.MAC).createTarget(dir ? ["dir"] : platform === "linux" ? ["AppImage", "tar.gz"] : ["dmg", "zip"], archArg === "arm64" ? Arch.arm64 : Arch.x64),
    config: platformConfig(platform, !dir),
  });
  if (platform === "darwin" && !dir) {
    const fs = require("fs"), pkg = require("../package.json");
    const output = path.resolve(__dirname, "..", pkg.build.directories?.output || "dist");
    for (const ext of ["dmg", "zip"]) {
      const file = path.join(output, `${pkg.build.productName}-${pkg.version}-mac-${archArg}.${ext}`);
      const stat = fs.statSync(file, { throwIfNoEntry: false });
      if (!Array.isArray(artifacts) || !artifacts.some(artifact => path.resolve(artifact) === file) || !stat?.isFile() || stat.size <= 1024) {
        throw new Error(`macOS build finished without creating a valid ${ext.toUpperCase()} package: ${file}`);
      }
    }
  }
}
if (require.main === module) main().catch(error => {
  console.error(error.message);
  process.exitCode = error.exitCode || 1;
  // Builder cleanup hooks must not replace a failed package build's exit code.
  if (process.argv[2] === "darwin") process.on("exit", () => { process.exitCode = error.exitCode || 1; });
});
module.exports = { platformConfig, main };
