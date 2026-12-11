import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

import * as engine from "../pkg/zigs_engine.js";
import { makeHardwareIdentity } from "../hardware/dkg-records.js";
import { makeHardwareSetupInvite, openHardwareSetupInvite } from "../hardware/setup-invite.js";
import * as desktopRelay from "../hardware/setup-channel.js";

await engine.default({
  module_or_path: await readFile(new URL("../pkg/zigs_engine_bg.wasm", import.meta.url)),
});

function relay() {
  const docs = new Map();
  return { docs, store: { doc: path => ({
    async get() {
      const row = docs.get(path);
      return { exists: !!row, data: () => structuredClone(row) };
    },
    async set(row) {
      docs.set(path, structuredClone(row));
    },
  }) } };
}

test("the setup relay carries bounded encrypted records in fixed sender slots", async t => {
  const phoneRelay = await import("../hardware/setup-channel.js?phone");
  const walletId = "42".repeat(10);
  const link = await makeHardwareSetupInvite(walletId, await makeHardwareIdentity());
  const invite = await openHardwareSetupInvite(link);
  const { docs, store: db } = relay();
  const desktop = await desktopRelay.connectHardwareSetupChannel({ invite, seat: 1, db, engine });
  t.after(() => desktop.close());
  const phone = await phoneRelay.connectHardwareSetupChannel({ invite, seat: 2, db, engine });
  t.after(() => phone.close());

  await assert.rejects(desktopRelay.connectHardwareSetupChannel({ invite, seat: 1, db, engine }),
    /already open/);
  assert.equal(await desktop.read("member"), null);
  const member = { identity: "public-synthetic-member" };
  await phone.publish("member", member);
  assert.equal(docs.size, 1);
  const [[path, record]] = docs;
  assert.ok(path.startsWith("groups/" + invite.namespace + "/hardware-setup/"));
  assert.equal(path.includes(walletId), false);
  assert.equal(JSON.stringify(record).includes(member.identity), false);
  assert.deepEqual(Object.keys(record), ["sealed"]);
  assert.deepEqual(await desktop.read("member"), member);
  await phone.publish("member", member);
  assert.deepEqual(docs.get(path), record);
  await assert.rejects(phone.publish("member", { identity: "another" }), /could not be verified/);
  await assert.rejects(phone.publish("roster", member), /could not be verified/);
  await assert.rejects(phone.publish("zcash/receipt//wrong", member), /could not be verified/);
  await assert.rejects(phone.publish("zcash/receipt", { data: "x".repeat(8192) }),
    /could not be verified/);

  await desktop.publish("roster", { participants: [1, 2, 3] });
  const rosterPath = [...docs.keys()].at(-1);
  assert.deepEqual(await phone.read("roster"), { participants: [1, 2, 3] });
  docs.set(rosterPath, record);
  await assert.rejects(phone.read("roster"), /could not be verified/);
  assert.equal(phoneRelay.hardwareSetupRelayWriteKey(invite.namespace), null);
  assert.match(desktopRelay.hardwareSetupRelayWriteKey(invite.namespace), /^[0-9a-f]{64}$/);
  docs.delete(path);
  await assert.rejects(desktop.read("member"), /could not be verified/);
  assert.equal(desktopRelay.hardwareSetupRelayWriteKey(invite.namespace), null);
  await assert.rejects(desktop.read("member"), /closed/);
});
