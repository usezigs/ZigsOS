// Real wallet and receive renderers with synthetic data, no network, keys or asset transfers.
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { browserOutput, launchTestBrowser } from "../../solspike/harness/browser-test.mjs";
import { OVERVIEW_ORIGIN, overviewFixture, settleOverview } from "../../solspike/harness/overview-redesign-fixture.mjs";

process.chdir(fileURLToPath(new URL("../../", import.meta.url)));
const baseline = process.env.ZIGS_PUBLIC_RECEIVE_BASELINE === "1";
const copyBaseline = process.env.ZIGS_PUBLIC_RECEIVE_COPY_BASELINE === "1";
const stoppedBaseline = process.env.ZIGS_PUBLIC_RECEIVE_STOPPED_BASELINE === "1";
const output = browserOutput(baseline ? "public-receive-before" : "public-receive");
const copyOutput = browserOutput(copyBaseline ? "public-receive-copy-before" : "public-receive-copy-after");
const stoppedOutput = browserOutput(stoppedBaseline ? "public-stopped-before" : "public-stopped-after");
const browser = await launchTestBrowser();
const context = await browser.newContext({ reducedMotion: "reduce" });
const page = await context.newPage();
const errors = [];
page.on("pageerror", error => errors.push(error.message));

async function seed(mode = "plain") {
  await overviewFixture(context, page, { messaging: true });
  await context.route(OVERVIEW_ORIGIN + "/test/sol-receive-fixture.mjs", route =>
    route.fulfill({ path: "web/test/sol-receive-fixture.mjs", contentType: "text/javascript" }));
  await page.evaluate(async (mode) => {
    const { state, ui } = await import("/app-state.js");
    const { signPins } = await import("/app-filter.js");
    const { el, qrBox, receiveAddress } = await import("/app-dom.js");
    const { draw } = await import("/app-loop.js");
    const { receiveFixture } = await import("/test/sol-receive-fixture.mjs");
    const sol = await import("/app-sol.js");
    const { plainView } = await import("/sol/plain/view.js");
    state.g.name = "Demo treasury";
    state.g.network = "mainnet";
    state.wallet.address = "u1" + "q".repeat(180);
    signPins["confirmednet:" + state.gid] = "mainnet";
    const c = receiveFixture(el, "plain");
    c.gid = state.gid;
    Object.assign(c.host, { state, qrBox, receiveAddress, solanaAction: () => ui.solanaAction?.action,
      receiveFocusScope: () => ui.tab === "solana" && !ui.menu ? ui.solanaAction : null });
    if (mode === "private") {
      signPins["solmode:" + state.gid] = "mainnet-private";
      ui.privateServed = true;
      sol.sol.receiveInfo = () => ({ address: "01".repeat(99), network: "Solana Mainnet" });
    } else {
      sol.overviewFixturePlain(mode !== "unavailable");
      if (sol.plainSol) {
        sol.plainSol.view = () => plainView(c, fn => fn, {});
        if (mode === "unready") {
          sol.plainSol.setup = () => ({ status: "not started" });
          c.docs.solstart = {};
          c.docs.soldone = {};
        }
        if (mode === "stopped") {
          c.docs.solabort = { 2: { reason: "Synthetic device stopped setup." } };
          c.balances.sol = 1_500_000_000n;
          c.balances.usdc = 12_345_678n;
          ui.tab = "solana";
        }
        ui.solanaAction = { gid: state.gid, action: "send" };
      }
    }
    const fixture = globalThis.publicReceiveFixture = {
      mode: "success", draw, pending: [],
      finishCopy(index, success = false) {
        const [copy] = fixture.pending.splice(index, 1);
        if (success) copy.resolve();
        else copy.reject(new Error("Delayed synthetic clipboard refusal"));
      },
      replaceAddress() {
        for (const done of Object.values(c.docs.soldone)) done.groupKey = "47".repeat(32);
      },
    };
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: {
      async writeText(text) {
        globalThis.copiedAddress = text;
        if (fixture.mode === "reject") throw new Error("Synthetic clipboard refusal");
        if (fixture.mode === "pending") await new Promise((resolve, reject) => fixture.pending.push({ resolve, reject }));
      },
    } });
    document.documentElement.dataset.theme = innerWidth < 761 ? "light" : "dark";
    draw();
  }, mode);
}

