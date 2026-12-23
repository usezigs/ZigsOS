import test from 'node:test';
import assert from 'node:assert/strict';
import { watchFixture } from './pq-watch.mjs';

const a = Buffer.alloc(33), b = Buffer.alloc(33, 1), c = Buffer.alloc(33);
c[0] = 255;
const item = (list, mapping) => ({
  source: 'fixture', network: 'regtest', pqIvk: Buffer.concat(list), mapping,
});
function records(...words) {
  const data = Buffer.alloc(words.length * 4);
  words.forEach((value, i) => data.writeUInt32LE(value, 4 * i));
  return data;
}

test('empty mapping watches all receivers without recording any index', () => {
  const w = watchFixture('fixture');
  w.merge(item([a, b], records()));
  assert.deepEqual(w.counts(), [2, 0]);
  assert.ok(w.monitors(b));
  w.merge(item([a]));
  assert.ok(w.recordedPair(0, a));
  assert.deepEqual(w.counts(), [2, 1]);
});

test('overlapping exports rebase positions locally and retain unknown schemes', () => {
  const inputs = [item([a, b]), item([c, a], records(0, 1, 0x7fffffff, 0))];
  for (const order of [inputs, inputs.slice().reverse()]) {
    const w = watchFixture('fixture');
    for (const data of [...order, ...order]) w.merge(data);
    assert.deepEqual(w.counts(), [3, 3]);
    assert.ok(w.recordedPair(0x7fffffff, c));
    assert.ok(w.recordedPair(1, b));
    assert.ok(!w.recordedPair(0, c));
  }
});

test('conflicts abort both unions even after a valid first record', () => {
  const w = watchFixture('fixture');
  w.merge(item([a], records(9, 0)));
  for (const bad of [item([b, c], records(0, 0, 9, 1)), item([b, a]), item([c, c])]) {
    assert.throws(() => w.merge(bad), /inconsistent/);
    assert.deepEqual(w.counts(), [1, 1]);
    assert.ok(w.recordedPair(9, a));
  }
});

test('reject malformed mapping bytes, legacy ambiguity and foreign sources', () => {
  const w = watchFixture('fixture');
  for (const data of [
    item([]), item([a.subarray(1)]), item([a], records(1)), item([a], null),
    item([a], records(0x80000000, 0)), item([a], records(0, 1)),
    item([a, b], records(0, 1, 1, 1)), item([a, b], records(1, 1, 0, 0)),
    item([a, b], records(1, 0, 1, 1)), { ...item([a]), legacyTransparent: true },
    { ...item([a]), network: 'mainnet' }, { ...item([a]), source: 'other' },
  ]) assert.throws(() => w.merge(data), /inconsistent/);
  assert.deepEqual(w.counts(), [0, 0]);
});
