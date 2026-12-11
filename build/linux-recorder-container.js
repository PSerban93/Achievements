"use strict";
const path = require("path");
const { randomUUID, createHash } = require("crypto");
const { createContext, isAtomicHost, isContainer, inspectDependencies } = require("./linux-recorder-dependencies");
const IMAGE = "docker.io/library/node:24-bookworm";

// Only compile the helper here. Electron and recording still run on the real
// desktop, with its GPU drivers/portal. Never layer/downgrade Bazzite libraries.
function prepareInContainer(project, options = {}) {
  const context = createContext(options);
  if (context.platform !== "linux" || context.arch !== "x64" || isContainer(context)) return false;
  const mode = context.env.ACHIEVEMENTS_LINUX_RECORDER_BUILD || "auto";
  if (!["auto", "host", "container"].includes(mode)) throw Error("Invalid ACHIEVEMENTS_LINUX_RECORDER_BUILD (auto, host or container)");
  if (mode === "host" || mode === "auto" && (!isAtomicHost(context) || !inspectDependencies(context).length)) return false;
  if (context.env.ACHIEVEMENTS_AUTO_INSTALL_BUILD_DEPS === "0") return false;
  if (context.uid <= 0 || context.gid < 0) throw Error("Run the isolated Linux recorder build as your desktop user, without sudo.");
  const version = context.spawn("podman", ["--version"], { encoding: "utf8", timeout: 10000, shell: false, env: context.env });
  if (version.error || version.status !== 0) throw Error("The isolated Linux recorder build requires Podman. On Bazzite, use its development/container tools or a prepared AppImage. No host packages were changed.");
  const directory = context.io.realpathSync(project);
  if (!path.posix.isAbsolute(directory) || /[,:\0\r\n]/.test(directory)) throw Error("Use a Linux project directory without commas, colons or line breaks for the isolated build.");
  context.log("Preparing Linux recorder in an isolated Debian build container. The first run downloads its image and build packages; Bazzite GPU/system packages are unchanged.");
  const dependencies = context.io.readFileSync(path.join(__dirname, "linux-recorder-dependencies.js"), "utf8");
  const dockerfile = `FROM ${IMAGE}\nCOPY linux-recorder-dependencies.js /tmp/linux-recorder-dependencies.js\nRUN node /tmp/linux-recorder-dependencies.js && rm /tmp/linux-recorder-dependencies.js && rm -rf /var/lib/apt/lists/*\n`;
  const fingerprint = createHash("sha256").update(dockerfile).update(dependencies).digest("hex").slice(0, 24);
  const image = "localhost/achievements-recorder-build:" + fingerprint;
  const present = context.spawn("podman", ["image", "exists", image], { shell: false, timeout: 10000, env: context.env });
  if (present.error || present.status !== 0) {
    const buildContext = path.posix.join(directory, "dist/.cache/linux-recorder-image");
    context.io.mkdirSync(buildContext, { recursive: true });
    context.io.writeFileSync(path.posix.join(buildContext, "Dockerfile"), dockerfile);
    context.io.writeFileSync(path.posix.join(buildContext, "linux-recorder-dependencies.js"), dependencies);
    const build = context.spawn("podman", ["build", "--force-rm", "--tag", image, buildContext], { stdio: "inherit", shell: false, timeout: 15 * 60_000, env: context.env });
    if (build.error || build.status !== 0) throw Error(`Linux recorder build-image preparation failed (${build.error?.message || build.signal || build.status}). No host graphics packages were changed.`);
  }
  const name = "achievements-recorder-build-" + randomUUID();
  const args = ["run", "--rm", "--name=" + name, "--init", "--timeout=1800", "--pull=never", "--userns=keep-id", `--user=${context.uid}:${context.gid}`,
    "--security-opt=label=disable", "--volume", directory + ":/workspace:rw", "--workdir=/workspace",
    "--env=ACHIEVEMENTS_LINUX_RECORDER_BUILD=host", "--env=ACHIEVEMENTS_LINUX_RECORDER_CONTAINER_CACHE=1",
    image, "node", "build/prepare-linux-recorder.js"];
  const result = context.spawn("podman", args, { stdio: "inherit", shell: false, timeout: 31 * 60_000, env: context.env });
  if (result.error || result.status !== 0) {
    // Only remove this invocation's unique container, never another build.
    context.spawn("podman", ["rm", "--force", name], { stdio: "ignore", shell: false, timeout: 15000, env: context.env });
    throw Error(`Isolated Linux recorder build failed (${result.error?.message || result.signal || result.status}). Check the Podman/build output above. No fallback will replace host graphics libraries.`);
  }
  context.log("Isolated Linux recorder build finished; verifying the helper on this host.");
  return true;
}
module.exports = { prepareInContainer, IMAGE };
