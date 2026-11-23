// Presentation policy and lifecycle only. CSS remains authoritative for UI timing.
const policies = new WeakMap();
const UI_PREFERENCES = ["(prefers-reduced-motion: reduce)", "(update: slow)", "(forced-colors: active)"];
const MATERIAL_PREFERENCES = ["(prefers-reduced-transparency: reduce)", "(prefers-contrast: more)"];
const PROTECTED_CONTENT = ".money,.amount,.balance,.portfolio-value,.portfolio-chart-value,"
  + ".addr-full,.memo-text,.secret-link,.qr,.qr-toggle,.review-warnings,.callout,"
  + "[role=alert],[role=status],.security-metrics,.security-status,"
  + ".transaction-receipt,.sol-review,input,textarea,select,[data-motion-static]";
const DECORATIVE_CONTENT = "[aria-hidden=true],[data-motion-mark],[data-interface-decoration]";

// Existing pointer-light physics, not a replacement for the CSS --spring easing alias.
export const BUTTON_HOVER_SPRINGS = Object.freeze({
  position: Object.freeze({ stiffness: 360, damping: 28, mass: .55, restDelta: .002, restSpeed: .01 }),
  presence: Object.freeze({ stiffness: 240, damping: 26, mass: .7, restDelta: .002, restSpeed: .01 }),
});

/** Motion uses seconds and cubic-bezier arrays; missing tokens mean immediate feedback. */
export function readInterfaceMotion(root, role) {
  const doc = root.nodeType === 9 ? root : root.ownerDocument;
  const style = doc.defaultView.getComputedStyle(root.nodeType === 9 ? doc.documentElement : root);
  const time = style.getPropertyValue("--motion-" + role).trim();
  const match = time.match(/^(\d*\.?\d+)\s*(ms|s)$/);
  const duration = match ? Number(match[1]) / (match[2] === "ms" ? 1000 : 1) : 0;
  const curve = style.getPropertyValue("--ease").trim();
  const bezier = curve.match(/^cubic-bezier\(\s*([^)]*)\s*\)$/);
  const points = bezier?.[1].split(",").map(Number);
  const ease = points?.length === 4 && points.every(Number.isFinite) ? points : "linear";
  return { duration, ease };
}

/** Child glyphs can move independently; their financial/focused ancestors cannot. */
export function isInterfaceMotionTargetSafe(target) {
  if (!target?.isConnected || target.closest("[hidden],[inert],[data-motion-static]")) return false;
  if (target.contains(target.ownerDocument.activeElement)
    || target.matches(PROTECTED_CONTENT) || target.querySelector(PROTECTED_CONTENT)) return false;
  const protectedParent = target.parentElement?.closest(PROTECTED_CONTENT);
  if (!protectedParent) return true;
  // An explicitly decorative layer inside a record does not move its record or values.
  let node = target;
  while (node && node !== protectedParent) {
    if (node.matches(DECORATIVE_CONTENT)) return true;
    node = node.parentElement;
  }
  return false;
}

function documentPolicy(doc) {
  let policy = policies.get(doc);
  if (policy) return policy;
  const win = doc.defaultView, subscribers = new Set(), cleanup = [];
  const queries = [...UI_PREFERENCES, ...MATERIAL_PREFERENCES].map(query => win.matchMedia(query));
  let suspended = false;
  const notify = () => { for (const subscriber of [...subscribers]) subscriber(); };
  const listen = (target, type, listener) => {
    target?.addEventListener?.(type, listener);
    cleanup.push(() => target?.removeEventListener?.(type, listener));
  };
  for (const query of queries) listen(query, "change", notify);
  listen(doc, "visibilitychange", notify);
  listen(win.navigator.connection, "change", notify);
  listen(win, "pagehide", () => { suspended = true; notify(); });
  listen(win, "pageshow", () => { suspended = false; notify(); });
  policy = {
    allowed(material) {
      return !suspended && !doc.hidden && !win.navigator.connection?.saveData
        && !queries.slice(0, UI_PREFERENCES.length).some(query => query.matches)
        && (!material || !queries.slice(UI_PREFERENCES.length).some(query => query.matches));
    },
    subscribe(listener) {
      subscribers.add(listener);
      return () => {
        subscribers.delete(listener);
        if (subscribers.size) return;
        cleanup.forEach(remove => remove());
        policies.delete(doc);
      };
    },
  };
  policies.set(doc, policy);
  return policy;
}

/** Owns only effects/listeners registered here; it never advances application state. */
export function createInterfaceMotionScope(root, { material = false, onChange = null } = {}) {
  const doc = root.nodeType === 9 ? root : root.ownerDocument;
  const policy = documentPolicy(doc), effects = new Map(), listeners = [];
  let destroyed = false;
  const allowed = () => !destroyed && policy.allowed(material);
  const cancel = effect => {
    if (!effect) return;
    effects.delete(effect);
    effect.cancel();
  };
  const settle = () => { for (const effect of [...effects.keys()]) cancel(effect); };
  const unsubscribe = policy.subscribe(() => {
    if (destroyed) return;
    if (!allowed()) settle();
    onChange?.();
  });
  return {
    allowed,
    options: role => readInterfaceMotion(root, role),
    play(animate, target, values, role, overrides = {}) {
      if (!allowed() || !isInterfaceMotionTargetSafe(target)) return null;
      const timing = readInterfaceMotion(target, role);
      if (!timing.duration) return null;
      const options = { ...timing, ...overrides };
      if (!options.duration) return null;
      const properties = Object.keys(values);
      for (const [effect, record] of effects) {
        if (record.target === target && record.properties.some(property => properties.includes(property))) cancel(effect);
      }
      let effect;
      try { effect = animate(target, values, options); } catch { return null; }
      if (!effect) return null;
      const record = { target, properties };
      effects.set(effect, record);
      const finish = () => { if (effects.get(effect) === record) effects.delete(effect); };
      const completion = effect.finished ?? effect;
      if (typeof completion?.then === "function") Promise.resolve(completion).then(finish, finish);
      return effect;
    },
    cancel,
    // Owners call after DOM/focus synchronization, before the next presentation frame.
    prune() { for (const [effect, record] of effects)
      if (!isInterfaceMotionTargetSafe(record.target)) cancel(effect); },
    on(target, type, listener, options) {
      if (destroyed) return;
      target.addEventListener(type, listener, options);
      listeners.push(() => target.removeEventListener(type, listener, options));
    },
    settle,
    destroy() {
      if (destroyed) return;
      destroyed = true;
      settle();
      listeners.forEach(remove => remove());
      listeners.length = 0;
      unsubscribe();
    },
  };
}
