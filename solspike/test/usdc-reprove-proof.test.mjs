// Offline worker helper test with the shipped pool SDK. The proof bytes are
// placeholders for testing instruction encoding, never sent or signed.
import '../tools/quiet.mjs';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { CARD_USDC_MINT } from '../../web/card-payment-signer.js';
import { CLUSTERS } from '../../web/sol/clusters.js';
import { deriveProgramAddress } from '../../web/sol/pda.js';
import { DEVNET_USDC_MINT_HEX, hex, parseTransact, planFromProve, USDC_MINT_HEX,
  usdcCommitmentOf } from '../../web/sol/prepare.js';
import { rebuildProofInputs } from '../../web/sol/transfer.js';
import { buildUsdcWithdrawalProofInputs, checkUsdcWithdrawalAccount,
  deriveUsdcWithdrawalAccounts } from '../../web/sol/usdc-withdraw-proof.js';
import * as sdk from '../../web/sol/zolana.bundle.js';

const utf8 = new TextEncoder();
const localHasher = new URL('../../web/sol/hasher_wasm_simd_bg.wasm', import.meta.url).href;
Object.defineProperty(globalThis, 'isSecureContext', { configurable: true, value: true });
const oldFetch = globalThis.fetch;
try {
  globalThis.fetch = async (input) => {
    const url = new URL(input instanceof Request ? input.url : input);
    assert.equal(url.href === localHasher, true, 'only the vendored hasher may be loaded');
    return new Response(readFileSync(fileURLToPath(url)),
      { headers: { 'content-type': 'application/wasm' } });
  };
  await sdk.initializePoseidon();
} finally {
  globalThis.fetch = oldFetch;
}

const encode = sdk.getAddressEncoder().encode;
const syntheticAddress = (last) => sdk.getAddressDecoder().decode(Uint8Array.from({ length: 32 },
  (_, i) => i + last));
const payer = syntheticAddress(1), feePayer = syntheticAddress(2), groupOwner = syntheticAddress(3);
const [tree] = await deriveProgramAddress({ programAddress: sdk.SHIELDED_POOL_PROGRAM_ID,
  seeds: [utf8.encode('tree'), Uint8Array.of(0, 0)] });
const [owner] = await deriveProgramAddress({ programAddress: CLUSTERS.mainnet.program,
  seeds: [utf8.encode('multisig'), encode(groupOwner)] });
const nullifier = sdk.NullifierKey.fromSecret(new Uint8Array(31).fill(10));
const viewing = sdk.ViewingKey.fromBytes(new Uint8Array(32).fill(11));
const address = sdk.ShieldedAddress.forPda({ pda: encode(owner),
  nullifierPublicKey: nullifier.publicKey(),
  viewingPublicKey: viewing.publicKey() });
const settlement = await deriveUsdcWithdrawalAccounts(deriveProgramAddress, payer);
const amount = 5_000_001n;
const now = 1_800_000_000_000;
const mintHash = '0x05f55d0eacd0bb2fa177d7ba035e0116c70950b51f4ef62a9ef00c8029e45b26';

function note(asset = CARD_USDC_MINT, value = 6_000_000n) {
  const blinding = new Uint8Array(32);
  blinding[31] = 7;
  const utxo = new sdk.Utxo({ asset, amount: value, blinding,
    owner: address.signingPublicKey });
  const input = sdk.ProofInputUtxo.fromNullifierKey(utxo, nullifier);
  return { utxo, spent: false, nullifier: input.nullifier(),
    outputContext: { hash: utxo.hash(address.nullifierPublicKey, 0), tree } };
}

const slot = ({ amount: value, blinding }, ownerPkHash, dummy = false) => ({
  ownerPkHash, isDummy: dummy ? '0x1' : '0x0',
  utxo: { asset: dummy ? '0x0' : mintHash, amount: '0x' + value.toString(16),
    blinding: '0x' + hex(blinding) },
});

