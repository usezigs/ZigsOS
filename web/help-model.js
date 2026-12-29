// The words of the Help part of Settings, and the diagnostics text. Help works offline: it holds
// no link and asks for nothing. The diagnostics hold a fixed list of facts and no line of the
// log, which has free text. Display only: nothing here sends anything.

import { SECURITY_DISCLOSURES } from "./security-disclosures.js";

export const HELP = [
  ["What does a payment need?",
    ("A payment needs the number of device approvals set by its rule, for " +
      "example 2 of 3. Each device approves with its own key share. After " +
      "enough approvals, the selected devices sign together while this " +
      "wallet is open on them. Zcash then needs Build proof and Send to " +
      "network. Solana follows its own sending or execution steps.")],
  ["What if a device is lost?",
    "Keep the devices that still work, and do not delete their data. While enough devices "
    + "remain to meet the approval rule, they can move the Zcash funds to a new wallet. A Solana "
    + "part does not move this way. With fewer devices, first restore devices from their backup "
    + "files. Zigs cannot go around the approval rule. The Security section has more."],
  ["Where is my recovery file?",
    "Look in your browser’s Downloads list. A device recovery file holds " +
    "one device’s signing " +
      "access. "
    + "One file can include Zcash and Solana if both were ready when you saved it. "
    + "Older separate files still work. For separate files, restore Zcash first, then Solana. "
    + "Keep each encrypted file and its passphrase apart. Security shows recorded saves and " +
      "checks. "
    + "Verify you can still open each file before you rely on it."],
  ["Does my passkey replace a recovery file?",
    "A passkey unlocks protected data in this browser. Keep recovery files and their passphrases "
    + "available for every device and chain you need to restore. If you lose the passkey or " +
      "browser data, "
    + "use the saved files. Keep the restored wallet open until Zigs checks that each restored " +
      "share belongs to it."],
  ["Do other devices need to stay open?",
    ("All devices must join during wallet setup. Later, payments need " +
      "enough approvals for the wallet’s rule. The selected devices must " +
      "then stay open to sign together. Keep the proposing device open too." +
      " Alerts depend on browser permissions and delivery; check Approvals " +
      "directly if an alert does not arrive.")],
  ["What is the difference between cancel, release hold, and resend?",
    "Waiting for approvals · Cancel payment asks devices to stop. If they stop before"
    + " enough devices sign, the payment cannot be sent.\n"
    + "Signing started · Another device may already have enough signatures. Cancelling"
    + " cannot revoke signed data held elsewhere.\n"
    + "Sent or unsure · Check Activity for the original transaction. Cancelling cannot"
    + " reverse a submitted payment. Release hold only removes this browser’s protection"
    + " against using the funds again.\n"
    + "Resend transaction submits the same signed transaction again. A new proposal is a"
    + " separate payment. Wait until you know what happened before creating another."],
  ["How do I recover a swap after closing this page?",
    "Open Swap in the same wallet and browser. If the receipt saved, select Resume tracking " +
      "under Saved swaps. "
    + "Older saved records can offer Check current status. Hide tracking closes the view while " +
      "the swap can still run. "
    + "Copy the recovery record before clearing browser data.\n"
    + "Deposit · Match the source transaction to the sending wallet’s history. Check the"
    + " network, amount and deposit address before sending anything else.\n"
    + "Payout · Confirm a reported payout in the destination wallet. Compare the"
    + " destination transaction and received amount with tracking.\n"
    + "Refund · A failed swap can still need a refund check. Find the refund address in"
    + " the recovery record and check its history on the source network. "
    + "If the payment or refund is missing, keep the record and check again before paying."],
  ["How do I replace devices?",
    ("Keep enough working devices to meet the current approval rule, or " +
      "restore their recovery files first. For Zcash, check the new wallet," +
      " then approve transfers under the old rule. More than one transfer " +
      "may be needed. SOL and USDC need separate moves; the Zcash move does" +
      " not transfer them. Update future receipt addresses after checking " +
      "the new wallet.")],
  ["What do the servers see?",
    ("The group server keeps encrypted wallet data. It sees which IP " +
      "addresses open which wallet, and when data is sent. It cannot read " +
      "the sealed data without the wallet secret. The light-wallet server " +
      "supplies blocks and sees the transactions that you send, but never " +
      "sees a secret key. On direct connections, it sees your IP address. " +
      "Testnet normally uses the Zigs Worker proxy, so the upstream node " +
      "sees the Worker IP. A direct fallback can expose your IP address. " +
      "The Worker also hosts the group server, so one operator sees both " +
      "traffic streams. Solana uses Helius, which sees your IP address and " +
      "public wallet keys. Private Solana payments require proofs on your " +
      "device; no spend witness goes to the Helius prover. The Zigs server " +
      "operator can link this wallet to its Solana addresses by timing. " +
      "Public mainnet Solana accounts expose balances and payments. Private" +
      " Solana hides payment amounts, but payee owner keys, deposits and " +
      "withdrawals remain public. The private program has upgrade authority" +
      " outside wallet approvals. Explorers see the addresses or " +
      "transaction IDs you open. When you send, Helius also sees the signed" +
      " transaction.")],
  ["How do I read the memos of payments to this wallet?",
    (
      "Open Incoming payment memos under Privacy & Network in Settings, "
      + "review the privacy disclosure and enable it. A memo is "
      + "only in "
    )
    + "the full transaction, so this browser then asks the light-wallet server for each "
    + "transaction that pays this wallet. That server learns which transactions pay this wallet. "
    + ("The setting is off until you turn it on. Turning it off stops new " +
      "memo requests; memos already downloaded stay in this browser.")],
  ["Why is my payment not done yet?",
    ("Zcash payments need approvals, signing, a proof, submission to the " +
      "network, and block confirmations. Solana payments have separate " +
      "sending or execution steps. Open the payment in Approvals or " +
      "Activity to see what remains. A submitted transaction is not yet " +
      "confirmed. Check Activity before proposing another payment when the " +
      "outcome is unknown.")],
  ["Which networks does Zigs use?",
    "Zigs uses Zcash testnet or mainnet, and Solana Devnet. Testnet and Devnet use test coins. "
    + "Mainnet uses real ZEC. "
    + ("Where the server offers it, mainnet wallets can use public Solana " +
      "accounts with real SOL and USDC, or private Solana wallets with real" +
      " SOL. Public Solana balances and payments are visible on chain. " +
      "Private Solana hides payment amounts, but payee owner keys and " +
      "public deposits and withdrawals remain visible. The private " +
      "program's upgrade authority is outside wallet approvals. Both modes " +
      "need the wallet's approval rule for payments. Every wallet device " +
      "can see the recipients and amounts.")],
  ["Has Zigs been audited?", SECURITY_DISCLOSURES[0][1]],
  ["How is the private Solana program managed?", SECURITY_DISCLOSURES[1][1]],
];

/**
 * The diagnostics text. `facts` is a list of [name, value] pairs that the page chose: counts,
 * words of a fixed list and facts of the browser. It holds no free text, so no name, note,
 * amount, address, key or link of the wallet can get in.
 */
export const diagnosticsText = (facts) => ["Zigs diagnostics",
  "Made in this browser. Zigs sends nothing.", "",
  ...facts.map(([name, value]) => name + ": " + value)].join("\n");
