"use strict";
(function(root,factory){const api=factory();if(typeof module==="object"&&module.exports)module.exports=api;else root.LinuxNotificationRouting=api;})(typeof globalThis!=="undefined"?globalThis:this,function(){
  const presets={auto:"Linux Automatic",decky:"Steam Decky",system:"System Notifications"};
  const profiles=["main","rare","platinum","xenia","x360recomp","ps3recomp","ps4recomp","rpcs3","shadps4","kytyps5","playtime"];
  const key=profile=>profile==="main"?"preset":`${profile}Preset`;
  const method=value=>Object.keys(presets).find(name=>presets[name].toLowerCase()===String(value||"").trim().toLowerCase())||"";
  function migrate(prefs,platform){
    if(platform==="linux"&&(!prefs||typeof prefs!=="object"||Array.isArray(prefs)))prefs={};
    if(platform!=="linux"||prefs.linuxNotificationRoutingVersion===1)return prefs;
    const result={...prefs,linuxNotificationRoutingVersion:1};
    const legacy=prefs.linuxNotificationMethod;
    if(!["auto","decky","system"].includes(legacy))return result;
    const fallback={...prefs.linuxNotificationFallbacks};
    for(const profile of profiles){const field=key(profile);const original=prefs[field]||prefs.preset||"default";fallback[field]=method(original)?"default":original;result[field]=presets[legacy];}
    fallback.progressNotificationMethod=prefs.progressNotificationMethod||"animated";
    result.progressNotificationMethod=legacy;result.linuxNotificationFallbacks=fallback;
    return result;
  }
  function selected(data,prefs,kind="achievement",gameMode=false){
    if(data.usePresetLayout===true)return "animated";
    const profile=data.notificationProfile||(kind==="playtime"?"playtime":data.isPlatinum?"platinum":data.usesRareProfile?"rare":"main");
    const value=kind==="progress"?data.notificationMethod||prefs.progressNotificationMethod:data.preset||prefs[key(profile)]||prefs.preset;
    let chosen=data.linuxDeliveryMethod||(kind==="progress"?["auto","decky","system"].includes(value)?value:"animated":method(value)||"animated");
    if(chosen==="auto")chosen=gameMode?"decky":"animated";
    return chosen;
  }
  function fallback(preset,profile,prefs){
    if(!method(preset))return preset||"default";
    const value=prefs.linuxNotificationFallbacks?.[key(profile)]||"default";
    return method(value)||["native windows","game bar notifications"].includes(String(value).trim().toLowerCase())?"default":value;
  }
  function prepare(data,prefs){
    if(!method(data.preset)||data.usePresetLayout)return data;
    return {...data,linuxDeliveryMethod:method(data.preset),preset:fallback(data.preset,data.notificationProfile||"main",prefs)};
  }
  return {presets,profiles,key,method,migrate,selected,fallback,prepare};
});
