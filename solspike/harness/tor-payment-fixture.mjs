// In-memory lightwallet test chain. The production engine builds and signs a real
// transaction spending a synthetic transparent output. Nothing leaves the test process.
import assert from "node:assert/strict";
const varint = n => {
  const result = [];
  do { result.push((n % 128) | (n >= 128 ? 128 : 0)); n = Math.floor(n / 128); } while (n);
  return result;
};
const uint = (field, n) => [field * 8, ...varint(n)];
const bytes = (field, value) => [field * 8 + 2, ...varint(value.length), ...value];
function frame(flag, bytes) {
  const header = Buffer.alloc(5); header[0] = flag; header.writeUInt32BE(bytes.length, 1);
  return Buffer.concat([header, Buffer.from(bytes)]);
}
function grpc(messages) {
  const frames = messages.map(msg => frame(0, msg));
  frames.push(frame(128, Buffer.from("grpc-status: 0\r\n")));
  const headers = { "content-type": "application/grpc-web+proto" };
  return new Response(Buffer.concat(frames), { headers });
}
const hash = n => { const buf = Buffer.alloc(32); buf.writeUInt32LE(n); return buf; };
function takeVar(input, cursor) {
  let n = 0, shift = 1, b;
  do {
    b = input[cursor.pos++]; assert.ok(b !== undefined);
    n += (b & 127) * shift; shift *= 128;
  } while (b & 128);
  return n;
}
const services = { main: "https://zcash-mainnet.chainsafe.dev",
  test: "https://zcash-testnet.chainsafe.dev" };

// ZIP 229, https://zips.z.cash/zip-0229. This fixture expects the wallet's
// one-input test sweep with two Ironwood actions and no other outputs or pools.
function compactSweepActions(raw) {
  const tx = Buffer.from(raw);
  assert.equal(tx.readUInt32LE(0), 0x80000006);
  let offset = 20;
  const compactSize = () => {
    const prefix = tx.readUInt8(offset++);
    if (prefix < 253) return prefix;
    assert.equal(prefix, 253);
    const value = tx.readUInt16LE(offset);
    offset += 2;
    return value;
  };
  assert.equal(compactSize(), 1);
  offset += 36; // Previous transaction hash and output index.
  const scriptBytes = compactSize();
  offset += scriptBytes + 4; // Script and input sequence.
  for (const component of [
    "transparent outputs", "Sapling spends", "Sapling outputs", "Orchard actions"
  ]) {
    assert.equal(compactSize(), 0, component);
  }
  const count = compactSize();
  assert.equal(count, 2);
  const actions = [];
  for (let i = 0; i < count; i++) {
    const action = tx.subarray(offset, offset + 820);
    assert.equal(action.length, 820);
    actions.push([
      ...bytes(1, action.subarray(32,64)), ...bytes(2, action.subarray(96,128)),
      ...bytes(3, action.subarray(128,160)), ...bytes(4, action.subarray(160,212)),
    ]);
    offset += action.length;
  }
  offset += 41; // Flags, value balance, anchor.
  const proofBytes = compactSize();
  assert.equal(offset + proofBytes + 64 * (count + 1), tx.length);
  return actions;
}

export class WalletTestChain {
  tip = 4500000;
  sends = 0;
  receiptReaders = new Set();
  withheldReads = 0;
  expectSweepReceipt(txid) {
    assert.match(txid, /^[a-f0-9]{64}$/);
    assert.equal(this.sends, 0);
    this.sweepHash = Buffer.from(txid, "hex").reverse();
  }
  mineSweep() {
    assert.ok(this.sweepHash && this.raw && this.sends === 1 && !this.minedSweep);
    this.minedSweep = { height: this.tip + 1, actions: compactSweepActions(this.raw) };
    this.tip += 3; // One mined block and the next two, for normal wallet confirmation depth.
    return this.minedSweep.height;
  }
  blockRange(payload) {
    const pos = { pos: 1 }, len = takeVar(payload, pos), endOfStart = pos.pos + len;
    pos.pos++; const start = takeVar(payload, pos);
    pos.pos = endOfStart + 1; takeVar(payload, pos); pos.pos++; const end = takeVar(payload, pos);
    assert.ok(end - start < 10);
    return grpc(Array.from({ length: end - start + 1 }, (_, i) => {
      const h = start + i;
      const mined = this.minedSweep, actions = mined?.actions || [];
      const transaction = h === mined?.height
        ? bytes(7, [...bytes(2,this.sweepHash), ...actions.flatMap(action => bytes(9,action))]) :
          [];
      return [...uint(2,h), ...bytes(3,hash(h)), ...bytes(4,hash(h-1)),
        ...uint(5,1792000000), ...transaction,
        ...bytes(8,[...uint(1,0), ...uint(2,0), ...uint(3,mined && h >= mined.height ?
          actions.length : 0)])];
    }));
  }
  transaction(payload, reader) {
    if (this.sweepHash) {
      assert.deepEqual(Buffer.from(payload), Buffer.from(bytes(3,this.sweepHash)),
        "The wallet must look up the exact approved transaction");
      if (!this.minedSweep) { this.withheldReads++; return grpc([]); }
      this.receiptReaders.add(reader);
      return grpc([[...bytes(1,this.raw), ...uint(2,this.minedSweep.height)]]);
    }
    return this.raw ? grpc([bytes(1,this.raw)]) : grpc([]);
  }
  response(url, body, network = "test", reader) {
    assert.equal(new URL(url).origin, services[network]);
    const payload = body.slice(5);
    if (url.endsWith("/GetLatestBlock")) return grpc([uint(1, this.tip)]);
    if (url.endsWith("/GetTreeState")) {
      const h = takeVar(payload, { pos: 1 });
      return grpc([[...bytes(1, Buffer.from(network)), ...uint(2, h),
        ...bytes(3, Buffer.from(hash(h).reverse().toString("hex")))]]);
    }
    if (url.endsWith("/GetBlockRange")) return this.blockRange(payload);
    if (url.endsWith("/SendTransaction")) {
      assert.equal(++this.sends, 1);
      const pos = {pos:1}, length = takeVar(payload,pos);
      this.raw = payload.slice(pos.pos,pos.pos+length);
      assert.ok(this.raw.length > 1000);
      throw new Error("Fixture accepted transaction then lost response");
    }
    if (url.endsWith("/GetTransaction")) return this.transaction(payload, reader);
    return grpc([]);
  }
}

