use alloc::vec::Vec;
use ledger_device_sdk::{ecc::Secret, random::LedgerRng};
use zigs_ledger::{
    dkg_box::{Scope, Suite},
    dkg_records::{Ceremony, Contribution, HEADER_BYTES, ROUND_ONE_BYTES, ROUND_TWO_BYTES},
    frost_dkg::{Orchard, Outgoing, RoundOne, RoundTwo, Solana},
    roster::{Roster, ROSTER_SIZE},
    solana_private::PublicCrypto,
    Instruction,
};

use crate::{
    ledger_dkg_crypto::peer, ledger_pairing::Pending, ledger_public_crypto::LedgerPublicCrypto,
    ledger_roster::TestIdentityVerifier,
};

const SIGNATURE_BYTES: usize = 64;
const BROADCAST_BYTES: usize = HEADER_BYTES + ROUND_ONE_BYTES;
type SignedPacket = [u8; ROUND_TWO_BYTES + SIGNATURE_BYTES];

#[cfg(all(feature = "zcash-review", feature = "solana-viewing"))]
use crate::ledger_test_store::{self, PreparedChain, KEY_PACKAGE_BYTES};

enum First {
    Zcash(RoundOne<Orchard>),
    Solana(RoundOne<Solana>),
}

enum Second {
    Zcash(RoundTwo<Orchard>),
    Solana(RoundTwo<Solana>),
}

impl First {
    fn begin(suite: Suite, seat: u16) -> Result<(Self, [u8; ROUND_ONE_BYTES]), ()> {
        let (round, wire) = match suite {
            Suite::Zcash => {
                let (round, wire) = RoundOne::<Orchard>::begin(seat, LedgerRng).map_err(|_| ())?;
                (Self::Zcash(round), wire)
            }
            Suite::Solana => {
                let (round, wire) = RoundOne::<Solana>::begin(seat, LedgerRng).map_err(|_| ())?;
                (Self::Solana(round), wire)
            }
        };
        Ok((round, wire.try_into().map_err(|_| ())?))
    }

    fn advance(self, peers: [(u16, &[u8]); 2]) -> Result<(Second, Outgoing), ()> {
        match self {
            Self::Zcash(round) => {
                let (next, packets) = round.accept(peers).map_err(|_| ())?;
                Ok((Second::Zcash(next), packets))
            }
            Self::Solana(round) => {
                let (next, packets) = round.accept(peers).map_err(|_| ())?;
                Ok((Second::Solana(next), packets))
            }
        }
    }
}

struct CompletedGroup {
    public_package: Vec<u8>,
    group: [u8; 32],
    #[cfg(all(feature = "zcash-review", feature = "solana-viewing"))]
    key_package: zeroize::Zeroizing<[u8; KEY_PACKAGE_BYTES]>,
}

impl Second {
    fn finish(self, peers: [(u16, &[u8]); 2]) -> Result<CompletedGroup, ()> {
        fn complete<C: frost_core::Ciphersuite>(
            keys: zigs_ledger::frost_dkg::Keys<C>,
        ) -> Result<CompletedGroup, ()> {
            let group = keys
                .public_package
                .verifying_key()
                .serialize()
                .map_err(|_| ())?;
            #[cfg(all(feature = "zcash-review", feature = "solana-viewing"))]
            let key_package = {
                use zeroize::Zeroizing;
                let encoded = Zeroizing::new(keys.key_package.serialize().map_err(|_| ())?);
                let mut package = Zeroizing::new([0; KEY_PACKAGE_BYTES]);
                if encoded.len() != KEY_PACKAGE_BYTES {
                    return Err(());
                }
                package.copy_from_slice(encoded.as_slice());
                package
            };
            Ok(CompletedGroup {
                public_package: keys.public_package.serialize().map_err(|_| ())?,
                group: group.try_into().map_err(|_| ())?,
                #[cfg(all(feature = "zcash-review", feature = "solana-viewing"))]
                key_package,
            })
        }

        match self {
            Self::Zcash(round) => complete(round.finish(peers).map_err(|_| ())?),
            Self::Solana(round) => complete(round.finish(peers).map_err(|_| ())?),
        }
    }
}

