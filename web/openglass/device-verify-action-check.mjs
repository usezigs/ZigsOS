// Native setup verification with fixed verification digits and no stop or sign action.
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { browserName, launchTestBrowser } from "../../solspike/harness/browser-test.mjs";
import { OVERVIEW_ORIGIN, overviewFixture, settleOverview } from "../../solspike/harness/overview-redesign-fixture.mjs";

process.chdir(fileURLToPath(new URL("../../", import.meta.url)));
const browser = await launchTestBrowser();
const hittable = button => button.evaluate(node => {
  const { left, top, width, height } = node.getBoundingClientRect();
  return node === document.activeElement
    && node.contains(document.elementFromPoint(left + width / 2, top + height / 2));
});

async function mount(context, page, theme) {
  await overviewFixture(context, page, { messaging: true });
  await page.evaluate(async theme => {
    const { state, ui } = await import("/app-state.js");
    const { setZ } = await import("/app-engine.js");
    const { setMe } = await import("/app-groups.js");
    const { gkeys, setSecrets } = await import("/app-keystore.js");
    const { signPins } = await import("/app-filter.js");
    const { beginGuided } = await import("/app-guided-setup.js");
    const { guidedSetupView } = await import("/app-setup.js");
    const { draw } = await import("/app-loop.js");
    const number = "12345 67890 12345 67890 12345 67890";
    const devices = ["Phone", "Laptop", "Reserve device"];
    state.g.version = 2;
    signPins["version:" + state.gid] = "2";
    Object.assign(state, { confirm: {}, done: {}, dkg1: {}, dkg2: {}, abort: {}, verify: {}, wallet: null, sid: null,
      seats: Object.fromEntries(devices.map((name, index) => [index + 1,
        { uid: `example-device-${index + 1}`, name, boxPk: `example-display-key-${index + 1}` }])) });
    setSecrets({ [state.gid + ":1"]: { uid: "example-device-1", boxSk: "example-display-key", boxPk: "example-display-key-1" } });
    setMe("example-device-1");
    gkeys[state.gid] = btoa("x".repeat(32)).replace(/=+$/, "");
    setZ({ safetyNumber: () => number, normalizeAddress: value => value });
    beginGuided(state.gid);
    globalThis.__messagingView = () => guidedSetupView();
    ui.tab = "overview";
    document.documentElement.dataset.theme = theme;
    globalThis.deviceVerificationFixture = {
      reported() { state.confirm[1] = { number }; state.confirm[2] = { number }; draw(); },
      reports() {
        state.abort = { 2: { reason: "Example reason " + "a".repeat(220) + " end" },
          3: { reason: "Another device report" } };
        draw();
      },
      clash() { state.confirm[2] = { number: "99999 00000 99999 00000 99999 00000" }; draw(); },
      noSeat() { setSecrets({}); draw(); },
      stopped() { return Object.keys(state.abort).length > 0; },
    };
    draw();
  }, theme);
}

try {
  for (const theme of ["dark", "light"]) {
    const context = await browser.newContext({ viewport: { width: 320, height: 568 }, reducedMotion: "reduce" });
    try {
      const page = await context.newPage();
      page.setDefaultTimeout(7000);
      const errors = [], external = [];
      page.on("pageerror", error => errors.push(error.name));
      page.on("request", request => {
        if (new URL(request.url()).origin !== OVERVIEW_ORIGIN) external.push(request.resourceType());
      });
      await mount(context, page, theme);
      const button = name => page.getByRole("button", { name, exact: true });
      const mismatch = button("Codes don’t match"), match = button("Codes match");
      const acknowledgement = page.getByRole("checkbox", { name: "I compared all 30 digits on every device." });
      await mismatch.waitFor();
      await settleOverview(page);
      assert.equal(await mismatch.count(), 1);
      const dimensions = await mismatch.evaluate(action => {
        const card = action.closest(".setup-verification-document"), code = card.querySelector(".safety");
        const follows = selector => !!(action.compareDocumentPosition(card.querySelector(selector)) & Node.DOCUMENT_POSITION_FOLLOWING);
        return { digits: code.textContent.replace(/\s/g, ""), still: code.getAnimations({ subtree: true }).length === 0,
          gap: Math.round(action.getBoundingClientRect().top - code.getBoundingClientRect().bottom),
          early: follows(".safety-details") && follows("#safety-full"), fits: document.documentElement.scrollWidth <= innerWidth + 1 };
      });
      assert.equal(dimensions.digits, "123456789012345678901234567890");
      assert.equal(await page.getByRole("group", { name: /^Group [1-6] of 6$/ }).count(), 6);
      assert.ok(dimensions.still && dimensions.early && dimensions.fits && dimensions.gap >= 0 && dimensions.gap <= 24);
      assert.ok(await match.isDisabled());
      await acknowledgement.check();
      await mismatch.press("Enter");
      const safe = button("Keep checking");
      await safe.waitFor();
      await settleOverview(page);
      assert.ok(await hittable(safe));
      assert.equal(await button("Stop setup").count(), 1);
      assert.equal(await match.count(), 0);
      await page.keyboard.press("Enter");
      await mismatch.waitFor();
      await settleOverview(page);
      assert.ok(await hittable(mismatch));
      assert.equal(await acknowledgement.isChecked(), false);
      assert.equal(await page.evaluate(() => globalThis.deviceVerificationFixture.stopped()), false);
      await page.evaluate(() => globalThis.deviceVerificationFixture.reported());
      const roster = page.locator(".setup-device-list");
      assert.match(await roster.locator('[data-device-seat="1"]').innerText(), /Compare and confirm here/i);
      assert.match(await roster.locator('[data-device-seat="2"]').innerText(), /Match reported by device/i);
      assert.ok(await match.isDisabled());
      await page.evaluate(() => globalThis.deviceVerificationFixture.clash());
      await page.getByRole("alert").filter({ hasText: "confirmed another number" }).waitFor();
      assert.equal(await match.count(), 0);
      assert.equal(await mismatch.count(), 1);
      await page.evaluate(() => globalThis.deviceVerificationFixture.noSeat());
      assert.equal(await mismatch.count(), 0);
      await page.evaluate(() => globalThis.deviceVerificationFixture.reports());
      const reports = page.locator(".setup-stop-reports");
      assert.equal(await reports.count(), 1);
      assert.doesNotMatch(await reports.innerText(), /Example reason/);
      await reports.locator("summary").press("Enter");
      assert.match(await reports.innerText(), /Example reason a{220} end.*Another device report/s);
      assert.ok(await reports.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
      assert.deepEqual(errors, []);
      assert.deepEqual(external, []);
    } finally { await context.close(); }
  }
  console.log(`${browserName}: verified short-phone safety mismatch placement, focus and scope in both themes.`);
} finally { await browser.close(); }
