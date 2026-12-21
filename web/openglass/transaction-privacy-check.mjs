// Render the real Zcash payment drawer from synthetic decoder answers. No payment actions run.
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { browserOutput, launchTestBrowser } from "../../solspike/harness/browser-test.mjs";
import { overviewFixture, settleOverview } from "../../solspike/harness/overview-redesign-fixture.mjs";

process.chdir(fileURLToPath(new URL("../../", import.meta.url)));
const baseline = process.env.ZIGS_TRANSACTION_PRIVACY_BASELINE === "1";
const output = browserOutput(baseline ? "transaction-privacy-before" : "transaction-privacy");
const browser = await launchTestBrowser();
const context = await browser.newContext({ reducedMotion: "reduce" });
const page = await context.newPage();
const errors = [];
page.on("pageerror", error => errors.push(error.message));

async function show(mode, submitted = false) {
  await page.evaluate(async ({ mode, submitted }) => {
    const { state, ui } = await import("/app-state.js");
    const { setZ } = await import("/app-engine.js");
    const { setChain } = await import("/app-chain.js");
    const { swapNote } = await import("/app-swap-zec.js");
    const txid = "ab".repeat(32);
    const shielded = { kind: "output", pool: "Orchard", who: "utest1" + "q".repeat(180),
      value: 25_000_000, memo_status: "empty" };
    const direct = { ...shielded, pool: "Transparent", who: "tm" + "x".repeat(33) };
    const change = { ...shielded, who: "change (back to this wallet)", value: 10_000 };
    const outputs = mode === "mixed" ? [shielded, { ...direct, value: 5_000_000 }]
      : ["public", "swap", "different-submission"].includes(mode) ? [direct]
        : mode === "unclassified" ? [{ ...shielded, pool: "Future pool" }] : [shielded];
    const amount = outputs.reduce((sum, row) => sum + row.value, 0);
    const fee = 15_000;
    state.wallet.orchard_fvk = "synthetic-viewing-fixture";
    setZ({
      normalizeAddress: value => value, payeeAddress: value => value,
      inspect: () => JSON.stringify(mode === "unreadable" ? { error: "Synthetic unreadable proposal" }
        : { txid, sighash: "synthetic-review", tx_version: "v5", fee, standard_fee: fee,
          expiry_height: 4500030, lines: [{ kind: "spend", value: amount + fee + change.value },
            change, ...outputs] }),
      expiryState: () => JSON.stringify({ expired: false, seconds_left: 1200, blocks_left: 30 }),
    });
    setChain({ gid: state.gid, cw: {}, bal: { spendable: 100_000_000, height: 4500000, tip: 4500000 },
      balAt: Date.now(), sent: new Set(), received: [] });
    const ss = { id: "synthetic-" + mode, pczt: "fixture-" + mode, status: "collecting",
      createdAt: Date.now(), by: 1, amount, fee,
      payees: outputs.map(row => ({ to: row.who, amount: row.value, memo: "" })) };
    if (mode === "swap") ss.note = swapNote("2030-01-01T00:00:00.000Z");
    if (mode === "mismatch") ss.payees[0].amount -= 1;
    if (submitted) Object.assign(ss, { status: "broadcast", broadcastAt: Date.now(),
      final: { txid, tx_hex: "00", size: 1 },
      broadcastTxid: mode === "different-submission" ? "cd".repeat(32) : txid });
    state.sessions = [ss];
    state.sid = ss.id;
    ui.tab = submitted ? "activity" : "approvals";
    document.documentElement.dataset.theme = innerWidth < 761 ? "light" : "dark";
    (await import("/app-loop.js")).draw();
  }, { mode, submitted });
  await page.getByRole("dialog", { name: "Payment details" }).waitFor();
}

