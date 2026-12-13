// A reversible, memory-only choice while the regular wallet prepares. This script
// cannot start an account, load a wallet, read key material or submit a request.
(() => {
  const panel = document.getElementById("setup-intro");
  // Keep the retry path independent of eligibility and of the bundle it recovers.
  function bundleError(event) {
    if (!event.target?.matches?.('script[src="/openglass-dist/app.js"]')) return;
    panel?.takeIntent?.(null);
    const notice = document.createElement("div");
    notice.className = "notice bad";
    notice.setAttribute("role", "alert");
    const retry = document.createElement("button");
    retry.className = "btn";
    retry.type = "button";
    retry.textContent = "Reload Zigs";
    retry.onclick = () => location.reload();
    notice.append("Zigs couldn’t load. Check your connection and try again. ", retry);
    document.getElementById("openglass-root").replaceChildren(notice);
    retry.focus();
  }
  window.addEventListener("error", bundleError, true);
  window.addEventListener("load", () => window.removeEventListener("error", bundleError, true),
    { once: true });
  const ordinary = () => location.pathname === "/" && !location.search && !location.hash
    && document.documentElement.dataset.walletRelay === "1"
    && document.documentElement.dataset.torWallet !== "active"
    && !document.documentElement.hasAttribute("data-file-setup");
  const fresh = () => {
    try {
      return !Object.keys(localStorage).some(key =>
        ["zf-vault", "zf-keys", "zf-secrets", "zf-chats"].includes(key)
        || key.startsWith("zf-file-setup-v1:"));
    } catch { return false; }
  };
  if (!ordinary() || !fresh() || !panel?.showModal) {
    panel?.remove();
    return;
  }
  const sculpture = panel.querySelector(".home-hero-art");
  sculpture.onerror = () => sculpture.remove();
  sculpture.src = "/assets/brand/fingerprint.webp";
  const cover = panel.querySelector("[data-cover]");
  const options = panel.querySelector("[data-options]");
  const status = options.querySelector("[role=status]");
  const create = cover.querySelector("button");
  const cancel = panel.querySelector("[data-cancel]");
  const listeners = new AbortController();
  const events = { signal: listeners.signal };
  let choice = null, resume, pointer = false, space = false;
  const slow = panel.querySelector("[data-slow]");
  const clock = setTimeout(() => { slow.hidden = false; }, 30000);
  panel.querySelector("[data-reload]").onclick = () => location.reload();

  function dismiss() {
    resume = null;
    clearTimeout(clock);
    listeners.abort();
    panel.close();
    panel.remove();
    choice = null;
  }

  function reset() {
    choice = null;
    options.hidden = true;
    cover.hidden = false;
    panel.setAttribute("aria-labelledby", "intro-title");
    for (const button of options.querySelectorAll("[aria-pressed]")) {
      button.setAttribute("aria-pressed", "false");
    }
    status.textContent = "";
    create.focus();
    resume?.();
  }
  create.onclick = () => {
    cover.hidden = true;
    options.hidden = false;
    panel.setAttribute("aria-labelledby", "intro-question");
    options.querySelector("button").focus();
  };
  cancel.onclick = reset;
  panel.oncancel = event => {
    if (options.hidden) return dismiss();
    event.preventDefault();
    reset();
  };
  options.onclick = event => {
    const target = event.target.closest("[data-choice]");
    if (!target) return;
    choice = target.dataset.choice;
    for (const button of options.querySelectorAll("[data-choice]")) {
      button.setAttribute("aria-pressed", String(button === target));
    }
    status.textContent = choice === "personal"
      ? "Just Me selected. Preparing the next step…"
      : "My Team selected. Preparing the next step…";
    resume?.();
  };

  // Touch can defer :active until release. This visual hint is independent
  // of the held input below and never advances setup or consumes the choice.
  let touch, touchId, startX, startY;
  const clearTouch = event => {
    if (event?.pointerId != null && event.pointerId !== touchId) return;
    touch?.removeAttribute("data-touch-press");
    touch = null;
  };
  panel.addEventListener("pointerdown", event => {
    if (event.pointerType !== "touch" || !event.isPrimary) return;
    clearTouch();
    touchId = event.pointerId;
    startX = event.clientX;
    startY = event.clientY;
    touch = event.target.closest("button:enabled");
    touch?.setAttribute("data-touch-press", "");
  }, events);
  window.addEventListener("pointermove", event => {
    if (touch && Math.hypot(event.clientX - startX, event.clientY - startY) > 6) clearTouch(event);
  }, { ...events, capture: true, passive: true });
  for (const name of ["pointerup", "pointercancel", "lostpointercapture",
    "scroll", "blur", "visibilitychange"]) {
    window.addEventListener(name, clearTouch, { ...events, capture: true, passive: true });
  }

  // The native setup controller rechecks capability and consumes this exactly once.
  panel.addEventListener("pointerdown", () => { pointer = true; });
  panel.addEventListener("keydown", event => {
    if (event.key === " " && event.target.matches("button")) space = true;
  });
  // Space and pointer activation fire after release. Keep the original target in
  // place for the browser's click, including when Cancel clears a queued choice.
  function release(event) {
    if (event.type === "keyup" && event.key !== " ") return;
    if (event.type === "blur" || event.type === "keyup") space = false;
    if (event.type !== "keyup") pointer = false;
    if (resume) requestAnimationFrame(() => resume?.());
  }
  for (const name of ["pointerup", "pointercancel", "keyup", "blur"]) {
    window.addEventListener(name, release, events);
  }
  panel.takeIntent = render => {
    const valid = ordinary() && fresh() && panel.open;
    if (valid && render && (pointer || space || (!options.hidden && !choice))) {
      clearTimeout(clock);
      slow.hidden = true;
      resume = render;
      return null;
    }
    const intent = valid && !options.hidden ? choice
      : valid && document.activeElement === create ? "refocus" : null;
    dismiss();
    return intent;
  };
  for (const name of ["pagehide", "hashchange", "popstate", "offline"]) {
    window.addEventListener(name, dismiss, events);
  }
  window.addEventListener("storage", () => { if (!fresh()) dismiss(); }, events);
  const failure = new MutationObserver(() => {
    if (document.querySelector("body > .notice[role=alert], #banner.bad:not([hidden])")) {
      dismiss();
    }
  });
  failure.observe(document.body, {
    childList: true, subtree: true, attributes: true, attributeFilter: ["hidden", "class"],
  });
  listeners.signal.addEventListener("abort", () => failure.disconnect());
  panel.showModal();
})();
