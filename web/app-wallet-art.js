// Read-only adaptation of existing local address-verification facts. Art never grants readiness.
import { ready, state } from "./app-state.js";
import { myVerified } from "./app-dkg.js";
import { mySeatSecrets } from "./app-keystore.js";
import { el } from "./app-dom.js";
import { icon } from "./app-icons.js";
import { walletArtEntry } from "./wallet-art.js";
import {
  describeWalletLeather, loadWalletLeatherMaterials, renderWalletLeather, renderWalletLeatherTile, WALLET_LEATHER_TILE,
} from "./wallet-leather-art.js";

export function walletArtFacts(g = state.g) {
  if (!g || g.unreadable || g.networkMoved) return null;
  const open = g.id === state.gid, w = open ? state.wallet : ready[g.id];
  if (!w?.address || !w.birthday || w.network !== (g.network || "testnet")) return null;
  const verified = open ? myVerified() : mySeatSecrets(g.id).some(([, s]) =>
    s.checkedWallet === JSON.stringify(w));
  return verified ? { address: w.address, network: w.network, verified: true } : null;
}

// One identity shares its painted stills across ordinary redraws. The current
// wallet artwork cache bounds these entries without retaining detached UI nodes.
const leatherEntries = new WeakMap();
const tileStills = new Map();
const TILE_CACHE_LIMIT = 12;

function leatherEntry(entry, doc) {
  let cached = leatherEntries.get(entry);
  if (cached) return cached;
  cached = { artwork: null, stills: new Map() };
  cached.ready = entry.ready.then(async () => {
    if (!entry.descriptor) return;
    const leather = describeWalletLeather(entry.descriptor);
    if (!leather) return;
    const materials = await loadWalletLeatherMaterials(doc).catch(() => undefined);
    cached.artwork = { leather, materials };
  }).catch(() => { /* Keep the neutral wallet glyph if artwork cannot load. */ });
  leatherEntries.set(entry, cached);
  return cached;
}

function leatherStill(doc, cached, pixels) {
  if (!cached.stills.has(pixels)) {
    const still = doc.createElement("canvas");
    still.width = still.height = pixels;
    const { leather, materials } = cached.artwork;
    cached.stills.set(pixels, renderWalletLeather(still, leather, { materials }) ? still : null);
  }
  return cached.stills.get(pixels);
}

function leatherTileStill(doc, artwork) {
  if (tileStills.has(artwork)) return tileStills.get(artwork);
  const still = doc.createElement("canvas");
  still.width = WALLET_LEATHER_TILE.width;
  still.height = WALLET_LEATHER_TILE.height;
  const { leather, materials } = artwork;
  if (!renderWalletLeatherTile(still, leather, { materials })) return null;
  if (tileStills.size >= TILE_CACHE_LIMIT) tileStills.delete(tileStills.keys().next().value);
  tileStills.set(artwork, still);
  return still;
}

function paintMark(mark, cached, size, tile) {
  const doc = mark.ownerDocument;
  try {
    const still = cached.artwork && (tile ? leatherTileStill(doc, cached.artwork)
      : leatherStill(doc, cached, size > 96 ? 448 : 192));
    if (still) {
      const canvas = doc.createElement("canvas");
      canvas.className = "wallet-leather-still";
      const square = Math.ceil(size * Math.min(doc.defaultView?.devicePixelRatio || 1, 2));
      canvas.width = tile ? still.width : square;
      canvas.height = tile ? still.height : square;
      const ctx = canvas.getContext("2d");
      if (ctx) {
        ctx.drawImage(still, 0, 0, canvas.width, canvas.height);
        mark.replaceChildren(canvas);
        mark._walletLeather = cached.artwork;
        mark.dataset.artState = "ready";
        return;
      }
    }
  } catch { /* This optional picture cannot interrupt native wallet controls. */ }
  mark.dataset.artState = "unavailable";
}

function leatherMark(entry, size, tile = false) {
  const mark = el("span", { class: "wallet-leather-mark" + (tile ? " wallet-leather-tile-mark" : ""), "aria-hidden": "true",
    style: "--wallet-leather-size:" + size + "px",
    "data-art-state": entry ? "loading" : "unavailable" }, icon("wallet"));
  mark._walletIdentityKey = entry;
  if (entry) {
    const cached = leatherEntry(entry, mark.ownerDocument);
    if (cached.artwork) paintMark(mark, cached, size, tile);
    else void cached.ready.then(() => paintMark(mark, cached, size, tile));
  }
  return mark;
}

export function walletMark(g = state.g, size = 48) {
  return leatherMark(walletArtEntry(walletArtFacts(g)), size);
}

export function walletTileArt(g) {
  return leatherMark(walletArtEntry(walletArtFacts(g)), 64, true);
}

const REVEAL_DURATION = 6000;
const STATIC_REVEAL = "(prefers-reduced-motion: reduce), (forced-colors: active), (update: slow)";
// Illustrative artwork directions only. These are never wallet data or setup operations.
const artworkScript = [
  "const wallet = artwork.create();",
  "wallet.addStripes();",
  "artwork.addStitching(wallet);",
  "artwork.reveal(wallet);",
];

// Document-local presentation memory only: no wallet fields or persisted flag.
const reveals = new Map();

export function walletRevealPending(g) {
  const facts = walletArtFacts(g);
  if (!facts) return false;
  return !reveals.get(JSON.stringify([facts.network, facts.address]))?.dismissed;
}

const RARITY_TIERS = [
  ["common", "Common", "~71%", "Signature brushed zebra leather & stripe pattern."],
  ["uncommon", "Uncommon", "~24%", "Distinct tonal stripe & contrast pairing."],
  ["rare", "Rare", "4%", "Collector edition with signature ember inlay."],
  ["elite", "Elite", "1%", "Rarest finish with bespoke collector inlay."],
];

