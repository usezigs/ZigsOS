// Measure the visible window. A full-page screenshot alone can conceal a clipped action.
import assert from "node:assert/strict";
import { resolve } from "node:path";

export async function checkPlanWindow(page, name, output, { scrollableBody = false } = {}) {
  const original = page.viewportSize();
  // A 320px window with a classic scrollbar can leave only 305px for the sheet.
  const sizes = [[320,568], [390,844], [768,1024], [1280,720], [1440,900]];
  await page.setViewportSize({ width: 320, height: 568 });
  const overlay = await page.evaluate(() => document.documentElement.clientWidth === 320);
  if (overlay) sizes.push([305,568]);
  for (const [width, height] of sizes) {
    await page.setViewportSize({ width, height });
    const dialog = page.locator(".dialog.plan-window");
    await dialog.waitFor();
    const measurements = await dialog.evaluate((node) => {
      const bounds = node.getBoundingClientRect(), body = node.querySelector(".plan-window-body");
      const actions = node.querySelector(".dialog-actions").getBoundingClientRect();
      const form = node.querySelector("form");
      const top = body.scrollTop;
      body.scrollTop = body.scrollHeight;
      const end = body.lastElementChild.getBoundingClientRect().bottom;
      const hidden = end - Math.min(body.getBoundingClientRect().bottom, actions.top);
      body.scrollTop = top;
      return { x: bounds.left, y: bounds.top, right: bounds.right, bottom: bounds.bottom,
        overflow: body.scrollWidth - body.clientWidth, hidden,
        actions: actions.bottom, contentScroll: body.scrollHeight - body.clientHeight,
        formScroll: form.scrollHeight - form.clientHeight, width: document.body.scrollWidth };
    });
    const m = measurements;
    await page.screenshot({ path: resolve(output, name + "-" + width + "x" + height + ".png"),
      animations: "disabled" });
    const limits = [ -m.x, -m.y, m.right - width, m.bottom - height, m.width - width,
      m.actions - height, m.overflow, scrollableBody ? m.hidden : m.contentScroll, m.formScroll ];
    assert.ok(Math.max(...limits) <= 1,
      name + " " + width + "x" + height + " " + JSON.stringify(m));
  }
  await page.emulateMedia({ forcedColors: "active" });
  await page.setViewportSize({ width: 320, height: 568 });
  const action = page.locator(".plan-window .dialog-actions button:enabled").first();
  await action.focus();
  assert.ok(await action.evaluate((node) => document.activeElement === node));
  await page.emulateMedia({ forcedColors: "none" });
  await page.setViewportSize(original);
}

export async function checkInvoiceWindow(page, output) {
  await page.evaluate(async () => {
    const { planState } = await import("/app-plan-state.js");
    const { ui } = await import("/app-state.js");
    const walletId = "a0".repeat(10);
    ui.walletPlanKind = "individual"; ui.planCheckout = true;
    planState.resume = { kind: "individual", walletId, setup: { ...ui.createDraft,
      network: ui.net } };
    planState.invoice = { scope: "campaign", walletId, network: "devnet", status: "pending",
      id: "0".repeat(32), kind: "individual", amountLamports: "100000000", route: "zolana-private",
      receiver: "synthetic-private-destination", expiresAt: Date.now() + 60_000 };
    (await import("/app-loop.js")).draw();
  });
  await checkPlanWindow(page, "private-invoice", output);
  const checkout = page.getByRole("dialog", { name: "Plan checkout" });
  assert.equal(await checkout.getByRole("button", { name: "Create a wallet", exact: true }).count(),
    0);
  assert.ok(await checkout.getByText("Awaiting payment", { exact: true }).isVisible());
  await page.getByText("Private payment destination", { exact: true }).click();
  await page.getByText("synthetic-private-destination", { exact: true }).waitFor();
  await page.evaluate(async () => {
    const { planState } = await import("/app-plan-state.js");
    planState.invoice.checkResult = "pending";
    (await import("/app-loop.js")).draw();
  });
  await checkout.getByText("Awaiting confirmation", { exact: true }).waitFor();
  assert.equal(await checkout.getByText("Private payment destination").count(), 0);
  await page.evaluate(async () => {
    const { planState } = await import("/app-plan-state.js");
    const { ui } = await import("/app-state.js");
    planState.invoice = null; planState.resume = null;
    ui.walletPlanKind = "individual"; ui.planCheckout = false;
    (await import("/app-loop.js")).draw();
  });
}
