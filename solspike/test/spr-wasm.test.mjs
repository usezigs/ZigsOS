// Exercise the actual browser checker with synthetic attestation bytes.
// This tests transaction encoding and authorization, never signature validity.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { initSync, compile_message, check_message } from "../../web/sol/wasm/sol_wasm.js";
import { getCompiledTransactionMessageDecoder } from "../../web/sol/zolana.bundle.js";
import { parseTransact } from "../../web/sol/prepare.js";

const read = (path) => readFileSync(new URL("../../" + path, import.meta.url));
initSync({ module: read("web/sol/wasm/sol_wasm_bg.wasm") });
const decoder = getCompiledTransactionMessageDecoder();
const poolData = (msg) => decoder.decode(msg).instructionPayloads
  .find((ix) => ix.instructionData[0] === 16).instructionData;
const fixtures = ["migration", "transfer", "withdrawal", "ts-transfer-sol",
  "ts-withdraw-with-dummy"];
for (const name of fixtures) {
  const [msg, intent, pins, snapshot] = ["msg", "intent", "pins", "snapshot"]
    .map((ext) => read(`wasm-sol/vectors/smoke/${name}.${ext}`));
  const check = (wire) => check_message(wire, intent, pins, snapshot, 1_799_996_400n);
  const legacy = poolData(msg);
  const compile = (data) => compile_message(intent, pins, data);
  const suffix = [0, ...new Uint8Array(64).fill(4), 1];
  const withTail = (tail) => Uint8Array.from([...legacy, ...tail]);
  const data = withTail(suffix);
  const wire = compile(data);
  assert.deepEqual(Uint8Array.from(poolData(wire)), data);
  assert.equal(wire.length, compile(legacy).length + 66);
  assert.equal(check(wire), check(msg), name);
  if (name === "migration") assert.match(check(wire), /^accepted/);
  for (const tail of [suffix.slice(1), [1, ...suffix.slice(1)], [...suffix.slice(0, -1), 2],
    [...suffix, 0], [...suffix, ...suffix]]) {
    assert.throws(() => parseTransact(withTail(tail)));
    assert.throws(() => compile(withTail(tail)), /transact data/);
  }
  console.log("ok browser checker attestation round trip", name);
}
