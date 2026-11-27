const FEEDBACK = {
  rate: {
    message: "The service is receiving too many requests. Wait a minute, then retry this step. "
      + "Check any pending payment before submitting again.",
    detail: "Service response: rate limited (429).",
  },
  storage: {
    message: "This browser could not save more data. Keep this page open and save recovery "
      + "files before changing browser storage settings.",
    detail: "Browser storage: quota exceeded.",
  },
};
const NETWORK_MESSAGE = "The network operation did not finish. Check your connection. "
  + "If you were sending, check the transaction status before submitting again.";
const FETCH_FAILURE = /^(Failed to fetch|fetch failed|Load failed|Network request failed)$/i;
const EXPECTED_WALLET_ERRORS = new Set([
  "No confirmed funds to move yet.",
  "The ZNS registry cannot be read. Try again.",
]);
const SECURITY_REFUSAL = [
  /\b(signature|signing|signer|authoriz\w*|tamper\w*|key share|checked wallet|approval rule)\b/i,
  /\b(refus\w*|cannot verify|can.t verify|does not match|doesn.t match|mismatch)\b/i,
  /^This browser could not save the change of device \d+\.$/,
];
const errorFacts = (error) => ({
  message: typeof error?.message === "string" ? error.message : String(error),
  code: error?.code ?? error?.status, name: error?.name, refused: error?.refused,
});
function knownFailure({ code, name, message }) {
  if ([429, "rate-limited"].includes(code)) return FEEDBACK.rate;
  if (name === "QuotaExceededError") return FEEDBACK.storage;
  if (["TimeoutError", "NetworkError"].includes(name)
    || name === "TypeError" && FETCH_FAILURE.test(message)) return {
    message: NETWORK_MESSAGE,
    detail: name === "TimeoutError" ? "Network operation: timed out."
      : "Network operation: connection failed.",
  };
  return null;
}
function submissionFailure(refused) {
  return {
    message: refused
      ? "The network refused this transaction. Check its payment details before trying another "
        + "payment."
      : "The transaction submission did not finish. It may still reach the network. "
        + "Check Activity before proposing another payment.",
    detail: refused ? "Submission: refused by all contacted nodes." :
      "Submission: outcome unknown.",
  };
}
function classify(facts) {
  return typeof facts.refused === "boolean"
    ? submissionFailure(facts.refused) : knownFailure(facts);
}

export function errorFeedback(error) {
  const facts = errorFacts(error);
  return classify(facts) ?? { message: facts.message, detail: "" };
}

export class UserFacingError extends Error {}

export function errorPresentation(error, { securityRefusal = false } = {}) {
  const facts = errorFacts(error), known = classify(facts);
  if (known) return { ...known, title: known.message, action: null, diagnostic: known.detail };
  if (securityRefusal || error instanceof UserFacingError
    || EXPECTED_WALLET_ERRORS.has(facts.message)
    || SECURITY_REFUSAL.some(pattern => pattern.test(facts.message))) {
    return { title: facts.message, detail: "", action: null };
  }
  return { title: "Something went wrong", detail: facts.message, action: null };
}
