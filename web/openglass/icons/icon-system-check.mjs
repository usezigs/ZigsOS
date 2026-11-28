import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { chromium } from "playwright";
import { standaloneIcon } from "./export.mjs";
import { ICON_NAMES, resolveIconName } from "./model.js";
import { ICON_PATHS } from "./paths.js";

const exact = `shield shield-off vault lock lock-open send receive swap devices signers
  approve approve-pending recovery copy check activity network settings home chevron-right
  chevron-down back close plus minus menu search info warning external refresh download qr
  eye eye-off bell address-book key clock more`.split(/\s+/);
const optical = ["shield", "vault", "lock", "devices", "approve", "network", "settings", "qr"];
const design = await readFile(new URL("../../design-system.css", import.meta.url), "utf8");
const iconCSS = await readFile(new URL("./icons.css", import.meta.url), "utf8");

function declarations(selector) {
  const source = design.slice(design.indexOf(selector));
  assert.ok(source.startsWith(selector), selector);
  return source.slice(source.indexOf("{") + 1, source.indexOf("}"))
    .split(";").map(rule => rule.trim()).filter(Boolean).sort();
}

function checkDrawing(name, drawing) {
  assert.ok(Object.isFrozen(drawing));
  assert.ok(drawing.length > 0 && drawing.length <= 3, name);
  assert.ok(drawing.filter(path => path.accent).length <= 1, name);
  for (const path of drawing) {
    assert.ok(Object.isFrozen(path), name);
    assert.match(path.d, /^M[\dA-Za-z.\s-]+$/, name);
    assert.doesNotMatch(path.d, /\.\d{3,}/, name);
    if (path.opacity !== undefined) assert.equal(path.opacity, .4, name);
  }
}

