// Production wallet pages, synthetic setup/recovery/history facts. No exports or submissions.
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { browserOutput, launchTestBrowser } from "../harness/browser-test.mjs";
import { overviewFixture, settleOverview } from "../harness/overview-redesign-fixture.mjs";

process.chdir(fileURLToPath(new URL("../../", import.meta.url)));
const out = browserOutput("wallet-pages", process.env.ZIGS_SECURITY_ACTIVITY_OUTPUT);
const checks = [], errors = [];
const check = (pass, name) => { checks.push({ pass: !!pass, name }); assert.ok(pass, name); };
const browser = await launchTestBrowser();
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, reducedMotion:
   "reduce" });
const page = await context.newPage(); page.setDefaultTimeout(10000);
page.on("pageerror", (error) => errors.push(error.stack));
const shot = (name) => page.screenshot({ path: resolve(out, name + ".png"), fullPage: true });

async function security(kind = "mixed") {
  await page.evaluate(async (kind) => {
    const { el } = await import("/app-dom.js");
    const { state, ui } = await import("/app-state.js"); ui.tab = "recovery";
    const file = (extra = {}) => ({ has: true, saved: true, checked: false, checkable: true,
       ...extra });
    const facts = { n: 3, t: 2, formed: true, solScope: "ready", rosterKnown: true,
      signers: [
        { id: 1, label: "Phone", local: true, joined: true, address: "Address checked",
          zec: file({ checked: true }), sol: file() },
        { id: 2, label: "Laptop", local: false, joined: true, address: "Address checked",
          zec: file({ reported: true, checked: true }), sol: file({ reported: true, checked:
             true }) },
        { id: 3, label: "Reserve device", local: false, joined: true, address: "Address checked",
          zec: file({ saved: false }), sol: file({ saved: false }) },
      ] };
    if (kind === "unknown") { facts.rosterKnown = false; facts.solScope = "pending";
      facts.signers.forEach((s) => { s.rosterUnknown = true; }); }
    if (kind === "missing") facts.signers[0].sol = file({ has: false, missing: true });
    if (kind === "restore-record") facts.signers[0].sol = file({ saved: false, restored: true });
    if (kind === "concentrated") facts.signers.forEach((s) => { s.local = true;
      s.zec = file({ checked: true }); s.sol = file({ checked: true }); });
    if (kind === "loss") facts.signers[1].label = facts.signers[0].label;
    if (kind === "long") facts.signers[0].label =
       "Everyday phone and shared expenses device with a long recognizable label";
    globalThis.__securityCalls = [];
    const actions = { backup: (id, chain) => globalThis.__securityCalls.push(["backup", id, chain]),
      check: (id, chain) => globalThis.__securityCalls.push(["check", id, chain]),
      setup: () => globalThis.__securityCalls.push(["setup"]),
      guide: () => globalThis.__securityCalls.push(["guide"]),
      restore: () => globalThis.__securityCalls.push(["restore"]),
      settings: () => globalThis.__securityCalls.push(["settings"]), restoreInput: null };
    const { securityDashboard } = await import("/app-security-dashboard.js");
    const render = () => securityDashboard(facts, actions, {
      invite: el("p", {}, "Synthetic presentation: private invite omitted"),
      management: el("p", {}, "Existing wallet management actions"), solana: null,
      lost: "Keep working devices and restore a missing share from its recovery file.",
    });
    const host = el("div", { class: "page wallet-page", id: "security-display-fixture" },
      el("header", { class: "security-page-heading" }, el("h2", {}, "Security"),
        el("p", { class: "small muted" }, "Shared control and recovery for " + state.g.name)),
           render());
    globalThis.__messagingView = () => host;
    (await import("/app-loop.js")).draw();
  }, kind);
  await settleOverview(page);
}

async function deviceLossCheck() {
  await security("loss");
  const toggle = page.getByText("Check Zcash recovery after losing a device", { exact: true });
  await toggle.focus();
  await toggle.press("Enter");
  const scenario = toggle.locator("..");
  const result = scenario.getByRole("status");
  const first = scenario.getByRole("checkbox", { name: "Device 1 · Phone", exact: true });
  const second = scenario.getByRole("checkbox", { name: "Device 2 · Phone", exact: true });
  check(await scenario.innerText().then(text => text.includes("assumes that every joined device")
    && text.includes("Confirm access to those devices")),
      "Loss estimate explains its roster assumption");
  check(await result.innerText().then(text => text.includes("could meet the approval rule")
    && text.includes("3 joined devices remain") && text.includes("requires 2 approvals")
    && !text.includes("null")),
    "Loss estimate with no devices marked uses hypothetical language and the existing rule");
  await result.getByRole("button", { name: "Review restore steps" }).click();
  const restore = page.locator("#security-restore");
  check(await restore.evaluate(details => details.open
    && details.querySelector("summary") === document.activeElement),
      "Review opens and focuses the existing restore steps");
  await restore.locator(":scope > summary").press("Enter");
  await first.focus();
  await first.press("Space");
  check(await result.innerText().then(text => text.includes("could meet the approval rule")
    && text.includes("2 joined devices remain")),
      "One unavailable device leaves a hypothetical threshold");
  await second.focus();
  await second.press("Space");
  check(await result.innerText().then(text => text.includes("Too few devices")
    && text.includes("1 joined device remains") && text.includes("requires 2 approvals")),
    "Two distinct devices with the same label can be marked independently");
  await result.getByRole("button", { name: "Review restore steps" }).press("Enter");
  check(await restore.evaluate(details => details.open && details.querySelector("summary") ===
    document.activeElement)
    && await page.evaluate(() => globalThis.__securityCalls.length === 0),
    "A device-loss shortfall opens the restore guidance before opening the file chooser");
  const chooseFile = restore.getByRole("button", { name: "Choose recovery file" });
  check(await chooseFile.evaluate(button => document.getElementById(button.getAttribute(
    "aria-describedby"))
    ?.textContent.includes(
      "A supported unencrypted file can start restoring as soon as you select it.")),
    "The chooser action describes when restoration can start");
  await chooseFile.press("Enter");
  check(await page.evaluate(() => JSON.stringify(globalThis.__securityCalls) ===
    JSON.stringify([["restore"]])),
    "The explicit file choice preserves the existing restore action");
  await second.press("Space");
  check(await result.innerText().then(text => text.includes("2 joined devices remain")),
    "Clearing one unavailable device updates the estimate");
}