const opener = page.locator('[data-key="overview-receive"]');
const modal = page.getByRole("dialog", { name: "Receive", exact: true });
const handoff = modal.getByRole("button", { name: "Open public Solana Receive", exact: true });
const destination = page.locator('[data-key="sol-receive"]');

async function openReceive() {
  await opener.click();
  await modal.waitFor();
}

async function capture(name, directory = output) {
  await settleOverview(page);
  await page.screenshot({ path: resolve(directory, name + ".png") });
}

async function stoppedFunds(width) {
  await seed("stopped");
  const panel = page.locator("#panel-solana");
  if (stoppedBaseline) await panel.getByText("This item has data this app cannot read.", { exact: true }).waitFor();
  else {
    await panel.getByRole("alert").getByText(/Device 2 stopped/).waitFor();
    await panel.getByText("Funds sent to this address stay there.", { exact: true }).waitFor();
    const expected = await page.evaluate(async () => (await import("/sol/docs.js")).base58("36".repeat(32)));
    assert.equal(await panel.locator('[data-sol="address"]').textContent(), expected);
    assert.equal(await panel.locator('[data-sol="balance-sol"]').textContent(), "1.5 SOL");
    assert.equal(await panel.locator('[data-sol="balance-usdc"]').textContent(), "12.345678 USDC");
    assert.equal(await panel.locator('[data-sol="copy-address"],[data-sol="receive-qr"],[data-sol="send-form"],[data-sol="explorer"]').count(), 0);
  }
  await capture(`stopped-${width}`, stoppedOutput);
  if (!stoppedBaseline) await page.screenshot({ path: resolve(stoppedOutput, `stopped-full-${width}.png`), fullPage: true });
}

async function checkCopyRefusal(width) {
  const copy = destination.getByRole("button", { name: "Copy the Solana address", exact: true });
  const address = await destination.locator('[data-sol="address"]').textContent();
  const field = destination.getByRole("textbox", { name: "Solana Mainnet address", exact: true });
  const selected = () => field.evaluate(node => [node === document.activeElement, node.selectionStart, node.selectionEnd]);
  await page.evaluate(() => { publicReceiveFixture.mode = "reject"; });
  await copy.focus();
  await page.keyboard.press("Enter");
  await destination.getByRole("button", { name: "Select and copy the Solana address", exact: true }).waitFor();
  if (copyBaseline) {
    assert.equal(await field.count(), 0);
    assert.equal(await page.evaluate(() => getSelection()?.toString()), "");
  } else {
    assert.equal(await field.inputValue(), address);
    assert.equal(await field.evaluate(node => node.readOnly), true);
    assert.equal(await field.evaluate(node => node.scrollWidth <= node.clientWidth + 1), true);
    assert.deepEqual(await selected(), [true, 0, address.length]);
  }
  await capture(`copy-denied-${width}`, copyOutput);
  if (copyBaseline) return;

  await page.evaluate(() => { publicReceiveFixture.mode = "pending"; publicReceiveFixture.draw(); });
  await copy.focus();
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => publicReceiveFixture.pending.length === 1);
  await page.evaluate(() => { publicReceiveFixture.draw(); publicReceiveFixture.finishCopy(0); });
  assert.deepEqual(await selected(), [true, 0, address.length], "selection targets the current node after a background redraw");
  await destination.getByRole("button", { name: "Select and copy the Solana address", exact: true }).waitFor();
  assert.equal(await destination.locator('[data-sol="copy-address-status"]').textContent(),
    "Copy failed. Select the text and copy it.");
  await page.evaluate(() => publicReceiveFixture.draw());

  const sendTools = page.locator(".sol-payment-tools > summary");
  await copy.focus();
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => publicReceiveFixture.pending.length === 1);
  await sendTools.focus();
  await page.evaluate(() => publicReceiveFixture.finishCopy(0));
  assert.equal(await sendTools.evaluate(node => node === document.activeElement), true,
    "a delayed clipboard refusal preserves focus after the user moves on");
  await page.evaluate(() => publicReceiveFixture.draw());

  await copy.focus();
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => publicReceiveFixture.pending.length === 1);
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => publicReceiveFixture.pending.length === 2);
  await page.evaluate(() => publicReceiveFixture.finishCopy(1, true));
  const copied = destination.getByRole("button", { name: "Copied", exact: true });
  await copied.waitFor();
  await page.evaluate(() => publicReceiveFixture.finishCopy(0));
  assert.equal(await copied.evaluate(node => node === document.activeElement), true,
    "an older refusal cannot supersede a newer successful copy");
  await page.evaluate(() => publicReceiveFixture.draw());

  await copy.focus();
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => publicReceiveFixture.pending.length === 1);
  await page.evaluate(() => { publicReceiveFixture.replaceAddress(); publicReceiveFixture.finishCopy(0); });
  assert.equal((await selected())[0], false, "a refusal cannot select a destination that no longer matches the checked address");
  await page.evaluate(() => publicReceiveFixture.draw());
  assert.notEqual(await field.inputValue(), address);
}