export async function waitForWallet(page, read, arg, { timeout = 60000 } = {}) {
  const deadline = Date.now() + timeout;
  while (!await page.evaluate(read, arg)) {
    if (Date.now() >= deadline) {
      const summary = await page.evaluate(async () => {
        const c = (await import("/app-chain.js")).curChain();
        const { state } = await import("/app-state.js");
        return { wallet: !!state.wallet, chain: !!c, height: c?.bal?.height,
          syncFailed: !!c?.error,
          verified: (await import("/app-dkg.js")).myVerified() };
      });
      throw new Error("Wallet state timeout " + JSON.stringify(summary));
    }
    await new Promise(resolve => setTimeout(resolve, 250));
  }
}

export async function exerciseSweep(a, b, chain, resume) {
  chain.tip += 4;
  for (const d of [a, b]) {
    await waitForWallet(d.page, async () => {
      const { curChain, runSync } = await import("/app-chain.js");
      const c = curChain();
      if (!c) return false;
      if (c.bal?.height === 4500004) return true;
      if (!c.syncing) runSync(c);
      return false;
    }, undefined, { timeout: 90000 });
  }
  console.log("Both wallets synced the test chain");
  for (const d of [a, b]) await waitForWallet(d.page, async () =>
    !!(await import("/app-taddress.js")).groupTaddress().keys, undefined, { timeout: 60000 });
  await a.page.evaluate(async () => {
    const { keys } = (await import("/app-taddress.js")).groupTaddress();
    await (await import("/app-sweep.js")).proposeSweep(keys, async () => ({
      utxos: [{txid:"ab".repeat(32), index:0, height:4500000, value:1000000}]
    }));
  });
  console.log("Shielding proposal published");
  async function action(d, text) {
    await waitForWallet(d.page, async name => {
      const { keys } = (await import("/app-taddress.js")).groupTaddress();
      const part = (await import("/app-sweep.js")).sweepPart(keys, null, null);
      const buttons = part?.querySelectorAll("button") || [];
      const button = [...buttons].find(el => el.textContent === name);
      if (!button) return false;
      button.click(); return true;
    }, text, { timeout: 120000 });
  }
  await action(a, "Approve as device 1");
  await waitForWallet(b.page, async () => {
    const { keys } = (await import("/app-taddress.js")).groupTaddress();
    return (await import("/app-sweep.js")).sweepPart(keys, null, null)?.textContent
      .includes("1 of 2 devices approved");
  });
  await a.context.setOffline(true);
  await action(b, "Approve as device 2");
  await a.context.setOffline(false); await resume(a);
  console.log("Second approval submitted");
  await action(b, "Send the move");
  await waitForWallet(b.page, () => {
    if (document.querySelector(".connection-picker[open]")) return true;
    const error = document.querySelector("#banner.bad:not([hidden]) #banner-text")?.textContent;
    if (error) {
      const worker = /worker failed/i.test(error);
      throw new Error(worker ? "Proof worker failed" : "Wallet refused the synthetic transfer");
    }
    return false;
  }, undefined, { timeout: 180000 });
  assert.equal(chain.sends, 1);
  console.log("Test node accepted signed transaction and dropped its reply");
  await resume(b);
  await action(a, "Send the move");
  for (const d of [a, b]) {
    await waitForWallet(d.page, async () => {
      const { keys } = (await import("/app-taddress.js")).groupTaddress();
      return (await import("/app-sweep.js")).sweepPart(keys, null, null)?.textContent
        .includes("It was sent to the network");
    }, undefined, { timeout: 180000 });
  }
  assert.equal(chain.sends, 1);
  console.log("Two-device test-chain transfer: approvals, proof and lost-reply recovery passed");
}
