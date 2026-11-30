// Durable Object backing transactional encrypted storage for the standalone Cards Worker.
// Each DO instance isolates one scope (an owner registry or a dedicated payer journal).
const VERSION_KEY = '__zigs_cards_version__';
const MAX_RETRIES = 6;
const INIT_SQL = 'CREATE TABLE IF NOT EXISTS cards_kv (key TEXT PRIMARY KEY, value TEXT NOT NULL)';

export class CardsStore {
  constructor(state) {
    this.state = state;
    this.sql = state.storage.sql;
    this.sql.exec(INIT_SQL);
  }

  #readRaw(key) {
    const rows = this.sql.exec('SELECT value FROM cards_kv WHERE key = ?', key).toArray();
    return rows.length ? JSON.parse(rows[0].value) : undefined;
  }

  #readVersion() {
    const v = this.#readRaw(VERSION_KEY);
    return Number.isSafeInteger(v) ? v : 0;
  }

  #writeRaw(key, value) {
    this.sql.exec(
      'INSERT OR REPLACE INTO cards_kv (key, value) VALUES (?, ?)',
      key,
      JSON.stringify(value),
    );
  }

  #handleSnapshot(keys) {
    return this.state.storage.transactionSync(() => {
      const version = this.#readVersion();
      const entries = {};
      if (Array.isArray(keys)) {
        for (const key of keys) {
          const val = this.#readRaw(key);
          if (val !== undefined) entries[key] = val;
        }
      }
      return { version, entries };
    });
  }

  #handleGet(key) {
    return this.state.storage.transactionSync(() => {
      const version = this.#readVersion();
      const value = this.#readRaw(key);
      return { version, has: value !== undefined, value: value ?? null };
    });
  }

  #handleCommit(expectedVersion, puts = [], deletes = []) {
    return this.state.storage.transactionSync(() => {
      const current = this.#readVersion();
      if (current !== expectedVersion) return { ok: false, version: current };
      for (const [key, value] of puts) this.#writeRaw(key, value);
      for (const key of deletes) this.sql.exec('DELETE FROM cards_kv WHERE key = ?', key);
      const nextVersion = current + 1;
      this.#writeRaw(VERSION_KEY, nextVersion);
      return { ok: true, version: nextVersion };
    });
  }

  async fetch(request) {
    const url = new URL(request.url);
    if (request.method === 'POST' && url.pathname === '/snapshot') {
      const { keys } = await request.json();
      return Response.json(this.#handleSnapshot(keys));
    }
    if (request.method === 'POST' && url.pathname === '/get') {
      const { key } = await request.json();
      return Response.json(this.#handleGet(key));
    }
    if (request.method === 'POST' && url.pathname === '/commit') {
      const { expectedVersion, puts = [], deletes = [] } = await request.json();
      const outcome = this.#handleCommit(expectedVersion, puts, deletes);
      return Response.json(outcome, { status: outcome.ok ? 200 : 409 });
    }
    return new Response('not_found', { status: 404 });
  }
}

// Wraps a Durable Object stub in the transactional storage interface expected by
// cf/src/card-usdc-pilot.js, using optimistic concurrency control against CardsStore.
export function createDurableObjectStorage(stub) {
  return {
    async transaction(callback) {
      for (let attempt = 0; attempt < MAX_RETRIES; attempt += 1) {
        let baseVersion = null;
        const cache = new Map();
        const puts = new Map();
        const deletes = new Set();

        const tx = {
          async get(key) {
            if (deletes.has(key)) return undefined;
            if (puts.has(key)) return puts.get(key);
            if (cache.has(key)) return cache.get(key);
            const res = await stub.fetch(new Request('https://cards-store.internal/get', {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ key }),
            }));
            const data = await res.json();
            if (baseVersion === null) baseVersion = data.version;
            else if (data.version !== baseVersion) throw new ConflictError();
            const val = data.has ? data.value : undefined;
            cache.set(key, val);
            return val;
          },
          async put(key, value) {
            deletes.delete(key);
            puts.set(key, value);
          },
          async delete(key) {
            puts.delete(key);
            deletes.add(key);
          },
        };

        let result;
        try {
          result = await callback(tx);
        } catch (error) {
          if (error instanceof ConflictError) continue;
          throw error;
        }

        if (puts.size === 0 && deletes.size === 0) return result;
        if (baseVersion === null) {
          const snap = await stub.fetch(new Request('https://cards-store.internal/snapshot', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ keys: [] }),
          }));
          baseVersion = (await snap.json()).version;
        }
        const commitRes = await stub.fetch(new Request('https://cards-store.internal/commit', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            expectedVersion: baseVersion,
            puts: [...puts.entries()],
            deletes: [...deletes.values()],
          }),
        }));
        if (commitRes.ok) return result;
        if (commitRes.status !== 409) throw new Error('Cards storage commit failed.');
      }
      throw new Error('Cards storage transaction conflict.');
    },
  };
}

class ConflictError extends Error {}