type Broadcast = ([u8; BROADCAST_BYTES], [u8; SIGNATURE_BYTES]);

struct Collecting {
    round: First,
    broadcasts: [Option<Broadcast>; 3],
}

struct Contributing {
    round: Second,
    transcript: [u8; 32],
    outbound: [(u8, SignedPacket); 2],
    incoming: [Option<Secret<{ peer::PLAINTEXT_BYTES }>>; 3],
}

#[cfg(all(feature = "zcash-review", feature = "solana-viewing"))]
#[path = "ledger_viewing_agreement.rs"]
mod viewing;

enum Step {
    Begin,
    Broadcasts(Box<Collecting>),
    Contributions(Box<Contributing>),
    #[cfg(all(feature = "zcash-review", feature = "solana-viewing"))]
    ViewBegin(viewing::Group),
    #[cfg(all(feature = "zcash-review", feature = "solana-viewing"))]
    ViewCommits(Box<viewing::Commitments>),
    #[cfg(all(feature = "zcash-review", feature = "solana-viewing"))]
    ViewReveals(Box<viewing::Reveals>),
    #[cfg(all(feature = "zcash-review", feature = "solana-viewing"))]
    ViewReceipts(Box<PreparedChain>),
    #[cfg(all(feature = "zcash-review", feature = "solana-viewing"))]
    TestSave,
    Complete,
}

use alloc::boxed::Box;

/// Holds the live test ceremony. The full image can save approved disposable shares locally.
pub struct TestCeremony {
    candidate: Pending,
    bytes: [u8; ROSTER_SIZE],
    roster_hash: [u8; 32],
    suite: Suite,
    step: Step,
    #[cfg(all(feature = "zcash-review", feature = "solana-viewing"))]
    prepared: [Option<PreparedChain>; 2],
}

impl TestCeremony {
    pub fn new(
        candidate: Pending,
        bytes: [u8; ROSTER_SIZE],
        roster_hash: [u8; 32],
    ) -> Result<Self, ()> {
        if candidate.request.wallet_id() != &[0x42; 10] {
            return Err(());
        }
        Ok(Self {
            candidate,
            bytes,
            roster_hash,
            suite: Suite::Zcash,
            step: Step::Begin,
            #[cfg(all(feature = "zcash-review", feature = "solana-viewing"))]
            prepared: [None, None],
        })
    }

    pub fn handle(&mut self, instruction: Instruction, payload: &[u8]) -> Result<Vec<u8>, ()> {
        let step = core::mem::replace(&mut self.step, Step::Complete);
        let (next, reply) = match (instruction, step) {
            (Instruction::DkgBegin, Step::Begin) => self.begin(payload)?,
            (Instruction::DkgBroadcast, Step::Broadcasts(round)) => {
                self.broadcast(round, payload)?
            }
            (Instruction::DkgRead, Step::Contributions(round)) => read_packet(round, payload)?,
            (Instruction::DkgContribution, Step::Contributions(round)) => {
                self.contribution(round, payload)?
            }
            (Instruction::DkgFinish, Step::Contributions(round)) => self.finish(*round)?,
            #[cfg(all(feature = "zcash-review", feature = "solana-viewing"))]
            (Instruction::ViewBegin, Step::ViewBegin(group)) => viewing::begin(self, group)?,
            #[cfg(all(feature = "zcash-review", feature = "solana-viewing"))]
            (Instruction::ViewCommitment, Step::ViewCommits(commits)) => {
                viewing::commitment(self, commits, payload)?
            }
            #[cfg(all(feature = "zcash-review", feature = "solana-viewing"))]
            (Instruction::ViewRead, Step::ViewReveals(reveals)) => viewing::read(reveals, payload)?,
            #[cfg(all(feature = "zcash-review", feature = "solana-viewing"))]
            (Instruction::ViewReveal, Step::ViewReveals(reveals)) => {
                viewing::reveal(self, reveals, payload)?
            }
            #[cfg(all(feature = "zcash-review", feature = "solana-viewing"))]
            (Instruction::ViewFinish, Step::ViewReveals(reveals)) => {
                viewing::finish(self, *reveals)?
            }
            #[cfg(all(feature = "zcash-review", feature = "solana-viewing"))]
            (Instruction::ViewReceipts, Step::ViewReceipts(prepared)) => {
                viewing::confirm_receipts(self, *prepared, payload)?
            }
            _ => return Err(()),
        };
        self.step = next;
        Ok(reply)
    }

