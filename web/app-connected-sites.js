import { state, ui, openCreate } from "./app-state.js";
import { el, act } from "./app-dom.js";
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
let generation = 0;
const post = value => window.postMessage({ target: "zigs-content-v1", ...value }, location.origin);
const supported = () => !globalThis.zigsPrivateSession && !globalThis.zigsTorWallet && !globalThis.zigsFileSetup;
function account() {
  if (lockedVault || !state.gid || netName(state.g) !== "mainnet" || !plainShown()
    || plainSol?.ctl.gid !== state.gid) return null;
  const address = plainSolAddress();
  return address ? { address, chain: SITE_CHAIN } : null;
}
function finish(result, failure, current = request) {
  if (!current || request !== current) return;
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
      if (lockedVault) { finish(null, "Unlock Zigs and connect again."); return; }
      ui.tab = "connected-sites"; error = "";
      focusAfter("site-request-title", true); render();
      void process(request);
    } catch { post({ type: "response", id: message.id, error: { code: 4001, message: "Unsupported website request." } }); }
  });
  if (location.hash === "#connected-sites") ui.tab = "connected-sites";
  post({ type: "ready" });
}
export function clearSiteAccess() {
  generation++; request = null; listed = null; binding = null; listedFor = null; reading = false;
  if (connector) post({ type: "locked" });
}
async function readList() {
  if (!state.gid || !gkeys[state.gid] || reading || listedFor === state.gid) return;
  const gid = state.gid, version = generation; reading = true;
  try {
    const [rows, site] = await Promise.all([sitesVault.load(gid), sitesVault.binding(gid)]);
    if (generation === version && gid === state.gid) { listed = rows; binding = site; listedFor = gid; }
  } catch (failure) { if (generation === version && gid === state.gid) { error = failure.message; listedFor = gid; } }
  finally { if (generation === version) { reading = false; render(); } }
}
export async function bindCreatedSiteWallet(gid, origin) { await sitesVault.bind(gid, origin); }
export function siteRequestNotice() {
  if (!request || lockedVault || ui.tab === "connected-sites") return null;
  return el("section", { class: "callout", "aria-label": "Pending website request" },
    el("p", {}, "A request from " + request.origin + " is waiting. Choosing a wallet does not approve it."),
    connectedSitesSetting());
}
export function connectedSitesSetting() {
  if (!supported()) return null;
  return el("button", { class: "btn sm", type: "button", onclick: () => {
    ui.tab = "connected-sites"; focusAfter(request ? "site-request-title" : "connected-sites-title", true); render();
  } }, "Connected sites");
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
      current.reason = "The proposal outcome needs checking. Open Approvals and Activity before preparing another payment.";
      render();
    }
  }
}
function pollProposal(current, gid) {
  if (request !== current) return;
  if (lockedVault || state.gid !== gid || Date.now() >= current.expiresAt) {
    finish(null, "The request ended. Its payment proposal may still complete. Check Activity before retrying.", current); return;
  }
  const row = plainSol?.sendRow(current.proposalId);
  if (row?.state === "sent" || row?.state === "chain") { finish({ signature: row.txId }, null, current); return; }
  if (["failed", "superseded"].includes(row?.state)) { finish(null, "The wallet proposal ended. Review its record in Activity.", current); return; }
  setTimeout(() => pollProposal(current, gid), 1500);
}
function requestView(current) {
  const chosen = account();
  const action = fn => act(async () => {
    try { await fn(); } catch (failure) { if (request === current) { error = failure.message; render(); } }
  });
  const connectRequest = current.method === "connect";
  const warnings = siteRisks({ origin: current.origin,
    prepared: !!current.rows || current.phase !== "blocked", method: current.method });
  const facts = current.rows && Object.fromEntries(current.rows.map(row => [row.name, row.value]));
  const asset = facts?.symbol === "SOL" ? "sol" : "usdc";
  return el("section", { class: "site-request", "aria-label": "Website request" },
    el("h2", { id: "site-request-title", "data-key": "site-request-title", tabindex: "-1" },
      connectRequest ? "Connect a website" : "Review website payment"),
    el("p", { class: "site-origin" }, current.origin),
    ...warnings.map(text => el("p", { class: "site-warning" }, text)),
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
      feeDecimals: 9, feeSymbol: "SOL", balance: plainSol?.ctl.balances[asset],
      observedAt: plainSol?.ctl.balances.error ? null : plainSol?.ctl.balances.at }) : null,
    current.rows ? el("dl", { class: "send-review-facts" },
      el("dt", {}, "Network"), el("dd", {}, "Solana Mainnet"),
      el("dt", {}, "Approvals required"), el("dd", {}, state.g.t + " of " + state.g.n + " devices"),
      current.rows.filter(row => ["recipient", "payer", "mint"].includes(row.name))
        .flatMap(row => [el("dt", {}, row.label), el("dd", {}, row.value)])) : null,
    current.rows ? el("details", { class: "workflow-details" }, el("summary", {}, "Transaction details"),
      el("dl", { class: "send-review-facts" }, current.rows.flatMap(row => [el("dt", {}, row.label), el("dd", {}, row.value)]))) : null,
    ["reading", "proposing", "pending"].includes(current.phase) ? el("p", { role: "status" },
      current.phase === "reading" ? "Checking the exact transaction and current chain state…"
        : current.phase === "proposing" ? "Publishing the checked proposal…"
          : "Waiting for device approvals and network submission. Open Approvals to participate.") : null,
    current.phase === "blocked" ? el("p", { class: "callout bad", role: "alert" }, current.reason) : null,
    current.proposalId ? el("p", { class: "small" }, "Proposal reference: ", el("code", {}, current.proposalId)) : null,
    el("p", { class: "small muted" }, "Only wallet-prepared v1 transfers are supported. Token spending permissions, ownership changes, arbitrary messages, and unknown program instructions are refused."),
    el("div", { class: "dialog-actions" },
      el("button", { class: "btn", type: "button", disabled: current.phase === "proposing", onclick: () => finish(null,
        current.proposalId ? "Website request dismissed. The payment proposal remains active in Zigs." : "The request was rejected.", current) },
      current.proposalId ? "Dismiss website request" : "Reject"),
      connectRequest ? el("button", { class: "btn primary", type: "button", disabled: !chosen || reading || binding && binding !== current.origin,
        onclick: action(() => connect(current)) }, "Connect selected wallet") : current.phase === "review"
        ? el("button", { class: "btn primary", type: "button", onclick: action(() => propose(current)) }, "Request device approvals") : null,
      current.phase === "pending" ? el("button", { class: "btn", type: "button", onclick: () => {
        ui.tab = "approvals"; focusAfter("panel-approvals", true); render();
      } }, "Open Approvals") : null));
}
export function connectedSitesView() {
  if (!supported()) return el("p", {}, "Website connections are unavailable in this protected session.");
  if (listedFor !== state.gid) { listed = null; binding = null; void readList(); }
  if (state.gid && solMode() === "plain" && !plainSol) void plainLoad();
  return el("section", { class: "page connected-sites", id: "panel-connected-sites",
    "data-key": "panel-connected-sites" },
    el("h1", { tabindex: "-1", "data-key": "connected-sites-title" }, "Connected sites"),
    error ? el("p", { class: "callout bad", role: "alert" }, error) : null,
    request ? requestView(request) : null,
    !connector ? el("section", {}, el("h2", {}, "Use Zigs with websites"),
      el("p", {}, "Install the Zigs Connector browser extension and configure this wallet’s origin. Connections and requests appear here."),
      el("p", { class: "small muted" }, "The connector carries requests only. Keys, transaction checks, and device approvals remain in Zigs.")) : null,
    !request ? el("p", {}, "No website request is waiting.") : null,
    el("h2", {}, "Access to the selected wallet"),
    el("p", { class: "small muted" }, "Permissions apply to this browser. Disconnecting prevents new requests; it does not undo signatures, cancel existing proposals, or erase public chain history."),
    !state.gid ? el("p", {}, "Choose a wallet to review its saved permissions.") : null,
    listed?.length ? listed.map(grant => el("section", { class: "site-account" },
      el("strong", { class: "site-origin" }, grant.origin), el("code", {}, grant.address),
      el("p", {}, grant.siteOnly ? "Separate website wallet · public Solana" : "Public Solana account"),
      el("p", { class: "small muted" }, "Can view this address and request checked transfers. Each transfer requires device approvals."),
      el("button", { class: "btn", type: "button", onclick: act(async () => {
        const gid = state.gid; await sitesVault.revoke(gid, grant.origin);
        post({ type: "revoke", origin: grant.origin }); listedFor = null; render();
      }) }, "Disconnect " + grant.origin))) : el("p", {}, reading ? "Reading saved connections…" : "No saved connections for this wallet."));
}
