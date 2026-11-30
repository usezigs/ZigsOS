import assert from "node:assert/strict";
import { keyOfBase58 } from "../sol/docs.js";
import {
  ZERO_KEY,
  decodeIntent,
  intentHex,
  usdcAtomicOf,
} from "../sol/intent.js";
import { checkSendPayment } from "../sol/propose.js";
import { selectInputs, spendableSum } from "../sol/transfer.js";
import { checkCommand } from "../sol/guard.js";
import { mintKey } from "../sol/spend.js";
import { usdcMintForCluster } from "../solana-asset-mints.js";

const SOL_MINT = "11111111111111111111111111111111";
const USDC_DEVNET = usdcMintForCluster("devnet");
const USDC_MAINNET = usdcMintForCluster("mainnet");
const USDC_DEVNET_HEX = keyOfBase58(USDC_DEVNET);
const USDC_MAINNET_HEX = keyOfBase58(USDC_MAINNET);
const SHIELDED = "aa".repeat(99);
const PUBKEY_BASE58 = "11111111111111111111111111111111";
const TREE = "Tree111111111111111111111111111111111111111";

// 1. Exact 6-decimal USDC parsing
assert.equal(usdcAtomicOf("1"), 1_000_000n);
assert.equal(usdcAtomicOf("12.50"), 12_500_000n);
assert.equal(usdcAtomicOf("0.000001"), 1n);
assert.equal(usdcAtomicOf("0"), null);
assert.equal(usdcAtomicOf("0.0000001"), null);
assert.equal(usdcAtomicOf("-1"), null);
assert.equal(usdcAtomicOf("abc"), null);

// 2. Private USDC intent encoding & decoding preserves mint while SOL stays ZERO_KEY
const solIntentHex = intentHex("approve", {
  expiry: 4_000_000_000n,
  inputs: 1,
  outputs: 2,
  payee: SHIELDED,
  amount: 500_000n,
});
const solDecoded = decodeIntent(solIntentHex);
assert.equal(solDecoded.kind, "approve");
assert.equal(solDecoded.mint, ZERO_KEY);
assert.equal(solDecoded.amount, 500_000n);

const usdcIntentHex = intentHex("approve", {
  expiry: 4_000_000_000n,
  inputs: 1,
  outputs: 2,
  payee: SHIELDED,
  mint: USDC_MAINNET_HEX,
  amount: 12_500_000n,
});
const usdcDecoded = decodeIntent(usdcIntentHex);
assert.equal(usdcDecoded.kind, "approve");
assert.equal(usdcDecoded.mint, USDC_MAINNET_HEX);
assert.equal(usdcDecoded.amount, 12_500_000n);

const proposeUsdcHex = intentHex("propose", {
  expiry: 4_000_000_000n,
  inputs: 1,
  outputs: 2,
  payee: SHIELDED,
  mint: USDC_DEVNET_HEX,
  amount: 2_000_000n,
  commitment: "bb".repeat(32),
  blockhash: "cc".repeat(32),
});
assert.equal(proposeUsdcHex.slice(0, 2), "06");
assert.ok(proposeUsdcHex.includes(USDC_DEVNET_HEX));

// 3. checkSendPayment enforces shielded address and exact USDC mint per cluster
const devnetCtx = { wallet: { cluster: "devnet" } };
const mainnetCtx = { wallet: { cluster: "mainnet" } };

const checkedDev = checkSendPayment(devnetCtx, {
  asset: "usdc",
  recipient: "solana-devnet:" + SHIELDED,
  amount: "5.25",
});
assert.deepEqual(checkedDev, {
  kind: "pay",
  payee: SHIELDED,
  amount: 5_250_000n,
  mint: USDC_DEVNET_HEX,
});

const checkedMain = checkSendPayment(mainnetCtx, {
  asset: "usdc",
  recipient: "solana-mainnet:" + SHIELDED,
  amount: "100.000001",
});
assert.deepEqual(checkedMain, {
  kind: "pay",
  payee: SHIELDED,
  amount: 100_000_001n,
  mint: USDC_MAINNET_HEX,
});

assert.throws(
  () => checkSendPayment(mainnetCtx, {
    asset: "usdc",
    recipient: PUBKEY_BASE58,
    amount: "5",
  }),
  /shielded Solana address/,
  "private USDC refuses public Solana recipients",
);

assert.throws(
  () => checkSendPayment(mainnetCtx, {
    asset: "usdc",
    recipient: "solana-devnet:" + SHIELDED,
    amount: "5",
  }),
  /Devnet/,
  "cross-network shielded recipient is refused",
);

// 4. Input selection strictly isolates SOL and USDC UTXOs
const sdk = { SOL_MINT };
const makeNote = (asset, amount, byte) => ({
  spent: false,
  utxo: { asset, amount, data: { isEmpty: () => true } },
  outputContext: { tree: TREE, hash: new Uint8Array(32).fill(byte) },
});
const wallet = {
  utxos: () => [
    makeNote(SOL_MINT, 9_000_000_000n, 1),
    makeNote(USDC_MAINNET, 4_000_000n, 2),
    makeNote(USDC_MAINNET, 7_000_000n, 3),
  ],
};

assert.equal(spendableSum(sdk, wallet, TREE), 9_000_000_000n);
assert.equal(spendableSum(sdk, wallet, TREE, USDC_MAINNET), 11_000_000n);

const pickedUsdc = selectInputs(sdk, wallet, TREE, 5_000_000n, { asset: USDC_MAINNET });
assert.equal(pickedUsdc.length, 1);
assert.equal(pickedUsdc[0].utxo.asset, USDC_MAINNET);
assert.equal(pickedUsdc[0].utxo.amount, 7_000_000n);

assert.throws(
  () => selectInputs(sdk, wallet, TREE, 20_000_000n, { asset: USDC_MAINNET }),
  /synced balance does not cover/,
  "USDC spend never borrows SOL UTXOs",
);

// 5. Worker command guard accepts optional mint on prepare and reprove
assert.doesNotThrow(() => checkCommand("prepare", {
  kind: "pay",
  recipient: SHIELDED,
  amount: "5000000",
  expiry: "4000000000",
  payer: PUBKEY_BASE58,
  avoid: [],
  mint: USDC_MAINNET_HEX,
}));
assert.doesNotThrow(() => checkCommand("reprove", {
  recipient: SHIELDED,
  withdraw: "0",
  payer: PUBKEY_BASE58,
  plan: "00",
  inputIds: ["aa".repeat(32)],
  transact: "00",
  commitment: "bb".repeat(32),
  mint: USDC_MAINNET_HEX,
}));
assert.throws(() => checkCommand("prepare", {
  kind: "pay",
  recipient: SHIELDED,
  amount: "5000000",
  expiry: "4000000000",
  payer: PUBKEY_BASE58,
  avoid: [],
  mint: "not-hex",
}));

// 6. Approving device spend snapshot accepts SOL and canonical USDC mints only
assert.equal(mintKey(SOL_MINT), ZERO_KEY);
assert.equal(mintKey(ZERO_KEY), ZERO_KEY);
assert.equal(mintKey(USDC_MAINNET), USDC_MAINNET_HEX);
assert.equal(mintKey(USDC_MAINNET_HEX), USDC_MAINNET_HEX);
assert.equal(mintKey(USDC_DEVNET), USDC_DEVNET_HEX);
assert.equal(mintKey(USDC_DEVNET_HEX), USDC_DEVNET_HEX);
assert.throws(() => mintKey("ff".repeat(32)), /Only SOL or canonical USDC/);

console.log("sol-private-usdc: all checks pass");
