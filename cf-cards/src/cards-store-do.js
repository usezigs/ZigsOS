// Durable Object backing transactional encrypted storage for the standalone Cards Worker.
// Each DO instance isolates one scope (an owner registry or a dedicated payer journal).
const VERSION_KEY = '__zigs_cards_version__';
const MAX_RETRIES = 6;

export class CardsStore {
  constructor(state) {
    this.state = state;
  }

  async fetch(request) {
    const url = new URL(request.url);
    if (request.method === 'POST' && url.pathname === '/snapshot') {
      const { keys } = await request.json();
      const result = await this.state.storage.transaction(async (tx) => {
        const version = (await tx.get(VERSION_KEY)) ?? 0;
        const entries = {};
        if (Array.isArray(keys) && keys.length) {
          const map = await tx.get(keys);
          for (const key of keys) {
            if (map.has(key)) entries[key] = map.get(key);
          }
        }
        return { version, entries };
      });
      return Response.json(result);
    }

    if (request.method === 'POST' && url.pathname === '/get') {
      const { key } = await request.json();
      const result = await this.state.storage.transaction(async (tx) => {
        const version = (await tx.get(VERSION_KEY)) ?? 0;
        const value = await tx.get(key);
        return { version, has: value !== undefined, value: value ?? null };
      });
      return Response.json(result);
    }

    if (request.method === 'POST' && url.pathname === '/commit') {
      const { expectedVersion, puts = [], deletes = [] } = await request.json();
      const outcome = await this.state.storage.transaction(async (tx) => {
        const current = (await tx.get(VERSION_KEY)) ?? 0;
        if (current !== expectedVersion) return { ok: false, version: current };
        for (const [key, value] of puts) await tx.put(key, value);
        for (const key of deletes) await tx.delete(key);
        const nextVersion = current + 1;
        await tx.put(VERSION_KEY, nextVersion);
        return { ok: true, version: nextVersion };
      });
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
