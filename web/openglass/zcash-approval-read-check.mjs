// Real Zcash payment details with isolated synthetic records. No payment action is clicked.
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { browserName, browserOutput, launchTestBrowser } from "../../solspike/harness/browser-test.mjs";
import { overviewFixture, settleOverview } from "../../solspike/harness/overview-redesign-fixture.mjs";

process.chdir(fileURLToPath(new URL("../../", import.meta.url)));
const output = browserOutput("zcash-approval-read-after");
const browser = await launchTestBrowser();
const scenarios = [
  { name: "unread" },
  { name: "checked-zero", loaded: true },
  { name: "checked-one", loaded: true, count: 1 },
  { name: "stale-one", count: 1 },
  { name: "checked-quorum", loaded: true, count: 2 },
  { name: "stale-quorum", count: 2 },
  { name: "checking-retained", loaded: true, count: 2, pending: true },
  { name: "checked-packaged", loaded: true, count: 2, packaged: true },
  { name: "stale-packaged", count: 2, packaged: true },
];

async function mountPayment(page) {
  await page.evaluate(async () => {
    const { state, ui } = await import("/app-state.js");
    const { setZ } = await import("/app-engine.js");
    const { setChain } = await import("/app-chain.js");
    const { draw } = await import("/app-loop.js");
    const address = "utest1" + "r".repeat(180), amount = 125000000, fee = 10000;
    setZ({
      inspect: () => JSON.stringify({ txid: "ab".repeat(32), sighash: "synthetic-fixture",
        expiry_height: 4531000, tx_version: "v5", fee, standard_fee: fee, lines: [
          { kind: "spend", value: amount + fee },
          { kind: "output", who: address, value: amount, pool: "Orchard", memo_status: "empty" },
        ] }),
      normalizeAddress: a => a,
      payeeAddress: a => a,
      expiryState: () => JSON.stringify({ expired: false, seconds_left: 600, blocks_left: 24 }),
    });
    state.wallet.orchard_fvk = "synthetic-observation-only";
    const payment = { id: "fixture-approval-record", status: "collecting", by: 2,
      createdAt: Date.UTC(2026, 10, 12, 15), amount, fee, pczt: "synthetic-transaction-display-data",
      payees: [{ to: address, amount, memo: "" }] };
    Object.assign(state, { sid: payment.id, sessions: [payment], sessionsLoaded: true,
      sessionsSettled: true, sessionsFailed: false, shares: {} });
    setChain({ gid: state.gid, birthday: 4528000, cw: { free() {} }, sent: new Set(), received: [],
      bal: { spendable: 500000000, pending: 0, max_send: 499900000, height: 4530000, tip: 4530000 },
      balAt: Date.now(), syncing: false, error: null });
    ui.tab = "approvals";
    globalThis.setApprovalFixture = ({ loaded = false, count = 0, pending = false, packaged = false }) => {
      // A subscription failure only marks its data unavailable. The checked records stay in memory.
      if (loaded || count === 0) {
        state.commits = Object.fromEntries(Array.from({ length: count }, (_, i) => [i + 1, {}]));
      }
      state.commitsLoaded = loaded;
      state.pending = pending;
      payment.status = packaged ? "signing" : "collecting";
      payment.package = packaged ? "synthetic-package-display-data" : undefined;
      payment.signers = packaged ? [1, 2] : undefined;
      draw();
    };
  });
}

