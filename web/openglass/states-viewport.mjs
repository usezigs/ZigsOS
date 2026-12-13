import assert from "node:assert/strict";

export async function assertViewport(page, name) {
  const issues = await page.evaluate(() => {
    const report = [];
    if (document.documentElement.scrollWidth > innerWidth) report.push("document overflow");
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let text = walker.nextNode(); text; text = walker.nextNode()) {
      const parent = text.parentElement;
      if (!text.textContent.trim() || !parent?.checkVisibility()) continue;
      const style = getComputedStyle(parent);
      if (style.visibility === "visible" && style.clipPath !== "inset(50%)"
        && style.clip === "auto" && parseFloat(style.fontSize) < 11) {
        const container = parent.closest("[class], [id]");
        report.push("text below 11px in " + (container?.className || container?.id || parent.tagName));
      }
    }
    if (matchMedia("(pointer:coarse)").matches) {
      const controls = document.querySelectorAll("input:not([type=checkbox],[type=radio]),select,textarea");
      for (const input of controls) {
        if (input.getClientRects().length && parseFloat(getComputedStyle(input).fontSize) < 16) {
          report.push("input below 16px: " + (input.id || input.className));
        }
      }
    }
    const bar = document.querySelector(".tab-bar");
    if (bar?.getClientRects().length) {
      const style = getComputedStyle(bar), bounds = bar.getBoundingClientRect();
      const main = document.querySelector(".main");
      const inset = parseFloat(style.paddingBottom);
      // A floating bar needs room for both the controls and the gap under them.
      const offset = parseFloat(style.bottom);
      const clearance = innerHeight - bounds.top;
      if (!(offset >= 0) || Math.abs(innerHeight - bounds.bottom - offset) > 1
        || bounds.height + 1 < 56 + inset
        || parseFloat(getComputedStyle(main).paddingBottom) + 1 < clearance) {
        report.push("tab bar lacks safe-area or content clearance");
      }
    }
    return [...new Set(report)];
  });
  assert.deepEqual(issues, [], name);
}
