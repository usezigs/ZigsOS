// Independent decorative scene: no wallet, signer, security or persistence imports.
import { duration, sceneSample } from "./homepage-timing.js";

const documents = new WeakMap();
const HERO = "#setup-intro[open], .lobby-home [data-home-hero]";
const DOTS_HERO = ".lobby-home .welcome-new [data-home-hero]";
const DOTS_ARRIVAL = "home-dots-arriving";
const DOTS_HOVER = "home-dots-hover";
const loadScene = async () => (await import("./homepage-scene.js")).createHeroScene;

function watchImage(image, done, failed) {
  let cancelled = false, decoding = false;
  const remove = () => {
    image.removeEventListener("load", decode); image.removeEventListener("error", fail);
  };
  const fail = () => { remove(); if (!cancelled) failed(); };
  const decode = () => {
    if (decoding) return;
    decoding = true; remove();
    Promise.resolve().then(() => image.decode?.()).then(() => {
      if (!cancelled) { if (image.naturalWidth > 0) done(); else fail(); }
    }, fail);
  };
  image.addEventListener("load", decode); image.addEventListener("error", fail);
  if (image.complete) { if (image.naturalWidth > 0) decode(); else fail(); }
  return () => { cancelled = true; remove(); };
}

function observeScene(owner, hero) {
  const host = hero.querySelector(".welcome-brand") || hero.querySelector(".intro-art");
  const art = hero.querySelector(".home-hero-art");
  if (!host || !art) return null;
  const current = { hero, host, art,
    visible: false, ready: false, failed: false, loading: false, scene: null };
  current.intersection = new owner.win.IntersectionObserver((entries) => {
    const entry = entries.find((item) => item.target === host);
    if (owner.current !== current || !entry) return;
    current.visible = entry.isIntersecting && entry.intersectionRatio >= .01;
    owner.refresh();
  }, { threshold: .01 });
  current.resize = new owner.win.ResizeObserver(() => owner.resize(current));
  return current;
}

function pointerSample(event, press) {
  const mouse = event.pointerType === "mouse";
  if (!press && !mouse && !event.buttons) return null;
  return { x: event.clientX, y: event.clientY, dots: mouse && !event.buttons && !press };
}

const inside = (x, y) => x >= 0 && x <= 1 && y >= 0 && y <= 1;

class HomepageMotion {
  constructor(doc, loader) {
    this.doc = doc; this.win = doc.defaultView; this.loader = loader;
    this.current = null; this.elapsed = 0; this.last = 0;
    this.frame = 0; this.destroyed = false; this.suspended = false;
    this.dotsEntered = false;
    this.aim = [0, 0]; this.angle = [0, 0];
    this.glint = 1;
    this.press = event => this.trackPoint(event, true);
    this.lift = event => { if (event.pointerType !== "mouse") this.endDotHover(); };
    this.dotFrame = 0; this.dotPoint = null; this.dotHost = null;
    this.finePointer = this.win.matchMedia("(any-hover: hover) and (any-pointer: fine)");
    this.dotHoverSupported = this.win.CSS?.supports("mask-composite", "intersect");
    this.moveDots = (event) => this.trackPoint(event, false);
    this.endDotHover = () => { this.resetDotHover(); this.aimAt(0, 0); };
    this.media = ["(prefers-reduced-motion: reduce)", "(update: slow)", "(forced-colors: active)"]
      .map((query) => this.win.matchMedia(query));
    this.mutations = new this.win.MutationObserver(() => this.discover());
    this.preference = () => {
      this.elapsed = duration; this.refresh();
    };
    this.visibility = () => this.refresh();
    this.hide = () => {
      this.suspended = true; this.elapsed = duration;
      this.mutations.disconnect(); this.release();
    };
    this.show = () => {
      if (this.destroyed) return;
      this.suspended = false;
      this.mutations.observe(doc.body, { childList: true, subtree: true }); this.discover();
    };
    this.media.forEach((media) => media.addEventListener("change", this.preference));
    this.win.navigator?.connection?.addEventListener?.("change", this.preference);
    doc.addEventListener("visibilitychange", this.visibility);
    doc.addEventListener("scroll", this.endDotHover, { capture: true, passive: true });
    this.win.addEventListener("blur", this.endDotHover);
    this.finePointer.addEventListener("change", this.endDotHover);
    this.win.addEventListener("pagehide", this.hide);
    this.win.addEventListener("pageshow", this.show);
    this.show();
  }

  staticPreference() {
    return this.media.some((media) => media.matches) || this.win.navigator?.connection?.saveData;
  }

  permitsMotion() {
    return !this.destroyed && !this.suspended && !this.doc.hidden && !this.staticPreference();
  }

  watching() { return !this.destroyed && !this.suspended; }

  discover() {
    if (!this.watching()) return;
    const hero = this.doc.querySelector(HERO);
    if (this.current?.hero === hero) return;
    const current = hero ? observeScene(this, hero) : null;
    const retained = current ? this.takeScene(current.art) : null;
    this.release();
    this.current = current;
    if (!current) return;
    if (retained) this.adopt(current, retained);
    else this.resetPose();
    this.watchPointer(hero);
    current.intersection.observe(current.host); current.resize.observe(current.host);
    current.cancelImage = watchImage(current.art, () => {
      if (this.current !== current) return;
      current.ready = true; this.refresh();
    }, () => this.fail(current));
  }

