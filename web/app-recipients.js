// The device's payment-recipient book. General chat contacts have their own workspace.
import { el, copyBtn, emptyPanel } from "./app-dom.js";
import { interfaceIcon } from "./sidebar-icons.js";
import { ui } from "./app-state.js";
import { Z } from "./app-engine.js";
import {
  recipients, recipientsBlocked, saveRecipient, deleteRecipient, vault,
} from "./app-keystore.js";
import { checkedRecipient, matchingRecipients } from "./recipients.js";
import { focusAfter, render } from "./app-loop.js";
import { securityExplanation } from "./app-tutorial.js";
import { short } from "./app-kit.js";

const destinations = [
  ["ZEC:testnet:shielded", "Private ZEC · Zcash Testnet"],
  ["ZEC:mainnet:shielded", "Private ZEC · Zcash Mainnet"],
  ["SOL:devnet:shielded", "Private SOL · Solana Devnet"],
  ["SOL:devnet:public", "Public SOL withdrawal · Solana Devnet"],
  ["SOL:mainnet:public", "Public SOL · Solana Mainnet"],
  ["SOL:mainnet:shielded", "Private SOL · Solana Mainnet"],
  ["USDC:mainnet:public", "Public USDC · Solana Mainnet"],
];
const kindKey = (r) => [r.asset, r.network, r.type].join(":");
const kindText = (r) => destinations.find(([key]) => key === kindKey(r))?.[1]
  || (r.network ? "Unsupported asset or address type for this network" : "Destination network missing");
const PIN_KEY = "zigs.recipients.pins";
const loadPins = () => {
  try { return new Set(JSON.parse(localStorage.getItem(PIN_KEY) || "[]")); }
  catch { return new Set(); }
};
const togglePin = (id) => {
  const pins = loadPins();
  if (pins.has(id)) pins.delete(id); else pins.add(id);
  try {
    localStorage.setItem(PIN_KEY, JSON.stringify([...pins]));
    earlierError = "";
  } catch { earlierError = "This browser couldn’t save your pin change. Try again."; }
  focusAfter("recipient-pin-" + id, true, { scroll: true });
  render();
};
const graphemes = Intl.Segmenter && new Intl.Segmenter();
const initialsOf = (name) => name.normalize().trim().split(/\s+/).slice(0, 2)
  .map(part => (graphemes?.segment(part).containing(0)?.segment ?? Array.from(part)[0])?.toUpperCase())
  .join("") || "?";
let query = "", sortBy = "pinned", editor = null, editRun = 0, deleting = null;
let earlierError = "";
const bookOpen = () => ui.tab === "recipients" && document.getElementById("panel-recipients");
const hasSaved = () => (recipients.entries?.length || 0) > 0;
const returnFocusKey = () => (hasSaved() || query ? "recipient-search" : "panel-recipients");
const beginEdit = (entry = null) => {
  editor = { previous: entry ? { ...entry } : null, run: ++editRun,
    name: entry?.name || "", address: entry?.address || "", kind: entry ? kindKey(entry) : "ZEC:testnet:shielded" };
  deleting = null;
  focusAfter("recipient-name-" + editor.run, true);
  render();
};

