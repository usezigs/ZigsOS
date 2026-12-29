// Real Send picker with synthetic addresses. No approval or submission actions.
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { browserName, browserOutput, launchTestBrowser } from "../../solspike/harness/browser-test.mjs";
import { overviewFixture, settleOverview } from "../../solspike/harness/overview-redesign-fixture.mjs";
import { short } from "../app-kit.js";

process.chdir(fileURLToPath(new URL("../../", import.meta.url)));
const baseline = process.env.ZIGS_RECIPIENT_BASELINE === "1";
const output = browserOutput(baseline ? "saved-recipient-before" : "saved-recipient-after");
const synthetic = (number, name, address, network = "testnet") => ({
  id: number.toString(16).padStart(32, "0"), name, address, network, asset: "ZEC", type: "shielded",
});
const recipients = [
  synthetic(1, "Shared recipient", "utest1" + "v".repeat(180)),
  synthetic(2, "Shared recipient", "utest1" + "w".repeat(180)),
  synthetic(3, "Same ends", "utest1" + "x".repeat(132) + "y".repeat(36) + "z".repeat(12)),
  synthetic(4, "Same ends", "utest1" + "x".repeat(132) + "q".repeat(36) + "z".repeat(12)),
  synthetic(5, "Independent recipient", "utest1" + "p".repeat(180)),
  synthetic(6, "Shared recipient", "u1" + "v".repeat(180), "mainnet"),
];

const tied = ["y".repeat(36), "q".repeat(32) + "abcd", "q".repeat(32) + "efgh"]
  .map((middle, index) => synthetic(7 + index, "Similar destinations",
    "utest1" + "x".repeat(132) + middle + "z".repeat(12)));
const repeated = ["yyyyffff", "qqqqyyyy", "qqqqpppp"].map((bits, index) =>
  synthetic(10 + index, "Repeated fragment", "utest1" + "x".repeat(132)
    + bits.slice(0, 4) + "n".repeat(28) + "xxx" + bits.slice(4) + "z".repeat(12)));
if (!baseline) recipients.push(...tied, ...repeated);

const browser = await launchTestBrowser();
const context = await browser.newContext({ reducedMotion: "reduce" });
const page = await context.newPage();
page.setDefaultTimeout(8000);
const errors = [];
page.on("pageerror", error => errors.push(error.message));

