// Keyboard closure paths through the actual Connected sites renderer with synthetic website requests.
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { browserOutput, launchTestBrowser } from "../../solspike/harness/browser-test.mjs";
import { overviewFixture, settleOverview } from "../../solspike/harness/overview-redesign-fixture.mjs";
import { seedConnectedWallet, websiteTransferVector } from "./connected-wallet-fixture.mjs";

process.chdir(fileURLToPath(new URL("../../", import.meta.url)));
const baseline = process.env.ZIGS_WEBSITE_REQUEST_CLOSE_BASELINE === "1";
const output = browserOutput(baseline ? "website-request-close-before" : "website-request-close-after");
const origin = "https://shop.example.invalid";
const wire = await websiteTransferVector();
const browser = await launchTestBrowser();
const requestFocused = ["reject", "dismiss", "cancel-before-review", "cancel-pending", "expiry"];
const scenarios = [...requestFocused, "cancel-unrelated-focus", "cancel-before-draw-focus-change", "expire-off-tab", "checked-terminal"];

async function mount(context, page, theme) {
  await overviewFixture(context, page, { messaging: true });
  await seedConnectedWallet(page, { memoryStore: true });
  await page.evaluate(({ origin, theme }) => {
    const send = message => window.postMessage({ target: "zigs-wallet-v1", ...message }, location.origin);
    const fixture = globalThis.websiteCloseCheck = { replies: [], send,
      ask(id, method, params, windowMs = 120_000) {
        send({ type: "request", id, method, params, origin, expiresAt: Date.now() + windowMs });
      },
      payment(id, signedWire, windowMs) {
        const account = fixture.replies.find(reply => reply.id === "synthetic-close-connect").result.accounts[0].address;
        fixture.ask(id, "signAndSendTransaction", { transaction: signedWire, chain: "solana:mainnet", account }, windowMs);
      },
    };
    window.addEventListener("message", event => {
      if (event.source === window && event.origin === location.origin && event.data?.target === "zigs-content-v1") fixture.replies.push(event.data);
    });
    document.documentElement.dataset.theme = theme;
    send({ type: "connector-ready" });
    fixture.ask("synthetic-close-connect", "connect", {});
  }, { origin, theme });
  // The pending permissions read can replace the disabled button on the first draw.
  await page.getByRole("button", {
    name: "Connect selected wallet", exact: true, disabled: false,
  }).click();
  await page.waitForFunction(() => globalThis.websiteCloseCheck.replies.some(reply => reply.id === "synthetic-close-connect" && reply.result));
}

async function verifyDismiss(page, action, width) {
  await settleOverview(page);
  const state = await action.evaluate(node => {
    const { left, top, width, height } = node.getBoundingClientRect();
    const target = document.elementFromPoint(left + width / 2, top + height / 2);
    return { focused: node === document.activeElement, visible: node.contains(target),
      scroll: window.scrollY, top, height };
  });
  const detail = JSON.stringify({ width, ...state });
  assert.ok(state.focused && state.visible, "Dismiss must be focused and reachable " + detail);
  if (width < 761) {
    assert.ok(state.scroll > 300, "the user reached Dismiss below the initial viewport " + detail);
  }
}

async function closeRequest(page, id, scenario) {
  if (scenario === "reject" || scenario === "dismiss") await page.keyboard.press("Enter");
  else if (scenario === "expiry" || scenario === "expire-off-tab") await page.clock.fastForward(16_000);
  else if (scenario === "checked-terminal") {
    await page.evaluate(() => globalThis.connectedWalletFixture.setOutcome(
      `synthetic-site-proposal-${globalThis.connectedWalletFixture.proposed.length}`, "sent", { outcome: "confirmed" }));
    await page.clock.fastForward(1600);
  } else await page.evaluate(({ id, scenario }) => {
    if (scenario === "cancel-before-draw-focus-change") {
      // The app's message handler queues a redraw. The user moves focus before that draw commits.
      const leaveRequest = event => {
        if (event.source !== window || event.origin !== location.origin || event.data?.target !== "zigs-wallet-v1"
          || event.data.type !== "cancel" || event.data.id !== id) return;
        window.removeEventListener("message", leaveRequest);
        const access = document.querySelector("#panel-connected-sites .site-account button");
        access.focus();
      };
      window.addEventListener("message", leaveRequest);
    }
    globalThis.websiteCloseCheck.send({ type: "cancel", id });
  }, { id, scenario });
}

