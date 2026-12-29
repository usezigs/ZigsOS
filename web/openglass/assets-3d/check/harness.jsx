// Check-only page. It mounts the real components and the real `emblem.mount` path; the
// rule values below are synthetic display inputs, not wallet data.
import React from "react";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import "./harness.css";
import { emblem } from "../index.js";
import { ZigsEmptyStateArt } from "../ZigsEmptyStateArt.jsx";
import { ZigsMonolith3D } from "../ZigsMonolith3D.jsx";
import { ZigsQuorumVisual } from "../ZigsQuorumVisual.jsx";

let apply = () => {};

function Screen({ view, rule }) {
  if (view === "welcome") return <div className="emblem-stage">
    <ZigsMonolith3D place="welcome" /><p>Your money, approved by your devices.</p>
  </div>;
  if (view === "rule") return <div className="emblem-stage">
    <ZigsQuorumVisual {...rule} /><p>{rule.required} of {rule.devices} devices approve.</p>
  </div>;
  if (view === "empty") return <div className="emblem-stage">
    {["wallet", "activity", "approvals"].map(kind => <ZigsEmptyStateArt key={kind} kind={kind} />)}
  </div>;
  return <div className="emblem-stage"><p>Nothing mounted.</p></div>;
}

function Harness() {
  const [state, setState] = React.useState({ view: "none", rule: { devices: 3, required: 2 } });
  apply = next => flushSync(() => setState(current => ({ ...current, ...next })));
  return <Screen view={state.view} rule={state.rule} />;
}

createRoot(document.getElementById("app")).render(<Harness />);

window.emblemHarness = {
  go: view => apply({ view }),
  rule: rule => apply({ rule }),
  /** Mounts through the plain controller path, outside React. */
  raw(kind, data) {
    const stage = document.createElement("div"), host = document.createElement("span");
    stage.className = "emblem-stage";
    host.dataset.emblemPlace = kind === "quorum" ? "rule" : "welcome";
    stage.append(host);
    document.body.append(stage);
    const mounted = emblem.mount(host, kind, { data });
    return { host, dispose() { mounted.dispose(); stage.remove(); } };
  },
};
