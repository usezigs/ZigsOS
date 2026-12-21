// Relay history presentation exercised through the existing subscriptions with disposable snapshots.
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { browserOutput, launchTestBrowser } from "../../solspike/harness/browser-test.mjs";
import { overviewFixture, settleOverview } from "../../solspike/harness/overview-redesign-fixture.mjs";
import { installMessagingFixture } from "../../solspike/harness/messaging-redesign.mjs";

process.chdir(fileURLToPath(new URL("../../", import.meta.url)));
const baseline = process.env.ZIGS_MESSAGE_HISTORY_BASELINE === "1";
const output = browserOutput(baseline ? "relay-history-before" : "relay-history-after");
const browser = await launchTestBrowser();

async function mount(context, page, theme) {
  await overviewFixture(context, page, { messaging: true });
  await installMessagingFixture(page, "team", "after");
  await page.evaluate(async theme => {
    const f = globalThis.__messagingFixture;
    const { gid, cid, room, member, other, state, ui, messages, thread, keys } = f;
    state.g.room = { id: room, key: "b".repeat(43) };
    keys.setSecrets(Object.fromEntries([1, 3].map(i => [gid + ":" + i,
      { ...keys.sec(gid, i), room: state.g.room }])));
    const first = messages.chat[gid][0], direct = messages.chat[cid][0];
    delete messages.chat[gid];
    delete messages.chat[cid];

    const watches = new Map();
    const { setDb } = await import("/app-groups.js");
    setDb({
      collection: path => ({
        onSnapshot(receive, fail) {
          watches.set(path, { receive, fail });
          return () => watches.delete(path);
        },
      }),
    });
    const snapshot = rows => ({ docs: rows.map(row => ({ id: row.id, data: () => row })) });
    const listener = (which) => watches.get("groups/" + (which === "direct" ? cid : room) + "/messages");
    messages.syncRooms();
    watches.get("groups/" + cid + "/members").receive(snapshot([member, other]
      .map(id => ({ id, ...messages.chatMembers[cid][id] }))));
    const workspace = globalThis.__messagingView;
    const { el } = f;
    globalThis.__relayHistory = {
      fail(which) { listener(which).fail({ code: "unavailable" }); },
      read(which, known) {
        listener(which).receive(snapshot(known
          ? which === "direct" ? [direct] : [first, { ...first, id: "pay-reply", thread: "pay:fixture",
            text: "The review terms are ready to check." }]
          : []));
      },
      relay(open) {
        messages.messageRelayLinkChanged({ groups: { [room]: { open, loaded: true, retryAt: open ? 0 : 1 },
          [cid]: { open: true, loaded: true, retryAt: 0 } } });
        f.paint();
      },
      view(which) {
        document.activeElement?.blur();
        state.cid = which === "direct" ? cid : null;
        ui.tab = "messages";
        globalThis.__messagingView = which === "payment"
          ? () => el("div", { class: "page" }, thread.discussion({ id: "fixture" }))
          : workspace;
        f.paint();
      },
    };
    document.documentElement.dataset.theme = theme;
    f.paint();
  }, theme);
}

