// Optional offline SDK contract test. Import only the reviewed SDK installation
// provided in ZIGS_X402_MODULE_DIR. No wallet, sponsor or network is used.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { getLasoUnsignedCardQuote, LASO_CARD_PRODUCT, LASO_SOLANA_NETWORK, LASO_SOLANA_USDC }
  from "../../cf/src/laso-card-quotes.js";
import { nearBase58 } from "../../web/near-quote-signature.js";
import { createLocalCardAccounts } from "../../web/card-account.js";
import { aesKey } from "../../web/vault.js";
import * as engine from "../../web/pkg/zigs_engine.js";

const modules = process.env.ZIGS_X402_MODULE_DIR;
assert.ok(modules, "Set ZIGS_X402_MODULE_DIR to the isolated SDK project directory.");
const require = createRequire(resolve(modules, "package.json"));
const RPC = "http://127.0.0.1:9/";
const SOLANA_TOKEN_PROGRAM = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const blockhash = nearBase58(new Uint8Array(32).fill(42));
const rpcCalls = [];
const realFetch = globalThis.fetch;

globalThis.fetch = async (input, init) => {
  const http = new Request(input, init);
  assert.equal(http.url, RPC, "The SDK can only reach the synthetic RPC.");
  const request = await http.json();
  rpcCalls.push(request.method);
  let value;
  if (request.method === "getAccountInfo") {
    assert.equal(request.params[0], LASO_SOLANA_USDC);
    const bytes = Buffer.alloc(82);
    bytes[44] = 6;
    bytes[45] = 1;
    value = { data: [bytes.toString("base64"), "base64"], executable: false,
      lamports: 1, owner: SOLANA_TOKEN_PROGRAM, rentEpoch: 0, space: 82 };
  } else if (request.method === "getLatestBlockhash") {
    value = { blockhash, lastValidBlockHeight: 10 };
  } else {
    assert.fail("Only mint metadata and a recent blockhash are available in the fixture.");
  }
  return Response.json({ jsonrpc: "2.0", id: request.id, result: { context: { slot: 1 }, value } });
};

