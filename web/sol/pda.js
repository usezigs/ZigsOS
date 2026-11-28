// Solana's address derivation for the checked candidate withdrawal. The wallet
// verifier and approvals program repeat these checks independently.
import { base58 } from './docs.js';
import { base58Bytes, isAddress } from './plain/guard.js';

const P = 2n ** 255n - 19n;
const marker = new TextEncoder().encode('ProgramDerivedAddress');

function power(base, exponent) {
  let out = 1n;
  for (let factor = base; exponent > 0n; exponent >>= 1n, factor = factor * factor % P) {
    if (exponent & 1n) out = out * factor % P;
  }
  return out;
}

const D = (P - 121665n) * power(121666n, P - 2n) % P;

export function isEd25519Point(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length !== 32) return false;
  let y = BigInt(bytes[31] & 127);
  for (let index = 30; index >= 0; index -= 1) y = y * 256n + BigInt(bytes[index]);
  y %= P;
  const squared = y * y % P;
  const denominator = (D * squared + 1n) % P;
  if (denominator === 0n) return false;
  const xSquared = ((squared + P - 1n) * power(denominator, P - 2n)) % P;
  return xSquared === 0n || power(xSquared, (P - 1n) / 2n) === 1n;
}

export async function deriveProgramAddress({ programAddress, seeds }) {
  if (!isAddress(programAddress) || !Array.isArray(seeds) || seeds.length > 15
    || seeds.some((seed) => !(seed instanceof Uint8Array) || seed.length > 32)) {
    throw new Error('Could not derive the Solana program address.');
  }

  const size = seeds.reduce((sum, seed) => sum + seed.length, 0);
  const preimage = new Uint8Array(size + 1 + 32 + marker.length);
  let offset = 0;
  for (const seed of seeds) {
    preimage.set(seed, offset);
    offset += seed.length;
  }
  preimage.set(base58Bytes(programAddress), size + 1);
  preimage.set(marker, size + 33);
  for (let bump = 255; bump >= 0; bump -= 1) {
    preimage[size] = bump;
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', preimage));
    if (!isEd25519Point(hash)) return [base58(Array.from(hash, (byte) => byte.toString(16).padStart(2, '0')).join('')), bump];
  }
  throw new Error('Could not derive the Solana program address.');
}
