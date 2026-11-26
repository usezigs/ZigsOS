// Local artwork derived from the existing public wallet display descriptor.
const SIZE = 320;
const MATERIALS = new WeakMap();

const PALETTES = [
  { dark: "#171819", light: "#e9dcc8" },
  { dark: "#1e1b18", light: "#dfd4c1" },
  { dark: "#15191d", light: "#f1e7d6" },
];
const INLAYS = ["#b46f4e", "#4d7898", "#63866c", "#9d515a"];

const TIERS = {
  "Common Identity": {
    label: "Common",
    patterns: [
      { name: "Sweep", curve: "diagonal", widths: [.13, .29, .18, .11] },
      { name: "Tide", curve: "wave", widths: [.21, .17, .25, .13] },
      { name: "Twin", curve: "arc", widths: [.27, .08, .26] },
    ],
  },
  "Uncommon Identity": {
    label: "Uncommon",
    patterns: [
      { name: "Contour", curve: "vertical", widths: [.18, .10, .27, .14] },
      { name: "Current", curve: "current", widths: [.25, .09, .11, .12, .08] },
      { name: "Sash", curve: "wave", widths: [.12, .42, .10] },
    ],
  },
  "Rare Identity": {
    label: "Rare",
    patterns: [
      { name: "Fork", curve: "arc", widths: [.23, .27, .15, .09], fork: 1 },
      { name: "Fan", curve: "fan", widths: [.20, .12, .16, .23] },
      { name: "Crosswind", curve: "vertical", widths: [.34, .07, .21, .08], fork: 2 },
    ],
  },
  "Epic Identity": {
    label: "Elite",
    patterns: [
      { name: "Confluence", curve: "fan", widths: [.18, .24, .17], fork: 1 },
      { name: "Spur", curve: "diagonal", widths: [.13, .45, .12], fork: 1 },
      { name: "Crest", curve: "crest", widths: [.15, .25, .15, .15], fork: 1 },
    ],
  },
};
const ACCENT_CUTOFFS = {
  Common: [.45, .90, .98, 1],
  Uncommon: [.10, .42, .91, 1],
  Rare: [0, .10, .65, 1],
  Elite: [0, .10, .50, 1],
};

/** Preserve the existing SHA-256 digest and tier. Only artwork parameters vary. */
export function describeWalletLeather(descriptor) {
  const tier = Object.hasOwn(TIERS, descriptor?.traits?.rarity) && TIERS[descriptor.traits.rarity];
  if (!tier || !/^[0-9a-f]{64}$/.test(descriptor.digest)) return null;
  const bytes = descriptor.digest.match(/.{2}/g).map(byte => Number.parseInt(byte, 16));
  const pattern = tier.patterns[bytes[15] % tier.patterns.length];
  const accentCount = ACCENT_CUTOFFS[tier.label].findIndex(cutoff => bytes[16] / 256 < cutoff);
  const palette = PALETTES[bytes[17] % PALETTES.length];
  const accent = INLAYS[bytes[18] % INLAYS.length];
  const accentBands = Object.freeze(pattern.widths
    .map((_, index) => index)
    .sort((left, right) => bytes[20 + left] - bytes[20 + right])
    .slice(0, accentCount));
  return Object.freeze({
    digest: descriptor.digest, tier: tier.label, family: pattern.name, accentCount,
    pattern, palette, accent, accentBands, mirror: bytes[19] % 2 === 0,
    ivory: bytes[26] % 4 === 0, phase: bytes[25] / 255, lift: (bytes[27] / 255 - .5) * .22,
  });
}

function image(doc, src) {
  return new Promise(resolve => {
    const asset = doc.createElement("img");
    asset.onload = () => resolve(asset);
    asset.onerror = () => resolve(null);
    asset.src = src;
  });
}

