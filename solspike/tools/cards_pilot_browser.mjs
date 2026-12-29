import assert from "node:assert/strict";
import { once } from "node:events";
import { spawn } from "node:child_process";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { browserName, browserOutput, launchTestBrowser } from "../harness/browser-test.mjs";
import { overviewFixture } from "../harness/overview-redesign-fixture.mjs";

process.chdir(fileURLToPath(new URL("../../", import.meta.url)));
const output = browserOutput(`cards-pilot-${browserName}`, process.env.ZIGS_CARDS_OUTPUT);
const serverFile = fileURLToPath(new URL("./cards_fixture_server.mjs", import.meta.url));
const servers = [];
const browser = await launchTestBrowser();

async function workbench(pilot) {
  const args = pilot ? [serverFile, "--pilot"] : [serverFile];
  const server = spawn(process.execPath, args, { env: { ...process.env, ZIGS_CARDS_PORT: "0" },
    stdio: ["ignore", "pipe", "inherit"] });
  servers.push(server);
  const [data] = await Promise.race([once(server.stdout, "data"), once(server, "exit").then(() => {
    throw new Error("The Cards workbench exited before listening.");
  })]);
  const url = data.toString().match(/http:\/\/127\.0\.0\.1:\d+\/[a-z_]+/)?.[0];
  assert.ok(url, "the workbench must expose a loopback URL");
  return new URL(url);
}

function ui(page) {
  const heading = name => page.getByRole("heading", { name, exact: true });
  const button = name => page.getByRole("button", { name, exact: true });
  const term = name => page.locator("dt",
    { hasText: new RegExp(`^${name}$`) }).locator("xpath=following-sibling::dd[1]");
  async function choose(tab) {
    await page.locator('[data-sidebar-nav="overview"]').waitFor({ state: "attached" });
    const direct = page.locator(`[data-tab-bar-nav="${tab}"]`);
    if (await direct.isVisible()) return direct.click();
    const menu = page.locator("#wallet-menu:visible, #tabbar-more:visible");
    if (await menu.isVisible() && await menu.getAttribute("aria-expanded") !== "true") {
      await menu.click();
      await page.locator('.side.menu-open').waitFor();
    }
    await page.locator(`[data-sidebar-nav="${tab}"]`).click();
  }
  return { button, heading, term, choose, enter: () => choose("feature-spend") };
}

async function capture(page, name) {
  await page.evaluate(() => document.fonts.ready);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  await page.screenshot({ path: resolve(output, `${name}.png`), fullPage: true });
}

async function capturePilotBaseline({ width, height, theme }) {
    // The baseline uses the same native sidebar with the local installer absent.
    const baseline = await browser.newContext({ viewport: { width, height }, colorScheme: theme,
      reducedMotion: "reduce" });
    try {
      const prior = await baseline.newPage();
      await overviewFixture(baseline, prior);
      await prior.route("**/api/cards/config", route => route.fulfill({ status: 404 }));
      await ui(prior).enter();
      await prior.locator('[data-key="spend-cards"]').click();
      await ui(prior).heading("Cards are not available yet").waitFor();
      await capture(prior, `default-off-${width}`);
    } finally { await baseline.close(); }
}

async function approveInterrupted({ context, page, address, errors, button, term }) {
      // Hold both approvals before either click so a stale second tab also exercises the lock.
      const peer = await context.newPage();
      peer.setDefaultTimeout(8000);
      peer.on("pageerror", err => errors.push(err.name));
      await peer.goto(address.href);
      await ui(peer).enter();
      const approve = await button("Approve card payment").elementHandle();
      const otherApprove = await ui(peer).button("Approve card payment").elementHandle();
      await Promise.all([approve.evaluate(node => node.click()),
        otherApprove.evaluate(node => node.click())]);
      await page.locator("dt", { hasText: /^Order reference$/ }).waitFor();
      const order = await term("Order reference").innerText();
      await ui(peer).term("Order reference").waitFor();
      assert.equal(await ui(peer).term("Order reference").innerText(), order);
      assert.equal(await ui(peer).button("Approve card payment").count(), 0);
      await peer.close();
      return order;
}

const maskedCard = "•••• •••• •••• 4242";

async function checkSpendEntry(page) {
  await ui(page).heading("Check card eligibility").waitFor();
  assert.equal(await page.locator('[data-sidebar-nav="feature-spend"]').getAttribute(
    "aria-current"), "page");
  assert.equal(await page.locator('[data-key="spend-cards"]').getAttribute(
    "aria-pressed"), "true");
}

