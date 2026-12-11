"use strict";
// Rendering owns DOM nodes; the caller owns the complete ordered data set.
window.DashboardVirtualGrid = {
  anchorOffset(anchor, height) {
    const offset = Number(anchor?.offset) || 0, previousHeight = Number(anchor?.height);
    if (offset >= 0 || !(previousHeight > 0) || !(height > 0)) return offset;
    // Keep the same visible fraction when portrait/landscape or density changes
    // the card height. A previous pixel offset can hide a shorter card entirely.
    return Math.max(1 - height, offset * height / previousHeight);
  },
  create({ grid, viewport, create, update, dispose, isActive, onNavigate = () => {}, keep = node => node.contains(document.activeElement) }) {
    let items = [], byName = new Map(), mounted = new Map(), running = false, frame = 0;
    let step = 360, columns = 1, horizontal = false, gap = 0, width = 240;
    let savedScroll = 0, changing = false, previousLayout = null, navigationGoal = "";
    const pinnedStyles = new WeakMap();
    // Virtual spacers own scroll anchoring. Chromium's automatic anchoring
    // would otherwise move the viewport whenever an offscreen range changes.
    grid.style.overflowAnchor = "none";
    viewport.style.overflowAnchor = "none";
    if (getComputedStyle(grid).position === "static") grid.style.position = "relative";
    const before = document.createElement("div"), after = document.createElement("div");
    for (const node of [before, after]) { node.className = "dashboard-grid-spacer"; node.setAttribute("aria-hidden", "true"); node.style.pointerEvents = "none"; }
    const nameOf = item => item.dataset.name;
    const scroller = () => horizontal ? grid : viewport;
    function geometry() {
      const style = getComputedStyle(grid);
      horizontal = style.display === "flex" && style.flexWrap === "nowrap";
      columns = horizontal ? 1 : Math.max(1, style.gridTemplateColumns.split(" ").filter(Boolean).length);
      gap = parseFloat(horizontal ? style.columnGap : style.rowGap) || 0;
      const sample = [...mounted.values()].find(row => row.node.isConnected && row.node.style.position !== "absolute")?.node;
      if (sample?.offsetWidth) {
        width = sample.offsetWidth;
        step = (horizontal ? sample.offsetWidth : sample.offsetHeight) + gap;
      } else {
        width = Math.max(100, (grid.clientWidth - Math.max(0, columns - 1) * (parseFloat(style.columnGap) || 0)) / columns);
        if (horizontal) step = Math.max(100, parseFloat(style.getPropertyValue("--console-card-width")) || 160) + gap;
      }
      step = Math.max(1, step);
    }
    function installSpacers() {
      const tile = grid.querySelector(".dashboard-library-card");
      if (before.parentElement !== grid) grid.insertBefore(before, tile ? tile.nextSibling : grid.firstChild);
      if (after.parentElement !== grid) grid.append(after);
    }
    function spacer(node, count) {
      const size = Math.max(0, count * step - gap);
      node.style.display = count > 0 ? "block" : "none";
      node.style.gridColumn = "1 / -1";
      node.style.height = horizontal ? "1px" : `${size}px`;
      node.style.width = horizontal ? `${size}px` : "auto";
      node.style.flex = horizontal ? `0 0 ${size}px` : "";
    }
    function release(name, row) { dispose(row.node, name); row.node.remove(); mounted.delete(name); }
    function unpin(node) {
      const previous = pinnedStyles.get(node) || {};
      for (const key of ["position", "left", "top", "width"]) { if (previous[key]) node.style.setProperty(key, previous[key]); else node.style.removeProperty(key); }
      pinnedStyles.delete(node);
      delete node.dataset.virtualPinned;
    }
    function captureAnchor() {
      if (!running || !previousLayout || previousLayout.horizontal) return null;
      const { step: oldStep, columns: oldColumns, prefix, contentOffset, items: oldItems, gap: oldGap } = previousLayout;
      const height = oldStep - oldGap;
      let row = Math.max(0, Math.floor((viewport.scrollTop - contentOffset) / oldStep));
      if (contentOffset + row * oldStep + height <= viewport.scrollTop) row++;
      const item = oldItems[Math.max(0, Math.min(oldItems.length - 1, row * oldColumns - prefix))];
      return item ? { name: nameOf(item), offset: contentOffset + row * oldStep - viewport.scrollTop, height, scrollTop: viewport.scrollTop } : null;
    }
    function render() {
      frame = 0;
      if (!running || !isActive() || changing || !grid.clientWidth) return;
      changing = true;
      const focused = grid.contains(document.activeElement) ? document.activeElement : null;
      const anchor = captureAnchor();
      try {
        installSpacers(); geometry();
        const layoutChanged = previousLayout && !horizontal && !previousLayout.horizontal &&
          (previousLayout.columns !== columns || Math.abs(previousLayout.step - step) > 1);
        const view = scroller().getBoundingClientRect(), bounds = grid.getBoundingClientRect();
        const tile = grid.querySelector('.dashboard-library-card:not([hidden])');
        const tileSize = horizontal && tile?.offsetWidth ? tile.offsetWidth + gap : 0;
        const prefix = !horizontal && tile ? 1 : 0;
        const offset = horizontal ? grid.scrollLeft - tileSize : view.top - bounds.top;
        const length = horizontal ? view.width : view.height;
        const buffer = Math.min(900, Math.max(400, length * .5));
        const totalRows = Math.ceil((items.length + prefix) / columns);
        const firstRow = Math.max(0, Math.min(totalRows, Math.floor((offset - buffer) / step)));
        const lastRow = Math.max(firstRow, Math.min(totalRows, Math.ceil((offset + length + buffer) / step)));
        const start = Math.max(0, firstRow * columns - prefix), end = Math.max(0, Math.min(items.length, lastRow * columns - prefix));
        if (tile) {
          if (prefix && firstRow > 0) {
            if (!pinnedStyles.has(tile)) pinnedStyles.set(tile, Object.fromEntries(["position", "left", "top", "width"].map(key => [key, tile.style.getPropertyValue(key)])));
            tile.dataset.virtualPinned = "true"; tile.style.position = "absolute";
            tile.style.left = "0px"; tile.style.top = "0px"; tile.style.width = `${width}px`;
          } else if (tile.dataset.virtualPinned) unpin(tile);
        }
        const wanted = new Set(items.slice(start, end).map(nameOf));
        for (const [name, row] of [...mounted]) {
          if (wanted.has(name)) continue;
          if (byName.has(name) && (keep(row.node, name) || layoutChanged && anchor?.name === name)) {
            const index = items.indexOf(byName.get(name)) + prefix;
            if (!pinnedStyles.has(row.node)) pinnedStyles.set(row.node, Object.fromEntries(["position", "left", "top", "width"].map(key => [key, row.node.style.getPropertyValue(key)])));
            row.node.dataset.virtualPinned = "true";
            row.node.style.position = "absolute";
            row.node.style.width = `${width}px`;
            row.node.style.left = `${horizontal ? tileSize + index * step : index % columns * (width + (parseFloat(getComputedStyle(grid).columnGap) || 0))}px`;
            row.node.style.top = `${horizontal ? 0 : Math.floor(index / columns) * step}px`;
          } else release(name, row);
        }
        spacer(before, firstRow); spacer(after, totalRows - lastRow);
        let next = after;
        for (let index = end - 1; index >= start; index--) {
          const item = items[index], name = nameOf(item); let row = mounted.get(name);
          if (!row) {
            const node = create(item); if (!node) continue;
            node.style.contentVisibility = "visible";
            row = { node, item }; mounted.set(name, row);
          } else if (row.item !== item) {
            row.node = update(row.node, item) || row.node;
            row.node.style.contentVisibility = "visible";
            row.item = item;
          }
          if (row.node.dataset.virtualPinned) unpin(row.node);
          row.node.setAttribute("aria-posinset", String(index + 1)); row.node.setAttribute("aria-setsize", String(items.length));
          if (row.node.nextElementSibling !== next) grid.insertBefore(row.node, next);
          next = row.node;
        }
        const anchorNode = anchor && mounted.get(anchor.name)?.node;
        if (layoutChanged && anchorNode?.isConnected) {
          viewport.scrollTop += anchorNode.getBoundingClientRect().top - viewport.getBoundingClientRect().top -
            window.DashboardVirtualGrid.anchorOffset(anchor, anchorNode.offsetHeight);
          request();
        }
        previousLayout = { horizontal, columns, step, gap, prefix, items,
          contentOffset: grid.getBoundingClientRect().top - viewport.getBoundingClientRect().top + viewport.scrollTop };
        const oldStep = step; geometry();
        if (Math.abs(oldStep - step) > 1) request();
      } finally {
        changing = false;
        if (focused?.isConnected && document.activeElement === document.body) {
          const restoring = window.__dashboardRestoringFocus;
          try { window.__dashboardRestoringFocus = true; focused.focus({ preventScroll: true }); }
          finally { window.__dashboardRestoringFocus = restoring; }
        }
        const target = mounted.get(navigationGoal)?.node;
        if (horizontal && window.__dashboardInputMode === "navigation" && target?.contains(document.activeElement)) {
          const bounds = grid.getBoundingClientRect(), rect = target.getBoundingClientRect(), left = grid.scrollLeft;
          if (rect.left < bounds.left + 12) grid.scrollLeft -= bounds.left + 12 - rect.left;
          else if (rect.right > bounds.right - 12) grid.scrollLeft += rect.right - bounds.right + 12;
          if (Math.abs(left - grid.scrollLeft) > 1) request();
        }
      }
    }
    function request() { if (running && !frame) frame = requestAnimationFrame(render); }
    function setItems(next) {
      items = next; byName = new Map(items.map(item => [nameOf(item), item]));
      if (running) render();
    }
    function ensure(name, scroll = true, notify = true) {
      const item = byName.get(name); if (!item || !running) return null;
      if (scroll && notify) navigationGoal = name;
      geometry();
      const oldScroll = scroller().scrollTop + grid.scrollLeft;
      if (scroll) {
        const prefix = !horizontal && grid.querySelector('.dashboard-library-card:not([hidden])') ? 1 : 0;
        const index = items.indexOf(item), target = Math.floor((index + prefix) / columns) * step;
        if (horizontal) {
          const tile = grid.querySelector('.dashboard-library-card:not([hidden])');
          const origin = tile?.offsetWidth ? tile.offsetWidth + gap : 0;
          const left = origin + target;
          if (left < grid.scrollLeft + 12) grid.scrollLeft = Math.max(0, left - 12);
          else if (left + width > grid.scrollLeft + grid.clientWidth - 12) grid.scrollLeft = left + width - grid.clientWidth + 12;
        } else {
          const offset = grid.getBoundingClientRect().top - viewport.getBoundingClientRect().top + viewport.scrollTop;
          if (offset + target < viewport.scrollTop) viewport.scrollTop = offset + target;
          else if (offset + target + step > viewport.scrollTop + viewport.clientHeight) viewport.scrollTop = offset + target + step - viewport.clientHeight;
        }
      }
      render();
      const node = mounted.get(name)?.node || null;
      if (scroll && node && horizontal) {
        // Fitted PS5 card widths can change while mounting a new range.
        // Align the actual card after spacer geometry has been updated.
        const bounds = grid.getBoundingClientRect(), rect = node.getBoundingClientRect();
        if (rect.left < bounds.left + 12) grid.scrollLeft -= bounds.left + 12 - rect.left;
        else if (rect.right > bounds.right - 12) grid.scrollLeft += rect.right - bounds.right + 12;
        render();
      }
      if (scroll && notify && Math.abs(scroller().scrollTop + grid.scrollLeft - oldScroll) > 1) onNavigate();
      return node;
    }
    function pause() {
      if (!running) return;
      savedScroll = horizontal ? grid.scrollLeft : viewport.scrollTop; running = false;
      cancelAnimationFrame(frame); frame = 0;
      for (const [name, row] of [...mounted]) release(name, row);
    }
    function resume() {
      const previousHorizontal = horizontal;
      running = true; installSpacers(); geometry();
      if (horizontal === previousHorizontal) { if (horizontal) grid.scrollLeft = savedScroll; else viewport.scrollTop = savedScroll; }
      render();
    }
    viewport.addEventListener("scroll", request, { passive: true });
    grid.addEventListener("scroll", request, { passive: true });
    viewport.addEventListener("wheel", () => { navigationGoal = ""; }, { passive: true });
    viewport.addEventListener("pointerdown", () => { navigationGoal = ""; }, { passive: true });
    let lastSize = "";
    const observer = new ResizeObserver(() => {
      const size = `${grid.clientWidth}:${viewport.clientWidth}:${viewport.clientHeight}`;
      if (size !== lastSize) { lastSize = size; request(); }
    });
    observer.observe(grid); observer.observe(viewport);
    return { setItems, ensure, pause, resume, request, captureAnchor, refresh: render, get: name => byName.get(name), rendered: name => mounted.get(name)?.node || null,
      get items() { return items; }, get columns() { geometry(); return columns; }, get running() { return running; } };
  },
};
