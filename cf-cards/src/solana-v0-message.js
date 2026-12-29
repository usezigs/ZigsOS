// Re-exports shared browser/Worker zero-dependency Solana v0 message codec & verifier.
export {
  buildLasoPrepaidMessage,
  decodeMessage,
  deriveAssociatedTokenAddress,
  encodeMessage,
  verifyWalletSignatureStrict,
} from '../../web/card-solana-v0.js';
