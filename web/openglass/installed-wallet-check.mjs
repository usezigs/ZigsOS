// Exercise the installed connector against the wallet renderer with a synthetic Solana controller.
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { overviewFixture, settleOverview, OVERVIEW_ORIGIN } from "../../solspike/harness/overview-redesign-fixture.mjs";
import { seedConnectedWallet, websiteTransferVector } from "./connected-wallet-fixture.mjs";

export async function verifyInstalledWallet(context, options, siteOrigin, registerProvider, output) {
  await options.reload();
  await options.waitForFunction(() => document.getElementById("origin").value !== "");
  const field = options.getByRole("textbox", { name: "Zigs wallet website" });
  const saved = await field.inputValue();
  await field.fill(OVERVIEW_ORIGIN);
  await options.getByRole("button", { name: "Save wallet website" }).click();
  const review = options.locator("#review");
  await review.waitFor({ timeout: 3000 });
  assert.equal(await review.locator("#saved").textContent(), saved);
  assert.equal(await review.locator("#proposed").textContent(), OVERVIEW_ORIGIN);
  assert.match(await review.innerText(), /disconnects all websites/);
  const cancel = review.getByRole("button", { name: "Keep current website" });
  assert.ok(await cancel.evaluate(node => node === document.activeElement));
  await cancel.press("Enter");
  assert.equal(await field.inputValue(), saved);
  assert.equal(await options.evaluate(async () =>
    (await globalThis.chrome.storage.local.get("walletOrigin")).walletOrigin), saved);
  await options.setViewportSize({ width: 320, height: 568 });
  await options.evaluate(() => { document.documentElement.style.fontSize = "32px"; });
  await field.fill(OVERVIEW_ORIGIN);
  await field.press("Enter");
  assert.ok(await options.evaluate(async () => {
    const faces = await document.fonts.load('600 1rem "IBM Plex Sans"');
    return faces.length > 0 && faces.every(face => face.status === "loaded");
  }), "The packaged font loads under the extension content policy");
  const backgrounds = new Set();
  for (const colorScheme of ["dark", "light"]) {
    await options.emulateMedia({ colorScheme });
    backgrounds.add(await options.evaluate(() => getComputedStyle(document.documentElement).backgroundColor));
    assert.ok(await review.evaluate(node => node.scrollWidth <= node.clientWidth + 1
      && document.documentElement.scrollWidth <= innerWidth
      && getComputedStyle(node).fontFamily.includes("IBM Plex Sans")));
  }
  assert.equal(backgrounds.size, 2);
  await options.emulateMedia({ forcedColors: "active" });
  await options.keyboard.press("Tab");
  const confirm = review.getByRole("button", { name: "Change wallet website" });
  assert.ok(await confirm.evaluate(node => node === document.activeElement
    && parseFloat(getComputedStyle(node).outlineWidth) >= 2));
  const changed = "https://another-wallet.example";
  await options.evaluate(walletOrigin => globalThis.chrome.storage.local.set({ walletOrigin }), changed);
  await confirm.press("Enter");
  await options.getByText(/saved website changed/).waitFor();
  assert.equal(await review.locator("#saved").textContent(), changed);
  assert.ok(await cancel.evaluate(node => node === document.activeElement));
  await confirm.press("Enter");
  await options.getByText(/Wallet website saved\./).waitFor();

  const wallet = await context.newPage();
  const site = await context.newPage();
  const errors = [];
  for (const page of [wallet, site]) page.on("pageerror", error => errors.push(error.message));
  await wallet.clock.install();
  await overviewFixture(context, wallet, { messaging: true, walletOriginOnly: true });
  await seedConnectedWallet(wallet);
  await wallet.waitForFunction(() => globalThis.connectedWalletFixture.ready === true);
  await site.goto(siteOrigin);
  await site.evaluate(registerProvider);
  await site.waitForFunction(() => globalThis.fixtureProvider?.name === "Zigs");
  await site.evaluate(() => {
    globalThis.requestWallet = async (type) => {
      const provider = globalThis.fixtureProvider;
      globalThis.siteResult = null;
      try {
        let result;
        if (type === "connect") {
          const { accounts } = await provider.features["standard:connect"].connect();
          result = { accounts: accounts.map(account => account.address) };
        } else {
          const [account] = provider.accounts;
          const chain = account.chains[0];
          const recipient = "1".repeat(32);
          const { transaction } = await provider.features["zigs:prepareTransfer"].prepareTransfer({
            account, chain, recipient, asset: "sol", amount: "0.1",
          });
          const [{ signature }] = await provider.features["solana:signAndSendTransaction"].signAndSendTransaction({
            account, chain, transaction,
          });
          result = { signature: Array.from(signature) };
        }
        globalThis.siteResult = result;
      } catch (error) { globalThis.siteResult = { error: error.message }; }
    };
  });
  const begin = type => site.evaluate(value => { void globalThis.requestWallet(value); }, type);
  const result = async () => {
    await site.waitForFunction(() => globalThis.siteResult !== null);
    return site.evaluate(() => globalThis.siteResult);
  };
  const capture = async name => {
    for (const [width, height] of [[1440, 1000], [390, 844]]) {
      await wallet.setViewportSize({ width, height });
      await settleOverview(wallet);
      await wallet.evaluate(() => window.scrollTo(0, 0));
      await wallet.screenshot({ path: resolve(output, `${name}-${width}.png`), fullPage: true });
    }
  };
  await begin("connect");
  const connect = wallet.getByRole("button", { name: "Connect selected wallet", exact: true });
  await connect.waitFor();
  assert.deepEqual(await site.evaluate(() => globalThis.fixtureProvider.accounts), []);
  await capture("wallet-connection-review");
  await connect.click();
  const connected = await result();
  assert.equal(connected.accounts.length, 1);
  const disconnect = wallet.getByRole("button", { name: "Disconnect " + siteOrigin, exact: true });
  await disconnect.waitFor();
  assert.equal(await wallet.evaluate(async origin => {
    const { state } = await import("/app-state.js");
    const { idb } = await import("/app-keystore.js");
    const ciphertext = await idb("readonly", store => store.get("sites:" + state.gid));
    return typeof ciphertext === "string" && !ciphertext.includes(origin);
  }, siteOrigin), true, "the actual wallet persisted an encrypted site grant in the disposable profile");

  const wire = await websiteTransferVector();
  const request = wallet.getByRole("region", { name: "Website request", exact: true });
  const pending = request.getByRole("status").filter({ hasText: "Waiting for device approvals and network submission" });
  const proposal = wallet.getByRole("button", { name: "Request device approvals", exact: true });
  const wrongWarning = wallet.getByText("Zigs couldn’t verify this transfer.", { exact: false });
  for (const [index, terminal] of ["sent", "chain", "failed"].entries()) {
    await begin("payment");
    await proposal.waitFor();
    assert.equal(await wallet.getByRole("region", { name: "Expected balance changes" }).isVisible(), true);
    assert.equal(await site.evaluate(() => globalThis.siteResult), null);
    if (index === 0) await capture("wallet-payment-review");
    await proposal.click();
    await pending.waitFor();
    assert.equal(await wrongWarning.count(), 0, "a checked proposal does not report that preparation failed");
    const id = `synthetic-site-proposal-${index + 1}`;
    const trace = await wallet.evaluate(() => {
      const { prepared, proposed } = globalThis.connectedWalletFixture;
      return { preparation: prepared.at(-1), count: proposed.length, proposal: proposed.at(-1) };
    });
    assert.deepEqual(trace.preparation, { origin: siteOrigin,
      transfer: { asset: "sol", amount: "0.1", recipient: "1".repeat(32) } });
    assert.equal(trace.count, index + 1, "each wallet action publishes one modeled proposal");
    assert.equal(trace.proposal.origin, siteOrigin);
    assert.equal(trace.proposal.transaction, wire, "the connector carries the wallet-prepared bytes unchanged");
    if (index === 0) {
      const approvals = () => wallet.evaluate(() => globalThis.connectedWalletFixture.approvals);
      assert.deepEqual(await approvals(), [], "website preparation and proposal publication record no device approval");
      assert.equal(await wallet.getByRole("button", { name: /^Approve as device/ }).count(), 0);
      await capture("wallet-payment-pending");
      await request.getByRole("button", { name: "Open Approvals", exact: true }).click();
      const inboxEntry = wallet.locator(`[data-key="sol-${id}"]`);
      await inboxEntry.waitFor();
      await capture("wallet-payment-approval-inbox");
      await inboxEntry.press("Enter");
      const row = wallet.locator(`[data-sol="proposal-${id}"]`);
      await row.waitFor();
      assert.equal(await row.locator(`[data-key="solana-proposal-${id}"]`).evaluate(node => node === document.activeElement), true);
      assert.equal(await row.getByRole("button", { name: /^Approve as device/ }).count(), 0);
      for (const [approvalIndex, seat] of [1, 3].entries()) {
        await row.locator(`[data-key="sol-review-${id}-${seat}"]`).click();
        const review = row.getByRole("group", { name: "Review", exact: true });
        const approve = review.getByRole("button", { name: `Approve as device ${seat}`, exact: true });
        await approve.waitFor();
        assert.equal(await review.locator('[data-sol="row-recipient"]').innerText(), "1".repeat(32));
        assert.equal(await review.locator('[data-sol="row-units"]').innerText(), "100000000");
        assert.equal((await approvals()).length, approvalIndex, "opening device review records no approval");
        if (approvalIndex === 0) await capture("wallet-payment-device-review");
        await approve.click();
        await approve.waitFor({ state: "detached" });
        assert.deepEqual(await approvals(), [1, 3].slice(0, approvalIndex + 1).map(seat => ({ id, seat })));
        assert.equal(await row.locator(`[data-key="sol-review-${id}-${seat}"]`).count(), 0);
        assert.equal(await site.evaluate(() => globalThis.siteResult), null, "a device approval does not settle the website request");
      }
      await wallet.getByRole("region", { name: "Pending website request" }).getByRole("button", { name: "Connected sites" }).click();
      const next = wallet.locator('[data-key="site-request-next"]');
      await next.focus();
      const stages = [
        { status: "signing", label: "Device approvals are complete. The wallet is signing the transaction." },
        { status: "signed", label: "The transaction is signed. Waiting for a submission result." },
        { status: "signed", uncertain: true,
          label: "The transaction may have been submitted. Check Activity for its outcome before retrying." },
      ];
      for (const { status, uncertain, label } of stages) {
        await wallet.evaluate(({ id, status, uncertain }) => {
          globalThis.connectedWalletFixture.setOutcome(id, status, { uncertain });
        }, { id, status, uncertain });
        await wallet.clock.fastForward(1600);
        await request.getByRole("status").filter({ hasText: label }).waitFor();
        await wallet.locator('#app + [aria-live="polite"]').filter({ hasText: label }).waitFor();
        assert.equal(await next.evaluate(node => node === document.activeElement), true);
        assert.equal(await pending.count(), 0, "approval messaging gives way to submission status");
        assert.equal(await site.evaluate(() => globalThis.siteResult), null, "the website remains pending until a terminal row");
        await capture("wallet-payment-" + (uncertain ? "unconfirmed" : status));
      }
      await wallet.getByRole("button", { name: "Open Activity", exact: true }).click();
      await wallet.locator(`[data-key="sol-act-${id}"]`).getByText("May have been sent", { exact: true }).waitFor();
      assert.equal(await wallet.locator("#panel-activity").evaluate(node => node === document.activeElement), true);
      await wallet.getByRole("region", { name: "Pending website request" }).getByRole("button", { name: "Connected sites" }).click();
    }
    await wallet.evaluate(({ id, terminal }) => {
      const status = terminal === "failed" ? "failed" : "sent";
      globalThis.connectedWalletFixture.setOutcome(id, status, { outcome: terminal === "chain" ? "failed" : undefined });
    }, { id, terminal });
    await wallet.clock.fastForward(1600);
    assert.deepEqual(await result(), terminal === "failed"
      ? { error: "The wallet proposal ended. Review its record in Activity." }
      : { signature: Array(64).fill(0) });
    await wallet.getByText("No website request is waiting.", { exact: true }).waitFor();
  }
  const reason = "Prepare this transfer in Zigs first. Unprepared, expired, or previously proposed transactions are refused.";
  await wallet.evaluate(reason => { globalThis.connectedWalletFixture.reviewFailure = reason; }, reason);
  await begin("payment");
  await wallet.getByRole("alert").filter({ hasText: reason }).waitFor();
  assert.equal(await proposal.count(), 0, "a refused review offers no proposal action");
  assert.equal(await wallet.evaluate(() => globalThis.connectedWalletFixture.proposed.length), 3);
  await capture("wallet-payment-refused");
  await wallet.getByRole("button", { name: "Reject", exact: true }).click();
  assert.deepEqual(await result(), { error: "The request was rejected." });

  await wallet.setViewportSize({ width: 1440, height: 1000 });
  await wallet.locator(".side").getByText("Activity", { exact: true }).click();
  const outcomes = ["Sent", "Failed on chain", "Failed"];
  for (const [index, label] of outcomes.entries()) {
    const row = wallet.locator(`[data-key="sol-act-synthetic-site-proposal-${index + 1}"]`);
    await row.getByText(label, { exact: true }).waitFor();
  }
  await capture("wallet-payment-activity");
  await wallet.locator(".activity-ledger").evaluate(node => node.scrollIntoView({ block: "center", behavior: "instant" }));
  await settleOverview(wallet);
  await wallet.screenshot({ path: resolve(output, "wallet-payment-activity-ledger-390.png") });
  await begin("connect");
  await connect.waitFor();
  await wallet.getByRole("button", { name: "Reject", exact: true }).click();
  assert.deepEqual(await result(), { error: "The request was rejected." });
  await disconnect.click();
  await site.waitForFunction(() => globalThis.fixtureProvider.accounts.length === 0);
  await wallet.getByText("No saved connections for this wallet.", { exact: true }).waitFor();
  assert.deepEqual(errors, []);
  console.log("Installed wallet integration verified: encrypted grant, exact preparation bytes, two explicit modeled device approvals, pending and terminal responses, and revocation.");
}
