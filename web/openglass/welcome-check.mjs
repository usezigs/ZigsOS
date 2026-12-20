// Real page renderers and the real on-page art, with synthetic public state and no services.
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { browserName, browserOutput, launchTestBrowser } from "../../solspike/harness/browser-test.mjs";
import { overviewFixture, settleOverview } from "../../solspike/harness/overview-redesign-fixture.mjs";
import { paintedButtonContrast, welcomeContrast } from "../../solspike/harness/rendered-contrast.mjs";

process.chdir(fileURLToPath(new URL("../../", import.meta.url)));
const output = browserOutput("welcome"), records = [], checks = [], errors = [];
const browser = await launchTestBrowser();
const widths = process.env.ZIGS_BROWSER_SMOKE === "1" ? [320, 1024, 1440]
  : [320, 375, 390, 768, 1024, 1440, 1920];
const check = (pass, label) => { checks.push({ pass: !!pass, label }); };

async function home(page, theme) {
  await page.evaluate(async (theme) => {
    document.documentElement.dataset.theme = theme;
    const { state, ui } = await import("/app-state.js");
    (await import("/app-engine.js")).setZ({ normalizeAddress: (a) => a });
    (await import("/app-groups.js")).setDb({});
    Object.assign(state, { g: null, gid: null, groups: [] }); ui.tab = "overview";
    (await import("/app-loop.js")).draw();
  }, theme);
  await page.waitForFunction((theme) => document.querySelector(".zigs-openglass")
    ?.dataset.oguiAppearance === theme, theme);
  await page.locator(".home-hero-art").evaluate((n) => n.decode());
  await settleOverview(page);
}

async function visibleArt(page) {
  return page.evaluate(() => {
    const selector = document.querySelector(".home-scene-live")
      ? ".home-hero-portrait" : ".home-hero-art";
    const n = document.querySelector(selector), r = n?.getBoundingClientRect();
    return !!r?.width && !!r.height && n.checkVisibility({ checkOpacity: true })
      && getComputedStyle(n).objectFit === "contain";
  });
}

async function oneCase(width, theme) {
  const context = await browser.newContext({ viewport: { width, height: width === 320 ? 568 : width < 761 ? 844 : 1000 },
    colorScheme: theme, reducedMotion: "reduce" });
  const page = await context.newPage();
  page.on("pageerror", (e) => errors.push({ width, theme, message: e.message }));
  try {
    await overviewFixture(context, page);
    if (width === 390) {
      await page.evaluate(async () => {
        const { state, ui } = await import("/app-state.js");
        Object.assign(state, { g: null, gid: null, groups: [] }); ui.tab = "overview";
        (await import("/app-loop.js")).draw();
      });
      const start = page.locator('[data-key="welcome-create"]');
      check(await start.getAttribute("aria-busy") === "true" && await start.isEnabled()
        && await start.locator("[data-motion-busy-ring]").count() === 1,
      theme + ": a pending engine keeps the creation action available and busy");
      await settleOverview(page);
      const busyContrast = await paintedButtonContrast(page, start);
      check(busyContrast >= 4.5, theme + " pending Create glyph contrast " + busyContrast);
    }
    await home(page, theme);
    const label = `${width} ${theme}`;
    if (width === 768) {
      check(await page.evaluate(() => {
        const rail = document.querySelector(".side").getBoundingClientRect();
        const themes = [...document.querySelectorAll(".side-theme-btn")];
        return !document.querySelector(".side-collapse-btn").offsetWidth
          && themes.length === 3 && themes.every(item => {
            const box = item.getBoundingClientRect();
            return box.width >= 44 && box.height >= 44 && box.left >= rail.left
              && box.right <= rail.right && box.bottom <= innerHeight;
          });
      }), label + ": tablet rail keeps the logo clear and every theme reachable");
    }
    const results = await welcomeContrast(page, resolve(output, label.replace(" ", "-") + ".png"));
    records.push({ width, theme, results });
    check(results.length >= 6 && results.every((r) => r.pass)
      && await page.locator(".welcome-summary").isVisible(), label + ": readable welcome glyphs");
    check(await visibleArt(page), label + ": visible proportion-preserving on-page artwork");
    check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
      label + ": no horizontal overflow");
    const intro = await page.locator(".welcome-intro").boundingBox();
    const art = await page.locator(".welcome-brand").boundingBox();
    check(width <= 940 ? intro.y + intro.height <= art.y + 1 : intro.x + intro.width <= art.x + 1,
      label + ": dedicated portrait area does not overlap the controls");
    if (width === 320) {
      for (const name of ["Create a wallet", "Join with an invite", "Restore from a recovery file"]) {
        const rect = await page.getByRole("button", { name, exact: true }).boundingBox();
        check(rect.height >= 48 && rect.y >= 0 && rect.y + rect.height <= 568,
          label + ": " + name + " fits the first short viewport");
      }
    }
    if (width === 320 && theme === "light") {
      await negativeControls(page);
      await capabilityCopy(page);
    }
    if (width === 1440) await preferenceStates(page, theme);
    if (width === 320) await joinEntry(page, theme);
  } finally { await context.close(); }
}

