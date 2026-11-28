// Local proof preparation for the USDC withdrawal intent. This module has no
// signer or transport.
import { DEVNET_USDC_MINT, MAINNET_USDC_MINT } from '../solana-asset-mints.js';
import { CLUSTERS } from './clusters.js';
import { hexOf } from './intent.js';
import { base58Bytes, isAddress } from './plain/guard.js';
import { TRANSFER_SHAPES } from './prover/shapes.js';
import { MAX_INPUTS } from './transfer.js';

const TOKEN_PROGRAM = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const ATA_PROGRAM = 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL';
const RING_PROGRAM = 'ring1GaLCuJnkUMVkX2JeZLTTX17wKsV4fZmPVzXANW';
const DEFAULT_TREE_ID = 0;
const MAX_U64 = (1n << 64n) - 1n;
const utf8 = new TextEncoder();
const ID = /^[0-9a-f]{64}$/;
const isBytes32 = (value) => value instanceof Uint8Array && value.byteLength === 32;
const failure = () => new Error('Shielded USDC withdrawal scope could not be verified.');
const approvedAmounts = /^[1-9][0-9]{0,19}$/;
function withdrawalNetwork(cluster) {
  if (cluster === 'mainnet') return { mint: MAINNET_USDC_MINT, program: CLUSTERS.mainnet.program };
  if (cluster === 'devnet') return { mint: DEVNET_USDC_MINT, program: CLUSTERS.devnet.program };
  throw failure();
}

const widths = TRANSFER_SHAPES.filter(({ inputs, outputs }) => inputs <= MAX_INPUTS && outputs === 2)
  .map(({ inputs }) => inputs).sort((left, right) => left - right);

async function checkedPda(derive, programAddress, seeds) {
  const result = await derive({ programAddress, seeds });
  if (!Array.isArray(result) || result.length !== 2 || !isAddress(result[0])
    || !Number.isInteger(result[1]) || result[1] < 0 || result[1] > 255) throw failure();
  return result;
}

/** The canonical settlement addresses of the USDC mint and the card payer. */
export async function deriveUsdcWithdrawalAccounts(deriveProgramAddress, payer, cluster = 'mainnet') {
  if (typeof deriveProgramAddress !== 'function' || !isAddress(payer)) throw failure();
  const { mint } = withdrawalNetwork(cluster);
  const mintBytes = base58Bytes(mint);
  const [[tokenAccount], [splTokenInterface, splInterfaceBump]] = await Promise.all([
    checkedPda(deriveProgramAddress, ATA_PROGRAM, [base58Bytes(payer), base58Bytes(TOKEN_PROGRAM), mintBytes]),
    checkedPda(deriveProgramAddress, RING_PROGRAM, [utf8.encode('spl_asset_vault'), mintBytes]),
  ]);
  return Object.freeze({ payer, tokenAccount, splTokenInterface, splInterfaceBump,
    mint, tokenProgram: TOKEN_PROGRAM });
}

/** Confirm that the derived ATA exists and is an initialized USDC account for this payer. */
export function checkUsdcWithdrawalAccount(info, payer, cluster = 'mainnet') {
  const { mint } = withdrawalNetwork(cluster);
  const { owner, data } = info ?? {};
  if (owner !== TOKEN_PROGRAM || !(data instanceof Uint8Array) || data.length !== 165
    || data[108] !== 1 || hexOf(data.subarray(0, 32)) !== hexOf(base58Bytes(mint))
    || !isAddress(payer) || hexOf(data.subarray(32, 64)) !== hexOf(base58Bytes(payer))) {
    throw new Error('The card wallet does not have a usable USDC token account.');
  }
}

function freshApproval(expiresAt, now) {
  const time = now();
  if (!Number.isSafeInteger(time) || time < 0 || !Number.isSafeInteger(expiresAt)
    || Math.floor(expiresAt / 1000) <= Math.floor(time / 1000)) throw failure();
  return BigInt(Math.floor(expiresAt / 1000));
}

function selectNotes(wallet, address, { tree, amount, heldInputIds, mint }) {
  const owner = hexOf(address.signingPublicKey.toBytes());
  const seen = new Set();
  const notes = [];
  for (const entry of wallet.utxos()) {
    const { utxo, outputContext } = entry;
    if (entry.spent !== false || utxo.asset !== mint || outputContext.tree !== tree
      || utxo.ringProgramId !== undefined || entry.ringDataHash !== undefined || entry.dataHash !== undefined
      || !utxo.data.isEmpty() || typeof utxo.amount !== 'bigint' || utxo.amount <= 0n || utxo.amount > MAX_U64
      || hexOf(utxo.owner.toBytes()) !== owner) continue;
    if (!isBytes32(outputContext.hash) || !isBytes32(entry.nullifier)) throw failure();
    const id = hexOf(outputContext.hash);
    if (heldInputIds.has(id)) continue;
    const nullifier = hexOf(entry.nullifier);
    if (nullifier === '0'.repeat(64) || seen.has(id) || seen.has(nullifier)
      || id !== hexOf(utxo.hash(address.nullifierPublicKey, DEFAULT_TREE_ID))) throw failure();
    seen.add(id);
    seen.add(nullifier);
    notes.push({ id, entry });
  }

  notes.sort((left, right) => left.entry.utxo.amount === right.entry.utxo.amount
    ? left.id.localeCompare(right.id) : left.entry.utxo.amount > right.entry.utxo.amount ? -1 : 1);
  let total = 0n;
  for (let i = 0; i < Math.min(MAX_INPUTS, notes.length); i += 1) {
    total += notes[i].entry.utxo.amount;
    if (total > MAX_U64) throw failure();
    const count = i + 1;
    if (total >= amount && widths.includes(count)) return notes.slice(0, count);
  }
  throw new Error('Available shielded USDC notes cannot cover this withdrawal in one proof.');
}

