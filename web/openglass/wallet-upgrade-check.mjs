// Real renderers and local encryption, synthetic accounts and actions, no external network.
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { browserOutput, launchTestBrowser } from "../../solspike/harness/browser-test.mjs";
import { overviewFixture, settleOverview } from "../../solspike/harness/overview-redesign-fixture.mjs";
import { seedConnectedWallet, websiteTransferVector } from "./connected-wallet-fixture.mjs";

process.chdir(fileURLToPath(new URL("../../", import.meta.url)));
const output = browserOutput("wallet-upgrade"), errors = [], checks = [];
const browser = await launchTestBrowser();
const context = await browser.newContext({ viewport: { width: 1280, height: 950 }, reducedMotion: "reduce" });
const page = await context.newPage(); page.setDefaultTimeout(10_000);
page.on("pageerror", error => errors.push(error.message));
const check = (condition, name) => { assert.ok(condition, name); checks.push(name); };
const capture = name => page.screenshot({ path: resolve(output, name + ".png"), fullPage: true });
try {
  await overviewFixture(context, page);
  const assets = page.locator("#panel-overview .asset-row");
  check(await assets.count() === 3, "All three assets are shown without a hidden filter");
  await capture("balance-scope");
  for (const theme of ["light", "dark"]) {
    await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
    await settleOverview(page);
    for (const asset of ["zec", "sol", "usdc"]) {
      const row = assets.filter({ has: page.locator("#asset-" + asset) });
      check(await row.isVisible(), theme + ": " + asset + " has its own row");
      const ratio = await row.locator("#asset-" + asset).evaluate(heading => {
        // Computed colours may be Display P3. Measure in sRGB for relative luminance.
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = 1;
        const ctx = canvas.getContext("2d", { colorSpace: "srgb", willReadFrequently: true });
        const channels = color => {
          ctx.clearRect(0, 0, 1, 1);
          ctx.fillStyle = color;
          ctx.fillRect(0, 0, 1, 1);
          const [r, g, b, alpha] = ctx.getImageData(0, 0, 1, 1).data;
          return [r, g, b, alpha / 255];
        };
        const luminance = rgb => rgb.slice(0, 3).map(n => n / 255)
          .map(n => n <= .04045 ? n / 12.92 : ((n + .055) / 1.055) ** 2.4)
          .reduce((sum, n, i) => sum + n * [.2126, .7152, .0722][i], 0);
        const layers = [];
        for (let el = heading; el; el = el.parentElement) {
          const fill = channels(getComputedStyle(el).backgroundColor);
          layers.unshift(fill);
          if ((fill[3] ?? 1) === 1) break;
        }
        const blend = (below, above) => below.map((n, i) => n + (above[i] - n) * (above[3] ?? 1));
        const surface = layers.reduce(blend, [255, 255, 255]);
        const ink = luminance(blend(surface, channels(getComputedStyle(heading).color)));
        const fill = luminance(surface);
        return (Math.max(ink, fill) + .05) / (Math.min(ink, fill) + .05);
      });
      check(ratio >= 4.5, theme + ": " + asset + " label contrast " + ratio.toFixed(2));
      check(await row.locator(".asset-balance-block").isVisible(), "Balance or read status is visible");
    }
  }

  await page.evaluate(async () => {
    const { el } = await import("/app-dom.js");
    const { fundingAssist } = await import("/sol/funding-assist.js");
    const form = { amount: "2", recipient: "synthetic-shielded-recipient" };
    const c = { gid: "synthetic", opened: 1, sessions: [], wallet: { cluster: "devnet", label: "devnet" },
      sync: { lamports: "1000000000", at: Date.now(), utxos: [] },
      chain: { at: Date.now(), fees: { 1: "3 SOL" } }, docs: { solfee: { 1: { cluster: "devnet", key: "11".repeat(32) } } },
      W: { sol_fee_key: () => JSON.stringify({ public: "11".repeat(32), secret: "synthetic" }) } };
    const root = el("div", { class: "page" }); document.getElementById("app").replaceChildren(root);
    const draw = () => root.replaceChildren(fundingAssist(c, actions, form) || el("p", {}, "No funding needed"));
    c.host = { el, localSeats: () => [1], canWriteAs: () => true,
      sec: () => ({ sol: { keyPackage: {}, solSeed: "synthetic", groupKey: "11".repeat(32) } }),
      render: draw, paymentBusy() {} };
    let calls = 0, deposit;
    const reads = { fees: 0, balance: 0 };
    const actions = {
      refresh: async () => { reads.fees++; },
      sync: async () => { reads.balance++; },
      addSol: async args => {
        calls++; globalThis.__fundedAmount = args.amount;
        return new Promise((resolve, reject) => { deposit = { resolve, reject }; });
      },
    };
    globalThis.__funding = { c, form, draw, reads, calls: () => calls,
      finish: () => deposit.resolve({ status: "confirmed", txId: "synthetic-deposit-reference", at: Date.now() }),
      interrupt: () => deposit.reject(new Error("Synthetic connection lost before the result arrived")) };
    draw();
  });
  await page.getByRole("button", { name: "Review funding 1 SOL", exact: true }).click();
  check(await page.getByRole("heading", { name: "Review funding deposit" }).isVisible(), "funding has its own review");
  check(await page.getByText(/sender and amount are public/).isVisible(), "deposit privacy is visible before confirmation");
  check(await page.getByText(/Estimated network fee: 0.000005 SOL/).isVisible(), "deposit review includes its network fee");
  await capture("funding-review");
  await page.getByRole("button", { name: "Deposit 1 SOL", exact: true }).click();
  check(await page.evaluate(() => globalThis.__funding.calls()) === 1, "one explicit deposit call");
  await page.evaluate(() => globalThis.__funding.finish());
  await page.getByText("Deposit submitted. Waiting for the shielded balance to update.").waitFor();
  check(await page.getByRole("button", { name: /^Deposit / }).count() === 0, "pending funding cannot be repeated");
  check(await page.evaluate(() => globalThis.__funding.form.amount === "2" && globalThis.__funding.form.recipient === "synthetic-shielded-recipient"
    && globalThis.__fundedAmount === "1"), "funding preserves the payment draft and moves only the shortfall");
  await page.waitForFunction(() => Date.now() > globalThis.__funding.form.funding?.at);
  await page.evaluate(() => { globalThis.__funding.c.sync.lamports = "2000000000"; globalThis.__funding.c.sync.at = Date.now(); globalThis.__funding.draw(); });
  await page.getByText("The refreshed balance can fund this draft. Review the payment to continue.").waitFor();
  await page.evaluate(() => {
    const { c, form, draw } = globalThis.__funding;
    form.funding = null;
    c.sync.lamports = "1000000000";
    c.sync.at = Date.now();
    draw();
  });
  await page.getByRole("button", { name: "Review funding 1 SOL", exact: true }).click();
  await page.getByRole("button", { name: "Deposit 1 SOL", exact: true }).click();
  await page.evaluate(() => globalThis.__funding.interrupt());
  const outcome = page.getByRole("status").filter({ hasText: "The deposit outcome needs checking" });
  await outcome.waitFor();
  check(await page.getByRole("button", { name: /^(Review funding 1 SOL|Deposit 1 SOL)$/ }).count() === 0,
    "an unresolved deposit does not offer another submission");
  check(await page.getByRole("button", { name: "Review funding in Settings", exact: true }).isVisible(),
    "the unresolved deposit offers the existing funding settings");
  await capture("funding-outcome-unresolved");
  await page.getByRole("button", { name: "Check funding balance", exact: true }).click();
  await page.waitForFunction(() => globalThis.__funding.reads.balance === 1);
  check(await outcome.isVisible() && await page.evaluate(() => globalThis.__funding.reads.fees === 1
    && globalThis.__funding.calls() === 2 && globalThis.__funding.form.amount === "2"
    && globalThis.__funding.form.recipient === "synthetic-shielded-recipient"),
    "checking an unresolved deposit reads the balances and preserves the draft without resubmitting");

  // Restore the real wallet renderer. Only the public-controller boundary is substituted.
  await overviewFixture(context, page);
  await page.clock.install();
  await seedConnectedWallet(page, { memoryStore: true });
  await page.evaluate(async () => {
    globalThis.__siteReplies = [];
    window.addEventListener("message", event => { if (event.data?.target === "zigs-content-v1") globalThis.__siteReplies.push(event.data); });
    globalThis.__siteRequest = (id, method, params) => window.postMessage({ target: "zigs-wallet-v1", type: "request", id,
      origin: "https://shop.example.com", expiresAt: Date.now() + 600_000, method, params }, location.origin);
    globalThis.__siteCancel = id => window.postMessage({ target: "zigs-wallet-v1", type: "cancel", id }, location.origin);
    window.postMessage({ target: "zigs-wallet-v1", type: "connector-ready" }, location.origin);
    globalThis.__siteRequest("synthetic-connect", "connect", {});
  });
  await page.getByRole("heading", { name: "Connect a website", exact: true }).waitFor();
  await page.getByRole("button", { name: "Connect selected wallet", exact: true }).waitFor({ state: "visible" });
  await page.waitForFunction(() => !document.querySelector(".site-request .btn.primary")?.disabled);
  await capture("website-connection");
  await page.getByRole("button", { name: "Connect selected wallet", exact: true }).click();
  await page.getByRole("button", { name: "Disconnect https://shop.example.com", exact: true }).waitFor();
  check(await page.evaluate(() => globalThis.__savedSites.size > 0
    && [...globalThis.__savedSites.values()].every(value => !value.includes("shop.example.com"))), "permissions are encrypted at rest");
  const address = await page.evaluate(() => globalThis.__siteReplies.find(reply => reply.id === "synthetic-connect").result.accounts[0].address);
  const wire = await websiteTransferVector();
  const requestApprovals = page.getByRole("button", { name: "Request device approvals", exact: true });
  const pending = page.getByRole("status").filter({ hasText: "Waiting for device approvals and network submission" });
  const noRequest = page.getByText("No website request is waiting.", { exact: true });
  const requestPayment = async id => {
    await page.evaluate(({ id, address, wire }) => globalThis.__siteRequest(id, "signAndSendTransaction",
      { transaction: wire, account: address, chain: "solana:mainnet" }), { id, address, wire });
    await requestApprovals.waitFor();
  };
  await requestPayment("synthetic-payment");
  check(await page.getByRole("region", { name: "Expected balance changes" }).isVisible(), "website payment review shows checked amounts");
  await capture("website-payment-review");
  for (const theme of ["light", "dark"]) for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
    check(await page.locator(".site-request").evaluate(node => node.scrollWidth <= node.clientWidth + 1),
      `${width}px ${theme}: payment review fits`);
    check(await requestApprovals.isVisible(), `${width}px ${theme}: explicit payment action stays available`);
    await capture(`website-payment-review-${width}-${theme}`);
  }
  await page.setViewportSize({ width: 1280, height: 950 });
  await requestApprovals.click();
  check(await page.evaluate(() => globalThis.connectedWalletFixture.proposed.length) === 1, "website payment creates one proposal and no approval");
  await page.getByRole("button", { name: "Open Approvals", exact: true }).click(); await settleOverview(page);
  check(await page.getByRole("region", { name: "Pending website request" }).isVisible(), "request remains reachable while approving");
  await page.getByRole("region", { name: "Pending website request" }).getByRole("button", { name: "Connected sites" }).click();
  await page.getByRole("button", { name: "Dismiss website request", exact: true }).click();
  check(await page.evaluate(() => globalThis.connectedWalletFixture.proposed.length) === 1, "dismissing the request never sends or duplicates a payment");

  await requestPayment("synthetic-cancelled-payment");
  await requestApprovals.click();
  await pending.waitFor();
  await page.evaluate(() => globalThis.__siteCancel("synthetic-cancelled-payment"));
  await noRequest.waitFor();
  check(await page.getByText("The website closed its request. The payment proposal remains in Approvals and Activity.").isVisible(),
    "website cancellation removes the pending request and explains where its proposal remains");
  check(await page.evaluate(() => globalThis.connectedWalletFixture.proposed.length === 2
    && !globalThis.__siteReplies.some(reply => reply.id === "synthetic-cancelled-payment")),
    "website cancellation does not submit again or report a payment result");
  await capture("website-request-cancelled");

  await requestPayment("synthetic-expired-payment");
  await requestApprovals.click();
  await pending.waitFor();
  await page.clock.fastForward(600_001);
  await noRequest.waitFor();
  await page.waitForFunction(() => globalThis.__siteReplies.some(reply => reply.id === "synthetic-expired-payment"));
  check(await page.evaluate(() => {
    const replies = globalThis.__siteReplies.filter(reply => reply.id === "synthetic-expired-payment");
    return globalThis.connectedWalletFixture.proposed.length === 3 && replies.length === 1 && replies[0].result === null
      && replies[0].error?.message.includes("Its payment proposal may still complete");
  }), "a pending request expires with an uncertain proposal outcome instead of a payment result");

  await requestPayment("synthetic-lock-review");
  await page.evaluate(async () => {
    (await import("/app-keystore.js")).setLocked({});
    (await import("/app-loop.js")).draw();
  });
  check(await page.getByRole("heading", { name: "Zigs is locked", exact: true }).isVisible()
    && await page.getByRole("region", { name: "Website request", exact: true }).count() === 0,
    "locking the wallet removes the website payment review");
  await page.waitForFunction(() => globalThis.__siteReplies.some(reply => reply.type === "locked"));
  await page.evaluate(() => globalThis.__siteRequest("synthetic-connect-locked", "connect", {}));
  await page.waitForFunction(() => globalThis.__siteReplies.some(reply => reply.id === "synthetic-connect-locked"));
  check(await page.evaluate(() => globalThis.connectedWalletFixture.proposed.length === 3 && globalThis.__siteReplies.some(reply =>
    reply.id === "synthetic-connect-locked" && reply.result === null
    && reply.error?.message === "Unlock Zigs and connect again.")),
    "a locked wallet rejects a new connection without publishing the interrupted review");
  await page.evaluate(async () => {
    (await import("/app-keystore.js")).setLocked({ damaged: true });
    (await import("/app-loop.js")).draw();
  });
  const locked = page.locator(".lock-card");
  check(/recovery file and separate passphrase.*permanently remove signing access/s.test(await locked.innerText())
    && await locked.getByRole("button", { name: "Unlock", exact: true }).count() === 0,
    "damaged storage explains recovery and deletion risks before the deletion review");
  await locked.getByRole("button", { name: "Review recovery and deletion" }).click();
  await locked.getByRole("button", { name: "Keep locked data" }).click();
  await locked.getByRole("button", { name: "Review recovery and deletion" }).waitFor();
  await page.evaluate(async () => {
    (await import("/app-keystore.js")).setLocked(null);
    (await import("/app-loop.js")).draw();
  });
  await page.getByRole("button", { name: "Disconnect https://shop.example.com", exact: true }).waitFor();
  check(await noRequest.isVisible(), "after unlock the saved connection returns without replaying the review");

  for (const theme of ["light", "dark"]) for (const width of [1280, 390, 320]) {
    await page.setViewportSize({ width, height: width < 600 ? 844 : 950 });
    await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
    await (await import("node:timers/promises")).setTimeout(50);
    check(await page.locator("#panel-connected-sites").evaluate(node => node.scrollWidth <= node.clientWidth + 1), `${width}px ${theme}: website access fits`);
    await capture(`connected-sites-${width}-${theme}`);
  }
  await page.getByRole("button", { name: "Disconnect https://shop.example.com", exact: true }).click();
  await page.getByText("No saved connections for this wallet.", { exact: true }).waitFor();
  check(await page.evaluate(() => globalThis.__siteReplies.some(reply => reply.type === "revoke")), "disconnect reaches the connector");
  await page.evaluate(() => globalThis.__siteRequest("synthetic-rejected", "connect", {}));
  await page.getByRole("button", { name: "Create a separate website wallet", exact: true }).click();
  check(await page.evaluate(async () => {
    const { ui, state } = await import("/app-state.js");
    return ui.create && ui.siteWalletOrigin === "https://shop.example.com" && ui.net === "mainnet"
      && ui.createDraft.t === state.g.t && ui.createDraft.n === state.g.n;
  }), "separate website setup retains the existing device rule and uses fresh-wallet setup");
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ checks: checks.length, result: "passed", externalRequests: "blocked" }));
} finally { await context.close(); await browser.close(); }
