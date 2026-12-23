import assert from "node:assert/strict";
import { publicSolanaRequestUri } from "../private-solana-request.js";
import { DEVNET_USDC_MINT, MAINNET_USDC_MINT } from "../solana-asset-mints.js";

const address = "2".repeat(44);
const request = (asset, amount, network) => publicSolanaRequestUri(asset, address, amount, network);
const main = "Solana Mainnet", dev = "Solana Devnet";
for (const amount of ["1", "0.000000001", "1.5"]) {
  assert.equal(request("sol", amount, dev), "");
  assert.equal(request("sol", amount, main), `solana:${address}?amount=${amount}`);
}
assert.notEqual(DEVNET_USDC_MINT, MAINNET_USDC_MINT);
for (const [network, mint] of [[main, MAINNET_USDC_MINT], [dev, DEVNET_USDC_MINT]]) {
  assert.equal(request("usdc", "0.000001", network),
    `solana:${address}?amount=0.000001&spl-token=${mint}`);
  assert.equal(request("usdc", "0.0000001", network), "");
  assert.equal(request("usdc", "1&spl-token=other", network), "");
}
for (const network of [undefined, "", "Mainnet", "Solana Devnet "]) {
  for (const asset of ["sol", "usdc"]) assert.equal(request(asset, "1", network), "");
}
console.log("Public Solana request network checks passed");