let rendered = 0;
try {
  for (const [width, height] of [[1440, 900], [390, 844], [320, 780]]) {
    const context = await browser.newContext({ viewport: { width, height }, reducedMotion: "reduce" });
    const page = await context.newPage();
    const errors = [], priorActions = new Map();
    page.on("pageerror", error => errors.push(error.name));
    await overviewFixture(context, page, { messaging: true });
    await mountPayment(page);
    const drawer = page.getByRole("dialog", { name: "Payment details" });
    const progress = drawer.getByRole("region", { name: "Payment approval progress" });
    const steps = drawer.getByRole("region", { name: "Steps of the payment" }).locator(".step");
    const heading = drawer.locator(".pay-status h3");

    for (const scenario of scenarios) {
      const { name, loaded, count = 0, pending, packaged } = scenario;
      await page.evaluate(scenario => globalThis.setApprovalFixture(scenario), scenario);
      await settleOverview(page);
      // A loading placeholder may redraw once after its 150 ms delay and 300 ms minimum.
      await page.waitForTimeout(500);
      assert.equal(await progress.isVisible(), true);
      const current = loaded && !pending;
      const cached = !current && !pending && count > 0;
      const earlier = `Last checked: ${count} approval record${count === 1 ? "" : "s"}.`;
      const summary = await progress.innerText();
      assert.equal(await progress.locator(".approval-device").count(), current ? 3 : 0, name);
      assert.equal(await progress.locator(".approval-quorum").count(), current ? 1 : 0, name);
      if (!current) assert.match(summary, /Missing records cannot tell you which devices have approved/);
      assert.match(summary, current ? new RegExp(`${count} of 2`) : /Count unavailable/, name);
      assert.equal(summary.includes("Last checked:"), cached, name);
      assert.equal((await steps.nth(1).locator("h3").innerText()).includes("count unavailable"), !current, name);
      if (loaded) priorActions.set(name, await drawer.locator(".drawer-foot button").allInnerTexts());
      if (cached) {
        assert.ok(summary.includes(earlier));
        const live = await page.locator("#payment-approval-announcement").textContent();
        assert.ok(live.includes("Approval count unavailable.") && live.includes(earlier));
        assert.deepEqual(await drawer.locator(".drawer-foot button").allInnerTexts(),
          priorActions.get(name.replace("stale-", "checked-")), name);
        assert.doesNotMatch(await drawer.innerText(), /No further approvals are needed|build the signing package/);
      }
      if (packaged) {
        assert.equal(await heading.innerText(), "Signing");
        assert.match(await steps.nth(2).innerText(), /Signing · 0 of 2 shares/);
      } else if (cached) {
        assert.equal(await heading.innerText(), "Approval count unavailable");
        assert.match(await steps.nth(2).innerText(), /current approval count is unavailable/);
      }
      if (name === "checked-quorum") {
        assert.equal(await heading.innerText(), "Approval threshold reached");
        assert.equal(await drawer.getByRole("heading", { name: "Approval threshold reached", exact: true }).count(), 1);
      }
      assert.match(await drawer.locator(".drawer-head [data-review=context]").innerText(), /Everyday wallet.*Zcash Testnet/s);
      if (pending) assert.match(summary, /Checking approval records/);

      await drawer.locator(".drawer-body").evaluate(n => { n.scrollTop = 0; });
      await page.screenshot({ path: resolve(output, `${width}-${name}-drawer.png`) });
      await progress.scrollIntoViewIfNeeded();
      await page.screenshot({ path: resolve(output, `${width}-${name}-progress.png`) });
      assert.ok(await progress.evaluate(n => n.scrollWidth <= n.clientWidth + 1), `${width} ${name} fits`);
      if (!current && width === 320) {
        assert.ok(await progress.locator(".approval-count strong").evaluate(n => {
          const word = document.createRange();
          word.setStart(n.firstChild, "Count ".length);
          word.setEnd(n.firstChild, n.textContent.length);
          return word.getClientRects().length === 1;
        }), `${name}: unavailable fits on one line`);
      }
      rendered++;
    }
    await page.evaluate(() => globalThis.setApprovalFixture({ loaded: true }));
    assert.match(await progress.innerText(), /0 of 2/);
    assert.doesNotMatch(await progress.innerText(), /Last checked/);
    if (width === 320) {
      assert.equal(await drawer.locator(".approval-verify li").count(), 3);
      for (const loaded of [false, true]) {
        await page.evaluate(loaded => {
          document.documentElement.style.fontSize = "200%";
          globalThis.setApprovalFixture({ loaded });
        }, loaded);
        await settleOverview(page);
        const wide = await drawer.evaluate(node => [...node.querySelectorAll(
          ".approval-stage, .approval-policy, .approval-verify, .review-heading, .review-costs, .drawer-foot, .payment-stage-bar, .pay-status"
        )].filter(n => n.scrollWidth > n.clientWidth + 1).map(n => [n.className, n.scrollWidth, n.clientWidth]));
        assert.deepEqual(wide, [], "Approval labels and checks fit at 200% root text");
      }
    }
    assert.deepEqual(errors, []);
    await context.close();
  }
  console.log(`${browserName}: verified ${rendered} rendered Zcash approval states, action labels, and freshness announcements.`);
} finally {
  await browser.close();
}
