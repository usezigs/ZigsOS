import { siteOrigin } from "../connected-sites-model.js";

const field = document.getElementById("origin"), status = document.getElementById("status");
const form = document.querySelector("form"), save = form.querySelector("button");

function busy(active) {
  form.setAttribute("aria-busy", String(active));
  field.readOnly = active;
  save.disabled = active;
}

async function load() {
  busy(true);
  status.textContent = "Checking saved wallet origin…";
  try {
    const value = await chrome.storage.local.get("walletOrigin");
    field.value = value.walletOrigin ?? "";
    status.textContent = "";
  } catch {
    status.textContent = "Could not read your saved wallet origin.";
  } finally {
    busy(false);
  }
}

field.addEventListener("input", () => {
  status.textContent = "";
  field.removeAttribute("aria-invalid");
});
form.addEventListener("submit", async event => {
  event.preventDefault();
  if (save.disabled) return;
  let origin;
  try {
    origin = siteOrigin(field.value);
    const url = new URL(field.value);
    if (url.pathname !== "/" || url.search || url.hash) {
      throw new Error("Enter only the wallet origin, without a path, query, or fragment.");
    }
  } catch (error) {
    field.setAttribute("aria-invalid", "true");
    status.textContent = error.message;
    field.focus();
    return;
  }
  busy(true);
  status.textContent = "Saving wallet origin…";
  try {
    const { walletOrigin } = await chrome.storage.local.get("walletOrigin");
    if (origin === walletOrigin) {
      field.value = origin;
      status.textContent = "This wallet origin is already saved.";
      return;
    }
    await chrome.storage.local.set({ walletOrigin: origin });
    field.value = origin;
    status.textContent = "Wallet origin saved. Reload the wallet and website to connect. "
      + (walletOrigin ? "Reconnect websites before making requests." : "");
  } catch {
    status.textContent = "Could not save the wallet origin. Try again.";
  } finally {
    busy(false);
  }
});

void load();
