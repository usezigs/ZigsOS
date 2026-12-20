// Top-layer utilities stay anchored while the financial content behind them holds still.
function viewportBounds(win, viewport) {
  if (viewport == null) return { left: 0, top: 0, width: win.innerWidth, height: win.innerHeight };
  return { left: viewport.offsetLeft ?? 0, top: viewport.offsetTop ?? 0,
    width: viewport.width ?? win.innerWidth, height: viewport.height ?? win.innerHeight };
}

function placeOverviewPanel(panel, box, win, { viewport, align, maxHeight, gap }) {
  const margin = 12;
  const { left: viewportLeft, top: viewportTop, width, height } = viewportBounds(win, viewport);
  const panelWidth = Math.min(340, width - 2 * margin);
  const right = viewportLeft + width - margin, bottom = viewportTop + height - margin;
  const above = box.top - viewportTop - margin - gap, below = bottom - box.bottom - gap;
  const flip = below < Math.min(panel.scrollHeight || 260, maxHeight) && above > below;
  const left = Math.max(viewportLeft + margin,
    Math.min(align === "start" ? box.left : box.right - panelWidth, right - panelWidth));
  panel.style.width = panelWidth + "px";
  panel.style.maxHeight = Math.max(0, Math.min(maxHeight, flip ? above : below)) + "px";
  panel.style.left = left + "px";
  panel.style.top = flip ? "auto" : box.bottom + gap + "px";
  panel.style.bottom = flip ? win.innerHeight - box.top + gap + "px" : "auto";
  panel.dataset.placement = flip ? "above" : "below";
}

/** @param {HTMLElement} trigger @param {HTMLElement} panel */
export function positionOverviewPopover(trigger, panel, {
  align = "end", maxHeight = 340, gap = 8, close = true,
} = {}) {
  const win = panel.ownerDocument.defaultView;
  panel.setAttribute("popover", "auto");
  panel.classList.add("utility-popover");
  // Opts the panel into the bundled Floating UI owner; without the bundle these are inert.
  Object.assign(panel.dataset, { floatingPopover: align, floatingMaxHeight: String(maxHeight),
    floatingGap: String(gap) });
  if (close) {
    const doc = panel.ownerDocument;
    const actions = doc.createElement("div");
    actions.className = "utility-popover-actions";
    const dismiss = doc.createElement("button");
    dismiss.type = "button";
    dismiss.className = "utility-popover-close";
    dismiss.textContent = "Close";
    const hide = () => {
      panel.hidePopover();
      trigger.focus({ preventScroll: true });
    };
    dismiss.addEventListener("click", hide);
    panel.addEventListener("keydown", (event) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      hide();
    });
    actions.append(dismiss);
    panel.append(actions);
  }
  let observer = null;
  const viewport = win.visualViewport;
  const stop = () => {
    win.removeEventListener("resize", place);
    win.removeEventListener("scroll", followScroll, true);
    viewport?.removeEventListener("resize", place);
    viewport?.removeEventListener("scroll", place);
    observer?.disconnect();
    observer = null;
  };
  const place = () => {
    if (!trigger.isConnected || !panel.isConnected) { stop(); return; }
    const box = trigger.getBoundingClientRect();
    placeOverviewPanel(panel, box, win, { viewport, align, maxHeight, gap });
  };
  const followScroll = (event) => {
    if (!event.composedPath().includes(panel)) place();
  };
  panel.addEventListener("beforetoggle", (event) => {
    stop();
    if (event.newState !== "open") return;
    place();
    // The bundled Floating UI owner, when present, keeps an opted-in popover anchored.
    if (panel.dataset.floatingOwner) return;
    win.requestAnimationFrame(() => { if (panel.matches(":popover-open")) place(); });
    win.addEventListener("resize", place);
    win.addEventListener("scroll", followScroll, true);
    viewport?.addEventListener("resize", place);
    viewport?.addEventListener("scroll", place);
    // A detached trigger releases the listeners after a redraw.
    observer = new win.ResizeObserver(place);
    observer.observe(trigger);
  });
}

/** Use a native disclosure button to control an anchored utility surface. */
export function presentUtilityDetails(details, panel) {
  const summary = details.querySelector("summary");
  if (!summary || !panel || details.dataset.overviewPopover) return;
  details.dataset.overviewPopover = "1";
  panel.classList.add("overview-detail-popover");
  positionOverviewPopover(summary, panel);
  // Native light dismissal covers clicks and Escape, but Tab can leave the
  // next page control under the open panel.
  details.addEventListener("focusout", (event) => {
    if (event.relatedTarget && !details.contains(event.relatedTarget)
      && panel.matches(":popover-open"))
      panel.hidePopover();
  });
  let openOnPress = false;
  summary.addEventListener("pointerdown", () => {
    openOnPress = panel.matches(":popover-open");
  });
  summary.addEventListener("click", (event) => {
    // Light dismissal can close the popover before the summary's default click toggles it.
    if (event.detail > 0 && openOnPress && !details.open) event.preventDefault();
  });
  details.addEventListener("toggle", () => {
    if (!panel.isConnected) return;
    if (details.open) panel.showPopover({ source: summary }); else panel.hidePopover();
  });
  panel.addEventListener("beforetoggle", (event) => {
    if (event.newState === "closed") details.open = false;
  });
  if (details.open) panel.showPopover({ source: summary });
}

/** @param {ParentNode} root */
export function presentOverviewDetails(root) {
  for (const details of root.querySelectorAll(".asset-note, .overview-action-picker, "
    + ".overview-page:has(.overview-portfolio) .workflow-details")) {
    presentUtilityDetails(details,
      details.querySelector(".asset-note-body, .shared-control, .asset-choices"));
  }
}
