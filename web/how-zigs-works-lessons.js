// Fixed teaching examples. These choices never read a wallet or carry out an operation.
import { createLessonArt } from "./how-zigs-works-lesson-art.js";
import { createLessonPlayback } from "./how-zigs-works-lesson-motion.js";

const lessons = {
  privacy: {
    heading: "Who can see this Zcash payment?",
    intro: "Choose a recipient type to see which payment details appear onchain.",
    label: "Zcash recipient type",
    durations: [4200, 4200],
    steps: [
      {
        choice: "Shielded recipient",
        result: "The recipient address and amount are shielded",
        detail: "The recipient and authorized wallet readers can read an encrypted memo.",
      },
      {
        choice: "Transparent recipient",
        result: "The recipient address and amount are public",
        detail: "Shielded inputs and change can remain protected. A transparent recipient cannot receive a memo.",
      },
    ],
    facts: [
      ["Public chain", "The transaction, timing, fee, expiry, and action count remain visible with either recipient."],
      ["Wallet and service access", "Authorized wallet readers can see shared payment details. Services can observe coordination or request metadata, such as timing and which transactions are requested."],
    ],
  },
  recovery: {
    heading: "What if you lose a device?",
    intro: "This example wallet needs any 2 of 3 distinct signing shares: A, B, and C. Begin with B and C missing.",
    label: "Device recovery examples",
    durations: [3100, 3200, 3700],
    steps: [
      {
        choice: "B and C missing",
        result: "Only A is available",
        detail: "1 distinct share. B and C are missing. Payments stop because the rule requires 2 distinct shares.",
      },
      {
        choice: "Copy A",
        result: "A copy still counts as one share",
        detail: "1 distinct share. The copy occupies the same signing place as A. B and C are still missing, so payments remain blocked.",
      },
      {
        choice: "Restore original B",
        result: "A and B can meet the approval rule",
        detail: "2 distinct shares after restoring and verifying B’s original share from a compatible encrypted recovery file with its separate passphrase. C is still missing.",
      },
    ],
    facts: [
      ["Recovery evidence", "Saved-file labels and remote reports record claims about a backup. Verify the restored original share against the wallet before relying on it."],
    ],
  },
  deposit: {
    heading: "Who can see this Zcash deposit?",
    intro: "Compare two sources sending ZEC to the same shielded recipient.",
    label: "Zcash deposit source",
    durations: [4200, 4200],
    steps: [
      {
        choice: "Shielded source",
        result: "Both ends are shielded",
        detail: "In this example, the payment stays in the same shielded pool. The public chain does not show the sender address, recipient address, or amount.",
      },
      {
        choice: "Transparent source",
        result: "The source and amount entering the pool are public",
        detail: "The public chain shows the transparent source addresses and the net amount entering the shielded pool in this example. The shielded recipient address stays hidden.",
      },
    ],
    facts: [
      ["Public chain", "The transaction, fee, and timing are visible with either source."],
      ["Sender and wallet", "The sender still knows what they sent. Authorized readers of the receiving wallet can see the deposit details."],
    ],
  },
  approval: {
    heading: "How do device approvals work?",
    intro: "This example needs approval from any 2 of 3 distinct signing devices.",
    label: "Device approval examples",
    durations: [3100, 3200, 3700],
    steps: [
      {
        choice: "One approval",
        result: "The payment needs another approval",
        detail: "Device A has approved. The payment still needs a second distinct device to approve.",
      },
      {
        choice: "Two approvals",
        result: "A and B meet the approval rule",
        detail: "Devices A and B have each approved the proposal. Device C does not need to approve this example.",
      },
      {
        choice: "One unavailable",
        result: "A and C meet the same rule",
        detail: "Device B is unavailable. Devices A and C have each approved. The rule still requires two distinct approvals.",
      },
    ],
    facts: [
      ["What counts", "An available device must still review and approve the proposal before its approval counts."],
      ["After approval", "The payment still needs to be signed and submitted. A submitted payment still awaits network confirmation."],
    ],
  },
};