async function deviceLossRedraw() {
  const navigate = (step) => page.evaluate(async (step) => {
    delete globalThis.__messagingView;
    const { state, ui } = await import("/app-state.js");
    const { setLocked } = await import("/app-keystore.js");
    ui.tab = step === "overview" ? "overview" : "recovery";
    const group = state.groups[step === "other-wallet" ? 1 : 0];
    state.g = step === "different-rule" ? { ...group, t: 3 } : group;
    state.gid = state.g.id;
    if (step === "lock" || step === "unlock") setLocked(step === "lock" ? { damaged: true } : null);
    (await import("/app-loop.js")).draw();
  }, step);
  const scenario = page.locator("[data-device-loss-scenario]");
  const toggle = scenario.locator("summary");
  const choose = async (device) => {
    const checkbox = scenario.getByRole("checkbox", { name: device, exact: true });
    await checkbox.focus();
    await checkbox.press("Space");
    return checkbox;
  };
  const reset = () => scenario.evaluate(node => !node.open && !node.querySelector("input:checked"));
  await navigate("security");
  await toggle.press("Enter");
  await choose("Device 1 · Phone");
  const second = await choose("Device 2 · Laptop");
  await navigate("security");
  check(await scenario.evaluate(node => node.open &&
    node.querySelectorAll("input:checked").length ===
    2)
    && await second.evaluate(node => document.activeElement === node)
    && await scenario.getByRole("status").innerText().then(text => text.includes(
      "Too few devices")),
    "A same-wallet Security redraw preserves open state, both selections, the result and focus");
  await navigate("different-rule");
  check(await reset(), "A different approval rule discards the loss scenario");
  await navigate("security");
  await toggle.press("Enter");
  await choose("Device 1 · Phone");
  await navigate("other-wallet");
  check(await reset() && await scenario.evaluate(node => !node.contains(document.activeElement)),
    "Another wallet’s Security starts with no inherited loss selections or focus");
  await navigate("security");
  check(await reset(), "Returning to the original wallet starts an empty loss scenario");
  await toggle.press("Enter");
  await choose("Device 1 · Phone");
  await navigate("overview");
  await navigate("security");
  check(await reset(), "Leaving and returning to Security discards the loss scenario");
  await toggle.press("Enter");
  await choose("Device 1 · Phone");
  await navigate("lock");
  check(await page.getByRole("heading", { name: "Zigs is locked" }).isVisible()
    && await scenario.count() === 0, "The lock screen removes the loss scenario");
  await navigate("unlock");
  check(await reset(), "Returning after a lock starts an empty loss scenario");
}

async function matrix(name, selector) {
  for (const width of [1440, 390, 320]) for (const theme of ["dark", "light"]) {
    await page.setViewportSize({ width, height: width < 761 ? 844 : 1000 });
    await page.evaluate((value) => { document.documentElement.dataset.theme = value; }, theme);
    await page.evaluate(() => { document.activeElement?.blur(); scrollTo(0, 0); });
    await settleOverview(page);
    check(await page.locator(selector).evaluate((node) => node.scrollWidth <= node.clientWidth + 1)
      && await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
         `${name} fits ${width}px ${theme}`);
    await shot(`${name}-${width}-${theme}`);
  }
}

