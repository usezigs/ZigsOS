// Production wallet and Solana renderers with synthetic records, no network or signing.
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { browserOutput, launchTestBrowser } from "../../solspike/harness/browser-test.mjs";
import { overviewFixture, settleOverview } from "../../solspike/harness/overview-redesign-fixture.mjs";

process.chdir(fileURLToPath(new URL("../../", import.meta.url)));
const baseline = process.env.ZIGS_SOLANA_BASELINE === "1";
const output = browserOutput(baseline ? "solana-navigation-before" : "solana-navigation");
const browser = await launchTestBrowser();
const context = await browser.newContext({ reducedMotion: "reduce" });
const page = await context.newPage();
const errors = [];
page.on("pageerror", error => errors.push(error.message));

async function seed(mode) {
  await overviewFixture(context, page, { messaging: true });
  await context.route("http://127.0.0.1:55846/test/sol-receive-fixture.mjs", route =>
    route.fulfill({ path: "web/test/sol-receive-fixture.mjs", contentType: "text/javascript" }));
  await page.evaluate(async (mode) => {
    const { state, ui } = await import("/app-state.js");
    const { signPins } = await import("/app-filter.js");
    const { el, qrBox, receiveAddress } = await import("/app-dom.js");
    const { receiveFixture } = await import("/test/sol-receive-fixture.mjs");
    const sol = await import("/app-sol.js");
    const draw = (await import("/app-loop.js")).draw;
    const c = receiveFixture(el, mode);
    Object.assign(c.host, { qrBox, receiveAddress, state, solanaAction: () => ui.solanaAction?.action });
    c.gid = state.gid;
    const pending = [{ id: "second-record", title: "Second payment", by: 2 }];
    const time = Date.now();
    const activity = [{ id: "second-record", t: time, title: "Second payment", by: 2,
      word: "Your approval", tone: "warn", sign: "out" }];
    const count = { review: 0, approve: 0 };
    const actions = { review: () => count.review++, approve: () => count.approve++ };
    if (mode === "plain") {
      const { plainView } = await import("/sol/plain/view.js");
      const sends = await import("/sol/plain/sends.js");
      const { sendSolIntent } = await import("/sol/plain/intent.js");
      const hex = bytes => Array.from(bytes, n => n.toString(16).padStart(2, "0")).join("");
      const intent = hex(sendSolIntent(0, "07".repeat(32), "08".repeat(32), 12_000_001n));
      const record = { id: "second-record", intent, message: "aa", feeSig: "bb".repeat(64),
        createdAt: time, status: "collecting", by: 2 };
      c.sessions = [{ ...record, id: "first-record", status: "sent", outcome: "failed",
        createdAt: time - 60_000 }, record];
      state.g.network = "mainnet";
      signPins["confirmednet:" + state.gid] = "mainnet";
      state.sessions = [{ id: "zcash-record", createdAt: time - 30_000, status: "failed",
        by: 2, payees: [], amount: 45000 }];
      sol.overviewFixturePlain();
      Object.assign(sol.plainSol, { pending: () => 1, pendingRows: () => pending,
        activity: () => sends.publicActivityRows(c), activityWaits: () => c.sessWait > 0,
        activityFailed: () => c.sessionsFailed === true,
        view: () => plainView(c, fn => fn, actions) });
    } else {
      const { payCards } = await import("/sol/payview.js");
      const { activityRows } = await import("/sol/view.js");
      const history = await import("/sol/proposal-history.js");
      const { intentHex } = await import("/sol/intent.js");
      c.sessions = Array.from({ length: 14 }, (_, i) => ({
        id: i === 1 ? "second-record" : `pool-record-${i}`, status: "failed", by: 2,
        error: "Synthetic payment ended before signing.",
        intent: i === 1 ? intentHex("withdraw", { recipient: "17".repeat(32),
          expiry: 500, inputs: 1, outputs: 1, amount: 17_000_000n })
          : intentHex("approve", { payee: "18".repeat(99), expiry: 500, inputs: 1, outputs: 1, amount: 8_000_000n }),
        createdAt: time - i * 1000,
      }));
      c.sessionPage = 1;
      sol.overviewFixtureSol("synced", () => c.liveActivity ? activityRows(c) : activity, pending);
      sol.sol.view = (id) => {
        const page = id && history.pageForProposal?.(c.sessions, id);
        if (Number.isInteger(page)) c.sessionPage = page;
        return el("details", { class: "sol-payment-tools", open: true },
          el("summary", {}, "Send and add SOL"), payCards(c, fn => fn, actions));
      };
    }
    c.loaded.solsessions = true;
    globalThis.navigationFixture = { c, count, pending };
    ui.tab = "approvals";
    draw();
  }, mode);
}

