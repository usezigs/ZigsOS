// Decorative, static explanations of evidence provenance, never recovery status.
// The adjacent visible headings and copy carry all meaning without these masks.
const KINDS = new Set(["local-file", "device-report"]);

export function recoveryEvidenceArt(kind) {
  if (!KINDS.has(kind)) return null;
  const art = document.createElement("span");
  art.setAttribute("aria-hidden", "true");
  art.className = "recovery-evidence-art recovery-evidence-art--" + kind;
  return art;
}
