import { mainnetSetup } from "./tor-setup-policy.js";

// The formation-only paths and legacy drafts keep the steps they already support.
export const approvalBeforeBrowserProtection = (draft) =>
  !!draft?.ownership && !globalThis.zigsFileSetup && !mainnetSetup();

// Presentation choices. The existing wallet form validates the resulting n and t again on submit.
export function intentRules(ownership, people, fileSetup = false) {
  const n = fileSetup ? 2 : people;
  if (ownership === "shared") {
    if (!Number.isInteger(n) || n < 2 || n > 7) return [];
    const options = Array.from({ length: n - 1 }, (_, index) => {
      const t = index + 2;
      return { n, t, title: t === n ? "Everyone must approve" : "Any " + t + " people can approve",
        detail: t === n ? "Payments pause as soon as one person’s device is unavailable."
          : n - t === 1 ? "Payments can continue if one person’s device is unavailable."
            : "Payments can continue if up to " + (n - t) + " people’s devices are unavailable." };
    });
    if (!fileSetup) options.push({ n, t: 1, title: "Any one person",
      detail: "Anyone with a signing device, or its recovery file and passphrase, can spend all wallet funds alone." });
    return options;
  }
  const both = { n: 2, t: 2, title: "Both devices must approve",
    detail: "Use two separate devices for every payment. Losing either stops payments until you restore access." };
  return fileSetup ? [both] : [
    { n: 1, t: 1, title: "Just me on this device",
      detail: "This device can approve payments on its own." },
    both,
    { n: 3, t: 2, title: "Any two of three devices",
      detail: "Keep one as a backup. Any two can approve if one device is unavailable." },
  ];
}

export function approvalParticipantLabel(ownership, index) {
  if (ownership === "shared") return index === 0 ? "You" : "Person " + (index + 1);
  return index === 0 ? "This device" : "Device " + (index + 1);
}