  reusable(previous, art) {
    return !!previous?.scene && !!art.src && art.src === previous.art.src
      && !previous.failed && !this.staticPreference();
  }

  takeScene(art) {
    const previous = this.current;
    if (!this.reusable(previous, art)) return null;
    const retained = { scene: previous.scene };
    retained.scene.canvas.removeEventListener("webglcontextlost", previous.lost);
    previous.scene = null;
    return retained;
  }

  adopt(current, retained) {
    Object.assign(current, retained); current.ready = true;
    this.mount(current);
  }

  aimAt(x, y) {
    if (x === this.aim[0] && y === this.aim[1] && this.glint === 1) return;
    this.aim = [x, y];
    this.wake();
  }

  wake() {
    if (this.frame || !this.current?.visible || !this.permitsMotion()) return;
    if (this.current.scene) this.refresh();
    else if (this.current.engaged) void this.prepare(this.current);
  }

  stop() {
    this.win.cancelAnimationFrame(this.frame); this.frame = 0; this.last = 0;
  }

  resize(current) {
    if (current !== this.current) return;
    this.resetDotHover();
    if (!current.scene) return;
    try {
      current.scene.resize(current.host.getBoundingClientRect().width, this.win.devicePixelRatio);
      if (current.visible && this.permitsMotion()) this.draw(current);
    } catch { this.fail(current); }
  }

  draw(current) {
    const sample = sceneSample(this.elapsed, ...this.angle);
    if (this.glint < 1) sample.sweep = -.4 + this.glint * 1.8;
    current.scene.draw(sample);
    if (!current.live) {
      current.hero.classList.add("home-scene-live");
      current.live = true;
    }
  }

  canRun() {
    const current = this.current;
    return !!current?.scene && current.visible && this.permitsMotion();
  }

  settleRestricted() {
    if (this.current && this.staticPreference()) this.discard(this.current);
  }

  tick(now) {
    this.frame = 0;
    const current = this.current;
    if (!this.canRun()) { this.settleRestricted(); return; }
    const delta = this.last ? Math.min(80, Math.max(0, now - this.last)) : 0;
    this.last = now; this.elapsed += delta;
    this.glint = Math.min(1, this.glint + delta / 950);
    const factor = 1 - Math.exp(-delta / 115);
    this.angle = this.angle.map((v,i) => v + (this.aim[i]-v)*factor);
    const settled = this.angle.every((v,i) => Math.abs(this.aim[i]-v) < .001);
    if (settled) this.angle = this.aim.slice();
    try { this.draw(current); } catch { this.fail(current); return; }
    if (settled && this.elapsed >= duration && this.glint >= 1) return;
    this.frame = this.win.requestAnimationFrame((time) => this.tick(time));
  }

  mount(current) {
    current.lost = () => this.fail(current);
    current.scene.canvas.addEventListener("webglcontextlost", current.lost);
    this.resize(current);
    if (!current.scene) return;
    current.host.append(current.scene.canvas);
  }

  install(current, create) { current.scene = create(current.art, this.doc); this.mount(current); }

  canPrepare(current) {
    return this.current === current && current.visible && this.permitsMotion();
  }

  async prepare(current) {
    if (current.loading || current.failed) return;
    current.loading = true;
    try {
      const create = await this.loader();
      if (this.canPrepare(current)) this.install(current, create);
    } catch { this.fail(current); }
    finally {
      current.loading = false;
      if (this.current === current && current.scene) this.refresh();
    }
  }

  ready(current) { return current.ready && current.visible && !current.failed; }

  updateDots(current, motion) {
    const { hero } = current;
    if (!hero.matches?.(DOTS_HERO)) return;
    const visible = this.ready(current) && !this.doc.hidden;
    if (!visible || !motion) hero.classList.remove(DOTS_ARRIVAL);
    if (!visible || this.dotsEntered) return;
    this.dotsEntered = true;
    hero.classList.toggle(DOTS_ARRIVAL, motion);
  }

  watchPointer(hero) {
    hero.addEventListener("pointermove", this.moveDots, { passive: true });
    hero.addEventListener("pointerleave", this.endDotHover);
    hero.addEventListener("pointercancel", this.endDotHover);
    hero.addEventListener("pointerdown", this.press, { passive: true });
    hero.addEventListener("pointerup", this.lift);
  }

  permitsDotHover(current) {
    return current?.ready && current.visible && this.finePointer.matches && this.permitsMotion();
  }

  acceptsPointer() {
    return this.current && this.ready(this.current) && this.permitsMotion();
  }

  trackPoint(event, press) {
    if (!this.acceptsPointer()) return;
    if (event.target.closest?.(".welcome-intro, .intro-body")) return this.endDotHover();
    const point = pointerSample(event, press);
    if (!point) return this.endDotHover();
    if (press) this.resetDotHover();
    this.dotPoint = point;
    if (press) this.paintPoint(true);
    else if (!this.dotFrame) {
      this.dotFrame = this.win.requestAnimationFrame(() => this.paintPoint());
    }
  }

