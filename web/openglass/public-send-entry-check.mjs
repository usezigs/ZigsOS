// Real Send entry and public Solana form, with an isolated wallet and no payment writes.
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { browserOutput, launchTestBrowser } from "../../solspike/harness/browser-test.mjs";
import { OVERVIEW_ORIGIN, overviewFixture, settleOverview } from "../../solspike/harness/overview-redesign-fixture.mjs";

process.chdir(fileURLToPath(new URL("../../", import.meta.url)));
const baseline = process.env.ZIGS_PUBLIC_SEND_BASELINE === "1";
const output = browserOutput(baseline ? "public-send-before" : "public-send");
const browser = await launchTestBrowser();
const context = await browser.newContext({ reducedMotion: "reduce" });
const page = await context.newPage();
const errors = [];
page.on("pageerror", error => errors.push(error.message));

async function seed(mode) {
  await overviewFixture(context, page, { messaging: true });
  await context.route(OVERVIEW_ORIGIN + "/test/sol-receive-fixture.mjs", route =>
    route.fulfill({ path: "web/test/sol-receive-fixture.mjs", contentType: "text/javascript" }));
  await page.evaluate(async (mode) => {
    const { state, ui } = await import("/app-state.js");
    const { signPins } = await import("/app-filter.js");
    const { setZ } = await import("/app-engine.js");
    const { setGkeys } = await import("/app-keystore.js");
    const { el, qrBox, receiveAddress } = await import("/app-dom.js");
    const { receiveFixture } = await import("/test/sol-receive-fixture.mjs");
    const sol = await import("/app-sol.js");
    setGkeys({ [state.gid]: "synthetic-draft-key" });
    setZ({ normalizeAddress: address => address, payeeAddress: address => address,
      secretSeal: (_key, _scope, value) => btoa(value), secretOpen: (_key, _scope, value) => atob(value) });
    const { draw, render } = await import("/app-loop.js");
    const pool = mode === "devnet" || mode === "private";
    const c = receiveFixture(el, pool ? mode : "plain");
    Object.assign(c.host, { state, qrBox, receiveAddress, solanaAction: () => ui.solanaAction?.action });
    c.gid = state.gid;
    const count = { proposed: 0 };
    if (mode === "private") {
      state.g.network = "mainnet";
      signPins["confirmednet:" + state.gid] = "mainnet";
      signPins["solmode:" + state.gid] = "mainnet-private";
      ui.privateServed = true;
    }
    if (pool) {
      const { sendComposer } = await import("/sol/compose.js");
      sol.sol.sendComposer = () => sendComposer(c, {});
    } else {
      const { plainView } = await import("/sol/plain/view.js");
      state.g.network = "mainnet";
      state.g.name = "Public payments";
      signPins["confirmednet:" + state.gid] = "mainnet";
      Object.assign(c.balances, { at: Date.now(), sol: 1400000000n, usdc: 32000000n });
      sol.overviewFixturePlain(mode !== "unavailable");
      if (sol.plainSol) {
        const actions = {
          pick(asset) { c.form.asset = asset; render(); },
          propose() { count.proposed++; },
        };
        sol.plainSol.view = () => plainView(c, fn => fn, actions);
      }
    }
    globalThis.publicSendFixture = count;
    document.documentElement.dataset.theme = innerWidth < 761 ? "light" : "dark";
    draw();
  }, mode);
}

const send = page.locator("#panel-send");
const entry = send.getByRole("group", { name: "Asset", exact: true }).getByRole("button", { name: /^SOL(?: or USDC)?$/ });

async function enterSend() {
  await page.locator('[data-key="overview-send"]').click();
  await send.waitFor();
  await entry.click();
  await settleOverview(page);
}

async function capture(name) {
  await settleOverview(page);
  await page.screenshot({ path: resolve(output, name + ".png") });
}

async function checkSelectedAsset(form, asset) {
  const selected = form.getByRole("button", { name: asset, exact: true, pressed: true });
  const contrast = await selected.evaluate(node => {
    const { color, backgroundColor } = getComputedStyle(node);
    const luminance = value => value.match(/[\d.]+/g).slice(0, 3).map(Number)
      .map(channel => channel / 255)
      .map(channel => channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4)
      .reduce((sum, channel, i) => sum + channel * [0.2126, 0.7152, 0.0722][i], 0);
    const a = luminance(color), b = luminance(backgroundColor);
    return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
  });
  assert.ok(contrast >= 4.5, `${asset} selection has readable text (${contrast.toFixed(2)}:1)`);
  assert.ok(await selected.evaluate(node => {
    const other = node.closest('[role="group"]').querySelector('[aria-pressed="false"]');
    const active = getComputedStyle(node), idle = getComputedStyle(other);
    return node.offsetHeight >= 44 && (active.backgroundColor !== idle.backgroundColor
      || parseFloat(active.borderTopWidth) > parseFloat(idle.borderTopWidth));
  }), `${asset} selection has a visible indicator`);
}

