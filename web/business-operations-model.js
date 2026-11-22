import { PlanError, atomicAmount, termsFingerprint } from "./wallet-plan-model.js";
import { visibilityPreview } from "./visibility-model.js";

export const PAYOUT_CSV_HEADER = "label,asset,route,address,amount,recipientId";
export const OPERATION_ASSETS = Object.freeze({ ZEC: 8, SOL: 9 });
export const PRIVATE_PAYROLL_ROUTES = Object.freeze(["zec-shielded", "sol-private"]);
const fail = (message) => { throw new PlanError("invalid_batch", message); };
export function displayToAtomic(value, asset) {
  const decimals = OPERATION_ASSETS[asset];
  if (decimals == null || typeof value !== "string" || !/^(0|[1-9][0-9]*)(\.[0-9]+)?$/.test(value.trim())) fail("Use a positive decimal amount and a supported asset.");
  const [whole, fraction = ""] = value.trim().split(".");
  if (fraction.length > decimals) fail(`${asset} supports at most ${decimals} decimal places.`);
  return atomicAmount(BigInt(whole + fraction.padEnd(decimals, "0")), { positive: true }).toString();
}
export function formatAtomic(value, asset) {
  const decimals = OPERATION_ASSETS[asset];
  if (decimals == null) throw new PlanError("invalid_asset", "This asset is unavailable.");
  const digits = atomicAmount(value).toString().padStart(decimals + 1, "0");
  return digits.slice(0, -decimals) + (digits.slice(-decimals).replace(/0+$/, "") ? "." + digits.slice(-decimals).replace(/0+$/, "") : "");
}
export function validOperationDestination(asset, route, address, network = "mainnet") {
  if (typeof address !== "string" || address !== address.trim() || address.length > 1024) return false;
  if (asset === "ZEC" && route === "zec-shielded") return /^(u1|utest1|uregtest1|zs1|ztestsapling1)[a-z0-9]{40,1020}$/.test(address);
  if (asset === "ZEC" && route === "zec-transparent") return /^(t1|t3|tm|t2)[1-9A-HJ-NP-Za-km-z]{30,36}$/.test(address);
  if (asset === "SOL" && route === "sol-public") return /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(address);
  if (asset === "SOL" && route === "sol-private") {
    const prefix = "solana-" + network + ":";
    return ["mainnet", "devnet"].includes(network) && address.startsWith(prefix)
      && /^[a-f0-9]{198}$/.test(address.slice(prefix.length));
  }
  return false;
}
export function validatePayoutRows(rows, { payroll = false, available = null, network = "mainnet" } = {}) {
  if (!Array.isArray(rows) || rows.length < 1 || rows.length > 100) fail("Use between one and 100 rows per batch.");
  const errors = [], seen = new Map(), totals = {}, clean = [];
  rows.forEach((row, index) => {
    const issues = [], fields = new Set();
    let amount = "0";
    try { amount = atomicAmount(row.amountAtomic, { positive: true }).toString(); } catch (e) { issues.push(e.message); fields.add("amount"); }
    if (!validOperationDestination(row.asset, row.route, row.address, network)) {
      issues.push("Check the asset, route, and full destination. The wallet validates its encoding again before approval.");
      fields.add("address"); fields.add("route"); fields.add("asset");
    }
    if (payroll && !PRIVATE_PAYROLL_ROUTES.includes(row.route)) { issues.push("Payroll requires a supported shielded route. Public destinations are blocked."); fields.add("route"); }
    const key = [row.asset, row.route, row.address].join(":");
    if (seen.has(key)) { issues.push(`Duplicate destination: also in row ${seen.get(key) + 1}.`); fields.add("address"); }
    else seen.set(key, index);
    if (issues.length) errors.push({ row: index + 1, issues, fields: [...fields] });
    else {
      totals[row.asset] = (BigInt(totals[row.asset] || "0") + BigInt(amount)).toString();
      clean.push({ id: String(index + 1), label: typeof row.label === "string" ? row.label.slice(0, 80) : "",
        asset: row.asset, route: row.route, address: row.address, amountAtomic: amount,
        recipientId: typeof row.recipientId === "string" ? row.recipientId : null,
        recipientRevision: row.recipientRevision || null });
    }
  });
  if (available) for (const [asset, total] of Object.entries(totals)) {
    if (available[asset]?.status !== "current") errors.push({ row: null, issues: [`Refresh the ${asset} spendable balance before review.`] });
    else if (BigInt(total) > atomicAmount(available[asset].amountAtomic)) errors.push({ row: null, issues: [`The ${asset} total exceeds the available amount before network fees.`] });
  }
  return { valid: errors.length === 0, rows: clean, errors, totals };
}
// RFC-style quoted cells, including commas, doubled quotes and CRLF. Formula text stays text.
export function parsePayoutCsv(text) {
  if (typeof text !== "string" || text.length > 100_000) fail("Split this CSV into smaller files.");
  const records = []; let record = [], value = "", quoted = false, ended = false;
  for (let i = 0; i <= text.length; i++) {
    const c = i === text.length ? "\n" : text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { value += '"'; i++; }
      else if (c === '"') { quoted = false; ended = true; }
      else if (i === text.length) fail("A quoted CSV cell is unfinished.");
      else value += c;
    } else if (c === '"' && !value && !ended) quoted = true;
    else if (c === "," || c === "\n" || c === "\r") {
      record.push(value); value = ""; ended = false;
      if (c !== ",") {
        if (record.some((cell) => cell !== "")) records.push(record);
        record = []; if (c === "\r" && text[i + 1] === "\n") i++;
      }
    } else if (ended) fail("Unexpected text after a quoted CSV cell.");
    else value += c;
  }
  if (records.shift()?.join(",").replace(/^\ufeff/, "") !== PAYOUT_CSV_HEADER) fail("Use the provided CSV header and column order.");
  return records.map((cells, i) => {
    if (cells.length !== 6) fail(`Row ${i + 2} needs six columns.`);
    const [label, asset, route, address, amount, recipientId] = cells;
    let amountAtomic; try { amountAtomic = displayToAtomic(amount, asset); }
    catch (e) { throw new PlanError("invalid_batch", `Row ${i + 2}: ${e.message}`); }
    return { label, asset, route, address, amountAtomic, recipientId: recipientId || null };
  });
}
export function payoutVisibility(rows, action = "payment") {
  return [...new Set(rows.map((row) => row.route))].map((route) => visibilityPreview({ route, audience: "outside", action }));
}
export async function payoutTerms(batch, policy, planRevision) {
  return { walletId: batch.walletId, kind: batch.kind, rows: batch.rows.map(({ id, asset, route, address,
    amountAtomic, recipientId, recipientRevision }) => ({ id, asset, route, address, amountAtomic, recipientId, recipientRevision })),
    policyRevision: policy?.revision || 0, planRevision, revision: batch.revision };
}
export async function reviewPayout(batch, policy, planRevision, now = Date.now()) {
  const terms = await payoutTerms(batch, policy, planRevision);
  return { fingerprint: await termsFingerprint(terms), expiresAt: now + 5 * 60_000, terms };
}
export const ACCOUNTING_FIELDS = Object.freeze(["walletId", "batchId", "itemId", "status", "asset", "amountAtomic",
  "zigsFeeAtomic", "networkFeeAtomic", "providerFeeAtomic", "category", "reference", "settlementId", "reversalOf", "settledAt"]);
export function accountingCsv(rows) {
  const cell = (value) => {
    let text = value == null ? "" : String(value);
    if (/^[\s]*[=+\-@\t\r]/.test(text)) text = "'" + text;
    return '"' + text.replace(/"/g, '""') + '"';
  };
  return ACCOUNTING_FIELDS.join(",") + "\r\n" + rows.map((row) => ACCOUNTING_FIELDS.map((key) => cell(row[key])).join(",")).join("\r\n");
}
export function aggregateTreasury(wallets) {
  const assets = {}, unavailable = [];
  for (const wallet of wallets) for (const [asset, balance] of Object.entries(wallet.balances || {})) {
    if (balance.status !== "current") { unavailable.push({ walletId: wallet.id, asset, status: balance.status || "unavailable" }); continue; }
    assets[asset] = (BigInt(assets[asset] || "0") + atomicAmount(balance.amountAtomic)).toString();
  }
  return { assets, unavailable, complete: unavailable.length === 0 };
}
