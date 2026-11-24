// Sorted v3 document fields for the dedicated execution relay proof.
export const executionRelayPath = (action, digest, challenge) =>
  "sol-execution/" + action + "/" + digest + "/" + challenge;
export const executionRelayFields = ({ action, cluster, digest, expected, fingerprint, txId, validUntil }) =>
  action === "submit" ? { cluster, digest, expected, fingerprint, txId, validUntil } : { cluster, digest, validUntil };
