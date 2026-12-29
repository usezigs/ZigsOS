// Loaded only by the explicit loopback pilot. The wallet engine and hosted services never start.
import { createCardsFixture } from "/__cards_controller__.mjs";
import { installLocalCardsPilot } from "/app-cards-preview.js";
import { draw } from "/app-loop.js";
import { state } from "/app-state.js";
import { setChain } from "/app-chain.js";
import { signPins } from "/app-filter.js";

const params = new URLSearchParams(location.search);
const theme = params.get("theme");
if (theme === "dark" || theme === "light") document.documentElement.dataset.theme = theme;
const scenario = params.get("scenario") === "interrupted" ? "local-pilot-interrupted" :
  "local-pilot";

function boot() {
  const locks = navigator.locks;
  const storage = window.localStorage;
  if (!locks?.request) throw new Error("Web Locks unavailable");
  const controller = createCardsFixture({ storage, scenario,
    serialize: use => locks.request(`zigs-cards-pilot:${scenario}`, use) });
  if (!installLocalCardsPilot(controller)) throw new Error("Loopback pilot required");
  window.addEventListener("storage", (event) => {
    if (event.storageArea === storage && (event.key === `zigs-cards-fixture:2:${scenario}` ||
      event.key === null)) {
      controller.sync();
    }
  });
  // Keep the actual wallet menu available on phone without creating or opening any keys.
  const group = { id: "ab".repeat(10), name: "Example wallet", n: 1, t: 1, version: 3,
    network: "testnet" };
  const birthday = 4528000;
  Object.assign(state, { g: group, gid: group.id, groups: [group], seats: {}, seatsLoaded: true,
    seatsSettled: true, sessions: [], sessionsLoaded: true, sessionsSettled: true, pending: false,
    wallet: { address: "utest1" + "q".repeat(180), birthday } });
  signPins["version:" + group.id] = "3";
  signPins["confirmednet:" + group.id] = "testnet";
  setChain({ gid: group.id, birthday, cw: { free() {} }, bal: { spendable: 0, pending: 0 },
    height: birthday, tip: birthday, sent: new Set(), received: [] });
  document.querySelector(".side-note").textContent =
    "Local Cards pilot · simulated funds and issuer.";
  document.getElementById("engine-text").textContent = "Local Cards pilot";
  document.getElementById("engine-dot").classList.remove("busy");
  draw();
}

try { boot(); }
catch {
  document.getElementById("app").textContent =
    "The local Cards pilot needs a loopback address, browser storage and Web Locks to recover " +
      "orders safely.";
}
