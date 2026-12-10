const text = new TextEncoder();
const ROSTER_DOMAIN = text.encode("Zigs_HardwareRoster_v1\0");
const RECEIPT_DOMAIN = text.encode("Zigs_HardwareChainReady_v1\0");
const PROPOSAL_DOMAIN = text.encode("Zigs_HardwareProposal_v1\0");
const HEX = /^[0-9a-f]+$/;
const CHAIN = new Map([["zcash", 1], ["solana", 2]]);
const PATH = new Map([["shielded-zcash", 1], ["public-solana", 2], ["private-solana", 3]]);
const KIND = new Map([["software", 1], ["hardware", 2]]);
const PROFILE = Uint8Array.of(1, 2, 3); // Testnet/Devnet, threshold, seat count.

function bytes(value, length) {
  if (typeof value !== "string" || value.length !== length * 2 || !HEX.test(value)) {
    throw new Error("Invalid hardware protocol field");
  }
  const out = Uint8Array.fromHex(value);
  if (!out.some(byte => byte !== 0)) throw new Error("Empty hardware protocol field");
  return out;
}

function concatenate(...parts) {
  const size = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(size);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

function encodeSeat(seat, index) {
  const kind = KIND.get(seat?.kind);
  if (!kind || seat?.number !== index + 1) throw new Error("Invalid hardware roster seat");
  return concatenate(
    Uint8Array.of(seat.number, kind),
    bytes(seat.identity, 32),
    bytes(seat.zcashBox, 32),
    bytes(seat.solanaBox, 32),
  );
}

function checkRoster(roster) {
  if (!Array.isArray(roster.seats) || roster.seats.length !== 3
    || roster.seats.filter(seat => seat?.kind === "hardware").length !== 1) {
    throw new Error("Expected two software seats and one hardware seat");
  }
  const keys = roster.seats.flatMap(seat => [seat?.identity, seat?.zcashBox, seat?.solanaBox]);
  if (new Set(keys).size !== keys.length || roster.zcashCeremony === roster.solanaCeremony) {
    throw new Error("Hardware roster keys and ceremonies must be distinct");
  }
}

export function hardwareRosterBytes(roster) {
  checkRoster(roster);
  return concatenate(
    ROSTER_DOMAIN,
    PROFILE,
    bytes(roster.walletId, 10),
    bytes(roster.zcashCeremony, 32),
    bytes(roster.solanaCeremony, 32),
    ...roster.seats.map(encodeSeat),
  );
}

const digest = async data => new Uint8Array(await crypto.subtle.digest("SHA-256", data));

function chainReceipt(chain, receipt) {
  const code = CHAIN.get(chain);
  if (!code) throw new Error("Unknown hardware wallet chain");
  return concatenate(
    Uint8Array.of(code),
    bytes(receipt.publicPackageHash, 32),
    bytes(receipt.receivingAddressesHash, 32),
  );
}

/** Sign only after locally deriving and verifying both fields of this receipt. */
export async function hardwareChainReceiptBytes(roster, chain, receipt, seat) {
  if (seat !== 1 && seat !== 2 && seat !== 3) throw new Error("Invalid receipt signer");
  const encoded = chainReceipt(chain, receipt);
  const hash = await digest(hardwareRosterBytes(roster));
  return concatenate(RECEIPT_DOMAIN, hash, encoded, Uint8Array.of(seat));
}

/** The roster must already have been authenticated by the local signer's pairing check. */
export async function verifyHardwareChainReceipts(roster, chain, receipt, signatures) {
  if (!Array.isArray(signatures) || signatures.length !== 3) return false;
  try {
    const encoded = chainReceipt(chain, receipt);
    const rosterBytes = hardwareRosterBytes(roster);
    const signers = roster.seats.map((seat, index) => {
      const signed = signatures[index];
      if (signed?.seat !== index + 1) throw new Error("Missing hardware wallet receipt");
      return { identity: bytes(seat.identity, 32), signature: bytes(signed.signature, 64) };
    });
    const hash = await digest(rosterBytes);
    const valid = await Promise.all(signers.map(async ({ identity, signature }, index) => {
      const key = await crypto.subtle.importKey("raw", identity, "Ed25519", false, ["verify"]);
      const data = concatenate(RECEIPT_DOMAIN, hash, encoded, Uint8Array.of(index + 1));
      return crypto.subtle.verify("Ed25519", key, signature, data);
    }));
    return valid.every(Boolean);
  } catch {
    return false;
  }
}

function selectedSeats(pair) {
  if (!Array.isArray(pair) || pair.length !== 2) throw new Error("Select two signing seats");
  const [first, second] = pair;
  if (!Number.isInteger(first) || !Number.isInteger(second)
    || first < 1 || first >= second || second > 3) {
    throw new Error("Invalid hardware proposal signing seats");
  }
  return Uint8Array.of(first, second);
}

/** Scope authenticated by the proposal writer and checked before any signer creates a nonce. */
export async function hardwareProposalScopeBytes(roster, proposal) {
  const path = PATH.get(proposal.path);
  if (!path) throw new Error("Unsupported hardware proposal path");
  const fields = concatenate(
    Uint8Array.of(path),
    bytes(proposal.proposalId, 32),
    bytes(proposal.attemptId, 32),
    bytes(proposal.groupKeyHash, 32),
    bytes(proposal.transactionDigest, 32),
    selectedSeats(proposal.pair),
  );
  return concatenate(PROPOSAL_DOMAIN, await digest(hardwareRosterBytes(roster)), fields);
}
