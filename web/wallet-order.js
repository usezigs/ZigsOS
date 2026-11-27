// The order of the wallets in the wallet switcher, as this browser's own display preference. It
// holds wallet ids only, which this browser already stores, and decides nothing but the order.
const KEY = "zf-wallet-order";

export function readWalletOrder() {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) || "[]");
    return Array.isArray(saved) ? saved.filter((id) => typeof id === "string") : [];
  } catch { return []; }
}

export function saveWalletOrder(ids) {
  try { localStorage.setItem(KEY, JSON.stringify(ids)); } catch { /* The order is optional. */ }
}

/** The wallets in the saved order. A wallet the order does not name keeps its place after them. */
export function orderWallets(wallets, order = readWalletOrder()) {
  const rank = new Map(order.map((id, index) => [id, index]));
  const at = (wallet) => rank.get(wallet.id) ?? order.length;
  return wallets.map((wallet, index) => ({ wallet, index }))
    .sort((a, b) => at(a.wallet) - at(b.wallet) || a.index - b.index)
    .map((entry) => entry.wallet);
}
