// The milestones come from transport events. Motion only illustrates the current step.
import { sculptedIcon } from "./icon-objects.js";

const node = (tag, cls, text = "") => Object.assign(document.createElement(tag),
  { className: cls, textContent: text });

export function connectionJourney(mode = "private") {
  const privateRoute = mode === "private";
  const figure = node("figure", "connection-journey");
  figure.setAttribute("aria-label", privateRoute ? "Private connection route" : "Public connection route");
  const stations = privateRoute ? [["phone","Your device"],["security","Tor exit"],["wallet","Wallet services"]]
    : [["laptop","Your browser"],["wallet","Wallet"]];
  const track = node("div", "connection-track");
  const stops = stations.map(([icon, label], i) => {
    if (i) track.append(node("span", "connection-wire"));
    const stop = node("div", "connection-stop");
    stop.append(sculptedIcon(icon),node("span","connection-caption",label));
    track.append(stop);
    return stop;
  });
  figure.append(track);
  return { element: figure, show(index) {
    stops.forEach((stop,i) => {
      stop.dataset.phase = i < index ? "done" : i === index ? "active" : "waiting";
      if (i) stop.previousElementSibling.dataset.phase = i <= index ? "lit" : "waiting";
    });
  }};
}

export function connectionOption(label, hint, kind, action) {
  const button = node("button", "connection-option");
  button.type = "button"; button.setAttribute("aria-label",label);
  const copy = node("span","connection-option-copy");
  const detail = node("span","",hint); detail.id = "connection-hint-" + kind;
  button.setAttribute("aria-describedby",detail.id);
  copy.append(node("strong","",label), detail);
  const arrow = node("span","connection-chevron");
  arrow.setAttribute("aria-hidden","true");
  button.append(sculptedIcon(kind),copy,arrow);
  button.onclick = action;
  return button;
}
