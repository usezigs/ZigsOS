// Real renderers and local encryption, synthetic accounts and actions, no external network.
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { browserOutput, launchTestBrowser } from "../../solspike/harness/browser-test.mjs";
import { overviewFixture, settleOverview } from "../../solspike/harness/overview-redesign-fixture.mjs";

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
  await page.getByRole("button", { name: "Shielded Zcash", exact: true }).click();
  await settleOverview(page);
  check(await page.locator(".asset-card").count() === 1, "balance filters affect the asset list");
  await capture("balance-scope");
  check(await page.getByRole("group", { name: "Filter asset list", exact: true }).isVisible(), "filter scope remains explicit");
  for (const theme of ["light", "dark"]) {
    await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
    await settleOverview(page);
    check(await page.locator('.wallet-balance-filters [aria-pressed="true"]').evaluate(node => {
      const style = getComputedStyle(node), luminance = color => color.match(/[\d.]+/g).slice(0, 3).map(Number)
        .map(n => n / 255).map(n => n <= .04045 ? n / 12.92 : ((n + .055) / 1.055) ** 2.4)
        .reduce((sum, value, i) => sum + value * [.2126, .7152, .0722][i], 0);
      const ink = luminance(style.color), fill = luminance(style.backgroundColor);
      return (Math.max(ink, fill) + .05) / (Math.min(ink, fill) + .05) >= 4.5;
    }), `${theme}: selected balance filter text meets contrast requirements`);
  }
  await page.getByRole("button", { name: "All balances", exact: true }).click();
  await settleOverview(page);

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
    let calls = 0, resolveDeposit;
    const actions = { refresh: async () => {}, sync: async () => {}, addSol: async args => {
      calls++; globalThis.__fundedAmount = args.amount;
      return new Promise(resolve => { resolveDeposit = resolve; });
    } };
    globalThis.__funding = { c, form, draw, calls: () => calls,
      finish: () => resolveDeposit({ status: "confirmed", txId: "synthetic-deposit-reference", at: Date.now() }) };
    draw();
  });
  await page.getByRole("button", { name: "Review funding 1 SOL", exact: true }).click();
  check(await page.getByRole("heading", { name: "Review funding deposit" }).isVisible(), "funding has its own review");
  check(await page.getByText(/sender and amount are public/).isVisible(), "deposit privacy is visible before confirmation");
  check(await page.getByText(/Estimated network fee: 0.000005 SOL/).isVisible(), "deposit review includes its network fee");
  await capture("funding-review");
  await page.getByRole("button", { name: "Deposit 1 SOL", exact: true }).click();
  check(await page.evaluate(() => __funding.calls()) === 1, "one explicit deposit call");
  await page.evaluate(() => __funding.finish());
  await page.getByText("Deposit submitted. Waiting for the shielded balance to update.").waitFor();
  check(await page.getByRole("button", { name: /^Deposit / }).count() === 0, "pending funding cannot be repeated");
  check(await page.evaluate(() => __funding.form.amount === "2" && __funding.form.recipient === "synthetic-shielded-recipient"
    && __fundedAmount === "1"), "funding preserves the payment draft and moves only the shortfall");
  await page.evaluate(() => { __funding.form.funding.at -= 1; __funding.c.sync.lamports = "2000000000"; __funding.c.sync.at = Date.now(); __funding.draw(); });
  await page.getByText("The refreshed balance can fund this draft. Review the payment to continue.").waitFor();

  // Restore the real wallet renderer. Only the public-controller boundary is substituted.
  await overviewFixture(context, page);
  await page.evaluate(async () => {
    const engine = await import("/pkg/zigs_engine.js"); await engine.default();
    (await import("/app-engine.js")).setZ(engine);
    const keys = await import("/app-keystore.js"), { state, ui } = await import("/app-state.js");
    keys.setGkeys({ [state.gid]: btoa(String.fromCharCode(...new Uint8Array(32).fill(7))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "") });
    const saved = new Map();
    keys.setIdb(async (_mode, fn) => fn({ get: key => saved.get(key), put: (value, key) => saved.set(key, value) }));
    globalThis.__savedSites = saved;
    state.g.network = "mainnet";
    const { signPins } = await import("/app-filter.js"); signPins["confirmednet:" + state.gid] = "mainnet";
    delete signPins["solmode:" + state.gid];
    const sol = await import("/app-sol.js"); sol.overviewFixturePlain();
    const c = sol.plainSol.ctl, program = "synthetic-mainnet-plain", done = { groupKey: "11".repeat(32),
      publicKeyPackage: JSON.stringify({ verifying_shares: {} }), cluster: "mainnet-plain", program };
    Object.assign(c, { wallet: { mode: "plain", label: "mainnet-plain", program },
      host: { seatIds: () => [1, 2, 3], localSeats: () => [] }, docs: { solstart: {}, soldone: { 1: done, 2: done, 3: done } },
      balances: { sol: 2000000000n, at: Date.now() } });
    const rows = [{ name: "intent", label: "Action", value: "send-sol" },
      { name: "units", label: "Base units", value: "100000000" },
      { name: "symbol", label: "Asset", value: "SOL" },
      { name: "fee", label: "Fee lamports", value: "10000" },
      { name: "rent", label: "Rent lamports", value: "0" },
      { name: "recipient", label: "To", value: "11111111111111111111111111111111" }];
    globalThis.__siteProposalCalls = 0;
    sol.plainSol.reviewWebsiteTransfer = async () => ({ rows });
    sol.plainSol.proposeWebsiteTransfer = async () => { __siteProposalCalls++; return "synthetic-site-proposal"; };
    sol.plainSol.sendRow = () => ({ state: "collecting" });
    const module = await import("/app-connected-sites.js"); module.installSiteConnector();
    globalThis.__siteReplies = [];
    window.addEventListener("message", event => { if (event.data?.target === "zigs-content-v1") __siteReplies.push(event.data); });
    globalThis.__siteRequest = (id, method, params) => window.postMessage({ target: "zigs-wallet-v1", type: "request", id,
      origin: "https://shop.example.com", expiresAt: Date.now() + 600000, method, params }, location.origin);
    window.postMessage({ target: "zigs-wallet-v1", type: "connector-ready" }, location.origin);
    ui.tab = "connected-sites"; (await import("/app-loop.js")).draw();
    __siteRequest("synthetic-connect", "connect", {});
  });
  await page.getByRole("heading", { name: "Connect a website", exact: true }).waitFor();
  await page.getByRole("button", { name: "Connect selected wallet", exact: true }).waitFor({ state: "visible" });
  await page.waitForFunction(() => !document.querySelector(".site-request .btn.primary")?.disabled);
  await capture("website-connection");
  await page.getByRole("button", { name: "Connect selected wallet", exact: true }).click();
  await page.getByRole("button", { name: "Disconnect https://shop.example.com", exact: true }).waitFor();
  check(await page.evaluate(() => [...__savedSites.values()].every(value => !value.includes("shop.example.com"))), "permissions are encrypted at rest");
  const address = await page.evaluate(() => __siteReplies.find(reply => reply.id === "synthetic-connect").result.accounts[0].address);
  const tx = await import("node:fs/promises").then(fs => fs.readFile("wasm-sol/vectors/plain/mainnet-s2-send-sol.msg"));
  const wire = Buffer.concat([tx, Buffer.alloc(tx[1] * 64)]).toString("base64");
  await page.evaluate(({ address, wire }) => __siteRequest("synthetic-payment", "signAndSendTransaction",
    { transaction: wire, account: address, chain: "solana:mainnet" }), { address, wire });
  await page.getByRole("button", { name: "Request device approvals", exact: true }).waitFor();
  check(await page.getByRole("region", { name: "Expected balance changes" }).isVisible(), "website payment review shows checked amounts");
  await capture("website-payment-review");
  for (const theme of ["light", "dark"]) for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
    check(await page.locator(".site-request").evaluate(node => node.scrollWidth <= node.clientWidth + 1), `${width}px ${theme}: payment review fits`);
    check(await page.getByRole("button", { name: "Request device approvals", exact: true }).isVisible(), `${width}px ${theme}: explicit payment action remains accessible`);
    await capture(`website-payment-review-${width}-${theme}`);
  }
  await page.setViewportSize({ width: 1280, height: 950 });
  await page.getByRole("button", { name: "Request device approvals", exact: true }).click();
  check(await page.evaluate(() => __siteProposalCalls) === 1, "website payment creates one proposal and no approval");
  check(await page.getByText("This transaction was not prepared by this wallet.", { exact: false }).count() === 0, "pending checked proposals retain their prepared status");
  await page.getByRole("button", { name: "Open Approvals", exact: true }).click(); await settleOverview(page);
  check(await page.getByRole("region", { name: "Pending website request" }).isVisible(), "request remains reachable while approving");
  await page.getByRole("region", { name: "Pending website request" }).getByRole("button", { name: "Connected sites" }).click();
  await page.getByRole("button", { name: "Dismiss website request", exact: true }).click();
  check(await page.evaluate(() => __siteProposalCalls) === 1, "dismissing the request never sends or duplicates a payment");

  for (const theme of ["light", "dark"]) for (const width of [1280, 390, 320]) {
    await page.setViewportSize({ width, height: width < 600 ? 844 : 950 });
    await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
    await (await import("node:timers/promises")).setTimeout(50);
    check(await page.locator("#panel-connected-sites").evaluate(node => node.scrollWidth <= node.clientWidth + 1), `${width}px ${theme}: website access fits`);
    await capture(`connected-sites-${width}-${theme}`);
  }
  await page.getByRole("button", { name: "Disconnect https://shop.example.com", exact: true }).click();
  await page.getByText("No saved connections for this wallet.", { exact: true }).waitFor();
  check(await page.evaluate(() => __siteReplies.some(reply => reply.type === "revoke")), "disconnect reaches the connector");
  await page.evaluate(() => __siteRequest("synthetic-rejected", "connect", {}));
  await page.getByRole("button", { name: "Create a separate website wallet", exact: true }).click();
  check(await page.evaluate(async () => {
    const { ui, state } = await import("/app-state.js");
    return ui.create && ui.siteWalletOrigin === "https://shop.example.com" && ui.net === "mainnet"
      && ui.createDraft.t === state.g.t && ui.createDraft.n === state.g.n;
  }), "separate website setup retains the existing device rule and uses fresh-wallet setup");
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ checks: checks.length, result: "passed", externalRequests: "blocked" }));
} catch (failure) {
  await capture("failure");
  console.log(JSON.stringify({ errors }));
  throw failure;
} finally { await context.close(); await browser.close(); }
