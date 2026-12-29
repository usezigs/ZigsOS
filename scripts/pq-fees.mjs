// Offline ZIP 317 Revision 3 fixture. Only transparent and Ironwood contributions.
// No network selection, script validation, coin selection or fee authorization.
function count(value) {
  if (!Number.isSafeInteger(value) || value < 0) throw new RangeError("Invalid fixture count");
  return BigInt(value);
}

function ceiling(n, d) {
  return (n + d - 1n) / d;
}

// ZIP 273 includes the 36-byte outpoint, sequence and variant 0 sighash info.
export function pqInputBytes(scriptBytes) {
  const length = count(scriptBytes);
  if (length < 1n || length > 174080n) throw new RangeError("Invalid PQ script length");
  const prefix = length < 253n ? 1n : length <= 65535n ? 3n : 5n;
  return 36n + 4n + 2n + prefix + length;
}

export function draftFee(data) {
  const fields = ["legacyInputBytes", "legacyOutputBytes", "pqScriptBytes", "pqOutputs", "ironwoodActions"];
  if (Reflect.ownKeys(data).length !== fields.length || !fields.every(k => Object.hasOwn(data, k))
      || !Array.isArray(data.pqScriptBytes)) throw new TypeError("Unsupported fee fixture");
  let pqBytes = 0n;
  for (const size of data.pqScriptBytes) pqBytes += pqInputBytes(size);
  const inputs = ceiling(5n * count(data.legacyInputBytes) + pqBytes, 800n);
  const outputs = ceiling(count(data.legacyOutputBytes) + 42n * count(data.pqOutputs), 34n);
  const actions = (inputs > outputs ? inputs : outputs) + count(data.ironwoodActions);
  if (actions === 0n) throw new RangeError("Empty fixture");
  const fee = (actions < 2n ? 2n : actions) * 1000n;
  return { pqBytes, inputs, outputs, actions, fee };
}