async function activity(kind = "populated") {
  await page.evaluate(async (kind) => {
    const empty = ["empty", "error"].includes(kind);
    delete globalThis.__messagingView;
    const { state, ui } = await import("/app-state.js");
    const { setZ } = await import("/app-engine.js");
    const { setChain } = await import("/app-chain.js");
    (await import("/app-groups.js")).setDb({ collection: () => ({ onSnapshot: () => () => {} }) });
    const now = Date.now(), address = "utest1" + "syntheticaddress".repeat(12), txid =
       "ab12".repeat(16);
    state.g.name = "Studio wallet"; state.wallet.orchard_fvk = "non-spendable-display-fixture";
    setZ({ normalizeAddress: (value) => value, payeeAddress: (value) => value,
      blockSpanSeconds: (_network, from, to) => (to - from) * 75,
      inspect: () => JSON.stringify({ txid, sighash: "display-fixture", expiry_height: 5000100,
        fee: 10000, standard_fee: 10000, tx_version: "v5", lines: [
          { kind: "spend", value: 25010000 }, { kind: "output", who: address, value: 25000000,
             memo_status: "empty" }] }),
      expiryState: () => JSON.stringify({ expired: false, seconds_left: 1000, blocks_left:
         100 }) });
    state.sessions = empty ? [] : [{ id: "display-payment",
      status: "collecting", pczt: "display-payment", by: 1, amount: 25000000, fee: 10000,
      createdAt: now - 5000, payees: [{ to: address, amount: 25000000, memo: "" }] }];
    Object.assign(state, { sessionsLoaded: true, sessionsFailed: false, pending: false });
    const solRows = empty ? [] : [
      { id: "display-sol", t: now - 86400000, title: "Private payment", by: 1,
        amount: "0.001 SOL", sign: "out", word: "Signing", tone: "info" },
      { id: "display-failed", t: now - 3 * 86400000, title: "Add SOL", by: 1,
        amount: "0.003 SOL", sign: "", word: "Failed on chain", tone: "bad", added: "Tried" },
    ];
    await (await import("/app-sol.js")).overviewFixtureSol("synced", solRows);
    setChain({ gid: state.gid, birthday: 4528000, cw: kind === "error" ? null : {},
      bal: { spendable: 0, pending: 0, max_send: 0, height: 5000000, tip: 5000000 }, balAt: now,
      error: kind === "error" ? "Synthetic sync unavailable" : "", sent: new Set(),
      received: empty ? [] : [
        { height: 4999999, txid: "cd34".repeat(16), value: 123456789, confirmed: true, memos: [] },
        { height: 4998800, txid: "ef56".repeat(16), value: 12500000, confirmed: false, memos: [] },
      ] });
    ui.tab = "activity"; ui.chainFilter = "all"; state.sid = null;
    (await import("/app-loop.js")).draw();
  }, kind);
  await settleOverview(page);
}

async function setup(kind = "connect", seated = 1, from = null) {
  await page.evaluate(async ({ kind, seated, from }) => {
    const prepared = ["prepare", "backup"].includes(kind);
    const basic = kind === "legacy";
    const { state, ui } = await import("/app-state.js");
    const { setZ } = await import("/app-engine.js");
    const { gkeys, setSecrets } = await import("/app-keystore.js");
    const { signPins } = await import("/app-filter.js");
    const { FLOW_FIXTURES } = await import("/dev/metal-orbs/flow-fixtures.js");
    const no = "12345 67890 12345 67890 12345 67890";
    if (from) {
      const id = (basic ? "ba" : from === "approvals" ? "bb" : "bc").repeat(10);
      state.g = { ...state.g, id }; state.gid = id; state.groups = [state.g];
    }
    state.g.name = "Studio wallet"; state.g.version = basic ? 1 : 2; state.g.network = "testnet";
    signPins["version:" + state.gid] = String(state.g.version);
    signPins["confirmednet:" + state.gid] = "testnet";
    const populateDisplayState = () => {
      state.seats = Object.fromEntries([1, 2, 3].slice(0, kind === "connect" ? seated :
         3).map((id) => [id,
        { uid: "display-device-" + id, name: ["Phone", "Laptop", "Reserve device"][id - 1],
          boxPk: "non-signing-display-key-" + id }]));
      state.confirm = prepared ? Object.fromEntries([1, 2, 3].map((id) => [id,
        { number: no }])) : {};
      state.done = kind === "backup" ? Object.fromEntries([1, 2, 3].map((id) => [id,
        { publicKeyPackage: JSON.stringify({ display: "non-signing-public-package" }), groupKey:
           "non-signing-group" }])) : {};
      state.dkg1 = {}; state.dkg2 = {}; state.abort = {}; state.verify = kind === "backup" ? { 2: {
         ok: true }, 3: { ok: true } } : {};
      state.wallet = kind === "backup" ? { address: FLOW_FIXTURES.everyday.zcash.address,
        network: "testnet", birthday: 4528000 } : null;
    };
    populateDisplayState();
    const displaySecrets = () => {
      const held = { uid: "display-device-1", boxSk: "non-signing-display-key", boxPk:
         "non-signing-display-key-1",
        confirmed: prepared ? no : null };
      if (kind === "backup") Object.assign(held, { keyPackage: "non-signing-display-key",
        publicKeyPackage: JSON.stringify({ display: "non-signing-public-package" }), groupKey:
           "non-signing-group", checkedWallet: JSON.stringify(state.wallet) });
      return held;
    };
    const held = displaySecrets();
    setSecrets({ [state.gid + ":1"]: held });
    (await import("/app-groups.js")).setMe("display-device-1");
    gkeys[state.gid] = btoa("x".repeat(32)).replace(/=+$/, "");
    setZ({ safetyNumber: () => no, normalizeAddress: (value) => value });
    if (!basic) (await import("/app-guided-setup.js")).beginGuided(state.gid);
    ui.tab = from || "overview"; state.sid = null;
    if (from) delete globalThis.__messagingView;
    else {
      const { guidedSetupView } = await import("/app-setup.js");
      globalThis.__messagingView = () => guidedSetupView();
    }
    (await import("/app-loop.js")).draw();
  }, { kind, seated, from });
  await settleOverview(page);
  if (kind === "backup" && await page.locator(".wallet-reveal").count()) {
    await page.getByRole("button", { name: "Continue to backup options", exact: true }).click();
    await page.locator(".setup-completion").waitFor();
  }
}

