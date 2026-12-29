// Decorative openings for verified wallets. Keep artwork inside the destination identity slot.
import { createInterfaceMotionScope } from "./interface-motion.js";
import { renderWalletLeather } from "./wallet-leather-art.js";

const MARK = ".wallet-leather-mark";
const REQUEST_MS = 400;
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

function playOpening(mark, art, motion, settle, source) {
  const duration = motion.options("completion").duration * 1000;
  const still = mark.querySelector(".wallet-leather-still");
  if (!duration || !still) return false;
  const stage = openingLayers(mark, art);
  if (!stage) return false;
  const frame = stage.firstElementChild;
  const [, card, front] = frame.children;
  const animations = [];
  const play = (node, frames) => {
    const animation = node.animate(frames, { duration, fill: "both" });
    animations.push(animation);
    return animation;
  };

  // The selected tile gives the card its direction, without covering the wallet or cloning its data.
  const destination = mark.getBoundingClientRect();
  const dx = source ? Math.sign(source.left - destination.left) * 6 : 0;
  const dy = source ? Math.sign(source.top - destination.top) * 6 : 0;
  mark.append(stage);
  try {
    play(still, [{ opacity: 0 }, { opacity: 0, offset: .78 }, { opacity: 1 }]);
    play(frame, [
      { transform: `translate(${dx}px, ${dy}px) scale(.96) rotateX(0deg)` },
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

function controller(doc) {
  let pending = null, active = null;
  const shown = new WeakSet();
  const stop = () => {
    const previous = active;
    active = null;
    previous?.cleanup();
  };
  const reset = () => { pending = null; stop(); };
  const motion = createInterfaceMotionScope(doc, { material: true, onChange: () => { if (!motion.allowed()) reset(); } });
  motion.on(doc, "pointerdown", reset, true);
  motion.on(doc, "keydown", reset, true);
  motion.on(doc, "scroll", reset, true);
  motion.on(doc.defaultView, "resize", reset);
  const viewport = doc.defaultView.visualViewport;
  if (viewport) motion.on(viewport, "resize", reset);
  return {
    request(event, wallet, expand) {
      reset();
      const mark = event.currentTarget?.querySelector(MARK);
      const key = mark?._walletIdentityKey;
      if (!event.detail || !key || shown.has(key) || !motion.allowed()) return;
      const source = expand && mark.getBoundingClientRect();
      if (expand && (!mark._walletLeather || !source.width || !source.height
        || source.right <= 0 || source.bottom <= 0
        || source.left >= doc.defaultView.innerWidth || source.top >= doc.defaultView.innerHeight)) return;
      pending = { wallet, key, source, until: performance.now() + REQUEST_MS };
    },
    present({ wallet, panel, mark, blocked, overview }) {
      const attention = overview?.querySelector("[role=alert], .notice.bad");
      if (active) {
        if (blocked || active.wallet !== wallet || panel !== "overview" || active.mark !== mark
          || active.request.key !== mark?._walletIdentityKey || attention) stop();
      }
      if (!pending) return;
      if (blocked || pending.wallet !== wallet || panel !== "overview"
        || performance.now() > pending.until || !motion.allowed()) { pending = null; return; }
      if (!markReady(mark, pending.key)) return;
      const request = pending;
      pending = null;
      const finish = () => { if (active?.request === request) stop(); };
      if (attention || !overview?.isConnected) return;
      const cleanup = playOpening(mark, mark._walletLeather, motion, finish, request.source);
      if (!cleanup) return;
      shown.add(request.key);
      active = { request, wallet, mark, cleanup };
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
