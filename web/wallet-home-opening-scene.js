import { WALLET_LEATHER_TILE } from "./wallet-leather-art.js";

// The card face is an illustration of Overview. It contains no wallet records.
export function walletHomePreview(doc) {
  const sheet = doc.createElement("div");
  sheet.className = "wallet-home-opening-preview";
  sheet.innerHTML = `
    <div class="wallet-home-opening-preview-rail">
      <span class="wallet-home-opening-preview-brand">Zigs</span>
      <span>Overview</span><span>Approvals</span><span>Activity</span>
      <span>Send</span><span>Swap</span><span>Security</span><span>Recovery</span>
    </div>
    <div class="wallet-home-opening-preview-body">
      <div class="wallet-home-opening-preview-header">Overview</div>
      <div class="wallet-home-opening-preview-grid">
        <div>
          <div class="wallet-home-opening-preview-panel wallet-home-opening-preview-balance">
            <span>Balance</span><i></i><div><b></b><b></b><b></b></div>
          </div>
          <div class="wallet-home-opening-preview-label">Your assets</div>
          <div class="wallet-home-opening-preview-panel wallet-home-opening-preview-assets">
            <div><i></i><b></b></div><div><i></i><b></b></div><div><i></i><b></b></div>
          </div>
        </div>
        <div class="wallet-home-opening-preview-aside">
          <div class="wallet-home-opening-preview-label">Approvals</div>
          <div class="wallet-home-opening-preview-panel"><i></i></div>
          <div class="wallet-home-opening-preview-label">Transactions</div>
          <div class="wallet-home-opening-preview-panel"><i></i></div>
        </div>
      </div>
    </div>`;
  return sheet;
}

const box = (x, y, width, height) => ({ x, y, width, height });

function position(node, bounds) {
  Object.assign(node.style, {
    left: `${bounds.x}px`, top: `${bounds.y}px`, width: `${bounds.width}px`, height: `${bounds.height}px`,
  });
}

function mapBox(from, to) {
  return `translate(${from.x - to.x}px,${from.y - to.y}px) scale(${from.width / to.width},${from.height / to.height})`;
}

const SCENE_MS = 1180;
const beat = milliseconds => milliseconds / SCENE_MS;
const CENTERED = beat(320);
const CARD_RAISED = beat(521);
const LEATHER_CLEARED = beat(810);
const LANDING = beat(875);

