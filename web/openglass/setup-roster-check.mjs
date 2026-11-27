// Real setup presentation with synthetic device records and a read-only relay.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { browserOutput, launchTestBrowser } from "../../solspike/harness/browser-test.mjs";
import { OVERVIEW_ORIGIN, overviewFixture, settleOverview } from "../../solspike/harness/overview-redesign-fixture.mjs";

process.chdir(fileURLToPath(new URL("../../", import.meta.url)));
const baseline = process.env.ZIGS_SETUP_ROSTER_BASELINE === "1";
const output = browserOutput(baseline ? "journey-baseline" : "join-roster-after");
const browser = await launchTestBrowser();
const groupsSource = await readFile("web/app-groups.js", "utf8");
const initialRelay = "canWrite = null, dbReady = false";
assert.ok(groupsSource.includes(initialRelay));
const readOnlyGroups = groupsSource.replace(initialRelay, "canWrite = false, dbReady = true");

async function show(page, fixture) {
  await page.evaluate(async ({ theme, roster, loaded, settled, creator, retry, version = 3, deviceCount = 3 }) => {
    const { state, ui } = await import("/app-state.js");
    const { setZ } = await import("/app-engine.js");
    const { setSecrets } = await import("/app-keystore.js");
    const { setDb } = await import("/app-groups.js");
    const { signPins } = await import("/app-filter.js");
    const { onLink } = await import("/app-setup.js");
    const { draw } = await import("/app-loop.js");
    const pin = "version:" + state.gid;
    if (version === 3) signPins[pin] = "3"; else delete signPins[pin];
    const seats = roster > 0 ? { 1: { uid: "synthetic-device-1", name: "Example owner device" } } : {};
    if (roster > 1) seats[2] = { uid: "synthetic-device-2", name: "Example second device" };
    if (roster > 2) seats[3] = { uid: "synthetic-device-3", name: "Example reserve device" };
    setSecrets(creator ? { [state.gid + ":1"]: { uid: "synthetic-device-1" } } : {});
    setZ({});
    setDb({});
    state.g.version = version;
    state.g.n = deviceCount;
    state.g.name = "Example shared wallet";
    Object.assign(state, { wallet: null, seats, seatsLoaded: loaded, seatsSettled: settled, pending: false });
    ui.tab = "overview";
    document.documentElement.dataset.theme = theme;
    onLink(retry ? { state: "retrying", code: 0, retryAt: Date.now() + 5000 } : { state: "open" });
    draw();
  }, fixture);
  await settleOverview(page);
}

async function capture(page, name, width) {
  await page.screenshot({ path: resolve(output, `${name}-${width}.png`),
    fullPage: true, animations: "disabled" });
}

