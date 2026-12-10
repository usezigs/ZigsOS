import assert from "node:assert/strict";
import { test } from "node:test";
import {
  advanceLedgerTestCounter,
  beginLedgerTestPairing,
  readLedgerAppInfo,
  readLedgerTestCounter,
  runLedgerFixedVectors,
  runLedgerFrostProbe,
} from "../hardware/ledger-app.js";

const appInfo = Uint8Array.of(0x5a, 0x49, 0x47, 0x53, 1, 2, 0, 3, 0, 1, 0, 0, 0x90, 0);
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
    protocolMinor: 2,
    appVersion: "0.3.0",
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

test("multisig probe accepts no host payload and returns neither keys nor signatures", async () => {
  assert.deepEqual(await runLedgerFrostProbe(transport(
    5, Uint8Array.of(1, 0, 0x90, 0), 90_000,
  )), { zcash: true, solana: false });
  await assert.rejects(runLedgerFrostProbe(transport(
    5, Uint8Array.of(1, 1, 0, 0x90, 0), 90_000,
  )), { code: "invalid-response" });
});

test("test counter read and write have different commands and never retry rejection", async () => {
  const prior = Uint8Array.of(0, 0, 0, 0, 0, 0, 0, 42, 0x90, 0);
  assert.equal(await readLedgerTestCounter(transport(3, prior)), 42n);
  await assert.rejects(advanceLedgerTestCounter(transport(
    4, Uint8Array.of(0x69, 0x85), 60_000,
  )), { code: "device-rejected" });
});

async function pairingTransport({ altered = false } = {}) {
  const identity = await crypto.subtle.generateKey("Ed25519", true, ["sign", "verify"]);
  const raw = new Uint8Array(await crypto.subtle.exportKey("raw", identity.publicKey));
  const keys = new Uint8Array(96);
  keys.set(raw);
  keys.fill(2, 32, 64);
  keys.fill(3, 64);
  const domain = new TextEncoder().encode("Zigs_HardwarePair_v1\0");
  let transcript;
  let closed = false;
  return {
    get closed() { return closed; },
    async close() { closed = true; },
    async exchange(request) {
      assert.equal(request[0], 0xe7);
      assert.equal(request[4], request.length - 5);
      if (request[1] === 0x10) {
        const payload = request.subarray(5);
        assert.equal(payload.length, 46);
        assert.deepEqual(payload.slice(0, 3), Uint8Array.of(1, 2, 3));
        assert.equal(payload[13], 3);
        transcript = Uint8Array.of(...domain, ...payload, ...keys);
        return Uint8Array.of(...keys, 0x90, 0);
      }
      assert.equal(request[1], 0x11);
      const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", transcript));
      assert.deepEqual(request.slice(5), digest);
      if (altered) transcript[domain.length + 14] ^= 1;
      const signature = new Uint8Array(
        await crypto.subtle.sign("Ed25519", identity.privateKey, transcript),
      );
      return Uint8Array.of(...signature, 0x90, 0);
    },
  };
}

test("pairing proves a fresh device identity and independent chain peer keys", async () => {
  const transport = await pairingTransport();
  const candidate = await beginLedgerTestPairing(transport, "42".repeat(10), 3);
  assert.match(candidate.code, /^([0-9A-F]{4} ){7}[0-9A-F]{4}$/);
  const verified = await candidate.confirm();
  assert.equal(verified.identity.length, 64);
  assert.equal(verified.zcashBox, "02".repeat(32));
  assert.equal(verified.solanaBox, "03".repeat(32));
  await assert.rejects(candidate.confirm(), { code: "pairing-restart" });
});

test("a proof for a different challenge closes the connection", async () => {
  const transport = await pairingTransport({ altered: true });
  const candidate = await beginLedgerTestPairing(transport, "42".repeat(10), 3);
  await assert.rejects(candidate.confirm(), { code: "pairing-proof-failed" });
  assert.equal(transport.closed, true);
});
