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
export class WalletTestChain {
  tip = 4500000;
  sends = 0;
  response(url, body, network = "test") {
    assert.equal(new URL(url).origin, services[network]);
    const payload = body.slice(5);
    if (url.endsWith("/GetLatestBlock")) return grpc([uint(1, this.tip)]);
    if (url.endsWith("/GetTreeState")) {
      const h = takeVar(payload, { pos: 1 });
      return grpc([[...bytes(1, Buffer.from(network)), ...uint(2, h),
        ...bytes(3, Buffer.from(hash(h).reverse().toString("hex")))]]);
    }
    if (url.endsWith("/GetBlockRange")) {
      const pos = { pos: 1 }, len = takeVar(payload, pos), endOfStart = pos.pos + len;
      pos.pos++; const start = takeVar(payload, pos);
      pos.pos = endOfStart + 1; takeVar(payload, pos); pos.pos++; const end = takeVar(payload, pos);
      assert.ok(end - start < 10);
      return grpc(Array.from({ length: end - start + 1 }, (_, i) => {
        const h = start + i;
        return [...uint(2,h), ...bytes(3,hash(h)), ...bytes(4,hash(h-1)),
          ...uint(5,1792000000), ...bytes(8,[...uint(1,0), ...uint(2,0), ...uint(3,0)])];
      }));
    }
    if (url.endsWith("/SendTransaction")) {
      assert.equal(++this.sends, 1);
      const pos = {pos:1}, length = takeVar(payload,pos);
      this.raw = payload.slice(pos.pos,pos.pos+length);
      assert.ok(this.raw.length > 1000);
      throw new Error("Fixture accepted transaction then lost response");
    }
    if (url.endsWith("/GetTransaction") && this.raw) return grpc([bytes(1,this.raw)]);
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
