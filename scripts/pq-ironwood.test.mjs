// Exercise the shipped wallet engine offline. Read only the repository's synthetic fixtures.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import * as engine from "../web/pkg/zigs_engine.js";

const read = path => readFileSync(new URL("../" + path, import.meta.url));
engine.initSync({ module: read("web/pkg/zigs_engine_bg.wasm") });
const { vectors } = JSON.parse(read("wasm/test-vectors/zip2005_use_qsk.json"));
const transactions = JSON.parse(read("wasm/src/testdata/sighash-vectors.json"));

// The shared vectors specify a public group key, not individual verifying shares.
// This envelope tests only viewing key derivation; it cannot authorize a spend.
function publicPackage(ak) {
  return JSON.stringify({
    header: { ciphersuite: "FROST(Pallas, BLAKE2b-512)", version: 0 },
    verifying_key: ak,
    verifying_shares: {},
  });
}

test("the distributed WASM matches all eight shared ZIP 2005 viewing-key fixtures", () => {
  assert.equal(vectors.length, 8);
  for (const v of vectors) {
    const pk = publicPackage(v.ak);
    for (const network of ["mainnet", "testnet"]) {
      const doc = engine.walletCreateV2(pk, network, v.sk);
      const wallet = JSON.parse(doc);
      assert.equal(wallet.version, 2);
      assert.equal(wallet.network, network);
      assert.ok(wallet.orchard_fvk === v.fvk && wallet.group_verifying_key === v.ak);
      if (network === "testnet") assert.ok(wallet.ufvk === v.ufvk_testnet);
      for (const secret of [v.sk, v.qsk, v.qk]) {
        assert.ok(typeof secret === "string" && !doc.includes(secret));
      }
      assert.equal(JSON.parse(engine.walletVerifyV2(doc, pk, v.sk)).ok, true);
      const changed = patch => JSON.stringify({ ...wallet, ...patch });
      for (const patch of [
        { version: 1 },
        { address: wallet.address + "x" },
        { network: network === "mainnet" ? "testnet" : "mainnet" },
      ]) {
        assert.throws(() => engine.walletVerifyV2(changed(patch), pk, v.sk));
      }
      const other = vectors.find(item => item.sk !== v.sk);
      assert.throws(() => engine.walletVerifyV2(doc, pk, other.sk));
    }
  }
});

test("Ironwood V6 and legacy Orchard V5 transaction reviews match native fixtures", () => {
  assert.deepEqual(transactions.map(v => v.tx_version).sort(), ["V5", "V6", "V6", "V6"]);
  for (const vector of transactions) {
    const review = JSON.parse(engine.inspect(vector.pczt, vector.fvk));
    for (const field of ["tx_version", "expiry_height", "txid", "sighash"]) {
      assert.ok(vector[field] != null && review[field] === vector[field], field);
    }
    const other = transactions.find(item => item.fvk !== vector.fvk);
    assert.throws(() => engine.inspect(vector.pczt, other.fvk));
  }
});
