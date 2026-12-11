"use strict";
(function (root) {
  async function attach() {
    if(root.platformApi?.platform!=="linux")return {refresh(){}};
    await root.LinuxNotificationControls?.attach();
    const document=root.document, api=root.platformApi;
    const t=(key,fallback)=>{const value=root.i18nUi?.getString(key,fallback);return typeof value==="string"&&value&&value!==key?value:fallback;};
    let prefs=await root.api.loadPreferences(),busy=false,refreshRevision=0;
    const labels=[];
    const translate=(node,key,fallback)=>{labels.push({node,key,fallback});node.dataset.i18n=key;node.textContent=t(key,fallback);};
    const container=document.createElement("div");container.className="linux-recording-controls";
    const heading=document.createElement("h4");translate(heading,"platform.linux.recorder","Built-in Linux recorder");container.append(heading);
    const hint=document.createElement("p");hint.className="settings-description";translate(hint,"platform.linux.recordHint","Records the selected screen and system audio. Grant screen-sharing permission before playing. Clips use SDR MP4; recording continues without audio if it is unavailable. Select the full notification monitor, not a custom region.");container.append(hint);
    const inputs=new Map();
    async function commit(key,value,field){
      refreshRevision++;
      field.disabled=true;
      try{const saved=await root.api.savePreferences({[key]:value});prefs={...prefs,...saved};field.type==="checkbox"?field.checked=prefs[key]===true:field.value=String(prefs[key]??value);}
      catch(error){status.textContent=error.message;field.type==="checkbox"?field.checked=prefs[key]===true:field.value=String(prefs[key]??"");}
      finally{field.disabled=false;}
    }
    function field(key,labelKey,fallback,type,options,initial){
      const row=document.createElement("div"),label=document.createElement("label"),input=document.createElement(type==="select"?"select":"input");
      input.id="settings-"+key;label.htmlFor=input.id;translate(label,labelKey,fallback);
      row.className=type==="checkbox"?"checkbox-control":"settings-control";
      if(type!=="select")input.type=type;
      if(type==="select")for(const [value,text] of options){const option=document.createElement("option");option.value=String(value);option.textContent=text;input.append(option);}
      if(type==="number"){input.min="0";input.max="60";input.step="1";input.style.width="90px";}
      if(type==="checkbox"){input.checked=prefs[key]===true;row.append(input,label);}else{input.value=String(prefs[key]??initial);row.append(label,input);}
      input.addEventListener("change",()=>void commit(key,type==="checkbox"?input.checked:type==="number"||key!=="linuxNotificationMethod"?Number(input.value):input.value,input));
      inputs.set(key,input);container.append(row);return input;
    }
    field("linuxRecordingEnabled","platform.linux.enable","Enable recording","checkbox",null,false);
    field("linuxRecordFps","label.settings-recordFps","Recording FPS:","select",[[30,"30 FPS"],[60,"60 FPS"]],30);
    field("linuxRecordBeforeSeconds","recordReplay.before","Seconds before the notification:","number",null,10);
    field("linuxRecordAfterSeconds","recordReplay.after","Seconds after the notification:","number",null,10);
    field("linuxRecordMaxWidth","platform.linux.width","Maximum recording width","select",[[1280,"1280 px"],[1920,"1920 px"],[2560,"2560 px"],[3840,"3840 px"]],1920);
    const actions=document.createElement("div");actions.className="folders-management-actions";
    const check=document.createElement("button"),test=document.createElement("button");check.type=test.type="button";
    translate(check,"platform.linux.check","Check recording setup");translate(test,"platform.linux.testRecord","Save a test recording");actions.append(check,test);container.append(actions);
    const status=document.createElement("p");status.className="settings-description";status.setAttribute("role","status");status.setAttribute("data-i18n-dynamic","");container.append(status);
    function showStatus(key,fallback,details="") {
      const label=document.createElement("span");label.dataset.i18n=key;label.textContent=t(key,fallback);
      status.replaceChildren(label);if(details)status.append(document.createTextNode(details));
    }
    const player=document.createElement("video");player.controls=true;player.preload="metadata";player.hidden=true;player.style.cssText="display:none;max-width:100%;max-height:300px";container.append(player);
    const savedFile=document.createElement("div"),savedLabel=document.createElement("span"),savedPath=document.createElement("code"),reveal=document.createElement("button");
    savedFile.hidden=true;savedFile.className="settings-description";savedPath.style.overflowWrap="anywhere";reveal.type="button";
    translate(savedLabel,"artwork.saved","Saved");translate(reveal,"enabler.openFolder","Open folder");savedFile.append(savedLabel,document.createTextNode(": "),savedPath,document.createElement("br"),reveal);container.append(savedFile);
    reveal.addEventListener("click",async()=>{reveal.disabled=true;try{const result=await api.revealRecorderTest();if(!result.ok)status.textContent=result.error||result.code;}catch(error){status.textContent=error.message;}finally{reveal.disabled=false;}});
    async function inspect(recordTest){
      if(busy)return;busy=true;check.disabled=test.disabled=true;showStatus("platform.linux.checking","Checking screen capture…");
      if(recordTest){player.pause();player.hidden=true;player.style.display="none";savedFile.hidden=true;}
      try{
        const result=await api.checkRecorder(recordTest);
        if(result.code==="recorder-session-active")showStatus("platform.linux.testSessionActive","Close the active config or turn off recording before saving a test recording.");
        else if(result.ok)showStatus("platform.linux.ready","Recorder ready",": "+(result.encoder||"")+" · "+(result.width||"")+"×"+(result.height||"")+" · "+(result.fps||"")+" FPS"+(result.code?" · "+result.code:""));
        else showStatus("platform.linux.failed","Recorder not ready",": "+(result.error||result.code||""));
        if(result.testUrl){player.src=result.testUrl;player.hidden=false;player.style.display="block";savedPath.textContent=result.testPath||"";savedFile.hidden=!result.testPath;}
      }catch(error){status.textContent=error.message;}finally{busy=false;check.disabled=test.disabled=false;}
    }
    check.addEventListener("click",()=>void inspect(false));test.addEventListener("click",()=>void inspect(true));
    const records=document.getElementById("settings-recordsControls");records?.insertBefore(container,records.querySelector("summary")?.nextSibling||null);

    const notifications=document.createElement("div");notifications.className="settings-section linux-notification-controls";
    const deckyHint=document.createElement("p");deckyHint.className="settings-description";translate(deckyHint,"platform.linux.deckyHint","Steam / Decky requires the separate plugin and a running Steam interface. Choose the notification method separately for each profile.");notifications.append(deckyHint);
    const deckyActions=document.createElement("div");deckyActions.className="folders-management-actions";
    const connection=document.createElement("button"),notice=document.createElement("button");connection.type=notice.type="button";
    translate(connection,"platform.linux.connection","Check Decky connection");translate(notice,"platform.linux.testNotification","Test Steam / Decky notification");
    const deckyStatus=document.createElement("p");deckyStatus.setAttribute("role","status");deckyStatus.setAttribute("data-i18n-dynamic","");
    connection.addEventListener("click",async()=>{connection.disabled=true;try{const state=await api.deckyStatus();deckyStatus.textContent=t(state.ready?"platform.linux.connected":"platform.linux.disconnected",state.ready?"Decky connected":"Open Steam/Decky and enable the integration.");}catch(error){deckyStatus.textContent=error.message;}finally{connection.disabled=false;}});
    notice.addEventListener("click",async()=>{notice.disabled=true;try{const state=await api.testDeckyNotification();deckyStatus.textContent=t(state.ok?"platform.linux.connected":"platform.linux.disconnected",state.ok?"Decky connected":"Open Steam/Decky and enable the integration.");}catch(error){deckyStatus.textContent=error.message;}finally{notice.disabled=false;}});
    deckyActions.append(connection,notice);notifications.append(deckyActions,deckyStatus);
    document.querySelector("#notificationTab > div")?.prepend(notifications);
    document.addEventListener("visibilitychange",()=>{if(document.hidden)player.pause();});
    return {refresh(){
      for(const {node,key,fallback}of labels)node.textContent=t(key,fallback);
      const revision=++refreshRevision;
      if(container.contains(document.activeElement)||notifications.contains(document.activeElement))return;
      void root.api.loadPreferences().then(value=>{if(revision!==refreshRevision)return;prefs=value;for(const [key,node]of inputs)node.type==="checkbox"?node.checked=prefs[key]===true:node.value=String(prefs[key]??(key==="linuxNotificationMethod"?"auto":key==="linuxRecordFps"?30:key==="linuxRecordMaxWidth"?1920:10));}).catch(error=>{status.textContent=error.message;});
    }};
  }
  root.AchievementsLinuxRecording={attach};
})(typeof window!=="undefined"?window:globalThis);
