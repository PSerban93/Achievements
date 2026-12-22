"use strict";
// Reuse the original controls and event handlers. Only settings presentation and
// navigation belong here; preference ownership stays in the Dashboard modules.
window.DashboardSettingsTabs = {
  create({root, make, text, state, persist, rowFor}) {
    if (!root) return null;
    const navigation=make("div","dashboard-settings-tabs"); navigation.id="settings-dashboardTabs"; navigation.setAttribute("role","tablist");
    navigation.setAttribute("aria-label",text("dashboard.ui.appearance","Dashboard Customisation"));
    navigation.dataset.i18nAriaLabel="dashboard.ui.appearance";
    const pages=new Map(),buttons=new Map(),contexts=[];
    root.append(navigation);
    for (const [id,key,fallback] of [["cards","cardsLibrary","Cards & Library"],["details","detailsBackground","Game Details & Background"],["content","contentFilters","Content & Filters"],["navigation","navigation","Navigation"],["effects","animationsEffects","Animations & Effects"]]) {
      const labelKey="dashboard.settings."+key,button=make("button","dashboard-settings-tab",labelKey,fallback),page=make("section","dashboard-settings-page");
      button.type="button";button.id="settings-dashboardTab-"+id;button.dataset.dashboardSettingsTab=id;button.setAttribute("role","tab");button.setAttribute("aria-controls","settings-dashboardPage-"+id);
      page.id="settings-dashboardPage-"+id;page.dataset.dashboardSettingsPage=id;page.setAttribute("role","tabpanel");page.setAttribute("aria-labelledby",button.id);
      navigation.append(button);root.append(page);pages.set(id,page);buttons.set(id,button);
      button.addEventListener("click",()=>select(id));
    }
    let active="cards";
    function select(id,{focus=false,remember=true}={}) {
      if(!pages.has(id))id="cards";active=id;
      for(const [key,page]of pages){const selected=key===id;page.hidden=!selected;const button=buttons.get(key);button.setAttribute("aria-selected",String(selected));button.tabIndex=selected?0:-1;}
      if(remember){state.dashboardGroup=id;persist();}
      if(focus){buttons.get(id).focus({preventScroll:true});buttons.get(id).scrollIntoView({block:'nearest'});}
    }
    function block(page,key,fallback,context="") {
      const group=make("div","dashboard-settings-block");group.append(make("h5","settings-group-title","dashboard.settings."+key,fallback));
      if(context){group.dataset.dashboardContext=context;contexts.push(group);}
      pages.get(page).append(group);return group;
    }
    function transfer(id,target) {const control=document.getElementById(id),row=control?.closest('.dashboard-setting-slider,.settings-control,.checkbox-control,.dashboard-appearance-number');if(row)target.append(row);return row;}
    const ps5Cards=block("cards","ps5Cards","PS5 game row","ps5");
    for(const id of ["settings-dashboardPresentation-cardWidth","settings-dashboardPresentation-landscapeWidth","settings-dashboardPresentation-cardHeight","settings-dashboardPresentation-cardScale","settings-dashboardPresentation-spacing","settings-dashboardPresentation-selectedScale","settings-dashboardGameLimitMode"])transfer(id,ps5Cards);
    transfer("settings-dashboardPS5Cards",ps5Cards);
    const ps5CardsHelp=document.getElementById("settings-dashboardPS5CardsHelp");if(ps5CardsHelp)ps5Cards.append(ps5CardsHelp);
    transfer("settings-dashboardSeparateLibraryCardLayout",ps5Cards);
    const separateHelp=document.getElementById("settings-dashboardSeparateLibraryCardLayoutHelp");if(separateHelp)ps5Cards.append(separateHelp);
    const cardReset=document.getElementById("settings-dashboardPresentationReset");if(cardReset)ps5Cards.append(cardReset);
    const grid=block("cards","gridCards","Classic & Game Library");
    grid.append(make("p","hint","dashboard.settings.gridHelp","These settings control the card grid in Classic and Game Library. The PS5 game row has separate size and spacing settings above."));
    const density=root.querySelector('.dashboard-custom-layout');if(density)grid.append(density);
    const preview=block("details","gamePreview","Game preview");
    for(const id of ["settings-dashboardPreviewEnabled","settings-dashboardPreviewAlwaysVisible","settings-dashboardPreviewOnSelect","settings-dashboardPreviewOnHover","settings-dashboardContextBackground"])transfer(id,preview);
    const ps5Details=block("details","ps5Details","PS5 details and background","ps5");
    for(const id of ["settings-dashboardPresentation-detailsTop","settings-dashboardPresentation-detailsScale","settings-dashboardPresentation-backgroundOpacity"])transfer(id,ps5Details);
    const detailsReset=document.getElementById("settings-dashboardPresentationDetailsReset");if(detailsReset)ps5Details.append(detailsReset);
    const limits=document.querySelector('.dashboard-section-limits');if(limits)pages.get("content").append(limits);
    for(const id of ["settings-ignoreLeadingArticlesSortCheckbox","settings-hideZeroCompletionGamesCheckbox"])transfer(id,pages.get("content"));
    transfer("settings-dashboardControllerHints",pages.get("navigation"));
    const keyboard=root.querySelector('.osk-setting');if(keyboard)pages.get("navigation").append(keyboard);
    const transitions=block("effects","ps5Transitions","PS5 transitions","ps5");transfer("settings-dashboardPresentation-animations",transitions);
    const effectsReset=document.getElementById("settings-dashboardPresentationEffectsReset");if(effectsReset)transitions.append(effectsReset);
    const threeD=root.querySelector('.dashboard-3d-settings');if(threeD)pages.get("effects").append(threeD);
    // The selector and Home/Cinematic positioning stay above the internal tabs.
    root.querySelector('.dashboard-layout-illustration')?.remove();
    root.querySelector('.dashboard-presentation-options')?.remove();
    function refresh() {const ps5=document.getElementById('dashboardPanel')?.dataset.presentationLayout?.startsWith('ps5-');for(const group of contexts)group.hidden=!ps5;}
    function targets(page) {return [...page.querySelectorAll('button,input,select,textarea,summary')].filter(el=>!el.disabled&&!el.closest('[hidden],.hidden,[inert]')&&el.getClientRects().length&&getComputedStyle(el).visibility!=='hidden');}
    function action(command) {
      const focused=document.activeElement,tab=[...buttons.values()].includes(focused);
      if(!tab){if(command==='UP'&&focused===targets(pages.get(active))[0]){buttons.get(active).focus({preventScroll:true});return true;}return false;}
      const ids=[...pages.keys()],index=ids.indexOf(active);
      if(['LEFT','RIGHT','HOME','END'].includes(command)){select(command==='HOME'?ids[0]:command==='END'?ids.at(-1):ids[(index+(command==='LEFT'?-1:1)+ids.length)%ids.length],{focus:true});return true;}
      if(command==='CONFIRM'){select(focused.dataset.dashboardSettingsTab);return true;}
      if(command==='DOWN'){const first=targets(pages.get(active))[0];first?.focus({preventScroll:true});first?.scrollIntoView({block:'nearest'});return true;}
      if(command==='UP'){document.getElementById('settings-dashboardPresentationLayout')?.focus({preventScroll:true});return true;}
      return false;
    }
    root.addEventListener('keydown',event=>{const command={ArrowLeft:'LEFT',ArrowRight:'RIGHT',ArrowUp:'UP',ArrowDown:'DOWN',Home:'HOME',End:'END',Enter:'CONFIRM',' ':'CONFIRM'}[event.key];if(command&&action(command)){event.preventDefault();event.stopPropagation();}});
    root.addEventListener('focusin',event=>{if(event.target.closest('.dashboard-settings-tabs,.dashboard-settings-page'))window.__settingsMode='section';});
    const observer=new MutationObserver(refresh);observer.observe(document.getElementById('dashboardPanel'),{attributes:true,attributeFilter:['data-presentation-layout']});
    refresh();select(state.dashboardGroup,{remember:false});
    window.addEventListener('pagehide',()=>observer.disconnect(),{once:true});
    return {action,select,refresh,reveal(target){const page=target.closest('.dashboard-settings-page');if(page)select(page.dataset.dashboardSettingsPage);},title(target){const page=target.closest('.dashboard-settings-page');return page?buttons.get(page.dataset.dashboardSettingsPage).textContent:"";}};
  }
};
