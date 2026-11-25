// Sorted v3 document fields for authenticated historical recovery.
export const executionRelayPath = (action, digest, challenge) =>
  "sol-execution/" + action + "/" + digest + "/" + challenge;
export const executionRelayFields = ({ cluster, digest, validUntil }) => ({ cluster, digest, validUntil });

// This lease coordinates current-client session work. The relay journal gates payment submission.
export const solSessionCoordinationPath = (sessionPath) => sessionPath + "/locks/coordination";
