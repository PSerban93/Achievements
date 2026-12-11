"use strict";
(function(root){
  let attached=false,playtime,busy=false,revision=0,playtimeSaved="default";
  const routing=root.LinuxNotificationRouting;
  const t=(key,fallback)=>root.i18nUi?.getString(key,fallback)||fallback;
  const labels={auto:["artwork.automatic","Automatic"],decky:["platform.linux.decky","Steam / Decky"],system:["platform.linux.system","System notifications"]};
  // Keep stored Automatic values representable without offering them for new
  // selections. Hiding AND disabling also excludes them from controller cycling.
  function legacyOption(option,method){if(method==="auto"){option.hidden=true;option.disabled=true;}}
  function refresh(){
    if(!attached)return;
    for(const select of document.querySelectorAll('select[id$="PresetDropdown"], #presetDropdown, #settings-presetDropdown')){
      for(const option of select.options){const method=routing.method(option.value);if(!method)continue;legacyOption(option,method);const text=t(...labels[method]);if(option.textContent!==text){option.value=option.value;option.textContent=text;}option.dataset.i18n=labels[method][0];}
      if(select.id==="settings-progressPresetDropdown")continue;
      const special=!!routing.method(select.value);
      const prefix=select.id==="presetDropdown"?null:select.id==="settings-presetDropdown"?"":select.id.slice("settings-".length,-"PresetDropdown".length);
      if(prefix===null)continue;
      for(const id of [`settings-${prefix?prefix+"Position":"position"}Dropdown`,`settings-${prefix?prefix+"Scale":"scale"}Slider`,`settings-${prefix?prefix+"SanPreset":"sanPreset"}Dropdown`]){
        document.getElementById(id)?.closest(".settings-control, .settings-slider")?.classList.toggle("linux-delivery-hidden",special);
      }
      const profile=prefix||"main";document.querySelector(`[data-notification-placement-profile="${profile}"]`)?.classList.toggle("linux-delivery-hidden",special);
    }
    if(playtime?.options[0]){const text=t("platform.linux.animated","Achievements presets");if(playtime.options[0].textContent!==text)playtime.options[0].textContent=text;}
    const progress=document.getElementById("settings-progressNotificationMethodDropdown");
    if(progress){for(const option of progress.options)if(labels[option.value]){legacyOption(option,option.value);const text=t(...labels[option.value]);if(option.textContent!==text)option.textContent=text;}}
  }
  async function hydrate(){
    refresh();if(!playtime||busy||document.activeElement===playtime)return;
    const current=++revision;const prefs=await root.api.loadPreferences();if(current!==revision||busy)return;
    playtime.value=playtimeSaved=prefs.playtimePreset||"default";
    const progress=document.getElementById("settings-progressNotificationMethodDropdown");if(progress&&document.activeElement!==progress)progress.value=prefs.progressNotificationMethod||"animated";
    refresh();
  }
  async function attach(){
    if(attached||root.platformApi?.platform!=="linux")return;
    const prefs=await root.api.loadPreferences();if(attached)return;attached=true;
    const style=document.createElement("style");style.textContent=".linux-delivery-hidden{display:none!important}";document.head.append(style);
    const progress=document.getElementById("settings-progressNotificationMethodDropdown");
    for(const method of Object.keys(labels)){const option=document.createElement("option");option.value=method;option.textContent=t(...labels[method]);legacyOption(option,method);progress?.append(option);}
    if(progress)progress.value=prefs.progressNotificationMethod||"animated";
    const row=document.createElement("div");row.className="settings-control";
    const label=document.createElement("label");playtime=document.createElement("select");playtime.id="settings-playtimePresetDropdown";label.htmlFor=playtime.id;label.dataset.i18n="platform.decky.method";label.textContent=t("platform.decky.method","Notification method");
    for(const [value,text]of [["default",t("platform.linux.animated","Achievements presets")],...Object.entries(routing.presets).map(([method,value])=>[value,t(...labels[method])])]){const option=document.createElement("option");option.value=value;option.textContent=text;legacyOption(option,routing.method(value));playtime.append(option);}
    playtime.value=playtimeSaved=prefs.playtimePreset||"default";row.append(label,playtime);document.getElementById("settings-playtimeNotificationTitle")?.after(row);
    if(!row.isConnected)document.getElementById("settings-playtimeNotificationControls")?.prepend(row);
    playtime.addEventListener("change",async()=>{busy=true;revision++;playtime.disabled=true;try{await root.api.savePreferences({playtimePreset:playtime.value});playtimeSaved=playtime.value;}catch(error){playtime.value=playtimeSaved;console.warn("Linux notification preference could not be saved",error);root.showNotification?.(error.message,"#f44336");}finally{busy=false;playtime.disabled=false;refresh();}});
    document.addEventListener("change",event=>{if(event.target.matches?.('select[id$="PresetDropdown"], #presetDropdown, #settings-presetDropdown'))refresh();});
    const observer=new MutationObserver(refresh);observer.observe(document.getElementById("notificationTab"),{childList:true,subtree:true});
    // The main config preset selector is outside Notifications and can be
    // repopulated after Settings has attached, including on config changes.
    const mainPresets=document.getElementById("presetDropdown");if(mainPresets)observer.observe(mainPresets,{childList:true,subtree:true});
    root.addEventListener("pagehide",()=>observer.disconnect(),{once:true});refresh();
  }
  root.LinuxNotificationControls={attach,refresh:()=>{void (attached?hydrate():attach()).catch(console.warn);},localize:refresh};
})(window);