async function capture(name) {
  await settleOverview(page);
  await page.screenshot({ path: resolve(output, name + ".png") });
}

async function drawRoute(tab, pick = "all") {
  await page.evaluate(async ({ tab, pick }) => {
    const { ui } = await import("/app-state.js");
    ui.tab = tab;
    ui.chainFilter = pick;
    (await import("/app-loop.js")).draw();
  }, { tab, pick });
  await settleOverview(page);
}

async function privatePaymentOutcome(width) {
  await seed("devnet");
  await page.evaluate(() => {
    const { c, pending } = globalThis.navigationFixture;
    const record = c.sessions.find((entry) => entry.id === "second-record");
    c.sessions = [{ ...record, status: "signed", signature: "ab".repeat(64),
      expiry: Math.floor(Date.now() / 1000) + 3600, error: undefined }];
    c.sessionPage = 0;
    c.execUncertain = {};
    c.liveActivity = true;
    pending.length = 0;
  });
  const row = page.locator('[data-key="sol-act-second-record"]');
  await drawRoute("activity", "sol");
  assert.match(await row.innerText(), /Approved, executing/);
  await capture(`private-payment-pending-${width}`);
  await page.evaluate(() => { globalThis.navigationFixture.c.execUncertain["second-record"] = true; });
  await drawRoute("activity", "sol");
  assert.match(await row.innerText(), /Outcome unverified/);
  assert.match(await row.innerText(), /Proposed · 0\.017 SOL/);
  assert.doesNotMatch(await row.innerText(), /−0\.017/);
  await capture(`private-payment-unverified-${width}`);
  await row.click();
  const receipt = page.locator('[data-session="second-record"]');
  assert.match(await receipt.innerText(), /Outcome unverified.*could not verify/s);
  assert.doesNotMatch(await receipt.innerText(), /Approved, executing|Executed in slot|Retry execution/);
  assert.equal(await receipt.locator('[data-motion-watch^="landed:"][data-motion-value="on"]').count(), 0);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await capture(`private-payment-receipt-${width}`);
}

async function publicActivity(width) {
  await drawRoute("activity");
  await page.evaluate(() => scrollTo(0, 0));
  await capture(`plain-activity-${width}`);
  if (baseline) return;
  const active = page.locator('[data-key="sol-act-second-record"]');
  const ended = page.locator('[data-key="sol-act-first-record"]');
  assert.deepEqual(await page.locator(".activity-ledger .row-item").evaluateAll(rows =>
    rows.map(row => row.dataset.key)), ["sol-act-second-record", "pay-zcash-record", "sol-act-first-record"]);
  assert.match(await ended.innerText(), /Solana Mainnet.*Public transfer.*Failed on chain/s);
  assert.doesNotMatch(await ended.innerText(), /0\.012000001/);
  const filters = page.getByRole("group", { name: "Filter activity by network" });
  await filters.locator('[data-key="activity-filter-zec"]').click();
  await active.waitFor({ state: "detached" });
  assert.equal(await page.locator('[data-key="pay-zcash-record"]').isVisible(), true);
  await filters.locator('[data-key="activity-filter-sol"]').click();
  await ended.click();
  const title = page.locator('[data-key="solana-proposal-first-record"]');
  await title.waitFor();
  assert.equal(await title.evaluate(node => node === document.activeElement), true);
  const record = page.locator('[data-sol="proposal-first-record"]');
  assert.match(await record.innerText(), /Failed on chain.*Solana Mainnet/s);
  assert.doesNotMatch(await record.innerText(), /0\.012000001/);
  await capture(`plain-history-record-${width}`);
  const finished = page.locator('details').filter({ has: page.locator('summary').getByText(/^Finished/) }).last();
  await finished.locator(":scope > summary").click();
  await drawRoute("solana");
  assert.equal(await finished.evaluate(node => node.open), false, "the terminal disclosure can be closed");

  await page.evaluate(() => { globalThis.navigationFixture.c.loaded.solsessions = false; });
  await drawRoute("activity", "sol");
  const historyStatus = page.locator(".activity-ledger").getByRole("status");
  assert.match(await historyStatus.innerText(), /^Reading Solana activity/);
  await page.evaluate(() => { globalThis.navigationFixture.c.sessionsFailed = true; });
  await drawRoute("activity", "sol");
  assert.equal(await page.getByRole("heading", { name: "Solana history could not be read" }).isVisible(), true);
  await page.evaluate(async () => {
    const { plainSol } = await import("/app-sol.js");
    const { state } = await import("/app-state.js");
    state.sessions = [];
    globalThis.navigationFixture.c.sessionsFailed = false;
    plainSol.setup = () => null;
  });
  await drawRoute("overview");
  assert.equal(await page.getByRole("heading", { name: "Loading Solana activity" }).count(), 0);
}

