// Enlarged metric text in real renderers; synthetic public wallet facts, no wallet operations.
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { browserOutput, launchTestBrowser } from "../../solspike/harness/browser-test.mjs";
import { overviewFixture, settleOverview } from "../../solspike/harness/overview-redesign-fixture.mjs";

process.chdir(fileURLToPath(new URL("../../", import.meta.url)));
const output = browserOutput("security-text"), checks = [], errors = [];
const browser = await launchTestBrowser();
const check = (pass, label) => { checks.push({ pass: !!pass, label }); assert.ok(pass, label); };

async function metricFacts(page) {
  return page.locator(".security-metrics").evaluate((root) => {
    const bounds = root.getBoundingClientRect();
    const rows = [...root.children].map((row) => {
      const label = row.querySelector("dt").getBoundingClientRect();
      const value = row.querySelector("dd").getBoundingClientRect();
      const separate = label.right <= value.left + 1 || label.bottom <= value.top + 1;
      const words = [...row.querySelectorAll("dt,dd:not(.security-metric-detail)")].flatMap((node) => {
        const text = node.firstChild;
        if (text?.nodeType !== Node.TEXT_NODE) return [];
        return [...text.textContent.matchAll(/[A-Za-z]{3,}/g)].map((match) => {
          const range = document.createRange();
          range.setStart(text, match.index); range.setEnd(text, match.index + match[0].length);
          const rects = [...range.getClientRects()];
          return rects.length === 1 && rects[0].left >= bounds.left - 1
            && rects[0].right <= bounds.right + 1;
        });
      });
      return separate && words.length > 0 && words.every(Boolean);
    });
    return { rows, fits: root.scrollWidth <= root.clientWidth + 1 };
  });
}

async function oneCase(width, theme, scale) {
  const context = await browser.newContext({ viewport: { width, height: 844 },
    reducedMotion: "reduce", colorScheme: theme });
  const page = await context.newPage();
  page.on("pageerror", (e) => errors.push(e.message));
  try {
    await overviewFixture(context, page, { messaging: true });
    await page.evaluate(async ({ theme, scale }) => {
      document.documentElement.dataset.theme = theme;
      (await import("/app-state.js")).ui.tab = "recovery";
      (await import("/app-loop.js")).draw();
      await new Promise((done) => requestAnimationFrame(done));
      const sizes = [...document.querySelectorAll(".security-dashboard,.security-dashboard *")]
        .map((node) => ({ node, font: parseFloat(getComputedStyle(node).fontSize),
          line: parseFloat(getComputedStyle(node).lineHeight) }));
      for (const { node, font, line } of sizes) {
        node.style.fontSize = font * scale + "px";
        if (Number.isFinite(line)) node.style.lineHeight = line * scale + "px";
      }
    }, { theme, scale });
    await settleOverview(page);
    const label = `${width} ${theme} ${scale * 100}% text`;
    await page.screenshot({ path: resolve(output, `${width}-${theme}-${scale}.png`), fullPage: true });
    if (width === 320 && scale === 2) await page.locator(".security-overview").screenshot({
      path: resolve(output, `${width}-${theme}-metrics.png`) });
    const facts = await metricFacts(page);
    check(facts.rows.length === 3 && facts.rows.every(Boolean), label + ": whole metric words without collisions");
    check(facts.fits, label + ": metrics fit their container");
    const action = page.locator(".security-primary");
    await action.scrollIntoViewIfNeeded(); await action.focus();
    check(await action.evaluate((n) => n === document.activeElement && n.checkVisibility()),
      label + ": primary action remains reachable and focusable");
    if (width === 320 || width === 1440) {
      const files = page.locator("#security-files");
      await files.locator(":scope > summary").press("Enter");
      const overview = files.locator(".security-explainer").filter({ hasText: "What the progress can tell you" });
      await overview.locator("summary").press("Enter");
      check(await overview.getByText("File check in this browser", { exact: true }).isVisible()
        && await overview.getByText("Report from another device", { exact: true }).isVisible(),
      label + ": the accessible disclosure separates the two sources of evidence");
      const body = await overview.innerText();
      check(/save and restore records/i.test(body) && /at that time/i.test(body)
        && /signed reports/i.test(body) && /can change after a check/i.test(body),
      label + ": the explanation retains file-check and self-report limits");
      const fit = await overview.evaluate(node => ({
        disclosure: node.scrollWidth, container: node.clientWidth,
        page: document.documentElement.scrollWidth, viewport: innerWidth,
        over: [...document.querySelectorAll(".security-dashboard *")].filter(element => {
          const box = element.getBoundingClientRect();
          return box.width && box.right > innerWidth + 1;
        }).slice(0, 8).map(element => ({
          tag: element.tagName, key: element.getAttribute("data-key"), class: element.className,
          width: getComputedStyle(element).width, minWidth: getComputedStyle(element).minWidth,
          wrap: getComputedStyle(element).whiteSpace,
        })),
      }));
      check(fit.disclosure <= fit.container + 1 && fit.page <= fit.viewport + 1,
        label + ": the expanded explanation fits its container and page " + JSON.stringify(fit));
      const artwork = overview.locator(".recovery-evidence-art");
      check(await artwork.count() === 2 && await artwork.evaluateAll(nodes => nodes.every(node =>
        node.getAttribute("aria-hidden") === "true" && node.getAnimations().length === 0)),
      label + ": the source illustrations are decorative and still");
      if (scale === 2) {
        await page.evaluate(() => window.scrollTo(0, 0));
        await page.screenshot({ path: resolve(output, `evidence-${width}-${theme}-${scale}.png`), fullPage: true });
      } else await overview.screenshot({ path: resolve(output, `evidence-${width}-${theme}-${scale}.png`) });
      if (width === 320 && scale === 1) {
        await page.emulateMedia({ forcedColors: "active" });
        check(await artwork.evaluateAll(nodes => nodes.every(node => {
          const style = getComputedStyle(node);
          return style.display === "none" || (style.maskImage !== "none" && style.color === style.backgroundColor);
        })) && await overview.innerText() === body,
        label + ": forced colors retain the complete evidence explanation");
      }
      await artwork.evaluateAll(nodes => nodes.forEach(node => { node.style.display = "none"; }));
      check(await overview.innerText() === body, label + ": all evidence remains readable without artwork");
    }
  } finally { await context.close(); }
}

try {
  for (const width of [320, 375, 390]) for (const theme of ["dark", "light"])
    for (const scale of [1, 2]) await oneCase(width, theme, scale);
  for (const theme of ["dark", "light"]) await oneCase(1440, theme, 1);
  check(errors.length === 0, "no browser runtime errors");
  console.log(`${checks.length} Security text checks passed`);
} finally {
  writeFileSync(resolve(output, "report.json"), JSON.stringify({ checks, errors,
    scope: "Computed 100%/200% text enlargement; desktop engine only, not OS text scale certification." }, null, 2));
  await browser.close();
}
