import assert from "node:assert/strict";
import test from "node:test";
import { attestationRefusal } from "../../web/sol/spr-attestation.js";

const pool = "ring1GaLCuJnkUMVkX2JeZLTTX17wKsV4fZmPVzXANW";
const errOf = (Custom) => JSON.stringify({ InstructionError: [1, { Custom }] });
const invalid = `Program ${pool} failed: custom program error: 0x1bb2`;
const missing = `Program ${pool} failed: custom program error: 0x1bb3`;

test("pool failure identifies invalid and missing proof signatures separately", () => {
  const logs = [invalid, "Program outer failed: custom program error: 0x1bb2"];
  assert.match(attestationRefusal({ err: errOf(7090), logs }), /rejected.*7090/);
  const run = { err: errOf(7091), logs: [missing] };
  assert.match(attestationRefusal(run), /requires.*7091/);
});

test("other programs, spoofed log messages and incomplete evidence stay generic", () => {
  for (const logs of [undefined, [], [missing], [invalid.replace(pool, "other")],
    ["Program log: " + invalid], invalid]) {
    assert.equal(attestationRefusal({ err: errOf(7090), logs }), null);
  }
});

test("unrelated and malformed simulation errors stay generic", () => {
  for (const err of [null, "7090", "bad JSON", errOf("7090"), errOf(7008),
    '{"InstructionError":[7090,{"Custom":7090}]}', '{"Custom":7090}']) {
    assert.equal(attestationRefusal({ err, logs: [invalid] }), null);
  }
});