    fn roster(&self) -> Result<Roster<'_>, ()> {
        Roster::decode(&self.bytes).map_err(|_| ())
    }

    fn ceremony<'a>(&'a self, roster: &'a Roster<'a>) -> Ceremony<'a> {
        Ceremony::from_roster(roster, &self.roster_hash, self.suite)
    }

    #[inline(never)]
    fn begin(&self, payload: &[u8]) -> Result<(Step, Vec<u8>), ()> {
        if payload != [self.suite as u8] {
            return Err(());
        }
        let seat = self.candidate.request.seat();
        let roster = self.roster()?;
        let (round, wire) = First::begin(self.suite, u16::from(seat))?;
        let record = self.ceremony(&roster).encode_broadcast(seat, &wire);
        let signature = self.candidate.sign_record(&record)?;
        let mut broadcasts = [None; 3];
        broadcasts[index(seat)?] = Some((record, signature));
        let reply = [wire.as_slice(), signature.as_slice()].concat();
        Ok((
            Step::Broadcasts(Box::new(Collecting { round, broadcasts })),
            reply,
        ))
    }

    #[inline(never)]
    fn broadcast(
        &self,
        mut current: Box<Collecting>,
        payload: &[u8],
    ) -> Result<(Step, Vec<u8>), ()> {
        let (seat, wire, signature) = packet::<ROUND_ONE_BYTES>(payload)?;
        let slot = &mut current.broadcasts[index(seat)?];
        if slot.is_some() {
            return Err(());
        }
        let roster = self.roster()?;
        let ceremony = self.ceremony(&roster);
        let record = ceremony.encode_broadcast(seat, wire);
        ceremony
            .broadcast(seat, &record, signature, &TestIdentityVerifier)
            .map_err(|_| ())?;
        *slot = Some((record, *signature));
        if current.broadcasts.iter().any(Option::is_none) {
            return Ok((Step::Broadcasts(current), [0].into()));
        }
        self.advance(*current, &roster, &ceremony)
    }

    #[inline(never)]
    fn advance(
        &self,
        collected: Collecting,
        roster: &Roster<'_>,
        ceremony: &Ceremony<'_>,
    ) -> Result<(Step, Vec<u8>), ()> {
        let [a, b, c] = collected.broadcasts;
        let a = a.ok_or(())?;
        let b = b.ok_or(())?;
        let c = c.ok_or(())?;
        let public = [
            checked_broadcast(ceremony, 1, &a)?,
            checked_broadcast(ceremony, 2, &b)?,
            checked_broadcast(ceremony, 3, &c)?,
        ];
        let parts = ceremony.transcript_parts(public).map_err(|_| ())?;
        let transcript = LedgerPublicCrypto.sha256(&parts).map_err(|_| ())?;
        let [first, second] = others(self.candidate.request.seat());
        let peers = [
            (u16::from(first), public[index(first)?].payload()),
            (u16::from(second), public[index(second)?].payload()),
        ];
        let (round, [(p, mut left), (q, mut right)]) = collected.round.advance(peers)?;
        let outbound = [
            (
                p as u8,
                self.wrap(roster, ceremony, p as u8, &transcript, left.as_mut_slice())?,
            ),
            (
                q as u8,
                self.wrap(roster, ceremony, q as u8, &transcript, right.as_mut_slice())?,
            ),
        ];
        let state = Contributing {
            round,
            transcript,
            outbound,
            incoming: [None, None, None],
        };
        Ok((Step::Contributions(Box::new(state)), [1].into()))
    }

    fn wrap(
        &self,
        roster: &Roster<'_>,
        ceremony: &Ceremony<'_>,
        recipient: u8,
        transcript: &[u8; 32],
        plaintext: &mut [u8],
    ) -> Result<SignedPacket, ()> {
        let sender = self.candidate.request.seat();
        let scope = self.scope(roster, sender, recipient, transcript)?;
        let peer_key = peer_key(roster, self.suite, recipient)?;
        let bytes = peer::wrap::<{ peer::PLAINTEXT_BYTES }, ROUND_TWO_BYTES>(
            &scope,
            self.candidate.peer_key(self.suite),
            peer_key,
            plaintext.try_into().map_err(|_| ())?,
        )?;
        let route = Contribution {
            sender,
            recipient,
            transcript,
        };
        let record = ceremony.encode_contribution(&route, &bytes);
        let signature = self.candidate.sign_record(&record)?;
        let mut packet = [0; ROUND_TWO_BYTES + SIGNATURE_BYTES];
        packet[..ROUND_TWO_BYTES].copy_from_slice(&bytes);
        packet[ROUND_TWO_BYTES..].copy_from_slice(&signature);
        Ok(packet)
    }

    #[inline(never)]
    fn contribution(
        &self,
        mut current: Box<Contributing>,
        payload: &[u8],
    ) -> Result<(Step, Vec<u8>), ()> {
        let (sender, bytes, signature) = packet::<ROUND_TWO_BYTES>(payload)?;
        let recipient = self.candidate.request.seat();
        let slot = &mut current.incoming[index(sender)?];
        if slot.is_some() || sender == recipient {
            return Err(());
        }
        let roster = self.roster()?;
        let ceremony = self.ceremony(&roster);
        let route = Contribution {
            sender,
            recipient,
            transcript: &current.transcript,
        };
        let record = ceremony.encode_contribution(&route, bytes);
        ceremony
            .contribution(route, &record, signature, &TestIdentityVerifier)
            .map_err(|_| ())?;
        let scope = self.scope(&roster, sender, recipient, &current.transcript)?;
        let peer_key = peer_key(&roster, self.suite, sender)?;
        *slot = Some(peer::unwrap(
            &scope,
            self.candidate.peer_key(self.suite),
            peer_key,
            bytes,
        )?);
        Ok((Step::Contributions(current), Vec::new()))
    }

    fn scope(
        &self,
        roster: &Roster<'_>,
        sender: u8,
        recipient: u8,
        transcript: &[u8; 32],
    ) -> Result<Scope, ()> {
        Ok(Scope {
            suite: self.suite,
            sender,
            recipient,
            sequence: 2,
            roster_hash: self.roster_hash,
            ceremony_id: roster.ceremonies()[self.suite as usize - 1]
                .try_into()
                .map_err(|_| ())?,
            transcript_hash: *transcript,
        })
    }

    #[inline(never)]
    fn finish(&mut self, current: Contributing) -> Result<(Step, Vec<u8>), ()> {
        let [a, b] = others(self.candidate.request.seat());
        let first = current.incoming[index(a)?].as_ref().ok_or(())?;
        let second = current.incoming[index(b)?].as_ref().ok_or(())?;
        let finished = current.round.finish([
            (u16::from(a), first.as_ref()),
            (u16::from(b), second.as_ref()),
        ])?;
        let hash = LedgerPublicCrypto
            .sha256(&[&finished.public_package])
            .map_err(|_| ())?;
        #[cfg(all(feature = "zcash-review", feature = "solana-viewing"))]
        let step = Step::ViewBegin(viewing::Group {
            group: finished.group,
            dkg_transcript: current.transcript,
            public_package_hash: hash,
            key_package: finished.key_package,
        });
        #[cfg(not(all(feature = "zcash-review", feature = "solana-viewing")))]
        let step = {
            let _ = finished.group;
            self.next_chain()
        };
        Ok((step, hash.into()))
    }

    fn next_chain(&mut self) -> Step {
        match self.suite {
            Suite::Zcash => {
                self.suite = Suite::Solana;
                Step::Begin
            }
            Suite::Solana => {
                #[cfg(all(feature = "zcash-review", feature = "solana-viewing"))]
                return Step::TestSave;
                #[cfg(not(all(feature = "zcash-review", feature = "solana-viewing")))]
                Step::Complete
            }
        }
    }

    #[cfg(all(feature = "zcash-review", feature = "solana-viewing"))]
    #[inline(never)]
    pub fn save(
        self: Box<Self>,
        command: ledger_device_sdk::io::Command,
        home: &mut ledger_device_sdk::nbgl::NbglHomeAndSettings,
    ) {
        use ledger_device_sdk::{
            io::{Reply, StatusWords},
            nbgl::NbglChoice,
        };

        if !matches!(self.step, Step::TestSave) {
            let _ = command.reply(&[], Reply(0x6982));
            return;
        }
        let [Some(zcash), Some(solana)] = self.prepared else {
            let _ = command.reply(&[], Reply(0x6982));
            return;
        };
        let Ok(identity) = self.candidate.identity_seed().try_into() else {
            let _ = command.reply(&[], Reply(0x6982));
            return;
        };
        let comm = command.into_comm();
        if NbglChoice::new().show(
            comm,
            "Save test key shares?",
            "Use this record only for the test.",
            "Save test data",
            "Cancel",
        ) {
            match ledger_test_store::save(&self.bytes, identity, zcash, solana) {
                Ok(summary) => {
                    let _ = comm.send(&summary, StatusWords::Ok);
                }
                Err(()) => {
                    let _ = comm.send(&[], Reply(0x6982));
                }
            }
        } else {
            let _ = comm.send(&[], StatusWords::UserCancelled);
        }
        home.show_and_return();
    }

    pub fn complete(&self) -> bool {
        matches!(self.step, Step::Complete)
    }
}

