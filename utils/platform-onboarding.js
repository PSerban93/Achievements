"use strict";
(() => {
  let section, add, hint, status, callbacks, busy = false;
  const text = (key, fallback) => window.i18nUi?.getString(key, fallback) || fallback;
  function localize() {
    if (!section) return;
    add.textContent = text("platform.addPrefix", "Add prefix…");
    hint.textContent = text("platform.onboardingPrefixHint", "Missing a Wine / Proton game? Add its prefix, without selecting drive_c. The folder list will be searched again before you choose what to monitor.");
  }
  function setBusy(value) { busy = value === true; if (add) add.disabled = busy; }
  async function prepare(options) {
    const capabilities = await window.platformApi?.capabilities();
    if (!capabilities || capabilities.platform === "win32") return;
    callbacks = options;
    if (!section) {
      section = document.createElement("div"); section.className = "platform-onboarding-prefix";
      hint = document.createElement("p"); hint.className = "settings-description";
      add = document.createElement("button"); add.type = "button";
      status = document.createElement("p"); status.setAttribute("role", "status");
      section.append(hint, add, status);
      document.getElementById("bootOnboardingHint")?.after(section);
      add.addEventListener("click", async () => {
        if (busy) return;
        const current = callbacks;
        current.setBusy(true);
        try {
          status.textContent = "";
          const result = await window.platformApi.addPrefix();
          if (result?.cancelled) return;
          if (!result?.ok) throw new Error(text("platform.invalidPrefix", "Choose a Wine prefix containing drive_c and user.reg."));
          await current.rediscover();
        } catch (error) { status.textContent = error.message; }
        finally { current.setBusy(false); }
      });
    }
    localize(); section.hidden = false; setBusy(false);
  }
  function hide() { if (section) section.hidden = true; }
  window.PlatformOnboarding = { prepare, setBusy, hide, localize };
})();
