// No wallet boot or payment writes. Use the real sidebar, composer, and draft lifecycle.
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { browserName, browserOutput, launchTestBrowser } from "../../solspike/harness/browser-test.mjs";
import { overviewFixture, settleOverview } from "../../solspike/harness/overview-redesign-fixture.mjs";

process.chdir(fileURLToPath(new URL("../../", import.meta.url)));
const output = browserOutput("batch-discard-after");
const browser = await launchTestBrowser();

async function mount(page, theme) {
  await page.evaluate(async theme => {
    const { state, ui } = await import("/app-state.js");
    const { setDb } = await import("/app-groups.js");
    const { setZ } = await import("/app-engine.js");
    const { setGkeys } = await import("/app-keystore.js");
    const { curChain, setChain } = await import("/app-chain.js");
    const { signPins } = await import("/app-filter.js");
    const { keepDraft } = await import("/app-send.js");
    const { draw } = await import("/app-loop.js");
    const { sol } = await import("/app-sol.js");
    const wallets = state.groups, chain = curChain(), wallet = state.wallet, seats = state.seats;
    const boxes = new Map();
    const readOnly = { onSnapshot: () => () => {} };
    setDb({ collection: () => readOnly, doc: () => readOnly });
    sol.open = gid => { sol.ctl.gid = gid; };
    setGkeys(Object.fromEntries(wallets.map((group, index) => [group.id, `invalid-display-fixture-${index}`])));
    setZ({ normalizeAddress: value => value, payeeAddress: value => value,
      secretSeal(_key, scope, text) {
        const box = `opaque-fixture-box-${boxes.size + 1}`;
        boxes.set(box, { scope, text }); return box;
      },
      secretOpen(_key, scope, box) {
        const stored = boxes.get(box);
        if (stored?.scope !== scope) throw new Error("Wrong synthetic draft scope");
        return stored.text;
      },
    });
    document.documentElement.dataset.theme = theme;
    globalThis.batchDiscardFixture = {
      draw,
      hydrate(index) {
        const group = wallets[index];
        if (state.gid !== group.id) throw new Error("The wallet switch did not occur");
        signPins["version:" + group.id] = "3";
        signPins["confirmednet:" + group.id] = "testnet";
        Object.assign(state, { g: group, wallet, seats, seatsLoaded: true, seatsSettled: true,
          sessionsLoaded: true, sessionsSettled: true });
        setChain({ ...chain, gid: group.id, bal: { ...chain.bal, spendable: 500000000 } });
        draw();
      },
      seed(index) {
        const values = index ? ["1.2", "2.5"] : ["0.3", "0.4"];
        ui.pay = values.map((amt, i) => ({ k: ++ui.payKey, amt, to: `Invalid fixture recipient ${i}`, memo: "" }));
        ui.draftGid = state.gid;
        ui.sendBatch = true;
        keepDraft(); draw();
      },
      storedAmounts(index) {
        const entry = JSON.parse(localStorage.getItem("zf-drafts"))[wallets[index].id];
        return entry ? JSON.parse(boxes.get(entry.box).text).rows.map(row => row.amt) : [];
      },
    };
  }, theme);
}