export async function fixture(value = 6_000_000n) {
  const input = note(CARD_USDC_MINT, value);
  const wallet = { utxos: () => [input], registry: new sdk.AssetRegistry([[42n, CARD_USDC_MINT]]) };
  const identity = { owner, groupOwner, address, viewing };
  const { proofInputs, inputIds } = await buildUsdcWithdrawalProofInputs({
    sdk, wallet, deriveProgramAddress, source: { ...identity, tree, feePayer },
      destination: { payer },
    approval: { sourceOwner: owner, groupOwner, payer, feePayer, tree,
      tokenAccount: settlement.tokenAccount,
      mint: CARD_USDC_MINT, amountUsdcAtomic: amount.toString(), expiresAt: now + 300_000 },
        now: () => now,
  });
  const { externalData } = proofInputs;
  const instructionArgs = {
    payer: feePayer, ownerSigners: [], inputTree: tree, outputTree: tree,
    withdrawal: { kind: 'spl', ...settlement, recipientTokenAccount: settlement.tokenAccount },
    data: {
      expiryUnixTs: externalData.expiryUnixTs, privateTxHash: proofInputs.privateTxHash(),
      circuit: { kind: 'confidentialSigner', inputs: 1, outputs: 2, publicAssetSlots: 1 },
      txViewingPk: externalData.txViewingPublicKey.toBytes(), salt: externalData.salt,
      proof: { a: new Uint8Array(32), b: new Uint8Array(128), c: new Uint8Array(32) },
      inputs: [{ nullifierHash: input.nullifier, treeIndex: 0 }],
      treeContexts: [{ utxoTreeRootIndex: 0, nullifierTreeRootIndex: 0 }],
      interfaceTransfers: [{ kind: 'splWithdrawal', amount,
        splInterfaceBump: settlement.splInterfaceBump }],
      outputs: externalData.outputs, messages: [],
    },
  };
  const instruction = await sdk.transactInstruction(instructionArgs);
  const ownerField = '0x' + hex(address.ownerHash());
  const body = { blindingSeed: '0x' + hex(proofInputs.blindingSeed), inputs: [slot(input.utxo,
    ownerField)],
    outputs: proofInputs.outputs.map((output) => slot(output, ownerField, output.isDummy())) };
  const plan = planFromProve(body, USDC_MINT_HEX);
  const request = { payer: syntheticAddress(4), plan, inputIds,
    first: parseTransact(instruction.data),
    usdc: { amount, settlement } };
  return { instructionArgs, data: instruction.data, proofInputs, body, request, wallet, identity };
}

test('a full-balance USDC withdrawal can be rebuilt by another seat', async () => {
  const { proofInputs, request, wallet, identity } = await fixture(amount);
  assert.equal(proofInputs.outputs.length, 2);
  assert.ok(proofInputs.outputs.every((output) => output.isDummy() && output.amount === 0n));
  assert.ok(request.first.published.every((output) => output.tag === hex(encode(owner))));
  const rebuilt = rebuildProofInputs(sdk, { tree }, identity, wallet, request);
  assert.deepEqual(rebuilt.messageHash(), proofInputs.messageHash());
});

test('checks the prepared pool data and reconstructs the same USDC authorization for another seat',
  async () => {
  const { data, proofInputs, request, wallet, identity } = await fixture();
  const terms = { tokenAccountHex: hex(encode(settlement.tokenAccount)), amount,
    splInterfaceBump: settlement.splInterfaceBump };
  const commitment = await usdcCommitmentOf(data, terms);
  assert.equal(commitment, hex(proofInputs.messageHash()));
  const attested = Uint8Array.from([...data, 0, ...new Uint8Array(64).fill(4), 1]);
  assert.equal(await usdcCommitmentOf(attested, terms), commitment);
  const rebuilt = rebuildProofInputs(sdk, { tree }, identity, wallet, request);
  assert.equal(hex(rebuilt.messageHash()), commitment);
  assert.equal(rebuilt.outputs[0].asset, CARD_USDC_MINT);
  assert.notEqual(await usdcCommitmentOf(data, { ...terms, tokenAccountHex: hex(encode(payer)) }),
    commitment);
  await assert.rejects(usdcCommitmentOf(data, { ...terms, amount: amount + 1n }),
    /different USDC settlement/);
  await assert.rejects(usdcCommitmentOf(data, { ...terms,
    splInterfaceBump: (terms.splInterfaceBump + 1) % 256 }),
    /different USDC settlement/);
});