fn checked_broadcast<'a>(
    ceremony: &Ceremony<'_>,
    seat: u8,
    (record, signature): &'a Broadcast,
) -> Result<zigs_ledger::dkg_records::Broadcast<'a>, ()> {
    ceremony
        .broadcast(seat, record, signature, &TestIdentityVerifier)
        .map_err(|_| ())
}

fn index(seat: u8) -> Result<usize, ()> {
    (1..=3)
        .contains(&seat)
        .then(|| usize::from(seat - 1))
        .ok_or(())
}

fn others(seat: u8) -> [u8; 2] {
    match seat {
        1 => [2, 3],
        2 => [1, 3],
        _ => [1, 2],
    }
}

fn peer_key<'a>(roster: &'a Roster<'a>, suite: Suite, seat: u8) -> Result<&'a [u8; 32], ()> {
    let member = roster
        .seats()
        .find(|member| member.number == seat)
        .ok_or(())?;
    match suite {
        Suite::Zcash => member.zcash_box.try_into().map_err(|_| ()),
        Suite::Solana => member.solana_box.try_into().map_err(|_| ()),
    }
}

type SignedInput<'a, const N: usize> = (u8, &'a [u8; N], &'a [u8; SIGNATURE_BYTES]);

fn packet<const N: usize>(bytes: &[u8]) -> Result<SignedInput<'_, N>, ()> {
    let (&seat, fields) = bytes.split_first().ok_or(())?;
    let (body, signature) = fields.split_at_checked(N).ok_or(())?;
    Ok((
        seat,
        body.try_into().map_err(|_| ())?,
        signature.try_into().map_err(|_| ())?,
    ))
}

fn read_packet(round: Box<Contributing>, payload: &[u8]) -> Result<(Step, Vec<u8>), ()> {
    let [seat] = payload else {
        return Err(());
    };
    let (_, reply) = round
        .outbound
        .iter()
        .find(|(recipient, _)| recipient == seat)
        .ok_or(())?;
    let response = reply.to_vec();
    Ok((Step::Contributions(round), response))
}
