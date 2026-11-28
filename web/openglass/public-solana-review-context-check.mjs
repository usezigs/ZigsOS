// Render the real public Solana device review with synthetic checked rows and no signer or site.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { browserName, browserOutput, launchTestBrowser } from "../../solspike/harness/browser-test.mjs";
import { overviewFixture, OVERVIEW_ORIGIN, settleOverview } from "../../solspike/harness/overview-redesign-fixture.mjs";

process.chdir(fileURLToPath(new URL("../../", import.meta.url)));
const baseline = process.env.ZIGS_SOLANA_REVIEW_BASELINE === "1";
const closeBaseline = process.env.ZIGS_SOLANA_REVIEW_CLOSE_BASELINE === "1";
const output = browserOutput(baseline ? "public-solana-review-before" : "public-solana-review-after");
const closeOutput = browserOutput(closeBaseline ? "public-solana-review-close-before" : "public-solana-review-close-after");
const browser = await launchTestBrowser();
const context = await browser.newContext({ reducedMotion: "reduce" });
const page = await context.newPage();
page.setDefaultTimeout(6000);
const errors = [];
page.on("pageerror", error => errors.push(error.name));

async function mount(theme) {
  await overviewFixture(context, page, { messaging: true });
  await page.evaluate(async theme => {
    const { state, ui } = await import("/app-state.js");
    const { el } = await import("/app-dom.js");
    const { draw, focusAfter, once, render } = await import("/app-loop.js");
    const { signPins } = await import("/app-filter.js");
    const { receiveFixture } = await import("/test/sol-receive-fixture.mjs");
    const { hexOfBytes, sendSolIntent } = await import("/sol/plain/intent.js");
    const { LOOK_TITLE, closeLook, startLook } = await import("/sol/plain/sends.js");
    const { COLLECTIONS } = await import("/sol/docs.js");
    const { SESSIONS } = await import("/sol/plain/sessions.js");
    const { sendList } = await import("/sol/plain/sendview.js");
    const sol = await import("/app-sol.js");
    state.g.name = "Shared treasury";
    state.g.network = "mainnet";
    signPins["confirmednet:" + state.gid] = "mainnet";
    const c = receiveFixture(el, "plain");
    c.gid = state.gid;
    Object.assign(c.host, { state, focusAfter, render,
      localSeats: () => [1], canWriteAs: seat => seat === 1,
      sec: () => ({ sol: { keyPackage: {}, solSeed: "synthetic-only", groupKey: "36".repeat(32) } }) });
    c.docs.solfee[2] = { key: "22".repeat(32), cluster: "mainnet-plain" };
    const recipient = "1".repeat(32);
    const session = { id: "review-context", by: 2, status: "collecting", createdAt: Date.now(),
      intent: hexOfBytes(sendSolIntent(0, "22".repeat(32), "00".repeat(32), 100000000n)),
      message: "aa", feeSig: "00".repeat(64) };
    c.sessions = [session];
    const checked = { rows: [
      { name: "intent", label: "Action", value: "send-sol" },
      { name: "units", label: "Base units", value: "100000000" },
      { name: "symbol", label: "Asset", value: "SOL" },
      { name: "fee", label: "Fee lamports", value: "10000" },
      { name: "rent", label: "Rent lamports", value: "0" },
      { name: "recipient", label: "To", value: recipient },
    ] };
    const fixture = { approvals: 0, reviews: [],
      resolve() {
        Object.assign(c.look, { step: "shown", result: checked });
        focusAfter(LOOK_TITLE, true);
        render();
      },
      delayRead(loaded = false) {
        fixture.useRealRead = true;
        c.loaded = Object.fromEntries(COLLECTIONS.map(name => [name, true]));
        c.loaded[SESSIONS] = loaded;
        c.refresh = () => {};
        c.W.sol_fee_verify = () => false;
      },
      async finishRead() {
        c.loaded[SESSIONS] = true;
        await fixture.read;
        return c.look?.step || null;
      } };
    globalThis.reviewContext = fixture;
    const actions = {
      review(id, seat) {
        fixture.reviews.push({ id, seat });
        if (fixture.useRealRead) {
          fixture.read = once("sol:look", () => startLook(c, () => {
            throw new Error("Unexpected worker call in display test");
          }, id, seat));
          return fixture.read;
        }
        c.look = { id, seat, ss: { ...session }, step: "reading" };
        render();
      },
      approve() { fixture.approvals++; },
      close: () => closeLook(c),
    };
    sol.overviewFixturePlain();
    sol.plainSol.view = () => sendList(c, actions);
    ui.tab = "solana";
    ui.solanaAction = { gid: state.gid, action: "send" };
    document.documentElement.dataset.theme = theme;
    draw();
  }, theme);
}

async function capture(name, width, directory = output) {
  await settleOverview(page);
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
  await page.screenshot({ path: resolve(directory, name + "-" + width + ".png"), fullPage: true, animations: "disabled" });
}

