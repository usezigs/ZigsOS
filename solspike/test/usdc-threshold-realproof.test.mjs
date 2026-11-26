// Local-only rehearsal: actual two-seat wallet approvals, the candidate program,
// and a real privacy-pool proof run together in an in-memory Solana runtime.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { createConnection, createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const programDir = process.env.ZIGS_SVM_DEPLOY_DIR;
const prover = process.env.ZIGS_LOCAL_PROVER_BIN;
const keys = process.env.ZIGS_LOCAL_PROVER_KEYS;
const keyName = 'transfer_confidential_1_2.key';
const keySha256 = 'c0b5c1a1081136911a6ad5496fb989ed26d85b09e983a4d5048cff96e0833d85';
const permitted = ['PATH', 'HOME', 'CARGO_HOME', 'RUSTUP_HOME', 'RUSTUP_TOOLCHAIN', 'TMPDIR'];
const present = Boolean(programDir && prover && keys);

function inherited() {
  const env = {};
  for (const name of permitted) if (process.env[name]) env[name] = process.env[name];
  return env;
}

async function reservePort() {
  const server = createServer();
  await new Promise((done, fail) => server.once('error', fail).listen(0, '127.0.0.1', done));
  const { port } = server.address();
  await new Promise((done, fail) => server.close((error) => error ? fail(error) : done()));
  return port;
}

function launch(command, args, env) {
  const child = spawn(command, args, { cwd: root, env, stdio: 'ignore', detached: true });
  child.on('error', () => { child.localStartFailed = true; });
  return child;
}

function stop(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null || !child.pid) return;
  try { process.kill(-child.pid, 'SIGTERM'); } catch { child.kill('SIGTERM'); }
}

async function waitFor(predicate, child, label, limit = 180_000) {
  const deadline = Date.now() + limit;
  while (!await predicate()) {
    assert.ok(child.exitCode === null && child.signalCode === null && !child.localStartFailed,
      `${label} stopped before it was ready`);
    assert.ok(Date.now() < deadline, `${label} timed out`);
    await delay(100);
  }
}

function accepting(port) {
  return new Promise((done) => {
    const socket = createConnection({ host: '127.0.0.1', port });
    socket.setTimeout(200);
    socket.once('connect', () => { socket.destroy(); done(true); });
    const failed = () => { socket.destroy(); done(false); };
    socket.once('error', failed);
    socket.once('timeout', failed);
  });
}

async function finished(child, label) {
  await waitFor(() => child.exitCode !== null || child.signalCode !== null ||
    child.localStartFailed, child, label, 600_000);
  assert.equal(child.exitCode, 0, `${label} failed`);
}

test('two wallet approvals and a real USDC proof execute together locally',
  { skip: !present && 'Requires local candidate, pool, prover and pinned proving key',
    timeout: 1_200_000 }, async () => {
    for (const name of ['zigs_min_multisig.so', 'shielded_pool_program.so']) {
      assert.ok(existsSync(join(programDir, name)),
        'Build the local candidate and real pool first');
    }
    const key = readFileSync(join(keys, keyName));
    assert.equal(key.length, 9_268_304, 'The proving key size differs from the pinned key');
    assert.equal(createHash('sha256').update(key).digest('hex'), keySha256,
      'The proving key differs from the pinned key');
    const port = await reservePort();
    let metrics = await reservePort();
    while (metrics === port) metrics = await reservePort();
    const dir = mkdtempSync(join(tmpdir(), 'zigs-usdc-realproof-'));
    const env = { ...inherited(), CARGO_NET_OFFLINE: 'true',
      ZIGS_SVM_DEPLOY_DIR: programDir, ZIGS_USDC_REAL_HANDOFF_DIR: dir,
      ZOLANA_PROVER_URL: `http://127.0.0.1:${port}` };
    const proverEnv = { PATH: process.env.PATH ?? '', TMPDIR: tmpdir() };
    let service, signer, program;
    try {
      service = launch(prover, ['start', '--prover-address', `127.0.0.1:${port}`,
        '--metrics-address', `127.0.0.1:${metrics}`, '--keys-dir', keys,
        '--serve', 'transfer_confidential_1_2'], proverEnv);
      await waitFor(() => accepting(port), service, 'Local prover', 15_000);
      const signerEnv = { ...env };
      if (process.env.ZIGS_WASM_CARGO_TARGET) {
        signerEnv.CARGO_TARGET_DIR = process.env.ZIGS_WASM_CARGO_TARGET;
      }
      signer = launch('cargo', ['test', '--release', '--locked', '--manifest-path',
        'wasm-sol/Cargo.toml', '--test', 'usdc_withdrawal',
        'sign_synthetic_real_pool_digest_with_two_seats', '--', '--ignored', '--test-threads', '1'],
      signerEnv);
      await waitFor(() => existsSync(join(dir, 'group.bin')) &&
        statSync(join(dir, 'group.bin')).size === 32, signer, 'Synthetic signer');
      const programEnv = { ...env };
      if (process.env.ZIGS_SVM_CARGO_TARGET) {
        programEnv.CARGO_TARGET_DIR = process.env.ZIGS_SVM_CARGO_TARGET;
      }
      program = launch('cargo', ['test', '--locked', '--manifest-path',
        'sol-program/svm-tests/Cargo.toml', '--features', 'proofs,spl-usdc-candidate',
        '--test', 'replay', 'local_two_seat_signature_executes_the_real_usdc_proof',
        '--', '--ignored', '--test-threads', '1'], programEnv);
      await waitFor(() => program.exitCode !== null || program.signalCode !== null ||
        program.localStartFailed || (signer.exitCode !== null && signer.exitCode !== 0),
      program, 'Local program and pool', 600_000);
      assert.ok(signer.exitCode === null || signer.exitCode === 0, 'Synthetic wallet failed');
      await finished(program, 'Local program and pool');
      await finished(signer, 'Synthetic signer');
    } finally {
      stop(program);
      stop(signer);
      stop(service);
      rmSync(dir, { recursive: true, force: true });
    }
  });
