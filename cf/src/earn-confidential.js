// Phase S3 market builder: Encrypted Confidential Vaults (zero public conversion hop).
// Derives benchmark APYs from live SOL and USD vault feeds while keeping execution
// strictly audit-gated until mainnet confidential vault audits complete.

export function buildConfidentialVaultMarket(solMetrics = null, solUsdMetrics = null) {
  const solRate = solMetrics?.defaultApyPct ?? 6.52;
  const usdRate = solUsdMetrics?.defaultApyPct ?? 4.34;
  const strategies = [
    {
      id: "conf-ring-escrow",
      label: "Private Ring Escrow Stake",
      asset: "SOL",
      estApyPct: solRate,
      readiness: "audit_pending",
      readinessLabel: "Audit Gate",
      privacyScore: "Zero Public Hop",
      summary: "Programmable Ring escrow stakes SOL atomically inside encrypted state.",
    },
    {
      id: "conf-mpc-dollar",
      label: "Encrypted MPC Dollar Vault",
      asset: "USDC",
      estApyPct: usdRate,
      readiness: "audit_pending",
      readinessLabel: "Mainnet Preview",
      privacyScore: "Encrypted Balances",
      summary: "Multi-party encrypted vault accounting with hidden deposit size and yield.",
    },
    {
      id: "conf-stream-vault",
      label: "Confidential Streaming Vault",
      asset: "USDC",
      estApyPct: Math.round((usdRate + 0.45) * 100) / 100,
      readiness: "devnet_preview",
      readinessLabel: "Protocol Audit",
      privacyScore: "ZK-Encrypted Shares",
      summary: "Native confidential-transfer vault shares with zero plaintext balance exposure.",
    },
  ];
  return {
    id: "zigs-sol-confidential",
    phase: 6,
    status: "preview",
    live: Boolean(solMetrics?.live || solUsdMetrics?.live),
    asset: "sol",
    title: "Confidential Vaults",
    tagline: "On-chain encrypted yield with zero public conversion hop (audit-gated)",
    privacyNote: "Keeps deposit size, share balance, and yield accrual encrypted on-chain "
      + "end-to-end. Execution stays locked until mainnet cryptographic audits complete.",
    metrics: {
      defaultApyPct: solRate,
      strategies,
    },
  };
}
