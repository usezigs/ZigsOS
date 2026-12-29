// Real public Send view with synthetic proposal snapshots and no store or network operations.
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { browserName, browserOutput, launchTestBrowser } from "../../solspike/harness/browser-test.mjs";
import { OVERVIEW_ORIGIN, overviewFixture, settleOverview } from "../../solspike/harness/overview-redesign-fixture.mjs";

process.chdir(fileURLToPath(new URL("../../", import.meta.url)));
const baseline = process.env.ZIGS_PUBLIC_SEND_LIST_BASELINE === "1";
const output = browserOutput(baseline ? "public-send-list-before" : "public-send-list-after");
const browser = await launchTestBrowser();
const context = await browser.newContext({ reducedMotion: "reduce" });
const page = await context.newPage();
page.setDefaultTimeout(6000);
const errors = [];
page.on("pageerror", error => errors.push(error.name));
await page.route(OVERVIEW_ORIGIN + "/test/sol-receive-fixture.mjs", route =>
  route.fulfill({ path: "web/test/sol-receive-fixture.mjs", contentType: "text/javascript" }));

async function seed() {
  await overviewFixture(context, page, { messaging: true });
  await page.evaluate(async () => {
    const { state, ui } = await import("/app-state.js");
    const { signPins } = await import("/app-filter.js");
    const { el, qrBox, receiveAddress } = await import("/app-dom.js");
    const { draw } = await import("/app-loop.js");
    const { receiveFixture } = await import("/test/sol-receive-fixture.mjs");
    const { hexOfBytes, sendSolIntent } = await import("/sol/plain/intent.js");
    const { plainView } = await import("/sol/plain/view.js");
    const sol = await import("/app-sol.js");
    const c = receiveFixture(el, "plain");
    c.raw = { solcommits: {} };
    c.gid = state.gid;
    const identifier = "01" + "0".repeat(62);
    const keyPackage = { identifier, verifying_share: "fixture-verifying-share" };
    const publicKeyPackage = JSON.stringify({ verifying_shares: { [identifier]: keyPackage.verifying_share } });
    for (const done of Object.values(c.docs.soldone)) done.publicKeyPackage = publicKeyPackage;
    Object.assign(c.host, { state, qrBox, receiveAddress,
      solanaAction: () => ui.solanaAction?.action, localSeats: () => [1], canWriteAs: seat => seat === 1,
      sec: () => ({ sol: { keyPackage, publicKeyPackage, solSeed: "fixture-only", groupKey: "36".repeat(32) } }) });
    state.g.name = "Public payments";
    state.g.network = "mainnet";
    signPins["confirmednet:" + state.gid] = "mainnet";
    Object.assign(c.balances, { at: Date.now(), sol: 1400000000n, usdc: 32000000n });
    c.docs.solfee[2] = { key: "22".repeat(32), cluster: "mainnet-plain" };
    const model = { id: "send-list-status", by: 2, status: "collecting", createdAt: Date.now(),
      intent: hexOfBytes(sendSolIntent(0, "22".repeat(32), "00".repeat(32), 100000000n)),
      message: "aa", feeSig: "00".repeat(64) };
    const finished = [0, 1].map(index => ({ ...model, id: "send-list-finished-" + index,
      status: "sent", outcome: "confirmed", createdAt: model.createdAt + index,
      feeSig: (index ? "b0" : "a0").repeat(64) }));
    const calls = { propose: 0, review: 0, approve: 0 };
    const actions = { propose() { calls.propose++; }, review() { calls.review++; }, approve() { calls.approve++; } };
    sol.overviewFixturePlain();
    Object.assign(sol.plainSol, { ctl: c, view: () => plainView(c, fn => fn, actions),
      activityFailed: () => c.sessionsFailed, activityWaits: () => c.sessWait > 0 });
    globalThis.listReadScenario = ({ loaded = false, failed = false, checking = false, hasRow = false, ended = 0 }) => {
      c.loaded.solsessions = loaded;
      c.sessionsFailed = failed;
      c.sessions = [...finished.slice(0, ended).reverse(), ...(hasRow ? [model] : [])];
      c.sessWait = checking ? 1 : 0;
      draw();
      return sol.plainProposalRead();
    };
    globalThis.switchSendListWallet = () => {
      const other = { ...state.g, id: state.groups[1].id, name: "Reserve wallet" };
      state.g = other;
      state.gid = c.gid = other.id;
      signPins["version:" + other.id] = "3";
      signPins["confirmednet:" + other.id] = "mainnet";
      ui.solanaAction = { gid: other.id, action: "send" };
      draw();
    };
    globalThis.listReadCalls = calls;
    ui.tab = "solana";
    ui.solanaAction = { gid: state.gid, action: "send" };
    document.documentElement.dataset.theme = innerWidth < 761 ? "light" : "dark";
    draw();
  });
}

const samples = [
  { name: "reading", state: "reading", text: "Reading public Solana sends" },
  { name: "failed-first", state: "failed", failed: true, text: "Public Solana sends could not be read" },
  { name: "checking", state: "checking", loaded: true, checking: true, text: "Checking public Solana sends" },
  { name: "ready-empty", state: "ready", loaded: true, text: "No checked public Solana sends" },
  { name: "ready-retained", state: "ready", loaded: true, hasRow: true },
  { name: "failed-retained", state: "failed", loaded: true, failed: true, hasRow: true,
    text: "Showing previously checked sends" },
  { name: "checking-retained", state: "checking", loaded: true, checking: true, hasRow: true,
    text: "The list may be incomplete" },
  { name: "recovered", state: "ready", loaded: true, hasRow: true },
];