async function walletChange(width) {
  await page.evaluate(async () => {
    const { state } = await import("/app-state.js");
    const { setDb } = await import("/app-groups.js");
    const { setGkeys } = await import("/app-keystore.js");
    const second = state.groups[1];
    const mock = { onSnapshot: () => () => {} };
    setDb({ doc: () => mock, collection: () => mock });
    setGkeys({ [second.id]: "synthetic-fixture-tag" });
    globalThis.secondReceiveWallet = { ...second, name: "Demo reserve", network: "mainnet" };
    location.hash = "#" + second.id;
  });
  await page.waitForFunction(async () => (await import("/app-state.js")).state.gid === secondReceiveWallet.id);
  await page.evaluate(async () => {
    const { state } = await import("/app-state.js");
    const { signPins } = await import("/app-filter.js");
    state.g = secondReceiveWallet;
    state.wallet = { birthday: 4500000, address: "u1" + "x".repeat(180) };
    signPins["version:" + state.gid] = "3";
    signPins["confirmednet:" + state.gid] = "mainnet";
    (await import("/app-loop.js")).draw();
  });
  await opener.waitFor();
  if (baseline) {
    await modal.getByText("Demo reserve", { exact: true }).waitFor();
    assert.equal(await modal.locator("#receive-code-zec").isVisible(), true);
    await capture(`wallet-switch-${width}`);
    return;
  }
  assert.equal(await modal.count(), 0, "changing wallet dismisses the old Receive modal");
  await capture(`wallet-switch-${width}`);
  await openReceive();
  assert.equal(await modal.getByText("Demo reserve", { exact: true }).isVisible(), true);
  assert.equal(await modal.locator("#receive-code-zec").isVisible(), false, "the QR starts closed in the new wallet");
}

