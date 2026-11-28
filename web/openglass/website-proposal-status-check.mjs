// Real Connected sites view with disposable public Solana proposal rows.
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { browserOutput, launchTestBrowser } from "../../solspike/harness/browser-test.mjs";
import { overviewFixture, settleOverview } from "../../solspike/harness/overview-redesign-fixture.mjs";
import { seedConnectedWallet, websiteTransferVector } from "./connected-wallet-fixture.mjs";

process.chdir(fileURLToPath(new URL("../../", import.meta.url)));
const baseline = process.env.ZIGS_WEBSITE_PROPOSAL_BASELINE === "1";
const layoutBaseline = process.env.ZIGS_WEBSITE_PROPOSAL_LAYOUT_BASELINE === "1";
const output = browserOutput(layoutBaseline ? "website-proposal-layout-before" : baseline ? "website-proposal-before" : "website-proposal-after");
const browser = await launchTestBrowser();
const wire = await websiteTransferVector();
const waiting = "Waiting for device approvals and network submission. Open Approvals to participate.";
const signing = "Device approvals are complete. The wallet is signing the transaction.";
const signed = "The transaction is signed. Waiting for a submission result.";
const unconfirmed = "The transaction may have been submitted. Check Activity for its outcome before retrying.";
const unavailable = "The current proposal status is unavailable.";
const noObservation = unavailable + " Check Approvals or Activity before retrying.";
const lastSigning = unavailable + " When last checked, signing was in progress. Check Activity before retrying.";
const lastSigned = unavailable + " When last checked, the transaction was signed and awaiting a submission result. Check Activity before retrying.";
const lastUnconfirmed = unavailable + " When last checked, the transaction may have been submitted. Check Activity before retrying.";

async function openReview(context, page, theme) {
  await overviewFixture(context, page, { messaging: true });
  await seedConnectedWallet(page, { memoryStore: true });
  await page.evaluate(theme => {
    document.documentElement.dataset.theme = theme;
    const fixture = globalThis.siteProposalFixture = { replies: [],
      ask(id, method, params) {
        window.postMessage({ target: "zigs-wallet-v1", type: "request", id,
          origin: "https://shop.example.invalid", expiresAt: Date.now() + 120_000, method, params }, location.origin);
      } };
    window.addEventListener("message", event => {
      if (event.source === window && event.origin === location.origin && event.data?.target === "zigs-content-v1") {
        fixture.replies.push(event.data);
      }
    });
    window.postMessage({ target: "zigs-wallet-v1", type: "connector-ready" }, location.origin);
    fixture.ask("synthetic-connect", "connect", {});
  }, theme);
  await page.getByRole("button", { name: "Connect selected wallet", exact: true }).click();
  await page.waitForFunction(() => globalThis.siteProposalFixture.replies.some(reply => reply.id === "synthetic-connect" && reply.result));
  await page.evaluate(wire => {
    const { replies, ask } = globalThis.siteProposalFixture;
    const account = replies.find(reply => reply.id === "synthetic-connect").result.accounts[0].address;
    ask("synthetic-payment", "signAndSendTransaction", { transaction: wire, account, chain: "solana:mainnet" });
  }, wire);
  await page.getByRole("button", { name: "Request device approvals", exact: true }).waitFor();
  await page.evaluate(async () => {
    const { plainSol } = await import("/app-sol.js");
    const read = plainSol.sendRow;
    plainSol.sendRow = id => globalThis.siteProposalFixture.unavailable ? null : read(id);
    globalThis.siteProposalFixture.unavailable = true;
  });
}

async function setRow(page, { status, uncertain, missing }) {
  await page.evaluate(({ status, uncertain, missing }) => {
    globalThis.siteProposalFixture.unavailable = Boolean(missing);
    if (status) globalThis.connectedWalletFixture.setOutcome("synthetic-site-proposal-1", status, { uncertain });
  }, { status, uncertain, missing });
  await page.clock.fastForward(1600);
}

