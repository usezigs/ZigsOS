// Real Address book, local synthetic records and controlled Web Locks. No payment actions.
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { browserOutput, launchTestBrowser } from "../../solspike/harness/browser-test.mjs";
import { overviewFixture, settleOverview } from "../../solspike/harness/overview-redesign-fixture.mjs";

process.chdir(fileURLToPath(new URL("../../", import.meta.url)));
const baseline = process.env.ZIGS_RECIPIENT_EDIT_BASELINE === "1";
const output = browserOutput(baseline ? "recipient-edit-before" : "recipient-edit-after");
const browser = await launchTestBrowser();

async function mount(context, page, theme) {
  await overviewFixture(context, page, { messaging: true });
  await page.evaluate(async theme => {
    const { setZ } = await import("/app-engine.js");
    const { ui } = await import("/app-state.js");
    const { draw } = await import("/app-loop.js");
    setZ({ normalizeAddress: address => address });
    const fixture = globalThis.recipientEditFixture = { pending: [],
      release(success = true) {
        const { step, resolve, reject } = fixture.pending.shift();
        if (success) Promise.resolve().then(step).then(resolve, reject);
        else reject(new Error("Synthetic address book save failure."));
      } };
    Object.defineProperty(navigator, "locks", { configurable: true, value: {
      request(name, step) {
        if (name !== "zigs-secrets") return Promise.resolve().then(step);
        return new Promise((resolve, reject) => fixture.pending.push({ step, resolve, reject }));
      },
    } });
    document.documentElement.dataset.theme = theme;
    ui.tab = "recipients";
    draw();
  }, theme);
}

async function capture(page, name, width) {
  await settleOverview(page);
  await page.screenshot({ path: resolve(output, `${name}-${width}.png`), fullPage: true, animations: "disabled" });
}

