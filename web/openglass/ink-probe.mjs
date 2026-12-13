// Sample visible text in local fixtures only. A screenshot without glyphs preserves
// the actual backdrop underneath each run. Keep pixels and page content in memory.
function sampleText() {
  const fonts = [], small = [];
  const visible = node => node.checkVisibility({ opacityProperty: true, visibilityProperty: true })
    && !node.closest("[hidden],[inert],.sr-only,.visually-hidden") && node.getClientRects().length;
  const describe = node => node.tagName + "." + Array.from(node.classList).slice(0, 3).join(".");
  const targets = document.querySelectorAll("button,a[href],summary,[role=button],input,select,textarea");
  for (const node of targets) {
    if (!visible(node)) continue;
    const rect = node.getBoundingClientRect();
    if (Math.min(rect.width, rect.height) < 24)
      small.push([describe(node), Math.round(rect.width), Math.round(rect.height)]);
  }
  const collector = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let text = collector.nextNode(); text; text = collector.nextNode()) {
    const node = text.parentElement;
    if (!node || !text.nodeValue.trim() || !visible(node)) continue;
    if (node.closest("svg,[disabled],[aria-disabled=true],script,style,[aria-hidden=true]")) continue;
    const range = document.createRange();
    range.selectNodeContents(text);
    const rect = range.getClientRects()[0];
    if (!rect || rect.width < 5 || rect.height < 7 || rect.bottom > innerHeight - 2 || rect.top < 1)
      continue;
    const x = Math.floor(rect.left + rect.width / 2), y = Math.floor(rect.top + rect.height / 2);
    if (!node.contains(document.elementFromPoint(x, y))) continue;
    const style = getComputedStyle(node);
    let opacity = 1;
    for (let p = node; p; p = p.parentElement) opacity *= Number(getComputedStyle(p).opacity);
    const pixel = style.webkitTextFillColor || style.color;
    const size = parseFloat(style.fontSize), bold = Number(style.fontWeight) >= 700;
    const limit = size >= 24 || (bold && size >= 18.67) ? 3 : 4.5;
    fonts.push({ tag: describe(node), x, y, opacity, pixel, limit });
  }
  const key = "-webkit-text-fill-color";
  const values = [...document.querySelectorAll("body,body *")].filter(n => n instanceof HTMLElement)
    .map(n => [n, n.style.getPropertyValue(key), n.style.getPropertyPriority(key)]);
  globalThis.restoreInk = () => {
    for (const [node, value, priority] of values) node.style.setProperty(key, value, priority);
    delete globalThis.restoreInk;
  };
  for (const [node] of values) node.style.setProperty(key, "transparent", "important");
  return { small, fonts };
}

async function ratios({ fonts, shot }) {
  const canvas = document.createElement("canvas");
  canvas.width = innerWidth;
  canvas.height = innerHeight;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  const data = Uint8Array.from(atob(shot), c => c.charCodeAt(0));
  const bitmap = await createImageBitmap(new Blob([data], { type: "image/png" }));
  ctx.drawImage(bitmap, 0, 0);
  bitmap.close();
  const linear = n => n <= .04045 ? n / 12.92 : ((n + .055) / 1.055) ** 2.4;
  const luminance = (x, y) => {
    const [r, g, b] = ctx.getImageData(x, y, 1, 1).data;
    return .2126 * linear(r / 255) + .7152 * linear(g / 255) + .0722 * linear(b / 255);
  };
  const failed = [];
  for (const { x, y, pixel, opacity, limit, tag } of fonts) {
    const original = ctx.getImageData(x, y, 1, 1);
    const background = luminance(x, y);
    ctx.fillStyle = pixel;
    ctx.globalAlpha = opacity;
    ctx.fillRect(x, y, 1, 1);
    const ink = luminance(x, y);
    const ratio = (Math.max(ink, background) + .05) / (Math.min(ink, background) + .05);
    if (ratio < limit) failed.push([tag, Number(ratio.toFixed(2)), limit]);
    ctx.putImageData(original, x, y);
  }
  return failed;
}

export async function inspectInk(page) {
  const { small, fonts } = await page.evaluate(sampleText);
  let screenshot;
  try {
    screenshot = await page.screenshot({ scale: "css" });
  } finally {
    await page.evaluate(() => globalThis.restoreInk());
  }
  const failed = await page.evaluate(ratios, { fonts, shot: screenshot.toString("base64") });
  return { samples: fonts.length, small, failed };
}
