// Portable entry points for fixture presentation checks; a failed child always fails the gate.
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
const mode = process.argv[2] || "full";
if (!["smoke", "full"].includes(mode)) throw new Error("Choose smoke or full");
const shardCount = Number(process.env.CIRCLE_NODE_TOTAL ?? 1);
const shardIndex = Number(process.env.CIRCLE_NODE_INDEX ?? 0);
if (!Number.isInteger(shardCount) || shardCount < 1 || !Number.isInteger(shardIndex)
  || shardIndex < 0 || shardIndex >= shardCount) throw new Error("Invalid CircleCI shard coordinates");
const root = fileURLToPath(new URL("../../", import.meta.url));
const scripts = ["welcome-check.mjs", "local-devices-check.mjs", "security-text-check.mjs",
  "spend-check.mjs", "section-art-check.mjs",
  "portfolio-ledger-check.mjs", "interaction-check.mjs", "payments-check.mjs", "receive-manual-copy-check.mjs", "receive-qr-scroll-check.mjs",
  "payment-requests-check.mjs", "private-solana-request-check.mjs", "android-payment-request-check.mjs",
  "../test/android-site-bridge.mjs", "zcash-receipt-sync-check.mjs", "zcash-approval-read-check.mjs",
  "approval-handoff-check.mjs",
  "zec-proposal-outcome-check.mjs",
  "send-hold-focus-check.mjs", "send-batch-discard-scope-check.mjs", "devnet-approval-count-check.mjs",
  "solana-navigation-check.mjs", "approval-refresh-check.mjs",
  "message-reply-address-check.mjs", "message-notification-check.mjs", "relay-message-history-check.mjs", "network-warning-check.mjs",
  "recovery-entry-guidance-check.mjs", "recovery-entry-focus-check.mjs", "backup-context-check.mjs",
  "recovery-progress-check.mjs", "recovery-roster-check.mjs", "restore-retry-check.mjs", "restore-chooser-focus-check.mjs",
  "formed-roster-check.mjs",
  "backup-check-retry-check.mjs", "setup-roster-check.mjs", "setup-roster-retry-check.mjs", "setup-invite-copy-check.mjs",
  "saved-recipient-check.mjs", "recipient-edit-scope-check.mjs",
  "public-solana-review-context-check.mjs", "website-balance-estimate-check.mjs",
  "website-review-wallet-scope-check.mjs", "website-request-close-check.mjs",
  "website-proposal-status-check.mjs", "website-publication-uncertain-check.mjs",
  "website-terminal-outcome-check.mjs", "website-saved-access-check.mjs",
  "public-send-entry-check.mjs", "public-send-outcome-check.mjs", "public-send-list-check.mjs",
  "public-receive-entry-check.mjs",
  "transaction-privacy-check.mjs", "swap-tracking-check.mjs"];
if (mode === "full") scripts.push("setup-intro-check.mjs", "onboarding-intent-check.mjs", "onboarding-motion-check.mjs",
  "onboarding-checkout-check.mjs",
  "first-deposit-check.mjs", "private-first-receive-check.mjs",
  "lesson-check.mjs", "context-education-check.mjs", "practice-payment-check.mjs", "balance-privacy-check.mjs",
  "walkthrough-check.mjs", "product-language-check.mjs",
  "sol-proposal-costs-check.mjs", "device-verify-action-check.mjs", "flow-audit.mjs",
  "interaction-press-check.mjs", "approval-rules-check.mjs", "overview-discretion-check.mjs",
  "offline-retry-check.mjs", "navigation-clearance-check.mjs");
const selected = scripts.filter((_, index) => index % shardCount === shardIndex);
const failures = [];
for (const script of selected) {
  const child = spawn(process.execPath, [fileURLToPath(new URL(script, import.meta.url))], {
    cwd: root, stdio: "inherit", env: { ...process.env,
      ZIGS_BROWSER_SMOKE: mode === "smoke" ? "1" : "0" },
  });
  const code = await new Promise((done, reject) => {
    child.once("error", reject); child.once("exit", (code) => done(code ?? 1));
  });
  if (!code) continue;
  failures.push(script);
  process.exitCode ||= code;
  if (shardCount === 1) break;
}
if (failures.length) console.error(`Browser checks failed: ${failures.join(", ")}`);