  paintPoint(press = false) {
    this.dotFrame = 0;
    const current = this.current;
    const point = this.dotPoint;
    this.dotPoint = null;
    if (!point || !this.acceptsPointer()) return this.resetDotHover();
    const { left, top, width, height } = current.host.getBoundingClientRect();
    const x = (point.x - left) / width, y = (point.y - top) / height;
    if (!inside(x, y)) return this.endDotHover();
    current.engaged = true;
    if (press) this.glint = 0;
    this.aimAt(2*x-1, 2*y-1);
    this.paintDots(current, point.dots, x, y);
  }

  paintDots(current, dots, x, y) {
    if (!dots || !this.dotHoverSupported || !this.permitsDotHover(current)
      || !current.hero.matches(DOTS_HERO)) return this.resetDotHover();
    const { host } = current;
    host.style.setProperty("--home-dot-x", `${(x * 100).toFixed(2)}%`);
    host.style.setProperty("--home-dot-y", `${(y * 100).toFixed(2)}%`);
    host.classList.add(DOTS_HOVER);
    this.dotHost = host;
  }

  resetDotHover() {
    if (this.dotFrame) this.win.cancelAnimationFrame(this.dotFrame);
    this.dotFrame = 0; this.dotPoint = null;
    const host = this.dotHost;
    if (!host) return;
    this.dotHost = null;
    host.classList.remove(DOTS_HOVER);
    host.style.removeProperty("--home-dot-x");
    host.style.removeProperty("--home-dot-y");
  }

  refresh() {
    this.stop();
    const current = this.current;
    if (!current) return;
    const motion = this.permitsMotion();
    this.updateDots(current, motion);
    if (!this.permitsDotHover(current)) this.resetDotHover();
    if (!motion || !current.visible) this.resetPose();
    if (!motion) {
      if (this.staticPreference()) this.discard(current);
      return;
    }
    this.resume(current);
  }

  resetPose() {
    this.angle = [0, 0];
    this.aim = [0, 0];
    this.glint = 1;
  }

  resume(current) {
    if (!this.ready(current)) return;
    // Do not compete with setup downloads. Only an explicit gesture wakes early art.
    if (current.hero.id === "setup-intro" && !current.engaged && !current.scene) return;
    if (!current.scene) { void this.prepare(current); return; }
    this.frame = this.win.requestAnimationFrame((time) => this.tick(time));
  }

  discard(current) {
    if (current.scene) {
      current.scene.canvas.removeEventListener("webglcontextlost", current.lost);
      current.scene.canvas.remove(); current.scene.dispose(); current.scene = null;
    }
    current.live = false;
    current.hero.classList.remove("home-scene-live");
  }

  fail(current) {
    if (this.current !== current) return;
    current.hero.classList.remove(DOTS_ARRIVAL);
    this.stop(); current.failed = true; this.discard(current);
  }

  release() {
    this.stop(); this.resetDotHover();
    const current = this.current;
    if (!current) return;
    this.current = null;
    const { hero } = current;
    hero.classList.remove(DOTS_ARRIVAL);
    hero.removeEventListener("pointerup", this.lift);
    hero.removeEventListener("pointermove", this.moveDots);
    hero.removeEventListener("pointerleave", this.endDotHover);
    hero.removeEventListener("pointercancel", this.endDotHover);
    hero.removeEventListener("pointerdown", this.press);
    current.intersection.disconnect(); current.resize.disconnect(); current.cancelImage?.();
    this.discard(current);
  }

  destroy() {
    this.destroyed = true; this.mutations.disconnect(); this.release();
    this.media.forEach((media) => media.removeEventListener("change", this.preference));
    this.win.navigator?.connection?.removeEventListener?.("change", this.preference);
    this.doc.removeEventListener("visibilitychange", this.visibility);
    this.doc.removeEventListener("scroll", this.endDotHover, true);
    this.win.removeEventListener("blur", this.endDotHover);
    this.finePointer.removeEventListener("change", this.endDotHover);
    this.win.removeEventListener("pagehide", this.hide);
    this.win.removeEventListener("pageshow", this.show);
  }
}

function supported(doc) {
  const win = doc?.defaultView;
  if (!win) return false;
  const features = [doc.body, win.matchMedia, win.MutationObserver, win.IntersectionObserver,
    win.ResizeObserver, win.requestAnimationFrame].every(Boolean);
  return features && !!win.matchMedia("(prefers-reduced-motion: reduce)").addEventListener;
}

export function startHomepageMotion(doc, loader = loadScene) {
  if (documents.has(doc)) return documents.get(doc);
  if (!supported(doc)) return null;
  const controller = new HomepageMotion(doc, loader);
  documents.set(doc, controller);
  return controller;
}

if (typeof document !== "undefined") {
  if (document.body) startHomepageMotion(document);
  else document.addEventListener("DOMContentLoaded", () => startHomepageMotion(document),
    { once: true });
}
