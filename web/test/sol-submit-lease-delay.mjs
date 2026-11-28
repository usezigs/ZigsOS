// A lease that expires before dispatch cannot authorize a send.
import assert from 'node:assert/strict';
import { approve } from '../sol/approve.js';
import { executionContext, readExecution } from '../sol/execution-journal.js';
import { c, ssOf, waitFor } from './sol-setup.mjs';
import { count, cur, forgetPairs, installTestGroup, proposedPay } from './sol-pay-rig.mjs';

await installTestGroup();

for (const expireAt of ['lease response', 'durable save']) {
  await forgetPairs();
  const id = await proposedPay();
  cur.id = id;
  const realTimer = performance.now.bind(performance);
  const store = c.host.solExecutionStore;
  const { doc } = c.host.sdb;
  const { run, save } = store;
  let locked = false, expired = false, finished = false, saves = 0;
  const expire = () => {
    performance.now = () => realTimer() + 61_000;
    expired = true;
  };

  store.run = function(scope, operation) {
    if (scope.digest !== ssOf(id)?.digest) return run.call(this, scope, operation);
    return run.call(this, scope, async () => {
      locked = true;
      try {
        return await operation();
      } finally {
        locked = false;
        if (expired) finished = true;
      }
    });
  };
  c.host.sdb.doc = (path) => {
    const ref = doc(path);
    if (expireAt !== 'lease response' || !path.endsWith('/' + id)) return ref;
    const spy = Object.create(ref);
    spy.acquire = async (options) => {
      const result = await ref.acquire(options);
      if (locked && options.ttlMs === 60_000 && result.acquired) expire();
      return result;
    };
    return spy;
  };
  store.save = function(scope, entry) {
    save.call(this, scope, entry);
    if (scope.digest === ssOf(id)?.digest) {
      saves++;
      if (expireAt === 'durable save') expire();
    }
  };

  const sends = count('send');
  try {
    await approve(c, ssOf(id), 1);
    await approve(c, ssOf(id), 2);
    await waitFor('lease expires during ' + expireAt, () => finished, 30_000);
    assert.equal(count('send'), sends, 'an already-expired lease cannot start a send');
    assert.equal(saves, expireAt === 'lease response' ? 0 : 1);
    assert.equal(readExecution(await executionContext(c, ssOf(id))), null,
      'an expired response cannot reserve an attempt and an unsent seal is released');
  } finally {
    performance.now = realTimer;
    c.host.sdb.doc = doc;
    store.run = run;
    store.save = save;
  }
}

console.log('sol-submit-lease-delay: ok');
process.exit(0);
