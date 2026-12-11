"use strict";

async function prepareDevelopmentStart({ platform = process.platform, arch = process.arch, prepare } = {}) {
  if (platform === "darwin") {
    try { await (prepare || require("./prepare-macos").prepare)({ arch }); }
    catch (error) { console.warn(`macOS native preparation failed: ${error.message}\nRun npm run prepare:mac after installing the documented build prerequisites. Starting with available fallbacks.`); }
    return;
  }
  if (platform !== "linux" || arch !== "x64") return;
  await (prepare || require("./prepare-linux-recorder").prepare)();
}
if (require.main === module) prepareDevelopmentStart().catch(error => {
  console.error(error.message);
  process.exitCode = error.exitCode || 1;
});
module.exports = { prepareDevelopmentStart };