async function resumeSetupChecks() {
  for (const [width, kind, from] of [[390, "legacy", "recovery"], [1440, "prepare", "approvals"],
    [390, "prepare", "recovery"]]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 1000 });
    await setup(kind, 3, from);
    const resume = page.getByRole("button", { name: "Resume wallet setup", exact: true });
    await resume.focus();
    await resume.press("Enter");
    const title = page.getByRole("heading", { level: 1, name: "Studio wallet", exact: true });
    await title.waitFor();
    await settleOverview(page);
    check(await title.evaluate(node => node === document.activeElement && node.tabIndex === -1
      && node.getBoundingClientRect().top > 4),
      `Resume from ${from} focuses the wallet heading on ${kind} setup at ${width}px`);
    if (kind === "legacy") {
      check(await page.getByRole("navigation", { name: "Setup stages" }).isVisible(),
        "Resume keeps the existing basic setup stages available");
    } else {
      const details = page.locator(".setup-prepare-more > summary");
      check(await page.getByRole("heading", { name: "Preparing your wallet" }).isVisible()
        && await details.evaluate(summary => !summary.parentElement.open),
        "Resume keeps the active Prepare stage and leaves its optional disclosure closed");
    }
  }
}

async function passkeyRecoveryFocusChecks() {
  const setFixture = (damaged) => page.evaluate(async (damaged) => {
    (await import("/app-keystore.js")).setLocked(damaged === null ? null : { damaged });
    (await import("/app-loop.js")).draw();
  }, damaged);
  const opener = page.getByRole("button", { name: "Lost the passkey?", exact: true });
  const confirmation = page.getByRole("region", { name: "Delete locked Zigs data?", exact: true });
  const heading = confirmation.getByRole("heading", { name: "Delete locked Zigs data?",
    exact: true });
  const keep = confirmation.getByRole("button", { name: "Keep locked data", exact: true });
  const focused = locator => locator.evaluate(node => node === document.activeElement);
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 1000 });
    for (const damaged of [false, true]) {
      await setFixture(damaged);
      await opener.press("Enter");
      await heading.waitFor();
      const scenario = `${width}px ${damaged ? "damaged" : "locked"} vault`;
      check(await focused(heading) &&
        await heading.evaluate(node => node.getBoundingClientRect().top > 4),
        `${scenario}: entering passkey recovery focuses the visible confirmation heading`);
      await page.keyboard.press("Tab");
      check(await focused(keep),
        `${scenario}: the first action from the heading keeps locked data`);
      await page.keyboard.press("Enter");
      await opener.waitFor();
      check(await focused(opener) && await confirmation.count() === 0,
        `${scenario}: Keep closes the confirmation and returns focus to the opener`);
      await page.keyboard.press("Enter");
      await heading.waitFor();
      check(await focused(heading), `${scenario}: the focused opener can re-enter confirmation`);
      await keep.press("Enter");
      await opener.waitFor();
    }
  }
  await setFixture(null);
}

async function activityChecks() {
  await activity(); await matrix("activity", ".activity-workspace");
  await enlargedText("activity", ".activity-workspace");
  check(await page.locator(".activity-day").count() >= 3,
     "Activity groups existing records by local calendar date");
  check(await page.locator(".activity-ledger .row-item").count() === 5,
     "Date grouping preserves every Zcash and Solana record");
  check(await page.locator(".activity-date-note").textContent().then((text) => text.includes(
    "estimated")), "Received Zcash dates retain their estimated qualification");
  const received = page.locator('.activity-ledger a[href$="' + "cd34".repeat(16) + '"]');
  check(await received.innerText().then((text) => text.includes("1.23456789") &&
     text.includes("Confirmed")),
        "The ledger preserves exact values and the existing confirmation state");
  await page.getByRole("button", { name: "Solana", exact: true }).click();
  await page.waitForFunction(() => document.querySelector(
    '[data-key="activity-filter-sol"]')?.getAttribute("aria-pressed") === "true"
    && document.querySelectorAll(".activity-ledger .row-item").length === 2);
  check(await page.locator(".activity-ledger .row-item").count() === 2,
     "Network filtering retains the existing Solana records");
  await page.getByRole("button", { name: "All", exact: true }).click();
  await page.waitForFunction(() => document.querySelectorAll(
    ".activity-ledger .row-item").length === 5);
  const payment = page.locator('[data-key="pay-display-payment"]'); await payment.focus();
     await payment.press("Enter");
  await page.locator('[data-payment-view="record"]').waitFor();
  check(await page.getByRole("heading", { name: "Payment record", exact: true }).isVisible(),
     "A ledger payment opens its existing Record drawer");
  await page.keyboard.press("Escape");
  await page.locator('[data-payment-view="record"]').waitFor({ state: "detached" });
  check(await payment.evaluate((node) => node === document.activeElement),
     "Closing the record returns keyboard focus to the ledger row");
  await activity("error");
  check(await page.locator(".activity-workspace").innerText().then((text) => text.includes(
    "Couldn’t update activity") && !text.includes("No payments yet")),
       "Failed history never becomes a successful empty state");
  await activity("empty");
  check(await page.locator(".activity-ledger").innerText().then((text) => text.includes(
    "No payments yet")), "A finished empty read retains its empty state");
  const dateChecks = await page.evaluate(async () => {
    const { groupLedgerDates } = await import("/activity-dates.js");
    const now = new Date(2026, 10, 13, 12).getTime();
    const rows = [{ t: now, id: "today" }, { t: new Date(2026, 10, 12, 23).getTime(), id:
       "yesterday" },
      { t: 0, id: "unknown" }, { t: now, m: {}, id: "pending" }];
    const grouped = groupLedgerDates(rows, now);
    return grouped.map((group) => [group.label, group.rows[0].id]);
  });
  check(JSON.stringify(dateChecks) === JSON.stringify([["Today", "today"], ["Yesterday",
     "yesterday"],
    ["Date unavailable", "unknown"], ["Awaiting a block", "pending"]]),
       "Date labels preserve unknown timestamps and separate mempool observations");
}

