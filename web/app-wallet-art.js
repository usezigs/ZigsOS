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

// Document-local presentation memory only: no wallet fields or persisted flag.
const dismissedReveals = new Set();

export function walletReveal(g, onContinue) {
  const facts = walletArtFacts(g);
  if (!facts) return null;
  const key = JSON.stringify([facts.network, facts.address]);
  if (dismissedReveals.has(key)) return null;
  const entry = walletArtEntry(facts);
  const dismiss = () => { dismissedReveals.add(key); onContinue(); };
  const rarity = el("p", { class: "wallet-identity-rarity" });
  const scene = el("div", { class: "wallet-reveal-scene" }, leatherMark(entry, 208));
  const reveal = el("section", { class: "wallet-reveal surface-quiet", "aria-labelledby": "wallet-reveal-title",
    "data-key": "wallet-reveal", tabindex: "-1" },
    scene,
    el("div", { class: "wallet-reveal-copy" }, el("h2", { id: "wallet-reveal-title" }, "Meet your new wallet"),
      el("p", { class: "wallet-reveal-name" }, g.name), rarity),
    el("div", { class: "wallet-reveal-actions" },
      el("button", { class: "btn primary", type: "button", "data-key": "wallet-reveal-continue", onclick: dismiss },
        "Continue to backup options")),
    el("details", { class: "wallet-art-explanation" }, el("summary", {}, "How your wallet art is made"),
      el("p", { class: "small muted" }, "Your verified public Zcash address and network set the stripe pattern and artwork tier. Both stay the same across devices and renames."),
      el("p", { class: "small muted" }, "Use the full safety number or address when verifying your wallet.")));
  const describe = () => {
    const tier = entry?.descriptor?.traits.rarity;
    if (!tier) return;
    const label = tier === "Epic Identity" ? "Elite" : tier.split(" ")[0];
    rarity.textContent = label + " artwork";
    rarity.dataset.identityRarity = label.toLowerCase();
  };
  if (entry?.descriptor) describe(); else void entry?.ready.then(describe);
  return reveal;
}
