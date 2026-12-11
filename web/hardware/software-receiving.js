import { base58 } from "../sol/docs.js";
import { hardwareReceivingAddressesHash } from "./viewing-seed.js";

export async function deriveSoftwareReceivingHash(wasm, chain, stage, key, seed) {
  if (chain === "zcash") {
    const wallet = JSON.parse(wasm.walletCreateV2(
      JSON.stringify(stage.publicKeyPackage), "testnet", seed.toHex(),
    ));
    return hardwareReceivingAddressesHash(chain, [wallet.address]);
  }
  if (chain === "solana") {
    const address = JSON.parse(wasm.sol_pda_roles("devnet", seed.toHex(), key)).address;
    return hardwareReceivingAddressesHash(chain, [base58(key), address]);
  }
  throw new Error("Unknown hardware wallet chain");
}