async function checkCloseDuringRead(width) {
  const opener = page.locator('[data-sol="review-review-context"]');
  const reading = page.locator('[data-sol="look-reading"]');
  const close = reading.getByRole("button", { name: "Close", exact: true });
  await page.evaluate(() => globalThis.reviewContext.delayRead());
  await opener.click();
  await reading.waitFor();
  assert.equal(await reading.getByRole("button", { name: /approve/i }).count(), 0);
  if (closeBaseline) assert.equal(await close.count(), 0);
  else {
    await close.waitFor();
    assert.ok((await close.boundingBox())?.height >= 44, "the pending Close has a touch target");
  }
  await capture("reading", width, closeOutput);
  if (closeBaseline) await page.keyboard.press("Escape");
  else await close.click();
  await reading.waitFor({ state: "detached" });
  await opener.waitFor();
  assert.equal(await opener.evaluate(node => node === document.activeElement), true);
  assert.equal(await page.evaluate(() => globalThis.reviewContext.finishRead()), null,
    "the actual review loader discards the result after Close");
  assert.equal(await page.locator('[data-sol^="look-"]').count(), 0);
  assert.equal(await page.evaluate(() => globalThis.reviewContext.approvals), 0);
  await capture("closed", width, closeOutput);

  if (closeBaseline) return;
  await page.evaluate(() => globalThis.reviewContext.delayRead());
  await opener.click();
  await close.focus();
  assert.equal(await page.evaluate(() => globalThis.reviewContext.finishRead()), "stopped");
  const stopped = page.locator('[data-sol="look-stopped"]');
  const finishClose = stopped.getByRole("button", { name: "Close", exact: true });
  await finishClose.waitFor();
  assert.equal(await finishClose.evaluate(node => node === document.activeElement), true,
    "a finished check keeps focus on Close when the user moved there");
  assert.equal(await stopped.getByRole("button", { name: /approve/i }).count(), 0);
  await page.keyboard.press("Enter");
  await opener.waitFor();
  assert.equal(await opener.evaluate(node => node === document.activeElement), true);

  await page.evaluate(() => globalThis.reviewContext.delayRead(true));
  await page.keyboard.press("Enter");
  const heading = stopped.getByRole("heading", { name: "Review", exact: true });
  await heading.waitFor();
  assert.equal(await heading.evaluate(node => node === document.activeElement), true,
    "a refusal that finishes before the first redraw still focuses the review");
}

try {
  await page.route(OVERVIEW_ORIGIN + "/test/sol-receive-fixture.mjs", route =>
    route.fulfill({ path: "web/test/sol-receive-fixture.mjs", contentType: "text/javascript" }));
  if (baseline && process.env.ZIGS_SOLANA_REVIEW_BEFORE_FILE) {
    const source = await readFile(process.env.ZIGS_SOLANA_REVIEW_BEFORE_FILE, "utf8");
    await page.route("**/sol/plain/sendview.js", route =>
      route.fulfill({ body: source, contentType: "text/javascript" }));
  }
  for (const [width, height, theme] of [[1440, 1000, "dark"], [390, 844, "light"]]) {
    await page.setViewportSize({ width, height });
    await mount(theme);
    if (closeBaseline) { await checkCloseDuringRead(width); continue; }
    const opener = page.locator('[data-sol="review-review-context"]');
    await opener.focus();
    await page.keyboard.press("Enter");
    const heading = page.locator("#sol-look-title");
    const busy = page.locator('[data-sol="look-busy"]');
    await busy.waitFor();
    const approve = page.getByRole("button", { name: "Approve as device 1", exact: true });
    assert.equal(await approve.count(), 0, "the pending review offers no approval");
    if (!baseline) {
      assert.equal(await heading.evaluate(node => node === document.activeElement), true);
      const busyId = await busy.getAttribute("id");
      assert.ok((await heading.getAttribute("aria-describedby")).split(" ").includes(busyId));
      assert.equal(await busy.getAttribute("role"), "status");
    }
    await capture("reading", width);
    await page.evaluate(() => globalThis.reviewContext.resolve());
    await approve.waitFor();
    assert.equal(await heading.evaluate(node => node === document.activeElement), true);
    const section = page.locator('[data-sol="look-shown"]');
    assert.match(await section.innerText(), /0\.1 SOL/);
    assert.match(await section.innerText(), /1{32}/);
    if (baseline) assert.equal(await section.getByText(/If sent.*public on Solana/i).count(), 0);
    else {
      const scope = section.locator("#sol-look-context");
      assert.match(await scope.innerText(), /Shared treasury.*Solana Mainnet.*If sent, the recipient and amount are public on Solana/is);
      assert.equal(await approve.getAttribute("aria-describedby"), await scope.getAttribute("id"));
    }
    assert.equal(await section.evaluate(node => node.scrollWidth <= node.clientWidth + 1), true);
    await capture("checked", width);
    if (!baseline) {
      await page.keyboard.press(browserName === "webkit" ? "Alt+Tab" : "Tab");
      assert.equal(await approve.evaluate(node => node === document.activeElement), true);
    }
    assert.deepEqual(await page.evaluate(() => ({ approvals: globalThis.reviewContext.approvals, reviews: globalThis.reviewContext.reviews })),
      { approvals: 0, reviews: [{ id: "review-context", seat: 1 }] });
    if (!baseline) {
      await page.keyboard.press("Escape");
      await opener.waitFor();
      await checkCloseDuringRead(width);
    }
  }
  assert.deepEqual(errors, []);
  console.log(closeBaseline ? "Captured the public Solana review with no visible exit during its read."
    : baseline ? "Captured public Solana review baseline."
      : "Verified public Solana review context, pending exit and focus at both widths.");
} finally {
  await browser.close();
}