try {
  for (const [width, height, theme] of [[1440, 900, "dark"], [390, 844, "light"]]) {
    const context = await browser.newContext({ viewport: { width, height }, reducedMotion: "reduce" });
    try {
      const page = await context.newPage(), errors = [];
      page.setDefaultTimeout(6000);
      page.on("pageerror", error => errors.push(error.name));
      await overviewFixture(context, page, { messaging: true });
      await mount(page, theme);
      const menu = page.locator(":is(#wallet-menu,#tabbar-more):visible");
      const showMenu = async () => { if (await menu.isVisible()) await menu.click(); };
      const chooseWallet = async (index, name) => {
        await page.getByRole("button", { name: "Switch wallet", exact: true }).click();
        await page.getByRole("menuitemradio").filter({ hasText: name }).click();
        await page.evaluate(index => globalThis.batchDiscardFixture.hydrate(index), index);
      };
      const chooseSection = async tab => {
        const bar = page.locator(`#tabbar-${tab}`);
        if (await bar.isVisible()) return bar.click();
        await showMenu();
        if (tab === "approvals") {
          await page.locator("#tab-activity").click();
          return page.getByRole("group", { name: "Activity view" }).getByRole("button", { name: /^Approvals/ }).click();
        }
        await page.locator(`#tab-${tab}`).click();
      };
      const send = page.locator("#panel-send"), rows = send.locator(".pay-row");
      const yes = send.getByRole("button", { name: "Multiple", exact: true });
      const no = send.getByRole("button", { name: "One", exact: true });
      const keep = send.getByRole("button", { name: "Keep batch", exact: true });
      const discard = send.getByRole("button", { name: "Use one recipient", exact: true });
      const warning = send.getByText("Keep only the first recipient? The other payments will be removed.", { exact: true });
      const focused = control => control.evaluate(node => node === document.activeElement);
      const stored = index => page.evaluate(index => globalThis.batchDiscardFixture.storedAmounts(index), index);
      const capture = async label => {
        await settleOverview(page);
        await page.screenshot({ path: resolve(output, `${label}-${width}.png`),
          mask: [send.locator('input[id^="s-to-"]')], maskColor: "#343b45" });
      };
      const openSend = async () => { await chooseSection("send"); await rows.first().waitFor(); };
      const confirm = async () => { await no.press("Enter"); await warning.waitFor(); };

      await chooseWallet(1, "Travel wallet");
      await openSend();
      await page.evaluate(() => globalThis.batchDiscardFixture.seed(1));
      assert.deepEqual(await stored(1), ["1.2", "2.5"]);
      await chooseWallet(0, "Everyday wallet");
      await openSend();
      await page.evaluate(() => globalThis.batchDiscardFixture.seed(0));
      await rows.nth(1).getByRole("button", { name: /Open address book/ }).press("Enter");
      await page.getByRole("button", { name: "Return to Send · Recipient 2" }).press("Enter");
      await rows.nth(1).locator('input[id^="s-to-"]:focus').waitFor();
      assert.deepEqual(await stored(0), ["0.3", "0.4"]);
      await send.getByText("Paste a list", { exact: true }).click();
      const list = send.getByRole("textbox", { name: "Payment list" });
      await list.fill("fixture-a, 0.25, first memo\nfixture-b, 0.1");
      assert.ok(await send.getByText(/2 recipients · 1 memo\./).isVisible());
      assert.ok(await send.getByText(/…, 0.5, October rent/).isVisible());
      await list.fill("");
      await send.getByText("Paste a list", { exact: true }).click();
      assert.match(await send.locator("#send-draft-deadline").innerText(), /Expires .+ local time/);
      await confirm();
      assert.match(await send.locator(".send-removal-summary").innerText(),
        /1 row to remove · 0.40 ZEC before fees.*Recipient 2 · Invalid fixture recipient 1 · 0.40 ZEC/s);
      assert.ok(await focused(keep), "Keep is the initial keyboard choice");
      await page.evaluate(() => globalThis.batchDiscardFixture.draw());
      assert.ok(await focused(keep), "A same-wallet redraw preserves this decision and keyboard focus");
      const olderAction = await discard.elementHandle();
      await capture("first-wallet-batch-confirmation");

      await chooseSection("approvals");
      await page.locator("#panel-approvals").waitFor();
      await chooseWallet(1, "Travel wallet");
      await openSend();
      await olderAction.evaluate(button => button.click());
      assert.equal(await warning.count(), 0);
      assert.equal(await rows.count(), 2);
      assert.deepEqual(await stored(1), ["1.2", "2.5"]);
      assert.deepEqual(await stored(0), ["0.3", "0.4"]);
      await capture("other-wallet-draft-retained");

      await chooseWallet(0, "Everyday wallet");
      await openSend();
      assert.equal(await warning.count(), 0, "A previous confirmation cannot revive on returning to its wallet");
      await confirm();
      await chooseWallet(0, "Everyday wallet");
      assert.ok(await warning.isVisible(), "Choosing the active wallet stays on the draft");
      await chooseSection("overview");
      await page.locator("#panel-overview").waitFor();
      await openSend();
      assert.equal(await warning.count(), 0, "Leaving Send cancels the discard decision");

      await confirm();
      await keep.press("Enter");
      await warning.waitFor({ state: "hidden" });
      assert.ok(await focused(yes));
      assert.deepEqual(await stored(0), ["0.3", "0.4"]);
      await confirm();
      await rows.nth(1).locator('input[id^="s-amt-"]').fill("0.7");
      await warning.waitFor({ state: "hidden" });
      assert.deepEqual(await stored(0), ["0.3", "0.7"], "Changing an input cancels the old decision");

      await confirm();
      await discard.press("Enter");
      await warning.waitFor({ state: "hidden" });
      assert.ok(await focused(no));
      assert.equal(await rows.count(), 1);
      assert.deepEqual(await stored(0), ["0.3"], "A fresh explicit action keeps only this wallet's first row");
      assert.deepEqual(await stored(1), ["1.2", "2.5"]);
      await capture("same-wallet-explicit-discard");
      assert.deepEqual(errors, []);
      console.log(`Scoped batch confirmation, draft retention and keyboard focus verified in ${browserName} at ${width}px.`);
    } finally { await context.close(); }
  }
} finally { await browser.close(); }