export function playWalletHomeScene({ doc, source, backdrop, frame, preview, curve, settle, duration = SCENE_MS }) {
  const win = doc.defaultView;
  const width = doc.documentElement.clientWidth, height = win.innerHeight;
  if (width < 260 || height < 300 || (win.visualViewport?.scale ?? 1) > 1.01) return null;
  const size = Math.min(width * .86, height * 1.15, Math.max(540, source.width * 1.08));
  const scale = size / WALLET_LEATHER_TILE.width;
  const heroHeight = WALLET_LEATHER_TILE.height * scale;
  const hero = box((width - size) / 2, height * .55 - heroHeight / 2, size, heroHeight);
  const view = box(0, 0, width, height);
  const insert = WALLET_LEATHER_TILE.card;
  const card = box(hero.x + insert.x * scale, hero.y + insert.y * scale, insert.width * scale, insert.height * scale);
  const rise = Math.min(size * .35, height * .30);
  const raised = { ...card, y: card.y - rise };
  const start = mapBox(source, hero);
  const smooth = "ease-in-out";
  const exit = curve || "ease-out";

  const div = className => {
    const element = doc.createElement("div");
    element.className = className;
    return element;
  };
  const stage = div("wallet-opening-expansion");
  const visual = div("wallet-home-opening-visual");
  const background = div("wallet-home-opening-backdrop");
  const shade = div("wallet-home-opening-shade");
  const art = div("wallet-opening-expansion-art");
  const pocket = div("wallet-opening-expansion-art wallet-home-opening-pocket");
  const facing = div("wallet-opening-frame");
  const sheet = div("wallet-opening-workspace");
  stage.dataset.walletOpening = "workspace";
  stage.setAttribute("aria-hidden", "true");
  visual.inert = true;
  frame.classList.add("wallet-opening-frame");
  const [, metal, front] = frame.children;
  if (!metal || !front) return null;
  background.append(backdrop, shade);
  facing.append(front);
  pocket.append(facing);
  art.append(frame);
  sheet.append(preview);
  position(art, hero);
  position(pocket, hero);
  position(sheet, view);
  visual.append(background, art, sheet, pocket);
  stage.append(visual);

  const effects = [];
  let press = null;
  let release = null;
  const cleanup = () => {
    win.clearTimeout(release);
    stage.remove();
    for (const effect of effects) effect.cancel();
  };
  const finish = () => { if (press === null) settle(); };
  const play = (node, frames) => {
    const effect = node.animate(frames, { duration, fill: "both" });
    effects.push(effect);
    return effect;
  };
  // A press on the departing Home image skips the scene. Keep the transparent
  // shield through release so this gesture cannot activate the Overview beneath it.
  stage.addEventListener("pointerdown", event => {
    event.preventDefault();
    if (press !== null) return;
    press = event.pointerId;
    visual.hidden = true;
    try { stage.setPointerCapture?.(press); } catch { /* The original target still shields the press. */ }
  });
  stage.addEventListener("pointerup", event => {
    if (event.pointerId !== press) return;
    event.preventDefault();
    release = win.setTimeout(settle, 0);
  });
  stage.addEventListener("pointercancel", settle);
  stage.addEventListener("lostpointercapture", event => {
    if (event.pointerId === press && release === null) settle();
  });
  stage.addEventListener("click", event => { event.preventDefault(); settle(); });
  stage.addEventListener("contextmenu", event => { event.preventDefault(); settle(); });
  doc.body.append(stage);
  try {
    play(shade, [{ opacity: 0, easing: smooth }, { opacity: .66, offset: beat(286) }, { opacity: .66 }]);
    play(art, [
      { transform: start, opacity: 1, easing: smooth },
      { transform: "none", opacity: 1, offset: CENTERED },
      { transform: "none", opacity: 1, offset: beat(550), easing: exit },
      { transform: "translateY(3%)", opacity: 0, offset: LEATHER_CLEARED },
      { transform: "translateY(3%)", opacity: 0 },
    ]);
    play(metal, [
      { transform: "none" }, { transform: "none", offset: beat(193), easing: smooth },
      { transform: "translateY(-35%)", offset: beat(538) }, { transform: "translateY(-35%)" },
    ]);
    play(pocket, [
      { transform: start, opacity: 1, easing: smooth },
      { transform: "none", opacity: 1, offset: CENTERED },
      { transform: "translateY(4%) scaleY(.97)", opacity: 1, offset: beat(550), easing: exit },
      { transform: "translateY(6%) scaleY(.97)", opacity: 0, offset: LEATHER_CLEARED },
      { transform: "translateY(6%) scaleY(.97)", opacity: 0 },
    ]);
    play(sheet, [
      { transform: mapBox(card, view), opacity: 0 },
      { transform: mapBox({ ...card, y: card.y - rise * .5 }, view), opacity: 0, offset: beat(361), easing: smooth },
      { transform: mapBox(raised, view), opacity: 1, borderRadius: "var(--wallet-opening-corner)", offset: CARD_RAISED, easing: smooth },
      { transform: "none", opacity: 1, borderRadius: "0px", offset: LANDING },
      { transform: "none", opacity: 1, borderRadius: "0px" },
    ]);
    // Clear the schematic labels early in the dissolve so they do not double up
    // with the exact wallet text becoming visible at its native positions.
    play(preview, [{ opacity: 1 }, { opacity: 1, offset: LANDING, easing: exit },
      { opacity: 0, offset: beat(1035) }, { opacity: 0 }]);
    // Dissolve the assembled scene together so the departing Home backdrop
    // cannot show through the card during the handoff to the live Overview.
    const dissolve = play(visual, [
      { opacity: 1 },
      { opacity: 1, offset: LANDING, easing: smooth },
      { opacity: 0 },
    ]);
    dissolve.finished.then(finish, finish);
  } catch {
    cleanup();
    return null;
  }
  return { cleanup, intercepts: target => stage.contains(target) };
}
