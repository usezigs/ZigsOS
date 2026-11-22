// Bounded, deterministic hostile-message checks against the shipped Solana WASM.
// Uses repository vectors only. No RPC, transaction broadcast, or wallet storage.
// Run with Node 26: node audit-tests/solana-message-mutations.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as W from '../web/sol/wasm/sol_wasm.js';

W.initSync({ module: readFileSync(new URL('../web/sol/wasm/sol_wasm_bg.wasm', import.meta.url)) });
const vectors = new URL('../wasm-sol/vectors/plain/', import.meta.url);
const seed = 0x5ec017;
let state = seed, controls = 0, rejected = 0;
const random = () => {
  state ^= state << 13;
  state ^= state >>> 17;
  state ^= state << 5;
  return state >>> 0;
};
const shapes = ['s1-create-nonce', 's2-send-sol', 's3-send-usdc', 's4-enable-usdc', 's5-cancel'];
const accepted = (text) => text.startsWith('accepted\n');
for (const cluster of ['devnet', 'mainnet']) for (const shape of shapes) {
  const name = `${cluster}-${shape}`;
  const read = (ext) => readFileSync(new URL(`${name}.${ext}`, vectors));
  const [message, intent, pins, chain] = ['msg', 'intent', 'pins', 'chain'].map(read);
  assert.equal(W.plain_check_message(message, intent, pins, chain), read('answer').toString());
  assert.ok(accepted(read('answer').toString()), `positive control: ${name}`);
  controls++;
  const refuse = (changed, label, changedChain = chain) => {
    let answer;
    try { answer = W.plain_check_message(changed, intent, pins, changedChain); }
    catch (error) {
      // Traps indicate a parser failure, not an acceptable validation refusal.
      assert.ok(!(error instanceof WebAssembly.RuntimeError), `WASM trap: ${name} ${label}`);
      assert.ok(error instanceof Error, `unexpected throw: ${name} ${label}`);
      rejected++;
      return;
    }
    assert.ok(!accepted(answer), `unexpected approval: ${name} ${label}`);
    rejected++;
  };
  // Every bit of the transaction must be bound to the reviewed intent and pins.
  for (let at = 0; at < message.length; at++) for (let bit = 0; bit < 8; bit++) {
    const changed = Buffer.from(message);
    changed[at] ^= 1 << bit;
    refuse(changed, `bit ${at}:${bit}`);
  }
  for (let length = 0; length < message.length; length++) {
    refuse(message.subarray(0, length), `truncated ${length}`);
  }
  for (const suffix of [Buffer.from([0]), Buffer.from([255]), message]) {
    refuse(Buffer.concat([message, suffix]), 'trailing bytes');
  }
  // Reproducible combinations of changed account, amount and instruction bytes.
  for (let run = 0; run < 128; run++) {
    const changed = Buffer.from(message);
    for (let n = 1 + random() % 8; n > 0; n--) changed[random() % changed.length] ^= 1 + random() % 255;
    if (changed.equals(message)) { run--; continue; }
    refuse(changed, `seeded mutation ${run}`);
  }
  for (let at = 0; at < 32; at++) {
    const changedChain = Buffer.from(chain);
    changedChain[at] ^= 1;
    refuse(message, `genesis byte ${at}`, changedChain);
  }
}
console.log(JSON.stringify({ test: 'solana-message-mutations', seed: `0x${seed.toString(16)}`,
  positiveControls: controls, rejectedMutations: rejected, networkRequests: 0 }));
