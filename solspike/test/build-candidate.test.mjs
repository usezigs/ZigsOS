// ZOLANA_REPO=<v0.10 checkout> node solspike/test/build-candidate.test.mjs
import assert from "node:assert/strict";
import { readFileSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { buildBundle, buildCandidate, CANDIDATE_PIN } from "../build.mjs";

const outputs = [];
try {
  const first = await buildCandidate();
  outputs.push(first.out);
  const second = await buildCandidate();
  outputs.push(second.out);
  assert.notEqual(first.out, second.out);
  assert.equal(first.commit, CANDIDATE_PIN);
  assert.equal(first.hash, second.hash);
  assert.deepEqual(readdirSync(first.out).sort(), ["SHA256SUMS", "zolana.bundle.js"]);
  const sums = readFileSync(join(first.out, "SHA256SUMS"), "utf8");
  assert.equal(sums, `${first.hash}  zolana.bundle.js\n`);
  const inputs = Object.keys(first.metafile.inputs);
  assert.ok(!inputs.some((path) => path.includes("@lightprotocol/hasher.rs")));
  const sdk = await import(pathToFileURL(join(first.out, "zolana.bundle.js")).href);
  for (const name of ["createSprClient", "initializePoseidon", "transactInstruction",
    "depositInstruction", "ownerSignerAddresses", "decodeTreeFees"]) {
    assert.equal(typeof sdk[name], "function", name);
  }
  await sdk.initializePoseidon();
  await assert.rejects(buildBundle({ out: first.out }), /SDK source tree/);
  console.log("v0.10 candidate build tests passed");
} finally {
  for (const out of outputs) rmSync(out, { recursive: true, force: true });
}