async function settledCount(toolbar, count) {
  const filter = page.locator('.activity-filter-chip[aria-pressed="true"]');
  return await toolbar.count() === 0
    && await filter.getAttribute("aria-description") === count + " entries"
    && await filter.locator(".activity-filter-badge").innerText() === String(count);
}

async function checkRecoveredProposalRows({ toolbar, ledger, records, setRead, choose, failure }) {
  await choose("All"); await setRead("settled");
  check(await records.count() === 5 && await settledCount(toolbar, 5)
    && !(await ledger.innerText()).includes(failure),
      "Completing the proposal read clears the warning and keeps existing records");
  await setRead("failed");
  await page.evaluate(async () => {
    const { ui } = await import("/app-state.js");
    ui.tab = "overview";
    (await import("/app-loop.js")).draw();
  });
  const latest = page.locator(".recent-transactions");
  check(await latest.locator(".row-item").count() === 5 &&
    (await latest.innerText()).includes(failure),
    "Overview keeps its latest known record and identifies the same failed proposal read");
}

async function checkRetainedProposalRows({ toolbar, ledger, records, setRead, choose }) {
  await activity(); await setRead("failed");
  const failure = "Zcash payment proposals could not be read";
  check(await records.count() === 5 && (await toolbar.innerText()).includes("history incomplete")
    && (await ledger.innerText()).includes(failure),
      "Combined Activity keeps the retained rows and discloses the failed proposal read");
  await choose("Zcash");
  check(await records.count() === 3
    && await ledger.locator('[data-key="pay-display-payment"]').count() === 1
    && (await ledger.innerText()).includes("1.23456789") &&
      (await ledger.innerText()).includes(failure),
    "Zcash-only Activity retains the previously read proposal, exact receipt and read warning");
  await choose("Solana");
  check(await records.count() === 2 && await settledCount(toolbar, 2)
    && !(await ledger.innerText()).includes(failure),
      "The Solana filter ignores a separate Zcash proposal failure");
  await checkRecoveredProposalRows({ toolbar, ledger, records, setRead, choose, failure });
}

async function activityProposalReadChecks() {
  const toolbar = page.locator(".activity-record-count");
  const ledger = page.locator(".activity-ledger");
  const records = ledger.locator(".row-item");
  const setRead = async (mode) => {
    await page.evaluate(async (mode) => {
      const { state } = await import("/app-state.js");
      Object.assign(state, { sessionsLoaded: mode !== "loading", sessionsFailed: mode === "failed",
        pending: mode === "checking" });
      (await import("/app-loop.js")).draw();
    }, mode);
    await settleOverview(page);
  };
  const choose = async (name) => {
    const filter = page.getByRole("button", { name, exact: true });
    await filter.press("Enter");
    await filter.and(page.locator('[aria-pressed="true"]')).waitFor();
  };
  await activity("empty");
  for (const [mode, heading] of [["loading", "Reading Zcash payment proposals"],
    ["checking", "Checking Zcash payment proposals"], ["failed",
      "Zcash payment proposals could not be read"]]) {
    await setRead(mode);
    check(await ledger.getByRole("heading", { name: heading, exact: true }).isVisible()
      && await toolbar.innerText() === "History not fully read",
      `A synced chain with a ${mode} proposal read does not claim empty Activity`);
  }
  await setRead("settled");
  check(await ledger.getByRole("heading", { name: "No payments yet" }).isVisible()
    && await settledCount(toolbar, 0),
      "Settled empty proposal history restores the normal empty state");

  await checkRetainedProposalRows({ toolbar, ledger, records, setRead, choose });
  await activity("empty");
}

async function checkRetainedReceiptRows({ toolbar, ledger, refreshing, setRead, choose, recent }) {
  await activity();
  await setRead("refreshing");
  check(await ledger.locator(".row-item").count() === 5 &&
    (await ledger.innerText()).includes(refreshing)
    && (await toolbar.innerText()).includes("history incomplete"),
    "Combined Activity keeps known rows and qualifies their count during a Zcash refresh");
  await choose("Solana");
  check(await ledger.locator(".row-item").count() === 2 && await settledCount(toolbar, 2)
    && !(await ledger.innerText()).includes(refreshing),
      "Solana-only history ignores a separate active refresh");
  await choose("Zcash");
  await setRead("failed");
  check(await ledger.locator(".row-item").count() === 3 &&
    (await ledger.innerText()).includes("Couldn’t update activity")
    && !(await ledger.innerText()).includes(refreshing),
      "A failed refresh keeps the Zcash rows and replaces its progress message");
  await setRead("refreshing", "overview");
  check(await recent.locator(".row-item").count() === 5 &&
    (await recent.innerText()).includes(refreshing),
    "Overview preserves the latest row while showing the refresh status");
}

