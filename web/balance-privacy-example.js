import { createBalancePrivacyArt } from "./balance-privacy-art.js";
import { createLessonPlayback } from "./how-zigs-works-lesson-motion.js";

const DURATIONS = [5000, 5500, 5500];
const EXAMPLES = {
  ironwood: {
    title: "How Ironwood works",
    intro: "Fully shielded Zcash hides the sender, recipient, amount and memo from the public.",
    boundary: "A payment to a transparent address exposes that address and the amount sent to it.",
    details: [
      "Wallet members and anyone with the private invite link can read the shared wallet’s payment history. The recipient can read the memo sent to them.",
      "Your device reads shielded notes and builds the proof. If memo reading is enabled, the light-wallet service can see which transactions the wallet requests. Memo text stays encrypted.",
    ],
    steps: [
      ["Wallet view", "The sending wallet can read the payment details before it creates the proof."],
      ["Seal & prove", "Zcash checks the payment with a proof while the shielded details stay hidden."],
      ["Public view", "Anyone can see the transaction and its fee. The shielded payment details stay hidden."],
    ],
  },
  rings: {
    title: "Helius Privacy Rings",
    intro: "A private transfer hides the asset and amount on-chain. Wallet owner addresses stay public.",
    boundary: "Deposits and withdrawals show the asset and amount. The fee payer is public on Solana.",
    details: [
      "Wallet devices can read their balance and history. Helius can see owner-key and note queries, along with connection details.",
      "Zigs builds payment proofs on your device. Solana can check the proof with the transfer details still encrypted.",
    ],
    steps: [
      ["Deposit", "The source account, asset and amount are public. The balance inside the ring is encrypted."],
      ["Through the ring", "The proof lets Solana check the transfer. The asset and amount are encrypted, while both owner addresses stay public."],
      ["Private receipt", "The recipient can read their private balance. The asset and amount stay encrypted on-chain."],
    ],
  },
};

const TITLE = "balance-privacy-title";
const STAGE = "balance-privacy-stage";

export function createBalancePrivacyExample(el, icon, kind, { onClose }) {
  const { title, intro, boundary, details, steps } = EXAMPLES[kind];
  const art = createBalancePrivacyArt(el, icon, kind);
  const controls = steps.map(([label], index) => el("button", {
    class: "balance-privacy-step", type: "button", "data-privacy-step": String(index),
    "data-key": `balance-privacy-step-${index}`, "aria-controls": STAGE,
    "aria-pressed": String(index === 0), onclick: () => playback.select(index),
  }, label));
  const stage = el("p", { class: "balance-privacy-stage", id: STAGE, role: "status",
    "aria-atomic": "true", "data-privacy-stage": "0" }, steps[0][1]);
  let current = 0, playing = false, available = false, hasPlayed = false, active = false;
  const play = el("button", { class: "balance-privacy-play", type: "button", "data-privacy-play": "",
    "data-key": "balance-privacy-play", "aria-disabled": "true", onclick: () => {
      if (!available) return;
      if (playing) playback.pause();
      else {
        play.closest(".balance-privacy-dialog")?.scrollTo({ top: 0, behavior: "instant" });
        hasPlayed = true;
        playback.play();
      }
    },
  }, "Play example");

  const playback = createLessonPlayback(art.element, {
    durations: DURATIONS,
    onChange(index, animate) {
      art.render(index, animate);
      if (index === current) return;
      controls[current].setAttribute("aria-pressed", "false");
      controls[index].setAttribute("aria-pressed", "true");
      stage.dataset.privacyStage = String(index);
      stage.textContent = steps[index][1];
      current = index;
    },
    onPlaybackChange: updatePlayback,
  });
  function updatePlayback(isPlaying = playing, isAvailable = available) {
    playing = isPlaying;
    available = isAvailable;
    const manual = active && !playback.allowsMotion();
    if (manual && play.ownerDocument.activeElement === play) controls[current].focus({ preventScroll: true });
    play.hidden = manual;
    play.toggleAttribute("data-playing", playing);
    play.setAttribute("aria-disabled", String(!available));
    play.textContent = playing ? "Pause playback" : manual ? "Use the steps below"
        : hasPlayed ? "Replay example" : "Play example";
  }
  art.render(0, false);

  return {
    element: el("section", { class: "dialog balance-privacy-dialog", "data-balance-privacy-dialog": kind,
      role: "dialog", "aria-modal": "true", "aria-labelledby": TITLE, "aria-describedby": "balance-privacy-intro" },
    el("header", { class: "card-head balance-privacy-header" },
      el("h2", { id: TITLE }, title),
      el("button", { class: "icon-btn", type: "button", "aria-label": "Close privacy explainer",
        "data-first-focus": "", "data-key": "balance-privacy-close", onclick: onClose }, icon("close"))),
    el("p", { class: "balance-privacy-intro", id: "balance-privacy-intro" }, intro),
    el("div", { class: "balance-privacy-visual" },
      el("p", { class: "balance-privacy-example-label" }, "Example payment"), art.element, play),
    el("div", { class: "balance-privacy-controls", role: "group", "aria-label": "Example steps" }, controls),
    stage,
    el("p", { class: "balance-privacy-boundary" }, boundary),
    el("details", { class: "balance-privacy-details" },
      el("summary", { "data-key": "balance-privacy-details" }, "What wallet members and services can see"),
      details.map((detail) => el("p", {}, detail)))),
    setActive(isActive) {
      if (active === isActive) return;
      active = isActive;
      playback.setActive(isActive);
      updatePlayback();
    },
    destroy() {
      playback.destroy();
      art.destroy();
    },
  };
}
