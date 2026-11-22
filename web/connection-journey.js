// The milestones come from transport events. Motion only illustrates the current step.
import { sculptedIcon } from "./icon-objects.js";

const node = (tag, cls, text = "") => Object.assign(document.createElement(tag),
  { className: cls, textContent: text });

export function connectionJourney() {
  const figure = node("figure", "connection-journey");
  figure.setAttribute("aria-label", "Private connection route");
  const stations = [["phone","Your device"],["security","Tor exit"],["wallet","Wallet services"]];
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
