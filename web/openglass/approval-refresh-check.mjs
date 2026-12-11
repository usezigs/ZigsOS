// Real Approvals and runSync with a deferred rendering fixture. No RPCs, keys, or transactions.
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { browserOutput, launchTestBrowser } from "../../solspike/harness/browser-test.mjs";
import { overviewFixture, settleOverview } from "../../solspike/harness/overview-redesign-fixture.mjs";

process.chdir(fileURLToPath(new URL("../../", import.meta.url)));
const output = browserOutput("approval-refresh-after");
const browser = await launchTestBrowser();
const checkedAt = "2025-01-03T10:00:00.000Z";

async function seed(page) {
  await page.evaluate(async checkedAt => {
    const { state, ui } = await import("/app-state.js");
    const { setChain } = await import("/app-chain.js");
    const { setZ } = await import("/app-engine.js");
    const { signPins } = await import("/app-filter.js");
    const { overviewFixtureSol } = await import("/app-sol.js");
    const { draw } = await import("/app-loop.js");
    const url = location.origin + "/synthetic-zcash-node";
    const balance = { spendable: 500000000, pending: 0, max_send: 499900000, height: 4530000, tip: 4530000 };
    let attemptCalls = 0, pending = null;
    setZ({ latestHeight: async server => {
      if (server !== url) throw new Error("Unexpected fixture server");
      return balance.tip;
    }, isDeepReorg: () => false, normalizeAddress: value => value, payeeAddress: value => value });
    function chainFor(gid, known, error) {
      const cw = {
        sync: () => {
          attemptCalls++;
          return new Promise((resolve, reject) => { pending = { resolve, reject }; });
        },
        received: () => "[]", sent: () => "[]", mempool: async () => "[]", free() {},
      };
      return { gid, cw, url, net: { servers: [url] }, birthday: 4528000, sent: new Set(), received: [],
        error, syncing: false, bal: known ? balance : null, balAt: known ? Date.parse(checkedAt) : null };
    }
    globalThis.approvalRefreshFixture = {
      mount(known, other = false) {
        if (other) {
          state.g = state.groups[1]; state.gid = state.g.id;
          signPins["version:" + state.gid] = "3";
          signPins["confirmednet:" + state.gid] = "testnet";
        }
        const address = "utest1" + "r".repeat(180);
        state.sessions = known && !other ? [{ id: "fixture-zec-review", status: "collecting", by: 1,
          amount: 25000000, createdAt: Date.now() - 25000, payees: [{ to: address, amount: 25000000 }] }] : [];
        Object.assign(state, { sessionsLoaded: true, sessionsSettled: true, sessionsFailed: false,
          pending: false, ignored: 0, sid: null });
        overviewFixtureSol("synced", [], known && !other ? [{ id: "fixture-sol-review", title: "Team payment", by: 1 }] : []);
        setChain(chainFor(state.gid, known, other ? "" : "Synthetic sync unavailable"));
        ui.tab = "approvals";
        draw();
      },
      calls: () => attemptCalls,
      complete(error) {
        const attempt = pending;
        pending = null;
        if (error) attempt.reject(new Error(error));
        else attempt.resolve(JSON.stringify({ ...balance, height: balance.height + 1, tip: balance.tip + 1 }));
      },
    };
  }, checkedAt);
}