export function recipientsView(returnAction = null) {
  const why = recipientsBlocked();
  const list = el("div", { class: "recipient-list" });
  const summary = el("span", { class: "sr-only", role: "status" });
  const cues = recipientCues(why ? [] : recipients.entries);
  const pins = loadPins();
  const add = () => el("button", { class: "btn primary", type: "button", disabled: !!why || !Z,
    onclick: () => beginEdit() }, "Add recipient");
  const headerAction = add();
  const sortSelect = el("select", {
    class: "input recipient-sort", "aria-label": "Sort recipients", value: sortBy, disabled: !!why,
    onchange: (ev) => { sortBy = ev.target.value; fillList(); },
  }, el("option", { value: "pinned", selected: sortBy === "pinned" }, "Pinned first"),
  el("option", { value: "az", selected: sortBy === "az" }, "Name (A–Z)"));
  const toolbar = el("div", { class: "recipient-toolbar" });
  const fillList = () => {
    headerAction.hidden = !why && !hasSaved() && !editor;
    toolbar.hidden = !hasSaved() && !query;
    const found = why ? [] : sortedRecipients(query, pins);
    summary.textContent = why ? "" : found.length + (found.length === 1 ? " recipient" : " recipients");
    const emptyAction = !editor && headerAction.hidden ? add() : null;
    list.replaceChildren(...(why ? [] : recipientRows(found, cues, pins, emptyAction, clear)));
  };
  const clear = () => { query = search.value = ""; fillList(); search.focus(); };
  const search = el("input", {
    class: "input recipient-search", id: "recipient-search", "data-key": "recipient-search", type: "search",
    placeholder: "Search by name, address or network", "aria-label": "Search payment recipients",
    autocomplete: "off", value: query, disabled: !!why,
    oninput: (ev) => { query = ev.target.value; fillList(); },
  });
  toolbar.append(search, sortSelect);
  const storageNote = el("p", { class: "small faint" }, vault
    ? "Protected by this browser's existing passkey lock. Not shared with wallet participants or included in recovery files."
    : "Saved in this browser. Turn on the passkey lock in Settings to protect the saved book. "
      + "Not shared with wallet participants or included in recovery files.");
  fillList();
  return el("div", { class: "recipients-page", "data-page": "recipients", id: "panel-recipients",
    "data-key": "panel-recipients", tabindex: "-1", role: "region",
    "aria-labelledby": "recipients-page-title" },
    el("div", { class: "section-heading" },
      el("h1", { id: "recipients-page-title" }, "Address book"),
      returnAction,
      el("div", { class: "recipients-subrow" },
        el("p", { class: "small muted" },
          "Save payment recipients for all wallets in this browser. Chat contacts stay in Messages."),
        el("details", { class: "recipients-privacy-inline" },
          el("summary", {}, "About saved recipients & privacy"),
          el("div", { class: "recipients-privacy-body" }, securityExplanation("recipients"), storageNote)))),
    el("section", { class: "card surface-financial" },
      el("div", { class: "card-head" }, el("h2", {}, "Payment recipients"), headerAction),
      why ? el("div", { class: "callout bad", role: "alert" }, why) : null,
      !why && earlierError ? el("p", { class: "callout bad", role: "alert" }, earlierError) : null,
      editor && !why ? editorForm() : null, toolbar, summary, list));
}

function sortedRecipients(search, pins = loadPins()) {
  return matchingRecipients(recipients, {}, search).sort((a, b) => {
    if (sortBy === "pinned") {
      const diff = (pins.has(b.id) ? 1 : 0) - (pins.has(a.id) ? 1 : 0);
      if (diff) return diff;
    }
    return a.name.localeCompare(b.name);
  });
}