try {
  for (const [width, height, theme] of [[1440, 960, "dark"], [390, 844, "light"], [320, 700, "light"]]) {
    const context = await browser.newContext({ viewport: { width, height }, reducedMotion: "reduce" });
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on("pageerror", error => errors.push(error.name));
    await mount(context, page, theme);
    const book = page.locator("#panel-recipients");
    const add = book.getByRole("button", { name: "Add recipient", exact: true });
    const form = book.locator(".recipient-editor");
    const name = form.getByLabel("Name on this device", { exact: true });
    const address = form.getByLabel("Full payment address", { exact: true });
    const save = form.getByRole("button", { name: "Save recipient", exact: true });
    const cancelDraft = async () => {
      await form.getByRole("button", { name: "Cancel", exact: true }).click();
      // The old card is still present until Cancel redraws and restores focus.
      await form.waitFor({ state: "detached" });
    };
    const draftAddress = "utest1" + "x".repeat(180);
    const newDraft = async () => {
      const formerId = await name.count() ? await name.getAttribute("id") : null;
      await add.click();
      await page.waitForFunction(previous => {
        const id = document.querySelector('.recipient-editor [id^="recipient-name-"]')?.id;
        return id && id !== previous;
      }, formerId);
    };
    await newDraft();
    await name.fill("First recipient");
    await address.fill(draftAddress);
    if (!baseline) {
      const kind = form.getByRole("combobox");
      await kind.selectOption("ZEC:mainnet:shielded");
      assert.equal(await address.getAttribute("aria-invalid"), "true");
      assert.ok(await form.getByText(/Zcash Mainnet · Enter a shielded Zcash mainnet/).isVisible());
      await kind.selectOption("ZEC:testnet:shielded");
      assert.equal(await address.getAttribute("aria-invalid"), "false");
      assert.equal(await address.inputValue(), draftAddress);
    }
    await save.press("Enter");
    await form.getByRole("button", { name: "Saving…", exact: true }).waitFor();
    await page.waitForFunction(() => globalThis.recipientEditFixture.pending.length === 1);
    if (!baseline) assert.equal(await form.getByRole("button", { name: "Saving…", exact: true })
      .evaluate(node => node === document.activeElement), true);

    await newDraft();
    await name.fill("Second draft");
    await address.fill("utest1" + "p".repeat(180));
    await page.evaluate(() => globalThis.recipientEditFixture.release());
    const card = book.locator(".recipient-card").filter({ hasText: "First recipient" });
    await card.waitFor();
    if (baseline) assert.equal(await form.count(), 0, "baseline loses the new editor when the earlier save finishes");
    else {
      assert.equal(await name.inputValue(), "Second draft");
      assert.equal(await address.inputValue(), "utest1" + "p".repeat(180));
      assert.equal(await address.evaluate(node => node === document.activeElement), true);
    }
    await capture(page, "late-save", width);
    if (!baseline) await cancelDraft();

    const remove = card.getByRole("button", {
      name: baseline ? "Delete First recipient" : "Remove First recipient · Private ZEC · Zcash Testnet · utest1xxxx…xxxxxx",
      exact: true,
    });
    await remove.press("Enter");
    const keep = card.getByRole("button", { name: "Keep recipient", exact: true });
    await keep.waitFor();
    assert.equal(await keep.evaluate(node => node === document.activeElement), !baseline);
    if (!baseline) {
      assert.equal(await card.locator(".recipient-target").innerText(), "Private ZEC · Zcash Testnet · utest1xxxx…xxxxxx");
    }
    await capture(page, "remove-confirmation", width);
    await keep.press("Enter");
    await remove.waitFor();
    assert.equal(await remove.evaluate(node => node === document.activeElement), !baseline);

    if (!baseline) {
      await newDraft();
      await name.fill("Earlier failing draft");
      await address.fill(draftAddress);
      await save.press("Enter");
      await page.waitForFunction(() => globalThis.recipientEditFixture.pending.length === 1);
      await newDraft();
      await name.fill("Current draft");
      await address.fill("utest1" + "r".repeat(180));
      await page.evaluate(() => globalThis.recipientEditFixture.release(false));
      await book.getByRole("alert").filter({ hasText: "Couldn’t save “Earlier failing draft”" }).waitFor();
      assert.equal(await page.locator("#banner").isVisible(), false);
      assert.equal(await name.inputValue(), "Current draft");
      assert.equal(await address.inputValue(), "utest1" + "r".repeat(180));
      assert.equal(await address.evaluate(node => node === document.activeElement), true);

      await newDraft();
      await name.fill("Unsaved recipient");
      await address.fill(draftAddress);
      await save.press("Enter");
      await form.getByRole("button", { name: "Saving…", exact: true }).waitFor();
      await page.waitForFunction(() => globalThis.recipientEditFixture.pending.length === 1);
      await page.evaluate(() => globalThis.recipientEditFixture.release(false));
      await form.getByRole("alert").waitFor();
      assert.match(await form.getByRole("alert").innerText(), /Synthetic address book save failure.*still a draft/s);
      assert.equal(await address.inputValue(), draftAddress);
      assert.equal(await save.evaluate(node => node === document.activeElement), true);
      assert.equal(await book.locator(".recipient-card").count(), 1);
      await cancelDraft();

      await remove.press("Enter");
      await card.getByRole("button", { name: "Remove recipient", exact: true }).press("Enter");
      const removing = card.getByRole("button", { name: "Removing…", exact: true });
      await removing.waitFor();
      await page.keyboard.press("Enter");
      assert.equal(await page.evaluate(() => globalThis.recipientEditFixture.pending.length), 1);
      await page.evaluate(() => globalThis.recipientEditFixture.release(false));
      await card.getByRole("alert").getByText("Synthetic address book save failure.", { exact: true }).waitFor();
      assert.match(await card.getByRole("alert").innerText(), /In this address book: First recipient · Private ZEC/);
      assert.equal(await card.getByRole("button", { name: "Remove recipient", exact: true })
        .evaluate(node => node === document.activeElement), true);
      await page.keyboard.press("Enter");
      await page.waitForFunction(() => globalThis.recipientEditFixture.pending.length === 1);
      await newDraft();
      await name.fill("Keep this draft");
      await page.evaluate(() => globalThis.recipientEditFixture.release(false));
      await book.getByRole("alert").filter({ hasText: "Couldn’t remove “First recipient” (Private ZEC · Zcash Testnet · utest1xxxx…xxxxxx)" }).waitFor();
      assert.equal(await name.inputValue(), "Keep this draft");
      assert.equal(await name.evaluate(node => node === document.activeElement), true);
      await cancelDraft();
      await remove.press("Enter");
      await card.getByRole("button", { name: "Remove recipient", exact: true }).press("Enter");
      await page.waitForFunction(() => globalThis.recipientEditFixture.pending.length === 1);
      await page.evaluate(() => globalThis.recipientEditFixture.release());
      await card.waitFor({ state: "detached" });
      await book.getByText("No saved recipients", { exact: true }).waitFor();
      await page.waitForFunction(() => document.activeElement?.id === "panel-recipients");

      for (const letter of ["a", "b"]) {
        await newDraft();
        await name.fill("E\u0301quipe Test");
        await address.fill("utest1" + "x".repeat(132) + letter.repeat(36) + "z".repeat(12));
        await save.press("Enter");
        await page.waitForFunction(() => globalThis.recipientEditFixture.pending.length === 1);
        await page.evaluate(() => globalThis.recipientEditFixture.release());
        await form.waitFor({ state: "detached" });
      }
      const cards = book.locator(".recipient-card");
      assert.deepEqual(await cards.locator(".recipient-avatar").allTextContents(), ["ÉT", "ÉT"]);
      const pin = book.getByRole("button", { name: /^Pin .*Testnet · …xxxaaaa…$/ });
      await pin.press("Enter");
      await book.locator('.recipient-pin-btn[aria-pressed="true"]:focus').waitFor();
      assert.equal(await pin.getAttribute("aria-pressed"), "true");
      for (const verb of ["Copy address", "Edit", "Remove", "Pin"]) {
        for (const cue of ["aaaa", "bbbb"]) {
          const action = new RegExp("^" + verb + " .*Testnet · …xxx" + cue + "…$");
          assert.equal(await book.getByRole("button", { name: action }).count(), 1, verb + " " + cue);
        }
      }
      const search = book.getByRole("searchbox");
      await search.fill("xxxxaaaa");
      assert.equal(await book.getByRole("status").innerText(), "1 recipient");
      assert.equal(await book.locator(".recipient-list").getAttribute("aria-live"), null);
      assert.equal(await pin.count(), 1);
      await search.fill("unmatched-address-fragment");
      assert.equal(await book.getByRole("status").innerText(), "0 recipients");
      assert.ok(!(await book.innerText()).includes("unmatched-address-fragment"));
      await book.getByRole("button", { name: "Clear filter" }).click();
      await cards.first().getByRole("button", { name: /^Remove / }).press("Enter");
      assert.ok((await cards.first().locator(".recipient-target").innerText()).includes("xxxaaaa"));
      await settleOverview(page);
      const confirmation = cards.first().locator(".callout");
      assert.ok(await confirmation.getByRole("button", { name: "Keep recipient" })
        .evaluate(node => node === document.activeElement));
      for (const part of await confirmation.locator("p, button").all()) {
        assert.ok(await part.evaluate(node => {
          const rect = node.getBoundingClientRect();
          const x = rect.left + rect.width / 2;
          return [rect.top + 2, rect.bottom - 2].every(y => node.contains(document.elementFromPoint(x, y)));
        }), `Removal question and actions visible at ${width}px: ${await part.innerText()}`);
      }
      await cards.first().getByRole("button", { name: "Remove recipient", exact: true }).press("Enter");
      await page.waitForFunction(() => globalThis.recipientEditFixture.pending.length === 1);
      await page.evaluate(() => globalThis.recipientEditFixture.release());
      await book.locator('[data-key^="recipient-edit-"]:focus').waitFor();
      assert.equal(await cards.count(), 1);
      assert.ok((await cards.locator(".addr-full").innerText()).includes("bbbb"));
    }
    assert.deepEqual(errors, []);
    await context.close();
  }
  console.log(baseline ? "Captured stale Address book save and missing confirmation focus."
    : "Verified Address book edit continuity, retry and remove-confirmation focus at all widths.");
} finally {
  await browser.close();
}