async function activityReceiptReadChecks() {
  const toolbar = page.locator(".activity-record-count"), ledger = page.locator(".activity-ledger");
  const refreshing = "Refreshing Zcash activity";
  const setRead = async (mode, tab = "activity") => {
    await page.evaluate(async ({ mode, tab }) => {
      const { curChain } = await import("/app-chain.js");
      const { ui } = await import("/app-state.js");
      const c = curChain();
      c.syncing = mode === "refreshing" || mode === "first";
      c.error = mode === "failed" ? "Synthetic sync unavailable" : null;
      if (mode === "first") c.bal = null;
      ui.tab = tab;
      (await import("/app-loop.js")).draw();
    }, { mode, tab });
    await settleOverview(page);
  };
  const choose = async (name) => {
    await page.getByRole("button", { name, exact: true }).press("Enter");
    await settleOverview(page);
  };
  await activity("empty");
  await setRead("first");
  check(await ledger.getByRole("heading", { name: "Reading the chain", exact: true }).isVisible()
    && await toolbar.innerText() === "History not fully read",
      "The first active Zcash sync has its own Activity state");

  await activity("empty");
  await setRead("refreshing");
  check(await ledger.getByRole("heading", { name: refreshing, exact: true }).isVisible()
    && await toolbar.innerText() === "History not fully read",
      "A cached empty Activity list identifies a refresh in progress");
  await setRead("refreshing", "overview");
  const recent = page.locator(".recent-transactions");
  check((await recent.innerText()).includes(refreshing) &&
    !(await recent.innerText()).includes("No recent transactions"),
    "Overview waits for the Zcash refresh before claiming an empty history");
  await setRead("settled");
  check(await ledger.getByRole("heading", { name: "No payments yet",
    exact: true }).isVisible()
    && await settledCount(toolbar, 0),
      "A finished refresh restores the checked empty state");

  await checkRetainedReceiptRows({ toolbar, ledger, refreshing, setRead, choose, recent });
  await activity("empty");
}

async function checkReceiptScroll(width, scrollBefore) {
  if (width === 320) check(await page.evaluate((before) => scrollY > before, scrollBefore),
    "A focused receipt pushed below the 320px viewport is revealed by the redraw");
  if (width === 1440) check(await page.evaluate((before) => scrollY === before, scrollBefore),
    "A receipt that stays in the desktop viewport leaves scroll alone");
}

async function checkReceiptFocusMatrix({ txids, link, focused, visible, update }) {
  for (const [width, height] of [[1440, 900], [390, 844], [320, 780]]) {
    await page.setViewportSize({ width, height });
    await activity("empty");
    await update("initial");
    if (width === 320) await update("near-fold");
    await page.keyboard.press("Tab");
    await link(txids.original).focus();
    if (width === 320) {
      await link(txids.original).evaluate((node) => scrollBy({
        top: node.getBoundingClientRect().top - innerHeight + 40, behavior: "instant",
      }));
      await settleOverview(page);
    }
    check(await visible(link(txids.original)), `The original receipt starts in view at ${width}px`);
    const scrollBefore = await page.evaluate(() => scrollY);
    await update("arrived");
    check(await focused(link(txids.original)) && await visible(link(txids.original)),
      "A newer same-looking Zcash receipt keeps the selected transaction focused " +
      `and visible at ${width}px`);
    await checkReceiptScroll(width, scrollBefore);
    await link(txids.pending).focus();
    await update("mined");
    check(await focused(link(txids.pending)) &&
      (await link(txids.pending).innerText()).includes("Confirming"),
      `A mempool receipt keeps focus when its transaction enters a block at ${width}px`);
    await update("removed");
    check(await link(txids.pending).count() === 0 &&
      !await page.evaluate(() => document.activeElement.matches(".activity-ledger a")),
      `A disappeared receipt never transfers focus to another transaction at ${width}px`);
  }
}

