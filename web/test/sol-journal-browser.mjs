// Synthetic browser-only journal checks; no wallet profile, secrets or network calls.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const root = new URL('../', import.meta.url);
const url = 'https://fixture.example.invalid/';
const routeFixture = async (route) => {
  const target = new URL(route.request().url());
  if (target.origin !== new URL(url).origin) return route.abort();
  if (target.pathname === '/') return route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html>' });
  if (!/^\/(?:sol\/)?[a-z0-9-]+\.js$/.test(target.pathname)) return route.fulfill({ status: 404, body: '' });
  try { return route.fulfill({ status: 200, contentType: 'text/javascript', body: await readFile(new URL('.' + target.pathname, root)) }); }
  catch { return route.fulfill({ status: 404, body: '' }); }
};
let browser;
try {
  browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_EXECUTABLE || undefined });
  const context = await browser.newContext();
  await context.route('**/*', routeFixture);
  const a = await context.newPage(); const b = await context.newPage();
  const install = async (page, reload = false) => {
    if (reload) await page.reload(); else await page.goto(url);
    await page.evaluate(async () => {
      const mod = await import('/sol/submission-journal.js');
      const seatKey = (gid, seat) => `${gid}:${seat}`;
      let mem = {}, seats = [1, 2];
      const host = {
        memoryOnly: () => false, crossTabLockAvailable: () => typeof navigator.locks?.request === 'function',
        localSeats: () => seats, sec: (gid, seat) => mem[seatKey(gid, seat)] ?? {},
        submissionJournal: (gid) => mem[`journal:${gid}`] ?? {},
        putSubmissionJournalHeld: async (gid, journal) => {
          mem[`journal:${gid}`] = journal;
          try { localStorage.setItem("synthetic", JSON.stringify(mem)); return true; } catch { return false; }
        },
        exclusive: (name, fn) => navigator.locks.request('synthetic-' + name, fn),
        takeStored: async () => { mem = JSON.parse(localStorage.getItem('synthetic') || '{}'); },
        putSec: async (gid, seat, patch) => {
          mem[seatKey(gid, seat)] = { ...mem[seatKey(gid, seat)], ...patch };
          try { localStorage.setItem('synthetic', JSON.stringify(mem)); return true; } catch { return false; }
        },
      };
      window.fixture = { mod, setSeats: (value) => { seats = value; }, c: { host, opened: 1, gid: 'example-group', wallet: { cluster: 'devnet' },
        W: { sol_approval_digest: () => 'a'.repeat(64) } },
        ss: { id: 'example-session', account: 'example-account', body: 'example-body', digest: 'a'.repeat(64) } };
    });
  };
  await Promise.all([install(a), install(b)]);
  const call = (page, seat, digit) => page.evaluate(async ([seat, digit]) => {
    const { mod, c, ss } = window.fixture;
    return mod.claimSubmission(c, ss, { seat, txId: String(digit).repeat(64), at: 10 });
  }, [seat, digit]);
  const claims = await Promise.all([call(a, 1, 1), call(b, 2, 2)]);
  assert.equal(claims.filter((r) => r.created).length, 1);
  assert.equal(claims[0].entry.txId, claims[1].entry.txId);
  const saved = claims[0].entry.txId;
  const remainingSeat = claims[0].entry.seat === 1 ? 2 : 1;
  await install(a, true); // actual browser reload and fresh JavaScript bindings
  assert.equal(await a.evaluate(async (remainingSeat) => {
    const { mod, c, ss, setSeats } = window.fixture;
    setSeats([remainingSeat]); // the submitting seat is no longer locally available
    const first = await mod.readSubmission(c, ss);
    const retry = await mod.claimSubmission(c, ss, { seat: remainingSeat, txId: '3'.repeat(64), at: 11 });
    if (retry.created) throw new Error('seat removal enabled a new submission');
    return first.txId;
  }, remainingSeat), saved);
  await context.close();

  const quota = await browser.newContext();
  await quota.route('**/*', routeFixture);
  const page = await quota.newPage(); await install(page);
  const result = await page.evaluate(async () => {
    let blocked = false;
    let low = 0, high = 6_000_000;
    while (low < high) {
      const mid = Math.ceil((low + high) / 2);
      try { localStorage.setItem('synthetic-fill', 'x'.repeat(mid)); low = mid; }
      catch { high = mid - 1; }
    }
    const { mod, c, ss } = window.fixture;
    try { await mod.claimSubmission(c, ss, { seat: 1, txId: '1'.repeat(64), at: 10 }); }
    catch (e) { blocked = /Could not safely save/.test(e.message); }
    return { blocked, saved: localStorage.getItem('synthetic') };
  });
  assert.equal(result.blocked, true, 'a real storage quota failure blocks the claim');
  assert.equal(result.saved, null, 'quota failure leaves no persisted claim');
  await quota.close();
  console.log('sol-journal-browser: ok');
} finally {
  await browser?.close();
}