/**
 * `source` and `destination` come from the verified local wallet and its linked
 * card account. `approval` is the exact amount and destination from the review.
 * The caller supplies the audited SDK's local PDA derivation, so no network is
 * needed even for the address checks. `expiresAt` is in Unix milliseconds.
 */
export async function buildUsdcWithdrawalProofInputs({ sdk, deriveProgramAddress, source,
  destination, wallet, approval, heldInputIds = [], now = Date.now, cluster = 'mainnet' } = {}) {
  const { mint, program } = withdrawalNetwork(cluster);
  const { owner, groupOwner, address, viewing, tree, feePayer } = source ?? {};
  const { payer } = destination ?? {};
  const reviewed = { ...approval };
  if (sdk?.SHIELDED_POOL_PROGRAM_ID !== RING_PROGRAM || sdk.SPL_TOKEN_PROGRAM_ID !== TOKEN_PROGRAM
    || typeof deriveProgramAddress !== 'function' || typeof wallet?.utxos !== 'function'
    || typeof now !== 'function' || !Array.isArray(heldInputIds) || heldInputIds.some((id) => typeof id !== 'string' || !ID.test(id))
    || ![owner, groupOwner, tree, feePayer, payer, reviewed.tokenAccount].every(isAddress)
    || new Set([owner, groupOwner, tree, feePayer, payer, reviewed.tokenAccount]).size !== 6
    || address?.solanaAddress() !== owner || reviewed.sourceOwner !== owner || reviewed.groupOwner !== groupOwner
    || reviewed.tree !== tree || reviewed.payer !== payer || reviewed.feePayer !== feePayer
    || reviewed.mint !== mint || typeof reviewed.amountUsdcAtomic !== 'string'
    || !approvedAmounts.test(reviewed.amountUsdcAtomic)) throw failure();
  const amount = BigInt(reviewed.amountUsdcAtomic);
  if (amount > MAX_U64) throw failure();
  const expiry = freshApproval(reviewed.expiresAt, now);
  const excluded = new Set(heldInputIds);
  const [[ownerPda], [treePda], settlement] = await Promise.all([
    checkedPda(deriveProgramAddress, program, [utf8.encode('multisig'), base58Bytes(groupOwner)]),
    checkedPda(deriveProgramAddress, RING_PROGRAM, [utf8.encode('tree'), Uint8Array.of(0, 0)]),
    deriveUsdcWithdrawalAccounts(deriveProgramAddress, payer, cluster),
  ]);
  const { tokenAccount, splInterfaceBump } = settlement;
  if (owner !== ownerPda || tree !== treePda || reviewed.tokenAccount !== tokenAccount) throw failure();
  freshApproval(reviewed.expiresAt, now);

  const picked = selectNotes(wallet, address, { tree, amount, heldInputIds: excluded, mint });
  const inputs = picked.map(({ entry }) => new sdk.ProofInputUtxo({
    utxo: entry.utxo, nullifierPublicKey: address.nullifierPublicKey, nullifier: entry.nullifier, treeId: DEFAULT_TREE_ID,
  }));
  const transfer = new sdk.ConfidentialTransfer(address, inputs, feePayer);
  transfer.withShape({ inputs: inputs.length, outputs: 2 });
  transfer.withdraw(mint, amount, { kind: 'spl', recipientTokenAccount: tokenAccount, splInterfaceBump });
  const prepared = transfer.prepare();
  const key = viewing.transactionViewingKey(prepared.firstNullifier);
  try {
    const ciphertext = sdk.encryptConfidentialTransfer(key, { outputs: prepared.outputs, assets: wallet.registry });
    const open = prepared.finalize(ciphertext);
    const proofInputs = new sdk.SppProofInputs({
      payer: open.payer, inputUtxos: open.inputUtxos, outputs: open.outputs,
      externalData: sdk.createExternalData({ ...open.externalData, expiryUnixTs: expiry }),
      blindingSeed: open.blindingSeed, outputTreeId: open.outputTreeId, cacheAccounts: open.cacheAccounts,
    });
    freshApproval(reviewed.expiresAt, now);
    return Object.freeze({ proofInputs, tree, inputIds: Object.freeze(picked.map(({ id }) => id)),
      tokenAccount, mint, settlement });
  } finally {
    key.destroy();
  }
}
