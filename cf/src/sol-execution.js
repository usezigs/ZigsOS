import { CLUSTERS } from "../../web/sol/clusters.js";
import { denied, isHash, verifyExecutionSeat } from "./sol-execution-proof.js";

const HISTORY_METHODS = new Set(["getGenesisHash", "getSignatureStatuses", "getTransaction"]);
const unknown = { status: "unknown" };

function enrollmentOf(env, gid) {
  if (!env.SOL_EXECUTION_ENROLLMENTS) return null;
  try {
    const config = JSON.parse(env.SOL_EXECUTION_ENROLLMENTS);
    return Object.hasOwn(config, gid) ? config[gid] : null;
  } catch { return null; }
}

// The binding is absent in the deployed configurations. The relay accepts neither a
// client-supplied destination nor the browser's RPC credentials.
function chain(env, cluster) {
  return async (method, params) => {
    if (!HISTORY_METHODS.has(method)) throw denied();
    const response = await env.SOL_EXECUTION_RPC.fetch("https://sol-execution.internal/" + cluster, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      redirect: "manual",
      signal: AbortSignal.timeout(8000),
    });
    const body = response.ok ? await response.json() : null;
    if (body?.jsonrpc !== "2.0" || body.id !== 1 || body.error || !Object.hasOwn(body, "result")) {
      throw new Error("Payment status service unavailable.");
    }
    return body.result;
  };
}

export class SolExecutionRelay {
  constructor(storage, env) {
    this.storage = storage;
    this.sql = storage.sql;
    this.env = env;
  }

  protects(gid) {
    if (!this.sql.exec(
      "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'sol_execution_scope'",
    ).toArray().length) return false;
    return this.sql.exec("SELECT 1 FROM sol_execution_scope WHERE gid = ?", gid).toArray().length === 1;
  }

  async handle(gid, request) {
    const { action, cluster, digest, path } = request;
    // Recovery is limited to historical journals. Configuration cannot enroll a new
    // wallet or put the coordination relay in the payment submission path.
    if (action !== "read" || path !== "groups/" + gid || !Object.hasOwn(CLUSTERS, cluster) ||
      !isHash(digest) || !this.protects(gid)) throw denied();
    const scope = [cluster, digest];
    const enrollment = enrollmentOf(this.env, gid);
    if (enrollment?.cluster !== cluster) throw denied();
    await verifyExecutionSeat(gid, request, enrollment);
    const rpc = this.env.SOL_EXECUTION_RPC?.fetch ? chain(this.env, cluster) : null;
    const entry = this.current(scope);
    const seen = rpc && entry ? await this.reconcile(scope, entry, rpc) : unknown;
    return this.reply(this.current(scope), seen);
  }

  current(scope) {
    if (!this.sql.exec(
      "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'sol_execution_attempts'",
    ).toArray().length) return null;
    return this.sql.exec(`SELECT * FROM sol_execution_attempts WHERE cluster = ? AND digest = ?
      ORDER BY revision DESC LIMIT 1`, ...scope).toArray()[0] ?? null;
  }

  reply(entry, seen) {
    if (!entry) return { entry: null, eligible: false, seen: unknown };
    const { txId, fingerprint, seat, revision, state } = entry;
    // A status obtained for an older revision cannot describe the new transaction.
    return { eligible: false, entry: { txId, fingerprint, seat, revision, state },
      seen: seen.txId === txId ? seen : unknown };
  }

  async reconcile(scope, entry, rpc) {
    const { txId, state, slot } = entry;
    if (state === "finalized") return { status: "finalized", slot: String(slot), txId };
    if (state === "failed") return { status: "failed", failureCommitment: "finalized", txId };
    if (state === "prepared") return unknown;
    try {
      if (await rpc("getGenesisHash", []) !== CLUSTERS[scope[0]].genesis) return unknown;
      const rows = (await rpc("getSignatureStatuses", [[txId], { searchTransactionHistory: true }]))?.value;
      const status = rows?.length === 1 ? rows[0] : null;
      if (!Number.isSafeInteger(status?.slot) || status.slot < 1 ||
        !["confirmed", "finalized"].includes(status.confirmationStatus)) return unknown;
      let outcome;
      if (status.err === null) {
        outcome = status.confirmationStatus;
      } else if (status.confirmationStatus === "finalized" && status.err &&
        (typeof status.err === "string" || typeof status.err === "object")) {
        const tx = await rpc("getTransaction", [txId, {
          encoding: "json", commitment: "finalized", maxSupportedTransactionVersion: 1,
        }]);
        if (tx?.slot !== status.slot || tx.transaction?.signatures?.[0] !== txId ||
          !tx.meta?.err || JSON.stringify(tx.meta.err) !== JSON.stringify(status.err)) return unknown;
        outcome = "failed";
      } else return unknown;

      return this.storage.transactionSync(() => {
        const current = this.current(scope);
        if (current?.revision !== entry.revision || ["finalized", "failed"].includes(current.state)) return unknown;
        if (current.state === "confirmed" && outcome === "failed") return unknown;
        this.sql.exec(`UPDATE sol_execution_attempts SET state = ?, slot = ?
          WHERE cluster = ? AND digest = ? AND revision = ?`, outcome, status.slot, ...scope, entry.revision);
        return outcome === "failed" ? { status: outcome, failureCommitment: "finalized", txId }
          : { status: outcome, slot: String(status.slot), txId };
      });
    } catch { return unknown; }
  }
}