try {
  for (const [width, height, theme] of [[1440, 900, "dark"], [390, 844, "light"], [320, 667, "light"]]) {
    const context = await browser.newContext({ viewport: { width, height }, reducedMotion: "reduce" });
    const page = await context.newPage();
    page.setDefaultTimeout(7500);
    const errors = [];
    page.on("pageerror", error => errors.push(error.name));
    await mount(context, page, theme);
    const call = async (action, ...args) => {
      await page.evaluate(({ action, args }) => globalThis.__relayHistory[action](...args), { action, args });
      await settleOverview(page);
    };
    const capture = async name => {
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      await page.screenshot({ path: resolve(output, name + "-" + width + ".png"), fullPage: true,
        animations: "disabled", mask: [page.locator(".qr,.secret-link,.safety")], maskColor: "#343b45" });
    };
    const thread = page.locator(".messages-thread");
    const history = parent => parent.getByText("Message history unavailable.", { exact: true });
    const retained = parent => parent.getByText(/Showing previously read messages\. Latest shown · .+\d/);
    const pending = parent => parent.getByText("Loading messages…", { exact: true });
    const empty = parent => parent.getByText(/No messages (yet|about this payment yet)/);
    const assertState = async (area, state) => {
      const notice = state === "loading" ? pending(area) : state === "empty" ? empty(area)
        : state === "retained" ? retained(area) : history(area);
      if (!baseline || state === "empty") assert.ok(await notice.first().isVisible(), state);
    };

    await assertState(thread, "loading");
    await capture("wallet-loading");
    await call("fail", "wallet");
    await assertState(thread, "failed");
    if (!baseline) await thread.getByText(/Earlier messages may be missing/).waitFor();
    assert.equal(await empty(thread).count(), 0);
    await capture("wallet-first-failure");
    await call("read", "wallet", false);
    await assertState(thread, "empty");
    await call("fail", "wallet");
    assert.equal(await empty(thread).count(), baseline ? 1 : 0, "A stale empty read is not a checked empty thread");
    await call("read", "wallet", true);
    const teamMessage = thread.getByText("The studio payment is ready for a separate review.", { exact: true });
    assert.ok(await teamMessage.isVisible());
    const walletLog = thread.getByRole("log");
    await walletLog.focus();
    await call("fail", "wallet");
    assert.ok(await teamMessage.isVisible());
    assert.ok(await walletLog.evaluate(node => node === document.activeElement));
    await assertState(thread, "retained");
    await capture("wallet-retained-failure");

    await call("view", "payment");
    const discussion = page.locator(".chat-section");
    assert.ok(await discussion.getByText("The review terms are ready to check.", { exact: true }).isVisible());
    await assertState(discussion, "retained");
    await capture("discussion-retained-failure");
    await call("read", "wallet", false);
    await assertState(discussion, "empty");

    await call("view", "direct");
    await assertState(thread, "loading");
    await call("fail", "direct");
    await assertState(thread, "failed");
    if (baseline) assert.ok(await pending(thread).isVisible());
    else assert.equal(await pending(thread).count(), 0);
    await capture("direct-first-failure");
    await call("read", "direct", true);
    const directMessage = thread.getByText("I have the contact link. This is our direct relay chat.", { exact: true });
    assert.ok(await directMessage.isVisible());
    await thread.getByRole("textbox").fill("Synthetic unsent draft");
    await call("fail", "direct");
    assert.ok(await directMessage.isVisible());
    await assertState(thread, "retained");
    assert.equal(await thread.getByRole("textbox").inputValue(), "Synthetic unsent draft");
    await capture("direct-retained-failure");
    await call("read", "direct", false);
    await assertState(thread, "empty");
    await call("view", "wallet");
    assert.equal(await history(thread).count(), 0, "Read state stays with its own conversation");
    if (!baseline) {
      await call("relay", false);
      await assertState(thread, "failed");
      assert.equal(await empty(thread).count(), 0, "A checked empty snapshot is qualified while disconnected");
      await call("view", "payment");
      await assertState(discussion, "failed");
      await call("relay", true);
      assert.ok(await discussion.getByText("Checking for newer messages…", { exact: true }).isVisible());
      assert.equal(await empty(discussion).count(), 0, "Reopening the socket does not complete the history read");
      await capture("discussion-reconnecting");
      await call("view", "direct");
      await assertState(thread, "empty");
      await call("read", "wallet", false);
      await call("view", "payment");
      await assertState(discussion, "empty");
    }
    assert.deepEqual(errors, []);
    await context.close();
  }
  console.log("Relay message history checked for wallet, payment discussion and direct chat at 1440, 390 and 320 px.");
} finally {
  await browser.close();
}
