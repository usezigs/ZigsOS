// Run with Node 26 and the same isolated Solana SDK installation as the Cards
// pilot contract. All keys and notes are synthetic. File-backed Wasm is the
// only fetch allowed. The test prepares proof inputs without signing or proving.
import '../tools/quiet.mjs';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import test, { after } from 'node:test';
import { fileURLToPath } from 'node:url';
import { CARD_USDC_MINT } from '../../web/card-payment-signer.js';
import { CLUSTERS } from '../../web/sol/clusters.js';
import { buildUsdcWithdrawalProofInputs } from '../../web/sol/usdc-withdraw-proof.js';

const modules = process.env.ZIGS_X402_MODULE_DIR;
assert.ok(modules, 'Set ZIGS_X402_MODULE_DIR to the isolated Solana SDK project directory.');
const require = createRequire(resolve(modules, 'package.json'));
const kit = require('@solana/kit');
const sol = await import('../../web/sol/zolana.bundle.js');
const fetchBefore = globalThis.fetch;
const localWasm = new URL('../../web/sol/hasher_wasm_simd_bg.wasm', import.meta.url).href;
globalThis.fetch = async (input) => {
  const url = new URL(input instanceof Request ? input.url : input);
  assert.equal(url.href === localWasm, true, 'the proof test can only fetch the local hasher');
  return new Response(readFileSync(fileURLToPath(url)),
    { headers: { 'content-type': 'application/wasm' } });
};
after(() => { globalThis.fetch = fetchBefore; });
await sol.initializePoseidon();

const RING = sol.SHIELDED_POOL_PROGRAM_ID;
const ATA = 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL';
const TOKEN = sol.SPL_TOKEN_PROGRAM_ID;
const instant = 1_800_000_000_000;
const utf8 = new TextEncoder();
const bytes = (address) => kit.getAddressEncoder().encode(address);
const hex = (value) => Buffer.from(value).toString('hex');
const addressFor = (seed) => sol.ShieldedKeypair
  .fromKeypair(sol.SigningKey.fromEd25519Bytes(new Uint8Array(32).fill(seed))).shieldedAddress()
    .solanaAddress();
const deriveProgramAddress = kit.getProgramDerivedAddress;
const [tree] = await deriveProgramAddress({ programAddress: RING, seeds: [utf8.encode('tree'),
  Uint8Array.of(0, 0)] });
const groupOwner = addressFor(42), feePayer = addressFor(43), payer = addressFor(44);
const [owner] = await deriveProgramAddress({ programAddress: CLUSTERS.mainnet.program,
  seeds: [utf8.encode('multisig'), bytes(groupOwner)] });
const [tokenAccount] = await deriveProgramAddress({ programAddress: ATA,
  seeds: [bytes(payer), bytes(TOKEN), bytes(CARD_USDC_MINT)] });
const [, interfaceBump] = await deriveProgramAddress({ programAddress: RING,
  seeds: [utf8.encode('spl_asset_vault'), bytes(CARD_USDC_MINT)] });
const nullifier = sol.NullifierKey.fromSecret(new Uint8Array(31).fill(17));
const viewing = sol.ViewingKey.fromBytes(new Uint8Array(32).fill(66));
const address = sol.ShieldedAddress.forPda({ pda: bytes(owner),
  nullifierPublicKey: nullifier.publicKey(),
  viewingPublicKey: viewing.publicKey() });
const source = { owner, groupOwner, tree, feePayer, address, viewing };
const destination = { payer };
const approval = { sourceOwner: owner, groupOwner, payer, feePayer, tree, tokenAccount,
  mint: CARD_USDC_MINT,
  amountUsdcAtomic: '5250001', expiresAt: instant + 300_000 };

function note(amount, seed, { asset = CARD_USDC_MINT, otherTree = tree, spent = false,
  ownedBy = address.signingPublicKey, ...extra } = {}) {
  const blinding = new Uint8Array(32);
  blinding[31] = seed;
  const utxo = new sol.Utxo({ asset, amount, blinding, owner: ownedBy });
  const input = sol.ProofInputUtxo.fromNullifierKey(utxo, nullifier);
  return { utxo, spent, nullifier: input.nullifier(), ...extra,
    outputContext: { hash: utxo.hash(address.nullifierPublicKey, 0), tree: otherTree,
      leafIndex: BigInt(seed) } };
}

function build(notes, overrides = {}) {
  const wallet = { utxos: () => notes, registry: new sol.AssetRegistry([[42n, CARD_USDC_MINT]]) };
  return buildUsdcWithdrawalProofInputs({ sdk: sol, deriveProgramAddress, source, destination,
    wallet,
    approval, now: () => instant, ...overrides });
}

