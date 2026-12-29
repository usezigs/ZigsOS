// Serializes polls and commands so an older snapshot cannot overwrite an acknowledged write.
// The shim owns reconnect/backoff. A new connection starts with an authoritative snapshot.
export class TorGroupSocket {
  constructor(gid, request) {
    this.gid = gid;
    this.request = request;
    this.readyState = 0;
    this.seen = new Map();
    this.queue = Promise.resolve();
    this.stop = new AbortController();
    this.enqueue(() => this.poll());
  }

  enqueue(work) {
    this.queue = this.queue.then(() => this.readyState < 2 && work()).catch(() => this.close());
  }
  event(message) { this.onmessage?.({ data: JSON.stringify(message) }); }
  async exchange(command) {
    const response = await this.request({ kind: "group", gid: this.gid, command }, this.stop.signal);
    this.stop.signal.throwIfAborted();
    return JSON.parse(new TextDecoder().decode(response.body));
  }
  async poll() {
    const { docs, versions, writeAuth } = await this.exchange(null);
    if (!Array.isArray(docs)) throw new Error("Missing group snapshot");
    const next = new Map(docs.map(({ path, data }) => [path, JSON.stringify(data)]));
    if (this.readyState === 0) {
      this.readyState = 1; this.onopen?.(); this.event({ type: "init", docs, versions, writeAuth });
    } else {
      for (const row of docs) {
        if (this.seen.get(row.path) !== next.get(row.path)) this.event({ type: "put", ...row,
          ...(Number.isSafeInteger(versions?.[row.path]) ? { revision: versions[row.path] } : {}) });
      }
      for (const path of this.seen.keys()) if (!next.has(path)) this.event({ type: "put", path, data: null });
    }
    this.seen = next;
    this.timer = setTimeout(() => this.enqueue(() => this.poll()), 3500);
  }
  send(raw, active) {
    if (this.readyState !== 1) throw new Error("Tor relay disconnected");
    const { rid, ...command } = JSON.parse(raw);
    this.enqueue(async () => {
      if (!active()) return;
      const reply = await this.exchange(command);
      if (reply.ok && reply.doc) {
        this.seen.set(reply.doc.path, JSON.stringify(reply.doc.data));
        this.event({ type: "put", ...reply.doc });
      }
      this.event({ type: "reply", rid, ok: reply.ok, result: reply.result,
        code: reply.code, message: reply.ok ? undefined : "The group relay rejected the change." });
    });
  }
  close() {
    if (this.readyState === 3) return;
    this.readyState = 3;
    clearTimeout(this.timer); this.stop.abort(); this.onclose?.();
  }
}