function recipientRows(found, cues, pins, add, clear) {
  if (!found.length) return [emptyPanel({
    art: "addressBook", centered: true,
    title: query ? "No matching recipients" : "No saved recipients",
    help: query ? "Check the spelling or clear the filter."
      : "Save an address once and pick it by name next time.",
    action: query ? el("button", { class: "btn", type: "button", onclick: clear }, "Clear filter")
      : add,
  })];
  return found.map((entry, index) => {
    const pinned = pins.has(entry.id);
    const cue = cues.get(entry) || short(entry.address);
    const identity = [entry.name, kindText(entry), cue].join(" · ");
    return el("article", { class: "recipient-card surface-quiet", "data-recipient": entry.id },
      el("div", { class: "card-head recipient-card-head" },
        el("div", { class: "recipient-identity" },
          el("span", { class: "recipient-avatar", "aria-hidden": "true" }, initialsOf(entry.name)),
          el("h3", {}, entry.name)),
        el("div", { class: "recipient-head-meta" },
          el("span", { class: "badge plain" }, kindText(entry)),
          el("button", {
            class: "btn ghost sm recipient-pin-btn" + (pinned ? " is-pinned" : ""),
            type: "button", "aria-pressed": String(pinned),
            "data-key": "recipient-pin-" + entry.id, "aria-label": "Pin " + identity,
            title: pinned ? "Unpin recipient" : "Pin recipient",
            onclick: () => togglePin(entry.id),
          }, interfaceIcon("favourite")))),
      el("div", { class: "addr-full" }, entry.address),
      deleting?.previous.id === entry.id ? removeConfirmation(deleting, index) : el("div", { class: "row-actions" },
        copyBtn(entry.address, { label: "Copy address", context: identity }),
        el("button", { class: "btn sm", type: "button", "aria-label": "Edit " + identity,
          "data-key": "recipient-edit-" + entry.id,
          onclick: () => beginEdit(entry) }, "Edit"),
        el("button", { class: "btn ghost sm", type: "button", "aria-label": "Remove " + identity,
          "data-key": "recipient-remove-" + entry.id, onclick: () => {
            deleting = { previous: { ...entry }, cue };
            focusAfter("recipient-keep-" + entry.id, true, { scroll: true });
            render();
          } }, "Remove")));
  });
}

function savedRecipientStatus(previous) {
  if (!previous) return "This new recipient is still a draft.";
  const saved = recipients.entries.find(entry => entry.id === previous.id);
  return saved ? "In this address book: " + saved.name + " · " + kindText(saved) + " · " + short(saved.address)
    : "This entry is missing from the current address book. Check the list before trying again.";
}

function removeConfirmation(change, index) {
  const { previous, busy, error } = change;
  const { id, name } = previous;
  const confirmId = "recipient-confirm-" + id;
  return el("div", { class: "callout warn", id: confirmId, "data-focus-scroll-anchor": "",
    "aria-busy": busy ? "true" : null },
    el("p", { id: confirmId + "-question" }, "Remove “" + name + "” from this device?",
      el("strong", { class: "recipient-target" }, kindText(previous) + " · " + change.cue),
      "Existing payments and drafts stay as they are."),
    error ? el("div", { class: "bad", role: "alert" },
      el("p", {}, error), el("p", {}, savedRecipientStatus(previous))) : null,
    el("div", { class: "row-actions" }, el("button", { class: "btn", type: "button",
      "data-key": "recipient-keep-" + id, "aria-disabled": busy ? "true" : null,
      "aria-describedby": confirmId + "-question", onclick: () => {
        if (deleting !== change || change.busy) return;
        deleting = null;
        focusAfter("recipient-remove-" + id, true, { scroll: true });
        render();
      } }, "Keep recipient"),
    el("button", { class: "btn danger", type: "button", "data-key": confirmId + "-remove",
      "aria-describedby": confirmId + "-question",
      "aria-disabled": busy ? "true" : null, onclick: async () => {
        if (deleting !== change || change.busy) return;
        change.busy = true; change.error = ""; earlierError = "";
        focusAfter(confirmId + "-remove", true);
        render();
        try {
          await deleteRecipient(previous);
          if (deleting === change) {
            deleting = null;
            if (bookOpen() && document.getElementById(confirmId)?.contains(document.activeElement)) {
              const remaining = sortedRecipients(query);
              const neighbor = remaining[index] || remaining.at(-1);
              focusAfter(neighbor ? "recipient-edit-" + neighbor.id : returnFocusKey(), true, { scroll: true });
            }
          }
        } catch (e) {
          if (deleting === change) change.error = e.message;
          else if (bookOpen()) earlierError =
            "Couldn’t remove “" + name + "” (" + kindText(previous) + " · " + change.cue + "). Try again from the saved entry.";
        } finally { change.busy = false; render(); }
      } }, busy ? "Removing…" : "Remove recipient")));
}

