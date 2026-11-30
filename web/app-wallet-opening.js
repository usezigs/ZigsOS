// Decorative openings for verified wallets. Home opens the workspace, while routine switches use the identity slot.
import { createInterfaceMotionScope } from "./interface-motion.js";
import { renderWalletLeather, renderWalletLeatherTile, WALLET_LEATHER_TILE } from "./wallet-leather-art.js";
import { playWalletHomeScene, walletHomePreview } from "./wallet-home-opening-scene.js";

const MARK = ".wallet-leather-mark";
const REQUEST_MS = 1500;
const HOME_REQUEST_MS = 1500;
const markReady = (mark, key) =>
  !!mark && mark._walletIdentityKey === key && !!mark._walletLeather;
const controllers = new WeakMap();

function paintFrame(doc, art, { width, height, render }) {
  const frame = doc.createElement("span");
  frame.className = "wallet-opening-frame";
  for (const layer of ["back", "card", "front"]) {
    const canvas = doc.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    if (!render(canvas, art.leather, { layer, materials: art.materials })) return null;
    canvas.className = "wallet-opening-" + layer;
    frame.append(canvas);
  }
  return frame;
}

function openingLayers(mark, art) {
  const doc = mark.ownerDocument;
  const frame = paintFrame(doc, art, { width: 192, height: 192, render: renderWalletLeather });
  if (!frame) return null;
  const stage = doc.createElement("span");
  stage.className = "wallet-opening-stage";
  stage.setAttribute("aria-hidden", "true");
  stage.append(frame);
  return stage;
}

function playOpening(mark, art, motion, settle) {
  const stage = openingLayers(mark, art);
  const still = mark.querySelector(".wallet-leather-still");
  if (!stage || !still) return false;
  const frame = stage.firstElementChild;
  const [, card, front] = frame.children;
  const timing = motion.options("completion");
  const duration = timing.duration * 2 * 1000;
  if (!duration) return false;
  const animations = [];
  const play = (node, frames) => {
    const animation = node.animate(frames, { duration, fill: "both" });
    animations.push(animation);
    return animation;
  };

  mark.append(stage);
  try {
    play(still, [{ opacity: 0 }, { opacity: 0, offset: .78 }, { opacity: 1 }]);
    play(frame, [
      { transform: "scale(.96) rotateX(0deg)" },
      { transform: "scale(1.18) rotateX(-9deg)", offset: .32, easing: "ease-in-out" },
      { transform: "scale(1) rotateX(0deg)", offset: .87 },
      { transform: "none" },
    ]);
    play(card, [
      { transform: "translateY(0)" },
      { transform: "translateY(-13%) rotate(-5deg)", offset: .4, easing: "ease-in-out" },
      { transform: "translateY(0)", offset: .84 },
      { transform: "none" },
    ]);
    play(front, [
      { transform: "rotateX(0deg)" },
      { transform: "translateY(3%) rotateX(-14deg)", offset: .37, easing: "ease-in-out" },
      { transform: "none", offset: .85 },
      { transform: "none" },
    ]);
    const fade = play(stage, [{ opacity: 1 }, { opacity: 1, offset: .78 }, { opacity: 0 }]);
    fade.finished.then(settle, settle);
  } catch {
    stage.remove();
    for (const animation of animations) animation.cancel();
    return false;
  }
  return () => {
    stage.remove();
    for (const animation of animations) animation.cancel();
  };
}

function backdropFragment(node) {
  const { left, top, width, height } = node.getBoundingClientRect();
  const box = node.ownerDocument.createElement("div");
  box.className = "wallet-home-opening-home";
  Object.assign(box.style, {
    left: `${left}px`, top: `${top}px`, width: `${width}px`, height: `${height}px`,
  });
  const still = node.cloneNode(true);
  // Keep the copy outside all renderer hooks and omit wallet facts and any form.
  for (const item of still.querySelectorAll("form, input, select, textarea, dialog, [popover], .ri-end, .vault-rule, .side-meta, .side-tail, [role=alert]")) item.remove();
  for (const item of [still, ...still.querySelectorAll("*")]) {
    for (const { name } of [...item.attributes]) {
      if (name === "id" || name.startsWith("data-") || name.startsWith("on")) item.removeAttribute(name);
    }
  }
  box.append(still);
  return { box, still };
}

