// This entry is served by the loopback workbench only.
import { createCardsFixture } from "/__cards_controller__.mjs";
import { mountCardsPreview } from "/app-cards-preview.js";
import { sidebarIcon } from "/sidebar-icons.js";

const params = new URLSearchParams(location.search);
const theme = params.get("theme");
if (theme === "light" || theme === "dark") document.documentElement.dataset.theme = theme;
const scenario = params.get("scenario") || "account-setup";
const autoProgress = params.get("progress") !== "manual";
const controller = createCardsFixture({ scenario, autoProgress, ...previewStorage() });
const nav = document.getElementById("side-nav");
const side = document.querySelector(".side");
const main = document.querySelector(".main");
const menu = document.getElementById("wallet-menu");
const cards = document.createElement("button");
const label = document.createElement("span");

cards.type = "button";
cards.className = "side-item active";
cards.dataset.sidebarNav = "cards";
cards.setAttribute("aria-current", "page");
label.className = "side-name";
label.textContent = "Cards";
cards.append(sidebarIcon("wallet"), label);
nav.append(cards);

function setMenu(open) {
  side.classList.toggle("menu-open", open);
  menu.setAttribute("aria-expanded", String(open));
  main.inert = open;
  if (open) cards.focus();
  else menu.focus();
}
menu.addEventListener("click", () => setMenu(!side.classList.contains("menu-open")));
cards.addEventListener("click", () => {
  if (side.classList.contains("menu-open")) setMenu(false);
});
side.addEventListener("keydown", (event) => {
  if (!side.classList.contains("menu-open") || event.key !== "Escape") return;
  event.preventDefault();
  setMenu(false);
});
matchMedia("(max-width: 760px)").addEventListener("change", () => {
  if (side.classList.contains("menu-open")) setMenu(false);
});

document.querySelector(".side-note").textContent = "Synthetic wallet. No funds or keys are used.";
document.getElementById("engine-text").textContent = "Local card preview";
document.getElementById("engine-dot").classList.remove("busy");
mountCardsPreview(document.getElementById("app"), controller);
if (autoProgress) watchProgress();
window.cardsFixture = controller;

function previewStorage() {
  const previous = availableStorage("sessionStorage");
  const durableScenarios = ["account-setup", "account-recovery", "passkey-unavailable",
    "interrupted-after-payment",
    "funding-journey", "funding-journey-interrupted", "funding-journey-zec",
      "funding-journey-no-source"];
  const locks = navigator.locks;
  const durable = durableScenarios.includes(scenario) && typeof locks?.request === "function"
    ? availableStorage("localStorage") : null;
  if (!durable) return { storage: previous };

  const key = `zigs-cards-preview:1:${scenario}`;
  let readPrevious = true;
  window.addEventListener("storage", (event) => {
    if (event.storageArea === durable && (event.key === key || event.key ===
      null)) controller.sync();
  });
  return {
    serialize: (use) => locks.request(key, use),
    storage: {
      getItem(previousKey) {
        const text = durable.getItem(key);
        if (text !== null) readPrevious = false;
        return text ?? (readPrevious ? previous?.getItem(previousKey) ?? null : null);
      },
      setItem(previousKey, text) {
        durable.setItem(key, text);
        readPrevious = false;
        try { previous?.removeItem(previousKey); }
        catch { /* The shared write has already succeeded. */ }
      },
    },
  };
}

function availableStorage(name) {
  try { return window[name]; }
  catch { return null; }
}

function watchProgress() {
  const checkable = new Set(["sourcePending", "funded", "issuing"]);
  if (["interrupted-after-payment",
    "funding-journey-interrupted"].includes(scenario)) checkable.add("uncertain");
  const initialDelay = 2500, maxDelay = 20_000;
  let key, timer, checking = false, suspended = false, delay = initialDelay;

  function cancelScheduledCheck() {
    clearTimeout(timer);
    timer = undefined;
  }

  function currentOrderKey() {
    const order = controller.snapshot().activeOrder;
    return checkable.has(order?.state) ? `${order.id}:${order.fundingPhase ?? order.state}` : null;
  }

  function update() {
    const current = currentOrderKey();
    if (current !== key) {
      key = current;
      delay = initialDelay;
      cancelScheduledCheck();
    }
    if (document.hidden || suspended || !current) {
      cancelScheduledCheck();
    } else if (!timer && !checking) {
      timer = setTimeout(check, delay);
    }
  }

  async function check() {
    timer = undefined;
    const order = controller.snapshot().activeOrder;
    if (document.hidden || suspended || !checkable.has(order?.state)) return update();
    const started = key;
    checking = true;
    try { await controller.checkStatus(order.id); }
    catch { /* The fixture controller renders its error and keeps the saved order. */ }
    finally {
      checking = false;
      if (started === key) delay = Math.min(delay * 2, maxDelay);
      update();
    }
  }

  controller.subscribe(update);
  document.addEventListener("visibilitychange", update);
  window.addEventListener("pagehide", () => { suspended = true; update(); });
  window.addEventListener("pageshow", () => { suspended = false; update(); });
  update();
}
