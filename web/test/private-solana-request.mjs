import assert from "node:assert/strict";
import {
  privateSolanaRequestInput, privateSolanaRequestUri, readPrivateSolanaRequest,
} from "../private-solana-request.js";

// Same disposable address and amounts as the native codec check.
const receiver = "0231a9c34826" + "43".repeat(90) + "f074ac";
const main = "solana-mainnet:" + receiver;
const usdc = privateSolanaRequestUri("usdc", main, "89.125007");
assert.equal(usdc, "solana:" + main + "?amount=89.125007&asset=USDC");
assert.equal(privateSolanaRequestUri("sol", main, "0.001234567"),
  "solana:" + main + "?amount=0.001234567&asset=SOL");
assert.deepEqual(privateSolanaRequestInput(readPrivateSolanaRequest(usdc), "sol"),
  { recipient: main, amount: "89.125007", asset: "usdc" });
assert.equal(privateSolanaRequestUri("sol", receiver, "0.01"),
  "solana:solana-devnet:" + receiver + "?amount=0.01&asset=SOL");

const legacy = readPrivateSolanaRequest("solana:" + receiver + "?amount=0.000000001");
assert.equal(legacy.cluster, "devnet");
assert.equal(privateSolanaRequestInput(legacy, null), null);
assert.equal(privateSolanaRequestInput(legacy, "usdc"), null);
assert.equal(privateSolanaRequestInput(legacy, "sol").amount, "0.000000001");

for (const query of ["amount=1&amount=2", "amount=1&asset=SOL&asset=USDC", "amount=1&asset=BTC",
  "amount=1e2", "amount=0.0000000", "amount=1&reference=123", "amount=1&asset=SOL#extra"]) {
  assert.ok(readPrivateSolanaRequest("solana:" + main + "?" + query).error);
}
assert.equal(privateSolanaRequestUri("usdc", main, "0.0000001"), "");
console.log("Private Solana payment request codec passed");
