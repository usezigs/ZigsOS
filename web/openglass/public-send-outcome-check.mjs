// Real native Send controller and renderer, with an in-memory store and no signer or network.
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { browserName, browserOutput, launchTestBrowser } from "../../solspike/harness/browser-test.mjs";
import { OVERVIEW_ORIGIN, overviewFixture, settleOverview } from "../../solspike/harness/overview-redesign-fixture.mjs";

process.chdir(fileURLToPath(new URL("../../", import.meta.url)));
const output = browserOutput("public-send-outcome");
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
    const { el, act } = await import("/app-dom.js");
    const { draw } = await import("/app-loop.js");
    const { receiveFixture } = await import("/test/sol-receive-fixture.mjs");
    const { COLLECTIONS } = await import("/sol/docs.js");
    const { SESSIONS } = await import("/sol/plain/sessions.js");
    const { attach } = await import("/sol/plain/control.js");
    const sol = await import("/app-sol.js");
    const groupKey = "36".repeat(32), feeKey = "22".repeat(32);
    const identifier = "01" + "0".repeat(62);
    const keyPackage = { identifier, verifying_share: "fixture-verifying-share" };
    const publicKeyPackage = JSON.stringify({ verifying_shares: { [identifier]: keyPackage.verifying_share } });
    const stubAddress = "1".repeat(32);
    const nonce = new Uint8Array(80);
    new DataView(nonce.buffer).setUint32(0, 1, true);
    new DataView(nonce.buffer).setUint32(4, 1, true);
    nonce.fill(0x36, 8, 40).fill(0x54, 40, 72);
    const nonceAccount = { owner: stubAddress, data: btoa(String.fromCharCode(...nonce)) };
    const counts = { readCallbacks: 0, localWrites: 0, feeStubs: 0, docStubs: 0 };
    const fixture = { scenario: "refused", counts, announce: [], release: null };
    const timeout = { code: "unavailable", message: "The group server did not answer. Check your connection, then try again." };
    const store = { doc: () => ({ async set() {
      counts.localWrites++;
      if (fixture.scenario === "permission") throw { code: "permission_denied", message: "Fixture write refused." };
      if (fixture.scenario === "changed-wallet") return new Promise((answer, reject) => {
        fixture.release = () => reject(timeout);
      });
      if (fixture.scenario === "uncertain") throw timeout;
    } }) };
    const controller = await attach({ ...sol.solHost(),
      groupVersion: () => 3, localSeats: () => [1], canWriteAs: () => true,
      seatIds: () => [1, 2], safetyNo: () => false,
      sec: () => ({ sol: { keyPackage, publicKeyPackage, solSeed: "placeholder-only", groupKey } }),
      signedDoc: async () => { counts.docStubs++; return { by: 1, sig: "placeholder-only" }; },
      announce: text => fixture.announce.push(text), sdb: store,
    });
    const c = controller.ctl;
    function load(wallet) {
      state.g = wallet;
      state.gid = wallet.id;
      wallet.network = "mainnet";
      signPins["confirmednet:" + wallet.id] = "mainnet";
      signPins["version:" + wallet.id] = "3";
      const model = receiveFixture(el, "plain");
      Object.assign(c, { gid: wallet.id, base: "groups/" + wallet.id, wallet: model.wallet,
        docs: model.docs, balances: model.balances, wait: 0, refresh() {},
        loaded: Object.fromEntries([...COLLECTIONS, SESSIONS].map(name => [name, true])) });
      c.docs.solfee[1] = { key: feeKey, cluster: "mainnet-plain" };
      for (const done of Object.values(c.docs.soldone)) done.publicKeyPackage = publicKeyPackage;
      Object.assign(c.balances, { at: Date.now(), sol: 1400000000n, usdc: 32000000n });
      c.W = {
        sol_fee_key: () => JSON.stringify({ secret: "placeholder-only", public: feeKey }),
        plain_reads: () => `nonce\t${"00".repeat(32)}\t${stubAddress}`,
        plain_compile_message: () => Uint8Array.of(1),
        plain_check_message: () => fixture.scenario === "refused" ? "refused\nfixture\tModeled refusal."
          : "accepted\nintent send-sol",
        plain_rule_list: () => "fixture\tFixture pre-write check",
        sol_plain_fee_sign: () => { counts.feeStubs++; return "00".repeat(64); },
      };
      c.started = Promise.resolve({ async call(method, args) {
        counts.readCallbacks++;
        if (method === "genesis") return { genesis: stubAddress };
        if (method === "rent") return { lamports: "0" };
        if (method === "accounts") return { accounts: args.addresses.length === 1 ? [null]
          : args.addresses.map((_, index) => index === 0 ? nonceAccount : null) };
        throw new Error("Unexpected worker call in the synthetic Send fixture");
      } });
      sol.overviewFixturePlain();
      Object.assign(sol.plainSol, { ctl: c, view: () => controller.view(act) });
      if (!controller.view(act).querySelector('[data-sol="send-form"]'))
        throw new Error("The synthetic public account did not render the Send form");
      sol.openPublicSolana("send");
      draw();
    }
    state.g.name = "Public payments";
    document.documentElement.dataset.theme = innerWidth < 761 ? "light" : "dark";
    fixture.openSend = () => sol.openPublicSolana("send");
    fixture.switchWallet = () => { controller.close(); load(state.groups[1]); fixture.release(); };
    fixture.snapshot = () => ({ ...counts, tab: ui.tab, chain: ui.chainFilter, notice: !!c.form.uncertainDraft,
      announce: [...fixture.announce] });
    fixture.setFilter = () => { ui.chainFilter = "zec"; };
    globalThis.sendOutcome = fixture;
    load(state.g);
  });
}

