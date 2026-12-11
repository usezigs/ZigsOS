import { createLedgerTestDkg, createLedgerTestViewing } from "./ledger-app.js";

async function ceremonySteps(tasks) {
  const results = await Promise.allSettled(tasks);
  const failure = results.find(result => result.status === "rejected");
  if (failure) throw failure.reason;
  return results.map(result => result.value);
}

/** Sends only routing records between the software participants and the Ledger. */
export async function coordinateTestChain(input) {
  const { transport, enrollment, chain, protocol, participants } = input;
  const [first, second] = participants;
  const device = createLedgerTestDkg(transport, enrollment, chain);
  const broadcasts = await ceremonySteps([first.beginDkg(), second.beginDkg(), device.begin()]);
  const [one, two, hardware] = await ceremonySteps(
    [first.advanceDkg(broadcasts), second.advanceDkg(broadcasts), device.advance(broadcasts)],
  );
  const results = await ceremonySteps([
    first.finishDkg([two[0], hardware[0]]),
    second.finishDkg([one[0], hardware[1]]),
    device.finish([one[1], two[1]]),
  ]);
  if (!results.every(result => result.publicPackageHash === results[0].publicPackageHash)) {
    throw new Error("The three test devices derived different group keys.");
  }
  const receiving = protocol >= 6 ? await prepareReceiving(input, results[0]) : undefined;
  return { receiving, groupKey: results[0].groupKey };
}

async function prepareReceiving(input, proposal) {
  const { transport, enrollment, chain, protocol, participants } = input;
  const [first, second] = participants;
  const device = createLedgerTestViewing(transport, enrollment, chain, proposal.transcriptHash);
  const commitments = await ceremonySteps([
    first.beginViewing(), second.beginViewing(), device.begin(),
  ]);
  const [one, two, hardware] = await ceremonySteps([
    first.revealViewing(commitments), second.revealViewing(commitments), device.reveal(commitments),
  ]);
  const [left, right, confirmed] = await ceremonySteps([
    first.finishViewing([two[0], hardware[0]]),
    second.finishViewing([one[0], hardware[1]]),
    device.finish([one[1], two[1]]),
  ]);
  const { receipt } = left;
  if (receipt.receivingAddressesHash !== right.receipt.receivingAddressesHash
    || receipt.receivingAddressesHash !== confirmed.receivingAddressesHash) {
    throw new Error("The three test devices derived different receiving addresses.");
  }
  const signatures = [left.proof, right.proof, confirmed.receipt];
  await ceremonySteps([
    first.finalize(signatures),
    second.finalize(signatures),
    protocol >= 7 ? device.confirm(receipt.publicPackageHash, signatures) : Promise.resolve(),
  ]);
  return { receipt, signatures };
}
