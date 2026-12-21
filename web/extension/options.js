import { siteOrigin } from "../connected-sites-model.js";

const field = document.getElementById("origin"), status = document.getElementById("status");
const form = document.querySelector("form"), save = form.querySelector("button");
const review = document.getElementById("review"), keep = document.getElementById("keep");
const saved = document.getElementById("saved"), proposed = document.getElementById("proposed");
const change = document.getElementById("change");
let pending = false;

function busy(active) {
  pending = active;
  form.setAttribute("aria-busy", String(active));
  field.readOnly = active;
  for (const button of [save, keep, change]) {
    button.setAttribute("aria-disabled", String(active));
  }
}

async function load() {
  busy(true);
  status.textContent = "Checking saved wallet website…";
  try {
    const value = await chrome.storage.local.get("walletOrigin");
    field.value = value.walletOrigin ?? "";
    status.textContent = "";
  } catch {
    status.textContent = "Could not read your saved wallet website. Reload settings to try again.";
  } finally {
    busy(false);
  }
}

function closeReview() {
  review.hidden = true;
  save.hidden = false;
  saved.textContent = proposed.textContent = "";
}

field.addEventListener("input", () => {
  closeReview();
  status.textContent = "";
  field.removeAttribute("aria-invalid");
});

keep.addEventListener("click", () => {
  if (pending) return;
  field.value = saved.textContent;
  closeReview();
  status.textContent = "Change cancelled.";
  field.focus();
});

function needsReview(current, next, confirmed) {
  if (!current) return false;
  if (confirmed && current === saved.textContent && next === proposed.textContent) return false;
  saved.textContent = current;
  proposed.textContent = next;
  field.value = next;
  save.hidden = true;
  review.hidden = false;
  status.textContent = confirmed ? "The saved website changed. Compare both addresses again." : "";
  keep.focus();
  return true;
}

async function saveWebsite(origin, confirmed) {
  busy(true);
  status.textContent = "Checking saved wallet website…";
  try {
    const { walletOrigin } = await chrome.storage.local.get("walletOrigin");
    if (origin === walletOrigin) {
      field.value = origin;
      status.textContent = "This wallet website is already saved.";
    } else {
      if (needsReview(walletOrigin, origin, confirmed)) return;
      status.textContent = "Saving wallet website…";
      await chrome.storage.local.set({ walletOrigin: origin });
      field.value = origin;
      status.textContent = "Wallet website saved. Reload the wallet and website to connect. "
        + (walletOrigin ? "Reconnect websites before making requests." : "");
    }
    closeReview();
    if (confirmed) field.focus();
  } catch {
    status.textContent = "Could not save the wallet website. Try again.";
  } finally {
    busy(false);
  }
}

function submit(confirmed) {
  if (pending) return;
  try {
    const origin = siteOrigin(field.value);
    const url = new URL(field.value);
    if (url.pathname !== "/" || url.search || url.hash) {
      throw new Error("Enter only the wallet website, without a path, query, or fragment.");
    }
    void saveWebsite(origin, confirmed);
  } catch (error) {
    field.setAttribute("aria-invalid", "true");
    status.textContent = error.message;
    field.focus();
  }
}

form.addEventListener("submit", event => {
  event.preventDefault();
  submit(false);
});
change.addEventListener("click", () => submit(true));
void load();