function editorForm() {
  const draft = editor, key = "recipient-" + draft.run;
  const field = (label, input) => el("label", { class: "field" }, el("span", {}, label), input);
  const name = el("input", { class: "input", id: "recipient-name-" + draft.run,
    "data-key": "recipient-name-" + draft.run, required: true, maxlength: "80", value: draft.name,
    autocomplete: "off", disabled: draft.saving, oninput: (ev) => { draft.name = ev.target.value; } });
  const feedback = el("p", { class: "small muted", role: "status", id: key + "-format" });
  const checkFormat = () => {
    const [asset, network, type] = draft.kind.split(":");
    let error = "";
    if (draft.address.trim()) {
      try {
        checkedRecipient({ name: "Format check", address: draft.address, asset, network, type },
          value => Z.normalizeAddress(value));
      } catch (e) { error = e.message; }
    }
    address.setAttribute("aria-invalid", String(!!error));
    feedback.className = error ? "hint bad" : "small muted";
    feedback.textContent = kindText({ asset, network, type }) + (error ? " · " + error : "");
  };
  const kind = el("select", { class: "input", id: key + "-kind", value: draft.kind, disabled: draft.saving,
    oninput: (ev) => { draft.kind = ev.target.value; checkFormat(); } },
  destinations.map(([value, label]) => el("option", { value, selected: draft.kind === value }, label)));
  const addressLabel = "Full payment address";
  const address = el("textarea", { class: "input mono", id: key + "-address", required: true,
    rows: "3", maxlength: "2048", spellcheck: "false", autocomplete: "off", disabled: draft.saving,
    "aria-label": addressLabel, "aria-describedby": key + "-format " + key + "-help",
    oninput: (ev) => { draft.address = ev.target.value; checkFormat(); } }, draft.address);
  checkFormat();
  return el("form", { class: "recipient-editor surface-quiet", id: key + "-editor", "aria-busy": !!draft.saving,
    onsubmit: async (ev) => {
      ev.preventDefault();
      if (draft.saving) return;
      draft.saving = true; draft.error = ""; earlierError = "";
      focusAfter(key + "-save", true);
      render();
      try {
        const [asset, network, type] = draft.kind.split(":");
        await saveRecipient({ name: draft.name, address: draft.address, asset, network, type }, draft.previous);
        if (editor === draft) {
          editor = null;
          if (bookOpen() && document.getElementById(key + "-editor")?.contains(document.activeElement)) {
            focusAfter(returnFocusKey(), true);
          }
        }
      } catch (e) {
        if (editor === draft) draft.error = e.message;
        else if (bookOpen()) earlierError = "Couldn’t save “" + draft.name + "”. Check the saved list before trying again.";
      }
      finally { draft.saving = false; render(); }
    } }, el("h3", {}, draft.previous ? "Edit recipient" : "New recipient"),
  field("Name on this device", name), field("Asset, network and destination type", kind),
  field(addressLabel, address), feedback, el("p", { class: "small muted", id: key + "-help" },
    "Paste the complete address, not a ZNS name or payment request. For Solana, shielded addresses "
      + "and public withdrawal addresses are different. Saving checks the format; Send still validates and reviews every payment."),
  draft.error ? el("div", { class: "callout bad", role: "alert" },
    el("p", {}, draft.error), el("p", {}, savedRecipientStatus(draft.previous))) : null,
  el("div", { class: "row-actions ux-form-actions" },
    el("button", { class: "btn", type: "button", "aria-disabled": draft.saving ? "true" : null,
      onclick: () => {
        if (draft.saving || editor !== draft) return;
        editor = null; focusAfter(returnFocusKey(), true); render();
      } }, "Cancel"),
    el("button", { class: "btn primary", type: "submit", "data-key": key + "-save",
      "aria-disabled": draft.saving ? "true" : null },
      draft.saving ? "Saving…" : "Save recipient")));
}