async function activityReceiptFocusChecks() {
  const txids = { original: "aa".repeat(32), newer: "cc".repeat(32), pending: "dd".repeat(32) };
  const link = (txid) => page.locator('.activity-ledger a[href$="' + txid + '"]');
  const focused = (locator) => locator.evaluate((node) => node === document.activeElement);
  const visible = (locator) => locator.evaluate((node) => {
    const box = node.getBoundingClientRect(),
      header = document.querySelector(".wallet-context-header");
    return Math.min(box.bottom, innerHeight) - Math.max(box.top,
      header.getBoundingClientRect().bottom) >= 32;
  });
  const update = async (step) => {
    const result = await page.evaluate(async ({ step, txids }) => {
      const { state, ui } = await import("/app-state.js");
      const { signPins } = await import("/app-filter.js");
      const { curChain, setChain } = await import("/app-chain.js");
      const { draw } = await import("/app-loop.js");
      const c = curChain();
      const receipt = (txid, height, confirmed = true) => ({ txid, height, confirmed,
        value: 10000000,
        memos: [{ status: "text", text: "Fixture receipt" }] });
      const updateReceipts = () => {
        if (step === "initial") {
          c.received = [receipt(txids.original, 4999998)];
          c.mempool = { list: [{ txid: txids.pending, value: 10000000 }], at: Date.now() };
          ui.chainFilter = "zec";
        }
        if (step === "near-fold") c.received.unshift(receipt("ee".repeat(32), 4999999));
        if (step === "arrived") c.received.unshift(receipt(txids.newer, 4999999));
        if (step === "mined") c.received.unshift(receipt(txids.pending, 5000000, false));
        if (step === "removed") {
          c.received = c.received.filter((row) => row.txid !== txids.pending);
          c.mempool = null;
        }
        if (step === "older") c.received.push(...Array.from({ length: 7 }, (_, i) =>
          receipt(("e" + i).repeat(32), 4999980 - i)));
      };
      updateReceipts();
      if (step === "redraw") {
        const activeKey = document.activeElement.dataset.key;
        const scrollIntoView = Element.prototype.scrollIntoView;
        let receiptScrolls = 0;
        Element.prototype.scrollIntoView = function (options) {
          if (this.dataset?.key === activeKey) receiptScrolls++;
          return scrollIntoView.call(this, options);
        };
        try { draw(); return receiptScrolls; }
        finally { Element.prototype.scrollIntoView = scrollIntoView; }
      }
      if (step !== "switch") { draw(); return null; }
      const { g, gid } = state;
      const next = state.groups.find((wallet) => wallet.id !== gid);
      const versionKey = "version:" + next.id, networkKey = "confirmednet:" + next.id;
      const version = signPins[versionKey], network = signPins[networkKey];
      try {
        state.g = next; state.gid = next.id;
        signPins[versionKey] = "3"; signPins[networkKey] = "testnet";
        setChain({ ...c, gid: next.id });
        draw();
        const shared = document.querySelector('.activity-ledger a[href$="' + txids.original + '"]');
        return { receiptVisible: !!shared,
          focusOnAnyReceipt: !!document.activeElement.closest(".activity-ledger a") };
      } finally {
        state.g = g; state.gid = gid;
        if (version === undefined) delete signPins[versionKey]; else signPins[versionKey] = version;
        if (network === undefined) delete signPins[networkKey]; else signPins[networkKey] = network;
        setChain(c); draw();
      }
    }, { step, txids });
    await settleOverview(page);
    return result;
  };
  await checkReceiptFocusMatrix({ txids, link, focused, visible, update });
  await update("older");
  await link(txids.original).focus();
  const viewed = link("e5".repeat(32));
  await viewed.evaluate((node) => node.scrollIntoView({ block: "center", behavior: "instant" }));
  await settleOverview(page);
  check(!await visible(link(txids.original)) && await visible(viewed),
    "Deliberate mobile scrolling shows another receipt while leaving the focused receipt out " +
      "of view");
  const receiptScrolls = await update("redraw");
  check(receiptScrolls === 0 && await focused(link(txids.original))
    && !await visible(link(txids.original)) && await visible(viewed),
    "A redraw leaves the deliberately viewed receipt visible without requesting a scroll to " +
      "the focused receipt");
  await link(txids.original).focus();
  const anotherWallet = await update("switch");
  check(anotherWallet.receiptVisible && !anotherWallet.focusOnAnyReceipt,
    "Even an identical transaction in another wallet does not inherit receipt focus");
  await activity("empty");
}

async function setupChecks() {
  await setup("connect"); await matrix("setup-connect", ".guided-setup");
  check(await page.locator(".setup-device-mark").count() === 3,
     "Connect retains one distinct medallion per configured device");
  check(await page.locator(".setup-waiting-label").innerText().then((text) => text.includes(
    "Device 2") && text.includes("Device 3")), "Setup identifies the devices it is waiting for");
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.evaluate(async () => (await import("/app-loop.js")).draw());
  await setup("connect", 2);
  check(await page.locator(
    '[data-device-seat="2"] .setup-device-mark ' +
      '.wallet-milestone-trace[data-motion-library="motion"]').count() === 1,
    "A newly joined device gets a short actual Motion acknowledgement on its check");
  await setup("verify");
  check(await page.locator('.setup-device-mark [data-motion-library="motion"]').count() === 0,
    "Entering Verify does not replay a join acknowledgement");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await matrix("setup-verify", ".guided-setup");
  check(await page.locator(".safety-group").allTextContents().then((values) => values.join(
    "").replace(/\s/g, "") === "123456789012345678901234567890"),
       "Verification preserves all 30 actual comparison digits");
  check(await page.locator(".safety").evaluate((node) => node.getAnimations({ subtree:
     true }).length === 0), "The safety number stays stationary");
  await enlargedText("setup-verify", ".guided-setup");
  await setup("prepare"); await matrix("setup-prepare", ".guided-setup");
  const steps = page.locator(".setup-prepare-pills");
  check(await steps.isVisible() && (await steps.innerText()).includes("Zcash keys")
    && (await steps.innerText()).includes("Address check"),
    "Preparation shows key and address progress");
  check(await page.getByRole("heading", { name: "Preparing your wallet" }).isVisible(),
    "Preparation identifies the current step");
  await page.locator(".setup-prepare-more summary").first().click();
  check(await page.locator(".setup-prepare-more .safety-group").count() > 0,
    "The preparation details retain device verification");
  await setup("backup"); await matrix("setup-backup", ".guided-setup");
  check(await page.locator('[data-key="completion-continue"]').isEnabled(),
     "Prepared wallets can enter Overview without requiring optional backups");
  await page.evaluate(async () => {
    const { state } = await import("/app-state.js"); state.done[2].groupKey =
       "different-display-group";
    (await import("/app-loop.js")).draw();
  });
  check(await page.locator('[data-key="completion-continue"]:enabled').count() === 0
    && await page.locator('[data-key="stop-setup"]').innerText().then((text) => text.includes(
      "different wallet keys")),
  "A key mismatch still stops setup and prevents continuation");
  await shot("setup-mismatch-320-light");
}

