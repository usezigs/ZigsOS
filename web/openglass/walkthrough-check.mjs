// Exercise the actual guide and native scroller with a fixed educational amount.
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { browserName, browserOutput, launchTestBrowser } from "../../solspike/harness/browser-test.mjs";
import { overviewFixture, settleOverview } from "../../solspike/harness/overview-redesign-fixture.mjs";

process.chdir(fileURLToPath(new URL("../../", import.meta.url)));
const output = browserOutput("walkthrough-after");
const browser = await launchTestBrowser();
const cases = [[1440, 900, "dark", "no-preference"], [1440, 900, "light", "reduce"],
  [1024, 600, "dark", "no-preference"], [390, 568, "light", "no-preference"],
  [320, 568, "dark", "reduce"]];

function proof(story) {
  return story.evaluate(element => {
    const dialog = element.closest(".home-how-dialog");
    const button = element.querySelector('.hw-story-choice[aria-pressed="true"]');
    const toolbar = dialog.querySelector(".hw-toolbar").getBoundingClientRect();
    const selected = button.getBoundingClientRect();
    const chapter = element.querySelector('.hw-story-chapter[data-current="true"] h4').getBoundingClientRect();
    const scrollport = dialog.querySelector(".home-how-content").getBoundingClientRect();
    const properties = selector => {
      const node = element.querySelector(selector);
      const style = getComputedStyle(node);
      return { text: node.textContent, transform: style.transform, opacity: style.opacity };
    };
    return { selected: Number(element.dataset.step), focus: document.activeElement === button,
      clearOfToolbar: selected.top >= toolbar.bottom - 1,
      chapterVisible: chapter.top >= toolbar.bottom - 1 && chapter.bottom <= scrollport.bottom + 1,
      announcement: element.querySelector('[role="status"]').textContent,
      ticket: properties(".hw-story-ticket > strong"), network: properties(".hw-story-network"),
      ticketMotion: properties(".hw-story-ticket"), dialogTransform: getComputedStyle(dialog).transform };
  });
}

try {
  for (const [width, height, theme, reducedMotion] of cases) {
    const context = await browser.newContext({ viewport: { width, height }, reducedMotion });
    try {
      const page = await context.newPage();
      page.setDefaultTimeout(7000);
      const errors = [];
      page.on("pageerror", error => errors.push(error.message));
      await overviewFixture(context, page, { messaging: true });
      await page.evaluate(async theme => {
        document.documentElement.dataset.theme = theme;
        (await import("/app-how-zigs-works.js")).openHowZigsWorks();
      }, theme);
      const dialog = page.getByRole("dialog", { name: "How Zigs works" });
      await dialog.getByRole("button", { name: "A payment walkthrough" }).click();
      const story = dialog.locator(".hw-payment-story");
      const first = story.getByRole("button", { name: "Shares", exact: true });
      if (width === 320) {
        await dialog.locator('[data-key="hw-view-reference"]').focus();
        await first.evaluate(button => {
          const reader = button.closest(".home-how-content");
          reader.scrollTop += button.getBoundingClientRect().top - reader.getBoundingClientRect().top - 20;
        });
        await page.keyboard.press("Tab");
        const entry = await proof(story);
        assert.ok(entry.focus && entry.clearOfToolbar, "Tab reveals Shares below the toolbar");
      } else await first.focus();
      const start = await proof(story);
      for (const key of ["End", "Home", "End"]) await page.keyboard.press(key);
      await settleOverview(page);
      const end = await proof(story);
      assert.equal(end.selected, 3);
      assert.ok(end.focus && end.clearOfToolbar, "the focused Submit step stays readable and selected");
      assert.ok(end.chapterVisible, "the chosen chapter heading is visible with the selected control");
      assert.match(end.announcement, /Step 4 of 4/);
      assert.deepEqual(start.ticket, end.ticket);
      assert.deepEqual(start.network, end.network);
      assert.deepEqual(start.ticketMotion, end.ticketMotion);
      assert.equal(end.ticket.text, "0.25 ZEC");
      for (const sample of [start, end]) {
        assert.equal(sample.dialogTransform, "none");
        for (const element of [sample.ticket, sample.network, sample.ticketMotion]) {
          assert.equal(element.transform, "none");
          assert.equal(element.opacity, "1");
        }
      }
      await page.screenshot({ path: resolve(output, `${theme}-${width}-submit.png`), animations: "disabled" });
      if (width <= 900) {
        const reader = dialog.locator(".home-how-content");
        const position = await reader.evaluate(node => {
          node.scrollTop = node.scrollHeight;
          return node.scrollTop;
        });
        assert.ok(position > 0);
        const journeys = dialog.locator('[data-key="hw-view-journeys"]');
        const point = await journeys.evaluate(node => {
          const rect = node.getBoundingClientRect();
          const x = rect.left + rect.width / 2, y = rect.top + rect.height / 2;
          return node.contains(document.elementFromPoint(x, y)) ? { x, y } : null;
        });
        assert.ok(point, "Journeys is reachable without scrolling away from the payment");
        await page.mouse.click(point.x, point.y);
        await story.waitFor({ state: "hidden" });
        await dialog.getByRole("button", { name: "A payment walkthrough" }).click();
        await settleOverview(page);
        assert.ok(Math.abs(await reader.evaluate(node => node.scrollTop) - position) <= 1,
          "Returning to Payment restores the reading position");
      }
      if (width > 800 && height > 680) {
        await page.mouse.move(width * 0.75, height * 0.65);
        await page.mouse.wheel(0, -640);
        await page.waitForFunction(() => document.querySelector(".hw-payment-story").dataset.step !== "3");
        assert.equal(await page.evaluate(() => document.activeElement.textContent.trim().endsWith("Submit")), true);
      }
      await story.getByRole("button", { name: "Read the complete payment guide", exact: true }).press("Enter");
      await dialog.locator("#hw-reference").waitFor();
      assert.equal(await dialog.locator('#hw-tab-payments').getAttribute("aria-selected"), "true");
      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "detached" });
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  }
  console.log(`${browserName}: ${cases.length} walkthrough cases passed.`);
} finally { await browser.close(); }
