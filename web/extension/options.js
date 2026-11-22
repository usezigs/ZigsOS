import { siteOrigin } from "../connected-sites-model.js";
const field = document.getElementById("origin"), status = document.getElementById("status");
chrome.storage.local.get("walletOrigin").then(value => { field.value = value.walletOrigin ?? ""; });
document.querySelector("form").addEventListener("submit", async event => {
  event.preventDefault();
  try {
    const origin = siteOrigin(field.value);
    const url = new URL(field.value);
    if (url.pathname !== "/" || url.search || url.hash) throw new Error("Enter only the wallet origin, without a path, query, or fragment.");
    await chrome.storage.local.set({ walletOrigin: origin }); field.value = origin;
    status.textContent = "Wallet origin saved. Reload the wallet and website to connect. If you changed the origin, reconnect websites before making requests.";
  } catch (error) { status.textContent = error.message; }
});