async function enlargedText(name, selector) {
  await page.setViewportSize({ width: 320, height: 844 });
  await page.evaluate((selector) => {
    const root = document.querySelector(selector);
    globalThis.__walletPageText = [root, ...root.querySelectorAll("*")]
      .filter((node) => node.namespaceURI === "http://www.w3.org/1999/xhtml")
      .map((node) => { const style = getComputedStyle(node);
        return [node, node.style.fontSize, node.style.lineHeight, parseFloat(style.fontSize),
           parseFloat(style.lineHeight)]; });
    for (const [node, , , size, height] of globalThis.__walletPageText) {
      node.style.fontSize = size * 2 + "px";
      if (Number.isFinite(height)) node.style.lineHeight = height * 2 + "px";
    }
    scrollTo(0, 0);
  }, selector);
  await settleOverview(page);
  const sizing = await page.locator(selector).evaluate((node) => ({ width: node.clientWidth,
     scroll: node.scrollWidth,
    clipped: [...node.querySelectorAll(".money")].filter((
      amount) => amount.scrollWidth > amount.clientWidth + 1)
      .map((amount) => ({ width: amount.clientWidth, scroll: amount.scrollWidth, text:
         amount.textContent,
        whiteSpace: getComputedStyle(amount).whiteSpace })),
  }));
  check(sizing.scroll <= sizing.width + 1 && sizing.clipped.length === 0,
    ("" +
  String(name) +
  ": actual 200% text fits at 320px and preserves full amounts: " +
  String(JSON.stringify(sizing)) +
  ""));
  await shot(`${name}-double-text-320-light`);
  await page.evaluate(() => {
    for (const [node, font, line] of globalThis.__walletPageText) { node.style.fontSize = font;
       node.style.lineHeight = line; }
    delete globalThis.__walletPageText;
  });
}

try {
  await overviewFixture(context, page, { messaging: true });
  await security();
  if (process.env.ZIGS_SECURITY_ACTIVITY_BASELINE === "1") {
    await shot("security-before-1440");
    await page.setViewportSize({ width: 390, height: 844 }); await settleOverview(page);
    await shot("security-before-390");
    console.log("Security baseline saved: " + out);
  } else {
    await matrix("security", ".security-dashboard");
    await enlargedText("security", ".security-dashboard");
    check(await page.locator(".security-file-preview").count() === 6,
       "Each device exposes its existing per-chain recovery status");
    check(await page.locator(".security-metrics").innerText().then((text) =>
      text.includes("1 of 2 checked") &&
        text.includes("1 save or restore recorded · file unchecked")
      && text.includes("2 of 4 files reported checked") && !text.includes("saved in this browser")),
    "The overview separates local checks, unchecked save records and other device reports");
    check(await page.locator("#security-signer-1 summary").innerText().then((text) =>
      text.includes("Checked in this browser") && text.includes("Save recorded · file unchecked")),
    "The device preview distinguishes a file check from a recorded save");
    check(await page.locator(".security-signer").nth(1).innerText().then((text) => text.includes(
      "Reported checked")), "Remote reports keep their reported qualification");
    await page.locator(".security-primary").click();
    check(await page.evaluate(() => JSON.stringify(globalThis.__securityCalls) === JSON.stringify(
      [["check", 1, "sol"]])), "Primary action delegates to the original device and chain handler");
    const summary = page.locator("#security-signer-1 > summary"); await summary.focus();
       await summary.press("Enter");
    check(await page.locator("#security-signer-1").getAttribute("open") !== null,
       "Keyboard opens the original device disclosure");
    await page.getByRole("button", { name: "Back up Zcash share for device 1", exact:
       true }).click();
    check(await page.evaluate(() => JSON.stringify(globalThis.__securityCalls.at(
      -1)) === JSON.stringify(["backup", 1, "zec"])), "Device backup retains its original handler");
    await security("restore-record");
    await page.locator("#security-signer-1 summary").press("Enter");
    check(await page.getByText("Restore recorded · file unchecked", { exact: true }).count() === 2,
      "A recorded restore remains distinct in both the preview and the expanded file details");
    await deviceLossCheck();
    await deviceLossRedraw();
    await security("unknown");
    check(await page.locator(".security-overview").innerText().then((text) => text.includes(
      "Status unavailable") && !text.includes("of 6 checked")),
         "Unread configuration never invents a recovery denominator");
    check(await page.locator(".security-file-preview").allTextContents().then((
      values) => values.every((text) => !text.includes("Checked in this browser"))),
         "Unread device records do not show stale successful checks in the preview");
    await security("missing");
    check(await page.locator(".security-primary").innerText().then((text) => text.includes(
      "Restore a device")), "Missing material retains the restore action");
    await security("concentrated");
    check(await page.locator(".security-overview").innerText().then((text) => text.includes(
      "All 3 signing shares") && text.includes("Attention recommended")),
         "Completed file checks do not suppress browser concentration risk");
    check(await page.locator(".security-metrics").innerText().then((text) =>
      text.includes("6 of 6 checked") && text.includes("No unchecked saves or restores recorded")),
      "Completed checks are not counted as unchecked save or restore records");
    await security("long"); await page.setViewportSize({ width: 320, height: 844 });
       await settleOverview(page);
    check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
       "Long device names fit at 320px");
    await activityChecks();
    await activityProposalReadChecks();
    await activityReceiptReadChecks();
    await activityReceiptFocusChecks();
    await setupChecks();
    await resumeSetupChecks();
    await passkeyRecoveryFocusChecks();
    check(errors.length === 0, "No browser runtime errors");
    writeFileSync(resolve(out, "validation.json"), JSON.stringify({ checks, errors }, null, 2));
    console.log(`${checks.length} wallet-page checks passed. Screenshots: ${out}`);
  }
} catch (error) {
  await shot("failure"); writeFileSync(resolve(out, "validation.json"), JSON.stringify({ checks,
     errors, failure: String(error) }, null, 2));
  throw error;
} finally { await browser.close(); }