async function check(url, { width, height, theme, interrupted }) {
  const context = await browser.newContext({ viewport: { width, height }, reducedMotion: "reduce",
    hasTouch: interrupted });
  const unexpected = [], errors = [];
  await context.route("**/*", route => {
    const request = route.request();
    if (new URL(request.url()).origin === url.origin && request.method() ===
      "GET") return route.continue();
    unexpected.push(request.method());
    return route.abort();
  });
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  page.on("pageerror", err => errors.push(err.name));
  const address = new URL(url);
  address.searchParams.set("theme", theme);
  if (interrupted) address.searchParams.set("scenario", "interrupted");
  const { button, heading, term, choose, enter } = ui(page);
  try {
    await capturePilotBaseline({ width, height, theme });
    await page.goto(address.href);
    assert.equal(await page.locator(".cards-preview").count(), 0,
      "Cards starts from the actual wallet sidebar");
    await enter();
    await checkSpendEntry(page);
    await capture(page, `entry-${width}`);
    await button("Use in the U.S.").click();
    if (interrupted) {
      await button("Restore card account").click();
      await button("Simulate restore").click();
    } else {
      await button("Create card account").click();
      await heading("Verify your backup").waitFor();
      await page.reload();
      await enter();
      await heading("Verify your backup").waitFor();
      await button("Simulate backup check").click();
    }
    await button("Create card").click();
    await button("$50").click();
    await heading("Receive Solana USDC").waitFor();
    assert.equal(await term("Still needed").innerText(), "50 USDC");
    assert.equal(await page.getByText("Example public USDC token account", { exact: true }).count(),
      0);
    assert.equal(await page.getByRole("radio").count(), 0,
      "the pilot offers only the public USDC route");
    await capture(page, `public-usdc-${width}`);
    await button("Simulate USDC deposit").click();
    await heading("Review card payment").waitFor();
    assert.equal(await term("Payment to mock issuer").innerText(), "50 USDC");
    assert.equal(await term("Settlement network").innerText(), "Solana · simulated");
    let order;
    if (interrupted) {
      order = await approveInterrupted({ context, page, address, errors, button, term });
    } else {
      await button("Approve card payment").click();
      await heading("Issuing your card").waitFor();
      order = await term("Order reference").innerText();
    }
    await choose("overview");
    await page.locator(".cards-preview").waitFor({ state: "detached" });
    await page.reload();
    await enter();
    if (interrupted) {
      await heading("Payment outcome unknown").waitFor();
      assert.equal(await term("Order reference").innerText(), order);
      assert.equal(await button("Approve card payment").count(), 0);
      await capture(page, `outcome-unknown-${width}`);
      await button("Check status").click();
    }
    await heading("Issuing your card").waitFor();
    assert.equal(await term("Order reference").innerText(), order);
    assert.equal(await button("Approve card payment").count(), 0);
    await button("Check status").click();
    await heading("Your cards").waitFor();
    assert.equal(await term("Card number").innerText(), maskedCard);
    const saved = await page.evaluate(flag => JSON.parse(localStorage.getItem(
      `zigs-cards-fixture:2:local-pilot${flag ? "-interrupted" : ""}`)), interrupted);
    assert.equal(saved.orders.length, 1);
    assert.equal(saved.orders[0].id, order);
    assert.equal(saved.orders[0].dispatchId, `payment:${order}`);
    assert.equal(saved.orders[0].settlementRef, `settlement:${order}`);
    assert.equal(saved.orders[0].card.id, `card:${order}`);
    assert.equal(saved.orders[0].fundingQuoteId, null);
    assert.ok(!JSON.stringify(saved).includes("4242 4242"));
    await capture(page, `card-masked-${width}`);
    await button("Reveal details").click();
    await button("Simulate verification").click();
    await button("Copy card number").waitFor();
    await choose("overview");
    await page.locator(".cards-preview").waitFor({ state: "detached" });
    await enter();
    await heading("Your cards").waitFor();
    assert.equal(await term("Card number").innerText(), maskedCard);
    assert.deepEqual(unexpected, [], "no external requests or payment POSTs");
    assert.deepEqual(errors, [], "no browser errors");
  } finally { await context.close(); }
}

try {
  const ordinary = await workbench(false);
  assert.equal((await fetch(new URL("/__cards_pilot__", ordinary))).status, 404);
  assert.equal((await fetch(new URL("/__cards_pilot_entry__.mjs", ordinary))).status, 404);
  const pilot = await workbench(true);
  const csp = (await fetch(pilot)).headers.get("content-security-policy");
  assert.ok(csp.includes("connect-src 'none'"));
  assert.equal((await fetch(new URL("/api/cards/pilot/orders", pilot), { method: "POST" })).status,
    405);
  await check(pilot, { width: 1440, height: 900, theme: "dark", interrupted: false });
  await check(pilot, { width: 390, height: 844, theme: "light", interrupted: true });
  console.log(`Cards pilot (${browserName}): default off, real sidebar, simulated public USDC, ` +
    "one order, and recovery passed.");
} finally {
  await browser.close();
  for (const server of servers) if (server.exitCode === null) server.kill();
}