const form = page.locator('[data-sol="send-form"]');
const recipient = form.getByRole("textbox", { name: /To \(Solana address\)/ });
const amount = form.getByRole("textbox", { name: "Amount (SOL)", exact: true });
const propose = form.getByRole("button", { name: "Propose send", exact: true });
const uncertain = form.locator('[data-sol="send-outcome-unknown"]');
const syntheticRecipient = "1".repeat(32);

async function scenario(name) {
  await page.evaluate(name => { globalThis.sendOutcome.scenario = name; }, name);
}

async function capture(name, width, target = form) {
  await settleOverview(page);
  await target.scrollIntoViewIfNeeded();
  await page.screenshot({ path: resolve(output, `${name}-${width}.png`), animations: "disabled" });
  await page.screenshot({ path: resolve(output, `${name}-full-${width}.png`), fullPage: true, animations: "disabled" });
}

const snapshot = () => page.evaluate(() => globalThis.sendOutcome.snapshot());
try {
  for (const [width, height] of [[1440, 900], [390, 844], [320, 667]]) {
    await page.setViewportSize({ width, height });
    await seed();
    await recipient.fill(syntheticRecipient);
    await amount.fill("0.1");
    await propose.press("Enter");
    await form.getByText("Nothing was proposed.", { exact: true }).waitFor();
    assert.equal((await snapshot()).localWrites, 0, "a pre-write refusal never reaches the store");
    assert.equal((await snapshot()).feeStubs, 0);
    assert.equal(await uncertain.count(), 0);
    await capture("refused", width);

    await scenario("permission");
    await propose.press("Enter");
    await form.getByText("Fixture write refused.", { exact: true }).waitFor();
    assert.equal(await uncertain.count(), 0, "a definitive store refusal retains the normal error");
    assert.equal((await snapshot()).localWrites, 1);

    await scenario("uncertain");
    await propose.press("Enter");
    const title = uncertain.getByRole("heading", { name: "Proposal outcome unknown" });
    await title.waitFor();
    assert.equal(await title.evaluate(node => node === document.activeElement), true);
    assert.equal(await uncertain.evaluate(node => node.scrollWidth <= node.clientWidth + 1), true);
    for (const label of ["Open Approvals", "Open Activity", "Return to draft"]) {
      const bounds = await uncertain.getByRole("button", { name: label, exact: true }).boundingBox();
      assert.ok(bounds.height >= 44 && bounds.x >= 0 && bounds.x + bounds.width <= width,
        "outcome actions remain touch-sized and inside the viewport");
    }
    assert.equal(await propose.count(), 0);
    assert.equal(await form.getByText("Nothing was proposed.", { exact: true }).count(), 0);
    assert.equal(await form.getByText(/try again/).count(), 0);
    assert.equal(await uncertain.locator('[data-sol="row-recipient"]').innerText(), syntheticRecipient);
    assert.equal(await uncertain.locator('[data-sol="row-amount"]').innerText(), "0.1 SOL");
    assert.equal((await snapshot()).localWrites, 2, "each explicit attempt reaches the in-memory store once");
    assert.match((await snapshot()).announce.at(-1), /Check Approvals for the request and Activity for a payment record/);
    assert.match(await uncertain.locator("#sol-send-outcome-info").innerText(), /A missing entry does not confirm failure/);
    assert.ok(await uncertain.getByRole("button", { name: "Open Approvals", exact: true }).evaluate(node => node.classList.contains("primary")));
    assert.ok(await page.locator("#banner").isHidden());
    await capture("uncertain", width, uncertain);

    await page.evaluate(() => globalThis.sendOutcome.setFilter());
    await uncertain.getByRole("button", { name: "Open Approvals", exact: true }).press("Enter");
    await page.locator("#panel-approvals").waitFor();
    assert.equal((await snapshot()).chain, "zec", "Approvals leaves the Activity filter alone");
    await page.evaluate(() => globalThis.sendOutcome.openSend());
    await uncertain.getByRole("button", { name: "Open Activity", exact: true }).press("Enter");
    await page.locator("#panel-activity").waitFor();
    assert.equal((await snapshot()).chain, "sol");
    assert.equal((await snapshot()).localWrites, 2, "checking status performs no new write");
    await page.evaluate(() => globalThis.sendOutcome.openSend());
    await uncertain.getByRole("button", { name: "Return to draft", exact: true }).press("Enter");
    await recipient.waitFor();
    assert.equal(await recipient.evaluate(node => node === document.activeElement), true);
    assert.equal(await recipient.inputValue(), syntheticRecipient);
    assert.equal(await amount.inputValue(), "0.1");
    assert.equal((await snapshot()).localWrites, 2, "returning to the draft performs no new write");
    await capture("returned-draft", width);

    await scenario("success");
    await propose.press("Enter");
    await page.waitForFunction(() => globalThis.sendOutcome.snapshot().announce.at(-1) === "Send proposed.");
    assert.equal((await snapshot()).localWrites, 3);
    assert.equal(await recipient.inputValue(), "");
    assert.equal(await amount.inputValue(), "");

    await page.locator("#banner").waitFor({ state: "hidden" });
    await scenario("changed-wallet");
    await recipient.fill(syntheticRecipient);
    await amount.fill("0.1");
    await propose.press("Enter");
    await page.waitForFunction(() => !!globalThis.sendOutcome.release);
    const announcementsBefore = (await snapshot()).announce.length;
    await page.evaluate(() => globalThis.sendOutcome.switchWallet());
    await settleOverview(page);
    assert.equal((await snapshot()).announce.length, announcementsBefore, "a later callback stays silent after switching");
    assert.equal((await snapshot()).localWrites, 4);
    assert.equal((await snapshot()).notice, false);
    assert.equal(await uncertain.count(), 0);
    assert.ok(await page.locator("#banner").isHidden());
  }
  assert.deepEqual(errors, []);
  console.log(`${browserName}: native Public Solana Send outcomes at 1440, 390 and 320 with an in-memory store`);
} finally {
  await browser.close();
}
