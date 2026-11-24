// The application supplies a trusted owner session and an issuer eligibility check.
// Local records contain the sealed signer and backup state, never provider credentials.
import { isAddress } from './sol/plain/guard.js';

const noPasskey = () => new Error('A supported passkey is required. Continue on a compatible device.');
const noEligibility = () => new Error('Confirm card eligibility before setting up a card account.');
const available = () => typeof globalThis.PublicKeyCredential === 'function' && !!globalThis.navigator?.credentials;
const checked = (value) => ['required', 'ineligible', 'eligible'].includes(value);

export function createCardOnboarding({ ownerId, accounts, readEligibility, getLink, beginLink, completeLink,
  canUsePasskey = available, signal } = {}) {
  if (typeof ownerId !== 'string' || !/^[a-zA-Z0-9:_-]{1,128}$/.test(ownerId)
    || !accounts || ![readEligibility, getLink, beginLink, completeLink, canUsePasskey].every((fn) => typeof fn === 'function')) {
    throw new Error('Sign in to continue setting up Cards.');
  }

  async function read() {
    signal?.throwIfAborted();
    const eligibility = await readEligibility();
    signal?.throwIfAborted();
    if (!checked(eligibility)) throw new Error('Could not confirm card eligibility. Try again.');
    if (eligibility !== 'eligible') return { state: 'eligibility', eligibility };
    const link = await getLink();
    if (link !== null && (link?.ownerId !== ownerId || !isAddress(link.payer))) {
      throw new Error('The verified card account could not be checked.');
    }
    const local = await accounts.read(ownerId);
    signal?.throwIfAborted();
    const payer = link?.payer ?? null;
    const state = payer && (local?.payer !== payer || !local.backupChecked) ? 'restore'
      : !local ? 'create' : !local.backupChecked ? 'backup' : !payer ? 'link' : 'ready';
    const previousDraft = state === 'restore' && local && local.payer !== payer ? local.payer : null;
    const supported = await canUsePasskey();
    signal?.throwIfAborted();
    return { eligibility, state: supported === true ? state : 'passkey-unavailable', payer,
      ...(previousDraft ? { previousDraft } : {}) };
  }

  async function requireState(...states) {
    const current = await read();
    signal?.throwIfAborted();
    if (current.state === 'eligibility') throw noEligibility();
    if (current.state === 'passkey-unavailable') throw noPasskey();
    if (!states.includes(current.state)) throw new Error('Check the current card account setup first.');
    return current;
  }

  async function proveLink(payer) {
    signal?.throwIfAborted();
    if (!isAddress(payer)) throw new Error('The card account could not be linked.');
    const challenge = await beginLink(payer);
    signal?.throwIfAborted();
    if (challenge?.payer !== payer) throw new Error('The card account link changed. Try again.');
    const proof = await accounts.signLink(ownerId, challenge, { signal });
    signal?.throwIfAborted();
    const linked = await completeLink(proof);
    signal?.throwIfAborted();
    if (linked?.ownerId !== ownerId || linked.payer !== payer) throw new Error('The card account could not be linked.');
  }

  return Object.freeze({
    read,
    async createAccount() {
      await requireState('create');
      await accounts.create(ownerId, { linkedPayer: null });
      return read();
    },
    async makeBackup(passphrase, confirmation) {
      await requireState('backup', 'link', 'ready');
      return accounts.makeBackup(ownerId, passphrase, confirmation);
    },
    async verifyBackup(file, passphrase) {
      await requireState('backup', 'link');
      await accounts.verifyBackup(ownerId, file, passphrase);
      return read();
    },
    async linkAccount() {
      await requireState('link');
      const local = await accounts.read(ownerId);
      await proveLink(local?.payer);
      return read();
    },
    async restoreAccount({ file, passphrase, preserveExistingDraft = false } = {}) {
      // A ready local record may need a new passkey after device access is lost.
      const current = await requireState('restore', 'ready');
      const result = await accounts.restore(ownerId, { file, passphrase,
        expectedPayer: current.payer, preserveExistingDraft });
      await proveLink(result.payer);
      return { ...await read(), ...(result.retainedDraftPayer ? { retainedDraftPayer: result.retainedDraftPayer } : {}) };
    },
  });
}