try {
  for (const [width, height, theme] of [[1440, 1000, "dark"], [390, 844, "light"], [320, 667, "light"]]) {
    const context = await browser.newContext({ viewport: { width, height }, reducedMotion: "reduce", serviceWorkers: "block" });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", error => errors.push(error.name));
    page.setDefaultTimeout(6000);
    await page.clock.install();
    await openReview(context, page, theme);
    const request = page.getByRole("region", { name: "Website request" });
    const next = request.locator('[data-key="site-request-next"]');
    const impact = request.getByRole("region", { name: "Expected balance changes" });
    async function capture(name, { viewport = false } = {}) {
      await settleOverview(page);
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
      await page.screenshot({ path: resolve(output, `${name}-${width}.png`), fullPage: true, animations: "disabled" });
      if (viewport) await page.screenshot({ path: resolve(output, `${name}-${width}-viewport.png`), animations: "disabled" });
    }
    const publish = request.getByRole("button", { name: "Request device approvals", exact: true });
    assert.equal(await request.getByRole("status").count(), 0);
    assert.equal(await next.count(), 0);
    assert.equal(await publish.isEnabled(), true);
    assert.equal(await impact.getByText("0.1 SOL", { exact: true }).count(), 2);
    assert.equal(await impact.getByText("0.00001 SOL", { exact: true }).count(), 1);
    await capture("review", { viewport: true });
    await publish.click();
    const check = async (name, expected, { focused = true, announce = !baseline, route = "Open Activity" } = {}) => {
      const status = request.getByRole("status");
      await status.getByText(expected, { exact: true }).waitFor();
      if (announce) await page.locator('#app + [aria-live="polite"]').getByText(expected, { exact: true }).waitFor();
      assert.equal(await status.count(), 1, "one visible proposal status");
      assert.equal(await request.getByRole("button", { name: route, exact: true }).count(), 1, "one relevant next action");
      assert.equal(await next.innerText(), route);
      if (focused) assert.equal(await next.evaluate(node => node === document.activeElement), true);
      assert.equal(await impact.getByText("0.1 SOL", { exact: true }).count(), 2);
      assert.equal(await impact.getByText("0.00001 SOL", { exact: true }).count(), 1);
      assert.equal(await request.getByText("synthetic-site-proposal-1", { exact: true }).count(), 1);
      assert.equal(await page.evaluate(() => globalThis.siteProposalFixture.replies.filter(reply => reply.id === "synthetic-payment").length), 0);
      const viewport = ["first-read-missing", "approvals", "signed-status-missing"].includes(name);
      await capture(name, { viewport });
      if (viewport) {
        const offset = await status.evaluate(node => Math.round(node.getBoundingClientRect().top));
        const action = await next.evaluate(node => Math.round(node.getBoundingClientRect().bottom));
        console.log(`${width}px ${name}: status top ${offset}px, next action bottom ${action}px, viewport height ${height}px`);
        if (layoutBaseline || baseline) {
          if (width < 761) assert.ok(offset > height, "baseline status is past the initial mobile viewport");
        } else {
          assert.ok(offset >= 0 && action <= height, "status and next action fit in the initial viewport");
          assert.ok(action < (await impact.boundingBox()).y, "checked amounts follow proposal progress");
          assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
        }
      }
    };
    await check("first-read-missing", baseline ? waiting : noObservation, { focused: false, route: "Open Approvals" });
    await next.focus();
    await setRow(page, {});
    await check("approvals", waiting, { route: "Open Approvals" });
    await setRow(page, { status: "signing" });
    await check("signing", signing, { announce: true });
    await setRow(page, { missing: true });
    await check("signing-status-missing", baseline ? signing : lastSigning);
    await setRow(page, { status: "signed" });
    await check("signed", signed, { announce: true });
    await setRow(page, { missing: true });
    await check("signed-status-missing", baseline ? signed : lastSigned);
    await setRow(page, { status: "signed", uncertain: true });
    await check("unconfirmed", unconfirmed, { announce: true });
    await setRow(page, { missing: true });
    await check("unconfirmed-status-missing", baseline ? unconfirmed : lastUnconfirmed);
    const scrolled = await page.evaluate(() => {
      window.scrollTo({ top: 400, behavior: "instant" });
      return window.scrollY;
    });
    await setRow(page, { status: "signed", uncertain: true });
    await request.getByRole("status").getByText(unconfirmed, { exact: true }).waitFor();
    assert.equal(await page.evaluate(() => window.scrollY), scrolled, "status updates do not move the scroll position");
    await check("unconfirmed-recovered", unconfirmed, { announce: true });
    await setRow(page, { status: "failed" });
    await page.getByText("No website request is waiting.", { exact: true }).waitFor();
    await capture("terminal", { viewport: true });
    await page.waitForFunction(() => globalThis.siteProposalFixture.replies.some(reply => reply.id === "synthetic-payment"));
    assert.deepEqual(await page.evaluate(() => globalThis.siteProposalFixture.replies.filter(reply => reply.id === "synthetic-payment").map(reply => reply.error)),
      [{ code: 4001, message: "The wallet proposal ended. Review its record in Activity." }]);
    assert.deepEqual(await page.evaluate(() => [globalThis.connectedWalletFixture.proposed.length, globalThis.connectedWalletFixture.approvals.length]), [1, 0]);
    assert.deepEqual(errors, []);
    await context.close();
  }
  console.log(layoutBaseline ? "Captured the current proposal layout at three viewport sizes."
    : baseline ? "Captured the previous proposal status at desktop and mobile widths when its row became unavailable."
    : "Verified proposal status availability, recovery, focus and terminal failure at desktop and mobile widths.");
} finally {
  await browser.close();
}
