import { state, ui, openCreate } from "./app-state.js";
import { el, act, announce } from "./app-dom.js";
import { icon } from "./app-icons.js";
import { focusAfter, render } from "./app-loop.js";
import { lockedVault, gkeys } from "./app-keystore.js";
import { netName } from "./app-chain.js";
import { plainShown, plainSol, plainLoad, solMode } from "./app-sol.js";
import { plainSolAddress } from "./app-swap-zec.js";
import { siteOrigin, siteRequest, SITE_CHAIN, grantAllows } from "./connected-sites-model.js";
import { connectedSitesStore as sitesVault } from "./app-connected-sites-store.js";
import { siteRisks } from "./site-risk.js";
import { paymentImpactView } from "./payment-impact.js";
import { transactionRisks } from "./transaction-risks.js";

let connector = false, request = null, listed = null, binding = null, listedFor = null, error = "", reading = false;
let outcome = null;
let listErrorFor = null;
let generation = 0;
let accessEntry = null;
const ACCESS_TITLE = "site-access-title";
const ACCESS_RETRY = "site-access-retry";
const REVIEW_SCOPE = "site-review-payer-status";
const REQUEST_TITLE = "site-request-title";
const REQUEST_PUBLISH = "site-request-publish";
const PAYMENT_PROGRESS = {
  signing: "Device approvals are complete. The wallet is signing the transaction.",
  signed: "The transaction is signed. Waiting for a submission result.",
  unconfirmed: "The transaction may have been submitted. Check Activity for its outcome before retrying.",
};
const PAYMENT_LAST_SEEN = {
  signing: "When last checked, signing was in progress.",
  signed: "When last checked, the transaction was signed and awaiting a submission result.",
  unconfirmed: "When last checked, the transaction may have been submitted.",
};
const PAYMENT_WAITING = "Waiting for device approvals and network submission. Open Approvals to participate.";
const OUTCOME_TITLE = "site-outcome-title";
const PAYMENT_OUTCOMES = {
  sent: "Website payment submitted",
  chain: "Website payment failed on Solana",
  failed: "Website payment proposal ended",
  superseded: "Website payment proposal ended",
};
const PAYMENT_OUTCOME_DETAILS = {
  sent: "Check Activity for confirmation.",
  chain: "The transfer failed. The network fee still applies.",
  failed: "Check Activity before preparing another payment.",
  superseded: "Another proposal replaced this one. Check Activity before retrying.",
};
function paymentStatus(current) {
  if (current.rowAvailable) return PAYMENT_PROGRESS[current.stage] ?? PAYMENT_WAITING;
  const unavailable = "The current proposal status is unavailable.";
  const lastSeen = PAYMENT_LAST_SEEN[current.stage];
  return lastSeen ? `${unavailable} ${lastSeen} Check Activity before retrying.`
    : `${unavailable} Check Approvals or Activity before retrying.`;
}
const post = value => window.postMessage({ target: "zigs-content-v1", ...value }, location.origin);
const supported = () => !globalThis.zigsPrivateSession && !globalThis.zigsTorWallet && !globalThis.zigsFileSetup;
function account() {
  if (lockedVault || !state.gid || netName(state.g) !== "mainnet" || !plainShown()
    || plainSol?.ctl.gid !== state.gid) return null;
  const address = plainSolAddress();
  return address ? { address, chain: SITE_CHAIN } : null;
}
function selectedOutcome() {
  if (outcome && (!connector || !supported() || outcome.gid !== state.gid || outcome.address !== account()?.address)) outcome = null;
  return outcome;
}
function rememberOutcome(current, stage, delivery) {
  const title = PAYMENT_OUTCOMES[stage];
  const detail = PAYMENT_OUTCOME_DETAILS[stage] + " " + delivery;
  outcome = { gid: current.gid, address: current.params.account, origin: current.origin,
    proposalId: current.proposalId, title, detail };
  if (!selectedOutcome() || ui.tab !== "connected-sites") return;
  if (document.activeElement?.closest("#panel-connected-sites .site-request"))
    focusAfter(OUTCOME_TITLE, true, { scroll: true });
  else announce(title);
}
function clearPoll(current) {
  if (!current) return;
  if (current.pollTimer) { clearTimeout(current.pollTimer); current.pollTimer = null; }
  if (current.onVisible) {
    document.removeEventListener("visibilitychange", current.onVisible);
    current.onVisible = null;
  }
}
function pollDelay(current) {
  const remaining = current.expiresAt - Date.now();
  // Recheck more often near expiry so backoff does not consume the last reply window.
  if (remaining <= 10_000) return Math.min(500, Math.max(0, remaining));
  if (document.hidden) return Math.min(10_000, remaining);
  const steady = current.unchangedPolls ?? 0;
  const base = steady >= 8 ? 6000 : steady >= 4 ? 3000 : 1500;
  return Math.min(base, remaining);
}
function finish(result, failure, current = request) {
  if (!current || request !== current) return;
  clearPoll(current);
  post({ type: "response", id: current.id, result,
    error: failure ? { code: 4001, message: failure } : undefined });
  request = null; error = ""; render();
}
function stillCurrent(current, gid) {
  if (request !== current || lockedVault || state.gid !== gid || Date.now() >= current.expiresAt)
    throw new Error("The request expired, closed, or changed wallets. Check Activity before retrying.");
}
async function allowed(current, gid) {
  stillCurrent(current, gid);
  const active = account(), grants = await sitesVault.load(gid);
  const grant = grants.find(value => value.origin === current.origin);
  stillCurrent(current, gid);
  if (!active || !grantAllows(grant, current, active.address)) throw new Error("This website is not connected to the selected account. Connect it again.");
  return grant;
}
async function process(current) {
  const gid = state.gid;
  try {
    if (current.method === "connect") return;
    if (current.method === "disconnect") {
      if (gid) await sitesVault.revoke(gid, current.origin);
      post({ type: "revoke", origin: current.origin }); listedFor = null;
      finish({}, null, current); return;
    }
    await allowed(current, gid);
    current.phase = "reading"; render();
    if (current.method === "prepareTransfer") {
      const { asset, recipient, amount } = current.params;
      const result = await plainSol.prepareWebsiteTransfer(current.origin, { asset, recipient, amount });
      stillCurrent(current, gid);
      // Preparation checks bytes and chain state, but never signs or publishes a proposal.
      finish({ transaction: result.transaction, expiresAt: result.expiresAt }, null, current);
    } else {
      const risks = transactionRisks(current.params.transaction);
      if (risks.reasons.length) throw new Error(risks.reasons.join(" "));
      const reviewed = await plainSol.reviewWebsiteTransfer(current.origin, current.params.transaction);
      stillCurrent(current, gid);
      current.rows = reviewed.rows; current.gid = gid; current.phase = "review";
      render();
    }
  } catch (failure) {
    if (request !== current) return;
    current.phase = "blocked"; current.reason = failure.message; render();
  }
}
export function installSiteConnector() {
  if (!supported()) return;
  window.addEventListener("message", event => {
    if (event.source !== window || event.origin !== location.origin || event.data?.target !== "zigs-wallet-v1") return;
    const message = event.data;
    if (message.type === "connector-confirmed") { connector = true; render(); return; }
    if (message.type === "connector-ready") { connector = true; if (!lockedVault) post({ type: "ready" }); render(); return; }
    if (message.type === "disconnected" || message.type === "unavailable") { clearSiteAccess(); connector = false; render(); return; }
    if (message.type === "cancel") {
      if (request?.id === message.id) {
        clearPoll(request);
        error = request.proposalId ? "The website closed its request. The payment proposal remains in Approvals and Activity." : "The website request closed.";
        request = null; render();
      } return;
    }
    if (message.type !== "request" || request) return;
    try {
      if (siteOrigin(message.origin) !== message.origin || !/^[\w-]{1,80}$/.test(message.id)
        || !Number.isSafeInteger(message.expiresAt) || message.expiresAt <= Date.now()) return;
      request = { id: message.id, origin: message.origin, expiresAt: message.expiresAt,
        ...siteRequest(message.method, message.params), phase: "choose", rows: null };
      outcome = null;
      if (lockedVault) { finish(null, "Unlock Zigs and connect again."); return; }
      if (ui.tab !== "connected-sites") accessEntry = null;
      ui.tab = "connected-sites"; error = "";
      focusAfter("site-request-title", true); render();
      void process(request);
    } catch {
      post({ type: "response", id: message.id, error: { code: 4001,
        message: "Unsupported website request. Supported actions: connect, disconnect, and "
          + "wallet-prepared SOL or USDC transfers." } });
    }
  });
  if (location.hash === "#connected-sites") ui.tab = "connected-sites";
  post({ type: "ready" });
}
export function clearSiteAccess() {
  clearPoll(request);
  generation++; request = null; listed = null; binding = null; listedFor = null; reading = false;
  outcome = null; listErrorFor = null; accessEntry = null;
  if (connector) post({ type: "locked" });
}
async function readList(retry = false) {
  if (!state.gid || !gkeys[state.gid] || reading || (!retry && listedFor === state.gid)) return;
  const gid = state.gid, version = generation; reading = true;
  if (retry) render();
  try {
    const [rows, site] = await Promise.all([sitesVault.load(gid), sitesVault.binding(gid)]);
    if (generation === version && gid === state.gid) {
      listed = rows; binding = site; listedFor = gid; listErrorFor = null;
      if (retry && ui.tab === "connected-sites" && document.activeElement?.dataset.key === ACCESS_RETRY)
        focusAfter(ACCESS_TITLE, true, { scroll: true });
    }
  } catch {
    if (generation === version && gid === state.gid) { listErrorFor = gid; listedFor = gid; }
  }
  finally { if (generation === version) { reading = false; render(); } }
}
export async function bindCreatedSiteWallet(gid, origin) { await sitesVault.bind(gid, origin); }
export function siteRequestNotice() {
  // The selected wallet can change while another screen is showing.
  selectedOutcome();
  if (ui.tab === "connected-sites") return null;
  accessEntry = null;
  if (!request || lockedVault) return null;
  request.publishFocus = null;
  return el("section", { class: "callout", "aria-label": "Pending website request" },
    el("p", {}, "A request from " + request.origin + " is waiting. Choosing a wallet does not approve it."),
    connectedSitesSetting("pending-website-request"));
}
export function connectedSitesSetting(key) {
  if (!supported()) return null;
  return el("button", { class: "btn sm", type: "button", "data-key": key, onclick: () => {
    accessEntry = { tab: ui.tab, key };
    ui.tab = "connected-sites";
    focusAfter(request ? REQUEST_TITLE : "connected-sites-title", true, { fallback: "connected-sites-title" });
    render();
  } }, "Connected sites");
}
function returnToSiteEntry() {
  if (ui.tab !== "connected-sites" || !accessEntry) return;
  const { tab, key } = accessEntry;
  accessEntry = null;
  ui.tab = tab;
  focusAfter(key, true, { scroll: true, fallback: "panel-" + (tab === "chats" ? "messages" : tab) });
  render();
}
async function connect(current) {
  const gid = state.gid, chosen = account();
    stillCurrent(current, gid);
  if (!chosen) throw new Error("Finish a public Solana Mainnet wallet’s device setup before connecting.");
  const site = await sitesVault.binding(gid);
  if (site && site !== current.origin) throw new Error("This wallet is reserved for a different website. Choose another wallet.");
  stillCurrent(current, gid);
  await sitesVault.grant({ origin: current.origin, walletId: gid, address: chosen.address,
    chain: SITE_CHAIN, siteOnly: site === current.origin, at: Date.now() });
  stillCurrent(current, gid); listedFor = null;
  finish({ accounts: [{ address: chosen.address }] }, null, current);
}
async function propose(current) {
  if (current.phase !== "review") return;
  const gid = state.gid;
  await allowed(current, gid);
  stillCurrent(current, gid);
  if (current.phase !== "review") return;
  current.phase = "proposing"; render();
  try {
    const id = await plainSol.proposeWebsiteTransfer(current.origin, current.params.transaction, current.rows);
    // A closed page does not cancel the signed relay write. Keep normal wallet tracking.
    if (request !== current) return;
    current.proposalId = id; current.phase = "pending";
    pollProposal(current, gid); render();
  } catch {
    if (request === current) {
      current.phase = "blocked";
      current.publicationUncertain = true;
      current.reason = "The proposal outcome needs checking. Open Approvals and Activity before preparing another payment.";
      render();
    }
  }
}
function finishPayment(current, row) {
  let delivery;
  if (current.disconnected || Date.now() >= current.expiresAt) {
    delivery = current.disconnected ? "The website was disconnected." : "The website request expired.";
    finish(null, delivery + " Check Activity before retrying.", current);
  } else if (row.state === "sent" || row.state === "chain") {
    finish({ signature: row.txId }, null, current);
    delivery = "Zigs returned the signature to the connector. Website receipt is unconfirmed.";
  } else {
    finish(null, "The wallet proposal ended. Review its record in Activity.", current);
    delivery = "Zigs returned an error to the connector. Website receipt is unconfirmed.";
  }
  rememberOutcome(current, row.state, delivery);
}
function pollProposal(current, gid) {
  clearPoll(current);
  if (request !== current) return;
  if (lockedVault || state.gid !== gid) {
    finish(null, "The request ended. Its payment proposal may still complete. Check Activity before retrying.", current); return;
  }
  const row = plainSol?.sendRow(current.proposalId);
  if (Object.hasOwn(PAYMENT_OUTCOMES, row?.state)) {
    finishPayment(current, row);
    return;
  }
  if (Date.now() >= current.expiresAt) {
    finish(null, "The request ended. Its payment proposal may still complete. Check Activity before retrying.", current); return;
  }
  const stage = row ? PAYMENT_PROGRESS[row.state] && row.state : current.stage;
  const rowAvailable = Boolean(row);
  if (stage !== current.stage || rowAvailable !== current.rowAvailable) {
    current.stage = stage;
    current.rowAvailable = rowAvailable;
    current.unchangedPolls = 0;
    if (ui.tab === "connected-sites") announce(paymentStatus(current));
    render();
  } else {
    current.unchangedPolls = (current.unchangedPolls ?? 0) + 1;
  }
  current.onVisible = () => { if (!document.hidden && request === current) pollProposal(current, gid); };
  document.addEventListener("visibilitychange", current.onVisible);
  current.pollTimer = setTimeout(() => pollProposal(current, gid), pollDelay(current));
}
function requestView(current) {
  const chosen = account();
  const action = fn => act(async () => {
    try { await fn(); } catch (failure) { if (request === current) { error = failure.message; render(); } }
  });
  const connectRequest = current.method === "connect";
  const review = current.phase === "review";
  const proposing = current.phase === "proposing";
  const uncertain = current.publicationUncertain === true;
  const showPayer = review || proposing || uncertain;
  const differentWallet = current.gid !== state.gid;
  const differentAccount = chosen && chosen.address !== current.params.account;
  const reviewScope = !showPayer ? "" : differentWallet ? "Switch back to the payer wallet to review this payment."
    : differentAccount ? "The active public Solana account differs from the requested payer."
      : !chosen ? "The payer’s public Solana account is unavailable. Check its status in the wallet before continuing." : "";
  const payer = showPayer ? (differentWallet ? state.groups.find(wallet => wallet.id === current.gid) : state.g) : null;
  const rows = showPayer && (differentWallet || differentAccount) ? null : current.rows;
  const warnings = siteRisks({ origin: current.origin,
    prepared: !!current.rows || current.phase !== "blocked", method: current.method });
  const facts = rows && Object.fromEntries(rows.map(row => [row.name, row.value]));
  const asset = facts?.symbol === "SOL" ? "sol" : "usdc";
  const balances = !reviewScope && current.gid && current.gid === state.gid && plainSol?.ctl.gid === current.gid
    ? plainSol.ctl.balances : null;
  const progress = PAYMENT_PROGRESS[current.stage];
  if ((proposing || uncertain) && current.publishFocus) {
    // Disabling the initiating button can leave focus on the body before this draw removes it.
    const button = current.publishFocus, active = document.activeElement;
    if (button.isConnected && (active === button || active === document.body)) {
      focusAfter(REQUEST_TITLE, true, { scroll: true });
    }
    current.publishFocus = null;
  }
  const checkOutcome = tab => {
    if (request !== current || ui.tab !== "connected-sites" || current.gid !== state.gid
      || account()?.address !== current.params.account) return;
    if (tab === "activity" && ui.chainFilter === "zec") ui.chainFilter = "sol";
    ui.tab = tab;
    focusAfter("panel-" + tab, true); render();
  };
  return el("section", { class: "site-request", "aria-label": "Website request" },
    el("h2", { id: REQUEST_TITLE, "data-key": REQUEST_TITLE, tabindex: "-1",
      "aria-describedby": reviewScope ? REVIEW_SCOPE : null },
      connectRequest ? "Connect a website" : "Review website payment"),
    originView(current.origin),
    review || (current.phase === "blocked" && !uncertain) ? el("p", { class: "small" },
      "Zigs supports SOL or USDC transfers on Solana Mainnet. Each payment requires device approvals.") : null,
    ...warnings.map(text => el("p", { class: "site-warning" }, text)),
    showPayer ? el("section", { class: "site-account" }, el("h3", {}, "Payer wallet"),
      el("p", {}, (payer?.name ?? "Original wallet") + " · Public Solana Mainnet"),
      reviewScope ? el("p", { id: REVIEW_SCOPE, class: "callout", role: "status" }, reviewScope) : null,
      !differentWallet && !chosen ? el("button", { class: "btn", type: "button", onclick: () => {
        ui.tab = "overview";
        focusAfter("panel-overview", true); render();
      } }, "Check public Solana status") : null) : null,
    proposing ? el("p", { role: "status" }, "Publishing the checked proposal…") : null,
    uncertain ? el("p", { class: "callout bad", role: "alert" }, reviewScope
      ? "Check the proposal outcome in the payer wallet before preparing another payment."
      : current.reason) : null,
    uncertain && !reviewScope ? el("div", { class: "row-actions" },
      el("button", { class: "btn", type: "button", onclick: () => checkOutcome("activity") }, "Open Activity"),
      el("button", { class: "btn", type: "button", onclick: () => checkOutcome("approvals") }, "Open Approvals")) : null,
    current.phase === "pending" ? el("div", { class: "callout" },
      el("p", { role: "status", "aria-live": "off" }, paymentStatus(current)),
      el("button", { class: "btn", type: "button", "data-key": "site-request-next",
        onclick: () => checkOutcome(current.stage ? "activity" : "approvals") },
      progress ? "Open Activity" : "Open Approvals")) : null,
    connectRequest ? el("div", {},
      el("h3", {}, "This website will be able to"), el("ul", {},
        el("li", {}, "See this public address and read its public balance and activity."),
        el("li", {}, "Ask you to propose supported SOL or USDC transfers. Device approvals are still required.")),
      el("p", { class: "small muted" }, "It cannot read your signing shares, approve payments, or access your shielded Zcash wallet."),
      el("section", { class: "site-account" }, el("h3", {}, binding ? "Separate wallet for this website" : "Selected wallet"),
        el("strong", {}, state.g?.name ?? "Choose a wallet"),
        chosen ? el("code", {}, chosen.address) : el("p", {}, "Choose a public Solana Mainnet wallet and finish its device setup."),
        state.g ? el("p", {}, state.g.t + " of " + state.g.n + " device approvals per payment") : null),
      el("button", { class: "btn", type: "button", onclick: () => {
        openCreate(); ui.net = "mainnet"; ui.siteWalletOrigin = current.origin;
        ui.createDraft = { n: state.g?.n ?? 3, t: state.g?.t ?? 2, name: "Website wallet" };
        render();
      } }, "Create a separate website wallet"),
      el("p", { class: "small muted" }, "A separate wallet has fresh keys and its own device setup and recovery files. Public funding and timing can link wallets. Your existing wallet is not changed.")) : null,
    facts ? paymentImpactView(el, { amount: facts.units, fee: facts.fee, rent: facts.rent,
      feeFromWallet: false, decimals: asset === "sol" ? 9 : 6, symbol: facts.symbol,
      feeDecimals: 9, feeSymbol: "SOL", balance: balances?.[asset], observedAt: balances?.error ? null : balances?.at }) : null,
    rows ? el("dl", { class: "send-review-facts" },
      el("dt", {}, "Network"), el("dd", {}, "Solana Mainnet"),
      !reviewScope && payer ? [el("dt", {}, "Approvals required"), el("dd", {}, payer.t + " of " + payer.n + " devices")] : null,
      rows.flatMap(row => [el("dt", {}, row.label), el("dd", {}, row.value)])) : null,
    current.phase === "reading" ? el("p", { role: "status" }, "Checking the exact transaction and current chain state…") : null,
    current.phase === "blocked" && !uncertain ? el("p", { class: "callout bad", role: "alert" }, current.reason) : null,
    current.proposalId ? el("p", { class: "small" }, "Proposal reference: ", el("code", {}, current.proposalId)) : null,
    el("details", { class: "small" },
      el("summary", {}, "Website transfer limits"),
      el("p", {}, "Zigs accepts only v1 transfers prepared by this wallet. Token spending permissions, "
        + "ownership changes, arbitrary messages and unknown program instructions are blocked.")),
    review && !reviewScope && !connectRequest ? el("p", { class: "small muted", id: "website-publish-consequence" },
      "This asks the wallet’s devices to approve a public Solana payment. The recipient and amount will be public on chain if the transfer executes.") : null,
    uncertain ? el("p", { class: "small muted", id: "website-close-consequence" },
      "Closing sends a rejection to the website. Any proposal already created stays in the payer wallet.") : null,
    el("div", { class: "dialog-actions" },
      el("button", { class: "btn", type: "button", disabled: current.phase === "proposing",
        "aria-describedby": uncertain ? "website-close-consequence" : null, onclick: () => finish(null,
        current.proposalId ? "Website request dismissed. The payment proposal remains active in Zigs." : "The request was rejected.", current) },
      uncertain ? "Close website request" : current.proposalId ? "Dismiss website request" : "Reject"),
      connectRequest ? el("button", { class: "btn primary", type: "button", disabled: !chosen || reading || binding && binding !== current.origin,
        onclick: action(() => connect(current)) }, "Connect selected wallet") : review && !reviewScope
        ? el("button", { class: "btn primary", type: "button", "data-key": REQUEST_PUBLISH,
          "aria-describedby": "website-publish-consequence", onclick: event => {
          current.publishFocus = document.activeElement === event.currentTarget ? event.currentTarget : null;
          return action(() => propose(current))(event).finally(() => {
            if (current.phase === "review") current.publishFocus = null;
          });
        } }, "Request device approvals") : null));
}
function originView(origin) {
  try {
    const url = new URL(origin);
    const scheme = url.protocol.replace(":", "").toUpperCase();
    const meta = url.port ? `${scheme} · port ${url.port}` : scheme;
    return el("div", { class: "site-origin", "aria-label": origin },
      el("span", { class: "site-origin-host" }, url.hostname),
      el("span", { class: "site-origin-meta small muted" }, meta));
  } catch {
    return el("p", { class: "site-origin" }, origin);
  }
}
function outcomeView(completed) {
  return el("section", { class: "site-request", "aria-labelledby": OUTCOME_TITLE },
    el("h2", { id: OUTCOME_TITLE, "data-key": OUTCOME_TITLE, tabindex: "-1" }, completed.title),
    el("p", { class: "site-origin" }, completed.origin),
    completed.detail ? el("p", { class: "small" }, completed.detail) : null,
    el("p", { class: "small muted" }, "Proposal reference: ", el("code", {}, completed.proposalId)),
    el("div", { class: "row-actions" }, el("button", { class: "btn", type: "button", onclick: () => {
      if (selectedOutcome() !== completed) return;
      if (ui.chainFilter === "zec") ui.chainFilter = "sol";
      ui.tab = "activity";
      focusAfter("sol-act-" + completed.proposalId, true, { fallback: "panel-activity", scroll: true });
      render();
    } }, "Open Activity")));
}
function savedAccessView() {
  const gid = state.gid;
  if (!gid) return el("p", {}, "Choose a wallet to review its saved permissions.");
  if (!gkeys[gid]) return el("p", {}, "Saved permissions are unavailable for this wallet in this browser.");
  if (listErrorFor === gid) return el("div", { class: "row-actions" },
    reading ? el("p", { role: "status" }, "Reading saved connections…")
      : el("p", { class: "callout bad", role: "alert" },
        "Saved website permissions could not be loaded. Existing permissions may still be active."),
    el("button", { class: "btn", type: "button", "data-key": ACCESS_RETRY,
      "aria-disabled": reading ? "true" : null, onclick: () => {
        if (state.gid === gid && listErrorFor === gid) void readList(true);
      } }, "Retry loading saved connections"));
  if (!listed) return el("p", { role: "status" }, "Reading saved connections…");
  if (!listed.length) return el("div", {},
    el("p", {}, "No saved connections for this wallet."),
    el("p", { class: "small muted" }, "New requests start from a website using the Zigs browser "
      + "connector and appear here for approval."));
  return listed.map(grant => el("section", { class: "site-account" },
    el("strong", { class: "site-origin" }, grant.origin), el("code", {}, grant.address),
    el("p", {}, grant.siteOnly ? "Separate website wallet · public Solana" : "Public Solana account"),
    el("p", { class: "small muted" }, "This site can see the address and request transfers. Your wallet’s approval rule applies. "
      + "Disconnecting ends this access. The site can keep the address and existing proposals stay in your wallet."),
    el("button", { class: "btn", type: "button", onclick: act(async () => {
      const gid = state.gid; await sitesVault.revoke(gid, grant.origin);
      if (request?.origin === grant.origin) request.disconnected = true;
      post({ type: "revoke", origin: grant.origin }); listedFor = null; render();
    }) }, "Disconnect " + grant.origin)));
}
// Replacing the whole page can clamp WebKit's scroll position before focus is restored.
// Only retain the reader's place on another render of this wallet's pending request.
const pendingViews = new WeakMap();
export function preserveSiteRequestScroll(app, view) {
  if (view.id !== "panel-connected-sites" || request?.phase !== "pending") return;
  const previous = pendingViews.get(app.querySelector("#panel-connected-sites"));
  pendingViews.set(view, { request, gid: state.gid });
  if (previous?.request !== request || previous.gid !== state.gid) return;
  const top = window.scrollY;
  return () => {
    if (window.scrollY !== top) window.scrollTo({ top, behavior: "instant" });
  };
}

