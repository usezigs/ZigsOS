// Model browser permission without showing system notifications or accessing a live conversation.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { browserOutput, launchTestBrowser } from "../../solspike/harness/browser-test.mjs";
import { overviewFixture, settleOverview } from "../../solspike/harness/overview-redesign-fixture.mjs";
import { installMessagingFixture } from "../../solspike/harness/messaging-redesign.mjs";

process.chdir(fileURLToPath(new URL("../../", import.meta.url)));
const baseline = process.env.ZIGS_NOTIFICATIONS_BASELINE === "1";
const waitingForPermission = baseline ? "Updating…" : "Waiting for permission…";
const blockedPermission = "Blocked by browser · allow in site settings";
const output = browserOutput(baseline ? "notifications-before" : "notifications-after");
const browser = await launchTestBrowser();
const context = await browser.newContext({ reducedMotion: "reduce" });
const page = await context.newPage();
page.setDefaultTimeout(6000);
const errors = [];
page.on("pageerror", error => errors.push(error.name));

async function capture(name, width) {
  await settleOverview(page);
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
  await page.screenshot({ path: resolve(output, `${name}-${width}.png`), fullPage: true, animations: "disabled" });
}

async function settings(theme, target = page) {
  await target.evaluate(async theme => {
    const { ui } = await import("/app-state.js");
    const { draw } = await import("/app-loop.js");
    globalThis.__messagingView = null;
    ui.tab = "settings";
    document.documentElement.dataset.theme = theme;
    draw();
  }, theme);
  await target.getByRole("region", { name: "This browser", exact: true }).waitFor();
}