/** Each document loads the two shared small material images at most once. */
export function loadWalletLeatherMaterials(doc = document) {
  if (!MATERIALS.has(doc)) {
    MATERIALS.set(doc, Promise.all([
      image(doc, "/assets/wallet-identity/pebbled-leather.png"),
      image(doc, "/assets/brand/rail-zebra.png"),
    ]).then(([texture, logo]) => {
      if (!logo) return { texture, thread: null };
      const thread = doc.createElement("canvas");
      thread.width = logo.naturalWidth;
      thread.height = logo.naturalHeight;
      const ctx = thread.getContext("2d");
      if (!ctx) return { texture, thread: null };
      ctx.drawImage(logo, 0, 0);
      ctx.globalCompositeOperation = "source-in";
      const floss = ctx.createLinearGradient(0, 0, 30, thread.height);
      floss.addColorStop(0, "#f8ead0");
      floss.addColorStop(1, "#c7ad87");
      ctx.fillStyle = floss;
      ctx.fillRect(0, 0, thread.width, thread.height);
      ctx.globalCompositeOperation = "source-atop";
      ctx.fillStyle = "rgba(49,33,24,.22)";
      for (let y = 2; y < thread.height; y += 4) ctx.fillRect(0, y, thread.width, 1);
      return { texture, thread };
    }));
  }
  return MATERIALS.get(doc);
}

function fill(ctx, path, color) {
  ctx.fillStyle = color;
  ctx.fill(path);
}

function line(ctx, path, color, width) {
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.stroke(path);
}

function gradient(ctx, start, end, stops) {
  const paint = ctx.createLinearGradient(...start, ...end);
  stops.forEach(([at, color]) => paint.addColorStop(at, color));
  return paint;
}

function box(Path, x, y, width, height, radius) {
  const path = new Path();
  path.roundRect(x, y, width, height, radius);
  return path;
}

function grain(ctx, texture, alpha, y = 0) {
  if (!texture) return;
  ctx.save();
  ctx.globalCompositeOperation = "soft-light";
  ctx.globalAlpha = alpha;
  const height = texture.naturalHeight;
  for (let top = y; top < SIZE; top += height) ctx.drawImage(texture, 0, top);
  ctx.restore();
}

function back(ctx, Path, art, materials) {
  const shell = box(Path, 18, 59, 284, 205, 27);
  ctx.save();
  ctx.shadowColor = "rgba(0,0,0,.49)";
  ctx.shadowBlur = 15;
  ctx.shadowOffsetY = 8;
  fill(ctx, shell, "#111212");
  ctx.restore();
  fill(ctx, shell, gradient(ctx, [76, 55], [125, 275], [
    [0, "#4f4a45"], [.03, "#82817b"], [.052, "#282929"],
    [.28, "#151415"], [1, "#09090a"],
  ]));
  line(ctx, shell, "#1a1919", 2);
  const interior = box(Path, 26, 68, 268, 184, 21);
  fill(ctx, interior, gradient(ctx, [40, 65], [184, 258], [
    [0, "#101113"], [.12, "#252628"], [.65, "#0e1011"], [1, "#050607"],
  ]));
  ctx.save();
  ctx.clip(interior);
  grain(ctx, materials.texture, .59);
  ctx.restore();
  line(ctx, interior, "rgba(0,0,0,.7)", 1.8);
  line(ctx, new Path("M35 78 Q41 69 56 69 H273"), "rgba(255,242,226,.28)", 1.5);

  // A narrow continuation of the facing along the rolled leather spine.
  const spine = new Path("M20 84 Q26 74 42 78 L50 90 L54 241 L23 244 Z");
  ctx.save();
  ctx.clip(spine);
  ctx.fillStyle = art.ivory ? art.palette.light : art.palette.dark;
  ctx.fillRect(18, 71, 43, 184);
  const stripe = art.ivory ? art.palette.dark : art.palette.light;
  for (let y = 89; y < 246; y += 32) {
    fill(ctx, new Path(`M18 ${y} Q38 ${y + 13} 55 ${y + 15} v12 Q36 ${y + 26} 18 ${y + 14} Z`), stripe);
  }
  grain(ctx, materials.texture, .62);
  fill(ctx, spine, gradient(ctx, [18, 90], [54, 90], [
    [0, "rgba(0,0,0,.56)"], [.6, "rgba(255,255,255,.10)"], [1, "rgba(0,0,0,.60)"],
  ]));
  ctx.restore();
}

