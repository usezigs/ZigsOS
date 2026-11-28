import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { CARD_USDC_MINT } from '../../web/card-payment-signer.js';
import { DEVNET_USDC_MINT, MAINNET_USDC_MINT } from '../../web/solana-asset-mints.js';
import { DEVNET_USDC_MINT_HEX, USDC_MINT_HEX, usdcMintHexForCluster }
  from '../../web/sol/prepare.js';
import { base58, keyOfBase58 } from '../../web/sol/docs.js';
import { checkCommand } from '../../web/sol/guard.js';
import { decodeIntent, intentHex, PAYMENT_KINDS, readVerdict,
  supportsUsdcWithdrawal } from '../../web/sol/intent.js';
import { deriveProgramAddress } from '../../web/sol/pda.js';
import { heldLamports, spentLamports } from '../../web/sol/sessions.js';
import { verifyUsdcStagingProgram } from '../../web/sol/usdc-deployment.js';
import { approve } from '../../web/sol/approve.js';
import { usdcPoolCluster } from '../../web/sol/wallet.js';

const key = (byte) => byte.toString(16).padStart(2, '0').repeat(32);
const mint = keyOfBase58(CARD_USDC_MINT);
const recipient = key(21), tokenAccount = base58(key(22)), payer = base58(key(23));
const fields = { recipient, mint, amount: 5_250_000n, expiry: 1_800_000_300n, inputs: 1,
  outputs: 2 };
const approval = intentHex('withdrawUsdc', fields);

test('USDC intent uses a distinct wire and retains the approved owner, canonical mint and ' +
  'precise amount', () => {
  assert.equal(approval.length, 166);
  assert.deepEqual(decodeIntent(approval), { kind: 'withdrawUsdc', ...fields });
  assert.ok(PAYMENT_KINDS.has('withdrawUsdc'));
  const named = { ...fields, commitment: key(27), blockhash: key(28), signature: '1f'.repeat(64),
    rentRecipient: key(29) };
  const create = intentHex('proposeWithdrawUsdc', named), execute = intentHex('executeWithdrawUsdc',
    named);
  assert.equal(create, '11' + approval.slice(2) + named.commitment + named.blockhash);
  assert.equal(execute.slice(-128), recipient + mint);
  assert.equal(execute.slice(0, 2), '12');
  assert.equal(decodeIntent('0d' + approval.slice(2)), null);
  assert.equal(decodeIntent(approval.slice(0, -2)), null);
  assert.equal(decodeIntent(intentHex('withdraw', named)).kind, 'withdraw');
  assert.throws(() => intentHex('withdrawUsdc', { ...fields, amount: 2n ** 64n }));
  const verdict = readVerdict(
    `accepted\nwithdrawn 0\nwithdrawn_token ${mint} 5250000\nrecipient ${key(22)}`);
  assert.equal(verdict.withdrawn, 0n);
  assert.deepEqual(verdict.withdrawnToken, { mint, amount: 5_250_000n });
  assert.equal(verdict.recipient, key(22));
});

test('candidate worker commands cannot change the legacy prepare or reprove schemas', () => {
  const withProof = { recipient, mint, tokenAccount, payer, expiry: '1800000300', amount: '5250000',
    avoid: [] };
  checkCommand('prepareUsdc', withProof);
  assert.throws(() => checkCommand('prepareUsdc', { ...withProof, authority: payer }),
    /not allowed/);
  assert.throws(() => checkCommand('prepareUsdc', { ...withProof, mint: '00' }), /mint/);
  assert.throws(() => checkCommand('prepare', { ...withProof, kind: 'withdraw' }), /not allowed/);
  checkCommand('prepare', { recipient, payer, expiry: withProof.expiry, amount: withProof.amount,
    avoid: [], kind: 'withdraw' });
  checkCommand('reproveUsdc', { recipient, mint, payer, withdraw: '5250000',
    plan: 'ab', inputIds: [key(20)], transact: 'ab', commitment: key(31) });
});