try {
  if (baseline && process.env.ZIGS_NOTIFICATIONS_BEFORE_DIR) {
    for (const filename of ["app-settings-ui.js", "app-thread.js", "app-messages.js"]) {
      const source = await readFile(resolve(process.env.ZIGS_NOTIFICATIONS_BEFORE_DIR, filename), "utf8");
      await page.route(`**/${filename}`, route => route.fulfill({ body: source, contentType: "text/javascript" }));
    }
  }
  for (const [width, height, theme] of [[1440, 1000, "dark"], [390, 844, "light"]]) {
    await page.setViewportSize({ width, height });
    await overviewFixture(context, page, { messaging: true });
    await page.evaluate(async () => {
      const { ui } = await import("/app-state.js");
      ui.notify = false;
      localStorage.removeItem("zf-notify");
      const fixture = globalThis.notificationFixture = { permission: "default", requests: 0, notifications: 0 };
      Object.defineProperty(window, "Notification", { configurable: true, value: class {
        static get permission() { return fixture.permission; }
        static requestPermission() {
          fixture.requests++;
          return new Promise(resolve => { fixture.finish = permission => {
            fixture.permission = permission; resolve(permission);
          }; });
        }
        constructor() { fixture.notifications++; }
      } });
    });
    await settings(theme);
    const general = page.getByRole("region", { name: "This browser", exact: true });
    const enable = general.getByRole("button", { name: "Enable notifications", exact: true });
    await enable.focus(); await page.keyboard.press("Enter");
    await page.waitForFunction(() => globalThis.notificationFixture.requests === 1);
    await general.getByText(waitingForPermission, { exact: true }).waitFor();
    assert.equal(await enable.evaluate(element => element === document.activeElement), !baseline);
    if (!baseline) {
      assert.equal(await enable.getAttribute("aria-disabled"), "true");
      await page.keyboard.press("Enter");
      assert.equal(await page.evaluate(() => globalThis.notificationFixture.requests), 1);
    }
    await capture("pending-settings", width);
    await page.evaluate(() => globalThis.notificationFixture.finish("granted"));
    await general.getByText("Enabled", { exact: true }).waitFor();
    assert.equal(await page.evaluate(() => localStorage.getItem("zf-notify")), "1");
    const off = general.getByRole("button", { name: "Turn off notifications in Zigs", exact: true });
    assert.equal(await off.evaluate(element => element === document.activeElement), !baseline);
    await capture("granted-settings", width);

    if (!baseline) {
      await page.evaluate(() => { globalThis.notificationFixture.permission = "default"; });
      await settings(theme);
      await general.getByText(/then enable again to request browser permission/).waitFor();
    }

    await page.evaluate(() => { globalThis.notificationFixture.permission = "denied"; });
    await installMessagingFixture(page, "team", "after");
    await page.getByText("Privacy & conversation details", { exact: true }).click();
    const details = page.locator(".messages-details-body");
    if (baseline) {
      await details.getByRole("button", { name: "Notifications on", exact: true }).waitFor();
    } else {
      await details.getByText(blockedPermission, { exact: true }).waitFor();
      assert.equal(await details.getByRole("button", { name: "Notifications on", exact: true }).count(), 0);
    }
    await details.evaluate(element => { element.scrollTop = element.scrollHeight; });
    await capture("revoked-conversation", width);
    if (baseline) continue;

    const turnOff = details.getByRole("button", { name: "Turn off notifications in Zigs", exact: true });
    await turnOff.focus(); await page.keyboard.press("Enter");
    const blocked = details.getByRole("button", { name: "Enable notifications", exact: true });
    await blocked.waitFor();
    assert.equal(await blocked.getAttribute("aria-disabled"), "true");
    assert.equal(await blocked.evaluate(element => element === document.activeElement), true);
    assert.equal(await page.evaluate(() => localStorage.getItem("zf-notify")), "");

    await page.evaluate(() => { globalThis.notificationFixture.permission = "default"; });
    await settings(theme);
    await enable.focus(); await page.keyboard.press("Enter");
    await page.waitForFunction(() => globalThis.notificationFixture.requests === 2);
    await general.getByText(waitingForPermission, { exact: true }).waitFor();
    const browserStatus = general.locator("summary").filter({ hasText: "Browser status" });
    await browserStatus.focus();
    await page.evaluate(() => globalThis.notificationFixture.finish("default"));
    await general.getByRole("alert").getByText(/Notifications were not enabled/).waitFor();
    assert.equal(await browserStatus.evaluate(element => element === document.activeElement), true);
    await enable.focus(); await page.keyboard.press("Enter");
    await page.waitForFunction(() => globalThis.notificationFixture.requests === 3);
    await page.evaluate(() => globalThis.notificationFixture.finish("denied"));
    await general.getByText(blockedPermission, { exact: true }).waitFor();
    assert.equal(await enable.evaluate(element => element === document.activeElement), true);
    assert.equal(await enable.getAttribute("aria-disabled"), "true");
    assert.equal(await page.evaluate(() => localStorage.getItem("zf-notify")), "");
    assert.equal(await page.evaluate(() => globalThis.notificationFixture.notifications), 0);
    await capture("denied-settings", width);
  }
  if (!baseline) {
    await page.evaluate(() => { globalThis.notificationFixture.permission = "granted"; localStorage.setItem("zf-notify", "1"); });
    await overviewFixture(context, page, { messaging: true });
    const peer = await context.newPage();
    await overviewFixture(context, peer, { messaging: true });
    for (const target of [page, peer]) {
      await target.evaluate(() => {
        Object.defineProperty(window, "Notification", { configurable: true, value: class {
          static permission = "granted";
          static async requestPermission() { return "granted"; }
        } });
      });
      await settings("light", target);
      await target.getByRole("region", { name: "This browser", exact: true }).getByText("Enabled", { exact: true }).waitFor();
    }
    const toggle = peer.getByRole("button", { name: "Turn off notifications in Zigs" });
    await toggle.focus(); await peer.keyboard.press("Enter");
    await page.getByRole("region", { name: "This browser", exact: true }).getByText("Off in Zigs", { exact: true }).waitFor();
    assert.equal(await page.evaluate(async () => (await import("/app-state.js")).ui.notify), false);

    await page.evaluate(() => {
      Object.defineProperty(window, "Notification", { configurable: true, value: class {
        static permission = "default";
        static requestPermission() { return new Promise(resolve => {
          globalThis.finishEarlierPermission = () => { this.permission = "granted"; resolve("granted"); };
        }); }
      } });
    });
    await settings("light");
    await page.getByRole("button", { name: "Enable notifications" }).click();
    await page.waitForFunction(() => typeof finishEarlierPermission === "function");
    await peer.getByRole("button", { name: "Enable notifications" }).click();
    await page.waitForFunction(async () => (await import("/app-state.js")).ui.notify);
    await toggle.click();
    await page.waitForFunction(async () => !(await import("/app-state.js")).ui.notify);
    await page.evaluate(() => globalThis.finishEarlierPermission());
    await page.getByRole("region", { name: "This browser", exact: true }).getByText("Off in Zigs", { exact: true }).waitFor();
    assert.equal(await page.evaluate(() => localStorage.getItem("zf-notify")), "", "a late permission grant does not undo an opt-out");
    await peer.close();
  }
  assert.deepEqual(errors, []);
  console.log(baseline ? "Captured the notification focus and revoked permission baseline." : "Verified notification permission and focus in Settings and Messages.");
} finally {
  await browser.close();
}