export function createLesson(el, kind, { prefix = "", compact = false } = {}) {
  const { heading, intro, label, durations, steps, facts = [] } = lessons[kind];
  const key = (name) => (prefix ? prefix + "-" : "") + name + "-" + kind;
  const headingKey = key("lesson-heading");
  const outcomeId = key("lesson-outcome");
  const title = el("h4", { id: headingKey, "data-key": headingKey, tabindex: "-1",
    onfocus: revealHeading }, heading);
  const outcomes = steps.map(({ result, detail }) => el("div", { class: "hw-lesson-state", "aria-hidden": "true" },
    el("h5", { class: "hw-lesson-result" }, result), compact ? null : el("p", {}, detail)));
  const outcome = el("div", { class: "hw-lesson-outcome", id: outcomeId }, outcomes);
  const explanations = compact ? steps.map(({ detail }) => el("p", { "aria-hidden": "true" }, detail)) : [];
  const captions = compact ? [] : steps.map(({ result }) => el("span", {}, result));
  const caption = compact ? null : el("p", { class: "hw-lesson-caption", "aria-hidden": "true" }, captions);
  const announcement = el("p", { class: "sr-only", role: "status", "aria-live": "polite", "aria-atomic": "true" });
  const art = createLessonArt(kind);
  let playing = false, available = false, played = false, current = -1, manual = false;
  const controls = steps.map(({ choice }, index) => el("button", { type: "button",
    "data-lesson-choice": String(index), "data-key": key("lesson") + "-" + index,
    "aria-controls": outcomeId, "aria-pressed": "false", onclick: () => select(index),
    onkeydown: (event) => {
      const choices = { ArrowRight: index + 1, ArrowDown: index + 1, ArrowLeft: index - 1, ArrowUp: index - 1,
        Home: 0, End: steps.length - 1 };
      if (!Object.hasOwn(choices, event.key)) return;
      event.preventDefault();
      const next = (choices[event.key] + steps.length) % steps.length;
      select(next);
      controls[next].focus();
    } }, choice));
  const play = el("button", { class: "hw-lesson-play", type: "button", "aria-disabled": "true",
    "data-key": key("lesson-play"), onfocus: compact ? () => {
      const doc = play.ownerDocument;
      doc.defaultView.requestAnimationFrame(() => {
        if (doc.activeElement === play && playback.allowsMotion()) frameContextPlayback(play);
      });
    } : null, onclick: () => {
      if (!available) return;
      if (playing) playback.pause();
      else {
        played = true;
        if (compact && current === 0) announcement.textContent = steps[0].result;
        playback.play();
        if (compact) frameContextPlayback(play);
        else framePlayback(art.element, play);
      }
    } }, "Play example");
  const playback = createLessonPlayback(art.element, {
    durations, onChange: present,
    onPlaybackChange: (isPlaying, isAvailable) => {
      playing = isPlaying;
      available = isAvailable;
      play.setAttribute("aria-disabled", String(!available));
      play.textContent = playing ? "Pause playback" : played ? "Replay example" : "Play example";
    },
  });
  function present(index, animate) {
    art.render(index, animate);
    if (index === current) return;
    const step = steps[index];
    controls.forEach((button, i) => button.setAttribute("aria-pressed", String(i === index)));
    outcomes.forEach((outcome, i) => outcome.setAttribute("aria-hidden", String(i !== index)));
    explanations.forEach((text, i) => text.setAttribute("aria-hidden", String(i !== index)));
    captions.forEach((text, i) => text.toggleAttribute("data-current", i === index));
    if (current >= 0 && (!compact || manual || animate))
      announcement.textContent = manual ? step.result + ". " + step.detail : step.result;
    current = index;
  }
  function select(index) {
    manual = true;
    playback.select(index);
    manual = false;
  }
  present(0, false);
  return {
    heading: title,
    element: el("section", { class: "hw-lesson", "data-lesson": kind, "aria-labelledby": headingKey,
      ...(compact ? { "data-lesson-compact": "" } : {}) },
      el("header", { class: "hw-lesson-heading" }, title, el("p", {}, intro)),
      el("div", { class: "hw-lesson-choices", role: "group", "aria-label": label }, controls),
      el("div", { class: "hw-lesson-body" },
        compact ? null : outcome,
        el("div", { class: "hw-lesson-visual" },
          ...(compact ? [outcome, art.element] : [art.element, caption, play])),
        compact ? el("div", { class: "hw-lesson-explanations" }, explanations) : null,
        facts.length ? el("dl", { class: "hw-lesson-facts" }, facts.map(([term, value]) =>
          el("div", {}, el("dt", {}, term), el("dd", {}, value)))) : null), announcement),
    setActive: playback.setActive,
    destroy: playback.destroy,
  };
}

