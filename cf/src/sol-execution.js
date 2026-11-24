import { CLUSTERS } from "../../web/sol/clusters.js";
import { denied, isHash, verifyExecutionCandidate, verifyExecutionSeat } from "./sol-execution-proof.js";

const MAX_ATTEMPTS = 4096;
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
    const configured = enrollmentOf(this.env, gid) !== null;
    if (!configured && !this.sql.exec(
      "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'sol_execution_scope'",
    ).toArray().length) return false;
    this.sql.exec("CREATE TABLE IF NOT EXISTS sol_execution_scope (gid TEXT PRIMARY KEY)");
    if (configured) this.sql.exec("INSERT OR IGNORE INTO sol_execution_scope VALUES (?)", gid);
    return this.sql.exec("SELECT 1 FROM sol_execution_scope WHERE gid = ?", gid).toArray().length === 1;
  }

  async handle(gid, request) {
    const { action, cluster, digest, path } = request;
    if (path !== "groups/" + gid || !Object.hasOwn(CLUSTERS, cluster) || !isHash(digest) ||
      !["read", "submit"].includes(action) || !this.protects(gid)) throw denied();
    this.sql.exec(`CREATE TABLE IF NOT EXISTS sol_execution_attempts (
      cluster TEXT NOT NULL, digest TEXT NOT NULL, revision INTEGER NOT NULL,
      txId TEXT NOT NULL UNIQUE, fingerprint TEXT NOT NULL, seat INTEGER NOT NULL,
      wireHash TEXT NOT NULL, expiry INTEGER NOT NULL, state TEXT NOT NULL, slot INTEGER,
      PRIMARY KEY (cluster, digest, revision)
    )`);
    const scope = [cluster, digest];
    const enrollment = enrollmentOf(this.env, gid);
    if (enrollment?.cluster !== cluster) throw denied();
    const seat = await verifyExecutionSeat(gid, request, enrollment);
    const rpc = this.env.SOL_EXECUTION_RPC?.fetch
      ? chain(this.env, cluster) : null;
    const active = this.env.SOL_EXECUTION_RELAY === "1" && !!rpc;
    // A newly enrolled approval must be explicitly known to have no legacy dispatch.
    const fingerprint = Object.hasOwn(enrollment.approvals ?? {}, digest)
      ? enrollment.approvals[digest] : null;
    const eligible = isHash(fingerprint);
    if (action === "read") {
      const entry = this.current(scope);
      const seen = rpc && entry ? await this.reconcile(scope, entry, rpc) : unknown;
      return this.reply(this.current(scope), active && eligible, seen);
    }
    if (!active || !eligible || request.fingerprint !== fingerprint) throw denied();

    const prior = this.current(scope);
    if (!this.canPrepare(prior, request)) return this.reply(prior, true);
    const candidate = await verifyExecutionCandidate({ request, seat, enrollment, rpc });
    const prepared = this.storage.transactionSync(() => this.prepare(scope, request, candidate));
    if (!prepared || !this.begin(scope, prepared)) return this.reply(this.current(scope), true);
    // A restart after this durable barrier leaves status-only recovery, including if
    // the RPC never saw the send. No repeat send is scheduled for this revision.
    try {
      await this.storage.sync();
      if (Math.min(request.validUntil, candidate.expiry) <= Math.floor(Date.now() / 1000)) {
        return this.reply(this.current(scope), true);
      }
      const ack = await rpc("sendTransaction", [request.tx, {
        encoding: "base64", preflightCommitment: "confirmed",
      }]);
      if (ack === prepared.txId) this.sql.exec(`UPDATE sol_execution_attempts SET state = 'submitted'
        WHERE cluster = ? AND digest = ? AND revision = ? AND state = 'dispatching'`,
      ...scope, prepared.revision);
    } catch { /* A lost acknowledgment leaves the original transaction recoverable. */ }
    return this.reply(this.current(scope), true);
  }

  current(scope) {
    return this.sql.exec(`SELECT * FROM sol_execution_attempts WHERE cluster = ? AND digest = ?
      ORDER BY revision DESC LIMIT 1`, ...scope).toArray()[0] ?? null;
  }

  reply(entry, eligible, seen = unknown) {
    if (!entry) return { entry: null, eligible, seen: unknown };
    const { txId, fingerprint, seat, revision, state } = entry;
    // A status obtained for an older revision cannot describe the new transaction.
    return { eligible, entry: { txId, fingerprint, seat, revision, state },
      seen: seen.txId === txId ? seen : unknown };
  }

  canPrepare(prior, request) {
    if (!prior) return request.expected === 0;
    if (prior.state === "prepared") {
      return prior.revision === request.expected + 1 && prior.fingerprint === request.fingerprint &&
        prior.txId === request.txId && prior.seat === request.by;
    }
    return prior.state === "failed" && prior.revision === request.expected &&
      prior.fingerprint === request.fingerprint && prior.txId !== request.txId;
  }

  prepare(scope, request, candidate) {
    const prior = this.current(scope);
    if (!this.canPrepare(prior, request) || request.validUntil <= Math.floor(Date.now() / 1000)) return null;
    if (prior?.state === "prepared") return prior.wireHash === candidate.wireHash ? prior : null;
    if (this.sql.exec("SELECT 1 FROM sol_execution_attempts WHERE txId = ?", candidate.txId).toArray().length ||
      this.sql.exec("SELECT COUNT(*) AS n FROM sol_execution_attempts").one().n >= MAX_ATTEMPTS) throw denied();
    const { txId, fingerprint, seat, wireHash, expiry } = candidate;
    const revision = request.expected + 1;
    this.sql.exec(`INSERT INTO sol_execution_attempts
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'prepared', NULL)`, ...scope, revision, txId, fingerprint, seat, wireHash, expiry);
    return { txId, revision };
  }

  begin(scope, prepared) {
    return this.storage.transactionSync(() => {
      const current = this.current(scope);
      if (current?.revision !== prepared.revision || current.state !== "prepared" ||
        current.expiry <= Math.floor(Date.now() / 1000)) return false;
      this.sql.exec(`UPDATE sol_execution_attempts SET state = 'dispatching'
        WHERE cluster = ? AND digest = ? AND revision = ?`, ...scope, current.revision);
      return true;
    });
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
