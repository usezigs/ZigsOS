// Exercise early entry before the app bundle, without a Worker, wallet or network.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { launchTestBrowser } from "../../solspike/harness/browser-test.mjs";

const source = path => readFileSync(new URL("../" + path, import.meta.url), "utf8");
const intro = source("index.html").split('<div id="openglass-root">')[0]
  .replace('<html lang="en">', '<html lang="en" data-wallet-relay="1">');
const browser = await launchTestBrowser();
const styles = ["design-system.css", "states.css", "setup-intro.css"];
const origin = "https://entry.example.invalid";

async function earlyPress(trigger) {
  const unchanged = await trigger.evaluate(button => {
    const shadow = () => getComputedStyle(button).boxShadow;
    const fire = (type, clientX = 0) => button.dispatchEvent(new PointerEvent(type,
      { bubbles: true, clientX, pointerType: "touch", isPrimary: true }));
    const rest = shadow();
    fire("pointerdown");
    const held = shadow();
    fire("pointermove", 3);
    if (shadow() !== held) return false;
    fire("pointermove", 8);
    if (shadow() !== rest) return false;
    fire("pointerdown");
    fire("pointercancel");
    return held !== rest && shadow() === rest && !button.hasAttribute("data-touch-press");
  });
  assert.ok(unchanged && await trigger.isVisible());
}

async function visit(width, theme, mode) {
  const page = await browser.newPage({ viewport: { width, height: 568 }, colorScheme: theme });
  const errors = [];
  page.on("pageerror", e => errors.push(e.name));
  page.setDefaultTimeout(5000);
  try {
    await page.route("**/*", route => {
      const url = new URL(route.request().url()), path = url.pathname.slice(1);
      if (url.origin !== origin) return route.abort();
      if (!path) return route.fulfill({ contentType: "text/html", body: intro });
      if (path === "setup-intro.js" || path === "theme.js")
        return route.fulfill({ contentType: "text/javascript", body: source(path) });
      if (styles.includes(path))
        return route.fulfill({ contentType: "text/css", body: source(path) });
      return route.abort();
    });
    await page.goto(origin);
    const dialog = page.locator("#setup-intro");
    const button = name => dialog.getByRole("button", { name, exact: true });
    const check = () => dialog.evaluate(node => {
      const items = [...node.querySelectorAll("button,h1,h2,p")].filter(x => x.offsetHeight);
      return node.scrollWidth <= node.clientWidth + 1 && items.every(el => {
        const { fontSize, lineHeight } = getComputedStyle(el);
        return el.clientWidth >= el.scrollWidth - 1 && parseFloat(lineHeight) >= parseFloat(fontSize);
      });
    });
    await dialog.waitFor();
    // Image requests are aborted by this fixture. The original fingerprint remains.
    const mark = dialog.locator(".intro-art svg use");
    assert.ok(await mark.isVisible() && await mark.evaluate(path => {
      const ridges = document.querySelector("#intro-ridges").getAttribute("d").match(/M/g);
      return ridges?.length === 49 && path.getBoundingClientRect().width > 100;
    }));
    if (mode === "large") await dialog.evaluate(node => {
      const texts = Array.from(node.querySelectorAll("button,h1,h2,p,span"));
      const sizes = texts.map(el => parseFloat(getComputedStyle(el).fontSize));
      texts.forEach((el, i) => { el.style.fontSize = sizes[i] * 2 + "px"; });
    });
    assert.ok(await check(), "cover at " + width + " " + mode);
    const trigger = button("Create a wallet");
    if (mode === "cancel") await earlyPress(trigger);
    await trigger.focus();
    if (mode === "cancel") {
      await page.keyboard.press("Enter");
      await page.keyboard.press("Enter");
      await page.keyboard.press("Tab");
      await page.keyboard.press("Tab");
      assert.ok(await button("Cancel").evaluate(async el => {
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        const box = el.getBoundingClientRect();
        const style = getComputedStyle(el);
        const ring = parseFloat(style.outlineOffset) + parseFloat(style.outlineWidth);
        return el === document.activeElement && ring > 0 && box.top >= ring
          && box.bottom + ring <= innerHeight;
      }), "Cancel focus ring inside the viewport");
    }
    await page.keyboard.down("Space");
    await dialog.evaluate(panel => {
      window.taken = [];
      const draw = () => {
        const value = panel.takeIntent(draw);
        if (value) window.taken.push(value);
      };
      draw();
    });
    assert.ok(await dialog.isVisible());
    await page.keyboard.up("Space");
    if (mode !== "cancel") {
      await button("My Team").waitFor();
      assert.ok(await check(), "options at " + width + " " + mode);
      await button("My Team").click();
    }
    await dialog.waitFor({ state: "detached" });
    assert.deepEqual(await page.evaluate(() => window.taken),
      [mode === "cancel" ? "refocus" : "shared"]);
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
}
try {
  for (const width of [320, 375, 390, 768, 1024, 1440, 1920]) {
    for (const theme of ["light", "dark"]) await visit(width, theme, "large");
  }
  for (const theme of ["light", "dark"]) await visit(320, theme, "cancel");
  await visit(390, "light", "cancel");
  await visit(1440, "dark", "cancel");
  console.log("Entry retains held Space and enlarged text at seven widths in both themes.");
} finally { await browser.close(); }
