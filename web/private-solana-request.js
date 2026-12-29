// Zigs private Solana requests include the cluster and the asset. Old Receive links omitted the
// asset, and used a bare address on Devnet. Send asks the payer to choose for those links.
import { isAddress, lamportsOf, usdcAtomicOf } from "./sol/intent.js";

import { usdcMintForCluster } from "./solana-asset-mints.js";

export function publicSolanaRequestUri(asset, address, amount, network) {
  const cluster = network === "Solana Mainnet" ? "mainnet" : network === "Solana Devnet" ? "devnet" : null;
  if (!cluster || !validAmount(amount, asset) || !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(address)) return "";
  // A native SOL transfer link has no cluster field. A Mainnet wallet could pay real
  // SOL against a Devnet request. USDC requests carry a cluster-specific mint.
  if (asset === "sol" && cluster !== "mainnet") return "";
  const mint = asset === "usdc" ? "&spl-token=" + usdcMintForCluster(cluster) : "";
  return SCHEME + address + "?amount=" + amount.trim() + mint;
}

const SCHEME = "solana:";
const PARAMETERS = new Set(["amount", "asset"]);
const PREFIX = /^solana-(mainnet|devnet):/;

function requestAddress(address) {
  const typed = address.toLowerCase();
  const cluster = PREFIX.exec(typed)?.[1] ?? "devnet";
  const receiver = typed.replace(PREFIX, "");
  return isAddress(receiver) ? { cluster, receiver } : null;
}

function validAmount(amount, asset) {
  return asset === "sol" ? lamportsOf(amount) !== null
    : asset === "usdc" && usdcAtomicOf(amount) !== null;
}

function requestRecipient(cluster, receiver) {
  return "solana-" + cluster + ":" + receiver;
}

export function privateSolanaRequestUri(asset, address, text) {
  const scope = requestAddress(address);
  const amount = text.trim();
  if (!scope || !validAmount(amount, asset)) return "";
  const recipient = requestRecipient(scope.cluster, scope.receiver);
  return SCHEME + recipient + "?amount=" + amount + "&asset=" + asset.toUpperCase();
}

export function readPrivateSolanaRequest(text) {
  const uri = text.trim();
  if (!uri.startsWith(SCHEME)) return null;
  const error = "Paste a complete private Solana request with a valid amount.";
  if (uri.length > 300 || /[^a-zA-Z0-9:.?=&-]/.test(uri)) return { error };
  const [address, query, extra] = uri.slice(SCHEME.length).split("?");
  const scope = requestAddress(address);
  if (!scope || !query || extra !== undefined) return { error };
  const fields = query.split("&").map(field => field.split("="));
  const terms = new Map(fields);
  if (fields.some(([key, , extra]) => !PARAMETERS.has(key) || extra !== undefined)
    || terms.size !== fields.length) return { error };
  const asset = terms.has("asset") ? { SOL: "sol", USDC: "usdc" }[terms.get("asset")] : null;
  const amount = terms.get("amount");
  if (asset === undefined || !amount) return { error };
  if (asset ? !validAmount(amount, asset) : !["sol", "usdc"].some(unit => validAmount(amount, unit))) {
    return { error };
  }
  return { ...scope, amount, asset };
}

export function privateSolanaRequestInput(request, chosen) {
  const asset = request.asset ?? chosen;
  if (!validAmount(request.amount, asset)) return null;
  return { recipient: requestRecipient(request.cluster, request.receiver), amount: request.amount, asset };
}