// If even the short forms match, lead with actual characters around the first
// difference. Split again within a tied subset so a third entry cannot mask a pair.
function distinguish(entries, cues) {
  const first = entries[0].address;
  let common = first.length;
  for (const { address } of entries) {
    let i = 0;
    while (i < common && first[i] === address[i]) i++;
    common = i;
  }
  const start = Math.max(0, common - 3), end = common + 4;
  const groups = new Map();
  for (const entry of entries) {
    const { address } = entry;
    const cue = (start ? "…" : "") + address.slice(start, end) + (end < address.length ? "…" : "");
    const group = groups.get(cue) || [];
    group.push(entry);
    groups.set(cue, group);
    cues.set(entry, cue);
  }
  if (groups.size < 2) return;
  for (const group of groups.values()) if (group.length > 1) distinguish(group, cues);
}

// Even distinct parts of two addresses can repeat the same text. Number only
// these final ties within a name. The complete address always follows the cue.
function separateRepeatedFragments(entries, cues) {
  const repeats = new Map();
  for (const entry of entries) {
    const cue = cues.get(entry);
    if (!cue) continue;
    if (!repeats.has(cue)) repeats.set(cue, []);
    repeats.get(cue).push(entry);
  }
  for (const [cue, ties] of repeats) {
    if (ties.length > 1) ties.forEach((entry, i) => cues.set(entry, (i + 1) + ". " + cue));
  }
}

function recipientCues(entries) {
  const cues = new Map();
  const names = new Map();
  for (const entry of entries) {
    const name = kindKey(entry) + ":" + entry.name.normalize(), fragment = short(entry.address);
    const group = names.get(name) || new Map();
    const matches = group.get(fragment) || [];
    matches.push(entry);
    group.set(fragment, matches);
    names.set(name, group);
  }
  for (const group of names.values()) {
    for (const matches of group.values()) {
      if (matches.length > 1) distinguish(matches, cues);
      else if (group.size > 1) cues.set(matches[0], short(matches[0].address));
    }
    separateRepeatedFragments([...group.values()].flat(), cues);
  }
  return cues;
}

function recipientOptions(entries, cues) {
  return entries.map(entry => {
    const cue = cues.get(entry);
    const label = cue && cue !== short(entry.address)
      ? cue + " · " + entry.name + " · " + entry.address
      : entry.name + " · " + (cue || entry.network);
    return el("option", { value: entry.id }, label);
  });
}

/** Inline picker for the existing Send field. It never chooses a wallet or submits a payment. */
export function recipientSelect({ asset, network, type, onSelect, id = "saved-recipient" }) {
  const filter = { asset, network, type }, why = recipientsBlocked();
  const entries = why ? [] : matchingRecipients(recipients, filter);
  if (!why && !entries.length) return null;
  const status = el("span", { class: "hint", id: id + "-hint", role: "status" }, why
    || (entries.length ? "Fills only the recipient address. Check the full address before approving."
      : "Add a matching recipient in Address book, or enter an address manually."));
  const cues = recipientCues(entries);
  const select = el("select", { class: "input", id, "aria-label": "Saved " + kindText(filter) + " recipient",
    "aria-describedby": id + "-hint", disabled: !!why || !entries.length,
    onchange: (ev) => {
      const shown = entries.find((r) => r.id === ev.target.value);
      if (!shown) return;
      const current = matchingRecipients(recipients, filter).find((r) => r.id === shown.id);
      try {
        if (recipientsBlocked()) throw new Error(recipientsBlocked());
        if (JSON.stringify(current) !== JSON.stringify(shown)) {
          throw new Error("This recipient changed. Reopen Send to see the latest saved address.");
        }
        const checked = checkedRecipient(current, (address) => Z.normalizeAddress(address));
        onSelect(checked.address);
        const cue = cues.get(shown);
        status.textContent = "Selected “" + current.name + "”" + (cue ? " · " + cue : "")
          + ". Check the full address in the payment review.";
      } catch (e) { status.textContent = e.message; }
      select.value = "";
    } }, el("option", { value: "" }, entries.length ? "Choose a saved recipient…" : "No matching saved recipients"),
  recipientOptions(entries, cues));
  return el("div", { class: "recipient-picker" }, el("label", { class: "field" },
    el("span", {}, "From Address book"), select), status);
}
