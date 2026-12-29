// Run each existing offline suite against a fresh candidate without replacing shipped assets.
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { spawnSync } from "node:child_process";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { buildCandidate } from "../build.mjs";

const suites = ["prepare", "transfer", "usdc-reprove-proof", "usdc-withdraw-proof"];
const [suite, bundle] = process.argv.slice(2);
if (suite) {
  if (!suites.includes(suite)) throw new Error("Unknown candidate test");
  const shipped = new URL("../../web/sol/zolana.bundle.js", import.meta.url).href;
  let loaded = false;
  registerHooks({
    resolve(name, context, next) {
      const result = next(name, context);
      if (result.url !== shipped) return result;
      loaded = true;
      return { url: pathToFileURL(bundle).href, shortCircuit: true };
    },
  });
  globalThis.fetch = async () => { throw new Error("Offline SDK test"); };
  const tests = await import(`./${suite}.test.mjs`);
  if (suite === "usdc-reprove-proof") {
    // Serialization only. The synthetic bytes are never signed or submitted.
    const sdk = await import(shipped);
    const { parseTransact } = await import("../../web/sol/prepare.js");
    const { instructionArgs, data } = await tests.fixture();
    const signature = new Uint8Array(65).fill(4);
    signature[64] = 1;
    const attestation = { kind: "secp256k1", signature };
    const encoded = await sdk.transactInstruction({
      ...instructionArgs, data: { ...instructionArgs.data, attestation },
    });
    assert.deepEqual(encoded.data, Uint8Array.from([...data, 0, ...signature]));
    const { attestation: parsed, ...body } = parseTransact(encoded.data);
    assert.deepEqual(parsed, attestation);
    assert.deepEqual(body, parseTransact(data));
    console.log("Confirmed SDK attestation layout and unchanged approval fields");
  }
  if (!loaded) throw new Error("Candidate SDK was never imported");
} else {
  const { out } = await buildCandidate();
  try {
    for (const name of suites) {
      const result = spawnSync(process.execPath, [
        fileURLToPath(import.meta.url), name, join(out, "zolana.bundle.js"),
      ], {
        stdio: "inherit",
        env: { ...process.env, ZIGS_X402_MODULE_DIR: join(process.env.ZOLANA_REPO, "sdk-libs/ts") },
      });
      report(name, result.status);
    }
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
}

function report(name, status) {
  if (status === 0) return;
  console.error(`Failed candidate suite: ${name}`);
  process.exitCode = 1;
}
