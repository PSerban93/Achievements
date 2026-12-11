import { useEffect, useMemo, useRef, useState } from "react";
import { DialogButton, Dropdown, Focusable, TextField, staticClasses } from "@decky/ui";
import { callable, definePlugin } from "@decky/api";
import { FaTrophy, FaThumbtack, FaLock, FaCheck, FaSyncAlt, FaDesktop, FaExternalLinkAlt } from "react-icons/fa";
import { startNotifications } from "./notifications";
import { filterValues, getFilter, selectFilter, type AchievementFilter } from "./filters";

type Row = { id: string; title: string; description: string; unlocked: boolean; unlockTime: number; pinned: boolean; rarity: number | null; trophyType: string; icon?: string; progress: { current: number; maximum: number; percent: string } | null };
type Snapshot = { config: { name: string; title: string; platform: string; icon?: string } | null; achievements: Row[]; progress?: { unlocked: number; total: number }; playtimeMs?: number; playtimeLabel?: string; total: number; labels?: Record<string,string> };
type Response = { ok: boolean; error?: string; result?: unknown };
const request = callable<[method: string, params: Record<string, unknown>], Response>("request");
const fallback: Record<string,string> = {app:"Open application",overlay:"Show overlay",refresh:"Refresh",search:"Search achievements",all:"All",locked:"Locked",unlocked:"Unlocked",pinned:"Pinned",pin:"Pin",unpin:"Unpin",previous:"Previous",next:"Next",loading:"Loading…",disconnected:"Achievements is disconnected",empty:"No achievements match the selected filter.",noConfig:"Select a game configuration to view achievements"};
const css=`
.ach-decky{box-sizing:border-box;width:100%;min-width:0;padding:8px 12px 16px;font-size:13px;line-height:1.4;color:inherit}.ach-decky *{box-sizing:border-box}.ach-decky p{margin:0}
.ach-decky .ad-heading{display:flex;align-items:center;gap:10px;margin-bottom:10px;min-width:0}.ach-decky .ad-game{width:44px;height:44px;object-fit:cover;border-radius:5px;flex-shrink:0}
.ach-decky .ad-title{font-size:16px;font-weight:650;line-height:1.3;overflow-wrap:anywhere}.ach-decky .ad-meta{font-size:11px;opacity:.75;display:flex;flex-wrap:wrap;gap:4px 9px;margin-top:3px}.ach-decky .ad-fill{min-width:0;flex:1}
.ach-decky .ad-actions{display:flex;gap:6px;margin:8px 0 12px}.ach-decky .ad-button{min-width:0!important;min-height:32px!important;height:32px!important;padding:5px 8px!important;font-size:12px!important;line-height:20px!important;flex:1;margin:0!important}
.ach-decky .ad-action-label{display:inline-block;max-width:calc(100% - 18px);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;vertical-align:bottom}.ach-decky .ad-controls label,.ach-decky .ad-controls [class*=FieldLabel]{font-size:12px!important;line-height:1.3!important}.ach-decky .ad-button svg{vertical-align:-2px;margin-right:5px}.ach-decky .ad-icon-button{flex:0 0 34px;padding:5px!important}.ach-decky .ad-icon-button svg{margin:0}
.ach-decky .ad-controls{display:grid;gap:7px;margin-bottom:12px}.ach-decky .ad-controls input{font-size:13px!important;min-width:0!important;width:100%;max-width:100%;height:34px!important;padding:6px 9px!important}.ach-decky .ad-controls [class*=Dropdown]{font-size:12px!important;min-width:0;max-width:100%}
.ach-decky .ad-list{display:flex;flex-direction:column;gap:7px}.ach-decky .ad-row{padding:9px;border-radius:6px;background:rgba(255,255,255,.045);outline:2px solid transparent;outline-offset:-2px;min-width:0;cursor:pointer}
.ach-decky .ad-group{display:flex;flex-direction:column;gap:7px;min-width:0}.ach-decky .ad-group+.ad-group{margin-top:7px}.ach-decky .ad-group-title{display:flex;align-items:center;gap:6px;margin:0 0 2px;font-size:12px;font-weight:650;line-height:1.4;color:#aebdcb;overflow-wrap:anywhere}.ach-decky .ad-group-title svg{flex-shrink:0}
.ach-decky .ad-row:hover,.ach-decky .ad-focus{background:rgba(255,255,255,.09);outline-color:#67baf0}.ach-decky .ad-pinned{border-left:3px solid #67baf0}.ach-decky .ad-row-top{display:flex;gap:9px;align-items:flex-start;min-width:0}
.ach-decky .ad-ach-icon{width:40px;height:40px;border-radius:4px;object-fit:cover;flex-shrink:0}.ach-decky .ad-icon-placeholder{display:flex;align-items:center;justify-content:center;background:rgba(255,255,255,.08);color:#aebdcb}.ach-decky .ad-locked{filter:grayscale(1);opacity:.8}
.ach-decky .ad-name{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;font-size:14px;font-weight:600;line-height:1.3;overflow-wrap:anywhere}.ach-decky .ad-description{font-size:12px;line-height:1.45;margin-top:4px;opacity:.75;overflow-wrap:anywhere;white-space:pre-line}.ach-decky .ad-expanded .ad-name{-webkit-line-clamp:unset}.ach-decky .ad-clamp{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.ach-decky .ad-pin{flex:0 0 27px!important;min-width:27px!important;width:27px!important;min-height:27px!important;height:27px!important;margin:0!important;padding:3px!important;font-size:12px!important;line-height:20px!important;background:transparent}.ach-decky .ad-pin svg{vertical-align:middle}
.ach-decky .ad-badge{display:inline-flex;align-items:center;gap:4px;white-space:nowrap}.ach-decky .ad-platinum{color:#b7e7ff}.ach-decky .ad-gold{color:#eecb74}.ach-decky .ad-silver{color:#d5dce4}.ach-decky .ad-bronze{color:#d6a17f}
.ach-decky .ad-progress{height:3px;overflow:hidden;background:rgba(255,255,255,.12);border-radius:3px;margin-top:7px}.ach-decky .ad-progress>div{height:100%;background:#67baf0}.ach-decky .ad-error{font-size:12px;overflow-wrap:anywhere;color:#edb4a8;margin-bottom:10px}
.ach-decky .ad-pagination{display:flex;gap:7px;align-items:center;margin-top:12px}.ach-decky .ad-count{font-size:11px;opacity:.65;white-space:nowrap}.ach-decky .ad-empty{font-size:13px;opacity:.75;padding:12px 0}
`;
function Picture({src,locked=false,game=false}:{src?:string;locked?:boolean;game?:boolean}){
 const [failed,setFailed]=useState(false);useEffect(()=>setFailed(false),[src]);
 const className=(game?"ad-game":"ad-ach-icon")+(locked?" ad-locked":"");
 return src&&/^data:image\/(png|jpeg);base64,/.test(src)&&!failed?<img className={className} src={src} alt="" loading="lazy" onError={()=>setFailed(true)}/>:<span aria-hidden="true" className={className+" ad-icon-placeholder"}><FaTrophy/></span>;
}
function Content(){
 const [state,setState]=useState<Snapshot|null>(null),[error,setError]=useState("");
 const [search,setSearch]=useState(""),[filter,setFilter]=useState<AchievementFilter>(getFilter),[page,setPage]=useState(0),[revision,setRevision]=useState(0),[busy,setBusy]=useState(false),[expanded,setExpanded]=useState<string|null>(null);
 const labels={...fallback,...state?.labels},configName=state?.config?.name;
 const filterOptions=useMemo(()=>filterValues.map(value=>({data:value,label:labels[value]})),[labels.all,labels.locked,labels.unlocked,labels.pinned]);
 const inFlight=useRef(false);
 useEffect(()=>{setExpanded(null);setPage(0);},[configName]);
 useEffect(()=>{
  let stopped=false,timer:ReturnType<typeof setTimeout>;
  async function refresh(){try{
   const response=await request("snapshot",{search,filter,offset:page*20,limit:20});if(stopped)return;if(!response.ok)throw Error(response.error||fallback.disconnected);
   const next=response.result as Snapshot;setState(next);if(page&&page*20>=next.total)setPage(Math.max(0,Math.ceil(next.total/20)-1));setError("");
  }catch(failure){if(!stopped)setError(String(failure instanceof Error?failure.message:failure));}finally{if(!stopped)timer=setTimeout(refresh,3000);}}
  void refresh();return()=>{stopped=true;clearTimeout(timer);};
 },[search,filter,page,revision]);
 async function command(method:string,params:Record<string,unknown>={}){
  if(inFlight.current)return;inFlight.current=true;setBusy(true);try{const response=await request(method,{...(method==="open-app"?{}:{configName}),...params});if(!response.ok)throw Error(response.error||fallback.disconnected);setError("");setRevision(value=>value+1);}catch(failure){setError(String(failure instanceof Error?failure.message:failure));}finally{inFlight.current=false;setBusy(false);}
 }
 const count=state?.progress,ratio=count&&count.total?Math.min(100,count.unlocked/count.total*100):0;
 const groups=useMemo(()=>[
  {status:"unlocked",rows:state?.achievements.filter(row=>row.unlocked)||[]},
  {status:"locked",rows:state?.achievements.filter(row=>!row.unlocked)||[]},
 ].filter(group=>group.rows.length>0),[state?.achievements]);
 const pin=(row:Row)=>{if(!row.unlocked&&!busy)void command("pin",{ids:[row.id],pinned:!row.pinned});};
 return <Focusable className="ach-decky" flow-children="column"><style>{css}</style>
  <div className="ad-heading"><Picture src={state?.config?.icon} game/><div className="ad-fill"><div className="ad-title">{state?.config?.title||"Achievements by JokerVerse"}</div><div className="ad-meta"><span>{state?.config?.platform}</span>{count&&<span>{count.unlocked}/{count.total}</span>}<span>{state?.playtimeLabel || "—"}</span></div>{count&&<div className="ad-progress"><div style={{width:`${ratio}%`}}/></div>}</div></div>
  <Focusable className="ad-actions" flow-children="row"><DialogButton className="ad-button" onOKActionDescription={labels.app} disabled={busy} onClick={()=>void command("open-app")}><FaExternalLinkAlt/><span className="ad-action-label">{labels.app}</span></DialogButton><DialogButton className="ad-button" onOKActionDescription={labels.overlay} disabled={busy||!configName||!!error} onClick={()=>void command("open-overlay")}><FaDesktop/><span className="ad-action-label">{labels.overlay}</span></DialogButton><DialogButton className="ad-button ad-icon-button" onClick={()=>setRevision(value=>value+1)} onOKActionDescription={labels.refresh}><FaSyncAlt/></DialogButton></Focusable>
  {error&&<div className="ad-error" role="status">{labels.disconnected}<br/>{error}</div>}{!state&&!error&&<p className="ad-empty">{labels.loading}</p>}{state&&!configName&&!error&&<p className="ad-empty">{labels.noConfig}</p>}
  {configName&&!error&&<><div className="ad-controls"><TextField label={labels.search} aria-label={labels.search} value={search} onChange={event=>{setSearch(event.target.value);setPage(0);}}/><Dropdown menuLabel={labels[filter]} strDefaultLabel={labels[filter]} renderButtonValue={()=>labels[filter]} selectedOption={filter} rgOptions={filterOptions} onChange={option=>{const next=selectFilter(option);if(next!==undefined){setFilter(next);setPage(0);}}}/></div>
   <Focusable className="ad-list" flow-children="column">{groups.map(group=><Focusable key={group.status} className="ad-group" flow-children="column" role="group" aria-label={labels[group.status]}>
    <h3 className="ad-group-title">{group.status==="unlocked"?<FaCheck aria-hidden="true"/>:<FaLock aria-hidden="true"/>}{labels[group.status]}</h3>
    {group.rows.map(row=>{
    const open=expanded===row.id,grade=["platinum","gold","silver","bronze"].includes(row.trophyType)?row.trophyType:"";const toggle=()=>setExpanded(value=>value===row.id?null:row.id);
    return <Focusable key={`${configName}:${row.id}`} className={`ad-row${open?" ad-expanded":""}${row.pinned&&!row.unlocked?" ad-pinned":""}`} focusClassName="ad-focus" flow-children="row" onActivate={toggle} onClick={toggle} onSecondaryActionDescription={!row.unlocked?(row.pinned?labels.unpin:labels.pin):undefined} onSecondaryButton={event=>{event?.stopPropagation?.();pin(row);}}>
     <div className="ad-row-top"><Picture src={row.icon} locked={!row.unlocked}/><div className="ad-fill"><div className="ad-name">{row.title}</div>{row.description&&<p className={`ad-description${open?"":" ad-clamp"}`}>{row.description}</p>}
      <div className="ad-meta"><span className="ad-badge">{row.unlocked?<FaCheck/>:<FaLock/>}{row.unlocked?labels.unlocked:labels.locked}</span>{grade&&<span className={`ad-badge ad-${grade}`}><FaTrophy/></span>}{row.rarity!==null&&Number.isFinite(Number(row.rarity))&&<span>{Number(row.rarity).toLocaleString(undefined,{maximumFractionDigits:2})}%</span>}{row.progress&&!row.unlocked&&<span>{row.progress.current}/{row.progress.maximum} ({row.progress.percent})</span>}</div>
      {row.progress&&!row.unlocked&&<div className="ad-progress"><div style={{width:`${Math.max(0,Math.min(100,row.progress.current/Math.max(1,row.progress.maximum)*100))}%`}}/></div>}{open&&row.unlocked&&row.unlockTime>0&&<div className="ad-meta">{new Date(row.unlockTime<1e12?row.unlockTime*1000:row.unlockTime).toLocaleString(undefined,{year:"2-digit",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit"})}</div>}
     </div>{!row.unlocked&&<DialogButton className="ad-pin" disabled={busy} onOKActionDescription={row.pinned?labels.unpin:labels.pin} onClick={event=>{event?.stopPropagation?.();pin(row);}}><FaThumbtack style={{opacity:row.pinned?1:.45}}/></DialogButton>}</div>
    </Focusable>;
   })}</Focusable>)}</Focusable>{!state?.achievements.length&&<p className="ad-empty">{labels.empty}</p>}
   <Focusable className="ad-pagination" flow-children="row"><DialogButton className="ad-button" disabled={page===0} onClick={()=>setPage(value=>value-1)}>{labels.previous}</DialogButton><span className="ad-count">{Math.min(page*20+1,state?.total||0)}–{Math.min((page+1)*20,state?.total||0)} / {state?.total||0}</span><DialogButton className="ad-button" disabled={(page+1)*20>=(state?.total||0)} onClick={()=>setPage(value=>value+1)}>{labels.next}</DialogButton></Focusable>
  </>}
 </Focusable>;
}
export default definePlugin(()=>{const stopNotifications=startNotifications();return {name:"Achievements by JokerVerse",titleView:<div className={staticClasses.Title} style={{fontSize:16,lineHeight:1.25,whiteSpace:"normal",overflowWrap:"anywhere"}}>Achievements by JokerVerse</div>,content:<Content/>,icon:<FaTrophy/>,onDismount:stopNotifications};});
