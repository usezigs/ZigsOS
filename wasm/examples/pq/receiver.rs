use zcash_address::unified::{
    Address, Container, Encoding, MetadataItem, Receiver, Revision, Uitem,
};
use zcash_keys::address::Address as WalletAddress;
use zcash_protocol::consensus::Network;

#[derive(Debug, PartialEq)]
pub struct Shape {
    pub scheme: u8,
    pub paired: bool,
    pub expiry_height: Option<u32>,
    pub expiry_time: Option<u64>,
}

// Decode the full container before reporting any supported route.
pub fn inspect(text: &str, network: Network) -> Result<Shape, &'static str> {
    if text.len() > 4096 {
        return Err("outside probe size limit");
    }
    let (_, version, ua) = Address::decode(text).map_err(|_| "invalid unified address")?;
    let hrp = text.rsplit_once('1').ok_or("missing prefix")?.0;
    let prefix = match network {
        Network::MainNetwork => "tu",
        Network::TestNetwork => "tutest",
    };
    if version != Revision::R2 || !hrp.eq_ignore_ascii_case(prefix) {
        return Err("wrong network or receiver family");
    }
    let mut expiry_height = None;
    let mut expiry_time = None;
    for item in ua.items_as_parsed() {
        if let Uitem::Metadata(meta) = item {
            match meta {
                MetadataItem::ExpiryHeight(h) => expiry_height = Some(*h),
                MetadataItem::ExpiryTime(t) => expiry_time = Some(*t),
                MetadataItem::Unknown { .. } if meta.typecode().is_must_understand() => {
                    return Err("unsupported mandatory metadata")
                }
                MetadataItem::Unknown { .. } => (),
            }
        }
    }
    let mut scheme = None;
    for item in ua.items() {
        match item {
            Receiver::Unknown { typecode: 4, data } => {
                if data.len() != 33 || scheme.is_some() {
                    return Err("invalid PQ receiver");
                }
                scheme = Some(data[0]);
            }
            Receiver::Orchard(_) | Receiver::Unknown { .. } => (),
            _ => return Err("forbidden receiver combination"),
        }
    }
    let Some(WalletAddress::Unified(wallet)) = WalletAddress::decode(&network, text) else {
        return Err("wallet rejected receiver data");
    };
    Ok(Shape {
        scheme: scheme.ok_or("no PQ receiver")?,
        paired: wallet.orchard().is_some(),
        expiry_height,
        expiry_time,
    })
}

// ZIP 316 sender preflight, independent of activation and approval. The caller
// supplies the ordinary transaction expiry. Never shorten it to fit the address.
pub fn check_window(
    shape: &Shape,
    height: u32,
    now: u64,
    tx_expiry: u32,
    day_limit: u32,
) -> Result<(), &'static str> {
    if tx_expiry <= height {
        return Err("no future transaction window");
    }
    if let Some(h) = shape.expiry_height {
        if height > h {
            return Err("address height expired");
        }
        if tx_expiry > h {
            return Err("transaction exceeds address height");
        }
    }
    if let Some(t) = shape.expiry_time {
        if now > t {
            return Err("address time expired");
        }
        if tx_expiry > day_limit {
            return Err("transaction exceeds time horizon");
        }
    }
    Ok(())
}
