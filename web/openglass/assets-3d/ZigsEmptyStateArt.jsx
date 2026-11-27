import React from "react";
import "./emblem.css";

// Line-only spot art for empty states, drawn on a 96 x 96 grid in the machined vocabulary of
// the emblems: chamfered plates, a plinth, engraved bands. No colour, no motion, no claims.
const ART = {
  // An empty slab: the engraved face with nothing in its recess yet.
  wallet: <>
    <path className="zigs-spot-art-face" d="M30 14h36l4 4v60l-4 4H30l-4-4V18z" />
    <path className="zigs-spot-art-faint" d="M34 30h28v36H34z" />
    <path className="zigs-spot-art-line" d="M34 58c10 0 18-8 28-8M34 46c10 0 18-8 28-8" />
    <path className="zigs-spot-art-faint" d="M18 88h60" />
  </>,
  // A ledger with ruled, unwritten rows.
  activity: <>
    <path className="zigs-spot-art-face" d="M18 22h56l4 4v8H14v-8z" />
    <path className="zigs-spot-art-line" d="M14 46h64M14 58h64" />
    <path className="zigs-spot-art-faint" d="M14 70h64M14 82h40" />
    <path className="zigs-spot-art-line" d="M22 28h12" />
  </>,
  // A plinth with unseated plate positions: nothing is waiting for approval.
  approvals: <>
    <ellipse className="zigs-spot-art-face" cx="48" cy="72" rx="36" ry="10" />
    <path className="zigs-spot-art-line" d="M12 72v6c0 5.5 16 10 36 10s36-4.5 36-10v-6" />
    <path className="zigs-spot-art-faint"
      d="M24 30h8v38h-8zM44 26h8v44h-8zM64 30h8v38h-8z" strokeDasharray="3 4" />
  </>,
};

/** `kind`: "wallet", "activity" or "approvals". Decorative; pair it with the empty-state text. */
export function ZigsEmptyStateArt({ kind, className = "" }) {
  const art = ART[kind];
  if (!art) return null;
  return <svg className={("zigs-spot-art " + className).trim()} viewBox="0 0 96 96"
    data-spot-art={kind} aria-hidden="true" focusable="false">{art}</svg>;
}
