# Offline v7 fee rehearsal

Run `node --test scripts/pq-fees.test.mjs` from the repository root.

The fixture follows [ZIP 317 Revision 3](https://zips.z.cash/zip-0317)
for transparent and Ironwood contributions. It assumes the proposed NU8
rules for every calculation. It has no network activation logic.

For the 2-of-3 template, two signature pushes, an empty slot and a body push
use 15,761 bytes. [ZIP 273](https://zips.z.cash/zip-0273) adds 42 fixed
bytes and a three-byte script length. This yields 15,806 input bytes,
or 20 input actions. Two 42-byte outputs count as three output actions.
The larger count determines the transparent contribution, so the draft
conventional fee for this example is **20,000 zatoshis** with no other pools.
All three signer pairs produce the same estimate.

Inputs to `draftFee` are safe nonnegative integers. Provide a list of PQ
script lengths without length prefixes. For legacy inputs provide the
total effecting and authorization bytes, including sighash information.
For legacy outputs provide the encoded output bytes. Exclude bundle
counts from both totals. Supply the PQ output count and Ironwood action
count separately. The calculation uses integer arithmetic and returns
the fee in zatoshis as a BigInt.

The weighted input size only determines fees. Check relay and transaction
limits against the entire serialized transaction. Before use in a wallet,
compare the [ZIP 248](https://zips.z.cash/zip-0248) records with an
independent implementation, check every included pool and verify the
negative fee delta against the reviewed amount for a regular payment.
This fixture does not establish consensus validity or relay acceptance.
