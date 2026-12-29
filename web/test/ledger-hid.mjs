import assert from "node:assert/strict";
import { test } from "node:test";
import { connectLedgerHid } from "../hardware/ledger-hid.js";

const command = (length = 0) => {
  const bytes = Uint8Array.from({ length: length + 5 }, (_, i) => i);
  bytes[0] = 0xe7;
  bytes[4] = length;
  return bytes;
};
const ok = Uint8Array.of(0x90, 0x00);

class Device extends EventTarget {
  vendorId = 0x2c97;
  opened = false;
  sent = [];

  async open() { this.opened = true; }
  async close() { this.opened = false; }

  async sendReport(id, bytes) {
    assert.equal(id, 0);
    this.sent.push(bytes.slice());
  }

  respond(bytes, options = {}) {
    const channel = new DataView(this.sent[0].buffer).getUint16(0);
    for (const data of responseReports(bytes, channel, options)) {
      this.dispatchEvent(Object.assign(new Event("inputreport"), { data, reportId: 0 }));
    }
  }
}

function* responseReports(bytes, channel, options) {
  const { wrongChannel, firstSequence = 0, tag = 5, length = bytes.length } = options;
  let offset = 0;
  let sequence = firstSequence;
  while (offset < bytes.length) {
    const storage = new Uint8Array(66);
    const data = new DataView(storage.buffer, 2, 64);
    data.setUint16(0, wrongChannel ? (channel ^ 1) : channel);
    data.setUint8(2, tag);
    data.setUint16(3, sequence);
    const header = offset === 0 ? 7 : 5;
    if (offset === 0) data.setUint16(5, length);
    const part = bytes.subarray(offset, offset + 64 - header);
    storage.set(part, header + 2);
    yield data;
    sequence += 1;
    offset += part.length;
  }
}

async function setup() {
  const device = new Device();
  const hid = new EventTarget();
  hid.requestDevice = async ({ filters }) => {
    assert.deepEqual(filters, [{ vendorId: 0x2c97, usagePage: 0xffa0 }]);
    return [device];
  };
  return { device, hid, transport: await connectLedgerHid(hid) };
}

test("frames Ledger reports and reassembles a multi-report reply", async () => {
  const { device, transport } = await setup();
  const bytes = command(255);
  const original = bytes.slice();
  const pending = transport.exchange(bytes);
  bytes.fill(0);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(device.sent.length, 5);
  const [first, ...continuation] = device.sent;
  assert.equal(first.length, 64);
  assert.equal(first[2], 5);
  assert.deepEqual(first.slice(3, 7), Uint8Array.of(0, 0, 1, 4));
  for (const [index, frame] of continuation.entries()) {
    assert.deepEqual(frame.slice(0, 3), first.slice(0, 3));
    assert.deepEqual(frame.slice(3, 5), Uint8Array.of(0, index + 1));
  }
  const sentBytes = Buffer.concat([first.slice(7), ...continuation.map(frame => frame.slice(5))]);
  assert.deepEqual(new Uint8Array(sentBytes.subarray(0, original.length)), original);
  assert.ok(sentBytes.subarray(original.length).every(byte => byte === 0));

  const expected = Uint8Array.from({ length: 193 }, (_, i) => i);
  device.respond(ok, { wrongChannel: true });
  device.respond(expected);
  assert.deepEqual(await pending, expected);
  await transport.close();
  assert.equal(device.opened, false);
});

test("rejects concurrent exchanges and keeps a completed connection usable", async () => {
  const { device, transport } = await setup();
  const first = transport.exchange(command());
  assert.throws(() => transport.exchange(command()), { code: "exchange-in-progress" });
  device.respond(ok);
  await first;
  const second = transport.exchange(command());
  device.respond(ok);
  assert.deepEqual(await second, ok);
  await transport.close();
});

test("invalid replies poison the connection before another request can be sent", async () => {
  for (const reply of [
    { firstSequence: 1, code: "invalid-report" },
    { tag: 4, code: "invalid-report" },
    { length: 4097, code: "invalid-reply-length" },
  ]) {
    const { device, transport } = await setup();
    const pending = transport.exchange(command());
    device.respond(ok, reply);
    await assert.rejects(pending, { code: reply.code });
    assert.throws(() => transport.exchange(command()), { code: "disconnected" });
    await transport.close();
    assert.equal(device.opened, false);
  }
});

test("disconnect and timeout invalidate the exchange without retry", async () => {
  const disconnected = await setup();
  const pending = disconnected.transport.exchange(command());
  disconnected.hid.dispatchEvent(Object.assign(new Event("disconnect"), {
    device: disconnected.device,
  }));
  await assert.rejects(pending, { code: "disconnected" });

  const timedOut = await setup();
  const wait = timedOut.transport.exchange(command(), 5);
  await assert.rejects(wait, { code: "timeout" });
  timedOut.device.respond(ok);
  assert.equal(timedOut.device.sent.length, 1);
  assert.throws(() => timedOut.transport.exchange(command()), { code: "disconnected" });
});

test("a missing selection or permission denial produces only a stable error code", async () => {
  const hid = new EventTarget();
  hid.requestDevice = async () => [];
  await assert.rejects(connectLedgerHid(hid), { code: "device-not-selected" });
  hid.requestDevice = async () => { throw new Error("Untrusted driver message"); };
  await assert.rejects(connectLedgerHid(hid), { code: "permission-denied" });
});
