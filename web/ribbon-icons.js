import { ribbonExtraIcons } from "./ribbon-extra-icons.js";

// Zigs Split-Tone Monolith icon geometry: 100% primary monolith + 36% metallic-silver plane.
const paths = Object.freeze({
  "home": [
    { "d": "M5.7 3.5H8.8C10 3.5 11 4.5 11 5.7V10.8C11 12 10 13 8.8 13H5.7C4.5 13 3.5 12 3.5 10.8V5.7C3.5 4.5 4.5 3.5 5.7 3.5Z" },
    { "opacity": "0.38", "d": "M15.2 3.5H18.3C19.5 3.5 20.5 4.5 20.5 5.7V7.5C20.5 8.7 19.5 9.7 18.3 9.7H15.2C14 9.7 13 8.7 13 7.5V5.7C13 4.5 14 3.5 15.2 3.5Z" },
    { "opacity": "0.38", "d": "M5.7 14.8H8.8C10 14.8 11 15.8 11 17V18.3C11 19.5 10 20.5 8.8 20.5H5.7C4.5 20.5 3.5 19.5 3.5 18.3V17C3.5 15.8 4.5 14.8 5.7 14.8Z" },
    { "d": "M15.2 11.5H18.3C19.5 11.5 20.5 12.5 20.5 13.7V18.3C20.5 19.5 19.5 20.5 18.3 20.5H15.2C14 20.5 13 19.5 13 18.3V13.7C13 12.5 14 11.5 15.2 11.5Z" }
  ],
  "addressBook": [
    { "opacity": "0.36", "d": "M4.5 5.5C4.5 4.4 5.4 3.5 6.5 3.5H8V20.5H6.5C5.4 20.5 4.5 19.6 4.5 18.5V5.5Z" },
    { "fill-rule": "evenodd", "d": "M8 3.5H17.5C19.2 3.5 20.5 4.8 20.5 6.5V17.5C20.5 19.2 19.2 20.5 17.5 20.5H8V3.5ZM14.2 7.4C12.9 7.4 11.9 8.4 11.9 9.7C11.9 11 12.9 12 14.2 12C15.5 12 16.5 11 16.5 9.7C16.5 8.4 15.5 7.4 14.2 7.4ZM10.4 16.5H18C17.6 14.4 16.1 13.2 14.2 13.2C12.3 13.2 10.8 14.4 10.4 16.5Z" }
  ],
  "chat": [
    { "fill": "currentColor", "fill-opacity": "0.15", "stroke": "currentColor", "stroke-width": "1.65", "stroke-linecap": "round", "stroke-linejoin": "round", "d": "M5 5.5H19C19.8 5.5 20.5 6.2 20.5 7V15.5C20.5 16.3 19.8 17 19 17H9.5L5.5 20V17H5C4.2 17 3.5 16.3 3.5 15.5V7C3.5 6.2 4.2 5.5 5 5.5Z" }
  ],
  "unshield": [
    { "opacity": "0.3", "d": "M12 3L19.2 5.9V11.8C19.2 16.1 16.2 19.4 12 20.9C7.8 19.4 4.8 16.1 4.8 11.8V5.9L12 3Z" },
    { "d": "M4.1 4.1C4.5 3.7 5.2 3.7 5.6 4.1L19.9 18.4C20.3 18.8 20.3 19.5 19.9 19.9C19.5 20.3 18.8 20.3 18.4 19.9L4.1 5.6C3.7 5.2 3.7 4.5 4.1 4.1Z" }
  ],
  "approvals": [
    { "fill": "currentColor", "fill-opacity": "0.14", "stroke": "currentColor", "stroke-width": "1.65", "stroke-linecap": "round", "stroke-linejoin": "round", "d": "M6.5 4H17.5C18.9 4 20 5.1 20 6.5V17.5C20 18.9 18.9 20 17.5 20H6.5C5.1 20 4 18.9 4 17.5V6.5C4 5.1 5.1 4 6.5 4Z" },
    { "fill": "none", "stroke": "currentColor", "stroke-width": "1.75", "stroke-linecap": "round", "stroke-linejoin": "round", "d": "M8.6 12.2L10.9 14.5L15.6 9.5" }
  ],
  "activity": [
    { "fill": "currentColor", "fill-opacity": "0.14", "stroke": "currentColor", "stroke-width": "1.65", "stroke-linecap": "round", "stroke-linejoin": "round", "d": "M6 4.5H18C19.4 4.5 20.5 5.6 20.5 7V17C20.5 18.4 19.4 19.5 18 19.5H6C4.6 19.5 3.5 18.4 3.5 17V7C3.5 5.6 4.6 4.5 6 4.5Z" },
    { "fill": "none", "stroke": "currentColor", "stroke-width": "1.7", "stroke-linecap": "round", "stroke-linejoin": "round", "d": "M6.5 12.5H9.2L10.8 8.8L13.2 15.2L14.8 12.5H17.5" }
  ],
  "wallet": [
    { "fill": "currentColor", "fill-opacity": "0.15", "stroke": "currentColor", "stroke-width": "1.65", "stroke-linecap": "round", "stroke-linejoin": "round", "d": "M5.5 6.5H18.5C19.6 6.5 20.5 7.4 20.5 8.5V17.5C20.5 18.6 19.6 19.5 18.5 19.5H5.5C4.4 19.5 3.5 18.6 3.5 17.5V8.5C3.5 7.4 4.4 6.5 5.5 6.5Z" },
    { "fill": "none", "stroke": "currentColor", "stroke-width": "1.65", "stroke-linecap": "round", "stroke-linejoin": "round", "d": "M6 6.5V5.5C6 4.7 6.7 4 7.5 4H16.5" },
    { "fill": "currentColor", "fill-opacity": "0.28", "stroke": "currentColor", "stroke-width": "1.55", "stroke-linecap": "round", "stroke-linejoin": "round", "d": "M15.5 11H20.5V15H15.5C14.4 15 13.5 14.1 13.5 13C13.5 11.9 14.4 11 15.5 11Z" }
  ],
  "cards": [
    { "fill": "currentColor", "fill-opacity": "0.15", "stroke": "currentColor", "stroke-width": "1.65", "stroke-linecap": "round", "stroke-linejoin": "round", "d": "M5.5 5H18.5C19.6 5 20.5 5.9 20.5 7V17C20.5 18.1 19.6 19 18.5 19H5.5C4.4 19 3.5 18.1 3.5 17V7C3.5 5.9 4.4 5 5.5 5Z" },
    { "fill": "none", "stroke": "currentColor", "stroke-width": "1.65", "stroke-linecap": "round", "d": "M3.5 9.5H20.5M7 14.5H11" }
  ],
  "settings": [
    { "fill": "none", "stroke": "currentColor", "stroke-width": "1.65", "stroke-linecap": "round", "d": "M4 7.5H7.5M12.5 7.5H20M4 16.5H11.5M16.5 16.5H20" },
    { "fill": "currentColor", "fill-opacity": "0.22", "stroke": "currentColor", "stroke-width": "1.65", "d": "M10 5A2.5 2.5 0 1 1 10 10A2.5 2.5 0 1 1 10 5ZM14 14A2.5 2.5 0 1 1 14 19A2.5 2.5 0 1 1 14 14Z" }
  ],
  "send": [
    { "fill": "currentColor", "fill-opacity": "0.16", "stroke": "currentColor", "stroke-width": "1.65", "stroke-linecap": "round", "stroke-linejoin": "round", "d": "M20 4L13.5 20L10.5 13.5L4 10.5L20 4Z" },
    { "fill": "none", "stroke": "currentColor", "stroke-width": "1.65", "stroke-linecap": "round", "d": "M20 4L10.5 13.5" }
  ],
  "receive": [
    { "fill": "currentColor", "fill-opacity": "0.14", "stroke": "currentColor", "stroke-width": "1.65", "stroke-linecap": "round", "stroke-linejoin": "round", "d": "M5.5 14.5V17.5C5.5 18.6 6.4 19.5 7.5 19.5H16.5C17.6 19.5 18.5 18.6 18.5 17.5V14.5" },
    { "fill": "none", "stroke": "currentColor", "stroke-width": "1.75", "stroke-linecap": "round", "stroke-linejoin": "round", "d": "M12 4.5V14.5M8.2 10.8L12 14.6L15.8 10.8" }
  ],
  "swap": [
    { "fill": "none", "stroke": "currentColor", "stroke-width": "1.7", "stroke-linecap": "round", "stroke-linejoin": "round", "d": "M5 8.5H19M15.5 5L19 8.5L15.5 12M19 15.5H5M8.5 12L5 15.5L8.5 19" }
  ],
  "copy": [
    { "opacity": "0.36", "d": "M6.5 3.5H13.5C14.9 3.5 16 4.6 16 6V7H9.5C7.6 7 6 8.6 6 10.5V16H6.5C5.1 16 4 14.9 4 13.5V6C4 4.6 5.1 3.5 6.5 3.5Z" },
    { "d": "M10.5 8H17.5C18.9 8 20 9.1 20 10.5V18C20 19.4 18.9 20.5 17.5 20.5H10.5C9.1 20.5 8 19.4 8 18V10.5C8 9.1 9.1 8 10.5 8Z" }
  ],
  "security": [
    { "opacity": "0.38", "d": "M12 3L19.2 5.9V11.8C19.2 16.1 16.2 19.4 12 20.9V3Z" },
    { "d": "M12 3L4.8 5.9V11.8C4.8 16.1 7.8 19.4 12 20.9V3Z" }
  ],
  "lock": [
    { "opacity": "0.38", "d": "M7.5 10V7.8C7.5 5.2 9.5 3.2 12 3.2C14.5 3.2 16.5 5.2 16.5 7.8V10H14.5V7.8C14.5 6.3 13.4 5.2 12 5.2C10.6 5.2 9.5 6.3 9.5 7.8V10H7.5Z" },
    { "fill-rule": "evenodd", "d": "M7.5 10H16.5C18.2 10 19.5 11.3 19.5 13V17.5C19.5 19.2 18.2 20.5 16.5 20.5H7.5C5.8 20.5 4.5 19.2 4.5 17.5V13C4.5 11.3 5.8 10 7.5 10ZM12 13.5C11.1 13.5 10.5 14.2 10.5 15C10.5 15.6 10.8 16.1 11.3 16.3V17.6C11.3 18 11.6 18.3 12 18.3C12.4 18.3 12.7 18 12.7 17.6V16.3C13.2 16.1 13.5 15.6 13.5 15C13.5 14.2 12.9 13.5 12 13.5Z" }
  ],
  "key": [
    { "fill-rule": "evenodd", "d": "M8.5 7.2C5.8 7.2 3.7 9.3 3.7 12C3.7 14.7 5.8 16.8 8.5 16.8C11.2 16.8 13.3 14.7 13.3 12C13.3 9.3 11.2 7.2 8.5 7.2ZM8.5 10C9.6 10 10.5 10.9 10.5 12C10.5 13.1 9.6 14 8.5 14C7.4 14 6.5 13.1 6.5 12C6.5 10.9 7.4 10 8.5 10Z" },
    { "opacity": "0.4", "d": "M12.8 10.8H19.5C20.1 10.8 20.5 11.2 20.5 11.8V12.2C20.5 12.8 20.1 13.2 19.5 13.2H18.5V15C18.5 15.6 18.1 16 17.5 16C16.9 16 16.5 15.6 16.5 15V13.2H15.2V14.6C15.2 15.2 14.8 15.6 14.2 15.6C13.6 15.6 13.2 15.2 13.2 14.6V13.2H12.8V10.8Z" }
  ],
  "devices": [
    { "opacity": "0.36", "d": "M5 5H15C16.4 5 17.5 6.1 17.5 7.5V10H14C12.3 10 11 11.3 11 13V16H5C3.6 16 2.5 14.9 2.5 13.5V7.5C2.5 6.1 3.6 5 5 5Z" },
    { "opacity": "0.36", "d": "M4.5 17.2H11V19H4.5C3.9 19 3.5 18.6 3.5 18.1C3.5 17.6 3.9 17.2 4.5 17.2Z" },
    { "d": "M14.5 10.5H19C20.1 10.5 21 11.4 21 12.5V18.5C21 19.6 20.1 20.5 19 20.5H14.5C13.4 20.5 12.5 19.6 12.5 18.5V12.5C12.5 11.4 13.4 10.5 14.5 10.5Z" }
  ],
  "restore": [
    { "opacity": "0.36", "d": "M12 4C16.4 4 20 7.6 20 12C20 16.4 16.4 20 12 20C8.8 20 6 18.1 4.7 15.3C4.4 14.7 4.7 14 5.3 13.7C5.9 13.4 6.6 13.7 6.9 14.3C7.8 16.2 9.8 17.5 12 17.5C15 17.5 17.5 15 17.5 12C17.5 9 15 6.5 12 6.5C10.2 6.5 8.6 7.4 7.6 8.8H10C10.6 8.8 11 9.2 11 9.8C11 10.4 10.6 10.8 10 10.8H5C4.4 10.8 4 10.4 4 9.8V4.8C4 4.2 4.4 3.8 5 3.8C5.6 3.8 6 4.2 6 4.8V6.8C7.5 5.1 9.6 4 12 4Z" },
    { "d": "M12 8.5C12.6 8.5 13 8.9 13 9.5V11.6L14.8 12.8C15.3 13.1 15.4 13.7 15.1 14.2C14.8 14.7 14.2 14.8 13.7 14.5L11.4 13C11.1 12.8 11 12.5 11 12.1V9.5C11 8.9 11.4 8.5 12 8.5Z" }
  ],
  "download": [
    { "opacity": "0.36", "d": "M4.5 15.5H19.5C20.1 15.5 20.5 15.9 20.5 16.5V18C20.5 19.1 19.6 20 18.5 20H5.5C4.4 20 3.5 19.1 3.5 18V16.5C3.5 15.9 3.9 15.5 4.5 15.5Z" },
    { "d": "M12 4C12.7 4 13.2 4.5 13.2 5.2V11.1L15.1 9.2C15.6 8.7 16.4 8.7 16.8 9.2C17.3 9.7 17.3 10.4 16.8 10.9L12.8 14.9C12.4 15.3 11.6 15.3 11.2 14.9L7.2 10.9C6.7 10.4 6.7 9.7 7.2 9.2C7.6 8.7 8.4 8.7 8.9 9.2L10.8 11.1V5.2C10.8 4.5 11.3 4 12 4Z" }
  ],
  "refresh": [
    { "d": "M12 4C15.4 4 18.4 6.1 19.5 9.2C19.7 9.8 19.4 10.5 18.8 10.7C18.2 10.9 17.5 10.6 17.3 10C16.5 7.9 14.4 6.4 12 6.4C10.2 6.4 8.6 7.3 7.6 8.6H9.8C10.4 8.6 10.8 9 10.8 9.6C10.8 10.2 10.4 10.6 9.8 10.6H5C4.4 10.6 4 10.2 4 9.6V4.8C4 4.2 4.4 3.8 5 3.8C5.6 3.8 6 4.2 6 4.8V6.7C7.5 5 9.6 4 12 4Z" },
    { "opacity": "0.38", "d": "M5.2 13.3C5.8 13.1 6.5 13.4 6.7 14C7.5 16.1 9.6 17.6 12 17.6C13.8 17.6 15.4 16.7 16.4 15.4H14.2C13.6 15.4 13.2 15 13.2 14.4C13.2 13.8 13.6 13.4 14.2 13.4H19C19.6 13.4 20 13.8 20 14.4V19.2C20 19.8 19.6 20.2 19 20.2C18.4 20.2 18 19.8 18 19.2V17.3C16.5 19 14.4 20 12 20C8.6 20 5.6 17.9 4.5 14.8C4.3 14.2 4.6 13.5 5.2 13.3Z" }
  ],
  "search": [
    { "opacity": "0.36", "d": "M10.5 4C14.1 4 17 6.9 17 10.5C17 14.1 14.1 17 10.5 17C6.9 17 4 14.1 4 10.5C4 6.9 6.9 4 10.5 4Z" },
    { "d": "M10.5 4C14.1 4 17 6.9 17 10.5C17 11.9 16.6 13.1 15.8 14.2L19.9 18.3C20.4 18.8 20.4 19.5 19.9 20C19.4 20.5 18.7 20.5 18.2 20L14.1 15.9C13.1 16.6 11.8 17 10.5 17C6.9 17 4 14.1 4 10.5C4 6.9 6.9 4 10.5 4ZM10.5 6.4C8.2 6.4 6.4 8.2 6.4 10.5C6.4 12.8 8.2 14.6 10.5 14.6C12.8 14.6 14.6 12.8 14.6 10.5C14.6 8.2 12.8 6.4 10.5 6.4Z" }
  ],
  "phone": [
    { "opacity": "0.36", "d": "M8.8 3.5H15.2C16.8 3.5 18 4.7 18 6.3V17.7C18 19.3 16.8 20.5 15.2 20.5H8.8C7.2 20.5 6 19.3 6 17.7V6.3C6 4.7 7.2 3.5 8.8 3.5Z" },
    { "d": "M10.5 17H13.5C14.1 17 14.5 17.4 14.5 18C14.5 18.6 14.1 19 13.5 19H10.5C9.9 19 9.5 18.6 9.5 18C9.5 17.4 9.9 17 10.5 17Z" },
    { "d": "M8.2 6H15.8V15H8.2V6Z" }
  ],
  "laptop": [
    { "opacity": "0.36", "d": "M6 5H18C19.4 5 20.5 6.1 20.5 7.5V15.5H3.5V7.5C3.5 6.1 4.6 5 6 5Z" },
    { "d": "M2.5 17H21.5C21.8 17 22 17.3 22 17.6C21.7 19.1 20.4 20 18.8 20H5.2C3.6 20 2.3 19.1 2 17.6C2 17.3 2.2 17 2.5 17Z" }
  ]
});