try {
  const kit = require("@solana/kit");
  const { findAssociatedTokenPda } = require("@solana-program/token");
  const { ExactSvmScheme } = require("@x402/svm/exact/client");
  const [payee, sponsor] = await Promise.all([
    kit.generateKeyPairSigner(), kit.generateKeyPairSigner(),
  ]);
  const now = 1_800_000_000_000;
  const owner = "example-cardholder";
  engine.initSync({ module: readFileSync(new URL("../../web/pkg/zigs_engine_bg.wasm",
    import.meta.url)) });
  const key = await aesKey(new Uint8Array(32).fill(7)), records = new Map();
  let passkeyApprovals = 0;
  const accounts = createLocalCardAccounts({ now: () => now,
    audience: "https://wallet.example.invalid",
    store: { get: (id) => records.get(id), add: (id, record) => records.set(id, record),
      replace: (id, expected, next) => { assert.equal(records.get(id), expected); records.set(id,
        next); } },
    passkey: { create: async () => ({ rec: { cred: "example-credential", salt: "example-salt" },
      key }),
      unlock: async () => { passkeyApprovals += 1; return key; } },
    backupCrypto: { seal: engine.backupSeal, open: engine.backupOpen },
    paymentPolicy: { payees: [payee.address], feePayers: [sponsor.address],
      decodeMessage: (message) => kit.getCompiledTransactionMessageDecoder().decode(message),
      deriveAssociatedTokenAddress: async (terms) => (await findAssociatedTokenPda(terms))[0] },
  });
  const { payer: address } = await accounts.create(owner, { linkedPayer: null });
  const passphrase = "example temporary backup passphrase";
  const backup = await accounts.makeBackup(owner, passphrase, passphrase);
  await accounts.verifyBackup(owner, backup, passphrase);
  const terms = await getLasoUnsignedCardQuote(525, {
    pricing: { product: LASO_CARD_PRODUCT, minCents: 500, maxCents: 100000,
      providerFeeUsdcAtomic: "0" },
    payToAllowlist: [payee.address], feePayerAllowlist: [sponsor.address], now: () => now,
    fetchFn: async (url, request) => {
      assert.equal(url, "https://laso.finance/get-card?amount=5.25");
      assert.deepEqual(request.headers, { accept: "application/json" });
      const challenge = {
        x402Version: 2, resource: { url },
        accepts: [{ scheme: "exact", network: LASO_SOLANA_NETWORK, asset: LASO_SOLANA_USDC,
          amount: "5250000", payTo: payee.address, extra: { feePayer: sponsor.address },
          maxTimeoutSeconds: 300 }],
      };
      return new Response(null, { status: 402, headers: {
        "payment-required": Buffer.from(JSON.stringify(challenge)).toString("base64"),
      } });
    },
  });

  const order = { id: "example-order", ownerId: owner, payer: address, state: "paymentReview",
    faceCents: terms.faceCents,
    paymentUsdcAtomic: terms.paymentUsdcAtomic, challenge: { payee: terms.payTo,
      feePayer: terms.feePayer,
      amountUsdcAtomic: terms.paymentUsdcAtomic, validUntil: terms.validUntil } };
  const payer = await accounts.paymentSigner(owner, address, { order, terms });
  const beforePayment = passkeyApprovals;
  const sdk = new ExactSvmScheme(payer, { rpcUrl: RPC, transactionVersions: [0] });
  const result = await sdk.createPaymentPayload(terms.x402Version, {
    scheme: terms.scheme, network: terms.network, asset: terms.asset,
      amount: terms.paymentUsdcAtomic,
    payTo: terms.payTo, maxTimeoutSeconds: terms.maxTimeoutSeconds,
      extra: { feePayer: terms.feePayer },
  });
  assert.equal(result.x402Version, 2);
  assert.equal(passkeyApprovals, beforePayment + 1,
    "the card payment needs one payer passkey approval");
  const transaction = kit.getTransactionDecoder().decode(Buffer.from(result.payload.transaction,
    "base64"));
  const message = kit.getCompiledTransactionMessageDecoder().decode(transaction.messageBytes);
  assert.equal(message.staticAccounts[0], sponsor.address);
  assert.equal(transaction.signatures[sponsor.address], null);
  const payerPublicKey = await crypto.subtle.importKey("raw",
    kit.getAddressEncoder().encode(address), "Ed25519", false, ["verify"]);
  assert.equal(await crypto.subtle.verify("Ed25519", payerPublicKey,
    transaction.signatures[payer.address], transaction.messageBytes), true);
  assert.ok(!message.addressTableLookups?.length);
  const transfers = message.instructions.filter((instruction) =>
    message.staticAccounts[instruction.programAddressIndex] === SOLANA_TOKEN_PROGRAM);
  assert.equal(transfers.length, 1);
  const [transfer] = transfers;
  assert.equal(transfer.data.length, 10);
  assert.equal(transfer.data[0], 12, "SPL TransferChecked instruction");
  assert.equal(Buffer.from(transfer.data).readBigUInt64LE(1), 5_250_000n);
  assert.equal(transfer.data[9], 6);
  const [source] = await findAssociatedTokenPda({
    mint: LASO_SOLANA_USDC, tokenProgram: SOLANA_TOKEN_PROGRAM, owner: payer.address,
  });
  const [destination] = await findAssociatedTokenPda({
    mint: LASO_SOLANA_USDC, tokenProgram: SOLANA_TOKEN_PROGRAM, owner: payee.address,
  });
  assert.deepEqual(transfer.accountIndices.map((index) => message.staticAccounts[index]),
    [source, LASO_SOLANA_USDC, destination, payer.address]);
  assert.deepEqual(rpcCalls, ["getAccountInfo", "getLatestBlockhash"]);
  await assert.rejects(payer.signTransactions([transaction]), /differs/);
  await assert.rejects(accounts.paymentSigner(owner, address, { order, terms: { ...terms,
    paymentUsdcAtomic: "5250001" } }), /differs/);
  const changed = Uint8Array.from(transaction.messageBytes);
  const compiled = structuredClone(message);
  const [changedTransfer] = compiled.instructions.filter((instruction) =>
    compiled.staticAccounts[instruction.programAddressIndex] === SOLANA_TOKEN_PROGRAM);
  changedTransfer.data[1] ^= 1;
  assert.notDeepEqual(changed, kit.getCompiledTransactionMessageEncoder().encode(compiled));
  const rejected = await accounts.paymentSigner(owner, address, { order, terms });
  await assert.rejects(rejected.signTransactions([{ messageBytes: kit
    .getCompiledTransactionMessageEncoder().encode(compiled),
    signatures: { [address]: null, [sponsor.address]: null } }]), /differs/);
  assert.equal(passkeyApprovals, beforePayment + 1, "changed bytes never unlock the payer key");
  console.log("x402 SDK: verified the isolated card account, one payer approval and exact " +
    "synthetic USDC transaction.");
} finally {
  globalThis.fetch = realFetch;
}