async function publicApprovalRead() {
  await seed("plain");
  await page.evaluate(async () => {
    const { state } = await import("/app-state.js");
    const { plainSol } = await import("/app-sol.js");
    const { COLLECTIONS } = await import("/sol/docs.js");
    const { frostId } = await import("/util.js");
    const { pendingList, pendingRows } = await import("/sol/plain/sends.js");
    const { c } = globalThis.navigationFixture;
    globalThis.navigationFixture.checkedProposal = c.sessions[1];
    const identifier = frostId(1), verifyingShare = "synthetic-public-share";
    const publicKeyPackage = JSON.stringify({ verifying_shares: { [identifier]: verifyingShare } });
    for (const done of Object.values(c.docs.soldone)) done.publicKeyPackage = publicKeyPackage;
    c.docs.solfee[2] = { key: "42".repeat(32), cluster: "mainnet-plain" };
    Object.assign(c.host, { localSeats: () => [1], canWriteAs: seat => seat === 1,
      sec: () => ({ sol: { keyPackage: { identifier, verifying_share: verifyingShare }, publicKeyPackage,
        solSeed: "synthetic-display-only", groupKey: "36".repeat(32) } }) });
    for (const collection of COLLECTIONS) c.loaded[collection] = true;
    plainSol.ctl.loaded = c.loaded;
    Object.assign(plainSol, { pending: () => pendingList(c).length, pendingRows: () => pendingRows(c) });
    state.sessions = [];
  });
  const overview = page.locator("#overview-approvals"), approvals = page.locator("#panel-approvals");
  const states = [
    ["reading", /Reading public Solana proposals/, false],
    ["checking", /Checking public Solana proposals/, false],
    ["failed", /Public Solana proposals could not be read/, false],
    ["failed", /Public Solana proposals could not be read/, true],
    ["ready", null, false],
    ["ready", null, true],
  ];
  for (const [state, notice, retained] of states) {
    await page.evaluate(({ state, retained }) => {
      const { c, checkedProposal } = globalThis.navigationFixture;
      c.loaded.solsessions = state !== "reading";
      c.sessWait = state === "checking" ? 1 : 0;
      c.sessionsFailed = state === "failed";
      c.sessions = retained ? [checkedProposal] : [];
    }, { state, retained });
    await drawRoute("overview");
    const summary = await overview.innerText();
    assert.doesNotMatch(summary, /Solana proposal waits/);
    if (state === "failed") assert.match(summary, notice);
    assert.equal(await overview.locator('[data-key="sol-second-record"]').count(), 0);
    assert.equal(await page.getByRole("button", { name: "Review approvals", exact: true }).count(), 0);
    await drawRoute("approvals");
    const text = await approvals.innerText();
    if (notice) {
      assert.match(text, notice);
      assert.doesNotMatch(text, /No Solana proposal waits/);
    } else {
      assert.doesNotMatch(text, /could not be read|Reading public Solana|Checking public Solana/);
      if (!retained) assert.match(text, /No Solana proposal waits/);
    }
    assert.equal(await approvals.locator('[data-key="sol-second-record"]').count(), retained ? 1 : 0);
    assert.deepEqual(await approvals.locator(".approval-section-count").allTextContents(), retained ? ["1"] : []);
    assert.equal(await page.locator('#tab-approvals [aria-label="1 known requests to approve"]').count(), retained ? 1 : 0);
  }
}