function homeBackdrop(row) {
  const home = row.closest(".welcome");
  const workspace = home?.closest(".main");
  if (!workspace || home.querySelector("form, [role=alert]")) return null;
  const doc = home.ownerDocument;
  const backdrop = doc.createElement("div");
  backdrop.className = "wallet-home-opening-lobby";
  if (home.closest(".zigs-openglass")) backdrop.classList.add("zigs-openglass");
  // The existing rail stays visible through the backdrop. Cover only the workspace
  // beneath the departing Home surface, which is already mounted at its final size.
  const cover = doc.createElement("div");
  cover.className = "wallet-home-opening-lobby-cover";
  const { left, top } = workspace.getBoundingClientRect();
  cover.style.left = `${Math.max(0, left)}px`;
  cover.style.top = `${Math.max(0, top)}px`;
  const { box, still } = backdropFragment(home);
  box.classList.add("lobby-home");
  still.querySelector(".home-scene-live")?.classList.remove("home-scene-live");
  const outlines = ".home-hero, .wallet-vault-card";
  const copies = still.querySelectorAll(outlines);
  [...home.querySelectorAll(outlines)].forEach((item, index) => {
    copies[index].style.height = `${item.getBoundingClientRect().height}px`;
  });
  const tiles = still.querySelectorAll(".wallet-vault-card");
  [...home.querySelectorAll(".wallet-vault-card")].forEach((tile, index) => {
    const copy = tiles[index];
    if (!copy) return;
    if (tile === row) {
      copy.style.visibility = "hidden";
      return;
    }
    const label = tile.querySelector(".vault-card-copy");
    const copyLabel = copy.querySelector(".vault-card-copy");
    if (label && copyLabel) copyLabel.style.minHeight = `${label.getBoundingClientRect().height}px`;
    const canvas = tile.querySelector(".wallet-leather-still");
    if (canvas) copy.querySelector("canvas")?.getContext("2d")?.drawImage(canvas, 0, 0);
  });
  backdrop.append(cover, box);
  return backdrop;
}

function playExpansion(request, overview, art, motion, settle) {
  const doc = overview.ownerDocument;
  const frame = paintFrame(doc, art, { ...WALLET_LEATHER_TILE, render: renderWalletLeatherTile });
  const { duration, ease } = motion.options("completion");
  if (!frame || !duration) return null;
  return playWalletHomeScene({
    doc, source: request.source, backdrop: request.backdrop, frame,
    preview: walletHomePreview(doc), curve: Array.isArray(ease) ? `cubic-bezier(${ease.join(",")})` : ease,
    settle,
  });
}

function controller(doc) {
  let pending = null, active = null;
  const shown = new WeakSet();
  const stop = () => {
    const previous = active;
    active = null;
    previous?.cleanup();
  };
  const reset = () => { pending = null; stop(); };
  const motion = createInterfaceMotionScope(doc, { onChange: () => { if (!motion.allowed()) reset(); } });
  motion.on(doc, "pointerdown", event => {
    if (!active?.intercepts?.(event.target)) reset();
  }, true);
  motion.on(doc, "keydown", reset, true);
  motion.on(doc, "scroll", stop, true);
  motion.on(doc.defaultView, "resize", reset);
  const viewport = doc.defaultView.visualViewport;
  if (viewport) motion.on(viewport, "resize", reset);
  return {
    request(event, wallet, expand) {
      reset();
      const mark = event.currentTarget?.querySelector(MARK);
      const key = mark?._walletIdentityKey;
      if (!event.detail || !key || (!expand && shown.has(key)) || !motion.allowed()) return;
      const source = expand && mark.getBoundingClientRect();
      if (expand && (!mark._walletLeather || !source.width || !source.height
        || source.right <= 0 || source.bottom <= 0
        || source.left >= doc.defaultView.innerWidth || source.top >= doc.defaultView.innerHeight)) return;
      const backdrop = expand && homeBackdrop(event.currentTarget);
      if (expand && !backdrop) return;
      pending = { wallet, key, source, backdrop, until: performance.now() + (expand ? HOME_REQUEST_MS : REQUEST_MS) };
    },
    present({ wallet, panel, mark, blocked, overview }) {
      const attention = overview?.querySelector("[role=alert], .notice.bad");
      if (active) {
        const sameArtwork = active.request.source ? mark?._walletIdentityKey === active.request.key : active.mark === mark;
        if (blocked || active.wallet !== wallet || panel !== "overview" || !sameArtwork
          || (active.request.source && (!overview?.isConnected || attention))) stop();
      }
      if (!pending) return;
      if (blocked || pending.wallet !== wallet || panel !== "overview"
        || performance.now() > pending.until || !motion.allowed()) { pending = null; return; }
      if (!markReady(mark, pending.key)) return;
      const request = pending;
      pending = null;
      const finish = () => { if (active?.request === request) stop(); };
      if (request.source && (!overview?.isConnected || attention)) return;
      const effect = request.source ? playExpansion(request, overview, mark._walletLeather, motion, finish)
        : { cleanup: playOpening(mark, mark._walletLeather, motion, finish) };
      if (!effect?.cleanup) return;
      if (!request.source) shown.add(request.key);
      active = { request, wallet, mark, ...effect };
    },
  };
}

export function requestWalletOpening(event, wallet, { expand = false } = {}) {
  const doc = event.currentTarget.ownerDocument;
  try {
    if (!controllers.has(doc)) controllers.set(doc, controller(doc));
    controllers.get(doc).request(event, wallet, expand);
  } catch { /* The native wallet selection is independent of the illustration. */ }
}

export function presentWalletOpening(doc, state) {
  try { controllers.get(doc)?.present(state); }
  catch { /* The Overview is already rendered and interactive. */ }
}