test('candidate remains unavailable even with forged ready state and a matching wallet verifier',
  () => {
  const enabled = { usdcWithdrawalReady: true, wallet: { cluster: 'mainnet' },
    W: { sol_usdc_withdrawal_version: () => 1 } };
  assert.equal(supportsUsdcWithdrawal(enabled), false);
  assert.equal(supportsUsdcWithdrawal({ ...enabled, usdcWithdrawalReady: false }), false);
  assert.equal(supportsUsdcWithdrawal({ ...enabled, wallet: { cluster: 'devnet' } }), false);
  assert.equal(supportsUsdcWithdrawal({ ...enabled, W: {} }), false);
});

test('USDC candidate stays closed even with a plausible manifest and never contacts RPC',
  async () => {
  const worker = { call() { assert.fail('disabled candidate must not contact RPC'); } };
  assert.equal(await verifyUsdcStagingProgram(worker, null), false);
  const manifest = { elfBytes: 12, elfSha256: key(1) };
  assert.equal(await verifyUsdcStagingProgram(worker, manifest), false);
  await assert.rejects(verifyUsdcStagingProgram(worker, { ...manifest, elfBytes: 0 }), /invalid/);
});

test('a forged verifier cannot approve an in-flight disabled withdrawal', async () => {
  const c = { usdcWithdrawalReady: true, wallet: { cluster: 'mainnet' },
    W: { sol_usdc_withdrawal_version: () => 1 },
    verifyUsdcWithdrawal: () => { assert.fail('disabled approval must not call verifier'); } };
  await assert.rejects(approve(c, { id: 'synthetic', intent: approval }, 1), /unavailable/);
});

test('USDC reserved or spent notes do not alter the SOL balance breakdown', () => {
  const oldSol = { hash: key(30), amount: '4000' };
  const sol = { hash: key(31), amount: '3000', mint: '11111111111111111111111111111111' };
  const usdc = { hash: key(32), amount: '5250000', mint: CARD_USDC_MINT };
  const spl = { id: 'spl-draft', status: 'collecting', intent: approval, inputIds: [usdc.hash] };
  const solIntent = intentHex('withdraw', { ...fields, amount: 7000n });
  const legacy = { id: 'sol-draft', status: 'collecting', intent: solIntent, inputIds: [oldSol.hash,
    sol.hash] };
  assert.equal(heldLamports([spl, legacy], [oldSol, sol, usdc]), 7000n);
  assert.equal(spentLamports([{ ...spl, status: 'sent' }], [oldSol, sol, usdc]), 0n);
});

test('candidate PDA derivation agrees with the audited local SDK',
  { skip: !process.env.ZIGS_X402_MODULE_DIR }, async () => {
  const require = createRequire(resolve(process.env.ZIGS_X402_MODULE_DIR, 'package.json'));
  const kit = require('@solana/kit');
  const programAddress = 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL';
  const seeds = [new Uint8Array(32).fill(21), new Uint8Array(32).fill(22),
    new Uint8Array(32).fill(23)];
  assert.deepEqual(await deriveProgramAddress({ programAddress, seeds }),
    await kit.getProgramDerivedAddress({ programAddress, seeds }));
});


test('the USDC cluster follows the confirmed network and pool mode', () => {
  const c = { gid: 'synthetic', host: { netConfirmed: () => 'testnet' } };
  assert.equal(usdcPoolCluster(c), 'devnet');
  assert.equal(usdcPoolCluster({ ...c, wallet: { cluster: 'mainnet', mode: 'pool' } }), null);
  const main = { ...c, host: { netConfirmed: () => 'mainnet' },
    wallet: { cluster: 'mainnet', mode: 'pool' } };
  assert.equal(usdcPoolCluster(main), 'mainnet');
  assert.equal(usdcPoolCluster({ ...main, wallet: { cluster: 'mainnet', mode: 'plain' } }), null);
  assert.equal(usdcPoolCluster({ ...main, host: { netConfirmed: () => null } }), null);
});


test('canonical USDC mint bytes follow the confirmed network', () => {
  assert.equal(USDC_MINT_HEX, keyOfBase58(MAINNET_USDC_MINT));
  assert.equal(DEVNET_USDC_MINT_HEX, keyOfBase58(DEVNET_USDC_MINT));
  assert.equal(usdcMintHexForCluster('mainnet'), USDC_MINT_HEX);
  assert.equal(usdcMintHexForCluster('devnet'), DEVNET_USDC_MINT_HEX);
  assert.throws(() => usdcMintHexForCluster('unknown'), /unsupported/);
});
