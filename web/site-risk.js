// Deterministic explanations, not a reputation service or a security verdict.
export function siteRisks({ origin, prepared = false, method }) {
  const warnings = [];
  const url = new URL(origin);
  if (url.protocol === "http:") warnings.push("Development website: this connection uses HTTP.");
  if (url.hostname.includes("xn--")) warnings.push("This domain contains an internationalized name. Check the complete address carefully.");
  if (url.hostname.length > 60) warnings.push("This domain is unusually long. Check it against the website you intended to use.");
  if (method === "signAndSendTransaction" && !prepared)
    warnings.push("Zigs couldn’t verify this transfer. Reject the request. If you trust this site, "
      + "ask the website to prepare a new payment through Zigs and review the recipient and amount.");
  return warnings;
}