export function ribbonPaths(name) {
  return paths[name] || ribbonExtraIcons[name] || null;
}

export function ribbonMarkup(name) {
  const drawing = ribbonPaths(name);
  if (!drawing) return null;
  const parts = drawing.map(attributes => {
    const attrs = Object.entries(attributes).map(([key, value]) => `${key}="${value}"`).join(" ");
    return `<path ${attrs}/>`;
  }).join("");
  return `<svg class="feature-icon interface-symbol ribbon-icon" data-interface-icon="" data-icon="${name}" viewBox="0 0 24 24" fill="currentColor" stroke="none" aria-hidden="true" focusable="false">${parts}</svg>`;
}

export function ribbonIcon(name, variant = "control") {
  const drawing = ribbonPaths(name);
  if (!drawing) return null;
  const span = document.createElement("span");
  span.className = "symbol ribbon-icon" + (variant === "object" ? " symbol-sculpted icon-object"
    : variant === "sidebar" ? " sidebar-symbol" : variant === "interface" ? " interface-symbol" : "");
  span.setAttribute("data-icon", name);
  span.setAttribute("aria-hidden", "true");
  if (variant === "sidebar") span.setAttribute("data-sidebar-icon", "");
  if (variant === "interface") span.setAttribute("data-interface-icon", "");
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("fill", "currentColor");
  svg.setAttribute("focusable", "false");
  for (const attributes of drawing) {
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    for (const [key, value] of Object.entries(attributes)) path.setAttribute(key, value);
    svg.append(path);
  }
  span.append(svg);
  return span;
}
