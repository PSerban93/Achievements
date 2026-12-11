"use strict";

// Dashboard focus is based on visible DOM nodes, never on indexes from another grid.
(() => {
  const panel = document.getElementById("dashboardPanel"), body = document.getElementById("dashboardBody");
  if (!panel || !body) return;
  const cardSelector = ".dash-card,.dashboard-collection-card,.dashboard-library-card";
  let input = "mouse", pointer = null, pointerCard = null;
  let searchOrigin = null;
  let detailPanelOrigin = null;
  let collectionControlOrigin = null;
  const consoleLayout = () => panel.dataset.presentationLayout?.startsWith("ps5-");
  const visible = el => !!el?.isConnected && !el.disabled && !el.closest("[hidden],.hidden,[inert]") &&
    el.getClientRects().length > 0 && getComputedStyle(el).visibility !== "hidden" && getComputedStyle(el).display !== "none";
  const enabled = el => visible(el) && el.getAttribute("aria-disabled") !== "true" && !el.classList.contains("is-disabled");
  const expanded = () => !panel.classList.contains("dashboard-library-grid") && (panel.classList.contains("has-game-page") || panel.classList.contains("dashboard-narrow-details"));
  const detail = () => document.getElementById("dashboardGameDetails");
  function noteInput(value) { input = value; window.__dashboardInputMode = value; }
  panel.addEventListener("pointermove", event => {
    if (event.pointerType && event.pointerType !== "mouse") return;
    if (!pointer || event.clientX !== pointer.x || event.clientY !== pointer.y || event.movementX || event.movementY) noteInput("mouse");
    pointer = { x: event.clientX, y: event.clientY };
  }, { passive: true, capture: true });
  panel.addEventListener("focusin", event => {
    if (!window.__dashboardRestoringFocus) pointerCard = null;
    if (event.target.id === "dashboardSearchInput" && event.relatedTarget && panel.contains(event.relatedTarget)) searchOrigin = event.relatedTarget;
    if (collectionControls().includes(event.target)) collectionControlOrigin = event.target;
  });
  function rememberPointerCard(card) {
    if (consoleLayout() && enabled(card) && body.contains(card)) pointerCard = card;
  }
  function pointerSelection() {
    return consoleLayout() && enabled(pointerCard) && body.contains(pointerCard) &&
      pointerCard.matches(".active,.dashboard-presented") ? pointerCard : null;
  }
  function resumePointerSelection() {
    const card = pointerSelection();
    pointerCard = null;
    if (!card || document.activeElement === card) return;
    // Hover changes the selected game without taking browser focus. Adopt
    // that selection before the first navigation action, without opening a
    // second preview merely to move on to its neighbour.
    const restoring = window.__dashboardRestoringFocus;
    try { window.__dashboardRestoringFocus = true; card.focus({ preventScroll: true }); }
    finally { window.__dashboardRestoringFocus = restoring; }
  }
  function targets({ buttons = false } = {}) {
    const scope = expanded() && visible(detail()) ? detail() : panel;
    const selector = "button,input,select,summary,.dash-card,.dashboard-collection-card";
    const list = [...scope.querySelectorAll(selector)].filter(el => {
      if (!enabled(el)) return false;
      if (el.matches(cardSelector)) return true;
      const card = el.closest(cardSelector);
      if (card) return buttons && (card.contains(document.activeElement) || getComputedStyle(el).opacity !== "0");
      return !el.matches('input[type="hidden"]');
    });
    if (expanded()) return list;
    const header = [panel.querySelector('#closeDashboard'), ...toolbarControls(), ...categoryControls(), ...collectionControls()].filter(el=>list.includes(el));
    const rest = list.filter(el=>!header.includes(el)), stage = el=>!!el.closest('.dashboard-console-stage');
    if (consoleLayout() && !panel.classList.contains('dashboard-library-grid')) rest.sort((a,b)=>Number(stage(a))-Number(stage(b)));
    if (panel.dataset.presentationLayout==='ps5-cinematic' && !panel.classList.contains('dashboard-library-grid')) rest.sort((a,b)=>Number(stage(b))-Number(stage(a)));
    return [...header,...rest];
  }
  function revealCard(card) {
    if (!card?.isConnected || !consoleLayout() || panel.matches('.dashboard-library-grid,.dashboard-collections-only-home') || card.parentElement?.id !== 'dashboardGrid') return;
    const grid = card.parentElement;
    // The first control has no preceding game to preserve. Restoring a saved
    // pixel offset after fitting the rail can otherwise clip its scaled border.
    if (card.id === 'dashboardGameLibraryCard') { grid.scrollLeft = 0; return; }
    const rect = card.getBoundingClientRect(), bounds = grid.getBoundingClientRect(), clearance = 12;
    if (rect.left < bounds.left + clearance) grid.scrollLeft -= bounds.left + clearance - rect.left;
    else if (rect.right > bounds.right - clearance) grid.scrollLeft += rect.right - bounds.right + clearance;
  }
  function focus(el, { scroll = true } = {}) {
    if (!enabled(el)) return false;
    pointerCard = null;
    noteInput("navigation");
    el.focus({ preventScroll: true });
    const card = el.closest(cardSelector);
    if (card?.matches(".dash-card")) window.setActiveCard?.(card.dataset.name, card);
    if (scroll) {
      const stage = el.closest(".dashboard-console-stage");
      const consoleLayout = panel.dataset.presentationLayout?.startsWith("ps5-") && !panel.matches(".dashboard-library-grid,.dashboard-collections-only-home");
      if (!consoleLayout || collectionControls().includes(el)) (stage || el).scrollIntoView({ block: "nearest", inline: "nearest" });
      else revealCard(card);
      for (let scroller = stage ? el.parentElement : null; scroller && scroller !== stage; scroller = scroller.parentElement) {
        if (!/^(auto|scroll)$/.test(getComputedStyle(scroller).overflowY)) continue;
        const bounds = scroller.getBoundingClientRect(), target = el.getBoundingClientRect();
        if (target.top < bounds.top) scroller.scrollTop += target.top - bounds.top;
        else if (target.bottom > bounds.bottom) scroller.scrollTop += target.bottom - bounds.bottom;
      }
    }
    if (scroll && card?.parentElement?.id === "dashboardGrid" && card.matches(".dash-card")) window.DashboardGameGrid?.ensure(card.dataset.name);
    return document.activeElement === el;
  }
  function initial() {
    const available = targets(), cards = available.filter(el => el.matches(cardSelector));
    const rectangle = body.getBoundingClientRect();
    const inViewport = el => { const r = el.getBoundingClientRect(); return r.bottom > rectangle.top && r.top < rectangle.bottom; };
    return cards.find(el => el.classList.contains("active") && inViewport(el)) || cards.find(inViewport) || cards[0] || available[0];
  }
  function menuControls() {
    const menu = [...panel.querySelectorAll("#dashboardViewMode[open],#dashboardSortMenu[open]")].find(visible);
    return menu ? { menu, controls: [...menu.querySelectorAll("button")].filter(enabled), summary: menu.querySelector("summary") } : null;
  }
  function menuAction(command) {
    const active = menuControls();
    if (!active) return false;
    if (command === "BACK") { active.menu.open = false; focus(active.summary, { scroll:false }); return true; }
    if (command === "CONFIRM") {
      if (document.activeElement === active.summary) { active.menu.open = false; return true; }
      if (active.controls.includes(document.activeElement)) document.activeElement.click();
      else focus(active.controls[0], { scroll:false });
      return true;
    }
    if (["UP","DOWN","LEFT","RIGHT","HOME","END"].includes(command)) { move(command); return true; }
    return false;
  }
  function toolbarControls() {
    return [...panel.querySelectorAll('.dashboard-toolbar button,.dashboard-toolbar input,.dashboard-toolbar select,.dashboard-toolbar summary')].filter(enabled);
  }
  function categoryControls() {
    return [...panel.querySelectorAll('#dashboardViewOptions [data-view],#dashboardViewMode > summary')].filter(enabled);
  }
  function collectionControls() {
    return [...panel.querySelectorAll('#dashboardCollectionsHome .dashboard-collection-header-actions button')].filter(enabled);
  }
  function collectionControl() {
    const controls = collectionControls();
    return controls.includes(collectionControlOrigin) ? collectionControlOrigin : controls[0];
  }
  function headerRows() {
    const toolbar = toolbarControls();
    const rows = [];
    for (const el of toolbar) {
      // The small Clear button shares the Search row despite its shorter box.
      const bounds = el.getBoundingClientRect(), top = bounds.top + bounds.height / 2;
      let row = rows.find(row => Math.abs(row.top-top)<8);
      if (!row) rows.push(row={top,items:[]});
      row.items.push(el);
    }
    rows.sort((a,b)=>a.top-b.top);
    for (const row of rows) row.items.sort((a,b)=>a.getBoundingClientRect().left-b.getBoundingClientRect().left);
    const categories = categoryControls();
    const close = panel.querySelector('#closeDashboard');
    const collections = collectionControls();
    return [...(enabled(close)?[[close]]:[]),...rows.map(row=>row.items),...(categories.length?[categories]:[]),...(collections.length?[collections]:[])];
  }
  function headerMove(command, current) {
    const rows = headerRows(), rowIndex = rows.findIndex(row=>row.includes(current));
    const category = () => [...panel.querySelectorAll('#dashboardViewOptions [aria-checked="true"],#dashboardViewMode > summary')].find(enabled);
    if (command === 'UP' && collectionControls().includes(current) && panel.dataset.presentationLayout === 'ps5-cinematic') {
      const stage = panel.querySelector('.dashboard-console-stage');
      const controls = stage ? [...stage.querySelectorAll('button,summary')].filter(enabled) : [];
      if (controls.length) { spatial(current, controls, command); return true; }
    }
    if (rowIndex>=0) {
      const row = rows[rowIndex], index=row.indexOf(current);
      if (["LEFT","RIGHT","HOME","END"].includes(command)) {
        // Keep the toolbar's control order when Classic wraps onto multiple rows.
        const toolbar = toolbarControls();
        const peers = toolbar.includes(current) ? toolbar : row, position = peers.indexOf(current);
        const next=command==='HOME'?0:command==='END'?peers.length-1:Math.max(0,Math.min(peers.length-1,position+(command==='LEFT'?-1:1)));
        focus(peers[next],{scroll:collectionControls().includes(peers[next])});return true;
      }
      if (command==='UP'||command==='DOWN') {
        const next=rows[rowIndex+(command==='UP'?-1:1)];
        if (next) {
          const preferred=next.includes(category())?category():collectionControls().includes(next[0])?next[0]:next.find(el=>el.id==='dashboardSearchInput')||next[Math.min(index,next.length-1)];
          focus(preferred,{scroll:collectionControls().includes(preferred)});
        } else if(command==='DOWN') {
          const stage=panel.querySelector('.dashboard-console-stage:not([hidden])');
          const first=!collectionControls().includes(current)&&panel.dataset.presentationLayout==='ps5-cinematic'&&stage?[...stage.querySelectorAll('.dashboard-details-window-actions button,.dashboard-details-play,.dashboard-details-achievements')].find(enabled):null;
          const target = first || initial();
          if (!collectionControls().includes(current) || target?.matches(cardSelector) || first) focus(target);
        }
        return true;
      }
    }
    const grid = current?.matches(cardSelector) ? current.parentElement : null;
    if (command === 'UP' && collectionControls().length && grid &&
        (grid.id === 'dashboardCollectionCards' || grid.id === 'dashboardGrid')) {
      const horizontal = getComputedStyle(grid).display === 'flex' && getComputedStyle(grid).flexWrap === 'nowrap';
      const cards = [...grid.children].filter(el=>el.matches(cardSelector)&&enabled(el));
      const first = cards[0]?.getBoundingClientRect(), bounds = current.getBoundingClientRect();
      const firstRow = first && Math.abs(bounds.top + bounds.height / 2 - first.top - first.height / 2) < 8;
      if (horizontal || firstRow) { focus(collectionControl()); return true; }
    }
    const railCard=current?.matches(cardSelector)&&current.parentElement?.id==='dashboardGrid';
    if(command==='UP'&&railCard&&panel.dataset.presentationLayout==='ps5-home'&&!panel.classList.contains('dashboard-library-grid')) {
      focus(category()||rows.at(-1)?.[0],{scroll:false});return true;
    }
    return false;
  }
  function detailMove(command, current) {
    if (!consoleLayout() || panel.classList.contains('dashboard-library-grid') || !visible(detail()) || !detail().contains(current)) return false;
    const tools = [...detail().querySelectorAll('.dashboard-details-window-actions button')].filter(enabled);
    const actions = [...detail().querySelectorAll('.dashboard-details-actions button')].filter(enabled);
    const links = [...detail().querySelectorAll('.dashboard-details-links button')].filter(enabled);
    const tabs = [...detail().querySelectorAll('[data-detail-tab]')].filter(enabled);
    const selectedTab = tabs.find(el=>el.getAttribute('aria-selected')==='true') || tabs[0];
    const panels = [...detail().querySelectorAll('.dashboard-details-panels button,.dashboard-details-panels summary')].filter(enabled);
    const gallery = [...detail().querySelectorAll('.dashboard-details-media .dashboard-gallery-item')].filter(enabled);
    const horizontal = ['LEFT','RIGHT','HOME','END'].includes(command);
    function rowMove(row) {
      const index = row.indexOf(current), next = command === 'HOME' ? 0 : command === 'END' ? row.length - 1 : Math.max(0, Math.min(row.length - 1, index + (command === 'LEFT' ? -1 : 1)));
      focus(row[next]); return true;
    }
    function enterPanel() {
      detailPanelOrigin = current;
      focus((gallery.length && galleryPageItems(gallery[0].parentElement, gallery)[0]) || panels[0] || current); return true;
    }
    // At the right edge of any left-column row, enter the active information
    // panel instead of requiring a detour through the tabs.
    if (command === 'RIGHT' && [actions, links, tabs].some(row => current === row.at(-1))) {
      return enterPanel();
    }
    if (command === 'LEFT' && panels.includes(current) && !gallery.includes(current)) { focus(enabled(detailPanelOrigin) ? detailPanelOrigin : selectedTab); return true; }
    if (horizontal && (actions.includes(current) || links.includes(current))) return rowMove(actions.includes(current) ? actions : links);
    if (actions.includes(current) && command === 'DOWN') { focus(links[0] || selectedTab); return true; }
    if (links.includes(current) && (command === 'UP' || command === 'DOWN')) { focus(command === 'UP' ? actions[0] : selectedTab); return true; }
    if (tabs.includes(current)) {
      if (command === 'UP') { focus(links[0] || actions[0]); return true; }
      if (command === 'DOWN' || command === 'RIGHT' && current === tabs.at(-1)) return enterPanel();
      if (horizontal) return rowMove(tabs);
    }
    if (gallery.includes(current)) {
      const columns = Math.max(1, getComputedStyle(current.parentElement).gridTemplateColumns.split(' ').filter(Boolean).length), index = gallery.indexOf(current);
      if (command === 'HOME' || command === 'END') { focus(command === 'HOME' ? gallery[0] : gallery.at(-1)); return true; }
      const offset = {LEFT:-1,RIGHT:1,UP:-columns,DOWN:columns}[command];
      if (offset !== undefined) {
        const next = index + offset, sameRow = !['LEFT','RIGHT'].includes(command) || Math.floor(index / columns) === Math.floor(next / columns);
        if (next >= 0 && next < gallery.length && sameRow) focus(gallery[next]);
        else if (command === 'LEFT') focus(selectedTab);
        else if (command === 'UP') focus(tools[0] || selectedTab);
        return true;
      }
    }
    if (command === 'UP' && actions.includes(current) && tools.length) { focus(tools[0]); return true; }
    if (!tools.includes(current)) return false;
    if (['LEFT','RIGHT','HOME','END'].includes(command)) {
      return rowMove(tools);
    }
    if (command === 'DOWN') { focus(actions[0] || initial()); return true; }
    if (command === 'UP') {
      const target = panel.dataset.presentationLayout === 'ps5-home' ? initial() : categoryControls().find(el=>el.getAttribute('aria-checked')==='true') || categoryControls()[0];
      focus(target); return true;
    }
    return false;
  }
  function galleryPageItems(media, items) {
    const bounds = media.getBoundingClientRect(), full = [], partial = [];
    for (const item of items) {
      const box = item.getBoundingClientRect();
      if (box.top >= bounds.top - 1 && box.bottom <= bounds.bottom + 1) full.push(item);
      if (box.bottom > bounds.top + 1 && box.top < bounds.bottom - 1) partial.push(item);
    }
    return full.length ? full : partial;
  }
  function pageCaptures(direction) {
    const preview = detail(), active = document.activeElement;
    if (!consoleLayout() || panel.classList.contains('dashboard-library-grid') || !visible(preview)) return false;
    const media = preview.querySelector('.dashboard-details-media:not([hidden])');
    if (!visible(media) || !(media.contains(active) || preview.contains(active) && active.matches('[data-detail-tab="captures"]'))) return false;
    const down = direction === 'down', maximum = Math.max(0, media.scrollHeight - media.clientHeight);
    const atBoundary = down ? media.scrollTop >= maximum - 1 : media.scrollTop <= 1;
    if (!atBoundary) {
      const items = [...media.querySelectorAll('.dashboard-gallery-item')].filter(enabled), index = items.indexOf(active);
      media.scrollTop = Math.max(0, Math.min(maximum, media.scrollTop + (down ? 1 : -1) * Math.max(1, media.clientHeight)));
      if (index >= 0) {
        const columns = Math.max(1, getComputedStyle(media).gridTemplateColumns.split(' ').filter(Boolean).length), page = galleryPageItems(media, items);
        focus(page.find(item => items.indexOf(item) % columns === index % columns) || page[0] || active, { scroll:false });
      }
      return true;
    }
    // Page keys stay in Captures at both boundaries. Arrows, Tab and Back
    // remain the explicit ways to leave the gallery.
    return true;
  }
  function searchAction(command) {
    const search=panel.querySelector('#dashboardSearchInput');
    if(document.activeElement!==search||command!=='BACK')return false;
    if(search.value) {
      if (typeof search.resetSearch === 'function') search.resetSearch();
      else { search.value='';search.dispatchEvent(new Event('input',{bubbles:true})); }
    }
    else focus(enabled(searchOrigin)?searchOrigin:initial());
    return true;
  }
  function searchResult() {
    const cards=targets().filter(el=>el.matches('.dash-card,.dashboard-collection-card'));
    return cards.find(el=>el.classList.contains('active'))||cards[0];
  }
  function searchKey(event) {
    if(event.target.id!=='dashboardSearchInput'||event.isComposing||event.altKey||event.metaKey||event.shiftKey)return false;
    if(event.ctrlKey) { if(event.key.toLowerCase()==='f'){pointerCard=null;event.target.select();return true;}return false; }
    if(pointerSelection() && ['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(event.key)) {
      move({ArrowLeft:'LEFT',ArrowRight:'RIGHT',ArrowUp:'UP',ArrowDown:'DOWN'}[event.key]);return true;
    }
    if(event.key==='Escape')return searchAction('BACK');
    if(event.key==='ArrowLeft'||event.key==='ArrowRight') {
      const field=event.target, start=field.selectionStart, end=field.selectionEnd;
      // Edit the query normally; only leave the field past its text boundary.
      if(start!==null&&start===end&&((event.key==='ArrowLeft'&&start===0)||(event.key==='ArrowRight'&&end===field.value.length))) {
        move(event.key==='ArrowLeft'?'LEFT':'RIGHT');return true;
      }
    }
    if(event.key==='ArrowUp'||event.key==='ArrowDown'){move(event.key==='ArrowUp'?'UP':'DOWN');return true;}
    return false;
  }
  function tab(reverse = false) {
    const menu = menuControls();
    if (!menu) resumePointerSelection();
    const virtual = window.DashboardGameGrid, active = document.activeElement, card = active?.closest('.dash-card');
    if (!menu && virtual?.running && card?.parentElement.id === 'dashboardGrid') {
      const controls = [card, ...card.querySelectorAll('button')].filter(enabled), position = controls.indexOf(active);
      if (!reverse && controls[position + 1]) return focus(controls[position + 1]);
      if (reverse && position > 0) return focus(controls[position - 1]);
      const index = virtual.items.findIndex(item => item.dataset.name === card.dataset.name), next = index + (reverse ? -1 : 1);
      if (next >= 0 && next < virtual.items.length) return focus(virtual.ensure(virtual.items[next].dataset.name));
    }
    const available = menu ? [menu.summary, ...menu.controls].filter(enabled) : targets({ buttons: true });
    if (!available.length) return false;
    const index = available.indexOf(document.activeElement);
    return focus(available[index < 0 ? reverse ? available.length - 1 : 0 : (index + (reverse ? -1 : 1) + available.length) % available.length]);
  }
  function move(command) {
    const menu = menuControls();
    if (menu) {
      const items = [menu.summary, ...menu.controls], current = items.indexOf(document.activeElement);
      const next = command === "HOME" ? 1 : command === "END" ? items.length - 1 :
        Math.max(0, Math.min(items.length - 1, current + (["UP", "LEFT"].includes(command) ? -1 : 1)));
      focus(items[next]); return;
    }
    resumePointerSelection();
    const available = targets(), current = available.includes(document.activeElement) ? document.activeElement : document.activeElement?.closest(cardSelector);
    if (document.activeElement !== current && document.activeElement?.closest(cardSelector)) return moveFromControl(command);
    if (!available.includes(current)) {
      if (document.activeElement?.closest(cardSelector)) return moveFromControl(command);
      focus(initial()); return;
    }
    if (detailMove(command,current) || headerMove(command,current)) return;
    const virtual = window.DashboardGameGrid;
    if (virtual?.running && current?.id === 'dashboardGameLibraryCard' && ['RIGHT','END'].includes(command) && virtual.items.length) {
      const item = command === 'END' ? virtual.items.at(-1) : virtual.items[0];
      return focus(virtual.ensure(item.dataset.name));
    }
    if (virtual?.running && current?.matches('.dash-card') && current.parentElement.id === 'dashboardGrid') {
      const index = virtual.items.findIndex(item => item.dataset.name === current.dataset.name);
      const horizontal = getComputedStyle(current.parentElement).display === 'flex';
      const columns = virtual.columns;
      const library = panel.querySelector('#dashboardGameLibraryCard');
      if (enabled(library) && (command === 'HOME' || command === 'LEFT' && index === 0)) return focus(library);
      const next = command === 'HOME' ? 0 : command === 'END' ? virtual.items.length - 1 :
        index + ({LEFT:-1,RIGHT:1,UP:-columns,DOWN:columns}[command] || 0);
      const prefix = !horizontal && enabled(library) ? 1 : 0;
      const sameRow = horizontal || !['LEFT','RIGHT'].includes(command) || Math.floor((index + prefix) / columns) === Math.floor((next + prefix) / columns);
      if ((!horizontal || !['UP','DOWN'].includes(command)) && sameRow && next >= 0 && next < virtual.items.length) {
        focus(virtual.ensure(virtual.items[next].dataset.name)); return;
      }
    }
    const grid = current.matches(cardSelector) ? current.parentElement : null;
    const siblings = grid ? [...grid.children].filter(el => el.matches(cardSelector) && enabled(el)) : null;
    if (command === "HOME" || command === "END") {
      const scope = current.closest("#dashboardGameDetails,#dashboardHeader");
      const group = siblings || available.filter(el => scope ? scope.contains(el) : !el.matches(cardSelector));
      focus(command === "HOME" ? group[0] : group.at(-1)); return;
    }
    if (siblings) {
      const horizontal = getComputedStyle(grid).display === "flex" && getComputedStyle(grid).flexWrap === "nowrap";
      if (horizontal) {
        if (["LEFT", "RIGHT"].includes(command)) {
          const next = siblings[siblings.indexOf(current) + (command === "LEFT" ? -1 : 1)];
          if (next) focus(next);
          return;
        }
        const stage = panel.querySelector(".dashboard-console-stage:not([hidden])");
        if (stage && (grid.id === "dashboardGrid" || grid.closest(".dashboard-console-library"))) {
          const above = stage.getBoundingClientRect().top < grid.getBoundingClientRect().top;
          const otherRail = available.some(el => el.matches(cardSelector) && el.parentElement !== grid && el.closest(".dashboard-console-library") &&
            (command === "UP" ? el.getBoundingClientRect().bottom < grid.getBoundingClientRect().top : el.getBoundingClientRect().top > grid.getBoundingClientRect().bottom));
          if (!otherRail && ((command === "UP" && above) || (command === "DOWN" && !above))) {
            const action = [...stage.querySelectorAll(above ? ".dashboard-details-play,.dashboard-details-achievements" : ".dashboard-details-window-actions button,.dashboard-details-play,.dashboard-details-achievements")].find(enabled);
            if (action) { focus(action); return; }
          }
        }
        spatial(current, available.filter(el => el !== current && el.parentElement !== grid), command);
        return;
      }
      const columns = Math.max(1, getComputedStyle(grid).gridTemplateColumns.split(" ").filter(Boolean).length);
      const index = siblings.indexOf(current), offset = { LEFT: -1, RIGHT: 1, UP: -columns, DOWN: columns }[command];
      const next = index + offset;
      const sameRow = !["LEFT", "RIGHT"].includes(command) || Math.floor(index / columns) === Math.floor(next / columns);
      if (next >= 0 && next < siblings.length && sameRow) { focus(siblings[next]); return; }
    }
    spatial(current, available.filter(el => el !== current && !(grid && el.parentElement === grid)), command);
  }
  function spatial(current, available, command) {
    const direction = { LEFT: [-1, 0], RIGHT: [1, 0], UP: [0, -1], DOWN: [0, 1] }[command];
    if (!direction) return;
    const r = current.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
    const next = available.map(el => {
      const b = el.getBoundingClientRect(), dx = b.left + b.width / 2 - x, dy = b.top + b.height / 2 - y;
      const primary = dx * direction[0] + dy * direction[1], cross = Math.abs(dx * direction[1] - dy * direction[0]);
      return { el, primary, score: primary + cross * 2 };
    }).filter(item => item.primary > 4).sort((a, b) => a.score - b.score)[0];
    if (next) focus(next.el);
    else if (command === "RIGHT" && current.matches(".dash-card")) focus([...current.querySelectorAll("button")].find(enabled));
  }
  function moveFromControl(command) {
    const control = document.activeElement, card = control?.closest(cardSelector);
    if (!card || !enabled(card)) { focus(initial()); return; }
    if (command === "LEFT" || command === "UP") { focus(card); return; }
    const controls = [...card.querySelectorAll("button")].filter(enabled), index = controls.indexOf(control);
    if (command === "RIGHT" && index >= 0 && controls[index + 1]) focus(controls[index + 1]);
    else { focus(card, { scroll: false }); move(command); }
  }
  function confirm(openSelect) {
    if (!menuControls()) resumePointerSelection();
    const active = document.activeElement;
    if (targets({ buttons: true }).includes(active)) {
      if (active.tagName === "SELECT") openSelect?.(active);
      else if (!active.matches("input,textarea")) {
        active.click();
        const menu=menuControls();
        if(menu?.summary===active)focus(menu.controls[0],{scroll:false});
      }
    } else focus(initial());
  }
  function focusedCard() {
    const hovered = pointerSelection();
    if (hovered) return hovered;
    const focused = document.activeElement?.closest(cardSelector);
    if (enabled(focused)) return focused;
    const available = targets().filter(el => el.matches(cardSelector));
    return available.find(el => el.classList.contains("active")) || available[0];
  }
  function play() {
    const button = focusedCard()?.querySelector(".dash-play");
    const consoleLayout = panel.dataset.presentationLayout?.startsWith("ps5-");
    if (button && !button.disabled && button.getAttribute("aria-disabled") !== "true" && !button.classList.contains("is-disabled") && (consoleLayout || enabled(button))) button.click();
  }
  function context() {
    const card = focusedCard(); if (!card) return;
    const r = card.getBoundingClientRect();
    card.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: r.left + 20, clientY: r.top + 20 }));
  }
  function firstVisible() {
    const bounds = body.getBoundingClientRect();
    const card = targets().filter(el => el.matches(cardSelector)).find(el => { const r = el.getBoundingClientRect(); return r.bottom > bounds.top && r.top < bounds.bottom; });
    return card && focus(card, { scroll: false }) ? card : null;
  }
  window.DashboardNavigation = { visible, enabled, targets, focus, revealCard, initial, tab, move, confirm, play, context, focusedCard, firstVisible, noteInput, rememberPointerCard, pointerSelection, menuAction, searchAction, searchKey, searchResult, pageCaptures,
    getInputMode: () => input };
})();
