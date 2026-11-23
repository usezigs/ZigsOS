import React from "react";
import { createInterfaceMotionScope } from "../interface-motion.js";

export function EdgeShine() {
  return <span className="openglass-edge-shine" aria-hidden="true" />;
}

// Reflections respond to interaction; controls never bob while someone is reading or typing.
export function installMaterialMotion(root) {
  const doc = root.ownerDocument, win = doc.defaultView;
  const observed = new Set();
  let destroyed = false;
  const scope = createInterfaceMotionScope(root, { material: true, onChange: () => setMotion() });
  const observer = typeof win.IntersectionObserver === "function"
    ? new win.IntersectionObserver((entries) => {
      if (destroyed) return;
      for (const entry of entries)
        entry.target.toggleAttribute("data-openglass-visible", entry.isIntersecting);
    }, { threshold: 0 }) : null;
  const setMotion = () => {
    if (destroyed) return;
    const on = scope.allowed();
    root.toggleAttribute("data-openglass-motion", on);
    for (const overlay of doc.querySelectorAll(".openglass-overlay"))
      overlay.toggleAttribute("data-openglass-motion", on);
  };
  setMotion();
  const sync = () => {
    if (destroyed) return;
    for (const node of observed) if (!node.isConnected) {
      observer?.unobserve(node); observed.delete(node);
    }
    for (const node of doc.querySelectorAll("#openglass-root .openglass-edge-shine, .openglass-overlay .openglass-edge-shine")) {
      if (observed.has(node)) continue;
      observed.add(node);
      if (observer) observer.observe(node);
      else node.setAttribute("data-openglass-visible", "");
    }
    setMotion();
  };
  sync.settle = () => {
    if (destroyed) return;
    root.removeAttribute("data-openglass-motion");
    for (const overlay of doc.querySelectorAll(".openglass-overlay"))
      overlay.removeAttribute("data-openglass-motion");
  };
  sync.destroy = () => {
    if (destroyed) return;
    sync.settle();
    destroyed = true;
    observer?.disconnect();
    for (const node of observed) node.removeAttribute("data-openglass-visible");
    observed.clear();
    scope.destroy();
  };
  return sync;
}