function walletRarityDialog(activeTier) {
  const close = () => dlg.close();
  const dlg = el("dialog", {
    class: "dialog wallet-rarity-dialog", "aria-labelledby": "wallet-rarity-title",
    onclick: (ev) => { if (ev.target === dlg) close(); },
  },
    el("div", { class: "card-head" },
      el("h3", { id: "wallet-rarity-title" }, "Wallet artwork & rarities"),
      el("button", { class: "icon-btn wallet-rarity-close", type: "button",
        "aria-label": "Close", onclick: close }, icon("close"))),
    el("p", { class: "small muted" },
      "Your verified public Zcash address and network deterministically set this wallet’s leather pattern and rarity tier. Both stay identical across devices and renames."),
    el("ul", { class: "wallet-rarity-tiers" }, RARITY_TIERS.map(([id, name, odds, note]) =>
      el("li", { class: "wallet-rarity-tier" + (activeTier === id ? " is-current" : ""),
        "data-identity-rarity": id },
        el("div", { class: "wallet-rarity-tier-head" },
          el("strong", {}, name),
          activeTier === id ? el("span", { class: "wallet-rarity-you" }, "Your wallet") : null,
          el("span", { class: "wallet-rarity-odds" }, odds)),
        el("span", { class: "small muted" }, note)))),
    el("p", { class: "small muted wallet-rarity-note" },
      "Artwork is visual only — use the full safety number or address when verifying your wallet."));
  return dlg;
}

export function walletReveal(g, onContinue, completionMark = null, actionLabel = "Open wallet") {
  const facts = walletArtFacts(g);
  if (!facts) return null;
  const key = JSON.stringify([facts.network, facts.address]);
  let visit = reveals.get(key);
  if (visit?.dismissed) return null;
  if (!visit) {
    visit = { started: performance.now(), dismissed: false, settled: false };
    reveals.set(key, visit);
  }
  const entry = walletArtEntry(facts);
  const dismiss = () => { visit.dismissed = true; onContinue(); };
  let activeTier = "common";
  const rarityText = el("span", {});
  const infoBtn = el("button", {
    class: "wallet-rarity-info-btn", type: "button",
    "aria-label": "About wallet artwork and rarities",
    onclick: () => {
      const dlg = walletRarityDialog(activeTier);
      document.body.append(dlg);
      dlg.addEventListener("close", () => dlg.remove(), { once: true });
      globalThis.zigsGlass?.motion?.openOverlay(dlg, { kind: "review" });
      dlg.showModal();
    },
  }, icon("info"));
  const rarity = el("p", { class: "wallet-identity-rarity" }, rarityText, infoBtn);
  const scene = el("div", { class: "wallet-reveal-scene" },
    completionMark,
    el("div", { class: "wallet-reveal-code", "aria-hidden": "true" },
      el("span", { class: "wallet-reveal-code-title" }, "Artwork preview"),
      el("code", {}, artworkScript.map(line => el("span", { class: "wallet-code-line" }, line)))),
    el("div", { class: "wallet-reveal-wallet" }, leatherMark(entry, 208)));
  const reveal = el("section", { class: "wallet-reveal surface-quiet", "aria-labelledby": "wallet-reveal-title",
    "data-key": "wallet-reveal", tabindex: "-1" },
    scene,
    el("div", { class: "wallet-reveal-copy" }, el("h2", { id: "wallet-reveal-title" }, "Meet your new wallet"),
      el("p", { class: "wallet-reveal-name" }, g.name), rarity),
    el("div", { class: "wallet-reveal-actions" },
      el("button", { class: "btn primary", type: "button", "data-key": "wallet-reveal-continue", onclick: dismiss },
        actionLabel)));
  reveal._walletRevealVisit = visit;
  const describe = () => {
    const tier = entry?.descriptor?.traits.rarity;
    if (!tier) return;
    const label = tier === "Epic Identity" ? "Elite" : tier.split(" ")[0];
    activeTier = label.toLowerCase();
    rarityText.textContent = label + " artwork";
    rarity.dataset.identityRarity = activeTier;
  };
  if (entry?.descriptor) describe(); else void entry?.ready.then(describe);
  return reveal;
}

// Resume the same decorative timeline after ordinary DOM redraws. It never owns readiness.
const revealDocuments = new WeakSet();
export function presentWalletReveal(doc) {
  if (!revealDocuments.has(doc)) {
    revealDocuments.add(doc);
    const settle = () => {
      const current = doc.querySelector(".wallet-reveal");
      if (current?._walletRevealVisit) current._walletRevealVisit.settled = true;
      current?.classList.remove("wallet-reveal-playing");
    };
    doc.addEventListener("visibilitychange", () => { if (doc.hidden) settle(); });
    doc.defaultView?.matchMedia?.(STATIC_REVEAL)
      .addEventListener?.("change", event => { if (event.matches) settle(); });
  }
  const node = doc.querySelector(".wallet-reveal"), visit = node?._walletRevealVisit;
  if (!visit) return;
  if (doc.hidden || doc.defaultView?.matchMedia?.(STATIC_REVEAL).matches) visit.settled = true;
  const elapsed = performance.now() - visit.started;
  node.style.setProperty("--wallet-reveal-duration", REVEAL_DURATION + "ms");
  node.style.setProperty("--wallet-reveal-offset", -Math.min(elapsed, REVEAL_DURATION) + "ms");
  node.classList.toggle("wallet-reveal-playing", !visit.settled && elapsed < REVEAL_DURATION);
}
