// Procedural 3D Ledger Flex geometry (78.4 x 56.5 x 7.7 mm proportions) and E-Ink textures.

function roundedPerimeter(hw, hh, r, segs) {
  const pts = [];
  const corners = [
    [hw - r, hh - r, 0, Math.PI * 0.5],
    [-hw + r, hh - r, Math.PI * 0.5, Math.PI],
    [-hw + r, -hh + r, Math.PI, Math.PI * 1.5],
    [hw - r, -hh + r, Math.PI * 1.5, Math.PI * 2],
  ];
  for (const [cx, cy, a0, a1] of corners) {
    for (let i = 0; i <= segs; i++) {
      const a = a0 + ((a1 - a0) * i) / segs;
      pts.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]);
    }
  }
  return pts;
}

function pushVert(out, p, n, uv, mat) {
  out.push(p[0], p[1], p[2], n[0], n[1], n[2], uv[0], uv[1], mat);
}

function pushTri(out, a, b, c) {
  pushVert(out, a.p, a.n, a.uv, a.m);
  pushVert(out, b.p, b.n, b.uv, b.m);
  pushVert(out, c.p, c.n, c.uv, c.m);
}

function pushQuad(out, a, b, c, d) {
  pushTri(out, a, b, c);
  pushTri(out, a, c, d);
}

function addCap(out, pts, z, nz, mat) {
  const hw = 0.72, hh = 1.0;
  const center = { p: [0, 0, z], n: [0, 0, nz], uv: [0.5, 0.5], m: mat };
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const [x0, y0] = pts[i];
    const [x1, y1] = pts[(i + 1) % n];
    const v0 = { p: [x0, y0, z], n: [0, 0, nz], uv: [0.5 + x0 / (2 * hw), 0.5 - y0 / (2 * hh)], m: mat };
    const v1 = { p: [x1, y1, z], n: [0, 0, nz], uv: [0.5 + x1 / (2 * hw), 0.5 - y1 / (2 * hh)], m: mat };
    if (nz > 0) pushTri(out, center, v0, v1);
    else pushTri(out, center, v1, v0);
  }
}

function ringNormal(p0, p1, z0, z1) {
  const dx = p1[0] - p0[0], dy = p1[1] - p0[1];
  const nx = dy, ny = -dx, nz = (z0 - z1) * 0.45;
  const len = Math.hypot(nx, ny, nz) || 1;
  return [nx / len, ny / len, nz / len];
}

function addStrip(out, ringA, ringB, zA, zB, mat) {
  const n = ringA.length;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const a0 = ringA[i], a1 = ringA[j], b0 = ringB[i], b1 = ringB[j];
    const nrm = ringNormal(a0, a1, zA, zB);
    pushQuad(out,
      { p: [a0[0], a0[1], zA], n: nrm, uv: [0, 0], m: mat },
      { p: [b0[0], b0[1], zB], n: nrm, uv: [0, 1], m: mat },
      { p: [b1[0], b1[1], zB], n: nrm, uv: [1, 1], m: mat },
      { p: [a1[0], a1[1], zA], n: nrm, uv: [1, 0], m: mat });
  }
}

function addBox(out, spec) {
  const { cx, cy, cz, hx, hy, hz, mat } = spec;
  const faces = [
    [[0, 0, 1], [[-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]]],
    [[0, 0, -1], [[1, -1, -1], [-1, -1, -1], [-1, 1, -1], [1, 1, -1]]],
    [[1, 0, 0], [[1, -1, 1], [1, -1, -1], [1, 1, -1], [1, 1, 1]]],
    [[-1, 0, 0], [[-1, -1, -1], [-1, -1, 1], [-1, 1, 1], [-1, 1, -1]]],
    [[0, 1, 0], [[-1, 1, 1], [1, 1, 1], [1, 1, -1], [-1, 1, -1]]],
    [[0, -1, 0], [[-1, -1, -1], [1, -1, -1], [1, -1, 1], [-1, -1, 1]]],
  ];
  for (const [n, c] of faces) {
    const verts = c.map(([sx, sy, sz]) => ({
      p: [cx + sx * hx, cy + sy * hy, cz + sz * hz], n, uv: [0.5, 0.5], m: mat,
    }));
    pushQuad(out, verts[0], verts[1], verts[2], verts[3]);
  }
}

function addFrontQuad(out, hw, hh, z, mat) {
  const n = [0, 0, 1];
  pushQuad(out,
    { p: [-hw, -hh, z], n, uv: [0, 1], m: mat },
    { p: [hw, -hh, z], n, uv: [1, 1], m: mat },
    { p: [hw, hh, z], n, uv: [1, 0], m: mat },
    { p: [-hw, hh, z], n, uv: [0, 0], m: mat });
}

function addBackQuad(out, hw, hh, z, mat) {
  const n = [0, 0, -1];
  pushQuad(out,
    { p: [hw, -hh, z], n, uv: [1, 1], m: mat },
    { p: [-hw, -hh, z], n, uv: [0, 1], m: mat },
    { p: [-hw, hh, z], n, uv: [0, 0], m: mat },
    { p: [hw, hh, z], n, uv: [1, 0], m: mat });
}

/**
 * Material IDs:
 * 0 = Anodized graphite aluminum chassis & chamfered rail
 * 1 = Matte black glass bezel frame
 * 2 = Front E-Ink touchscreen (textured)
 * 3 = Rear etched backplate (textured)
 * 4 = Brushed metallic side power button / USB-C accent
 */
