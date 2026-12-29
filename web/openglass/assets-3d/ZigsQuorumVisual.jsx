import React from "react";
import { Emblem } from "./Emblem.jsx";

/**
 * The approval rule as plates on a plinth. Pass only what the wallet reports:
 * `devices` (1-7), `required`, and `approved` only while a payment is in view. It draws
 * counts, not identities, and makes no statement about how approvals are computed.
 */
export function ZigsQuorumVisual({ devices, required, approved = null, className }) {
  return <Emblem kind="quorum" place="rule" className={className}
    data={{ devices, required, approved }} />;
}
