// Personal and shared formation in independent stores. No payments or broadcasts.
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { writeFileSync } from "node:fs";
import { browserOutput, launchTestBrowser } from "../../solspike/harness/browser-test.mjs";
import { bindCeremony, ceremonyButton as button, ceremonyPage, continueCeremonyReveal,
  createCeremonyWallet, fixedBirthday, readyCeremonyOverview, safeCeremonyCapture } from "../../solspike/harness/ceremony-browser.mjs";

const output = browserOutput("multidevice"), checks = [], errors = [];
const browser = await launchTestBrowser();
const check = (pass, label) => { checks.push({ pass: !!pass, label }); assert.ok(pass, label); };

async function join(devices, invite, seat) {
  const device = await ceremonyPage(browser, errors); devices.push(device);
  const { page } = device, url = new URL(invite);
  if (seat === 2) await page.setViewportSize({ width: 390, height: 844 });
  url.searchParams.set("qaDevice", String(seat));
  await page.goto(url.href); await page.bringToFront(); await bindCeremony(page);
  await page.waitForFunction(() => globalThis.__ceremony.engine.Z && globalThis.__ceremony.app.state.g);
  await fixedBirthday(page);
  const preview = button(page, "Continue to device setup");
  await preview.waitFor();
  check(await page.locator(".setup-invitation-facts").getByText(/^Zcash Testnet(?: · Solana Devnet)?$/).isVisible()
    && await page.locator(".setup-invitation-facts").getByText(/devices (must|can) approve/).isVisible(),
  `device ${seat}: invitation shows the network and approval rule before setup`);
  const action = button(page, "Join as device " + seat);
  check(await action.count() === 0, `device ${seat}: reviewing an invitation does not enroll the device`);
  await preview.click();
  await action.waitFor();
  check(await action.isDisabled(), `device ${seat}: joining requires a protection choice`);
  await button(page, "Skip for now").click(); await button(page, "Back to protection").click();
  check(await action.isDisabled(), `device ${seat}: cancellation grants no joining consent`);
  await page.waitForTimeout(430); await button(page, "Skip for now").click();
  await button(page, "Continue without protection").click();
  await page.locator("#seat-name").fill("QA device " + seat); await action.click();
  await page.waitForFunction((seat) => globalThis.__ceremony.seats.localSeats().includes(seat), seat);
}

async function verifyDevices(devices) {
  for (const { page } of devices) await page.getByRole("heading", {
    name: "Check that your devices match", exact: true,
  }).waitFor({ timeout: 90000 });
  const codes = await Promise.all(devices.map(({ page }) => page.locator(".safety").innerText()));
  check(new Set(codes).size === 1 && codes[0].replace(/\D/g, "").length === 30,
    "all stores show the same full safety number; its value is not logged");
  for (const { page } of devices) {
    check(await button(page, "Codes match").isDisabled(), "full-number acknowledgement is required");
    await page.getByRole("checkbox", {
      name: "I compared all 30 digits on every device.", exact: true,
    }).check();
  }
  for (const { page } of devices) await button(page, "Codes match").click();
  for (const { page } of devices) await page.waitForFunction(() => {
    const { app: { state }, seats, dkg } = globalThis.__ceremony;
    return state.wallet && dkg.seatCheck(seats.localSeats()[0]) === true;
  }, null, { timeout: 90000 });
  const facts = await Promise.all(devices.map(({ page }) => page.evaluate(() => ({
    address: globalThis.__ceremony.app.state.wallet.address,
    seats: globalThis.__ceremony.seats.localSeats(), rule: globalThis.__ceremony.app.state.g.t,
  }))));
  check(new Set(facts.map((f) => f.address)).size === 1, "all devices verify one shared address");
  check(facts.every((f, i) => f.seats.length === 1 && f.seats[0] === i + 1 && f.rule === 2),
    "each independent store holds one distinct share under the original threshold");
}

