// Bounded public-value codecs shared by the website connector and wallet UI.
const alphabet = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
export function decodeSiteBase58(text) {
  if (typeof text !== "string" || !/^[1-9A-HJ-NP-Za-km-z]{1,128}$/.test(text)) return null;
  let value = 0n;
  for (const character of text) value = value * 58n + BigInt(alphabet.indexOf(character));
  const bytes = [];
  while (value) { bytes.push(Number(value & 255n)); value >>= 8n; }
  const leading = text.length - text.replace(/^1+/, "").length;
  return Uint8Array.from([...new Array(leading).fill(0), ...bytes.reverse()]);
}
export const isSiteAddress = text => decodeSiteBase58(text)?.length === 32;
export function decodeSiteBase64(text) {
  if (typeof text !== "string" || text.length > 5464 || text.length % 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(text)) return null;
  try {
    const bytes = Uint8Array.from(atob(text), c => c.charCodeAt(0));
    return btoa(String.fromCharCode(...bytes)) === text ? bytes : null;
  } catch { return null; }
}