function card(ctx, Path) {
  const metal = box(Path, 51, 84, 226, 133, 12);
  ctx.save();
  ctx.shadowColor = "rgba(0,0,0,.65)";
  ctx.shadowBlur = 11;
  ctx.shadowOffsetY = 4;
  fill(ctx, metal, "#222426");
  ctx.restore();
  fill(ctx, metal, gradient(ctx, [54, 84], [227, 215], [
    [0, "#777778"], [.19, "#45474b"], [.52, "#27292c"], [.85, "#3d3d40"], [1, "#151719"],
  ]));
  line(ctx, metal, gradient(ctx, [50, 83], [271, 216], [
    [0, "#d7d2ca"], [.26, "#8b8986"], [.63, "#424448"], [1, "#787479"],
  ]), 1.3);
  line(ctx, new Path("M63 88 H265"), "rgba(255,251,242,.22)", .7);
}

function centerline(curve, t, middle, phase) {
  switch (curve) {
    case "diagonal": return (t - .54) * -.64 + Math.sin(t * Math.PI * 2 + phase) * .065;
    case "current": return (t - .43) * .52 + Math.sin(t * Math.PI * 2 + phase) * .06;
    case "wave": return Math.sin((t * 1.15 + .1) * Math.PI * 2 + phase) * .22 - (t - .5) * .22;
    case "arc": return -Math.sin(t * Math.PI) * .39 + (t - .55) * .18 + .18;
    case "vertical": return Math.sin((t * 1.2 + .15) * Math.PI + phase) * .15 - (t - .5) * .19;
    case "fan": return (t - .5) * (-.49 + middle * .61) + Math.sin(t * Math.PI + phase) * .22;
    case "crest": return Math.sin((t * 1.4 + middle * .26) * Math.PI) * -.34 + .13;
    default: return 0;
  }
}

function bandCenter(art, index, t) {
  const middle = (index + 1) / (art.pattern.widths.length + 1);
  const phase = (art.phase - .5) * 1.8 + index * .08;
  return middle + art.lift + centerline(art.pattern.curve, t, middle, phase);
}

function stripePoint(art, index, t, edge, gap) {
  const widths = art.pattern.widths;
  const vertical = art.pattern.curve === "vertical";
  const center = bandCenter(art, index, t);
  const taper = .68 + .61 * Math.sin(Math.PI * (t + .16 + index * .10)) ** 2;
  const neighbor = index + edge;
  const room = neighbor < 0 || neighbor >= widths.length
    ? .3 : (Math.abs(bandCenter(art, neighbor, t) - center) - .034) / 2;
  const halfWidth = Math.min(widths[index] * .5 * taper, room);
  const split = Math.max(0, t - .30) ** 1.6;
  const inset = gap ? .025 * split + edge * Math.min(.105 * split, halfWidth * .49)
    : edge * halfWidth;
  const u = center + inset;
  const cross = vertical ? u : t;
  const x = art.mirror ? 1 - cross : cross;
  const y = vertical ? t : u;
  return [22 + x * 276, 157 - x * 49 + y * (102 + x * 47)];
}

function band(Path, art, index, gap = false) {
  const path = new Path();
  const start = gap ? .30 : -.16;
  const step = (1.18 - start) / 32;
  for (let point = 0; point <= 32; point++) {
    const coordinate = stripePoint(art, index, start + point * step, 1, gap);
    if (point === 0) path.moveTo(...coordinate);
    else path.lineTo(...coordinate);
  }
  for (let point = 32; point >= 0; point--)
    path.lineTo(...stripePoint(art, index, start + point * step, -1, gap));
  path.closePath();
  return path;
}