try {
  for (const [width, height, theme] of [[1440, 1000, "dark"], [390, 844, "light"], [320, 568, "dark"]]) {
    await page.setViewportSize({ width, height });
    await overviewFixture(context, page, { messaging: true });
    await page.evaluate(async ({ entries, theme }) => {
      (await import("/app-engine.js")).setZ({ normalizeAddress: address => address, payeeAddress: address => address });
      (await import("/app-keystore.js")).recipients.entries.push(...entries);
      document.documentElement.dataset.theme = theme;
    }, { entries: recipients, theme });
    await page.locator('[data-key="overview-send"]').click();
    const send = page.locator("#panel-send");
    const picker = send.getByRole("combobox", { name: "Saved Private ZEC · Zcash Testnet recipient", exact: true });
    await picker.waitFor();
    const options = await picker.locator("option").evaluateAll(nodes => Object.fromEntries(nodes.map(node => [node.value, node.textContent])));
    assert.equal(Object.keys(options).length, recipients.length, "Picker excludes one incompatible address and includes its placeholder");
    assert.equal(options[recipients[4].id], "Independent recipient · testnet", "Distinct names retain their existing labels");
    assert.equal(options[recipients[5].id], undefined, "An identically named Mainnet recipient stays out of Testnet Send");
    for (const recipient of recipients.slice(0, 4)) {
      const label = options[recipient.id];
      if (baseline) assert.equal(label, recipient.name + " · testnet", "Ambiguous options share their baseline label");
      else if (recipient.name === "Shared recipient") {
        assert.ok(label.includes(short(recipient.address)), "An ambiguous option includes its own short address");
      }
      // Preview the native select's current option without firing change or changing the draft.
      // Headless screenshots do not capture the operating system's popup menu.
      await picker.evaluate((node, value) => { node.value = value; node.focus(); }, recipient.id);
      await settleOverview(page);
      await page.screenshot({ path: resolve(output, `option-${recipient.id.slice(-1)}-${width}.png`), fullPage: true });
    }
    await picker.evaluate(node => { node.value = ""; });

    if (!baseline) {
      assert.equal(new Set(Object.values(options)).size, Object.keys(options).length, "Each picker option has a distinct label");
      assert.equal(short(recipients[2].address), short(recipients[3].address), "The fallback fixture has matching short fragments");
      for (const recipient of recipients.slice(2, 4)) {
        const label = options[recipient.id], differingCharacter = recipient.address[138];
        assert.ok(label.startsWith("…xxx" + differingCharacter.repeat(4) + "… · Same ends · "),
          "A distinguishing segment leads the label when long common prefixes would clip");
        assert.ok(label.endsWith(recipient.address), "Colliding fragments display the full destination");
      }
      assert.ok(await send.evaluate(node => node.scrollWidth <= node.clientWidth + 1), "Long fallback labels fit the Send layout");
      const amount = send.locator('input[id^="s-amt-"]'), address = send.locator('input[id^="s-to-"]');
      await amount.fill("0.25");
      const fragments = repeated.map(entry => options[entry.id].split(" · ")[0]);
      assert.equal(new Set(fragments).size, 3, "Recurring fragments from different positions stay distinct");
      const cues = tied.map(entry => options[entry.id].split(" · ")[0]);
      assert.equal(new Set(cues).size, 3, "All three leading fragments are distinct");
      for (const [index, entry] of tied.entries()) {
        const cue = cues[index];
        assert.ok(cue.length <= 9 && entry.address.includes(cue.replaceAll("…", "")));
        await picker.selectOption({ label: options[entry.id] });
        assert.equal(await address.inputValue(), entry.address);
        assert.equal(await amount.inputValue(), "0.25");
        assert.ok((await send.locator(".recipient-picker [role=status]").innerText()).includes(cue));
      }
      for (const recipient of recipients.slice(0, 4)) {
        await picker.selectOption({ label: options[recipient.id] });
        assert.equal(await address.inputValue(), recipient.address, "Choosing a label fills only its exact saved address");
        assert.equal(await amount.inputValue(), "0.25", "Choosing a saved recipient preserves the amount");
        assert.ok(await address.evaluate(node => node === document.activeElement), "Choosing an address restores focus to the recipient field");
      }
      await page.evaluate(() => Object.defineProperty(navigator, "clipboard", { configurable: true,
        value: { readText: () => new Promise(resolve => { globalThis.finishPaste = resolve; }) } }));
      await send.getByRole("button", { name: "Paste address", exact: true }).click();
      await picker.selectOption({ label: options[recipients[0].id] });
      await page.evaluate(() => globalThis.finishPaste("stale-destination"));
      assert.equal(await address.inputValue(), recipients[0].address, "A late paste cannot replace a new choice");
      await page.evaluate(() => {
        navigator.clipboard.readText = async () => { throw new Error("Access denied"); };
      });
      await send.getByRole("button", { name: "Paste address", exact: true }).click();
      await send.getByText(/No address pasted/).waitFor();
      assert.equal(await address.inputValue(), recipients[0].address);
      if (browserName === "chromium") {
        await page.keyboard.press("Tab");
        assert.ok(await send.getByRole("button", { name: "Paste address", exact: true })
          .evaluate(node => node === document.activeElement), "Paste follows the address field in keyboard order");
        await page.keyboard.press("Tab");
        assert.ok(await send.getByRole("button", { name: "Open address book", exact: true })
          .evaluate(node => node === document.activeElement), "The Address book shortcut follows Paste");
        await page.keyboard.press("Tab");
        assert.ok(await picker.evaluate(node => node === document.activeElement), "The saved recipient picker follows the Address book shortcut");
      }
    }
  }
  assert.deepEqual(errors, []);
  console.log(baseline ? "Reproduced duplicate saved recipient labels in desktop and mobile Send."
    : "Verified distinct saved recipient options and exact draft selection in desktop and mobile Send.");
} finally {
  await browser.close();
}
