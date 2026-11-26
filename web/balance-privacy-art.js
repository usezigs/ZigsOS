import { createInterfaceMotionScope } from "./interface-motion.js";

const ART_DIRECTORY = "/assets/education/";
const PACKET_IMAGE = ART_DIRECTORY + "payment-packet.webp";

const SCENES = {
  ironwood: {
    image: "ironwood-scene.webp",
    nodes: [
      ["sender", "Zigs wallet", ""],
      ["pool", "Ironwood", ""],
      ["destination", "Public ledger", ""],
    ],
    beats: [
      {
        visibility: "wallet", packet: "open", note: "Payment details · Wallet view",
        fields: [["wallet", "Sender"], ["wallet", "Recipient"], ["wallet", "Amount · 0.25 ZEC"], ["wallet", "Memo"]],
      },
      {
        visibility: "hidden", packet: "sealed", note: "Payment details stay shielded",
        fields: [["private", "Sender"], ["private", "Recipient"], ["private", "Amount"], ["private", "Memo"]],
      },
      {
        visibility: "hidden", packet: "proof", note: "Sender, recipient, amount and memo stay hidden",
        fields: [["public", "Proof"], ["public", "Fee"], ["private", "Payment details"]],
      },
    ],
  },
  rings: {
    image: "helius-ring-scene.webp",
    nodes: [
      ["sender", "Zigs wallet", "Public address"],
      ["pool", "Privacy Ring", ""],
      ["destination", "Recipient", "Public address"],
    ],
    beats: [
      {
        visibility: "public", packet: "open", note: "The asset and amount are public at deposit",
        fields: [["public", "Asset · SOL"], ["public", "Amount · 2 SOL"]],
      },
      {
        visibility: "hidden", packet: "sealed", note: "The asset and amount are encrypted on-chain",
        fields: [["private", "Asset"], ["private", "Amount"]],
      },
      {
        visibility: "hidden", packet: "sealed", note: "Received privately · Still encrypted on-chain",
        fields: [["private", "Asset"], ["private", "Amount"]],
      },
    ],
  },
};

const packetAt = (x, y, scale = 1, tilt = 0) =>
  `translate(${x - 50}%, ${y - 50}%) scale(${scale}) rotate(${tilt}deg)`;

const STOPS = [packetAt(17, 47), packetAt(49, 49, .93), packetAt(83, 47)];
const PATHS = [
  {
    seconds: 1.6,
    transform: [packetAt(17, 58, .68, -10), packetAt(17, 45, 1.06, 2), STOPS[0]],
    opacity: [0, 1, 1], offset: [0, .74, 1],
  },
  {
    seconds: 2.6,
    transform: [STOPS[0], packetAt(22, 45, 1.06, -6), packetAt(37, 47, .76, -4), STOPS[1]],
    opacity: [1, 1, .86, 1], offset: [0, .34, .69, 1],
  },
  {
    seconds: 2.4,
    transform: [STOPS[1], packetAt(57, 49, .74, 4), packetAt(75, 44, 1.05, -3), STOPS[2]],
    opacity: [1, .88, 1, 1], offset: [0, .29, .8, 1],
  },
];

const FIELD_ICONS = { wallet: "wallet", public: "browser", private: "lock" };

function picture(el, name, className) {
  return el("img", { class: className, src: ART_DIRECTORY + name, alt: "", draggable: "false",
    width: 944, height: 944 });
}

function animateFrames(target, values, { duration, ease, delay = 0 }) {
  const easing = Array.isArray(ease) ? `cubic-bezier(${ease.join(",")})` : ease;
  return target.animate(values, { duration: duration * 1000, delay: delay * 1000, easing });
}

