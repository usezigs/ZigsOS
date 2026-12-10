import assert from "node:assert/strict";
import { test } from "node:test";
import {
  advanceLedgerTestCounter,
  readLedgerAppInfo,
  readLedgerTestCounter,
  runLedgerFixedVectors,
} from "../hardware/ledger-app.js";

const appInfo = Uint8Array.of(0x5a, 0x49, 0x47, 0x53, 1, 1, 0, 2, 0, 1, 0, 0, 0x90, 0);
const transport = (instruction, response, timeout) => ({
  async exchange(request, timeoutMs) {
    assert.deepEqual(request, Uint8Array.of(0xe7, instruction, 0, 0, 0));
    assert.equal(timeoutMs, timeout);
    return response;
  },
});

test("decodes the app info response without inferring identity or signing support", async () => {
  const result = await readLedgerAppInfo(transport(1, appInfo));
  assert.deepEqual(result, {
    protocolMajor: 1,
    protocolMinor: 1,
    appVersion: "0.2.0",
    deviceClass: 1,
    capabilities: 0,
  });
  assert.equal(Object.isFrozen(result), true);
});

test("reports the wrong application or unsupported app protocol", async () => {
  await assert.rejects(readLedgerAppInfo(transport(1, Uint8Array.of(0x6d, 0))), {
    code: "wrong-app",
  });
  const alternate = appInfo.slice();
  alternate[4] = 2;
  await assert.rejects(readLedgerAppInfo(transport(1, alternate)), {
    code: "unsupported-app-version",
  });
});

test("the fixed-vector command accepts no host payload and verifies response shape", async () => {
  assert.deepEqual(await runLedgerFixedVectors(transport(
    2, Uint8Array.of(1, 0, 1, 1, 0x90, 0), 60_000,
  )), {
    pallas: true, ed25519: false, entropySource: true, solanaAddress: true,
  });
  await assert.rejects(runLedgerFixedVectors(transport(
    2, Uint8Array.of(2, 1, 1, 1, 0x90, 0), 60_000,
  )), { code: "invalid-response" });
});

test("test counter read and write have different commands and never retry rejection", async () => {
  const prior = Uint8Array.of(0, 0, 0, 0, 0, 0, 0, 42, 0x90, 0);
  assert.equal(await readLedgerTestCounter(transport(3, prior)), 42n);
  await assert.rejects(advanceLedgerTestCounter(transport(
    4, Uint8Array.of(0x69, 0x85), 60_000,
  )), { code: "device-rejected" });
});
