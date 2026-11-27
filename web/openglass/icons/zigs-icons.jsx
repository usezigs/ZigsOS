import React from "react";
import { iconSpec, pathAttributes, VIEW_BOX } from "./model.js";

export function ZigsIcon({ name, size, variant }) {
  const spec = iconSpec(name, size, variant);
  return (
    <span className="symbol zi" data-icon={name} data-zi-name={spec.name} data-zi-size={spec.size}
      aria-hidden="true">
      <svg viewBox={VIEW_BOX} width={spec.size} height={spec.size} fill="currentColor"
        focusable="false">
        {spec.paths.map(path => <path key={path.d} {...pathAttributes(path, spec.size)} />)}
      </svg>
    </span>
  );
}
