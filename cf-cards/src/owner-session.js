// Per-user Ed25519 challenge-response owner authentication for the standalone Cards Worker.
// Each user proves ownership of their Ed25519 keypair and receives an isolated HttpOnly cookie.
import { keyOfBase58 } from '../../web/sol/docs.js';
import { base64Bytes, isAddress, toBase64 } from '../../web/sol/plain/guard.js';
import { verifyWalletSignatureStrict } from './solana-v0-message.js';

const CHALLENGE_TTL_MS = 5 * 60 * 1000;
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const COOKIE_NAME = 'zigs_cards_sid';
const encode = new TextEncoder();
const decode = new TextDecoder('utf-8', { fatal: true });

const toHex = (bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
const toBase64Url = (bytes) => toBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

function fromBase64Url(value) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]+$/.test(value)) return null;
  const pad = value.length % 4 === 0 ? '' : '='.repeat(4 - (value.length % 4));
  return base64Bytes(value.replace(/-/g, '+').replace(/_/g, '/') + pad);
}

async function importHmacKey(rawSecret) {
  if (!(rawSecret instanceof Uint8Array) || rawSecret.length !== 32) {
    throw new Error('CARDS_SESSION_SECRET must be a 32-byte base64 secret.');
  }
  return crypto.subtle.importKey('raw', rawSecret, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}

async function signToken(hmacKey, payload) {
  const body = toBase64Url(encode.encode(JSON.stringify(payload)));
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', hmacKey, encode.encode(body)));
  return `${body}.${toBase64Url(sig)}`;
}

async function verifyToken(hmacKey, token) {
  if (typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const sig = fromBase64Url(parts[1]);
  if (!sig || sig.length !== 32) return null;
  const ok = await crypto.subtle.verify('HMAC', hmacKey, sig, encode.encode(parts[0]));
  if (!ok) return null;
  const raw = fromBase64Url(parts[0]);
  if (!raw) return null;
  try {
    return JSON.parse(decode.decode(raw));
  } catch {
    return null;
  }
}

export function ownerSessionMessage({ origin, ownerPubkey, nonce, expiresAt }) {
  return [
    'Zigs Cards session sign-in',
    `Origin: ${origin}`,
    `Account: ${ownerPubkey}`,
    `Nonce: ${nonce}`,
    `Expires: ${new Date(expiresAt).toISOString()}`,
  ].join('\n');
}

function readCookie(request, name) {
  const header = request.headers.get('cookie');
  if (!header) return null;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    if (part.slice(0, idx).trim() === name) return part.slice(idx + 1).trim();
  }
  return null;
}

function cookieHeader(value, { secure, maxAge }) {
  const parts = [
    `${COOKIE_NAME}=${value}`,
    'Path=/api/cards',
    'HttpOnly',
    `Max-Age=${maxAge}`,
    secure ? 'Secure' : null,
    'SameSite=Strict',
  ].filter(Boolean);
  return parts.join('; ');
}

export async function createOwnerSessionAuth({ secretBytes, origin, now = Date.now }) {
  const hmacKey = await importHmacKey(secretBytes);
  const isSecure = origin.startsWith('https://');

  async function authenticate(request) {
    const token = readCookie(request, COOKIE_NAME);
    if (!token) return null;
    const payload = await verifyToken(hmacKey, token);
    if (!payload || payload.kind !== 'session' || payload.origin !== origin
      || !Number.isSafeInteger(payload.exp) || payload.exp <= now()
      || typeof payload.ownerId !== 'string' || typeof payload.sessionId !== 'string') {
      return null;
    }
    return { ownerId: payload.ownerId, sessionId: payload.sessionId };
  }

  async function handleChallenge(request) {
    const body = await request.json().catch(() => null);
    const ownerPubkey = body?.ownerPubkey;
    if (!isAddress(ownerPubkey)) return Response.json({ error: 'invalid_request' }, { status: 400 });
    const issuedAt = now();
    const expiresAt = issuedAt + CHALLENGE_TTL_MS;
    const nonceBytes = crypto.getRandomValues(new Uint8Array(16));
    const nonceId = toHex(nonceBytes);
    const challengeToken = await signToken(hmacKey, {
      kind: 'challenge', origin, ownerPubkey, nonceId, exp: expiresAt,
    });
    const message = ownerSessionMessage({ origin, ownerPubkey, nonce: nonceId, expiresAt });
    return Response.json({ nonce: challengeToken, nonceId, message, expiresAt }, {
      headers: { 'cache-control': 'no-store' },
    });
  }

  async function handleVerify(request) {
    const body = await request.json().catch(() => null);
    const { ownerPubkey, nonce, signature } = body ?? {};
    if (!isAddress(ownerPubkey) || typeof nonce !== 'string' || typeof signature !== 'string') {
      return Response.json({ error: 'invalid_request' }, { status: 400 });
    }
    const challenge = await verifyToken(hmacKey, nonce);
    if (!challenge || challenge.kind !== 'challenge' || challenge.origin !== origin
      || challenge.ownerPubkey !== ownerPubkey || challenge.exp <= now()) {
      return Response.json({ error: 'unauthenticated' }, { status: 401 });
    }
    const sigBytes = /^[0-9a-f]{128}$/i.test(signature)
      ? Uint8Array.from(signature.match(/../g), (p) => Number.parseInt(p, 16))
      : base64Bytes(signature);
    if (!sigBytes || sigBytes.length !== 64) {
      return Response.json({ error: 'unauthenticated' }, { status: 401 });
    }
    const msg = ownerSessionMessage({
      origin, ownerPubkey, nonce: challenge.nonceId, expiresAt: challenge.exp,
    });
    const pubHex = keyOfBase58(ownerPubkey);
    const valid = await verifyWalletSignatureStrict(pubHex, encode.encode(msg), toHex(sigBytes));
    if (!valid) return Response.json({ error: 'unauthenticated' }, { status: 401 });

    const ownerId = `ed25519:${ownerPubkey}`;
    const sessionId = `sess_${toHex(crypto.getRandomValues(new Uint8Array(12)))}`;
    const expiresAt = now() + SESSION_TTL_MS;
    const sessionToken = await signToken(hmacKey, {
      kind: 'session', origin, ownerId, sessionId, exp: expiresAt,
    });
    return Response.json({ ownerId, sessionId, expiresAt }, {
      headers: {
        'cache-control': 'no-store',
        'set-cookie': cookieHeader(sessionToken, {
          secure: isSecure, maxAge: Math.floor(SESSION_TTL_MS / 1000),
        }),
      },
    });
  }

  function handleLogout() {
    return Response.json({ signedOut: true }, {
      headers: {
        'cache-control': 'no-store',
        'set-cookie': cookieHeader('', { secure: isSecure, maxAge: 0 }),
      },
    });
  }

  return Object.freeze({ authenticate, handleChallenge, handleVerify, handleLogout });
}
