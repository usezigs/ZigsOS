import React from "react";
import "./emblem.css";
import { emblem } from "./index.js";

/**
 * Decorative emblem host for the OpenGlass shell. The effect cleanup is the disposal path:
 * when React stops rendering this element the WebGL context, observers and listeners go.
 * `place` is one of "welcome", "overview" or "rule" and fixes the size (see emblem.css).
 */
export function Emblem({ kind, place, data = null, className = "" }) {
  const host = React.useRef(null), mounted = React.useRef(null);
  const devices = data?.devices, required = data?.required, approved = data?.approved;
  React.useEffect(() => {
    mounted.current = emblem.mount(host.current, kind, { data: { devices, required, approved } });
    return () => {
      mounted.current?.dispose();
      mounted.current = null;
    };
    // Data changes go through update() below; they must not remount the context.
  }, [kind]);
  React.useEffect(() => {
    mounted.current?.update({ devices, required, approved });
  }, [devices, required, approved]);
  return <span ref={host} className={("zigs-emblem3d " + className).trim()}
    data-emblem-kind={kind} data-emblem-place={place} aria-hidden="true" />;
}