try {
  for (const [width, height] of [[1440, 900], [390, 844], [320, 700]]) {
    await page.setViewportSize({ width, height });
    if (!baseline && !copyBaseline) await stoppedFunds(width);
    if (stoppedBaseline) continue;
    await seed();
    await openReceive();
    if (copyBaseline) {
      await handoff.click();
      await destination.waitFor();
      await checkCopyRefusal(width);
      continue;
    }
    if (baseline) {
      await modal.getByText("No verified shielded SOL address is available for this wallet.",
        { exact: true }).waitFor();
      await capture(`entry-${width}`);
    } else {
      await handoff.waitFor();
      assert.equal(await modal.locator("[data-receive-address=sol]").count(), 0);
      assert.equal(await modal.getByText("Demo treasury", { exact: true }).isVisible(), true);
      assert.equal(await modal.evaluate(node => node.scrollWidth <= node.clientWidth + 1), true);
      await capture(`entry-${width}`);
      await page.keyboard.press("Escape");
      await modal.waitFor({ state: "detached" });
      assert.equal(await opener.evaluate(node => node === document.activeElement), true);
      await openReceive();
      await handoff.press("Enter");
      await destination.waitFor();
      assert.equal(await modal.count(), 0);
      assert.equal(await destination.evaluate(node => node === document.activeElement), true);
      assert.equal(await page.locator(".sol-payment-tools").evaluate(node => node.open), false);
      assert.equal(await destination.getByRole("heading").evaluate(node => {
        const bounds = node.getBoundingClientRect();
        const header = document.querySelector(".wallet-context-header").getBoundingClientRect();
        return bounds.top >= Math.max(0, header.bottom) - 1 && bounds.bottom <= innerHeight + 1;
      }), true, "the checked receive address starts in view below the wallet identity");
      assert.equal(await destination.getByText("Solana Mainnet", { exact: true }).isVisible(), true);
      assert.match(await destination.innerText(), /Only SOL and USDC.*Public on chain/s);
      await capture(`destination-${width}`);
      const address = await destination.locator('[data-sol="address"]').textContent();
      await destination.getByRole("button", { name: "Copy the Solana address", exact: true }).click();
      assert.equal(await page.evaluate(() => copiedAddress), address, "the existing control copies the checked address");
      await checkCopyRefusal(width);
      if (width < 761) await page.getByRole("button", { name: "Menu", exact: true }).click();
      await page.locator("#tab-overview").click();
      await openReceive();
      assert.equal(await modal.getByText("Demo treasury", { exact: true }).isVisible(), true);
    }
    await modal.getByRole("button", { name: "Show ZEC QR code", exact: true }).click();
    await modal.locator("#receive-code-zec").waitFor();
    await walletChange(width);
  }
  if (!baseline && !copyBaseline && !stoppedBaseline) {
    await seed("private");
    await openReceive();
    assert.equal(await modal.locator("[data-receive-address=sol]").textContent(), "01".repeat(99));
    assert.equal(await handoff.count(), 0, "private addresses stay in the modal");
    await seed("unavailable");
    await openReceive();
    await modal.getByText("Public Solana receiving is unavailable on this server.", { exact: true }).waitFor();
    assert.equal(await handoff.count(), 0);
    await seed("unready");
    await openReceive();
    await modal.getByRole("button", { name: "Open Solana", exact: true }).press("Enter");
    const panel = page.locator("#panel-solana");
    await panel.waitFor();
    assert.equal(await destination.count(), 0);
    assert.equal(await panel.evaluate(node => node === document.activeElement), true);
    await seed();
    await openReceive();
    const result = await page.evaluate(async () => {
      const { state, ui } = await import("/app-state.js");
      const link = document.querySelector('[data-key="public-solana-receive"]');
      state.g.movedTo = state.groups[1].id;
      link.click();
      const whileMoved = [ui.tab, ui.receive];
      state.g.movedTo = null;
      document.querySelector(".receive-dialog .icon-btn").click();
      link.click();
      return { whileMoved, afterClose: [ui.tab, ui.receive] };
    });
    assert.deepEqual(result, { whileMoved: ["overview", true], afterClose: ["overview", false] });
    await modal.waitFor({ state: "detached" });
    await page.evaluate(async () => {
      const { state, ui } = await import("/app-state.js");
      state.g.movedTo = state.groups[1].id;
      ui.receive = true;
      (await import("/app-loop.js")).draw();
    });
    assert.equal(await modal.locator("[data-receive-address]").count(), 0);
    assert.equal(await handoff.count(), 0);
  }
  assert.deepEqual(errors, []);
  console.log(stoppedBaseline ? "Captured the unreadable stopped public Solana view."
    : copyBaseline ? "Captured public Receive before selectable clipboard fallback."
    : baseline ? "Captured public Receive and wallet switch baseline."
      : "Verified public Receive navigation, scoped clipboard feedback, private and moved states, QR and focus return.");
} finally {
  await browser.close();
}
