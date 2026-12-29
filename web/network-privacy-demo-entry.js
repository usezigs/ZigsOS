// Select the transport before starting wallet modules, including for bookmarked private links.
import { startPrivateEntry } from "./connection-picker.js";
import { knownFileWallet } from "./file-setup-store.js";
const { torWallet, torGateway } = document.documentElement.dataset;
const files = /^\/openglass-dist\/file-setup(?:\.html)?$/.test(location.pathname);
function privateLink(hash) {
  const id = /^#([a-f0-9]{20})(?:\.|$)/.exec(hash)?.[1];
  return hash.includes("!file1.") || (id && knownFileWallet(id));
}
async function loadWallet() {
  if (files || document.documentElement.dataset.walletRelay === "1") await import("./shim.js");
  // Only after selecting the regular transport, overlap the static download with
  // the view modules. The engine loader still owns instantiation and readiness.
  // Chromium reuses this speculative fetch. WebKit can request it twice
  // with an empty cache. Elsewhere leave the single fetch to the loader.
  const reuse = /(?:Chrome|Chromium)\//.test(navigator.userAgent);
  if (!files && location.pathname !== "/tor-wallet" && reuse) {
    const hint = document.createElement("link");
    hint.rel = "preload";
    hint.as = "fetch";
    hint.crossOrigin = "anonymous";
    hint.href = "/pkg/zigs_engine_bg.wasm";
    document.head.append(hint);
  }
  await import("./app.js");
}
if (files) {
  const { startFileSetup } = await import("./file-setup-session.js");
  await startFileSetup();
  await loadWallet();
} else if (location.pathname === "/tor-wallet") {
  if (torWallet !== "active") throw new Error("Tor wallet configuration unavailable");
  await (await import("./tor-wallet-session.js")).startTorWallet(torGateway);
  await loadWallet();
} else {
  const hash = location.hash;
  const diagnostic = hash === "#tor-check" || hash.startsWith("#tor-business/");
  if (diagnostic || new URLSearchParams(location.search).get("connection") === "tor" || privateLink(hash)) {
    startPrivateEntry(torGateway, diagnostic);
  } else {
    window.addEventListener("hashchange", event => {
      if (!privateLink(location.hash)) return;
      event.stopImmediatePropagation();
      location.reload();
    }, true);
    try {
      await loadWallet();
    } catch {
      const notice = document.createElement("section");
      notice.className = "notice bad";
      notice.setAttribute("role", "alert");
      notice.textContent = "The wallet could not open. ";
      const retry = document.createElement("button");
      retry.className = "btn";
      retry.textContent = "Reload wallet";
      retry.onclick = () => location.reload();
      notice.append(retry);
      document.body.prepend(notice);
    }
  }
}
