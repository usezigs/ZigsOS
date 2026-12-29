const text = new TextEncoder();
const SHARE = text.encode("Zigs_HardwareViewShare_v1\0");
const SEED = text.encode("Zigs_HardwareViewSeed_v1\0");
const CHAIN = new Map([["zcash", [1, 1]], ["solana", [2, 2]]]);
const SEATS = [1, 2, 3];
const MAX_ADDRESS_BYTES = 512;

function join(parts) {
  const size = parts.reduce((sum, part) => sum + part.length, 0);
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const part of parts) {
    bytes.set(part, offset);
    offset += part.length;
  }
  return bytes;
}

function field(value) {
  if (typeof value !== "string" || !/^[a-f0-9]{64}$/.test(value) || value === "0".repeat(64)) {
    throw new Error("Invalid hardware viewing context");
  }
  return Uint8Array.fromHex(value);
}

function context(binding) {
  const suite = CHAIN.get(binding.chain)?.[0];
  if (!suite) throw new Error("Unknown hardware wallet chain");
  return [
    Uint8Array.of(suite), field(binding.rosterHash), field(binding.ceremonyId),
    field(binding.transcriptHash),
  ];
}

function viewSecret(secret) {
  if (!(secret instanceof Uint8Array) || secret.length !== 32 || !secret.some(Boolean)) {
    throw new Error("Invalid viewing seed contribution");
  }
  return secret;
}

async function hash(parts) {
  const combined = join(parts);
  try {
    return new Uint8Array(await crypto.subtle.digest("SHA-256", combined));
  } finally {
    combined.fill(0);
  }
}

export async function hardwareViewingCommitment(binding, seat, secret) {
  if (!SEATS.includes(seat)) throw new Error("Invalid viewing seed signer");
  const encoded = await hash([SHARE, ...context(binding), Uint8Array.of(seat), viewSecret(secret)]);
  return encoded.toHex();
}

export async function hardwareViewingTranscript(binding, commitments) {
  if (!Array.isArray(commitments) || commitments.length !== 3) {
    throw new Error("Every signing seat must commit to a viewing secret");
  }
  return (await hash([SEED, ...context(binding), ...commitments.map(field)])).toHex();
}

/** Inputs come from verified commitments followed by authenticated encrypted peer reveals. */
export async function deriveHardwareViewingSeed(binding, orderedShares) {
  if (!Array.isArray(orderedShares) || orderedShares.length !== 3) {
    throw new Error("Every signing seat must contribute a viewing secret");
  }
  const scope = context(binding);
  const parts = orderedShares.map(({ commitment, secret }) => ({
    commitment: field(commitment), secret: viewSecret(secret),
  }));
  const material = join(parts.map(part => part.secret));
  const tag = join([SEED, ...scope, ...parts.map(part => part.commitment)]);
  try {
    const expected = await Promise.all(parts.map((_, index) =>
      hash([SHARE, ...scope, Uint8Array.of(SEATS[index]), material.subarray(index * 32,
        (index + 1) * 32)])));
    if (!expected.every((commitment, index) => commitment.toHex() ===
      parts[index].commitment.toHex())) {
      throw new Error("A viewing seed contribution changed after commitment");
    }
    const salt = await hash([tag]);
    const input = await crypto.subtle.importKey("raw", material, "HKDF", false, ["deriveBits"]);
    return new Uint8Array(await crypto.subtle.deriveBits({
      name: "HKDF", hash: "SHA-256", salt, info: tag,
    }, input, 256));
  } finally {
    material.fill(0);
  }
}

/** Use canonical addresses in shielded order for Zcash, public then private for Solana. */
export async function hardwareReceivingAddressesHash(chain, addresses) {
  const count = CHAIN.get(chain)?.[1];
  if (!count || !Array.isArray(addresses) || addresses.length !== count) {
    throw new Error("The hardware wallet returned the wrong receiving addresses");
  }
  const parts = addresses.flatMap(address => {
    if (typeof address !== "string" || !address.length || address.length > MAX_ADDRESS_BYTES
      || !/^[\x21-\x7e]+$/.test(address)) {
      throw new Error("Invalid hardware wallet address encoding");
    }
    const bytes = text.encode(address);
    return [Uint8Array.of(bytes.length >> 8, bytes.length & 0xff), bytes];
  });
  return (await hash(parts)).toHex();
}