async function joinEntry(page, theme) {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.getByRole("button", { name: "Join with an invite", exact: true }).press("Enter");
  await page.getByRole("heading", { name: "Join a wallet", exact: true }).waitFor();
  const link = page.getByRole("textbox", { name: "Invite link", exact: true });
  const guidance = await page.locator("#join-help").innerText();
  check(/private invite.*check the wallet and approval rule.*new device.*restore an existing one.*Keep the link private/.test(guidance),
    theme + ": Join explains what the invitation shows and both ways to continue");
  check(await link.evaluate(node => node === document.activeElement), theme + ": opening Join focuses the invite field");
  check(await link.evaluate((node) => {
    const targets = [node, document.querySelector("#join-help"), node.form.querySelector("button[type=submit]")];
    return targets.every((target) => {
      const box = target.getBoundingClientRect();
      return box.top >= 0 && box.bottom <= innerHeight
        && target.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
    });
  }), theme + ": the Join guidance, focused field and Review invitation appear together in the viewport");
  await settleOverview(page);
  await page.screenshot({ path: resolve(output, `join-320-${theme}.png`) });
}

async function preferenceStates(page, theme) {
  await page.evaluate(() => { delete document.documentElement.dataset.theme; });
  await page.waitForFunction((value) => document.querySelector(".zigs-openglass")
    ?.dataset.oguiAppearance === value, theme);
  check((await welcomeContrast(page)).every((r) => r.pass), theme + ": system appearance is readable");
  await page.getByRole("button", { name: "Create a wallet", exact: true }).hover();
  check((await welcomeContrast(page)).every((r) => r.pass), theme + ": hover keeps readable ink");
  await page.getByRole("button", { name: "Create a wallet", exact: true }).focus();
  await page.keyboard.press(browserName === "webkit" && process.platform === "darwin" ? "Alt+Tab" : "Tab");
  check(await page.getByRole("button", { name: "Join with an invite", exact: true })
    .evaluate(node => node === document.activeElement), theme + ": Tab reaches Join a wallet");
  check(await page.evaluate(() => getComputedStyle(document.activeElement).outlineStyle !== "none"),
    theme + ": keyboard focus is visible");
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.locator(".home-hero").hover();
  const portrait = page.locator(".welcome-brand");
  check(await portrait.evaluate(node => {
    const style = getComputedStyle(node);
    return style.animationName === "none" && style.backdropFilter === "none";
  }), theme + ": the material around the portrait stays still on pointer entry");
  await page.waitForTimeout(800);
  check(await visibleArt(page), theme + ": live artwork or its supported fallback is visible");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.waitForFunction(() => !document.querySelector(".home-scene-live"));
  check(await visibleArt(page), theme + ": reduced motion restores the visible still");
}

async function capabilityCopy(page) {
  for (const [file, expected] of [[false, "Each device connects through Tor"],
    [true, "Exchange encrypted setup files"]]) {
    await page.evaluate(async file => {
      globalThis.zigsTorWallet = { network: "mainnet" };
      if (file) globalThis.zigsFileSetup = {};
      (await import("/app-loop.js")).draw();
    }, file);
    check((await page.locator(".welcome-summary").textContent()).includes(expected),
      "320 light: " + expected + " capability copy remains visible");
    const recover = await page.getByRole("button", { name: "Restore from a recovery file", exact: true }).boundingBox();
    check(recover.y + recover.height <= 568, "320 light: longer capability copy gives Recovery room");
  }
  await page.evaluate(async () => {
    delete globalThis.zigsTorWallet;
    delete globalThis.zigsFileSetup;
    (await import("/app-loop.js")).draw();
  });
}

async function negativeControls(page) {
  // Mutate a same-origin linked sheet: exercise the production CSP without inline style tags.
  const add = rule => page.evaluate(rule => {
    const sheet = [...document.styleSheets].find(s => s.href?.endsWith('/setup-refinement.css'));
    const index = sheet.cssRules.length; sheet.insertRule(rule, index); return index;
  }, rule);
  const remove = index => page.evaluate(index => {
    [...document.styleSheets].find(s => s.href?.endsWith('/setup-refinement.css')).deleteRule(index);
  }, index);
  const ink = await add('.welcome-intro h1{color:white!important}');
  check((await welcomeContrast(page)).some((r) => !r.pass), 'negative control rejects unreadable ink');
  await remove(ink);
  const hidden = await add('.home-hero-art,.home-hero-portrait{opacity:0!important}');
  check(!await visibleArt(page), 'negative control rejects hidden on-page artwork');
  await remove(hidden);
}

try {
  for (const width of widths) for (const theme of ["dark", "light"]) await oneCase(width, theme);
  assert.equal(errors.length, 0, "No browser runtime errors");
  assert.ok(checks.every((c) => c.pass), "Welcome checks failed; inspect report.json");
  console.log(`${checks.length} welcome checks passed in ${browserName}`);
} finally {
  writeFileSync(resolve(output, "report.json"), JSON.stringify({ browser: browserName,
    checks, errors, records, method: "Composited local backdrop samples and actual glyph-parent ink." }, null, 2));
  await browser.close();
}
