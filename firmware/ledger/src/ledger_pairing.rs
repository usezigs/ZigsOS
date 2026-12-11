use ledger_device_sdk::{
    ecc::{edwards::Ed25519, ECPrivateKey, Secret},
    io::{Command, Reply, StatusWords},
    nbgl::{Field, NbglHomeAndSettings, NbglReview},
    random,
};
use ledger_secure_sdk_sys::{cx_x25519, CX_OK};
use zigs_ledger::{
    pairing::{PairingRequest, KEY_SIZE, TRANSCRIPT_SIZE},
    solana_private::PublicCrypto,
};

use crate::ledger_public_crypto::LedgerPublicCrypto;

const BAD_DATA: Reply = Reply(0x6a80);
const FAILED: Reply = Reply(0x6f00);
const MISSING: Reply = Reply(0x6982);

/// Volatile device-only state for the pairing proof in the feasibility image. This image
/// does not enroll wallet shares. A restart always invalidates this pairing.
pub struct Pending {
    transcript: [u8; TRANSCRIPT_SIZE],
    digest: [u8; 32],
    identity: ECPrivateKey<32, 'E'>,
    #[cfg(feature = "frost-reference")]
    pub(crate) request: PairingRequest,
    #[cfg(feature = "frost-reference")]
    pub(crate) public_keys: [[u8; 32]; 3],
    #[cfg(all(feature = "zcash-review", feature = "solana-viewing"))]
    identity_seed: Secret<32>,
    _peer_keys: [Secret<32>; 2],
}

pub fn prepare(command: Command, active: &mut Option<Pending>) {
    *active = None;
    let Ok(request) = PairingRequest::decode(command.get_data()) else {
        let _ = command.reply(&[], BAD_DATA);
        return;
    };
    match make_pair(request) {
        Ok((candidate, keys)) => {
            *active = Some(candidate);
            if command.reply(&keys, StatusWords::Ok).is_err() {
                *active = None;
            }
        }
        Err(()) => {
            let _ = command.reply(&[], FAILED);
        }
    }
}

pub fn confirm(
    command: Command,
    active: &mut Option<Pending>,
    home: &mut NbglHomeAndSettings,
) -> Option<Pending> {
    let Some(candidate) = active.take() else {
        let _ = command.reply(&[], MISSING);
        return None;
    };
    if command.get_data() != candidate.digest {
        let _ = command.reply(&[], BAD_DATA);
        return None;
    }
    let comm = command.into_comm();
    let code = fingerprint(&candidate.digest);
    let allowed = NbglReview::new()
        .titles(
            "Pair a test device",
            "Compare the code in Zigs.",
            "Confirm pairing",
        )
        .show(
            comm,
            &[
                Field {
                    name: "Signing rule",
                    value: "Any 2 of 3 devices",
                },
                Field {
                    name: "Networks",
                    value: "Zcash Testnet / Solana Devnet",
                },
                Field {
                    name: "Pairing code",
                    value: &code,
                },
            ],
        );
    let confirmed = if allowed {
        match candidate.identity.sign(&candidate.transcript) {
            Ok((signature, 64)) => comm.send(&signature, StatusWords::Ok).is_ok(),
            _ => {
                let _ = comm.send(&[], FAILED);
                false
            }
        }
    } else {
        let _ = comm.send(&[], StatusWords::UserCancelled);
        false
    };
    home.show_and_return();
    confirmed.then_some(candidate)
}

#[cfg(feature = "frost-reference")]
impl Pending {
    pub fn consent(&self, hash: &[u8; 32]) -> Result<[u8; 64], ()> {
        let bytes = zigs_ledger::roster_consent::consent_bytes(hash, self.request.seat());
        self.sign_record(&bytes)
    }

    pub(crate) fn sign_record(&self, local_record: &[u8]) -> Result<[u8; 64], ()> {
        let (signature, length) = self.identity.sign(local_record).map_err(|_| ())?;
        if length != 64 {
            return Err(());
        }
        Ok(signature)
    }

    #[cfg(all(feature = "zcash-review", feature = "solana-viewing"))]
    pub(crate) fn identity_seed(&self) -> &[u8] {
        self.identity_seed.as_ref()
    }

    pub(crate) fn peer_key(&self, suite: zigs_ledger::dkg_box::Suite) -> &Secret<32> {
        &self._peer_keys[suite as usize - 1]
    }
}