async function checkAssets() {
  assert.deepEqual(ICON_NAMES, exact);
  for (const name of optical) assert.ok(ICON_PATHS[name].size16, name);
  for (const name of ICON_NAMES) {
    assert.equal(resolveIconName(name), name);
    const entry = ICON_PATHS[name];
    assert.ok(Object.isFrozen(entry), name);
    Object.values(entry).forEach(drawing => checkDrawing(name, drawing));
    const file = await readFile(new URL(`./svg/${name}.svg`, import.meta.url), "utf8");
    assert.equal(file, standaloneIcon(name), `${name}: stale standalone SVG`);
    assert.doesNotMatch(file, /<(?:filter|image|mask|style|linearGradient)\b|#[0-9a-f]{3,8}/i);
  }
  const files = await readdir(new URL("./svg/", import.meta.url));
  assert.deepEqual(files.sort(), exact.map(name => `${name}.svg`).sort());
}

const browserEntry = `
  import React from "react";
  import { createRoot } from "react-dom/client";
  import { createIcon, ICON_NAMES, ZigsIcon } from "./index.js";
  globalThis.createZigsIcon = createIcon;
  for (const theme of ["dark", "light"]) {
    const panel = document.querySelector('[data-theme-sample="' + theme + '"] .sheet');
    for (const name of ICON_NAMES) {
      const cell = document.createElement("div");
      cell.className = "sample";
      const caption = document.createElement("span");
      caption.textContent = name;
      const button = document.createElement("button");
      button.setAttribute("aria-label", name + " example");
      button.append(createIcon(name, { size: 16 }));
      cell.append(button, caption);
      panel.append(cell);
    }
  }
  const root = createRoot(document.querySelector("#react"));
  root.render(<ZigsIcon name="network" size={20} />);
`;

async function fixture(page) {
  await page.setContent(`<!doctype html><style>
    ${design.replace(/^@import[^;]+;/, "")}
    ${iconCSS}
    body { margin: 0; font: 13px system-ui, sans-serif; }
    #openglass-root { display: grid; grid-template-columns: 1fr 1fr; }
    section { padding: 24px; }
    h2 { font-weight: 500; margin: 0 0 16px; }
    [data-theme-sample="dark"] { background: #0c0c0c; color: #f4f3f0; }
    [data-theme-sample="light"] { background: #ffffff; color: #202020; }
    .sheet { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 8px; }
    .sample { min-height: 42px; display: grid; justify-items: center; gap: 4px; }
    .sample > span { font-size: 11px; white-space: nowrap; }
    button { all: unset; display: grid; place-items: center; }
  </style>
  <div id="openglass-root">
    <section data-theme-sample="dark"><h2>Dark · 16 px</h2><div class="sheet"></div></section>
    <section data-theme-sample="light"><h2>Light · 16 px</h2><div class="sheet"></div></section>
  </div><div id="react"></div>`);
  const bundle = await build({
    stdin: {
      contents: browserEntry, loader: "jsx",
      resolveDir: fileURLToPath(new URL(".", import.meta.url)),
    },
    bundle: true, write: false, define: { "process.env.NODE_ENV": '"production"' },
  });
  await page.addScriptTag({ content: bundle.outputFiles[0].text });
  await page.locator("#react svg").waitFor();
}

async function checkRendering(page) {
  for (const name of ICON_NAMES) {
    const buttons = page.getByRole("button", { name: `${name} example`, exact: true });
    assert.equal(await buttons.count(), 2);
    assert.equal(await buttons.locator(`.symbol.zi[data-icon="${name}"][aria-hidden=true]`).count(), 2);
  }
  const issues = await page.locator("#openglass-root svg").evaluateAll(nodes => nodes.flatMap(svg => {
    const { width, height } = svg.getBoundingClientRect();
    const color = getComputedStyle(svg).color;
    const paths = [...svg.querySelectorAll("path")];
    return paths.filter(path => {
      const style = getComputedStyle(path);
      if (width !== 16 || height !== 16 || svg.getAttribute("viewBox") !== "0 0 24 24") return true;
      if (path.hasAttribute("stroke")) return style.strokeWidth !== "1.5px" || style.stroke !== color;
      return style.fill !== color;
    }).map(path => path.outerHTML);
  }));
  assert.deepEqual(issues, []);
  const native = await page.evaluate(() => globalThis.createZigsIcon("network", { size: 20 }).outerHTML);
  const react = await page.locator("#react .zi").evaluate(el => el.outerHTML);
  assert.equal(react, native);
}

async function checkStyles(page) {
  assert.equal(await page.evaluate(() => {
    const { style } = document.documentElement;
    style.removeProperty("--ember");
    return getComputedStyle(document.documentElement).getPropertyValue("--ember");
  }), "#e78b50");
  await page.evaluate(() => { document.documentElement.dataset.theme = "light"; });
  assert.equal(await page.locator("html").evaluate(el => {
    return getComputedStyle(el).getPropertyValue("--ember");
  }), "#a8501a");
  const accent = page.locator("#react [data-accent]");
  await page.locator("#react").evaluate(el => { el.dataset.attention = ""; });
  assert.equal(await accent.evaluate(el => getComputedStyle(el).fill), "rgb(168, 80, 26)");
  await page.emulateMedia({ forcedColors: "active" });
  assert.equal(await page.locator("html").evaluate(el => {
    return getComputedStyle(el).getPropertyValue("--ember");
  }), "Highlight");
}

async function checkMotion(page) {
  await page.locator("body").evaluate(body => {
    const copy = document.createElement("span");
    copy.className = "zi-copy is-copied";
    copy.append(globalThis.createZigsIcon("copy"), globalThis.createZigsIcon("check"));
    body.append(copy);
    const states = [
      ["approve", "zi-approval-enter"], ["lock-open", "zi-unlock"],
      ["swap", "zi-flipped"], ["refresh", "zi-refreshing"],
    ];
    for (const [name, state] of states) {
      const icon = globalThis.createZigsIcon(name);
      icon.classList.add(state);
      body.append(icon);
    }
  });
  const animated = [
    [".zi-copy [data-part=draw]", "zi-draw"],
    [".zi-approval-enter [data-part=stamp-cover]", "zi-stamp"],
    [".zi-unlock [data-part=shackle]", "zi-unlock"],
    [".zi-refreshing > svg", "zi-refresh"],
  ];
  for (const [selector, animation] of animated) {
    assert.equal(await page.locator(selector).evaluate(el => getComputedStyle(el).animationName),
      animation);
  }
  await page.locator(".zi-refreshing").evaluate(el => el.classList.remove("zi-refreshing"));
  assert.equal(await page.locator("body > [data-zi-name=refresh] svg")
    .evaluate(el => getComputedStyle(el).animationName), "none");
  await page.emulateMedia({ reducedMotion: "reduce" });
  for (const [selector] of animated.slice(0, -1)) {
    assert.equal(await page.locator(selector).evaluate(el => getComputedStyle(el).animationName),
      "none");
  }
  assert.equal(await page.locator(".zi-copy [data-zi-name=check]")
    .evaluate(el => getComputedStyle(el).opacity), "1");
  assert.equal(await page.locator(".zi-flipped [data-part=swap-top]")
    .evaluate(el => getComputedStyle(el).transform), "matrix(1, 0, 0, 1, 0, 9)");
}

assert.deepEqual(declarations(':root[data-theme="light"]'), declarations(':root:not([data-theme="dark"])'));
await checkAssets();
console.log(`Checked light-theme declaration parity and ${ICON_NAMES.length} SVG exports`);

const browser = await chromium.launch();
try {
  for (const deviceScaleFactor of [1, 2]) {
    const page = await browser.newPage({
      viewport: { width: 920, height: 600 }, deviceScaleFactor, colorScheme: "dark",
      reducedMotion: "no-preference",
    });
    await fixture(page);
    await checkRendering(page);
    if (process.argv[2]) {
      const path = resolve(process.argv[2], `zigs-icons-16-${deviceScaleFactor}x.png`);
      await page.locator("#openglass-root").screenshot({ path });
    }
    await checkStyles(page);
    await page.emulateMedia({ forcedColors: "none" });
    await checkMotion(page);
    await page.close();
  }
  console.log("Chromium: renderer parity, accessibility, theme colors, motion and 16px icons at 1x/2x");
} finally {
  await browser.close();
}
