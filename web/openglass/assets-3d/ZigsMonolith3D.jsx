import React from "react";
import { Emblem } from "./Emblem.jsx";

/** The Zigs emblem: engraved graphite slab. `place` is "welcome" (240/160 px) or "overview". */
export function ZigsMonolith3D({ place = "welcome", className }) {
  return <Emblem kind="monolith" place={place} className={className} />;
}