fn make_pair(request: PairingRequest) -> Result<(Pending, [u8; KEY_SIZE]), ()> {
    if !x25519_reference_matches() || !crate::ledger_dkg_crypto::known_answer() {
        return Err(());
    }
    #[cfg(feature = "frost-reference")]
    if !crate::ledger_dkg_crypto::peer::shared_key_reference() {
        return Err(());
    }
    let identity_seed = random_key()?;
    let identity = Ed25519::from(identity_seed.as_ref());
    let peer = [random_key()?, random_key()?];
    let keys = [
        identity_key(&identity)?,
        x25519(&peer[0])?,
        x25519(&peer[1])?,
    ];
    let transcript = request.transcript(&keys).map_err(|_| ())?;
    let digest = LedgerPublicCrypto.sha256(&[&transcript]).map_err(|_| ())?;
    let mut public = [0; KEY_SIZE];
    for (field, key) in public.chunks_exact_mut(32).zip(keys) {
        field.copy_from_slice(&key);
    }
    Ok((
        Pending {
            transcript,
            digest,
            identity,
            #[cfg(feature = "frost-reference")]
            request,
            #[cfg(feature = "frost-reference")]
            public_keys: keys,
            #[cfg(all(feature = "zcash-review", feature = "solana-viewing"))]
            identity_seed,
            _peer_keys: peer,
        },
        public,
    ))
}

fn random_key() -> Result<Secret<32>, ()> {
    let mut key = Secret::new();
    random::rand_bytes(key.as_mut());
    if key.as_ref().iter().all(|byte| *byte == 0) {
        return Err(());
    }
    Ok(key)
}

fn identity_key(key: &ECPrivateKey<32, 'E'>) -> Result<[u8; 32], ()> {
    let public = key.public_key().map_err(|_| ())?;
    if public.keylength != 65 || public.pubkey[0] != 4 {
        return Err(());
    }
    let mut y: [u8; 32] = public.pubkey[33..].try_into().map_err(|_| ())?;
    y.reverse();
    y[31] |= (public.pubkey[32] & 1) << 7;
    Ok(y)
}

// RFC 7748 section 6.1, a public vector for the SDK byte order.
fn x25519_reference_matches() -> bool {
    const SCALAR: [u8; 32] = [
        0x77, 0x07, 0x6d, 0x0a, 0x73, 0x18, 0xa5, 0x7d, 0x3c, 0x16, 0xc1, 0x72, 0x51, 0xb2, 0x66,
        0x45, 0xdf, 0x4c, 0x2f, 0x87, 0xeb, 0xc0, 0x99, 0x2a, 0xb1, 0x77, 0xfb, 0xa5, 0x1d, 0xb9,
        0x2c, 0x2a,
    ];
    const EXPECTED: [u8; 32] = [
        0x85, 0x20, 0xf0, 0x09, 0x89, 0x30, 0xa7, 0x54, 0x74, 0x8b, 0x7d, 0xdc, 0xb4, 0x3e, 0xf7,
        0x5a, 0x0d, 0xbf, 0x3a, 0x0d, 0x26, 0x38, 0x1a, 0xf4, 0xeb, 0xa4, 0xa9, 0x8e, 0xaa, 0x9b,
        0x4e, 0x6a,
    ];
    x25519_bytes(&SCALAR) == Ok(EXPECTED)
}

fn x25519(key: &Secret<32>) -> Result<[u8; 32], ()> {
    x25519_bytes(key.as_ref())
}

fn x25519_bytes(key: &[u8]) -> Result<[u8; 32], ()> {
    // The SDK expects the Montgomery u-coordinate as a big-endian integer. RFC 7748
    // encodes the public result little-endian. The secret bytes stay inside the app.
    let mut public = [0; 32];
    public[31] = 9;
    if unsafe { cx_x25519(public.as_mut_ptr(), key.as_ptr(), key.len()) } != CX_OK {
        return Err(());
    }
    public.reverse();
    Ok(public)
}

pub(crate) fn fingerprint(digest: &[u8; 32]) -> alloc::string::String {
    const HEX: &[u8; 16] = b"0123456789ABCDEF";
    let mut text = alloc::string::String::with_capacity(39);
    for (index, word) in digest[..16].chunks_exact(2).enumerate() {
        if index != 0 {
            text.push(' ');
        }
        for byte in word {
            text.push(HEX[(byte >> 4) as usize] as char);
            text.push(HEX[(byte & 0x0f) as usize] as char);
        }
    }
    text
}
