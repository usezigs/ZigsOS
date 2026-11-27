import { createInterfaceMotionScope } from "../../interface-motion.js";

const groupSelector = "[data-motion-selection]";
const markerSelector = ":scope > [data-motion-marker]";
const selectedSelector = '[aria-selected="true"],[aria-current]:not([aria-current="false"])';

export function installIndicator(root, animate) {
  const doc = root.ownerDocument ?? root, win = doc.defaultView;
  const groups = new Map();
  // A group that the page builds again on each draw gives its attribute a name. The last place
  // of its marker is kept under that name, so the new marker can slide from there.
  const named = new Map();
  const scope = createInterfaceMotionScope(root);
  const resize = new win.ResizeObserver(() => sync());

  function erase(group, entry) {
    scope.cancel(entry.effect);
    entry.marker.style.removeProperty("transform");
    entry.marker.style.removeProperty("--zigs-marker-width");
    entry.marker.hidden = true;
    resize.unobserve(group);
    if (entry.selected) resize.unobserve(entry.selected);
    groups.delete(group);
  }

  function measure(group) {
    const marker = group.querySelector(markerSelector);
    if (!marker) return null;
    const selected = [...group.querySelectorAll(selectedSelector)]
      .find(item => item.closest(groupSelector) === group);
    const previous = groups.get(group);
    const edge = group.getBoundingClientRect();
    const box = selected?.getBoundingClientRect();
    const x = box?.width ? box.left - edge.left - group.clientLeft + group.scrollLeft : null;
    const from = previous?.marker === marker ? win.getComputedStyle(marker).transform : "none";
    return { group, marker, selected, previous, x, width: box?.width ?? 0, from };
  }

  function update({ group, marker, selected, previous, x, width, from }) {
    const usable = previous?.marker === marker;
    if (previous && !usable) erase(group, previous);
    if (!usable) resize.observe(group);
    if (!usable || previous.selected !== selected) {
      if (usable && previous.selected) resize.unobserve(previous.selected);
      if (selected) resize.observe(selected);
    }
    marker.style.setProperty("--zigs-marker-width", `${width}px`);
    if (usable && previous.x === x && previous.selected === selected) return;
    scope.cancel(usable ? previous.effect : null);
    marker.hidden = x === null;
    const transform = x === null ? "" : `translateX(${x}px)`;
    marker.style.transform = transform;
    const changed = usable && previous.x !== null && x !== null && previous.selected !== selected;
    const name = group.getAttribute("data-motion-selection"), last = name ? named.get(name) : null;
    const rebuilt = !usable && last && x !== null && last.x !== x;
    const effect = changed && from !== "none"
      ? scope.play(animate, marker, { transform: [from, transform] }, "selection")
      : rebuilt ? scope.play(animate, marker, { transform: [`translateX(${last.x}px)`, transform],
        inlineSize: [`${last.width}px`, `${width}px`] }, "selection") : null;
    if (name && x !== null) named.set(name, { x, width });
    else if (name) named.delete(name);
    groups.set(group, { marker, selected, x, effect });
  }

  function sync() {
    scope.prune();
    const batch = [...root.querySelectorAll(groupSelector)].map(measure).filter(Boolean);
    const present = new Set(batch.map(entry => entry.group));
    for (const [group, entry] of groups) if (!present.has(group)) erase(group, entry);
    batch.forEach(update);
  }

  scope.on(root, "scroll", sync, true);
  return { sync, settle: scope.settle, destroy() {
    for (const [group, entry] of groups) erase(group, entry);
    resize.disconnect();
    scope.destroy();
  } };
}