try {
  for (const [width, height] of [[1440, 900], [390, 844], [320, 844]]) {
    await page.setViewportSize({ width, height });
    await seed("plain");
    await page.locator('[data-key="overview-send"]').click();
    await send.locator('input[id^="s-amt-"]').first().fill("0.025");
    if (!baseline && width === 1440) {
      const active = await page.evaluate(async () => {
        const { ui } = await import("/app-state.js");
        const [zec, solana] = document.querySelectorAll("#panel-send .send-choice");
        solana.click();
        zec.click();
        return ui.sendAsset;
      });
      assert.equal(active, "zec", "rapid asset choices use the current selection");
      await settleOverview(page);
    }
    await entry.click();
    if (baseline) {
      await send.getByText("This wallet has no available shielded SOL account.", { exact: true }).waitFor();
      await capture(`entry-${width}`);
      continue;
    }
    const open = send.getByRole("button", { name: "Open Solana Send", exact: true });
    await open.waitFor();
    assert.match(await send.innerText(), /Public transfers on Solana Mainnet/);
    assert.equal(await send.evaluate(node => node.scrollWidth <= node.clientWidth + 1), true);
    if (width === 1440) {
      const result = await page.evaluate(async () => {
        const { ui } = await import("/app-state.js");
        const oldLink = document.querySelector('[data-key="public-solana-send"]');
        const zec = document.querySelector('#panel-send .send-choice[aria-pressed="false"]');
        zec.click();
        oldLink.click();
        return [ui.tab, ui.sendAsset];
      });
      assert.deepEqual(result, ["send", "zec"], "an old link cannot interrupt a change back to ZEC");
      await entry.click();
      await open.waitFor();
    }
    await capture(`entry-${width}`);
    await open.press("Enter");
    const panel = page.locator("#panel-solana");
    const form = panel.locator('[data-key="sol-send"]');
    await form.waitFor();
    assert.equal(await form.evaluate(node => node === document.activeElement), true);
    assert.equal(await form.getByRole("heading", { name: "Send", exact: true }).evaluate(node => {
      const bounds = node.getBoundingClientRect();
      const wallet = document.querySelector(".wallet-context-header").getBoundingClientRect();
      return bounds.top >= Math.max(0, wallet.bottom) - 1 && bounds.bottom <= innerHeight + 1;
    }), true, "the focused form starts in view below the wallet identity");
    assert.ok(await form.getByText("Solana Mainnet. The recipient address and amount are public on chain.",
      { exact: true }).isVisible());
    assert.equal(await form.getAttribute("aria-describedby"), "sol-send-public");
    await checkSelectedAsset(form, "SOL");
    await capture(`destination-${width}`);
    await form.getByRole("button", { name: "USDC", exact: true }).click();
    await form.getByRole("textbox", { name: "Amount (USDC)", exact: true }).waitFor();
    await checkSelectedAsset(form, "USDC");
    await page.emulateMedia({ forcedColors: "active" });
    await checkSelectedAsset(form, "USDC");
    assert.equal(await form.getByRole("button", { name: "USDC", exact: true }).evaluate(node =>
      getComputedStyle(node).borderTopWidth), "2px");
    await page.emulateMedia({ forcedColors: "none" });
    assert.deepEqual(await page.evaluate(() => globalThis.publicSendFixture), { proposed: 0 });
    await page.locator(width < 601 ? "#tabbar-send" : "#tab-send").click();
    await send.getByRole("button", { name: "ZEC", exact: true }).click();
    assert.equal(await send.locator('input[id^="s-amt-"]').first().inputValue(), "0.025");
  }
  if (!baseline) {
    await seed("unavailable");
    await enterSend();
    await send.getByText(/Public Solana payments are unavailable/).waitFor();
    assert.equal(await send.getByRole("button", { name: "Open Solana Send" }).count(), 0);
    for (const mode of ["devnet", "private"]) {
      await seed(mode);
      await enterSend();
      await send.locator("#sol-compose-amount").waitFor();
      assert.equal(await send.getByRole("button", { name: "Open Solana Send" }).count(), 0);
    }
  }
  assert.deepEqual(errors, []);
  console.log(baseline ? "Captured public Solana Send entry baseline." :
    "Verified public Solana Send entry, asset contrast, draft retention and unchanged shielded entry.");
} finally {
  await browser.close();
}
