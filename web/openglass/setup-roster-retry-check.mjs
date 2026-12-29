// Normal wallet entry and setup rendering fed by an inert, disposable store.
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { browserOutput, launchTestBrowser } from "../../solspike/harness/browser-test.mjs";
import { overviewFixture, settleOverview } from "../../solspike/harness/overview-redesign-fixture.mjs";

process.chdir(fileURLToPath(new URL("../../", import.meta.url)));
const baseline = process.env.ZIGS_SETUP_ROSTER_RETRY_BASELINE === "1";
const output = browserOutput(baseline ? "setup-roster-retry-before" : "setup-roster-retry-after");
const browser = await launchTestBrowser();
const isFocused = node => node.evaluate(element => element === document.activeElement);

async function mount(context, page, theme) {
  await overviewFixture(context, page, { messaging: true });
  await page.evaluate(async theme => {
    const { setDb, openGroup } = await import("/app-groups.js");
    const { state, ui } = await import("/app-state.js");
    const { setSecrets } = await import("/app-keystore.js");
    const { signPins } = await import("/app-filter.js");
    const { onLink } = await import("/app-setup.js");
    const { sol } = await import("/app-sol.js");
    sol.open = () => {};
    setSecrets({});

    const groups = [
      { ...state.g, name: "Example guided wallet", version: 2 },
      { ...state.groups[1], name: "Example basic wallet", version: 1 },
    ];
    for (const g of groups) delete signPins["version:" + g.id];
    const watches = new Map();
    const watch = path => ({
      onSnapshot(receive, fail) {
        if (!watches.has(path)) watches.set(path, []);
        const record = { receive, fail, stopped: false };
        watches.get(path).push(record);
        return () => { record.stopped = true; };
      },
    });
    const retries = [];
    setDb({ doc: watch, collection: watch, retryInitialRead: wallet => retries.push(wallet) });
    document.documentElement.dataset.theme = theme;
    let gid = "";
    const attempts = (wallet = gid) => watches.get("groups/" + wallet + "/seats");
    const snapshot = seatIds => ({ docs: seatIds.map(seat => ({ id: String(seat),
      data: () => ({ uid: "synthetic-device-" + seat, name: "Example device " + seat }) })) });
    globalThis.rosterRetryFixture = {
      open(index) {
        const g = groups[index];
        gid = g.id;
        ui.tab = "overview";
        openGroup(gid);
        onLink({ state: "open" });
        watches.get("groups/" + gid).at(-1).receive({ id: gid, exists: true, data: () => g });
      },
      async details(action, index = -1) {
        ui.tab = "settings";
        const reads = watches.get("groups/" + gid + "/meta/wallet");
        const request = reads.at(index);
        if (action === "fail") request.fail?.();
        if (action === "empty") request.receive({ exists: false });
        (await import("/app-loop.js")).draw();
        return { gid: state.gid, retries, stopped: reads.map(read => read.stopped) };
      },
      link(open) {
        const other = groups.find(group => group.id !== gid);
        onLink({ state: "retrying", code: 0, retryAt: Date.now() + 5000,
          groups: { [gid]: { open }, [other.id]: { open: false } } });
      },
      fail(index = attempts().length - 1) { attempts()[index].fail({ code: "permission-denied" }); },
      read(seatIds, index = attempts().length - 1) {
        attempts()[index].receive(snapshot(seatIds));
      },
      facts() {
        return { watchers: attempts().map(watch => watch.stopped), seats: Object.keys(state.seats),
          loaded: state.seatsLoaded, issue: state.seatReadIssue?.status ?? null };
      },
      late(groupIndex, attemptIndex) {
        const old = attempts(groups[groupIndex].id)[attemptIndex];
        old.receive(snapshot([3]));
        old.fail({ code: "permission-denied" });
        return old.stopped;
      },
    };
  }, theme);
}