test('the shipped SDK prepares one exact SPL USDC exit with private USDC change', async () => {
  const large = note(4_000_000n, 1), small = note(2_000_000n, 2);
  const other = sol.ShieldedPublicKey.fromEd25519(bytes(addressFor(46)));
  const held = note(20_000_000n, 3);
  const result = await build([small, note(20_000_000n, 4, { spent: true }),
    note(20_000_000n, 5, { otherTree: addressFor(47) }), note(20_000_000n, 6,
      { asset: sol.SOL_MINT }),
    note(20_000_000n, 7, { ownedBy: other }), note(20_000_000n, 8,
      { ringDataHash: new Uint8Array(32) }),
    held, large], { heldInputIds: [hex(held.outputContext.hash)] });
  const { proofInputs } = result;
  assert.equal(result.tree, tree);
  assert.equal(result.tokenAccount, tokenAccount);
  assert.equal(result.mint, CARD_USDC_MINT);
  assert.deepEqual(result.inputIds, [large, small].map((input) => hex(input.outputContext.hash)));
  assert.equal(proofInputs.payer, feePayer);
  assert.equal(proofInputs.externalData.expiryUnixTs, BigInt(approval.expiresAt / 1000));
  assert.deepEqual(proofInputs.externalData.interfaceTransfers, [{ kind: 'spl',
    mint: CARD_USDC_MINT,
    isDeposit: false, amount: 5_250_001n, tokenAccount, splInterfaceBump: interfaceBump }]);
  const change = proofInputs.outputs.filter((output) => !output.isDummy());
  assert.equal(change.length, 1);
  assert.equal(change[0].amount, 749_999n);
  assert.equal(change[0].asset, CARD_USDC_MINT);
  assert.deepEqual(change[0].ownerHash(), address.ownerHash());
  assert.equal(proofInputs.messageHash().byteLength, 32);
  const alteredLeg = { ...proofInputs.externalData.interfaceTransfers[0], tokenAccount: payer };
  const changed = sol.createExternalData({ ...proofInputs.externalData,
    interfaceTransfers: [alteredLeg] });
  assert.notDeepEqual(changed.hash(), proofInputs.externalData.hash(),
    'the public recipient is bound by the proof');
});

test('rejects mismatched owner, mint, fee payer and arbitrary recipient before preparing a proof',
  async () => {
  const notes = [note(6_000_000n, 1)];
  for (const field of [
    { sourceOwner: payer }, { mint: sol.SOL_MINT }, { feePayer: payer },
      { tokenAccount: addressFor(49) },
    { expiresAt: instant + 1 }, { amountUsdcAtomic: '005250001' },
      { amountUsdcAtomic: '18446744073709551616' },
  ]) await assert.rejects(build(notes, { approval: { ...approval, ...field } }),
    /scope could not be verified/);
  await assert.rejects(build(notes, { destination: { payer: addressFor(49) } }),
    /scope could not be verified/);
  let timeCalls = 0;
  await assert.rejects(build(notes,
    { now: () => timeCalls++ === 0 ? instant : approval.expiresAt }),
      /scope could not be verified/);
});

test('exact exits have no usable change and duplicated or insufficient notes fail closed',
  async () => {
  const exact = note(5_250_001n, 1);
  const result = await build([exact]);
  assert.ok(result.proofInputs.outputs.every((output) => output.amount === 0n));
  await assert.rejects(build([exact, exact]), /scope could not be verified/);
  const forged = { ...exact, outputContext: { ...exact.outputContext,
    hash: new Uint8Array(32).fill(99) } };
  await assert.rejects(build([forged]), /scope could not be verified/);
  await assert.rejects(build([note(1n, 2)], { heldInputIds: [] }), /cannot cover/);
});

test('Devnet proof inputs bind the Devnet mint, recipient and approvals owner', async () => {
  const devnetMint = '4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU';
  const [devnetOwner] = await deriveProgramAddress({ programAddress: CLUSTERS.devnet.program,
    seeds: [utf8.encode('multisig'), bytes(groupOwner)] });
  const [devnetToken] = await deriveProgramAddress({ programAddress: ATA,
    seeds: [bytes(payer), bytes(TOKEN), bytes(devnetMint)] });
  const devnetAddress = sol.ShieldedAddress.forPda({ pda: bytes(devnetOwner),
    nullifierPublicKey: nullifier.publicKey(), viewingPublicKey: viewing.publicKey() });
  const devnetSource = { ...source, owner: devnetOwner, address: devnetAddress };
  const devnetApproval = { ...approval, sourceOwner: devnetOwner,
    tokenAccount: devnetToken, mint: devnetMint };
  const devnetNote = note(6_000_000n, 51, { asset: devnetMint,
    ownedBy: devnetAddress.signingPublicKey });
  const wallet = { utxos: () => [devnetNote],
    registry: new sol.AssetRegistry([[42n, devnetMint]]) };
  const input = { sdk: sol, deriveProgramAddress, source: devnetSource, destination,
    wallet, approval: devnetApproval, now: () => instant, cluster: 'devnet' };
  const result = await buildUsdcWithdrawalProofInputs(input);
  assert.equal(result.mint, devnetMint);
  assert.equal(result.tokenAccount, devnetToken);
  assert.equal(result.proofInputs.externalData.interfaceTransfers[0].mint, devnetMint);
  assert.equal(result.proofInputs.externalData.interfaceTransfers[0].tokenAccount, devnetToken);
  await assert.rejects(buildUsdcWithdrawalProofInputs({ ...input,
    approval: { ...devnetApproval, mint: CARD_USDC_MINT } }), /scope could not be verified/);
  await assert.rejects(buildUsdcWithdrawalProofInputs({ ...input, cluster: 'mainnet' }),
    /scope could not be verified/);
  await assert.rejects(buildUsdcWithdrawalProofInputs({ ...input, cluster: 'unknown' }),
    /scope could not be verified/);
});