/** A read-only scene. The lesson player owns the selected beat and visibility policy. */
export function createBalancePrivacyArt(el, icon, kind) {
  const scene = SCENES[kind];
  if (!scene) throw new RangeError("Unknown balance privacy illustration");

  const fields = el("div", { class: "balance-privacy-scene-fields" });
  const note = el("p", { class: "balance-privacy-scene-note" });
  const open = el("span", { class: "balance-privacy-packet-open" },
    icon(kind === "rings" ? "sol" : "zec"));
  const sealed = el("img", { class: "balance-privacy-packet-sealed", src: PACKET_IMAGE, alt: "",
    width: 360, height: 180, draggable: "false" });
  const proof = el("span", { class: "balance-privacy-packet-proof" }, icon("check"));
  const indicator = el("span", { class: "balance-privacy-packet-indicator" }, icon("lock"));
  const packet = el("div", { class: "balance-privacy-packet", "data-motion-mark": "" },
    el("div", { class: "balance-privacy-packet-content" }, open, sealed, proof, indicator));
  const portal = el("span", { class: "balance-privacy-portal-marker", "data-motion-mark": "" });
  const art = el("div", { class: "balance-privacy-art", "data-balance-privacy-art": kind, "aria-hidden": "true" },
    picture(el, scene.image, "balance-privacy-scene-image"),
    fields, portal,
    el("div", { class: "balance-privacy-packet-track" }, packet),
    el("div", { class: "balance-privacy-scene-labels" }, scene.nodes.map(([node, label, detail]) =>
      el("div", { class: "balance-privacy-scene-label", "data-scene-node": node },
        el("span", {}, label), detail ? el("small", {}, detail) : null))), note);
  const motion = createInterfaceMotionScope(art);
  let current = -1;

  function paint(step) {
    const beat = scene.beats[step];
    art.dataset.artStep = String(step);
    art.dataset.visibility = beat.visibility;
    art.dataset.packetState = beat.packet;
    fields.replaceChildren(...beat.fields.map(([visibility, label]) =>
      el("span", { class: "balance-privacy-scene-field", "data-privacy-field": visibility },
        icon(FIELD_ICONS[visibility]), el("span", {}, label))));
    note.textContent = beat.note;
    packet.style.transform = STOPS[step];
    open.style.opacity = beat.packet === "open" ? "1" : "0";
    sealed.style.opacity = beat.packet === "sealed" ? "1" : "0";
    proof.style.opacity = beat.packet === "proof" ? "1" : "0";
    indicator.style.opacity = beat.packet === "sealed" ? "1" : "0";
  }

  function travel(step) {
    const { seconds, ...path } = PATHS[step];
    motion.play(animateFrames, packet, path, "content", { duration: seconds });
    if (step === 1) {
      // The field labels change immediately. Only the fictional packet changes material.
      const offset = [0, .16, .36, 1];
      motion.play(animateFrames, open, { opacity: [1, 1, 0, 0], offset }, "content", { duration: seconds });
      motion.play(animateFrames, sealed, { opacity: [0, 0, 1, 1], offset }, "content", { duration: seconds });
      motion.play(animateFrames, indicator, { opacity: [0, 0, 1, 1], offset }, "content", { duration: seconds });
      motion.play(animateFrames, portal, {
        transform: ["translate(-50%,-50%) scale(.8)", "translate(-50%,-50%) scale(1.18)", "translate(-50%,-50%) scale(1.3)"],
        opacity: [0, .8, 0],
      }, "content", { duration: 1.2, delay: 1.1 });
    } else if (step === 2 && kind === "ironwood") {
      const offset = [0, .12, .32, 1];
      motion.play(animateFrames, sealed, { opacity: [1, 1, 0, 0], offset }, "content", { duration: seconds });
      motion.play(animateFrames, proof, { opacity: [0, 0, 1, 1], offset }, "content", { duration: seconds });
    }
  }

  function render(step, animate = false) {
    if (!scene.beats[step]) return;
    motion.settle();
    if (current !== step) {
      paint(step);
      current = step;
    }
    if (animate && typeof packet.animate === "function" && motion.allowed()) travel(step);
  }

  render(0);
  return { element: art, render, destroy: motion.destroy };
}
