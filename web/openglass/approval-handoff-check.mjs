// Two isolated browser stores with native proposal and approval UI. The relay,
// commitment generator and later chain observations are synthetic.
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { browserName, browserOutput, launchTestBrowser } from "../../solspike/harness/browser-test.mjs";
import { overviewFixture, settleOverview } from "../../solspike/harness/overview-redesign-fixture.mjs";

process.chdir(fileURLToPath(new URL("../../", import.meta.url)));
const browser = await launchTestBrowser();
const output = browserOutput("approval-handoff");
const transactionId = "a1".repeat(32), proposalId = "c1".repeat(10);
const recipient = "utest1" + "r".repeat(180), amount = 25_000_000, fee = 10_000;
const errors = [];

async function mount(context, seat, mode, store) {
  const page = await context.newPage();
  page.setDefaultTimeout(7000);
  page.on("pageerror", error => errors.push(error.name));
  await page.exposeFunction("handoffWrite", (path, record) => {
    const match = path.match(/^groups\/[a-f0-9]{20}\/sessions\/([a-f0-9]{20})(?:\/commits\/(\d+))?$/);
    assert.ok(match && match[1] === proposalId, "Only the synthetic proposal or its approval may be written");
    if (match[2]) {
      assert.equal(Number(match[2]), seat, "A synthetic browser writes only its own approval");
      assert.ok(store.session && !store.commits[seat]);
      store.commits[seat] = record;
    } else {
      assert.equal(seat, 1);
      assert.equal(store.session, null);
      store.session = { ...record, id: proposalId, by: 1 };
    }
  });
  await page.exposeFunction("handoffRead", () => store.session);
  await overviewFixture(context, page, { messaging: true });
  await page.evaluate(async ({ seat, mode, transactionId, proposalId, recipient, amount, fee }) => {
    const { state, ui } = await import("/app-state.js");
    const { signPins } = await import("/app-filter.js");
    const { setDb, setMe } = await import("/app-groups.js");
    const { setGkeys, setSecrets, setIdb } = await import("/app-keystore.js");
    const { setZ } = await import("/app-engine.js");
    const { curChain } = await import("/app-chain.js");
    const { draw } = await import("/app-loop.js");
    const gid = state.gid, chain = curChain();
    Object.assign(state.g, { version: 1, n: 2, t: 2, name: mode === "business" ? "Example operating wallet" : "Example joint wallet" });
    delete signPins["version:" + gid];
    state.seats = {
      1: { name: "Laptop", uid: "synthetic-seat-1", boxPk: "synthetic-box-key-1" },
      2: { name: "Phone", uid: "synthetic-seat-2", boxPk: "synthetic-box-key-2" },
    };
    state.wallet.orchard_fvk = "synthetic-viewing-context";
    const secrets = { [gid + ":" + seat]: { uid: state.seats[seat].uid, keyPackage: {},
      checkedWallet: JSON.stringify(state.wallet) } };
    const keys = { [gid]: "synthetic-wallet-context" };
    localStorage.setItem("zf-secrets", JSON.stringify(secrets));
    localStorage.setItem("zf-keys", JSON.stringify(keys));
    setSecrets(secrets); setGkeys(keys); setMe(state.seats[seat].uid);
    setIdb(async () => undefined);
    const proposal = { amount, fee, change: 0, pczt: "synthetic-reviewed-proposal" };
    const initialHeight = 4528665, expiry = initialHeight + 40;
    Object.assign(chain.bal, { spendable: 100_000_000, max_send: 99_990_000 });
    chain.balAt = Date.now();
    chain.cw.createSpend = async () => JSON.stringify(proposal);
    chain.cw.sessionState = () => JSON.stringify({
      state: chain.sent.has(transactionId) ? "done" : chain.bal.height >= expiry ? "expired" : "unknown",
      txid: transactionId, why: "synthetic chain state",
    });
    setZ({
      normalizeAddress: a => a, payeeAddress: a => a, secretSeal: () => "synthetic-cache",
      latestHeight: async () => chain.bal.height,
      signCommit: () => JSON.stringify({ nonces: {}, commitments: { synthetic: true } }),
      inspect: () => JSON.stringify({ txid: transactionId, sighash: "synthetic-sighash",
        fee, standard_fee: fee, expiry_height: expiry, tx_version: "v5",
        lines: [{ kind: "spend", value: amount + fee },
          { kind: "output", pool: "Orchard", who: recipient, value: amount, memo_status: "empty" }] }),
      expiryState: (_net, _height, tip) => JSON.stringify({
        expired: tip >= expiry, blocks_left: expiry - tip, seconds_left: (expiry - tip) * 75,
      }),
    });
    const documentAt = path => ({
      id: path.split("/").at(-1),
      set: data => globalThis.handoffWrite(path, data),
      acquire: async () => ({ acquired: true }),
      get: async () => {
        const record = await globalThis.handoffRead();
        return { exists: !!record, data: () => record };
      },
    });
    setDb({ doc: documentAt, collection: path => ({
      doc: (id = proposalId) => documentAt(path + "/" + id),
      onSnapshot: () => () => {},
    }) });
    globalThis.showHandoff = ({ session, commits, phase }) => {
      state.verify = phase === "unverified-device" ? {} : { 1: { ok: true }, 2: { ok: true } };
      state.sessions = session ? [session] : [];
      state.commits = commits;
      state.commitsLoaded = phase !== "unread";
      state.shares = phase === "signing" ? { 1: {} } : {};
      chain.bal = { ...chain.bal, height: phase === "expired" ? expiry + 1 : initialHeight };
      chain.balAt = phase === "old-estimate" ? Date.now() - 3_601_000 : Date.now();
      chain.sent = new Set(phase === "confirmed" ? [transactionId] : []);
      draw();
    };
    if (seat === 1 && mode === "individual") {
      const { reviewEarnDeposit } = await import("/app-earn-notes.js");
      const { endSend } = await import("/app-send.js");
      const position = { id: "example-quote", status: "draft", asset: "zec",
        amountZec: 0.25, depositAddress: recipient, createdAt: Date.now() };
      reviewEarnDeposit(position, "Example invoice");
      endSend();
      reviewEarnDeposit(position, "Example invoice");
    } else if (seat === 1) {
      document.documentElement.dataset.walletPlans = "1";
      const { planState } = await import("/app-plan-state.js");
      const { WALLET_PERMISSIONS } = await import("/wallet-plan-model.js");
      const { BusinessClient } = await import("/business-client.js");
      const businessId = "d1".repeat(16), plan = { kind: "business", businessId };
      const snapshot = {
        business: { id: businessId, label: "Example business", walletCount: 1,
          subscription: { status: "active", periodEnd: Date.now() + 86400000 } },
        member: { id: "d2".repeat(16), businessId, label: "Example operator", role: "admin",
          status: "accepted", wallets: { [gid]: WALLET_PERMISSIONS.admin } },
        wallets: [{ id: gid, label: state.g.name, plan }],
      };
      Object.assign(planState, { selectedBusiness: businessId, businessWalletId: gid });
      planState.snapshots[businessId] = snapshot;
      planState.walletPlans[gid] = plan;
      const payout = { id: "example-batch", walletId: gid, kind: "payout", label: "Example supplier run",
        status: "approval-pending", totals: { ZEC: String(amount) },
        rows: [{ id: "example-item", intentId: "example-intent", label: "Example supplier",
          asset: "ZEC", amountAtomic: String(amount), route: "zec-shielded", address: recipient,
          status: "awaiting-wallet-proposal" }] };
      BusinessClient.prototype.command = async (_id, command) => {
        if (command.type === "business.snapshot") return snapshot;
        if (command.type === "operations.snapshot") return { records: command.collection === "batches" ? [payout] : [], recipients: [] };
        if (command.type === "wallet.permission") return {};
        if (command.type === "batch.authorizeItem") {
          if (command.walletId === gid && command.id === payout.id && command.itemId === payout.rows[0].id
              && command.intentId === payout.rows[0].intentId) return { proposalId, row: payout.rows[0] };
        }
        throw new Error("Unexpected synthetic Business command");
      };
      ui.tab = "payouts";
    } else ui.tab = "approvals";
    document.documentElement.dataset.theme = seat === 1 ? "dark" : "light";
    draw();
  }, { seat, mode, transactionId, proposalId, recipient, amount, fee });
  return page;
}

