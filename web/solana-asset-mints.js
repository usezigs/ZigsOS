export const MAINNET_USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";

export const DEVNET_USDC_MINT = "4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU";

export function usdcMintForCluster(cluster) {
  if (cluster === "mainnet") return MAINNET_USDC_MINT;
  if (cluster === "devnet") return DEVNET_USDC_MINT;
  throw new Error("The USDC network is unsupported.");
}