async function publishedBeforeEcho(mode) {
  await seed(mode);
  await drawRoute("solana");
  await page.evaluate(async () => {
    const { c } = globalThis.navigationFixture;
    globalThis.navigationFixture.published = c.sessions.find(record => record.id === "second-record");
    c.sessions = c.sessions.filter(record => record.id !== "second-record");
    (await import("/app-sol.js")).solHost().paymentProposed("second-record");
    (await import("/app-loop.js")).draw();
  });
  assert.equal(await page.locator("#solana-proposal-unavailable").count(), 0);
  await page.evaluate(async () => {
    const { c, published } = globalThis.navigationFixture;
    c.sessions.unshift(published);
    (await import("/app-loop.js")).draw();
  });
  const heading = page.locator('[data-key="solana-proposal-second-record"]');
  await heading.waitFor();
  assert.equal(await heading.evaluate(node => node === document.activeElement), true);
}

async function unavailableProposalChecks(mode) {
  await seed(mode);
  const panel = page.locator("#panel-solana");
  const notice = panel.locator("#solana-proposal-unavailable");
  const focused = (locator) => locator.evaluate(node => node === document.activeElement);
  const noticed = async () => {
    assert.equal(await notice.count(), 1);
    assert.equal(await notice.getAttribute("role"), "status");
    assert.ok((await panel.getAttribute("aria-describedby")).split(/\s+/).includes("solana-proposal-unavailable"));
  };
  const openMissing = async () => {
    await drawRoute("approvals");
    const row = page.locator('[data-key="sol-second-record"]');
    await row.waitFor();
    await page.evaluate(() => {
      const { c } = globalThis.navigationFixture;
      globalThis.navigationFixture.missing ??= c.sessions.find(record => record.id === "second-record");
      c.sessions = c.sessions.filter(record => record.id !== "second-record");
    });
    await row.press("Enter");
    await notice.waitFor();
    await settleOverview(page);
    assert.equal(await focused(panel), true);
    assert.equal(await notice.evaluate(node => {
      const bounds = node.getBoundingClientRect();
      const header = document.querySelector(".wallet-context-header").getBoundingClientRect();
      return bounds.top >= Math.max(header.bottom, 0) - 1 && bounds.bottom <= innerHeight + 1;
    }), true, "the exact failure is visible beneath the shared wallet header");
  };
  await openMissing();
  await noticed();
  await drawRoute("solana");
  await noticed();

  const walletPicker = page.getByRole("button", { name: "Switch wallet", exact: true });
  await walletPicker.focus();
  await drawRoute("solana");
  assert.equal(await focused(walletPicker), true, "a preserved warning leaves later keyboard focus alone");
  await noticed();
  await page.evaluate(async (mode) => {
    const { c, missing } = globalThis.navigationFixture;
    c.sessions.unshift(missing);
    if (mode === "devnet") {
      const { pageForProposal } = await import("/sol/proposal-history.js");
      c.sessionPage = pageForProposal(c.sessions, missing.id) ?? 0;
    }
  }, mode);
  await drawRoute("solana");
  assert.equal(await panel.locator('[data-key="solana-proposal-second-record"]').count(), 1);
  assert.equal(await notice.count(), 0, "the exact record can return without reclaiming focus");
  assert.equal(await focused(walletPicker), true);

  await openMissing();
  await drawRoute("activity");
  await drawRoute("solana");
  assert.equal(await notice.count(), 0, "leaving Solana clears the earlier notice");

  await openMissing();
  await page.evaluate(async (mode) => {
    const { state } = await import("/app-state.js");
    const { signPins } = await import("/app-filter.js");
    const { plainSol, sol } = await import("/app-sol.js");
    const { curChain, setChain } = await import("/app-chain.js");
    const gid = "ac".repeat(10), c = curChain();
    state.g = { ...state.g, id: gid, name: "Alternate wallet" }; state.gid = gid;
    state.groups = [state.g];
    signPins["version:" + gid] = "3"; signPins["confirmednet:" + gid] = state.g.network;
    setChain({ ...c, gid });
    (mode === "plain" ? plainSol : sol).ctl.gid = gid;
    globalThis.navigationFixture.c.gid = gid;
  }, mode);
  await drawRoute("solana");
  assert.equal(await panel.isVisible(), true);
  assert.equal(await page.getByText("Alternate wallet", { exact: true }).count() >= 1, true);
  assert.equal(await notice.count(), 0, "another wallet's Solana view inherits no prior failure");
  assert.deepEqual(await page.evaluate(() => globalThis.navigationFixture.count), { review: 0, approve: 0 });
}

