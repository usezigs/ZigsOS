const rounds = [
  ["beginDkg", "broadcast", 0],
  ["advanceDkg", "contribution", 1],
  ["finishDkg", "key-package", 1],
  ["beginViewing", "view-commitment", 0],
  ["revealViewing", "view-reveal", 1],
  ["finishViewing", "receipt", 1],
  ["finalize", "chain-confirmation", 1],
];

export async function waitForPeer(channel, slot, signal, guard) {
  while (true) {
    guard?.();
    signal.throwIfAborted();
    const record = await channel.read(slot);
    signal.throwIfAborted();
    if (record !== null) return record;
    await new Promise(resolve => setTimeout(resolve, 250));
  }
}

/** The desktop can request only the next round and receives only its public or sealed reply. */
export function createRelayCeremonyPeer({ channel, chain, signal }) {
  let next = 0;
  let pending = false;
  function round(index, phase, count) {
    return async (...args) => {
      signal.throwIfAborted();
      if (pending || index !== next || args.length !== count) {
        throw new Error("The phone is waiting for a different key exchange step.");
      }
      pending = true;
      const slot = chain + "/" + phase;
      try {
        await channel.publish(slot, { args });
        const reply = await waitForPeer(channel, slot, signal);
        if (!Object.hasOwn(reply, "value") || Object.keys(reply).length !== 1) {
          throw new Error("The phone's key exchange reply is invalid.");
        }
        next += 1;
        return reply.value ?? undefined;
      } finally { pending = false; }
    };
  }
  return Object.freeze(Object.fromEntries(rounds.map(([method, phase, count], index) =>
    [method, round(index, phase, count)])));
}

/** The phone holds its own participant and never receives a request to export key material. */
export async function runRelaySoftwareSeat({ channel, chain, participant, signal }) {
  for (const [method, phase, count] of rounds) {
    const slot = chain + "/" + phase;
    const request = await waitForPeer(channel, slot, signal);
    const { args } = request;
    if (!Array.isArray(args) || args.length !== count || Object.keys(request).length !== 1) {
      throw new Error("The desktop's key exchange request is invalid.");
    }
    const value = await participant[method](...args);
    signal.throwIfAborted();
    await channel.publish(slot, { value: value ?? null });
  }
}