function frameContextPlayback(play) {
  const doc = play.ownerDocument, win = doc.defaultView;
  const surface = play.closest(".dialog, .drawer");
  const frame = play.closest(".hw-lesson-visual");
  const frameBounds = frame.getBoundingClientRect();
  let scroller = win, top = 0, bottom = win.innerHeight;
  for (let parent = frame.parentElement; parent && parent !== doc.body; parent = parent.parentElement) {
    if (!/auto|scroll/.test(win.getComputedStyle(parent).overflowY) || parent.scrollHeight <= parent.clientHeight) continue;
    const bounds = parent.getBoundingClientRect();
    top = Math.max(top, bounds.top);
    bottom = Math.min(bottom, bounds.bottom);
    if (scroller === win) scroller = parent;
  }
  const header = surface ? surface.querySelector(".card-head, .drawer-head") : doc.querySelector(".wallet-context-header");
  const footer = surface?.querySelector(".dialog-actions, .drawer-foot");
  if (header && win.getComputedStyle(header).position === "sticky") top = Math.max(top, header.getBoundingClientRect().bottom);
  if (footer && win.getComputedStyle(footer).position === "sticky") bottom = Math.min(bottom, footer.getBoundingClientRect().top);
  if (bottom <= top) return;
  const inset = Math.max(0, Math.min(8, (bottom - top - frameBounds.height) / 2));
  const start = top + inset, end = bottom - inset;
  const latestTop = end - frameBounds.height;
  const nextTop = latestTop < start ? latestTop : Math.max(start, Math.min(latestTop, frameBounds.top));
  const shift = frameBounds.top - nextTop;
  if (Math.abs(shift) >= 1) scroller.scrollBy({ top: shift, behavior: "instant" });
}

function framePlayback(art, play) {
  // Native Tab may land on Play while the sticky toolbar obscures part of the artwork.
  const scroller = play.closest(".home-how-content");
  const toolbar = scroller?.querySelector(".hw-toolbar");
  if (!toolbar) return;
  const shift = toolbar.getBoundingClientRect().bottom - art.getBoundingClientRect().top;
  if (shift <= 0 || play.getBoundingClientRect().bottom + shift > scroller.getBoundingClientRect().bottom) return;
  scroller.scrollBy({ top: -Math.ceil(shift), behavior: "instant" });
}

function revealHeading(event) {
  const heading = event.currentTarget;
  if (!heading.hasAttribute("data-reveal-lesson")) return;
  heading.removeAttribute("data-reveal-lesson");
  const scroller = heading.closest(".home-how-content");
  const toolbar = scroller?.querySelector(".hw-toolbar");
  if (!toolbar) return;
  const top = scroller.getBoundingClientRect().top + toolbar.getBoundingClientRect().height + 12;
  scroller.scrollTop += heading.getBoundingClientRect().top - top;
}
