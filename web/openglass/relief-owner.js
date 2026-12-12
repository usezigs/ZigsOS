// The wallet has a single decorative relief. No balance or device state enters here.
export function observeRelief(root) {
  const selector = "#panel-overview .overview-vault-engraving";
  const staticOnly = matchMedia("(prefers-reduced-motion: reduce), (forced-colors: active), "
    + "(prefers-reduced-transparency: reduce), (update: slow), (hover: none), (pointer: coarse)");
  let current, release;
  const clear = () => {
    release?.();
    release = current = null;
  };
  const path = "/relight.js";
  const available = () => !staticOnly.matches && !navigator.connection?.saveData;
  const underPointer = host => host.isConnected && host.matches(":hover") && available();
  function enter(event) {
    const host = event.target.closest?.(selector);
    if (!host || current === host || event.pointerType !== "mouse" || !available()) return;
    clear();
    current = host;
    activate(host, event);
  }
  async function activate(host, event) {
    try {
      const { relight } = await import(path);
      if (current !== host) return;
      if (!underPointer(host)) return clear();
      release = relight(host, "/assets/brand/onyx-normals.webp", event);
    } catch { if (current === host) clear(); }
  }
  root.addEventListener("pointerover", enter, { passive: true });
  window.addEventListener("pagehide", clear);
  return () => { if (current && !current.isConnected) clear(); };
}
