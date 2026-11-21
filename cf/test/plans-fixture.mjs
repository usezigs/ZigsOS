// Isolated test storage. No credentials, network calls, wallet files, or chain submissions.
export class MemoryStorage {
  constructor(data = new Map()) { this.data = data; this.tail = Promise.resolve(); }
  async get(key) { return structuredClone(this.data.get(key)); }
  async put(key, value) { this.data.set(key, structuredClone(value)); }
  async delete(key) { return this.data.delete(key); }
  async getAlarm() { return this.data.get("test:alarm") ?? null; }
  async setAlarm(at) { this.data.set("test:alarm", at); }
  async deleteAlarm() { this.data.delete("test:alarm"); }
  async list({ prefix = "", limit = Infinity, startAfter = "" } = {}) {
    return new Map([...this.data].filter(([k]) => k.startsWith(prefix) && k > startAfter)
      .sort(([a], [b]) => a.localeCompare(b)).slice(0, limit).map(([k, v]) => [k, structuredClone(v)]));
  }
  transaction(fn) {
    const result = this.tail.then(async () => {
      const tx = new MemoryStorage(structuredClone(this.data));
      const value = await fn(tx); this.data = tx.data; return value;
    });
    this.tail = result.catch(() => {}); return result;
  }
}