const drawer = page => page.getByRole("dialog", { name: "Payment details" });
const stage = page => drawer(page).locator(".pay-status");
const approval = page => drawer(page).getByRole("button", { name: "Approve payment", exact: true });
async function capture(page, mode, name) {
  await settleOverview(page);
  await page.screenshot({ path: resolve(output, `${mode}-${name}.png`) });
}
async function navigate(page, tab) {
  const dock = page.locator("#tabbar-" + tab);
  if (await dock.isVisible()) {
    await dock.click();
    return;
  }
  const menu = page.getByRole("button", { name: "Menu", exact: true });
  if (await menu.isVisible()) await menu.click();
  const control = page.locator("#tab-" + tab);
  const group = control.locator("xpath=ancestor::details[1]");
  if (await group.count() && await group.getAttribute("open") === null) await group.locator(":scope > summary").click();
  await control.click();
}

async function handoff(mode) {
  const store = { session: null, commits: {} };
  const desktop = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
  const mobile = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, reducedMotion: "reduce" });
  try {
    const sender = await mount(desktop, 1, mode, store);
    const signer = await mount(mobile, 2, mode, store);
    const publish = (page, phase = "", session = store.session, commits = store.commits) =>
      page.evaluate(data => globalThis.showHandoff(data), { session, commits, phase });
    if (mode === "business") {
      await sender.getByRole("button", { name: "Open details", exact: true }).click();
      await sender.getByRole("button", { name: "Review in signing wallet", exact: true }).click();
    } else {
      const notes = await sender.evaluate(async () => {
        const { state } = await import("/app-state.js");
        return (await import("/earn-model.js")).loadEarnPositions(state.gid);
      });
      assert.equal(notes.length, 1);
      assert.equal(notes[0].status, "draft");
      assert.equal(notes[0].proposalId, undefined);
      assert.equal(store.session, null, "Closing Send leaves only a local draft");
    }
    await sender.getByRole("button", { name: "Review payment", exact: true }).click();
    await capture(sender, mode, "input-review");
    await sender.getByRole("button", { name: "Request approvals", exact: true }).click();
    await sender.waitForFunction(async sid => {
      const { state, ui } = await import("/app-state.js");
      return state.sid === sid && ui.tab === "approvals";
    }, proposalId);
    assert.ok(store.session, "The normal request button writes one synthetic proposal");
    assert.deepEqual(store.commits, {}, "Requesting an approval does not approve the payment");
    const handoff = sender.locator(".approval-handoff");
    await handoff.getByText("Payment from review", { exact: true }).waitFor();
    assert.match(await handoff.innerText(), /Waiting for the wallet to read.*Reviewed total.*0\.2501.*Network fee.*0\.0001/s);
    assert.equal(await handoff.locator(".approval-handoff-recipient .mono").evaluate(node =>
      node.textContent.replace(/\s/g, "")), recipient);
    assert.equal(await sender.getByRole("heading", { name: "No approvals waiting", exact: true }).count(), 0);
    assert.equal(await sender.locator('[data-key="pay-' + proposalId + '"]').count(), 0,
      "A write acknowledgement does not create a proposal row before the wallet reads it");
    await capture(sender, mode, "just-requested");
    await publish(sender);
    await approval(sender).waitFor();
    await capture(sender, mode, "sender-recorded");
    await drawer(sender).getByRole("button", { name: "Close", exact: true }).click();
    const selected = sender.locator('[data-key="pay-' + proposalId + '"]');
    await selected.waitFor();
    assert.equal(await selected.count(), 1, "The handoff appears once in the Approvals queue");
    assert.ok(await handoff.locator('[data-key="pay-' + proposalId + '"]').isVisible());
    assert.match(await selected.innerText(), /Leaves the wallet.*0\.2501.*Recipient.*0\.25/s);
    await sender.waitForFunction(id => document.activeElement?.dataset.key === "pay-" + id, proposalId);
    await capture(sender, mode, "located-in-approvals");
    await selected.click();
    await approval(sender).click();
    await sender.getByText("Approval recorded for this device.", { exact: true }).waitFor();
    assert.deepEqual(Object.keys(store.commits), ["1"]);
    await publish(sender);
    assert.match(await stage(sender).innerText(), /1 of 2 approvals received.*When device 2 \(Phone\) is available/s);
    await capture(sender, mode, "waiting-for-phone");
    await publish(sender, "unverified-device");
    assert.match(await stage(sender).innerText(), /1 of 2 approvals received.*On another signing device/s);
    assert.doesNotMatch(await stage(sender).innerText(), /When device 2/);
    await publish(sender, "unread");
    assert.ok(await stage(sender).getByRole("heading", { name: "Approval count unavailable", exact: true }).isVisible());
    assert.doesNotMatch(await stage(sender).innerText(), /When device 2/);
    await publish(sender);

    await publish(signer);
    const row = signer.locator('[data-key="pay-' + proposalId + '"]');
    await row.waitFor();
    assert.equal(await signer.locator(".approval-handoff").count(), 0,
      "The sender’s handoff highlight stays in their browser");
    await capture(signer, mode, "recipient-approvals-list");
    await row.tap();
    await publish(signer);
    await signer.waitForFunction(() => document.activeElement?.dataset.key === "payment-review-title");
    assert.match(await stage(signer).innerText(), /Your approval is needed.*Your approval would meet the threshold/s);
    assert.match(await drawer(signer).locator("[data-review=context]").innerText(), /Example .*wallet.*Zcash Testnet/s);
    assert.ok(await drawer(signer).getByRole("button", { name: "Copy recipient address", exact: true }).isVisible());
    if (mode === "individual") {
      await publish(signer, "old-estimate");
      assert.ok(await drawer(signer).getByText(/Refresh Zcash in Approvals for an updated time estimate/).isVisible());
      assert.doesNotMatch(await drawer(signer).innerText(), /less than a minute/);
      await publish(signer);
    }
    await capture(signer, mode, "review-on-phone");
    await approval(signer).tap();
    await signer.getByText("Approval recorded for this device.", { exact: true }).waitFor();
    assert.deepEqual(Object.keys(store.commits), ["1", "2"]);
    await publish(sender);
    assert.match(await stage(sender).innerText(), /Approval threshold reached.*Keep this wallet open on device 1 \(Laptop\)/s);
    assert.equal(await approval(sender).count(), 0);
    const signing = { ...store.session, status: "signing", package: "synthetic-package", signers: [1, 2] };
    await publish(sender, "signing", signing);
    assert.match(await stage(sender).innerText(), /Waiting for device 2 \(Phone\) to sign/);
    const signed = { ...signing, status: "signed", signed: "synthetic-signature" };
    await publish(sender, "", signed);
    assert.ok(await drawer(sender).getByRole("button", { name: "Build proof", exact: true }).isVisible());
    const final = { ...signed, status: "complete", final: { txid: transactionId, tx_hex: "00", size: 1 } };
    await publish(sender, "", { ...final, broadcastError: "Synthetic response lost" });
    assert.match(await stage(sender).innerText(), /The send did not finish.*original may still reach the chain/s);
    assert.equal(await drawer(sender).getByRole("link", { name: "View submitted transaction", exact: true }).count(), 0);
    const submitted = { ...final, status: "broadcast", broadcastTxid: transactionId, broadcastAt: Date.now() };
    await publish(sender, "", submitted);
    assert.ok(await stage(sender).getByRole("heading", { name: "Transaction submitted", exact: true }).isVisible());
    await capture(sender, mode, "submitted-in-approvals");
    await drawer(sender).getByRole("button", { name: "Open Activity record", exact: true }).click();
    await sender.waitForFunction(id => document.activeElement?.dataset.key === "payment-record-title"
      && document.querySelector(".activity-ledger [data-activity-handoff]")?.dataset.key === "pay-" + id, proposalId);
    assert.equal(await drawer(sender).getAttribute("data-payment-view"), "record");
    assert.equal(await drawer(sender).locator(".drawer-body").evaluate(node => node.scrollTop), 0);
    assert.equal(await drawer(sender).locator(".receipt-payment-name").innerText(), store.session.note);
    assert.ok(await stage(sender).getByRole("heading", { name: "Transaction submitted", exact: true }).isVisible());
    assert.equal(await stage(sender).getAttribute("data-motion-value"), "off");
    await capture(sender, mode, "submitted-receipt");
    await publish(sender, "confirmed", submitted);
    assert.ok(await stage(sender).getByRole("heading", { name: "Transaction in a block", exact: true }).isVisible());
    assert.equal(await stage(sender).getAttribute("data-motion-value"), "on");
    assert.equal(await drawer(sender).locator('[data-motion-watch="landed:zec"] [data-motion-mark]').count(), 0,
      "The receipt keeps only one confirmation cue");
    await capture(sender, mode, "confirmed-in-activity");
    await sender.keyboard.press("Escape");
    await sender.waitForFunction(id => document.activeElement?.dataset.key === "pay-" + id, proposalId);
    const activityRow = sender.locator('.activity-ledger [data-key="pay-' + proposalId + '"]');
    assert.equal(await activityRow.count(), 1);
    assert.match(await activityRow.innerText(), /0\.2501.*In a block/s);
    await capture(sender, mode, "confirmed-activity-ledger");
    if (mode === "individual") {
      const readNotes = page => page.evaluate(async () => {
        const { state } = await import("/app-state.js");
        return (await import("/earn-model.js")).loadEarnPositions(state.gid);
      });
      assert.deepEqual(await readNotes(signer), [], "Local notes stay on the originating device");
      const [note] = await readNotes(sender);
      assert.equal(note.proposalId, proposalId);
      assert.equal(note.status, "draft", "A proposal never changes the manual status");
      await navigate(sender, "earn");
      const notes = sender.getByRole("region", { name: "Local Earn notes" });
      await notes.getByText(/ZEC transfer in a block/).waitFor();
      await publish(sender, "confirmed", { ...submitted, id: "d1".repeat(10) });
      await notes.getByText(/Transfer unverified/).waitFor();
      await publish(sender, "confirmed", submitted);
      await notes.getByText("Note as earning").click();
      await notes.getByText("Note as withdrawn").click();
      await notes.getByText(/Marked withdrawn on this device/).waitFor();
      assert.equal(await notes.getByText(/ZEC transfer in a block/).count(), 1);
      assert.equal((await readNotes(sender)).length, 1);
      const expired = { ...store.session, id: "e1".repeat(10), note: "Example expired request" };
      const dismissBanner = signer.locator("#banner-close");
      if (await dismissBanner.isVisible()) await dismissBanner.click();
      await signer.keyboard.press("Escape");
      await publish(signer, "expired", expired, {});
      await navigate(signer, "activity");
      await signer.locator('.activity-ledger [data-key="pay-' + expired.id + '"]').tap();
      await stage(signer).getByRole("heading", { name: "Payment expired", exact: true }).waitFor();
      assert.equal(await approval(signer).count(), 0);
      await capture(signer, mode, "expired-on-phone");
    }
  } finally {
    await desktop.close(); await mobile.close();
  }
}

try {
  for (const mode of ["individual", "business"]) await handoff(mode);
  assert.deepEqual(errors, []);
  console.log(browserName + ": two isolated browsers exercised Individual and Business proposal and approval handoffs with synthetic stores and chain observations.");
} finally { await browser.close(); }