function stitchedMark(ctx, Path, materials) {
  const patch = box(Path, 223, 174, 57, 62, 15);
  ctx.save();
  ctx.shadowColor = "rgba(0,0,0,.65)";
  ctx.shadowBlur = 7;
  ctx.shadowOffsetY = 3;
  fill(ctx, patch, "#151415");
  ctx.restore();
  fill(ctx, patch, gradient(ctx, [223, 173], [273, 236], [
    [0, "#35312f"], [.46, "#211d1b"], [1, "#101112"],
  ]));
  ctx.save();
  ctx.clip(patch);
  grain(ctx, materials.texture, .48);
  ctx.restore();
  line(ctx, patch, "rgba(0,0,0,.74)", 2);
  ctx.save();
  ctx.setLineDash([1.8, 1.8]);
  line(ctx, box(Path, 227, 178, 49, 54, 12), "rgba(195,169,139,.50)", 1);
  ctx.restore();
  if (materials.thread) {
    ctx.save();
    ctx.shadowColor = "#080707";
    ctx.shadowOffsetY = 1;
    ctx.shadowBlur = 1.8;
    ctx.drawImage(materials.thread, 232, 184, 39, 41);
    ctx.restore();
  }
}

function front(ctx, Path, art, materials) {
  const facing = new Path("M24 155 Q34 146 53 144 L296 103 Q302 102 302 110 V240 Q302 263 277 264 H45 Q20 263 20 239 V167 Q20 159 24 155Z");
  ctx.save();
  ctx.clip(facing);
  const { dark, light } = art.palette;
  const baseColor = art.ivory ? light : dark;
  fill(ctx, facing, baseColor);
  for (let index = 0; index < art.pattern.widths.length; index++) {
    const color = art.accentBands.includes(index) ? art.accent : art.ivory ? dark : light;
    const stripe = band(Path, art, index);
    fill(ctx, stripe, color);
    if (art.pattern.fork === index) {
      ctx.save();
      ctx.clip(stripe);
      fill(ctx, band(Path, art, index, true), baseColor);
      ctx.restore();
    }
  }
  grain(ctx, materials.texture, .76, 91);
  fill(ctx, facing, gradient(ctx, [0, 93], [7, 264], [
    [0, "rgba(255,242,220,.20)"], [.39, "rgba(255,255,255,.045)"],
    [.65, "rgba(0,0,0,.04)"], [1, "rgba(0,0,0,.29)"],
  ]));
  const sideLight = gradient(ctx, [20, 0], [302, 0], [
    [0, "rgba(0,0,0,.54)"], [.10, "rgba(255,246,224,.09)"],
    [.65, "rgba(255,255,255,.015)"], [1, "rgba(0,0,0,.50)"],
  ]);
  fill(ctx, facing, sideLight);
  ctx.restore();
  line(ctx, facing, "#181614", 3.3);
  line(ctx, new Path("M27 170 V240 Q27 255 45 256 H279 Q295 255 295 240 V118"), "rgba(18,14,14,.66)", 2);
  ctx.save();
  ctx.setLineDash([2.3, 2]);
  const seam = new Path("M28 168 L291 120 M28 172 V239 Q28 254 44 255 H279 Q293 254 294 240 V123");
  line(ctx, seam, "rgba(0,0,0,.55)", 2.3);
  line(ctx, seam, "rgba(241,220,190,.59)", .85);
  ctx.restore();

  const bead = new Path("M23 158 Q34 148 51 145 L298 105 L298 111 L50 154 Q35 156 24 164Z");
  fill(ctx, bead, gradient(ctx, [23, 150], [298, 113], [
    [0, "#242323"], [.084, "#969391"], [.34, "#d4d1c9"], [.68, "#8e8c89"], [.92, "#5c5957"], [1, "#252526"],
  ]));
  line(ctx, new Path("M25 158 Q35 148 51 145 L297 105"), "rgba(255,247,224,.48)", .8);
  stitchedMark(ctx, Path, materials);
}

