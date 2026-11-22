// The enrolled viewing service maps a private intent to a proposal PDA and a transaction.
// Independently confirm execution of that proposal in the correct finalized chain.
const chains = {
  mainnet: { genesis: "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d",
    approvals: "9mE7WUJHK6dQwzK6AP6wf1eyPmePULZrGeRbXqke2ukq", rpc: "https://api.mainnet-beta.solana.com" },
  devnet: { genesis: "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG",
    approvals: "5PHZEHBMaYbFL9SFmMyP8kUayh3TFEyq2dvEYY3UGjkL", rpc: "https://api.devnet.solana.com" },
};
const pool = "ring1GaLCuJnkUMVkX2JeZLTTX17wKsV4fZmPVzXANW";
const alphabet = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
function executeData(data) {
  if (typeof data !== "string" || data.length > 4096 || data.startsWith("1") || !data.length) return false;
  let value = 0n;
  for (const char of data) {
    const digit = alphabet.indexOf(char);
    if (digit < 0) return false;
    value = value * 58n + BigInt(digit);
  }
  // Instructions begin with the one-byte Execute tag followed by transact data.
  if (value <= 255n) return false;
  while (value > 255n) value >>= 8n;
  return value === 1n;
}

export function finalizedExecution(tx, observed, network) {
  const chain = chains[network];
  if (!chain || tx?.meta?.err !== null || tx.transaction?.signatures?.[0] !== observed.settlementId
      || !Number.isSafeInteger(tx.slot) || !Number.isSafeInteger(tx.blockTime)) return false;
  const instructions = tx.transaction.message?.instructions;
  if (!Array.isArray(instructions)) return false;
  return instructions.some((ix, index) => ix.programId === chain.approvals &&
    ix.accounts?.[1] === observed.proposalAccount && executeData(ix.data) &&
    tx.meta.innerInstructions?.some((group) => group.index === index &&
      group.instructions.some((inner) => inner.programId === pool)));
}

async function rpc(endpoint, method, params) {
  const response = await fetch(endpoint, { method: "POST", redirect: "error", signal: AbortSignal.timeout(8000),
    headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
  if (!response.ok) throw new Error("Solana settlement RPC unavailable");
  const result = await response.json();
  if (result.error || result.id !== 1) throw new Error("Solana settlement RPC unavailable");
  return result.result;
}

export async function checkPrivateExecutions(env, input, observations, network) {
  if (!Array.isArray(observations)) return null;
  const items = new Map(input.items.map((item) => [item.intentId, item]));
  const chain = chains[network], endpoint = env[network === "devnet" ? "HELIUS_DEVNET_URL" : "HELIUS_MAINNET_URL"] || chain.rpc;
  const verified = [], transactions = new Map();
  let genesis;
  for (const observed of observations) {
    const item = items.get(observed?.intentId);
    if (!item) continue;
    if (item.route !== "sol-private" || observed.status !== "settled") { verified.push(observed); continue; }
    if (!item.proposalId || item.proposalId !== observed.proposalId || !item.address.startsWith("solana-" + network + ":")
      || !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(observed.proposalAccount || "")
      || !/^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(observed.settlementId || "")) continue;
    genesis ??= await rpc(endpoint, "getGenesisHash", []);
    if (genesis !== chain.genesis) throw new Error("Settlement network mismatch");
    const sig = observed.settlementId;
    if (!transactions.has(sig)) transactions.set(sig, await rpc(endpoint, "getTransaction",
      [sig, { encoding: "jsonParsed", commitment: "finalized", maxSupportedTransactionVersion: 1 }]));
    const tx = transactions.get(sig);
    if (finalizedExecution(tx, observed, network)) verified.push({ ...observed, settledAt: tx.blockTime * 1000 });
  }
  return { items: verified };
}
