import {
  hardwarePairingMatchesRoster, hardwareRosterCode, hardwareRosterConsentBytes,
  verifyHardwareEnrollment,
} from "./roster.js";
import {
  inviteMatchesHardwareRoster, makeHardwareSetupInvite, openHardwareSetupInvite,
} from "./setup-invite.js";
import { connectHardwareSetupChannel } from "./setup-channel.js";
import { verifyLedgerTestPairingEvidence } from "./ledger-app.js";

const random = () => crypto.getRandomValues(new Uint8Array(32)).toHex();

function softwareMember(seat, identity, boxes) {
  return Object.freeze({ number: seat, kind: "software", identity: identity.publicKey,
    zcashBox: boxes.zcash.publicKey, solanaBox: boxes.solana.publicKey });
}

function ownsSeat(member, roster) {
  const seat = roster.seats[member.number - 1];
  return Object.keys(member).every(key => member[key] === seat?.[key]);
}

function pinRoster({ walletId, zcashCeremony, solanaCeremony, seats }) {
  const members = seats.map(({ number, kind, identity, zcashBox, solanaBox }) =>
    Object.freeze({ number, kind, identity, zcashBox, solanaBox }));
  return Object.freeze({ walletId, zcashCeremony, solanaCeremony, seats: Object.freeze(members) });
}

async function signRoster(identity, member, draft, code) {
  if (!draft || code !== draft.code || !ownsSeat(member, draft.roster)) {
    throw new Error("The confirmed roster does not match this software seat.");
  }
  const seat = member.number;
  const bytes = await hardwareRosterConsentBytes(draft.roster, seat);
  const signature = new Uint8Array(await crypto.subtle.sign("Ed25519", identity.privateKey, bytes));
  return Object.freeze({ seat, signature: signature.toHex() });
}

function setupLifetime(channel) {
  let closed = false;
  let pending = false;
  return {
    close() {
      closed = true;
      channel.close();
    },
    run(method) {
      return async (...args) => {
        if (closed || pending) throw new Error("This hardware setup cannot take another action.");
        pending = true;
        try {
          const result = await method(...args);
          if (closed) throw new Error("This hardware setup is closed.");
          return result;
        } finally { pending = false; }
      };
    },
  };
}

async function verifiedDraft(invite, member, { roster, pairing, evidence }, challenge) {
  if (!inviteMatchesHardwareRoster(invite, roster) || !ownsSeat(member, roster)
    || !hardwarePairingMatchesRoster(roster, pairing)
    || !await verifyLedgerTestPairingEvidence(pairing, evidence, challenge)) {
    throw new Error("The Ledger proof or proposed signing roster could not be verified.");
  }
  const pinned = pinRoster(roster);
  const { walletId, identity, zcashBox, solanaBox, seat } = pairing;
  const { signature } = evidence;
  return Object.freeze({ roster: pinned,
    pairing: Object.freeze({ walletId, identity, zcashBox, solanaBox, seat }),
    evidence: Object.freeze({ challenge, signature }), code: await hardwareRosterCode(pinned) });
}

