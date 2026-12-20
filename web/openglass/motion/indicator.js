import { createInterfaceMotionScope } from "../../interface-motion.js";

const groupSelector = "[data-motion-selection]";
const markerSelector = ":scope > [data-motion-marker]";
const selectedSelector = '[aria-selected="true"],[aria-pressed="true"],[aria-current]:not([aria-current="false"])';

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
    const moving = previous?.marker === marker && previous.effect && previous.selected !== selected;
    const from = moving ? marker.getBoundingClientRect() : null;
    const origin = edge.left + group.clientLeft - group.scrollLeft;
    return { group, marker, selected, previous, x, width: box?.width ?? 0, from, origin };
  }

  function update({ group, marker, selected, previous, x, width, from, origin }) {
    const usable = previous?.marker === marker;
    if (previous && !usable) erase(group, previous);
    if (!usable) resize.observe(group);
    if (!usable || previous.selected !== selected) {
      if (usable && previous.selected) resize.unobserve(previous.selected);
      if (selected) resize.observe(selected);
    }
    if (usable && previous.x === x && previous.width === width && previous.selected === selected) return;
    const name = group.getAttribute("data-motion-selection");
    const last = usable ? previous : named.get(name);
    const start = from?.width ? { x: from.left - origin, width: from.width } : last;
    scope.cancel(usable ? previous.effect : null);
    marker.hidden = x === null;
    marker.style.setProperty("--zigs-marker-width", `${width}px`);
    const transform = x === null ? "" : `translateX(${x}px)`;
    marker.style.transform = transform;
    // Commit final geometry first. Scale only the decorative layer, even for unequal tabs.
    const key = selected?.dataset.key || selected?.id || selected;
    let effect = null;
    if (width && start?.width && last?.key !== key && (start.x !== x || start.width !== width)) {
      const initial = `translateX(${start.x}px) scaleX(${start.width / width})`;
      effect = scope.play(animate, marker, { transform: [initial, transform] }, "selection");
    }
    if (name && width) named.set(name, { x, width, key });
    else if (name) named.delete(name);
    groups.set(group, { marker, selected, key, x, width, effect });
  }

  function sync() {
    scope.prune();
    const batch = [...root.querySelectorAll(groupSelector)].map(measure).filter(Boolean);
    const present = new Set(batch.map(entry => entry.group));
    for (const [group, entry] of groups) if (!present.has(group)) erase(group, entry);
    const names = new Set(batch.map(({ group }) => group.dataset.motionSelection));
    for (const name of named.keys()) if (!names.has(name)) named.delete(name);
    batch.forEach(update);
  }

  if (doc.fonts) scope.on(doc.fonts, "loadingdone", sync);

  // The marker shares the scroll container with its selection. Scrolling needs no remeasure.
  return { sync, settle: scope.settle, destroy() {
    for (const [group, entry] of groups) erase(group, entry);
    resize.disconnect();
    scope.destroy();
  } };
}