export function buildLedgerFlexMesh() {
  const out = [];
  const segs = 10;
  const outer = roundedPerimeter(0.72, 1.0, 0.145, segs);
  const bevel = roundedPerimeter(0.692, 0.972, 0.128, segs);
  const hz = 0.098, bz = 0.072;

  // Front bezel cap, chamfers, side aluminum rail, and rear cap
  addCap(out, bevel, hz, 1, 1);
  addStrip(out, bevel, outer, hz, bz, 0);
  addStrip(out, outer, outer, bz, -bz, 0);
  addStrip(out, outer, bevel, -bz, -hz, 0);
  addCap(out, bevel, -hz, -1, 0);

  // Recessed front E-Ink display plane + etched rear backplate
  addFrontQuad(out, 0.56, 0.78, hz + 0.004, 2);
  addBackQuad(out, 0.58, 0.84, -hz - 0.004, 3);

  // Physical right-edge power/wake button + bottom-edge USB-C recess
  addBox(out, { cx: 0.734, cy: 0.34, cz: 0, hx: 0.022, hy: 0.135, hz: 0.036, mat: 4 });
  addBox(out, { cx: 0, cy: -1.002, cz: 0, hx: 0.115, hy: 0.012, hz: 0.034, mat: 1 });
  addBox(out, { cx: 0, cy: -1.005, cz: 0, hx: 0.075, hy: 0.008, hz: 0.012, mat: 4 });

  return new Float32Array(out);
}

function drawRoundedRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

function drawZigsMark(ctx, cx, cy, size) {
  ctx.save();
  ctx.strokeStyle = "#16171a";
  ctx.lineWidth = 10;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  const h = size * 0.42;
  ctx.beginPath();
  ctx.moveTo(cx - h, cy - h * 0.7);
  ctx.lineTo(cx + h, cy - h * 0.7);
  ctx.lineTo(cx - h, cy + h * 0.7);
  ctx.lineTo(cx + h, cy + h * 0.7);
  ctx.stroke();
  ctx.restore();
}

export function createFlexScreenCanvas(mode = "overview") {
  const c = document.createElement("canvas");
  c.width = 512;
  c.height = 704;
  const ctx = c.getContext("2d");

  // Authentic matte warm-silver E-Ink display background
  const grad = ctx.createLinearGradient(0, 0, 512, 704);
  grad.addColorStop(0, "#ecebe6");
  grad.addColorStop(1, "#dedcd5");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 512, 704);

  // Subtle E-Ink status bar
  ctx.fillStyle = "#1c1d21";
  ctx.font = "600 22px system-ui, -apple-system, sans-serif";
  ctx.textAlign = "left";
  ctx.fillText("ZIGS TEST", 36, 56);
  ctx.textAlign = "right";
  ctx.fillText("98%", 476, 56);
  ctx.fillStyle = "rgba(22,23,26,0.14)";
  ctx.fillRect(36, 76, 440, 2);

  // Center emblem + mode-specific trusted prompt
  drawRoundedRect(ctx, 196, 126, 120, 120, 26);
  ctx.fillStyle = "rgba(22,23,26,0.06)";
  ctx.fill();
  ctx.strokeStyle = "#1c1d21";
  ctx.lineWidth = 4;
  ctx.stroke();
  drawZigsMark(ctx, 256, 186, 78);

  ctx.textAlign = "center";
  ctx.fillStyle = "#111216";
  ctx.font = "700 34px system-ui, -apple-system, sans-serif";
  const heading = mode === "usb-connect" ? "Open Zigs Test"
    : mode === "pair" ? "Verify Pairing"
    : mode === "roster" ? "Confirm Roster" : "Ledger Flex";
  ctx.fillText(heading, 256, 312);

  ctx.fillStyle = "#45474f";
  ctx.font = "500 23px system-ui, -apple-system, sans-serif";
  const sub = mode === "usb-connect" ? "USB-C setup"
    : mode === "pair" || mode === "roster" ? "Match the full code" : "2-of-3 Hardware Signer";
  ctx.fillText(sub, 256, 360);

  // Bottom E-Ink touch action pill
  drawRoundedRect(ctx, 56, 566, 400, 78, 39);
  ctx.fillStyle = "#16171a";
  ctx.fill();
  ctx.fillStyle = "#f4f3ef";
  ctx.font = "600 25px system-ui, -apple-system, sans-serif";
  const cta = "Device preview";
  ctx.fillText(cta, 256, 614);
  return c;
}

export function createFlexBackCanvas() {
  const c = document.createElement("canvas");
  c.width = 512;
  c.height = 704;
  const ctx = c.getContext("2d");
  ctx.fillStyle = "#202228";
  ctx.fillRect(0, 0, 512, 704);

  // Magnetic alignment ring etching (signature Ledger Flex rear geometry)
  ctx.strokeStyle = "rgba(255,255,255,0.09)";
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.arc(256, 340, 118, 0, Math.PI * 2);
  ctx.stroke();

  // Minimalist etched Ledger bracket + FLEX wordmark
  ctx.fillStyle = "rgba(244,243,240,0.48)";
  ctx.font = "600 28px system-ui, -apple-system, sans-serif";
  ctx.textAlign = "center";
  ctx.fillText("[ LEDGER ]", 256, 178);
  ctx.fillStyle = "rgba(244,243,240,0.28)";
  ctx.font = "500 18px system-ui, -apple-system, sans-serif";
  ctx.fillText("FLEX  ·  SECURE ELEMENT", 256, 578);
  return c;
}