export async function beginHardwareDesktopEnrollment({ walletId, identity, boxes, db, engine }) {
  const fragment = await makeHardwareSetupInvite(walletId, identity);
  const invite = await openHardwareSetupInvite(fragment);
  const desktop = softwareMember(1, identity, boxes);
  const channel = await connectHardwareSetupChannel({ invite, seat: 1, db, engine });
  const lifetime = setupLifetime(channel);
  let phone;
  let draft;
  let published = false;
  let consent;
  let verified;
  let finalized;

  async function readPhone() {
    if (!phone) phone = await channel.read("member");
    return phone?.challenge ?? null;
  }

  async function propose(pairing, evidence) {
    if (!phone) throw new Error("Connect the phone before reviewing the roster.");
    if (!draft) {
      const ledger = { number: pairing.seat, kind: "hardware", identity: pairing.identity,
        zcashBox: pairing.zcashBox, solanaBox: pairing.solanaBox };
      const roster = { walletId, zcashCeremony: random(), solanaCeremony: random(),
        seats: [desktop, phone.member, ledger] };
      draft = await verifiedDraft(invite, desktop, { roster, pairing, evidence }, phone.challenge);
    }
    if (!hardwarePairingMatchesRoster(draft.roster, pairing)
      || evidence.signature !== draft.evidence.signature
      || evidence.challenge !== draft.evidence.challenge) {
      throw new Error("The confirmed Ledger pairing changed.");
    }
    await channel.publish("roster", { roster: draft.roster, pairing: draft.pairing,
      evidence: draft.evidence });
    published = true;
    return Object.freeze({ roster: draft.roster, code: draft.code });
  }

  async function confirm(code) {
    if (!published || code !== draft.code) throw new Error("Check the roster code first.");
    if (!consent) consent = await signRoster(identity, desktop, draft, code);
  }

  async function collectConsents(ledger) {
    if (!consent || finalized) throw new Error("Confirm the roster before enrolling the Ledger.");
    if (verified) return verified.consents;
    const phoneConsent = await channel.read("consent");
    if (!phoneConsent) return null;
    const signatures = [consent, phoneConsent, ledger];
    verified = await verifyHardwareEnrollment(draft.roster, signatures, draft.pairing);
    return verified.consents;
  }

  async function finish(ledgerRosterHash) {
    if (!verified || verified.rosterHash !== ledgerRosterHash) {
      throw new Error("The Ledger did not verify the same signing roster.");
    }
    await channel.publish("enrollment", { signatures: verified.consents });
    finalized = true;
    return verified;
  }

  function ceremonyChannel() {
    if (!finalized) throw new Error("Complete enrollment before exchanging wallet keys.");
    return channel;
  }

  return Object.freeze({ fragment, readPhone: lifetime.run(readPhone),
    ceremonyChannel: lifetime.run(ceremonyChannel),
    propose: lifetime.run(propose), confirm: lifetime.run(confirm),
    collectConsents: lifetime.run(collectConsents), finish: lifetime.run(finish),
    close: lifetime.close });
}

export async function joinHardwarePhoneEnrollment({ fragment, identity, boxes, db, engine }) {
  const invite = await openHardwareSetupInvite(fragment);
  const phone = softwareMember(2, identity, boxes);
  const channel = await connectHardwareSetupChannel({ invite, seat: 2, db, engine });
  const lifetime = setupLifetime(channel);
  const challenge = random();
  let draft;
  let consent;
  let finalized;

  try { await channel.publish("member", { member: phone, challenge }); }
  catch (error) { lifetime.close(); throw error; }

  async function readRoster() {
    const record = await channel.read("roster");
    if (!record) return null;
    if (!draft) draft = await verifiedDraft(invite, phone, record, challenge);
    return Object.freeze({ roster: draft.roster, code: draft.code });
  }

  async function confirm(code) {
    if (!draft || code !== draft.code) throw new Error("Check the roster code first.");
    if (!consent) consent = await signRoster(identity, phone, draft, code);
    await channel.publish("consent", consent);
  }

  async function finish() {
    if (!consent || finalized) throw new Error("Confirm the roster on this phone first.");
    const record = await channel.read("enrollment");
    if (!record) return null;
    if (record.signatures?.[1]?.signature !== consent.signature) {
      throw new Error("The enrollment did not use this phone's roster consent.");
    }
    const saved = await verifyHardwareEnrollment(draft.roster, record.signatures, draft.pairing);
    finalized = true;
    return saved;
  }

  function ceremonyChannel() {
    if (!finalized) throw new Error("Complete enrollment before exchanging wallet keys.");
    return channel;
  }

  return Object.freeze({ readRoster: lifetime.run(readRoster), confirm: lifetime.run(confirm),
    ceremonyChannel: lifetime.run(ceremonyChannel),
    finish: lifetime.run(finish), close: lifetime.close });
}
