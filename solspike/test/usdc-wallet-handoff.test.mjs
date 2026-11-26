// Local-only bridge: the wallet's synthetic two-seat approval must be accepted
// by the candidate program, and changed signatures or destinations must fail.
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const deploy = process.env.ZIGS_SVM_DEPLOY_DIR;
const selectedEnvironment = ['PATH', 'HOME', 'CARGO_HOME', 'RUSTUP_HOME', 'RUSTUP_TOOLCHAIN',
  'TMPDIR', 'SYSTEMROOT', 'SSL_CERT_FILE'];

function environment(vector, target) {
  const env = {};
  for (const name of selectedEnvironment) {
    if (process.env[name]) env[name] = process.env[name];
  }
  env.CARGO_NET_OFFLINE = 'true';
  env.ZIGS_SVM_DEPLOY_DIR = deploy;
  env.ZIGS_USDC_HANDOFF_PATH = vector;
  if (target) env.CARGO_TARGET_DIR = target;
  return env;
}

function cargo(args, vector, target) {
  const result = spawnSync('cargo', args, { cwd: root, env: environment(vector, target),
    encoding: 'utf8', timeout: 600_000, maxBuffer: 8 * 1024 * 1024 });
  if (result.error) throw new Error('Could not run the local Rust test toolchain');
  assert.equal(result.status, 0, 'The local wallet or program handoff test failed');
}

test('a two-device wallet approval reaches the USDC contract',
  { skip: !deploy && 'Requires locally built candidate and stub-pool programs',
    timeout: 1_200_000 },
  () => {
    for (const file of ['zigs_min_multisig.so', 'stub_pool.so']) {
      assert.ok(existsSync(join(deploy, file)), 'Build the local candidate and stub pool first');
    }
    const dir = mkdtempSync(join(tmpdir(), 'zigs-usdc-handoff-'));
    const vector = join(dir, 'public.bin');
    try {
      cargo(['test', '--release', '--locked', '--manifest-path', 'wasm-sol/Cargo.toml',
        '--test', 'usdc_withdrawal', 'two_seats_are_required_to_approve_the_usdc_execute'],
      vector, process.env.ZIGS_WASM_CARGO_TARGET);
      assert.ok(statSync(vector).size > 256, 'The wallet did not produce the synthetic handoff');
      cargo(['test', '--locked', '--manifest-path', 'sol-program/svm-tests/Cargo.toml',
        '--features', 'spl-usdc-candidate', '--test', 'spl_withdrawal',
        'wallet_two_seat_approval_executes_on_the_candidate_program', '--', '--ignored',
        '--test-threads', '1'], vector, process.env.ZIGS_SVM_CARGO_TARGET);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