try {
  for (const [width, height] of [[1440, 900], [390, 844]]) {
    await page.setViewportSize({ width, height });
    for (const mode of ["plain", "devnet"]) {
      await seed(mode);
      const request = page.getByRole("button", { name: /Second payment/ });
      await request.focus();
      await capture(`${mode}-approvals-${width}`);
      await request.press("Enter");
      await page.locator("#panel-solana").waitFor();
      await capture(`${mode}-destination-${width}`);
      if (baseline && mode === "plain") await publicActivity(width);
      if (baseline) continue;
      const key = "solana-proposal-second-record";
      assert.equal(await page.evaluate(() => document.activeElement.dataset.key), key);
      assert.equal(await page.locator(`[data-key="${key}"]`).evaluate(node => {
        const bounds = node.getBoundingClientRect();
        const header = document.querySelector(".wallet-context-header").getBoundingClientRect();
        return bounds.top >= Math.max(0, header.bottom) - 1 && bounds.bottom <= innerHeight + 1;
      }), true, "the selected proposal is in view");
      assert.equal(await page.locator(".wallet-context-header").evaluate(node =>
        getComputedStyle(node).backdropFilter), "none", "payment controls do not show through the wallet name");
      assert.match(await page.locator(".wallet-context-header").evaluate(node =>
        getComputedStyle(node).backgroundColor), /^rgb\(/, "the wallet header has an opaque background");
      assert.deepEqual(await page.evaluate(() => globalThis.navigationFixture.count), { review: 0, approve: 0 });
      if (mode === "plain") {
        await page.evaluate(() => { globalThis.navigationFixture.c.sessions[1].status = "sent"; });
        await drawRoute("solana");
        assert.equal(await page.locator(`[data-key="${key}"]`).evaluate(node =>
          node === document.activeElement && node.checkVisibility()), true);
        await publicActivity(width);
      }
      else {
        await page.evaluate(() => { globalThis.navigationFixture.c.sessions = []; });
        await drawRoute("solana");
        assert.equal(await page.evaluate(() => document.activeElement.id), "panel-solana");
        await page.locator("#panel-solana").getByText(/This proposal is unavailable/).waitFor();
        await drawRoute("approvals");
        const stayed = await page.evaluate(async () => {
          const { state, ui } = await import("/app-state.js");
          const gid = state.gid;
          state.gid = "synthetic-other-wallet";
          document.querySelector('[data-key="sol-second-record"]').click();
          state.gid = gid;
          return ui.tab;
        });
        assert.equal(stayed, "approvals", "an old approval row cannot navigate a replacement wallet");
        await page.getByRole("button", { name: /Second payment/ }).press("Enter");
        await page.locator("#panel-solana").waitFor();
        assert.equal(await page.evaluate(() => document.activeElement.id), "panel-solana");
        await page.locator("#panel-solana").getByText(/This proposal is unavailable/).waitFor();
      }
      await unavailableProposalChecks(mode);
    }
  }
  if (!baseline) for (const mode of ["plain", "devnet"]) {
    await publishedBeforeEcho(mode);
  }
  if (!baseline) for (const [width, height] of [[1440, 900], [390, 844]]) {
    await page.setViewportSize({ width, height });
    await privatePaymentOutcome(width);
  }
  if (!baseline) for (const [width, height] of [[1440, 900], [390, 844], [320, 780]]) {
    await page.setViewportSize({ width, height });
    await publicApprovalRead();
  }
  assert.deepEqual(errors, []);
  console.log(baseline ? "Captured Solana approval baseline." : "Verified exact Solana approval navigation.");
} finally {
  await browser.close();
}
