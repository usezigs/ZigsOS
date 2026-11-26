// USDC withdrawal is held closed until the candidate has a separately reviewed,
// non-mainnet test environment and a trustworthy deployment verification model.
// A matching RPC-reported program hash alone cannot establish either condition.
const MAX_ELF = 1024 * 1024;
const HASH = /^[0-9a-f]{64}$/;

export function usdcStagingManifest(value) {
  if (!value) return null;
  const { elfSha256, elfBytes } = value;
  if (typeof elfSha256 !== 'string' || !HASH.test(elfSha256)
    || !Number.isSafeInteger(elfBytes) || elfBytes < 4 || elfBytes > MAX_ELF) {
    throw new Error('The approved USDC staging program manifest is invalid.');
  }
  return Object.freeze({ elfSha256, elfBytes });
}

export async function verifyUsdcStagingProgram(_worker, manifest) {
  usdcStagingManifest(manifest);
  return false;
}