/**
 * A transparent, square still, or a motion layer using the same art and geometry.
 * The canvas is owned by its caller. No timers, render loops, network or wallet state.
 */
export function renderWalletLeather(canvas, art, { layer = "full", materials = {} } = {}) {
  const Path = canvas.ownerDocument.defaultView.Path2D;
  const ctx = canvas.getContext("2d");
  if (!art || !Path || !ctx || canvas.width !== canvas.height || !canvas.width) return false;
  ctx.save();
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.scale(canvas.width / SIZE, canvas.height / SIZE);
  if (layer === "full" || layer === "back") back(ctx, Path, art, materials);
  if (layer === "full" || layer === "card") card(ctx, Path);
  if (layer === "full" || layer === "front") front(ctx, Path, art, materials);
  ctx.restore();
  return true;
}

export const WALLET_LEATHER_TILE = Object.freeze({
  width: 640,
  height: 288,
  card: Object.freeze({ x: 35, y: 25, width: 573, height: 214 }),
});

function tileGrain(ctx, texture, opacity) {
  if (!texture) return;
  const pattern = ctx.createPattern(texture, "repeat");
  if (!pattern) return;
  const grainScale = .68;
  ctx.save();
  ctx.globalCompositeOperation = "soft-light";
  ctx.globalAlpha = opacity;
  ctx.fillStyle = pattern;
  ctx.scale(grainScale, grainScale);
  ctx.fillRect(0, 0,
    WALLET_LEATHER_TILE.width / grainScale, WALLET_LEATHER_TILE.height / grainScale);
  ctx.restore();
}

function tileBack(ctx, Path, materials) {
  const rim = box(Path, 3, 4, 634, 280, 28);
  fill(ctx, rim, gradient(ctx, [45, 4], [69, 282], [
    [0, "#514d47"], [.025, "#73706b"], [.049, "#282625"],
    [.22, "#1b1a1a"], [.91, "#111112"], [1, "#08090a"],
  ]));
  line(ctx, rim, "#0f0e0f", 2);
  const mouth = box(Path, 13, 13, 614, 257, 22);
  fill(ctx, mouth, gradient(ctx, [20, 13], [51, 269], [
    [0, "#0b0b0c"], [.11, "#222022"], [.45, "#1b1918"], [1, "#0a0a0a"],
  ]));
  ctx.save();
  ctx.clip(mouth);
  tileGrain(ctx, materials.texture, .8);
  ctx.restore();
  line(ctx, new Path("M17 38 Q17 15 43 15 H600 Q621 15 625 34"),
    "rgba(234,221,205,.24)", 1.2);
}

function tileCard(ctx, Path) {
  const { x, y, width, height } = WALLET_LEATHER_TILE.card;
  const metal = box(Path, x, y, width, height, 15);
  ctx.save();
  ctx.shadowColor = "rgba(0,0,0,.62)";
  ctx.shadowBlur = 10;
  ctx.shadowOffsetY = 4;
  fill(ctx, metal, "#1e2021");
  ctx.restore();
  fill(ctx, metal, gradient(ctx, [45, y], [64, y + 48], [
    [0, "#dedbd1"], [.045, "#8a8985"], [.23, "#b6b4ac"],
    [.52, "#6c6c6c"], [.66, "#515351"], [1, "#242628"],
  ]));
  ctx.save();
  ctx.clip(metal);
  for (let row = 3; row < 46; row += 2) {
    ctx.fillStyle = row % 4 === 1 ? "rgba(255,249,235,.085)" : "rgba(8,8,9,.17)";
    ctx.fillRect(x, y + row, width, .6);
  }
  ctx.restore();
  line(ctx, new Path("M37 43 Q39 26 52 26 H592 Q602 26 606 37"),
    "rgba(245,237,224,.36)", .85);
  // Keep the brushed edge quiet behind very tall text layouts.
  fill(ctx, metal, gradient(ctx, [x, 0], [x + width, 0], [
    [0, "rgba(11,10,9,.76)"], [.62, "rgba(11,10,9,.67)"], [.82, "rgba(11,10,9,0)"],
  ]));
}