try {
  for (const [width, height] of [[1440, 900], [390, 844], [320, 780]]) {
    const context = await browser.newContext({ viewport: { width, height }, reducedMotion: "reduce" });
    const page = await context.newPage(); page.setDefaultTimeout(8000);
    const errors = [];
    page.on("pageerror", error => errors.push(error.name));
    await overviewFixture(context, page, { messaging: true });
    await seed(page);
    const panel = page.locator("#panel-approvals");
    const retry = panel.locator('button[data-key^="approvals-refresh-zcash:"]');
    const proposal = panel.locator('button[data-key="sol-fixture-sol-review"]');
    const counts = panel.locator(".approval-section-count");
    const status = panel.locator(".approval-checked-status");
    const timestamp = status.locator("time");
    const mount = (known, other = false) => page.evaluate(([known, other]) =>
      globalThis.approvalRefreshFixture.mount(known, other), [known, other]);
    const complete = error => page.evaluate(error => globalThis.approvalRefreshFixture.complete(error), error);
    const calls = () => page.evaluate(() => globalThis.approvalRefreshFixture.calls());
    const focus = control => control.evaluate(node => node === document.activeElement);
    const capture = async label => {
      const noOverflow = await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);
      assert.equal(noOverflow, true, `${label} fits ${width}px`);
      await page.evaluate(() => window.scrollTo(0, 0));
      await settleOverview(page);
      await page.screenshot({ path: resolve(output, `${width}-${label}.png`), fullPage: true });
    };
    const attempt = async expected => {
      await retry.press("Enter");
      await page.waitForFunction(count => globalThis.approvalRefreshFixture.calls() === count, expected);
      await settleOverview(page);
      assert.equal(await retry.getAttribute("aria-disabled"), "true");
      assert.equal(await focus(retry), true, "a busy refresh keeps keyboard focus");
      assert.equal(await retry.innerText(), "Checking…");
      assert.match(await status.innerText(), /Checking Zcash/);
    };

    await mount(false);
    assert.equal(await timestamp.count(), 0, "the failed first read has no invented timestamp");
    assert.match(await panel.innerText(), /Zcash sync failed/);
    await capture("first-failure");
    await attempt(1);
    await retry.evaluate(button => { button.click(); button.click(); });
    assert.equal(await calls(), 1, "clicks while busy cannot start another sync");
    // A repeat of the same error still settles the control even if the balance view is unchanged.
    await complete("Synthetic sync unavailable"); await settleOverview(page);
    assert.equal(await retry.isEnabled(), true);
    assert.equal(await focus(retry), true, "a failed refresh returns the focused action to ready");
    assert.match(await panel.innerText(), /Zcash sync failed/);
    assert.equal(await timestamp.count(), 0);
    await capture("first-retry-failed");

    await mount(true);
    const knownRows = await panel.locator(".approval-request").evaluateAll(nodes => nodes.map(node => node.dataset.key));
    assert.deepEqual(knownRows, ["sol-fixture-sol-review", "pay-fixture-zec-review"]);
    assert.deepEqual(await counts.allTextContents(), ["1", "1"]);
    assert.equal(await timestamp.getAttribute("datetime"), checkedAt);
    await capture("retained-failure");
    await attempt(2);
    assert.deepEqual(await counts.allTextContents(), ["1", "1"]);
    assert.equal(await timestamp.getAttribute("datetime"), checkedAt);
    await capture("retained-refreshing");
    await proposal.focus();
    await complete("Synthetic refresh unavailable"); await settleOverview(page);
    assert.equal(await focus(proposal), true, "settlement keeps focus where the user moved it");
    assert.equal(await timestamp.getAttribute("datetime"), checkedAt);
    assert.deepEqual(await counts.allTextContents(), ["1", "1"]);

    await attempt(3);
    await complete(null); await settleOverview(page);
    assert.equal(await retry.isEnabled(), true);
    assert.equal(await focus(retry), true, "successful refresh keeps keyboard focus in Approvals");
    assert.notEqual(await timestamp.getAttribute("datetime"), checkedAt);
    assert.doesNotMatch(await panel.innerText(), /Zcash sync failed/);
    assert.deepEqual(await counts.allTextContents(), ["1", "1"]);
    assert.deepEqual(await panel.locator(".approval-request").evaluateAll(nodes => nodes.map(node => node.dataset.key)), knownRows);
    await capture("retained-refreshed");

    if (width === 390) {
      await attempt(4);
      const staleRouteControl = await retry.elementHandle();
      await panel.getByRole("button", { name: "View activity", exact: true }).press("Enter");
      await page.locator("#panel-activity").waitFor();
      await complete(null); await settleOverview(page);
      await staleRouteControl.evaluate(button => button.click());
      assert.equal(await calls(), 4, "an old Approvals control cannot refresh from Activity");
      assert.equal(await focus(page.locator("#panel-activity")), true);

      await mount(true);
      await attempt(5);
      const staleWalletControl = await retry.elementHandle();
      await mount(true, true);
      assert.equal(await retry.isEnabled(), true, "a different wallet never inherits busy state");
      await panel.getByRole("button", { name: "View activity", exact: true }).focus();
      await complete("Synthetic previous wallet failure"); await settleOverview(page);
      await staleWalletControl.evaluate(button => button.click());
      assert.equal(await calls(), 5, "a detached control cannot refresh the previous wallet");
      assert.equal(await focus(panel.getByRole("button", { name: "View activity", exact: true })), true);
      assert.doesNotMatch(await panel.innerText(), /sync failed|previous wallet failure/);
      assert.equal(await timestamp.getAttribute("datetime"), checkedAt);
    }
    assert.deepEqual(errors, []);
    await context.close();
  }
  console.log("Approvals Refresh: three widths, deferred failure and success, unchanged proposals, and scoped focus verified");
} finally { await browser.close(); }
