// Branded SVG framing for Zigs QR codes: sculpted finder eyes and a center medallion
// carrying the traced Zigs zebra fingerprint mark (0..144 coordinate space).

const ZEBRA_PATH = [
  "M53 89Q51 82 52.5 79L54 76",
  "M60 70Q62 72 62 75.5L62 79",
  "M45 89Q44 82 45.5 77.5Q47 73 49.5 70.5Q52 68 55 68L58 68",
  "M59 96L71 101",
  "M69 74L69 79",
  "M73 88L73 95",
  "M39 94Q37 81 40.5 74L44 67",
  "M60 61Q66 66 67 69L68 72",
  "M47 64L52 61",
  "M62 54Q69 59 71.5 63.5Q74 68 74 77L74 86",
  "M59 105L76 112",
  "M73 102L78 106",
  "M31 103L33 98",
  "M17 86Q31 69 38.5 62.5Q46 56 48.5 55L51 54",
  "M54 111L69 117",
  "M53 53L60 53",
  "M17 98L30 80",
  "M37 106Q36 118 37.5 121.5L39 125",
  "M29 120Q28 113 29 109L30 105",
  "M84 58Q87 66 92.5 70L98 74",
  "M56 121L69 126",
  "M20 72Q31 60 38.5 54Q46 48 51 46.5Q56 45 59 45.5Q62 46 68 50.5",
  "Q74 55 77.5 62Q81 69 81.5 77Q82 85 81 86.5Q80 88 77.5 87.5L75 87",
  "M21 111L23 103",
  "M55 129L65 133",
  "M89 77Q108 84 110 87.5L112 91",
  "M85 57Q92 56 90.5 53L89 50",
  "M94 65L104 69",
  "M23 60Q37 46 44.5 42.5Q52 39 60 40Q68 41 74.5 47L81 53",
  "M89 84Q102 88 104.5 90Q107 92 105.5 98L104 104",
  "M98 51L100 61",
  "M35 40L47 34",
  "M49 33Q65 33 69.5 35Q74 37 78 40.5L82 44",
  "M106 70L111 73",
  "M109 108L111 101",
  "M70 28L82 35",
  "M100 75Q111 78 114 81Q117 84 118 90L119 96",
  "M113 71L118 78",
  "M46 27Q54 25 60.5 25.5L67 26",
  "M92 32Q102 45 103 49.5L104 54",
  "M113 109L118 98",
  "M114 110L120 108",
  "M82 20Q81 25 82.5 27.5L84 30",
  "M52 20L64 19",
  "M124 103L126 97",
  "M66 14L73 15",
  "M94 23L96 18",
  "M89 25Q89 18 90.5 14L92 10",
  "M85 13L89 8",
  "M96 14L98 9",
].join("");

export const QR_INK = "#0b0c0e";

export function isFinderCell(r, c, size) {
  return (r < 7 && c < 7) || (r < 7 && c >= size - 7) || (r >= size - 7 && c < 7);
}

export function badgeRadius(size) {
  return Math.max(2.6, Math.min(size * 0.115, 6.2));
}

export function inClearZone(r, c, size, clearR) {
  const half = size / 2;
  const dx = c + 0.5 - half;
  const dy = r + 0.5 - half;
  return dx * dx + dy * dy <= clearR * clearR;
}

export function finderEyesSvg(size, pad) {
  const corners = [[0, 0], [0, size - 7], [size - 7, 0]];
  return corners.map(([r0, c0]) => {
    const x = c0 + pad;
    const y = r0 + pad;
    return '<rect x="' + (x + 0.5) + '" y="' + (y + 0.5)
      + '" width="6" height="6" rx="1.45" fill="none" stroke="' + QR_INK + '" stroke-width="1"/>'
      + '<rect x="' + (x + 2) + '" y="' + (y + 2)
      + '" width="3" height="3" rx="0.8" fill="' + QR_INK + '"/>';
  }).join("");
}

export function zebraMedallionSvg(size, pad) {
  const center = size / 2 + pad;
  const r = badgeRadius(size);
  const iconSize = r * 1.56;
  const scale = iconSize / 144;
  const tx = (center - iconSize / 2).toFixed(3);
  const ty = (center - iconSize / 2).toFixed(3);
  const rim = (r - 0.28).toFixed(3);
  return '<g class="qr-brand-mark">'
    + '<circle cx="' + center + '" cy="' + center + '" r="' + r.toFixed(3)
    + '" fill="' + QR_INK + '"/>'
    + '<circle cx="' + center + '" cy="' + center + '" r="' + rim
    + '" fill="none" stroke="rgba(255,255,255,0.2)" stroke-width="0.22"/>'
    + '<g transform="translate(' + tx + " " + ty + ") scale(" + scale.toFixed(5) + ')">'
    + '<path d="' + ZEBRA_PATH + '" fill="none" stroke="#fff" stroke-width="4.2"'
    + ' stroke-linecap="round" stroke-linejoin="round"/></g></g>';
}