test('refuses a changed proof asset, note, change output or withdrawal amount', async () => {
  const { body, request, wallet, identity } = await fixture();
  assert.throws(() => planFromProve(body), /only SOL/);
  body.inputs[0].utxo.asset = '0x0';
  assert.throws(() => planFromProve(body, USDC_MINT_HEX), /different asset/);
  assert.throws(() => rebuildProofInputs(sdk, { tree }, identity, { ...wallet,
    utxos: () => [note(sdk.SOL_MINT)] }, request),
    /not in the synced wallet/);
  assert.throws(() => rebuildProofInputs(sdk, { tree }, identity, wallet, {
    ...request, usdc: { ...request.usdc, amount: amount - 1n },
  }), /does not balance/);
  const outputs = [{ ...request.plan.outputs[0], mint: '0'.repeat(64) }, request.plan.outputs[1]];
  assert.throws(() => rebuildProofInputs(sdk, { tree }, identity, wallet, {
    ...request, plan: { ...request.plan, outputs },
  }), /note or change is different/);
});

test('checks the contents of the receiving token account before requesting a proof', () => {
  const data = new Uint8Array(165);
  data.set(encode(CARD_USDC_MINT), 0);
  data.set(encode(payer), 32);
  data[108] = 1;
  assert.doesNotThrow(() => checkUsdcWithdrawalAccount({ owner: sdk.SPL_TOKEN_PROGRAM_ID, data },
    payer));
  assert.throws(() => checkUsdcWithdrawalAccount({ owner: sdk.SPL_TOKEN_PROGRAM_ID, data },
    syntheticAddress(5)),
    /usable USDC token account/);
  data[108] = 2;
  assert.throws(() => checkUsdcWithdrawalAccount({ owner: sdk.SPL_TOKEN_PROGRAM_ID, data }, payer),
    /usable USDC token account/);
});


test('Devnet proof plans reject mainnet assets and bind the chosen mint', async () => {
  const { body, data } = await fixture();
  const devnetField = '0x0914b59db5ec5ab652697a1c370aa01c251d3e32a2b1211fd5398cef6e5b5fba';
  const move = (slot) => slot.isDummy === '0x1' ? slot :
    { ...slot, utxo: { ...slot.utxo, asset: devnetField } };
  const devnetBody = { ...body, inputs: body.inputs.map(move), outputs: body.outputs.map(move) };
  const plan = planFromProve(devnetBody, DEVNET_USDC_MINT_HEX);
  assert.equal(plan.inputs[0].mint, DEVNET_USDC_MINT_HEX);
  assert.throws(() => planFromProve(devnetBody, USDC_MINT_HEX), /different asset/);
  assert.throws(() => planFromProve(body, DEVNET_USDC_MINT_HEX), /different asset/);
  const terms = { tokenAccountHex: hex(encode(settlement.tokenAccount)), amount,
    splInterfaceBump: settlement.splInterfaceBump };
  const mainnet = await usdcCommitmentOf(data, terms);
  const devnet = await usdcCommitmentOf(data, { ...terms, mintHex: DEVNET_USDC_MINT_HEX });
  assert.notEqual(mainnet, devnet);
  await assert.rejects(usdcCommitmentOf(data, { ...terms, mintHex: 'ff'.repeat(32) }),
    /different USDC settlement terms/);
});

