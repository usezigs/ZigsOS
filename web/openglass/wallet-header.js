// Keep a tall wallet title in the page flow. A sticky header should never
// consume most of the space a keyboard user needs for the actual task.
export function watchWalletHeader(root) {
  let header;
  function fit() {
    if (!header) return;
    header.toggleAttribute("data-flow", header.offsetHeight > window.innerHeight / 3);
  }
  const observer = new ResizeObserver(fit);
  function resize() {
    fit();
    const field = document.activeElement;
    if (!root.contains(field)) return;
    if (!field.matches("#app :is(input,textarea,[contenteditable])")) return;
    if (field.closest("dialog, .dialog, .drawer, [popover]")) return;
    requestAnimationFrame(() => {
      if (field === document.activeElement) reveal(field, header);
    });
  }
  window.addEventListener("resize", resize);
  window.visualViewport?.addEventListener("resize", resize);
  root.addEventListener("focusin", ({ target }) => {
    if (!target.closest("#app")) return;
    // Activity and Solana own the scroll position of a focused receipt while
    // records refresh. A retained link must not undo the user's manual scroll.
    if (target.closest('#panel-solana [data-sol="proposals"], [data-sol^="tx-"],'
      + ' #panel-activity [data-key^="zec-received:"]')) return;
    if (target.closest("dialog, .dialog, .drawer, [popover]")) return;
    requestAnimationFrame(() => {
      if (target === document.activeElement && target.matches(":focus-visible"))
        reveal(target, header);
    });
  });
  return () => {
    const current = root.querySelector("#app > .wallet-context-header.dashboard-wallet-header");
    if (current === header) return;
    observer.disconnect();
    header = current;
    if (header) observer.observe(header);
  };
}

// The native Tab scroll can leave all or part of a focus ring under fixed UI.
function dockEdge() {
  const dock = document.getElementById("tab-bar")?.getBoundingClientRect();
  return dock?.height ? dock.top : window.innerHeight;
}

function visibleBounds(target, header) {
  const viewport = window.visualViewport;
  const start = viewport?.offsetTop ?? 0;
  const bottom = Math.min(dockEdge(), start + (viewport?.height ?? window.innerHeight)) - 6;
  const pinned = header && !header.contains(target)
    && getComputedStyle(header).position === "sticky";
  const top = Math.max(start, pinned ? header.getBoundingClientRect().bottom : 0) + 6;
  return { top, bottom };
}

function reveal(target, header) {
  const box = target.getBoundingClientRect();
  const { top, bottom } = visibleBounds(target, header);
  const delta = box.height > bottom - top ? box.top - top
    : Math.min(0, box.top - top) + Math.max(0, box.bottom - bottom);
  if (delta) window.scrollBy({ top: delta, behavior: "instant" });
}
