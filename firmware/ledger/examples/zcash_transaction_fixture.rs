use std::io::{Read, Write};

use base64::{engine::general_purpose::STANDARD, Engine};
use orchard::keys::FullViewingKey;
use zigs_ledger::zcash_synthetic;

#[path = "../src/zcash_fixture_builder.rs"]
mod zcash_fixture_builder;

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let mut line = String::new();
    std::io::stdin()
        .lock()
        .take(194)
        .read_to_string(&mut line)?;
    let line = line
        .strip_suffix('\n')
        .ok_or("Missing fixture key terminator")?;
    if line.len() != 192 {
        return Err("Invalid fixture viewing-key length".into());
    }
    let bytes = hex::decode(line)?;
    let viewing_key = FullViewingKey::from_bytes(&bytes.try_into().map_err(|_| "Invalid key")?)
        .ok_or("Invalid fixture viewing key")?;
    let funded = zcash_synthetic::funded_note(&viewing_key).ok_or("Synthetic note failed")?;
    let pczt = zcash_fixture_builder::build_payment(&viewing_key, funded);
    let encoded = STANDARD.encode(
        pczt.serialize()
            .map_err(|_| "Could not encode the fixture")?,
    );
    writeln!(std::io::stdout().lock(), "{encoded}")?;
    Ok(())
}
