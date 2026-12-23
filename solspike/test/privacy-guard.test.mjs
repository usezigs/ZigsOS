// Run from the repository root with node solspike/test/privacy-guard.test.mjs.
// Exercise real worker routing offline, including a simulated local attestation failure.
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
import test from "node:test";

const root = pathToFileURL(resolve(".") + "/");
const web = new URL("web/", root);
const worker = new URL("sol/worker.js", web).href;

test("proof requests stay on device across retries and rejected TEE modes", async (t) => {
  const hooks = registerHooks({
    resolve(name, context, next) {
      if (name.startsWith("/sol/") || name === "/solana-asset-mints.js") {
        return { url: new URL(name.slice(1), web).href, shortCircuit: true };
      }
      return next(name, context);
    },
    load(url, context, next) {
      const result = next(url, context);
      if (url !== worker) return result;
      // Expose the private SDK transport in this test process only.
      return { ...result, source: result.source + "\nexport { sdkFetch };\n" };
    },
  });
  const previous = Object.getOwnPropertyDescriptor(globalThis, "self");
  t.after(() => {
    hooks.deregister();
    if (previous) Object.defineProperty(globalThis, "self", previous);
    else delete globalThis.self;
  });
  let mode = "local";
  const gates = [];
  globalThis.self = {
    postMessage({ gate }) {
      gates.push(mode);
      self.onmessage({ data: { gate, mode } });
    },
  };
  const network = t.mock.method(globalThis, "fetch", async () => new Response("{}"));
  const { sdkFetch, guardedFetch } = await import(worker);
  const origin = "https://rpc.example.invalid";
  const proverOrigin = "http://127.0.0.1:3001";
  const local = t.mock.fn(async () => { throw new Error("MissingAttestation"); });
  const state = { trace: {}, proverOrigin, prover: { createFetch: () => local } };
  state.guarded = guardedFetch(origin, state);
  const send = sdkFetch(state);
  const post = { method: "POST", body: '{"fixture":true}' };
  const loopback = proverOrigin + "/prove/transfer_confidential_1_2";
  await assert.rejects(send(new Request(loopback, post)), /MissingAttestation/);
  for (mode of ["tee", "hosted"]) {
    await assert.rejects(send(loopback, post));
  }
  assert.deepEqual(gates, ["local", "tee", "hosted"]);
  assert.equal(local.mock.callCount(), 1);
  for (const route of [
    "/prove", "/prove/merge", "/v2/prove/transfer", "/prover",
    "/PrOvE", "/%70rove", "/v2%2FPROVE", "/v2%5Cprove", "/%2570rove", "/%zz",
  ]) {
    const url = origin + "/v1/spr" + route;
    const binary = { method: "POST", body: new Uint8Array([0, 255]), redirect: "follow" };
    await assert.rejects(send(url, binary), /hosted proof/);
    await assert.rejects(send(new Request(url, binary)), /hosted proof/);
  }
  assert.equal(network.mock.callCount(), 0);
  // A normal indexer request still works and cannot follow a redirect to a prover.
  await send(origin + "/v1/spr", { ...post, redirect: "follow" });
  assert.equal(network.mock.callCount(), 1);
  assert.equal(network.mock.calls[0].arguments[1].redirect, "error");
  await send(origin + "/v1/spr/index%65r?cursor=%2Fprove");
  assert.equal(network.mock.callCount(), 2);
});