async function capture(page, state, surface, width) {
  await settleOverview(page);
  await page.screenshot({ path: resolve(output, `${surface}-${state}-${width}.png`),
    fullPage: true, animations: "disabled" });
}

try {
  for (const [width, height, theme] of [[1440, 900, "dark"], [390, 844, "light"]]) {
    const context = await browser.newContext({ viewport: { width, height }, reducedMotion: "reduce" });
    const page = await context.newPage();
    page.setDefaultTimeout(7000);
    const errors = [];
    page.on("pageerror", error => errors.push(error.name));
    await mount(context, page, theme);
    const call = async (name, ...args) => {
      const result = await page.evaluate(({ name, args }) => globalThis.rosterRetryFixture[name](...args), { name, args });
      await settleOverview(page);
      return result;
    };
    const retry = page.getByRole("button", { name: "Retry reading devices", exact: true });
    const unavailable = page.getByRole("alert").filter({ hasText: /could not read this wallet’s device records/i });
    const numbered = page.getByRole("button", { name: /^(Join as|Play) device / });
    const join = seat => page.getByRole("button", { name: "Join as device " + seat, exact: true });
    const reviewInvitation = page.getByRole("button", { name: "Continue to device setup", exact: true });
    const heading = page.locator('[data-key="wallet-entry-title"]');

    for (const [index, surface] of ["guided", "basic"].entries()) {
      await call("open", index);
      const initial = await call("facts");
      assert.equal(initial.loaded, false);
      assert.equal(await retry.count(), 0);
      assert.equal(await numbered.count(), 0);
      await call("fail");
      assert.equal(await retry.isVisible(), !baseline);
      assert.equal(await unavailable.isVisible(), !baseline);
      assert.equal(await numbered.count(), 0);
      await capture(page, "first-failure", surface, width);
      if (baseline) {
        assert.ok(await page.getByText("Reading device records…", { exact: true }).first().isVisible());
        await call("open", index);
        await call("read", [1]);
        await call("fail");
        assert.ok(await join(2).isVisible(), "The old screen still presents the cached slot after failure");
        await capture(page, "stale-failure", surface, width);
        continue;
      }

      const oldRetry = await retry.elementHandle();
      assert.ok(oldRetry);
      await call("link", false);
      await retry.press("Enter");
      await settleOverview(page);
      assert.equal(await retry.getAttribute("aria-disabled"), "true");
      assert.ok(await isFocused(retry), "Retry stays focused while the replacement subscription opens");
      assert.ok(await page.getByText("Waiting for this wallet to reconnect…", { exact: true }).isVisible());
      await capture(page, "waiting-to-reconnect", surface, width);
      await call("link", true);
      assert.ok(await page.getByText("Reading device records again…", { exact: true }).isVisible(),
        "An unrelated wallet that is still offline does not hide this wallet's reconnect");
      assert.ok(await isFocused(retry));
      assert.equal(await numbered.count(), 0);
      await oldRetry.evaluate(node => node.click());
      assert.deepEqual(await call("facts"), {
        watchers: [true, false], seats: [], loaded: false, issue: "retrying",
      }, "Repeating the old event cannot create another listener");
      await call("read", [1, 2], 0);
      await call("fail", 0);
      assert.deepEqual(await call("facts"), {
        watchers: [true, false], seats: [], loaded: false, issue: "retrying",
      }, "Old snapshot and error callbacks cannot update the current wallet");
      await capture(page, "retrying", surface, width);

      await call("fail");
      assert.ok(await unavailable.isVisible());
      assert.ok(await isFocused(retry));
      await retry.press("Enter");
      await settleOverview(page);
      await call("read", [1]);
      assert.equal(await retry.count(), 0);
      assert.ok(await isFocused(heading), "Completion returns focus to that setup's heading");
      if (surface === "guided") {
        assert.ok(await reviewInvitation.isVisible());
        assert.equal(await numbered.count(), 0, "Restored roster opens the invitation preview first");
        await reviewInvitation.press("Enter");
        await join(2).waitFor();
      }
      assert.ok(await join(2).isVisible());

      await call("fail");
      assert.ok(await unavailable.isVisible());
      assert.equal(await numbered.count(), 0, "Cached roster is not an actionable current roster");
      const stale = await call("facts");
      assert.deepEqual(stale.seats, ["1"]);
      assert.equal(stale.loaded, true);
      assert.equal(stale.issue, "failed");
      const retained = page.locator(surface === "guided" ? ".setup-device-list" : ".seat-grid");
      assert.ok(await retained.getByText("Example device 1", { exact: true }).isVisible(),
        "Keep the previously read device identity visible");
      await capture(page, "stale-failure", surface, width);
      await retry.press("Enter");
      await settleOverview(page);
      const exit = surface === "guided"
        ? page.getByRole("button", { name: "Save and exit", exact: true })
        : page.locator(":is(#side-nav,#tab-bar) button:visible").first();
      await exit.evaluate(node => {
        globalThis.rosterRetryFixture.read([1, 2]);
        node.focus();
      });
      await settleOverview(page);
      assert.ok(await join(3).isVisible(), "The next action uses the replacement roster");
      assert.equal(await join(2).count(), 0);
      assert.ok(await isFocused(exit), "A deliberate focus move between a fresh snapshot and paint wins");
    }
    if (!baseline) {
      await call("fail");
      await retry.press("Enter");
      await settleOverview(page);
      const prior = await call("facts");
      assert.equal(prior.issue, "retrying");
      await call("open", 0);
      const next = await call("facts");
      assert.equal(next.issue, null);
      assert.equal(next.loaded, false);
      assert.ok(await call("late", 1, prior.watchers.length - 1), "Leaving stops the old retry listener");
      assert.deepEqual(await call("facts"), next, "The old wallet's callbacks cannot leak into another wallet");
      assert.equal(await retry.count(), 0);

      await call("fail");
      assert.ok(await unavailable.isVisible());
      await retry.focus();
      await call("read", [1]);
      assert.ok(await reviewInvitation.isVisible(), "A reconnect snapshot of the same listener restores the invitation preview");
      assert.equal(await retry.count(), 0);
      assert.deepEqual((await call("facts")).watchers, next.watchers, "Automatic recovery does not replace its listener");
      assert.ok(await isFocused(heading), "Automatic recovery also restores the still-focused Retry");
      await reviewInvitation.press("Enter");
      await join(2).waitFor();
      assert.ok(await join(2).isVisible());

      const before = await call("details", "fail");
      const wallet = page.getByRole("region", { name: "Wallet", exact: true });
      assert.ok(await wallet.getByText("Example guided wallet", { exact: true }).isVisible());
      const detailsRetry = wallet.getByRole("button", { name: "Retry wallet details" });
      await detailsRetry.press("Enter");
      await settleOverview(page);
      assert.ok(await isFocused(detailsRetry));
      assert.equal(await detailsRetry.getAttribute("aria-disabled"), "true");
      const after = await call("details", "empty", -2);
      assert.equal(after.gid, before.gid);
      assert.deepEqual(after.retries, [...before.retries, before.gid]);
      assert.deepEqual(after.stopped.slice(-2), [true, false]);
      assert.ok(await detailsRetry.isVisible(), "A stale response cannot clear the active retry");
      await call("details", "fail");
      assert.ok(await detailsRetry.isEnabled(), "Another refusal restores the retry action");
      await detailsRetry.press("Enter");
      await settleOverview(page);
      await call("details", "empty");
      assert.equal(await detailsRetry.count(), 0);
      assert.ok(await isFocused(wallet.getByRole("button", { name: "Return to wallet" })));
    }
    assert.deepEqual(errors, []);
    await context.close();
  }
  console.log(baseline ? "Reproduced invisible first and stale setup roster errors."
    : "Verified first and stale roster errors, scoped retries, callback isolation, and setup focus.");
} finally {
  await browser.close();
}
