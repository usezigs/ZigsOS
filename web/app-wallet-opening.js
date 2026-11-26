// One decorative opening for a verified wallet selected in this document.
import { createInterfaceMotionScope } from "./interface-motion.js";
import { renderWalletLeather } from "./wallet-leather-art.js";

const MARK = ".wallet-leather-mark";
const REQUEST_MS = 650;
const controllers = new WeakMap();

function openingLayers(mark, art) {
  const doc = mark.ownerDocument;
  const stage = doc.createElement("span");
  stage.className = "wallet-opening-stage";
  stage.setAttribute("aria-hidden", "true");
  const frame = doc.createElement("span");
  frame.className = "wallet-opening-frame";
  for (const layer of ["back", "card", "front"]) {
    const canvas = doc.createElement("canvas");
    canvas.width = canvas.height = 192;
    if (!renderWalletLeather(canvas, art.leather, { layer, materials: art.materials })) return null;
    canvas.className = "wallet-opening-" + layer;
    frame.append(canvas);
  }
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
  motion.on(doc, "pointerdown", reset, true);
  motion.on(doc, "keydown", reset, true);
  motion.on(doc, "scroll", stop, true);
  motion.on(doc.defaultView, "resize", reset);
  return {
    request(event, wallet) {
      reset();
      const mark = event.currentTarget?.querySelector(MARK);
      const key = mark?._walletIdentityKey;
      if (!event.detail || !key || shown.has(key) || !motion.allowed()) return;
      pending = { wallet, key, until: performance.now() + REQUEST_MS };
    },
    present({ wallet, panel, mark, blocked }) {
      if (active && (blocked || active.wallet !== wallet || panel !== "overview"
        || active.mark !== mark)) stop();
      if (!pending) return;
      if (blocked || pending.wallet !== wallet || panel !== "overview"
        || performance.now() > pending.until || !motion.allowed()) { pending = null; return; }
      if (!mark) return;
      const request = pending;
      pending = null;
      if (mark._walletIdentityKey !== request.key || !mark._walletLeather) return;
      const finish = () => { if (active?.request === request) stop(); };
      const cleanup = playOpening(mark, mark._walletLeather, motion, finish);
      if (!cleanup) return;
      shown.add(request.key);
      active = { request, wallet, mark, cleanup };
    },
  };
}

export function requestWalletOpening(event, wallet) {
  const doc = event.currentTarget.ownerDocument;
  try {
    if (!controllers.has(doc)) controllers.set(doc, controller(doc));
    controllers.get(doc).request(event, wallet);
  } catch { /* The native wallet selection is independent of the illustration. */ }
}

export function presentWalletOpening(doc, state) {
  try { controllers.get(doc)?.present(state); }
  catch { /* The Overview is already rendered and interactive. */ }
}