test('a second seat reconstructs the exact Devnet USDC withdrawal and rejects mainnet terms',
  async () => {
  const mint = '4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU';
  const [devnetOwner] = await deriveProgramAddress({ programAddress: CLUSTERS.devnet.program,
    seeds: [utf8.encode('multisig'), encode(groupOwner)] });
  const devnetAddress = sdk.ShieldedAddress.forPda({ pda: encode(devnetOwner),
    nullifierPublicKey: nullifier.publicKey(), viewingPublicKey: viewing.publicKey() });
  const identity = { owner: devnetOwner, groupOwner, address: devnetAddress, viewing };
  const settlement = await deriveUsdcWithdrawalAccounts(deriveProgramAddress, payer, 'devnet');
  const blinding = new Uint8Array(32);
  blinding[31] = 9;
  const utxo = new sdk.Utxo({ asset: mint, amount: 6_000_000n, blinding,
    owner: devnetAddress.signingPublicKey });
  const proofInput = sdk.ProofInputUtxo.fromNullifierKey(utxo, nullifier);
  const input = { utxo, spent: false, nullifier: proofInput.nullifier(),
    outputContext: { hash: utxo.hash(devnetAddress.nullifierPublicKey, 0), tree } };
  const wallet = { utxos: () => [input], registry: new sdk.AssetRegistry([[42n, mint]]) };
  const prepared = await buildUsdcWithdrawalProofInputs({
    sdk, wallet, deriveProgramAddress, cluster: 'devnet', source: { ...identity, tree, feePayer },
    destination: { payer }, approval: { sourceOwner: devnetOwner, groupOwner, payer, feePayer,
      tree, tokenAccount: settlement.tokenAccount, mint, amountUsdcAtomic: amount.toString(),
      expiresAt: now + 300_000 }, now: () => now,
  });
  const { proofInputs } = prepared;
  const ext = proofInputs.externalData;
  const instruction = await sdk.transactInstruction({ payer: feePayer, ownerSigners: [],
    inputTree: tree, outputTree: tree,
    withdrawal: { kind: 'spl', ...settlement, recipientTokenAccount: settlement.tokenAccount },
    data: { expiryUnixTs: ext.expiryUnixTs, privateTxHash: proofInputs.privateTxHash(),
      circuit: { kind: 'confidentialSigner', inputs: 1, outputs: 2, publicAssetSlots: 1 },
      txViewingPk: ext.txViewingPublicKey.toBytes(), salt: ext.salt, proof: { a: new Uint8Array(32),
        b: new Uint8Array(128), c: new Uint8Array(32) },
      inputs: [{ nullifierHash: input.nullifier, treeIndex: 0 }],
      treeContexts: [{ utxoTreeRootIndex: 0, nullifierTreeRootIndex: 0 }],
      interfaceTransfers: [{ kind: 'splWithdrawal', amount,
        splInterfaceBump: settlement.splInterfaceBump }], outputs: ext.outputs, messages: [] },
  });
  const devnetField = '0x0914b59db5ec5ab652697a1c370aa01c251d3e32a2b1211fd5398cef6e5b5fba';
  const ownerField = '0x' + hex(devnetAddress.ownerHash());
  const networkSlot = (value, dummy = false) => {
    const item = slot(value, ownerField, dummy);
    return dummy ? item : { ...item, utxo: { ...item.utxo, asset: devnetField } };
  };
  const body = { blindingSeed: '0x' + hex(proofInputs.blindingSeed),
    inputs: [networkSlot(utxo)],
    outputs: proofInputs.outputs.map((output) => networkSlot(output, output.isDummy())) };
  const plan = planFromProve(body, DEVNET_USDC_MINT_HEX);
  const request = { payer: syntheticAddress(4), plan, inputIds: prepared.inputIds,
    first: parseTransact(instruction.data), usdc: { amount, settlement, cluster: 'devnet' } };
  const rebuilt = rebuildProofInputs(sdk, { tree }, identity, wallet, request);
  assert.deepEqual(rebuilt.messageHash(), proofInputs.messageHash());
  await assert.rejects(Promise.resolve().then(() => rebuildProofInputs(sdk, { tree },
    identity, wallet, { ...request, usdc: { ...request.usdc, cluster: 'mainnet' } })),
  /different/);
});