function tileBands(ctx, Path, art, facing) {
  const { dark, light } = art.palette;
  const base = art.ivory ? light : dark;
  const stripe = art.ivory ? dark : light;
  fill(ctx, facing, base);
  ctx.save();
  // The same wallet-specific bands sweep from the bottom edge up the wide face.
  ctx.transform(2.1, -.63, 0, 1.42, 34, 74);
  art.pattern.widths.forEach((_, index) => {
    const shape = band(Path, art, index);
    fill(ctx, shape, art.accentBands.includes(index) ? art.accent : stripe);
    if (art.pattern.fork !== index) return;
    ctx.save();
    ctx.clip(shape);
    fill(ctx, band(Path, art, index, true), base);
    ctx.restore();
  });
  ctx.restore();
  // Reserve a quiet leather field for the DOM engraving, including ivory wallets.
  fill(ctx, facing, gradient(ctx, [255, 61], [449, 178], [
    [0, "#232120"], [.44, "#1c1b1b"], [.62, "rgba(23,22,22,.97)"],
    [.77, "rgba(23,22,22,.58)"], [1, "rgba(23,22,22,0)"],
  ]));
}

function tileStitching(ctx, Path) {
  const stitchedEdge = new Path("M21 66 Q29 61 47 61 L594 48 Q619 47 620 68 V252 Q620 267 601 269 H38 Q19 269 19 250 V76");
  line(ctx, stitchedEdge, "rgba(12,11,11,.76)", 3.5);
  ctx.save();
  ctx.setLineDash([2.4, 2.1]);
  line(ctx, stitchedEdge, "rgba(221,196,162,.50)", .95);
  ctx.restore();
  line(ctx, new Path("M13 64 Q21 53 46 53 L596 40 Q615 40 626 46"),
    "rgba(245,226,201,.26)", 1.4);
}

function tileFront(ctx, Path, art, materials) {
  const facing = new Path("M11 63 Q20 51 45 52 L596 39 Q623 38 630 51 L634 249 Q634 280 603 280 H37 Q6 280 6 252 V76 Q6 67 11 63Z");
  ctx.save();
  ctx.clip(facing);
  tileBands(ctx, Path, art, facing);
  tileGrain(ctx, materials.texture, .9);
  fill(ctx, facing, gradient(ctx, [38, 50], [49, 279], [
    [0, "rgba(252,233,209,.15)"], [.15, "rgba(242,222,205,.055)"],
    [.51, "rgba(0,0,0,0)"], [.94, "rgba(0,0,0,.11)"], [1, "rgba(0,0,0,.44)"],
  ]));
  ctx.restore();
  line(ctx, facing, "#121113", 2.4);
  tileStitching(ctx, Path);
  ctx.save();
  ctx.translate(503, 156);
  ctx.scale(1.28, 1.18);
  ctx.translate(-223, -174);
  stitchedMark(ctx, Path, materials);
  ctx.restore();
}

/** Wide Home art and the matching opening layers. The engraving stays in the DOM. */
export function renderWalletLeatherTile(canvas, art, { layer = "full", materials = {} } = {}) {
  const Path = canvas.ownerDocument.defaultView.Path2D;
  const ctx = canvas.getContext("2d");
  if (!art || !Path || !ctx || !canvas.width || !canvas.height) return false;
  ctx.save();
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.scale(canvas.width / WALLET_LEATHER_TILE.width, canvas.height / WALLET_LEATHER_TILE.height);
  if (layer === "full" || layer === "back") tileBack(ctx, Path, materials);
  if (layer === "full" || layer === "card") tileCard(ctx, Path);
  if (layer === "full" || layer === "front") tileFront(ctx, Path, art, materials);
  ctx.restore();
  return true;
}
