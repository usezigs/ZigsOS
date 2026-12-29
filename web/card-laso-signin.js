import { base58 } from './sol/docs.js';
import { isAddress, toBase64 } from './sol/plain/guard.js';

export const CARD_SOLANA_CHAIN = 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp';
const URI = 'https://laso.finance/auth';
const STATEMENT = 'Sign in to Laso Finance';
const DATE = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/;
const SIGN_IN_FIELDS = new Set(['domain', 'uri', 'version', 'nonce', 'issuedAt', 'expirationTime', 'statement', 'resources']);
const parseDate = (value) => typeof value === 'string' && DATE.test(value) ? Date.parse(value) : NaN;

// Narrow CAIP-122 Solana profile observed on Laso's unsigned /auth response.
export function lasoCardSignIn(challenge, payer, now) {
  const info = challenge?.info ?? {};
  const { domain, uri, version, nonce, issuedAt, expirationTime, statement, resources } = info;
  const issued = parseDate(issuedAt), expires = parseDate(expirationTime);
  const supportsSolana = Array.isArray(challenge?.supportedChains) && challenge.supportedChains
    .some((chain) => chain?.chainId === CARD_SOLANA_CHAIN && chain.type === 'ed25519');
  if (!supportsSolana || Object.keys(info).some((field) => !SIGN_IN_FIELDS.has(field))
    || !isAddress(payer) || !Number.isSafeInteger(now) || domain !== 'laso.finance'
    || uri !== URI || version !== '1' || statement !== STATEMENT || !Array.isArray(resources)
    || resources.length !== 1 || resources[0] !== URI || typeof nonce !== 'string' || !/^[a-zA-Z0-9]{8,128}$/.test(nonce)
    || !Number.isFinite(issued) || !Number.isFinite(expires) || issued > now + 5_000
    || expires <= now || expires <= issued || expires - issued > 300_000) {
    throw new Error('The Laso sign-in request could not be verified.');
  }
  const fields = { domain, address: payer, statement, uri, version, chainId: CARD_SOLANA_CHAIN,
    type: 'ed25519', nonce, issuedAt, expirationTime, resources: [URI] };
  const heading = `${domain} wants you to sign in with your Solana account:\n${payer}\n\n${statement}`;
  const details = [`URI: ${uri}`, `Version: ${version}`, `Chain ID: ${CARD_SOLANA_CHAIN.slice(7)}`,
    `Nonce: ${nonce}`, `Issued At: ${issuedAt}`, `Expiration Time: ${expirationTime}`, 'Resources:', `- ${URI}`];
  return { expires, fields, message: `${heading}\n\n${details.join('\n')}` };
}

export function lasoCardSignInHeader(fields, signature) {
  const hex = Array.from(signature, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return toBase64(new TextEncoder().encode(JSON.stringify({ ...fields, signature: base58(hex) })));
}