export function connectedSitesView() {
  if (!supported()) return el("p", {}, "Website connections are unavailable in this protected session.");
  if (listedFor !== state.gid) {
    listed = null; binding = null; listedFor = null; listErrorFor = null;
    void readList();
  }
  if (state.gid && solMode() === "plain" && !plainSol) void plainLoad();
  const completed = selectedOutcome();
  // Check focus at the redraw, in case the user moved after the request closed.
  const closingRequest = document.getElementById("site-request-title")?.parentElement;
  if (!request && !completed && connector && closingRequest?.contains(document.activeElement)) {
    focusAfter("connected-sites-title", true, { scroll: true });
  }
  const emptyAll = !connector && !request && !completed && (!listed || !listed.length) && listErrorFor !== state.gid;
  return el("section", { class: "page connected-sites", id: "panel-connected-sites",
    "data-key": "panel-connected-sites" },
    accessEntry ? el("button", { class: "btn ghost connected-sites-back", type: "button", onclick: returnToSiteEntry },
      icon("back"), accessEntry.tab === "settings" ? "Back to settings" : "Back to previous view") : null,
    el("h1", { tabindex: "-1", "data-key": "connected-sites-title" }, "Connected sites"),
    error ? el("p", { class: "callout bad", role: "alert" }, error) : null,
    request ? requestView(request) : null,
    completed ? outcomeView(completed) : null,
    emptyAll ? el("section", { class: "card connected-sites-merged-empty" },
      el("span", { class: "connected-sites-art", "aria-hidden": "true" }, icon("external")),
      el("h2", { "data-key": ACCESS_TITLE, tabindex: "-1" }, "No connected sites"),
      el("p", { class: "small muted" }, "Install the Zigs Connector extension on a public Solana Mainnet wallet to connect websites. Keys and device approvals always stay in Zigs."),
      el("p", { class: "small muted" }, "No website request is waiting, and no saved site permissions exist for this wallet."))
      : [
        !connector ? el("section", { class: "card connected-sites-card" }, el("h2", {}, "Use Zigs with websites"),
          el("p", {}, "Install the Zigs Connector browser extension and configure this wallet’s origin. Connections and requests appear here."),
          el("p", { class: "small muted" }, "Website connections require a public Solana Mainnet wallet."),
          el("p", { class: "small muted" }, "The connector carries requests only. Keys, transaction checks, and device approvals remain in Zigs.")) : null,
        !request ? el("div", { class: "card connected-sites-empty" },
          el("p", { class: "small muted" }, "No website request is waiting.")) : null,
        el("section", { class: "card connected-sites-card" },
          el("h2", { "data-key": ACCESS_TITLE, tabindex: "-1" }, "Access to the selected wallet"),
          el("p", { class: "small muted" }, "Permissions apply to this browser. Disconnecting prevents new requests; it does not undo signatures, cancel existing proposals, or erase public chain history."),
          savedAccessView()),
      ]);
}
