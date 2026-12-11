import assert from "node:assert/strict";
import { test } from "node:test";
import {
  hardwareGenerationBytes, hardwareProposalAuthorBytes, hardwareTestShareBytes,
  hardwareTestSigningScope,
} from "../hardware/signing-records.js";

const repeat = byte => byte.toString(16).padStart(2, "0").repeat(32);
const roster = {
  walletId: "42".repeat(10), zcashCeremony: repeat(0x21), solanaCeremony: repeat(0x22),
  seats: [1, 2, 3].map(number => ({ number, kind: number === 3 ? "hardware" : "software",
    identity: repeat(number), zcashBox: repeat(number + 3), solanaBox: repeat(number + 6) })),
};
const vectors = {
  zcash: [
    "45741ffb026630c0e98452fa27718e604b9667243e9d506344d6d45e2b83f194",
    "5085aebc7aae5dc93047992b7b3a806cbd3887975a14aaee69b9a02b74a976b8",
    "07f93e80fb16dfa3bdf8e37113a726b85906792c90a9e2de8aaa7ad1b7a0479c",
  ],
  solana: [
    "2f90be81372b2f0055c29a1d88ac308805c8af17712dc3723f78428147ddc965",
    "e14a97f1d1aa1a550779cfa2a32193ba0721831a99b99e0c40525ce902f6c9a1",
    "9d51fb76a10799f979853392f35f9661f906555e65ba438ae45c988019d116b2",
  ],
};
const digest = async data => new Uint8Array(await crypto.subtle.digest("SHA-256", data)).toHex();

test("saved signing authorization and share records match the device scope vectors", async () => {
  const generation = 9_007_199_254_740_993n;
  for (const [chain, [expectedScope, expectedAuthor, expectedShare]] of Object.entries(vectors)) {
    const input = { chain, roster, groupKey: repeat(0x5c), pair: [1, 3], generation };
    const scope = await hardwareTestSigningScope(input);
    assert.equal(scope.hash, expectedScope);
    const author = hardwareProposalAuthorBytes(Uint8Array.fromHex(scope.bytes), 1);
    assert.equal(await digest(author), expectedAuthor);
    const commitments = ["91".repeat(69), "a3".repeat(69)];
    const share = hardwareTestShareBytes(scope.hash, 3, generation, commitments, repeat(0x71));
    assert.equal(await digest(share), expectedShare);
    const swapped = hardwareTestShareBytes(scope.hash, 3, generation, commitments.reverse(),
      repeat(0x71));
    assert.notEqual(await digest(swapped), expectedShare);
    await assert.rejects(hardwareTestSigningScope({ ...input, pair: [3, 1] }), /seats/);
  }
  assert.equal(hardwareGenerationBytes(generation).toHex(), "0020000000000001");
  for (const invalid of [0n, 1, (1n << 64n)]) {
    assert.throws(() => hardwareGenerationBytes(invalid), /generation/);
  }
});
