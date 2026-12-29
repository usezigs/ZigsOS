import React from "react";
import {
  Progress as GlisseProgress,
  Slider as GlisseSlider,
  Spinner as GlisseSpinner,
  Switch as GlisseSwitch,
} from "glisse";

export function GlisseIsland({ entry }) {
  const { kind, attrs, options } = entry;
  if (kind === "glisse-switch") {
    return (
      <GlisseSwitch
        checked={!!options.checked}
        disabled={!!options.disabled}
        onCheckedChange={options.onChange}
        aria-label={attrs["aria-label"]}
        data-key={attrs["data-key"]}
      />
    );
  }
  if (kind === "glisse-slider") {
    return (
      <GlisseSlider
        value={options.value}
        min={options.min}
        max={options.max}
        step={options.step}
        disabled={!!options.disabled}
        onValueChange={options.onChange}
        aria-label={attrs["aria-label"]}
      />
    );
  }
  if (kind === "glisse-progress") {
    return (
      <GlisseProgress
        value={options.value}
        max={options.max ?? 100}
        aria-label={attrs["aria-label"] || "Progress"}
      />
    );
  }
  if (kind === "glisse-spinner") {
    return (
      <GlisseSpinner
        size={options.size || "sm"}
        aria-label={attrs["aria-label"] || undefined}
        aria-hidden={attrs["aria-label"] ? undefined : "true"}
      />
    );
  }
  return null;
}
