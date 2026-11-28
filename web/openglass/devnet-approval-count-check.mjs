// Real Solana pool proposal cards with synthetic records. No approvals or submissions run.
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { browserOutput, launchTestBrowser } from "../../solspike/harness/browser-test.mjs";
import { overviewFixture, OVERVIEW_ORIGIN, settleOverview } from "../../solspike/harness/overview-redesign-fixture.mjs";

process.chdir(fileURLToPath(new URL("../../", import.meta.url)));
const baseline = process.env.ZIGS_DEVNET_APPROVAL_BASELINE === "1";
const output = browserOutput(baseline ? "devnet-approval-count-before" : "devnet-approval-count-after");
const browser = await launchTestBrowser();
const context = await browser.newContext({ reducedMotion: "reduce" });
const page = await context.newPage();
page.setDefaultTimeout(8000);
const errors = [];
page.on("pageerror", error => errors.push(error.message));

async function mount(theme) {
  await overviewFixture(context, page, { messaging: true });
  await context.route(OVERVIEW_ORIGIN + "/test/sol-receive-fixture.mjs", route =>
    route.fulfill({ path: "web/test/sol-receive-fixture.mjs", contentType: "text/javascript" }));
  await page.evaluate(async theme => {
    const { state, ui } = await import("/app-state.js");
    const { el, qrBox, receiveAddress } = await import("/app-dom.js");
    const { receiveFixture } = await import("/test/sol-receive-fixture.mjs");
    const { intentHex } = await import("/sol/intent.js");
    const { payCards } = await import("/sol/payview.js");
    const { draw } = await import("/app-loop.js");
    const c = receiveFixture(el, "devnet");
    c.gid = state.gid;
    Object.assign(c.host, { state, qrBox, receiveAddress, seatIds: () => [1, 2, 3] });
    const id = "synthetic-approval-progress", expiry = Math.floor(Date.now() / 1000) + 3600;
    const ss = { id, by: 2, createdAt: Date.now(), status: "collecting", expiry,
      intent: intentHex("withdraw", { recipient: "17".repeat(32), expiry, inputs: 1, outputs: 1, amount: 17_000_000n }),
      account: "18".repeat(32), transact: "11", plan: "aa" };
    c.sessions = [ss]; c.loaded.solsessions = true;
    let actionCalls = 0;
    const actions = { approve: () => actionCalls++ };
    globalThis.__messagingView = () => {
      const host = el("div", {}, payCards(c, fn => fn, actions));
      return el("section", { class: "page", id: "panel-solana", "data-key": "panel-solana", tabindex: "-1" },
        el("h1", {}, "Solana"), host.querySelector("[data-session]"));
    };
    globalThis.approvalCountFixture = {
      mode(kind) {
        c.sessWait = kind === "checking" ? 1 : 0;
        c.wait = kind === "wallet-checking" ? 1 : 0;
        const votes = ["checking", "wallet-checking", "checked-one"].includes(kind) ? { 2: {} } : {};
        c.raw = ["reading", "package"].includes(kind) ? {} : { solcommits: { [id]: votes } };
        c.commits = kind === "checked-one" ? { [id]: votes } : {};
        ss.package = kind === "package" ? "synthetic-existing-package" : undefined;
        ss.status = kind === "package" ? "signing" : "collecting";
        draw();
      },
      actionCalls: () => actionCalls,
    };
    document.documentElement.dataset.theme = theme;
    ui.tab = "solana";
    globalThis.approvalCountFixture.mode("reading");
  }, theme);
}

async function capture(name, width) {
  await settleOverview(page);
  await page.screenshot({ path: resolve(output, `${name}-${width}.png`) });
}

try {
  for (const [width, height, theme] of [[1440, 900, "dark"], [390, 844, "light"]]) {
    await page.setViewportSize({ width, height });
    await mount(theme);
    const approval = page.locator('[data-motion-watch^="threshold:sol:"]');
    const nodes = approval.locator(".approver");
    await approval.waitFor();
    const rendered = [];
    for (const kind of ["reading", "checking", "wallet-checking", "checked-empty", "checked-one", "package"]) {
      await page.evaluate(kind => globalThis.approvalCountFixture.mode(kind), kind);
      const body = await approval.innerText();
      const unknown = ["reading", "checking", "wallet-checking"].includes(kind);
      const checking = kind === "checking" || kind === "wallet-checking";
      const checked = !unknown && kind !== "package";
      assert.match(await approval.getAttribute("class"), kind === "package" ? /\bdone\b/ : /\bnow\b/);
      assert.equal(await approval.getAttribute("data-motion-value"), checked ? "off" : "unknown");
      if (baseline && (unknown || kind === "checked-empty")) rendered.push(body);
      if (!baseline && (unknown || kind === "package")) {
        assert.equal(await nodes.count(), 0, "Unavailable device approvals do not acquire device outcomes");
        assert.match(body, checking ? /Checking device approval records/ : /Device approval records unavailable/);
        if (kind === "package") assert.match(body, /Signing package received/);
      }
      const title = !baseline && unknown ? "Approvals · 2 required" :
        `Approvals · ${kind === "package" ? 2 : kind === "checked-one" ? 1 : 0} of 2${baseline ? "" : " received"}`;
      assert.equal(await approval.locator("strong").innerText(), title);
      if (checked) {
        assert.equal(await nodes.count(), 3, "Checked records retain the expected device rows");
        assert.equal(await nodes.filter({ hasText: "Device 2 · Approved" }).count(), kind === "checked-one" ? 1 : 0);
      }
      if (kind !== "wallet-checking" && kind !== "checked-one") await capture(kind, width);
    }
    if (baseline) assert.equal(new Set(rendered).size, 1, "Missing and unchecked data look identical to checked zero in the baseline");
    assert.equal(await page.evaluate(() => globalThis.approvalCountFixture.actionCalls()), 0);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), "The proposal fits the viewport");
  }
  assert.deepEqual(errors, []);
  console.log(baseline ? "Reproduced unread and checking Devnet approval records shown as checked zero."
    : "Verified Devnet approval progress, unavailable device records, and unchanged package and stage indications.");
} finally {
  await browser.close();
}
