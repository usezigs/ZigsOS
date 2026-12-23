//! Offline ZIP 273 structure probe. No addresses, keys or commitments in output.
#[cfg(not(test))]
use std::io::{self, Read};
#[path = "pq/receiver.rs"]
mod receiver;
pub use receiver::{check_window, inspect, Shape};
#[cfg(not(test))]
use zcash_protocol::consensus::Network;

#[cfg(not(test))]
fn main() -> Result<(), &'static str> {
    let mut args = std::env::args().skip(1);
    let network = match args.next().as_deref() {
        Some("mainnet") => Network::MainNetwork,
        Some("testnet") => Network::TestNetwork,
        _ => return Err("choose mainnet or testnet and pass a synthetic address via stdin"),
    };
    let mut line = String::new();
    io::stdin()
        .take(4097)
        .read_to_string(&mut line)
        .map_err(|_| "input error")?;
    if line.len() > 4096 {
        return Err("outside probe size limit");
    }
    let shape = inspect(line.trim(), network)?;
    if args.len() == 4 {
        check_window(
            &shape,
            args.next()
                .unwrap()
                .parse()
                .map_err(|_| "invalid chain height")?,
            args.next().unwrap().parse().map_err(|_| "invalid clock")?,
            args.next()
                .unwrap()
                .parse()
                .map_err(|_| "invalid transaction expiry")?,
            args.next()
                .unwrap()
                .parse()
                .map_err(|_| "invalid day limit")?,
        )?;
    } else if args.len() != 0 || shape.expiry_height.is_some() || shape.expiry_time.is_some() {
        return Err(
            "supply height, Unix time, ordinary transaction expiry and 24-hour limit height",
        );
    }
    println!(
        "Draft format only. Scheme byte {}. Orchard present {}. Payments disabled.",
        shape.scheme, shape.paired
    );
    Ok(())
}