const panel = page.locator("#panel-solana");
const form = panel.locator('[data-sol="send-form"]');
const sendList = panel.locator('[data-sol="proposals"]');
const status = sendList.getByRole("status");
const review = sendList.getByRole("button", { name: "Review: Send SOL", exact: true });

async function finishedContinuity(width) {
  const summary = sendList.locator("summary").filter({ hasText: /^Finished/ });
  const detailsOpen = () => summary.evaluate(node => node.parentElement.open);
  const update = ended => page.evaluate(ended => globalThis.listReadScenario({ loaded: true, ended }), ended);
  const active = locator => locator.evaluate(node => node === document.activeElement);
  const previous = sendList.locator('[data-sol="tx-send-list-finished-0"]');
  const previousInView = () => previous.evaluate(node => {
    const box = node.getBoundingClientRect();
    const header = document.querySelector(".wallet-context-header");
    return box.height > 0 && box.top >= (header?.getBoundingClientRect().bottom ?? 0)
      && box.bottom <= innerHeight + 1;
  });

  await update(1);
  await summary.click();
  await summary.focus();
  await update(2);
  const summaryKept = await detailsOpen() && await active(summary);

  await update(1);
  if (!await detailsOpen()) await summary.click();
  await summary.focus();
  await page.keyboard.press(browserName === "webkit" && process.platform === "darwin" ? "Alt+Tab" : "Tab");
  const previousHref = await previous.getAttribute("href");
  await previous.focus();
  await previous.evaluate(node => scrollBy({
    top: node.getBoundingClientRect().bottom - innerHeight + 4,
    behavior: "instant",
  }));
  assert.equal(await active(previous), true);
  assert.equal(await previousInView(), true);
  await page.screenshot({ path: resolve(output, `finished-one-${width}.png`), animations: "disabled" });
  await update(2);
  const previousKept = await detailsOpen() && await active(previous)
    && await previous.getAttribute("href") === previousHref;
  const previousVisible = await previousInView();
  const countUpdated = await summary.innerText() === "Finished (2)";
  await page.screenshot({ path: resolve(output, `finished-two-${width}.png`), animations: "disabled" });

  await page.evaluate(() => scrollTo({ top: 0, behavior: "instant" }));
  await update(1);
  const deliberateScrollKept = await page.evaluate(() => scrollY === 0) && !await previousInView();

  if (!await detailsOpen()) await summary.click();
  await previous.focus();
  await page.evaluate(() => globalThis.switchSendListWallet());
  const otherWalletClosed = !await detailsOpen() && !await active(previous);
  return { width, summaryKept, previousKept, previousVisible, countUpdated, deliberateScrollKept, otherWalletClosed };
}

try {
  const finishedChecks = [];
  for (const [width, height] of [[1440, 900], [390, 844], [320, 667]]) {
    await page.setViewportSize({ width, height });
    await seed();
    for (const sample of samples) {
      assert.equal(await page.evaluate(sample => globalThis.listReadScenario(sample), sample), sample.state);
      assert.equal(await sendList.count(), baseline ? Number(!!sample.hasRow) : 1);
      assert.equal(await status.count(), baseline ? 0 : Number(!!sample.text));
      if (sample.hasRow) {
        await review.waitFor();
        if (sample.name === "ready-retained") await review.focus();
        assert.equal(await review.evaluate(node => node === document.activeElement), true);
        assert.ok(await review.isEnabled(), "read provenance doesn't change an existing Review control");
        await sendList.getByText("Your approval", { exact: true }).waitFor();
      }
      if (!baseline && sample.text) {
        assert.match(await status.innerText(), new RegExp(sample.text));
        assert.equal(await status.evaluate(node => node.scrollWidth <= node.clientWidth + 1), true);
        assert.equal(await sendList.getByText("No checked public Solana sends.", { exact: true }).count(),
          sample.name === "ready-empty" ? 1 : 0);
      }
      await settleOverview(page);
      await (baseline && !sample.hasRow ? form : sendList).scrollIntoViewIfNeeded();
      await page.screenshot({ path: resolve(output, `${sample.name}-${width}.png`), animations: "disabled" });
      await page.screenshot({ path: resolve(output, `${sample.name}-full-${width}.png`), fullPage: true, animations: "disabled" });
    }
    if (!baseline) finishedChecks.push(await finishedContinuity(width));
    assert.deepEqual(await page.evaluate(() => globalThis.listReadCalls), { propose: 0, review: 0, approve: 0 });
  }
  assert.deepEqual(finishedChecks, finishedChecks.map(({ width }) => ({
    width, summaryKept: true, previousKept: true, previousVisible: true, countUpdated: true,
    deliberateScrollKept: true, otherWalletClosed: true,
  })), "Finished stays open and focused as rows arrive and closes for another wallet");
  assert.deepEqual(errors, []);
  console.log(`${browserName}: native public Send history ${baseline ? "baseline" : "read provenance"} at 1440, 390 and 320`);
} finally {
  await browser.close();
}
