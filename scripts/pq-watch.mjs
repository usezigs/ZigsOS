// Offline model for one authenticated Revision 2 UIVK source, after container decoding.
// Account labels are fixture boundaries only. No issuance, UFVK handling or persistence.
import { Buffer } from 'node:buffer';

function requireValid(ok) {
  if (!ok) throw new Error('inconsistent PQ watch export');
}

export function watchFixture(account) {
  requireValid(typeof account === 'string' && account.length > 0);
  let watched = new Set(), byIndex = new Map(), byReceiver = new Map();

  function merge({ network, source, pqIvk, mapping, legacyTransparent = false }) {
    requireValid(network === 'regtest' && source === account);
    requireValid(Buffer.isBuffer(pqIvk) && pqIvk.length > 0 && pqIvk.length % 33 === 0);
    const count = pqIvk.length / 33;
    const implicit = mapping === undefined;
    requireValid(implicit ? legacyTransparent === false :
      Buffer.isBuffer(mapping) && mapping.length % 8 === 0 && mapping.length / 8 <= count);

    const list = Array.from({ length: count }, (_, i) =>
      pqIvk.toString('hex', 33 * i, 33 * (i + 1)));
    const indexes = new Map(byIndex), receivers = new Map(byReceiver);
    const positions = new Set();
    let previous = -1;
    for (let k = 0; k < (implicit ? count : mapping.length / 8); k++) {
      const j = implicit ? k : mapping.readUInt32LE(8 * k);
      const i = implicit ? k : mapping.readUInt32LE(8 * k + 4);
      requireValid(j > previous && j < 2 ** 31 && i < count && !positions.has(i));
      positions.add(i);
      previous = j;
      const receiver = list[i];
      requireValid(!indexes.has(j) || indexes.get(j) === receiver);
      requireValid(!receivers.has(receiver) || receivers.get(receiver) === j);
      indexes.set(j, receiver);
      receivers.set(receiver, j);
    }
    // Commit both unions only after the final record passes.
    watched = new Set([...watched, ...list]);
    byIndex = indexes;
    byReceiver = receivers;
  }

  return {
    merge,
    counts: () => [watched.size, byIndex.size],
    monitors: receiver => watched.has(receiver.toString('hex')),
    recordedPair: (index, receiver) => byIndex.get(index) === receiver.toString('hex'),
  };
}