try {
  for (const [width, height, theme] of [[1440, 1000, "dark"], [390, 844, "light"], [320, 667, "light"]]) {
    const context = await browser.newContext({ viewport: { width, height }, reducedMotion: "reduce", serviceWorkers: "block" });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", error => errors.push(error.name));
    page.setDefaultTimeout(6000);
    await page.clock.install();
    await mount(context, page, theme);
    const request = page.getByRole("region", { name: "Website request" });
    const grant = page.getByRole("button", { name: `Disconnect ${origin}`, exact: true });
    const heading = page.getByRole("heading", { name: "Connected sites", exact: true });
    const approvalsPanel = page.locator("#panel-approvals");
    const noRequest = page.getByText("No website request is waiting.", { exact: true });
    for (const scenario of scenarios) {
      const id = `synthetic-${scenario}`;
      const expires = scenario === "expiry" || scenario === "expire-off-tab";
      const pending = ["dismiss", "cancel-pending", "expiry", "expire-off-tab", "checked-terminal"].includes(scenario);
      await page.evaluate(({ id, wire, expires }) => globalThis.websiteCloseCheck.payment(id, wire, expires ? 12_000 : 120_000), { id, wire, expires });
      const approvals = request.getByRole("button", { name: "Request device approvals", exact: true });
      await approvals.waitFor();
      if (pending) await approvals.click();
      const action = request.getByRole("button", { name: pending ? "Dismiss website request" : "Reject", exact: true });
      await action.waitFor();
      if (scenario === "cancel-unrelated-focus") await grant.focus();
      else if (scenario === "expire-off-tab") {
        await request.getByRole("button", { name: "Open Approvals", exact: true }).press("Enter");
        await approvalsPanel.waitFor();
        assert.equal(await approvalsPanel.evaluate(node => node === document.activeElement), true);
      } else {
        await action.focus();
        if (scenario === "dismiss") {
          await verifyDismiss(page, action, width);
          if (!baseline) {
            // A connector refresh can replace the pending view before Enter.
            const previous = await action.elementHandle();
            await page.evaluate(() => globalThis.websiteCloseCheck.send({ type: "connector-confirmed" }));
            await page.waitForFunction(button => !button.isConnected, previous);
            await previous.dispose();
            await verifyDismiss(page, action, width);
          }
        }
      }
      await closeRequest(page, id, scenario);
      await request.waitFor({ state: "detached" });
      if (scenario === "expire-off-tab") await page.waitForFunction(id => globalThis.websiteCloseCheck.replies.some(reply => reply.id === id), id);
      else await noRequest.waitFor();
      await settleOverview(page);

      if (requestFocused.includes(scenario)) {
        if (baseline) assert.equal(await page.evaluate(() => document.activeElement === document.body), true, scenario);
        else {
          assert.equal(await heading.evaluate(node => node === document.activeElement), true, scenario);
          assert.equal(await heading.evaluate(node => {
            const { top, bottom } = node.getBoundingClientRect();
            return top >= 0 && bottom <= innerHeight;
          }), true, "the restored heading is visible after a scrolled dismissal");
        }
      } else if (scenario === "expire-off-tab") {
        assert.equal(await approvalsPanel.evaluate(node => node === document.activeElement), true);
        assert.equal(await heading.count(), 0, "expiry does not reopen Connected sites");
      } else if (scenario === "checked-terminal") {
        const result = page.getByRole("heading", { name: "Website payment submitted", exact: true });
        assert.equal(await result.evaluate(node => node === document.activeElement), true, "checked completion retains its dedicated focus target");
      } else assert.equal(await grant.evaluate(node => node === document.activeElement), true);

      if (scenario.startsWith("cancel")) {
        const copy = pending ? "The website closed its request. The payment proposal remains in Approvals and Activity." : "The website request closed.";
        await page.getByText(copy, { exact: true }).waitFor();
        assert.equal(await page.evaluate(id => globalThis.websiteCloseCheck.replies.filter(reply => reply.id === id).length, id), 0);
      } else {
        await page.waitForFunction(id => globalThis.websiteCloseCheck.replies.some(reply => reply.id === id), id);
        const reason = expires ? "The request ended. Its payment proposal may still complete. Check Activity before retrying."
          : pending ? "Website request dismissed. The payment proposal remains active in Zigs." : "The request was rejected.";
        const replies = await page.evaluate(id => globalThis.websiteCloseCheck.replies.filter(reply => reply.id === id)
          .map(({ result, error }) => result ? { signature: result.signature } : { error }), id);
        assert.deepEqual(replies, [scenario === "checked-terminal" ? { signature: "1".repeat(64) }
          : { error: { code: 4001, message: reason } }]);
      }
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
      await page.screenshot({ path: resolve(output, `${scenario}-${width}.png`), fullPage: true, animations: "disabled" });
      if (!baseline && requestFocused.includes(scenario)) {
        assert.equal(await heading.evaluate(node => node === document.activeElement), true);
      }
    }
    assert.deepEqual(await page.evaluate(() => [globalThis.connectedWalletFixture.proposed.length, globalThis.connectedWalletFixture.approvals.length]), [5, 0]);
    assert.deepEqual(errors, []);
    await context.close();
  }
  console.log(baseline ? "Captured website request closure losing focus to the document body."
    : "Verified contextual focus on website request closure and stable background navigation.");
} finally {
  await browser.close();
}
