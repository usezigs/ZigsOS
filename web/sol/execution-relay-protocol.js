// Sorted v3 document fields for the dedicated execution relay proof.
export const executionRelayPath = (action, digest, challenge) =>
  "sol-execution/" + action + "/" + digest + "/" + challenge;
export const executionRelayFields = ({ action, cluster, digest, expected, fingerprint, txId, validUntil }) =>
  action === "submit" ? { cluster, digest, expected, fingerprint, txId, validUntil } : { cluster, digest, validUntil };

// This lease coordinates current-client session work. The relay journal gates payment submission.
export const solSessionCoordinationPath = (sessionPath) => sessionPath + "/locks/coordination";
