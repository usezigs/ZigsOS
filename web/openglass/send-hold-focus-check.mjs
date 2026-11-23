// Exercise the existing Zcash Send-hold confirmation with a synthetic approval record.
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { browserOutput, launchTestBrowser } from "../../solspike/harness/browser-test.mjs";
import { overviewFixture, settleOverview } from "../../solspike/harness/overview-redesign-fixture.mjs";

process.chdir(fileURLToPath(new URL("../../", import.meta.url)));
const baseline = process.env.ZIGS_SEND_HOLD_FOCUS_BASELINE === "1";
const output = browserOutput(baseline ? "send-hold-before" : "send-hold-after");
const browser = await launchTestBrowser();
const focused = locator => locator.evaluate(node => node === document.activeElement);

try {
  for (const [width, height, theme] of [[1440, 900, "dark"], [390, 844, "light"], [320, 667, "light"]]) {
    const context = await browser.newContext({ viewport: { width, height }, reducedMotion: "reduce" });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", error => errors.push(error.name));
    await overviewFixture(context, page, { messaging: true });
    await page.evaluate(async theme => {
      const { state, ui } = await import("/app-state.js");
      const { setSecrets } = await import("/app-keystore.js");
      const { draw } = await import("/app-loop.js");
      const { setZ } = await import("/app-engine.js");
      const id = "synthetic-send-hold";
      setZ({});
      setSecrets({ [state.gid + ":1"]: { marks: { [id]: { approved: "synthetic-approval", tip: 4528600 } } } });
      state.sessions = [{ id, by: 1, amount: 25000000, fee: 15000, createdAt: Date.now(),
        status: "cancelled", error: "Cancelled by a device." }];
      state.sid = id;
      ui.tab = "activity";
      document.documentElement.dataset.theme = theme;
      draw();
    }, theme);
    const dialog = page.getByRole("dialog", { name: "Payment details" });
    const card = dialog.locator('[data-key="hold-synthetic-send-hold"]');
    const open = card.getByRole("button", { name: "I checked, release", exact: true });
    const keep = card.getByRole("button", { name: "Keep the hold", exact: true });
    const release = card.getByRole("button", { name: "Release Send now", exact: true });
    await open.waitFor();
    await open.press("Enter");
    await keep.waitFor();
    assert.equal(await focused(keep), !baseline);
    assert.equal(await focused(release), false);
    if (!baseline) {
      await keep.evaluate(node => {
        const button = node.getBoundingClientRect();
        const scroller = node.closest(".drawer-body").getBoundingClientRect();
        if (button.top < scroller.top || button.bottom > scroller.bottom)
          throw new Error("The focused confirmation must be visible in the drawer.");
      });
      await page.keyboard.press("Tab");
      assert.equal(await focused(release), true);
      await page.keyboard.press("Shift+Tab");
      assert.equal(await focused(keep), true);
    }
    await settleOverview(page);
    await page.screenshot({ path: resolve(output, `confirmation-${width}.png`) });

    // The immediate next keyboard action keeps the hold. The test never releases it.
    if (baseline) await keep.press("Enter");
    else await page.keyboard.press("Enter");
    await open.waitFor();
    assert.equal(await focused(open), !baseline);
    assert.equal(await release.count(), 0);
    assert.match(await card.innerText(), /Releasing this hold does not cancel the transaction/);
    assert.deepEqual(await page.evaluate(async () => (await import("/app-payments.js")).heldApprovals()),
      ["synthetic-send-hold"]);
    await settleOverview(page);
    await page.screenshot({ path: resolve(output, `kept-${width}.png`) });
    if (!baseline) {
      await page.keyboard.press("Enter");
      await keep.waitFor();
      assert.equal(await focused(keep), true);
      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "detached" });
      assert.deepEqual(await page.evaluate(async () => (await import("/app-payments.js")).heldApprovals()),
        ["synthetic-send-hold"]);
    }
    assert.deepEqual(errors, []);
    await context.close();
  }
  console.log(baseline ? "Captured lost keyboard focus in the Send hold confirmation."
    : "Verified that keyboard confirmation defaults to keeping the existing Send hold.");
} finally {
  await browser.close();
}
