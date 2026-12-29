// Namespace write authorization. Legacy credentials must be pinned by the operator.
import { relayNamespace, verifiedRelayCommand } from "../../web/relay-write-auth.js";

const denied = () => Object.assign(new Error("Relay write authorization refused"), { code: "permission_denied" });

export class RelayWriteAuth {
  constructor(storage) {
    this.storage = storage;
    this.sql = storage.sql;
    this.sql.exec("CREATE TABLE IF NOT EXISTS relay_auth (gid TEXT PRIMARY KEY, key TEXT NOT NULL)");
    this.sql.exec("CREATE TABLE IF NOT EXISTS relay_requests (id TEXT PRIMARY KEY, expires INTEGER NOT NULL)");
    this.sql.exec("CREATE TABLE IF NOT EXISTS relay_versions (path TEXT PRIMARY KEY, revision INTEGER NOT NULL)");
  }

  async register(gid, writeKey) {
    const known = this.sql.exec("SELECT key FROM relay_auth WHERE gid = ?", gid).toArray()[0];
    if (known) {
      if (known.key !== writeKey) throw denied();
      return;
    }
    if (await relayNamespace(writeKey) !== gid) throw denied();
    return this.storage.transactionSync(() => {
      const existing = this.sql.exec("SELECT key FROM relay_auth WHERE gid = ?", gid).toArray()[0];
      if (existing) {
        if (existing.key !== writeKey) throw denied();
        return;
      }
      if (this.sql.exec("SELECT 1 FROM docs LIMIT 1").toArray().length) throw denied();
      this.sql.exec("INSERT INTO relay_auth (gid, key) VALUES (?, ?)", gid, writeKey);
    });
  }

  // Called only with an operator-provided secret binding, never a value chosen by a request.
  pinLegacy(gid, writeKey) {
    if (!/^[a-f0-9]{20}$/.test(gid) || !/^[a-f0-9]{64}$/.test(writeKey)) throw denied();
    this.storage.transactionSync(() => {
      const known = this.sql.exec("SELECT key FROM relay_auth WHERE gid = ?", gid).toArray()[0];
      if (known && known.key !== writeKey) throw denied();
      if (!known) this.sql.exec("INSERT INTO relay_auth (gid, key) VALUES (?, ?)", gid, writeKey);
    });
  }

  revision(path) {
    return this.sql.exec("SELECT revision FROM relay_versions WHERE path = ?", path).toArray()[0]?.revision ?? 0;
  }

  async apply(gid, envelope, operation, now) {
    const record = this.sql.exec("SELECT key FROM relay_auth WHERE gid = ?", gid).toArray()[0];
    if (!record) throw denied();
    let command;
    try { command = await verifiedRelayCommand(record.key, gid, envelope, now ?? Date.now()); }
    catch { throw denied(); }
    return this.storage.transactionSync(() => {
      // Recheck wall-clock expiry after asynchronous signature verification in production.
      const current = Math.floor((now ?? Date.now()) / 1000);
      if (envelope.expires <= current) throw denied();
      this.sql.exec("DELETE FROM relay_requests WHERE expires <= ?", current);
      if (this.sql.exec("SELECT 1 FROM relay_requests WHERE id = ?", envelope.id).toArray().length) throw denied();
      if (this.sql.exec("SELECT COUNT(*) AS n FROM relay_requests").one().n >= 8192) {
        throw Object.assign(new Error("Relay request limit reached"), { code: "resource_exhausted" });
      }
      this.sql.exec("INSERT INTO relay_requests (id, expires) VALUES (?, ?)", envelope.id, envelope.expires);
      const writesDoc = command.op === "set" || command.op === "update";
      if (writesDoc && (!Number.isSafeInteger(command.revision) || command.revision < 0
        || command.revision >= Number.MAX_SAFE_INTEGER || command.revision !== this.revision(command.path))) {
        throw Object.assign(new Error("Read the current document before retrying"), { code: "conflict" });
      }
      // Mutation and nonce consumption share one SQLite transaction. A failed mutation rolls back both.
      const result = operation(command);
      if (result && typeof result.then === "function") throw new Error("Relay mutations must be synchronous");
      if (writesDoc) this.sql.exec("INSERT OR REPLACE INTO relay_versions (path, revision) VALUES (?, ?)",
        command.path, command.revision + 1);
      return result;
    });
  }
}
