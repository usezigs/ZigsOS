// The real on-chain conversation with synthetic account and contact data. No messages are sent.
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { browserOutput, launchTestBrowser } from "../../solspike/harness/browser-test.mjs";
import { overviewFixture, settleOverview } from "../../solspike/harness/overview-redesign-fixture.mjs";
import { installMessagingFixture } from "../../solspike/harness/messaging-redesign.mjs";

process.chdir(fileURLToPath(new URL("../../", import.meta.url)));
const baseline = process.env.ZIGS_REPLY_ADDRESS_BASELINE === "1";
const output = browserOutput(baseline ? "message-reply-address-before" : "message-reply-address-after");
const browser = await launchTestBrowser();
const context = await browser.newContext({ reducedMotion: "reduce" });
const page = await context.newPage();
page.setDefaultTimeout(8000);
const errors = [];
page.on("pageerror", error => errors.push(error.message));

const contactName = "Example contact", secondName = "Second contact";
const contactAddress = "utest1" + "v".repeat(180), reply = "utest1" + "w".repeat(180);
const secondReply = "utest1" + "x".repeat(180), replacementReply = "utest1" + "y".repeat(180);

async function capture(name, width) {
  await settleOverview(page);
  await page.screenshot({ path: resolve(output, `${name}-${width}.png`), fullPage: true });
}

try {
  for (const [width, height, theme] of [[1440, 1000, "dark"], [390, 844, "light"]]) {
    await page.setViewportSize({ width, height });
    await overviewFixture(context, page, { messaging: true });
    await installMessagingFixture(page, "contact", "after");
    await page.evaluate(({ contactName, secondName, contactAddress, reply, secondReply, theme }) => {
      const f = globalThis.__messagingFixture;
      f.account.setPersonal({ ...f.account.personal, sent: [], contacts: [
        { index: 1, name: contactName, address: contactAddress },
        { index: 2, name: secondName, address: "utest1" + "q".repeat(180) },
      ] });
      f.account.acct.addrs = new Map([[1, reply], [2, secondReply]]);
      f.copied = [];
      Object.defineProperty(navigator, "clipboard", { configurable: true,
        value: { writeText: async value => { f.copied.push(value); } } });
      document.documentElement.dataset.theme = theme;
      f.paint();
    }, { contactName, secondName, contactAddress, reply, secondReply, theme });
    const conversation = page.getByRole("region", { name: "Zcash chat with " + contactName });
    await conversation.getByRole("heading", { name: "Start with a message" }).waitFor();
    const disclosure = conversation.locator(".messages-conversation-details");
    const address = conversation.getByText(reply, { exact: true });
    const title = conversation.getByRole("heading", { name: "Your address for " + contactName });
    const showAddress = conversation.getByRole("button", { name: "Show reply address", exact: true });
    assert.ok(!await address.isVisible(), "The reply address starts in a closed disclosure");
    await capture("first-conversation", width);
    if (baseline) {
      assert.equal(await showAddress.count(), 0, "The empty conversation has no direct route to the reply address");
      await disclosure.getByText("Conversation details", { exact: true }).click();
      await title.scrollIntoViewIfNeeded();
      await capture("reply-address", width);
      continue;
    }

    const staleAction = await showAddress.elementHandle();
    await showAddress.focus();
    await page.keyboard.press("Enter");
    assert.ok(await title.evaluate(node => node === document.activeElement), "Opening the address focuses its own heading");
    assert.ok(await address.isVisible(), "The existing full reply address is available after disclosure");
    assert.ok(await title.evaluate(node => {
      const heading = node.getBoundingClientRect(), details = node.closest("details").getBoundingClientRect();
      return heading.top >= details.top && heading.bottom <= details.bottom && heading.bottom <= innerHeight;
    }), "The focused address heading is within its disclosure and viewport");
    await page.evaluate(() => globalThis.__messagingFixture.paint());
    assert.ok(await title.evaluate(node => node === document.activeElement), "A redraw in this contact retains reply-address focus");
    const copy = conversation.getByRole("button", { name: "Copy reply address", exact: true });
    assert.ok(await copy.evaluate(node => {
      const button = node.getBoundingClientRect(), details = node.closest("details").getBoundingClientRect();
      return button.top >= details.top && button.bottom <= details.bottom && button.bottom <= innerHeight;
    }), "Copy is reachable without scrolling the disclosure");
    const qr = disclosure.locator(".qr-toggle");
    assert.ok(!await qr.evaluate(node => node.open), "Opening the reply address leaves the QR closed");
    assert.equal(await page.evaluate(() => globalThis.__messagingFixture.copied.length), 0, "Opening the address does not copy it");
    await capture("reply-address", width);
    await copy.click();
    assert.deepEqual(await page.evaluate(() => globalThis.__messagingFixture.copied), [reply], "Explicit copy uses the reply address, not the recipient destination");

    await page.evaluate(() => {
      const f = globalThis.__messagingFixture;
      f.state.contact = 2;
      f.paint();
    });
    await staleAction.evaluate(button => button.click());
    assert.ok(!await page.getByText(secondReply, { exact: true }).isVisible(), "A different contact never inherits the open reply disclosure");
    await page.getByRole("button", { name: "Show reply address", exact: true }).click();
    assert.ok(await page.getByRole("heading", { name: "Your address for " + secondName }).isVisible(), "The second contact exposes its own reply address only on request");
    assert.ok(await page.getByText(secondReply, { exact: true }).isVisible());

    const oldAccountAction = await page.getByRole("button", { name: "Show reply address", exact: true }).elementHandle();
    await page.evaluate(replacementReply => {
      const f = globalThis.__messagingFixture;
      f.account.setPersonal({ ...f.account.personal, snapKey: "b".repeat(43) });
      f.account.setAcct({ ...f.account.acct, addrs: new Map([[2, replacementReply]]) });
      f.paint();
    }, replacementReply);
    await oldAccountAction.evaluate(button => button.click());
    assert.ok(!await page.getByText(replacementReply, { exact: true }).isVisible(), "A replacement account stays closed even when the contact index is reused");
    await page.getByRole("button", { name: "Show reply address", exact: true }).click();
    assert.ok(await page.getByText(replacementReply, { exact: true }).isVisible(), "The replacement account reveals its own reply address");
    assert.equal(await page.getByText(secondReply, { exact: true }).count(), 0, "The earlier account's reply address is absent");
    await page.evaluate(() => {
      const f = globalThis.__messagingFixture;
      f.account.setAcct(null);
      f.paint();
    });
    assert.equal(await page.getByRole("button", { name: "Show reply address", exact: true }).count(), 0, "An unready account never offers a reply address");
  }
  assert.deepEqual(errors, []);
  console.log(baseline ? "Captured the original empty on-chain conversation at desktop and mobile widths."
    : "Verified deliberate reply-address disclosure, focus, exact copy and contact/account isolation at desktop and mobile widths.");
} finally {
  await browser.close();
}
