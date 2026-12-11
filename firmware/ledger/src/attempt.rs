pub const JOURNAL_SIZE: usize = 41;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum AttemptError {
    Storage,
    Corrupt,
    Busy,
    Stale,
    Exhausted,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u8)]
pub enum Status {
    Fresh = 0,
    Committed = 1,
    Consumed = 2,
    Abandoned = 3,
}

pub trait Journal {
    fn read(&self) -> Result<[u8; JOURNAL_SIZE], AttemptError>;
    fn write(&mut self, record: &[u8; JOURNAL_SIZE]) -> Result<(), AttemptError>;
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Record {
    pub generation: u64,
    pub scope_hash: [u8; 32],
    pub status: Status,
}

impl Record {
    pub fn read(journal: &impl Journal) -> Result<Self, AttemptError> {
        let bytes = journal.read()?;
        let generation = u64::from_be_bytes(bytes[1..9].try_into().unwrap());
        let scope_hash = bytes[9..].try_into().unwrap();
        let status = match (bytes[0], generation, scope_hash == [0; 32]) {
            (0, 0, true) => Status::Fresh,
            (1, 1.., false) => Status::Committed,
            (2, 1.., false) => Status::Consumed,
            (3, 1.., false) => Status::Abandoned,
            _ => return Err(AttemptError::Corrupt),
        };
        Ok(Self {
            generation,
            scope_hash,
            status,
        })
    }

    fn persist(self, journal: &mut impl Journal) -> Result<(), AttemptError> {
        let mut bytes = [0; JOURNAL_SIZE];
        bytes[0] = self.status as u8;
        bytes[1..9].copy_from_slice(&self.generation.to_be_bytes());
        bytes[9..].copy_from_slice(&self.scope_hash);
        journal.write(&bytes)?;
        if journal.read()? != bytes {
            return Err(AttemptError::Storage);
        }
        Ok(())
    }
}

/// Hold the ticket with the corresponding nonce only in volatile device memory.
pub struct Attempt(Record);

impl Attempt {
    pub(crate) fn generation(&self) -> u64 {
        self.0.generation
    }

    /// Call after validating the authenticated generation and scope and obtaining device consent.
    /// The caller can publish a commitment only after this succeeds.
    pub fn begin(
        journal: &mut impl Journal,
        generation: u64,
        scope_hash: [u8; 32],
    ) -> Result<Self, AttemptError> {
        let old = Record::read(journal)?;
        if old.status == Status::Committed {
            return Err(AttemptError::Busy);
        }
        let next = old
            .generation
            .checked_add(1)
            .ok_or(AttemptError::Exhausted)?;
        if generation != next || scope_hash == old.scope_hash || scope_hash == [0; 32] {
            return Err(AttemptError::Stale);
        }
        let record = Record {
            generation,
            scope_hash,
            status: Status::Committed,
        };
        record.persist(journal)?;
        Ok(Self(record))
    }

    /// Consumes the volatile ticket. A share can leave the device only after the durable readback.
    pub fn burn(self, journal: &mut impl Journal) -> Result<(), AttemptError> {
        let record = Record::read(journal)?;
        if record != self.0 {
            return Err(AttemptError::Stale);
        }
        Record {
            status: Status::Consumed,
            ..record
        }
        .persist(journal)
    }

    /// Use at startup when there is no corresponding volatile ticket, or after explicit abort.
    pub fn abandon(journal: &mut impl Journal) -> Result<(), AttemptError> {
        let record = Record::read(journal)?;
        if record.status == Status::Committed {
            Record {
                status: Status::Abandoned,
                ..record
            }
            .persist(journal)?;
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    enum Mode {
        Correct,
        LeaveOldAndReportSuccess,
        WriteAndReturnError,
    }

    struct Memory {
        bytes: [u8; JOURNAL_SIZE],
        mode: Mode,
    }

    impl Memory {
        fn new() -> Self {
            Self {
                bytes: [0; JOURNAL_SIZE],
                mode: Mode::Correct,
            }
        }
    }

    impl Journal for Memory {
        fn read(&self) -> Result<[u8; JOURNAL_SIZE], AttemptError> {
            Ok(self.bytes)
        }

        fn write(&mut self, record: &[u8; JOURNAL_SIZE]) -> Result<(), AttemptError> {
            match self.mode {
                Mode::Correct => self.bytes = *record,
                Mode::LeaveOldAndReportSuccess => {}
                Mode::WriteAndReturnError => {
                    self.bytes = *record;
                    return Err(AttemptError::Storage);
                }
            }
            Ok(())
        }
    }

    #[test]
    fn commitment_must_be_read_back_before_creating_a_ticket() {
        let mut journal = Memory::new();
        journal.mode = Mode::LeaveOldAndReportSuccess;
        assert_eq!(
            Attempt::begin(&mut journal, 1, [1; 32]).err(),
            Some(AttemptError::Storage)
        );
        assert_eq!(Record::read(&journal).unwrap().status, Status::Fresh);
    }

    #[test]
    fn a_torn_or_uncertain_burn_never_releases_a_share() {
        let mut journal = Memory::new();
        let ticket = Attempt::begin(&mut journal, 1, [1; 32]).unwrap();
        journal.mode = Mode::WriteAndReturnError;
        assert_eq!(ticket.burn(&mut journal), Err(AttemptError::Storage));
        assert_eq!(Record::read(&journal).unwrap().status, Status::Consumed);
        journal.mode = Mode::Correct;
        assert_eq!(
            Attempt::begin(&mut journal, 1, [1; 32]).err(),
            Some(AttemptError::Stale)
        );
        assert_eq!(
            Attempt::begin(&mut journal, 2, [1; 32]).err(),
            Some(AttemptError::Stale)
        );
        assert!(Attempt::begin(&mut journal, 2, [2; 32])
            .unwrap()
            .burn(&mut journal)
            .is_ok());
    }

    #[test]
    fn interrupted_attempt_is_abandoned_at_startup() {
        let mut journal = Memory::new();
        let ticket = Attempt::begin(&mut journal, 1, [1; 32]).unwrap();
        assert_eq!(
            Attempt::begin(&mut journal, 2, [2; 32]).err(),
            Some(AttemptError::Busy)
        );
        Attempt::abandon(&mut journal).unwrap();
        assert_eq!(ticket.burn(&mut journal), Err(AttemptError::Stale));
        assert_eq!(Record::read(&journal).unwrap().status, Status::Abandoned);
    }
}