const review = page.locator(".review-privacy .privacy-notice");
const chain = page.getByText("What the chain sees", { exact: true }).locator("..");
async function checkAmountSources() {
  const listed = page.locator(".transaction-receipt .to-box");
  const decoded = page.locator(".transaction-receipt .review-costs");
  assert.match(await listed.innerText(), /Proposer’s recipient list.*0\.24999999/s);
  assert.match(await decoded.innerText(), /Decoded amounts and network cost.*0\.25.*Decoded debit/s);
  assert.doesNotMatch(await decoded.innerText(), /Proposed debit/);
  assert.match(await page.locator(".transaction-receipt .leaves").innerText(), /Decoded debit/);
}
async function capture(node, name) {
  await node.scrollIntoViewIfNeeded();
  await settleOverview(page);
  await page.screenshot({ path: resolve(output, name + ".png") });
}

try {
  for (const [width, height] of [[1440, 900], [390, 844]]) {
    await page.setViewportSize({ width, height });
    await overviewFixture(context, page, { messaging: true });
    if (baseline) {
      await show("public");
      assert.match(await review.innerText(), /addresses and amounts are shielded on chain/i);
      await capture(review, `public-review-${width}`);
      await show("public", true);
      assert.equal(await chain.getByRole("img", { name: "Hidden" }).count(), 4);
      await capture(chain, `public-record-${width}`);
      continue;
    }
    for (const [mode, badge, detail, chainLabel] of [
      ["shielded", /Shielded/, /Recipient addresses and amounts are shielded on chain/, null],
      ["public", /Public recipients/, /Recipient addresses and amounts are visible on chain/, "Visible"],
      ["mixed", /Mixed recipient privacy/, /Transparent recipient addresses and amounts are visible on chain/, "Mixed"],
      ["swap", /Public recipients/, /Recipient addresses and amounts are visible on chain/, "Visible"],
      ["unreadable", /Privacy not verified/, /Privacy is not verified/, "Not verified"],
      ["unclassified", /Privacy not verified/, /Privacy is not verified/, "Not verified"],
      ["mismatch", /Privacy not verified/, /Privacy is not verified/, "Not verified"],
      ["different-submission", /Public recipients/, /Recipient addresses and amounts are visible on chain/, "Not verified"],
    ]) {
      await show(mode);
      if (mode === "mismatch") await checkAmountSources();
      assert.match(await review.locator(".privacy-badge").innerText(), badge);
      assert.match(await review.innerText(), detail);
      const recipients = page.locator(".transaction-receipt .payee-item");
      if (mode === "mixed") {
        assert.match(await recipients.first().innerText(), /Shielded on chain/);
        assert.match(await recipients.last().innerText(), /Public on chain/);
      }
      if (mode === "unclassified" || mode === "mismatch")
        assert.match(await recipients.first().innerText(), /Unverified/);
      if (mode === "swap") assert.match(await page.locator(".payment-impact").innerText(), /Proposed swap deposit/);
      if (["public", "mixed"].includes(mode)) await capture(review, `${mode}-review-${width}`);
      await show(mode, true);
      if (mode === "mismatch") await checkAmountSources();
      assert.match(await review.locator(".privacy-badge").innerText(),
        chainLabel === "Not verified" ? /^Privacy not verified$/ : badge);
      assert.equal(await chain.getByRole("img", { name: "Hidden" }).count(), chainLabel ? 2 : 4);
      if (chainLabel) {
        const facts = await chain.locator("dd").allTextContents();
        assert.deepEqual(facts.slice(0, 2), [chainLabel, chainLabel]);
      }
      if (["public", "mixed"].includes(mode)) await capture(chain, `${mode}-record-${width}`);
      if (mode === "different-submission") await capture(review, `${mode}-record-${width}`);
    }
  }
  assert.deepEqual(errors, []);
  console.log(baseline ? "Captured incorrect Zcash public payment privacy baseline." :
    "Verified Zcash recipient privacy in review and submitted records on desktop and mobile.");
} finally {
  await browser.close();
}