try {
  for (const [width, height, theme] of [[1440, 900, "dark"], [390, 844, "light"]]) {
    const context = await browser.newContext({ viewport: { width, height }, reducedMotion: "reduce" });
    const page = await context.newPage();
    page.setDefaultTimeout(6500);
    const errors = [];
    page.on("pageerror", error => errors.push(error.name));
    await page.route(OVERVIEW_ORIGIN + "/app-groups.js", route => route.fulfill({
      body: readOnlyGroups, contentType: "application/javascript",
    }));
    await overviewFixture(context, page, { messaging: true });
    const join = seat => page.getByRole("button", { name: "Join as device " + seat, exact: true });
    const joinActions = page.getByRole("button", { name: /^Join as device / });
    const reviewInvitation = page.getByRole("button", { name: "Continue to device setup", exact: true });
    const invite = page.getByRole("heading", { name: "Send this link to your other device", exact: true });
    const demo = page.getByText("Trying Zigs alone? Play the other devices in this browser", { exact: true });
    const demoDetails = page.locator("details.testing");
    const play = seat => demoDetails.getByRole("button", { name: "Play device " + seat, exact: true });
    const progress = page.getByRole("complementary", { name: "Setup device progress" });
    const actionCard = page.locator(".setup-connect");
    const notice = progress.getByText("Reading device records…", { exact: true });
    const waiting = actionCard.getByText(/Join and invitation options appear after/);
    const gid = await page.evaluate(async () => (await import("/app-state.js")).state.gid);
    const set = (roster, facts = {}) => show(page, { theme, roster, loaded: true, settled: true, ...facts });

    await set(0, { loaded: false, settled: false });
    assert.ok(await notice.isVisible());
    assert.equal(await join(1).isVisible(), baseline, "The first unread frame cannot offer a guessed device");
    assert.equal(await waiting.isVisible(), !baseline);
    await capture(page, "join-roster-unread", width);

    await set(1, { settled: false });
    assert.ok(await notice.isVisible());
    assert.equal(await join(2).isVisible(), baseline, "A signed roster still being checked cannot offer a guessed device");
    if (!baseline) assert.equal(await progress.locator(".active-device").count(), 0);
    await capture(page, "join-roster-checking", width);

    await set(0, { loaded: false, settled: false, retry: true });
    assert.ok(await page.getByText(/The group server does not answer/).isVisible());
    assert.ok(await notice.isVisible());
    assert.equal(await joinActions.count(), baseline ? 1 : 0);
    await capture(page, "join-roster-retrying", width);
    if (!baseline) {
      await page.evaluate(async () => {
        const { state } = await import("/app-state.js");
        const { onLink } = await import("/app-setup.js");
        onLink({ state: "retrying", code: 0, retryAt: Date.now() + 5000,
          groups: { [state.gid]: { open: false, loaded: false, retryAt: Date.now() + 5000 } } });
      });
      await page.locator(".setup-connection-status").filter({ hasText: "Reconnecting to this wallet" }).waitFor();
      assert.equal(await joinActions.count(), 0, "Reconnect does not expose an unchecked place");
    }

    await set(1);
    if (!baseline) {
      assert.ok(await reviewInvitation.isVisible());
      assert.equal(await joinActions.count(), 0, "The preview exposes no enrollment action");
      const facts = page.locator(".setup-invitation-facts");
      assert.ok(await facts.getByText("Zcash Testnet", { exact: true }).isVisible());
      assert.ok(await facts.getByText("Any 2 of 3 devices can approve", { exact: true }).isVisible());
      await capture(page, "join-invitation-preview", width);
      await reviewInvitation.press("Enter");
      await join(2).waitFor();
      const joinContext = page.locator(".setup-join-context");
      assert.ok(await joinContext.getByText("Example shared wallet", { exact: true }).isVisible());
      assert.ok(await joinContext.getByText("Zcash Testnet", { exact: true }).isVisible());
      assert.ok(await joinContext.getByText("Any 2 of 3 devices can approve", { exact: true }).isVisible());
    }
    assert.ok(await join(2).isVisible());
    assert.ok(await join(2).isDisabled(), "A known device's existing read-only restriction remains in force");
    assert.match(await page.locator("#why-take").textContent(), /read-only/);
    assert.equal(await join(1).count(), 0);
    assert.equal(await notice.count(), 0);
    await capture(page, "join-roster-checked", width);
    const label = page.locator("#seat-name");
    await label.fill("Example joining device");
    await set(2);
    assert.ok(await join(3).isDisabled());
    assert.equal(await join(2).count(), 0);
    assert.equal(await label.inputValue(), "Example joining device");
    assert.equal(await label.evaluate(node => node === document.activeElement), true);
    assert.equal(await page.evaluate(async () => (await import("/app-state.js")).state.gid), gid);

    if (!baseline) {
      await set(2, { deviceCount: 2 });
      assert.ok(await page.getByText(/open this wallet in the browser where a device already joined/).isVisible());
      const fileHelp = await page.locator("#setup-existing-device-recovery").innerText();
      assert.match(fileHelp, /choose its saved recovery file/);
      assert.match(fileHelp, /Encrypted files ask for their passphrase.*unencrypted file can start restoring/);
      assert.equal(await joinActions.count(), 0);
      assert.equal(await page.getByRole("button", { name: "Open Overview", exact: true }).count(), 0);
      const recovery = page.getByRole("button", { name: "Recover access", exact: true });
      const [chooser] = await Promise.all([page.waitForEvent("filechooser"), recovery.click()]);
      assert.equal(chooser.isMultiple(), false);
      await capture(page, "use-existing-device", width);
    }

    await set(1, { creator: true, settled: false });
    assert.ok(await notice.isVisible());
    assert.equal(await invite.isVisible(), baseline);
    assert.ok(await demo.isVisible(), "The demo disclosure is available to an existing local participant");
    await capture(page, "invite-roster-checking", width);

    await set(1, { creator: true });
    assert.ok(await invite.isVisible());
    assert.ok(await demo.isVisible());
    assert.ok(await actionCard.getByText("2 devices to join", { exact: true }).isVisible());
    await capture(page, "invite-roster-checked", width);
    await demo.click();
    assert.ok(await play(2).isVisible());
    await set(1, { creator: true, settled: false });
    assert.equal(await demoDetails.getAttribute("open"), "", "An in-progress signed read keeps the disclosure open");
    assert.equal(await play(2).isVisible(), baseline, "Play never offers an unchecked slot");
    assert.equal(await play(3).isVisible(), baseline, "A previously open slot is also withheld while checking");
    if (!baseline) assert.ok(await demoDetails.getByText(/Play options appear after/).isVisible());
    await capture(page, "demo-roster-checking", width);
    await set(2, { creator: true });
    assert.ok(await actionCard.getByText("1 device to join", { exact: true }).isVisible());
    assert.ok(await play(3).isVisible(), "The next confirmed slot is visible without opening the disclosure again");
    assert.equal(await play(2).count(), 0);

    await set(3);
    await page.getByRole("heading", { name: "Every device slot is taken" }).waitFor();
    const choose = page.waitForEvent("filechooser");
    await page.locator('[data-key="setup-recover-access"]').press("Enter");
    await (await choose).setFiles([]);
    assert.equal(await joinActions.count(), 0);

    await set(1, { version: 2, settled: false });
    assert.ok(await join(2).isDisabled(), "An unsigned roster needs its read, not signature settlement");
    assert.equal(await notice.count(), 0);

    const basicHeader = page.locator("header.wallet-topbar").locator(".wallet-meta");
    const basicProgress = page.locator(".setup .steps");
    await set(0, { version: 1, loaded: false, settled: false });
    assert.equal(await join(1).isVisible(), baseline, "Basic setup cannot guess its first open slot");
    assert.equal(await basicProgress.getByText("0 of 3 devices joined.", { exact: true }).isVisible(), baseline);
    assert.equal(await basicProgress.getByText("Reading device records…", { exact: true }).isVisible(), !baseline);
    assert.equal(await basicHeader.getByText("0 of 3 devices joined", { exact: true }).isVisible(), baseline);
    assert.equal(await basicHeader.getByText("Reading device records…", { exact: true }).isVisible(), !baseline);
    if (!baseline) assert.equal(await page.getByText(/0 of 3 devices joined/).count(), 0);
    await capture(page, "basic-roster-unread", width);
    await set(1, { version: 1, settled: false });
    assert.ok(await join(2).isDisabled());
    assert.ok(await basicProgress.getByText("1 of 3 devices joined.", { exact: true }).isVisible());
    assert.ok(await basicHeader.getByText("1 of 3 devices joined", { exact: true }).isVisible());
    await capture(page, "basic-roster-checked", width);
    assert.deepEqual(errors, []);
    await context.close();
  }
  console.log(baseline ? "Reproduced guessed setup device slots and invitation counts before roster checks."
    : "Verified setup waits for checked records and keeps the demo disclosure open during roster updates.");
} finally {
  await browser.close();
}