async function formWallet(n, shared) {
  const devices = [], name = (shared ? "shared-" : "personal-") + n;
  try {
    const first = await ceremonyPage(browser, errors); devices.push(first);
    await createCeremonyWallet(first.page, n, true, { shared });
    const invite = await first.page.evaluate(async () => (await import("/app-links.js"))
      .inviteLink(globalThis.__ceremony.app.state.gid));
    if (!shared) {
      await button(first.page, "Show QR code").click();
      await first.page.getByRole("dialog", { name: "Private setup invitation" }).waitFor();
    }
    await join(devices, invite, 2);
    if (!shared) await first.page.getByRole("dialog", { name: "Private setup invitation" }).waitFor({ state: "detached" });
    if (n === 3) {
      check(await first.page.locator('[data-key="setup-add-assets"]').count() === 0
        && !await first.page.evaluate(() => !!globalThis.__ceremony.app.state.wallet),
      name + ": two enrolled signers cannot complete or receive for a three-signer wallet");
      await join(devices, invite, 3);
    }
    if (n === 2 && !shared) {
      for (const [i, { page }] of devices.entries()) {
        await page.locator(".safety").waitFor();
        await safeCeremonyCapture(page, resolve(output, "verify-device-" + (i + 1) + ".png"));
      }
    }
    await verifyDevices(devices);
    for (let i = 0; i < devices.length; i++) {
      const { page } = devices[i];
      const destination = page.locator(".setup-destination-value");
      const partial = button(page, "Continue with Zcash");
      if (await continueCeremonyReveal(page, destination.or(partial))) {
        check(await page.getByRole("heading", { name: "Your wallet is ready", exact: true }).isVisible(),
          name + ": verified device " + (i + 1) + " continues from its identity reveal to setup completion");
      }
      if (await destination.count()) {
        check(await page.evaluate(() => document.querySelector(".setup-destination-value").textContent
          === globalThis.__ceremony.app.state.wallet.address),
        name + ": completion shows the verified destination on device " + (i + 1));
        if (i === 1) check(await page.getByText(/This device is ready/).isVisible(),
          name + ": the invited device gets a readiness confirmation");
      } else {
        check(await page.getByRole("heading", { name: "Zcash is ready. Solana is still in setup.", exact: true }).isVisible(),
          name + ": device " + (i + 1) + " distinguishes verified Zcash from pending Solana");
        const zcash = page.locator(".setup-preparing .step").filter({ hasText: "Zcash address checks" });
        check(await zcash.getByText("Complete", { exact: true }).isVisible(),
          name + ": Zcash status uses verified address checks");
      }
      await safeCeremonyCapture(page, resolve(output, name + "-device-" + (i + 1) + ".png"));
      await readyCeremonyOverview(page);
    }
    if (n === 3 && shared) {
      await first.page.reload(); await bindCeremony(first.page); await button(first.page, "Unlock").click();
      await first.page.waitForFunction(() => globalThis.__ceremony.keys.passkeyProtected()
        && globalThis.__ceremony.dkg.seatCheck(1) === true);
    }
  } finally {
    for (const device of devices) await device.context.close();
  }
}

async function stopAfterMismatch() {
  const devices = [];
  try {
    const creator = await ceremonyPage(browser, errors); devices.push(creator);
    await createCeremonyWallet(creator.page, 2, true);
    const invite = await creator.page.evaluate(async () => (await import("/app-links.js"))
      .inviteLink(globalThis.__ceremony.app.state.gid));
    await join(devices, invite, 2);
    const { page } = devices[1];
    await page.locator(".safety").waitFor();
    const compare = page.getByRole("checkbox", { name: "I compared all 30 digits on every device.", exact: true });
    await compare.check();
    await button(page, "Codes don’t match").click();
    await button(page, "Keep checking").waitFor();
    check(await button(page, "Codes match").count() === 0, "the stop decision hides the match action");
    await button(page, "Keep checking").click();
    await button(page, "Codes match").waitFor();
    check(await button(page, "Codes match").isDisabled(), "returning to comparison requires a fresh acknowledgment");
    await button(page, "Codes don’t match").click();
    await button(page, "Stop setup").click();
    for (const device of devices) {
      await device.page.locator('[data-key="stop-setup"][role="alert"]').waitFor();
      check(await device.page.locator('.safety, [data-key="setup-add-assets"]').count() === 0,
        "a reported mismatch removes verification and Receive on each device");
    }
    await page.reload(); await bindCeremony(page);
    await page.locator('[data-key="stop-setup"][role="alert"]').waitFor();
    check(await page.evaluate(() => globalThis.__ceremony.app.state.wallet === null),
      "refreshing a stopped wallet cannot create its address");
  } finally {
    for (const device of devices) await device.context.close();
  }
}
try {
  for (const shared of [false, true]) for (const n of [2, 3]) await formWallet(n, shared);
  await stopAfterMismatch();
  check(errors.length === 0, "no runtime errors; protected independent signer reloads and unlocks");
  console.log(`${checks.length} independent-store ceremony checks passed across four wallet arrangements`);
} finally {
  writeFileSync(resolve(output, "report.json"), JSON.stringify({ checks, errors,
    scope: "Real unfunded Testnet ceremonies; local relay only; no financial submissions." }, null, 2));
  await browser.close();
}
