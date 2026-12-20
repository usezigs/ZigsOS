import React, { useLayoutEffect, useRef } from "react";
import { createIcon } from "./icons/dom.js";
import { emblem } from "./assets-3d/index.js";
import { renderFallback } from "./assets-3d/fallback.js";
import { ZigsEmptyStateArt } from "./assets-3d/ZigsEmptyStateArt.jsx";
import { createPortal } from "react-dom";
import { Badge, Button, Card, Glass, IconButton, Select, Stat, TextField } from "open-glass-ui";
import { Glass as GlisseGlass } from "glisse";
import { GlisseIsland } from "./glisse-islands.jsx";
import { EdgeShine } from "./material-motion.jsx";

// The wallet deliberately keeps native input references and native event handlers. Only the
// presentation crosses this boundary. All islands are portals of the single system provider;
// moving native children into a ref-owned outlet leaves React's own DOM in its original slot.
const entries = new WeakMap();
let nextId = 0, notify = () => {};

function NativeContent({ nodes, slot }) {
  const outlet = useRef(null);
  useLayoutEffect(() => {
    outlet.current.append(...nodes);
    // Cached views (notably Swap) can be detached and reattached. Restore their native content
    // on unmount, so reconnecting a slot can mount the same component again without losing it.
    return () => { slot.append(...nodes); };
  }, [nodes, slot]);
  return <span className="openglass-native" ref={outlet} />;
}

function nativeAttributes(node, attrs) {
  if (!node) return;
  const cleanups = [];
  for (const [key, value] of Object.entries(attrs)) {
    if (value == null || value === false || key === "class" || key === "data-glass") continue;
    if (key.startsWith("on")) {
      const event = key.slice(2);
      node.addEventListener(event, value);
      cleanups.push(() => node.removeEventListener(event, value));
    }
    else if (key === "style") node.style.cssText = value;
    else node.setAttribute(key, value === true ? "" : value);
  }
  return () => cleanups.forEach((cleanup) => cleanup());
}

function Island({ entry }) {
  const { kind, attrs, nodes, slot, options } = entry;
  const ref = useRef(null);
  useLayoutEffect(() => nativeAttributes(ref.current, attrs), [attrs]);
  const content = <NativeContent nodes={nodes} slot={slot} />;
  if (kind === "empty-art") return <ZigsEmptyStateArt kind={options.art} />;
  if (kind.startsWith("glisse-")) return <GlisseIsland entry={entry} />;
  const shine = <EdgeShine />;
  const heroFrame = /\bwelcome\b/.test(attrs.class);
  if (kind === "card") return <Card
    className={attrs.class + (heroFrame ? "" : " openglass-reflective")} ref={ref}>
    {heroFrame ? null : shine}{content}</Card>;
  const shinyButton = kind === "button" && !/\b(ghost|side-item)\b/.test(attrs.class);
  if (kind === "icon-button") return <IconButton ref={ref} className={attrs.class}
    aria-label={attrs["aria-label"]} type={attrs.type || "button"} disabled={!!attrs.disabled}>
    {content}</IconButton>;
  if (kind === "button") return <Button ref={ref}
    className={attrs.class + (shinyButton ? " openglass-reflective" : "")}
    variant={/\bdanger\b/.test(attrs.class) ? "danger" : /\bprimary\b/.test(attrs.class) ? "primary" : /\b(ghost|side-item)\b/.test(attrs.class) ? "quiet" : "secondary"}
    size={/\bsm\b/.test(attrs.class) ? "small" : /\blg\b/.test(attrs.class) ? "large" : "medium"}
    type={attrs.type || "button"} disabled={!!attrs.disabled}>{shinyButton ? shine : null}{content}</Button>;
  if (kind === "field") return <TextField ref={ref} className="field openglass-field"
    id={attrs.id} label={options.label} hint={options.hint} defaultValue={attrs.value || ""} />;
  if (kind === "select") return <Select ref={ref} className="field openglass-field"
    id={attrs.id} label={options.label} options={options.items} defaultValue={attrs.value} />;
  if (kind === "stat") return <Stat ref={ref} className="openglass-balance-stat"
    data-long-value={String(options.value).length > 12 ? "true" : undefined}
    label={options.label} value={options.value} change={options.change} />;
  if (kind === "badge") return <Badge ref={ref} className={attrs.class}
    tone={/\bbad\b/.test(attrs.class) ? "danger" : /\bwarn\b/.test(attrs.class) ? "warning"
      : /\bok\b/.test(attrs.class) ? "positive" : /\binfo\b/.test(attrs.class) ? "accent" : "neutral"}
    >{content}</Badge>;
  if (kind === "backdrop" && options.glisse) {
    return <GlisseGlass ref={ref} variant={options.material === "frosted" ? "regular" : undefined}
      interactive={!!options.interactive} data-ogui-glass=""
      className={attrs.class + " zigs-glisse-material openglass-reflective"} aria-hidden="true" />;
  }
  return <Glass ref={ref} material={options.material || "regular"} className={attrs.class + " openglass-reflective"}
    as={options.tag || "div"} aria-hidden={kind === "backdrop" ? "true" : undefined}>
    {shine}{kind === "backdrop" ? null : content}</Glass>;
}

const StableIsland = React.memo(Island);

function mount(kind, attrs = {}, kids = [], options = {}) {
  const slot = document.createElement("span");
  slot.className = "openglass-slot";
  slot.dataset.openglassSlot = String(++nextId);
  const nodes = kids.flat().filter((kid) => kid != null && kid !== false)
    .map((kid) => kid instanceof Node ? kid : document.createTextNode(String(kid)));
  slot.append(...nodes);
  entries.set(slot, { id: nextId, kind, attrs, nodes, slot, options });
  // Backdrops are created by collectPortals itself and included in that same scan.
  if (kind !== "backdrop") notify();
  return slot;
}

export function installBridge(schedule) {
  notify = schedule;
  const api = {
    element(tag, attrs, kids) {
      if (attrs["data-glass"] === "native") return null;
      const cls = attrs.class || "";
      const classes = new Set(cls.split(/\s+/));
      // Existing card layouts use direct-child selectors. Keep their native structure and
      // apply a Glass material below; opt in to Card for independent React presentation.
      if (["div", "section", "article"].includes(tag) && attrs["data-glass"] === "card")
        return mount("card", attrs, kids);
      if (["div", "section", "header"].includes(tag)
        && /\b(preferences-surface|overview-hero)\b/.test(cls))
        return mount("glass", attrs, kids, { tag });
      if (tag === "button" && ["button", "icon-button"].includes(attrs["data-glass"]))
        return mount(attrs["data-glass"], attrs, kids);
      if (tag === "span" && classes.has("badge")) return mount("badge", attrs, kids);
      return null;
    },
    field: (attrs, label, hint) => mount("field", attrs, [], { label, hint }),
    select: (attrs, label, items) => mount("select", attrs, [], { label, items }),
    stat: (attrs, options) => mount("stat", attrs, [], options),
    icon: createIcon,
    emblem,
    emblemStill: renderFallback,
    emptyArt: (art) => mount("empty-art", {}, [], { art }),
    switch: (attrs, options) => mount("glisse-switch", attrs, [], options),
    slider: (attrs, options) => {
      const slot = mount("glisse-slider", attrs, [], options);
      slot.setValue = (value) => {
        const entry = entries.get(slot);
        if (!entry || entry.options.value === value) return;
        entry.options = { ...entry.options, value };
        entry.version = (entry.version || 0) + 1;
        notify();
      };
      return slot;
    },
    progress: (attrs, options) => mount("glisse-progress", attrs, [], options),
    spinner: (attrs, options) => mount("glisse-spinner", attrs, [], options),
    flush: schedule,
  };
  globalThis.zigsGlass = api;
  return api;
}

// Native owners keep their input references, validation, focus traps and async disabled state.
// Paint their material with a real Glass portal instead of replacing the element they own.
// In particular, a form or dialog must never acquire a second React focus/submit manager.
const surfaces = [
  ".card:not(.welcome)", "dialog", '[role="dialog"]', ".drawer", ".wallet-context-header", ".setup-wallet-status",
  ".guided-card", ".setup-device-row", ".surface-quiet", ".surface-chrome",
  ".recipient-card", ".recipient-editor", ".device-protection", ".sol-operation",
  ".setup-completion-actions", ".setup-backup-row", ".action-bar", ".transaction-views",
  '[role="tablist"]', ".overview-detail-popover", ".asset-note-body", ".receive-surface",
  ".setup-diagram", ".security-group", ".chat-compose", ".req-form", ".asset-choices", "#banner",
  ".swap-composer", ".swap-detail-card", ".swap-privacy", ".swap-settings-panel", ".swap-deposit",
  ".messages-inbox", ".messages-thread", ".sol-receive-card", ".wallet-vault-card",
  ".security-overview", ".security-signer", ".security-access-entry", ".messages-layout",
  ".security-access-list", ".approval-empty", ".shared-control", ".approval-verify", ".transaction-receipt", ".sol-review",
  ".stage-panel", ".guide-step", ".network-privacy-mode", ".home-wallet-note",
  ".approval-visualization", ".welcome-returning .home-hero",
  ".swap-execution", ".swap-execution-option", ".swap-payer",
  ".swap-history", ".swap-history-row", ".swap-privacy-explainer", ".privacy-film",
  ".browser-status > summary", ".side.menu-open #side-nav", "#tab-bar",
  ".toast", "#toast", ".ws-toast", ".wallet-picker-panel", ".utility-popover",
  ".rule-counter-control",
  ".seg", ".receive-tabs", ".swap-route-tabs", ".plans-billing-toggle",
].join(", ");

const GLISSE_CHROME = [
  'dialog', '[role="dialog"]', '.drawer', '.surface-chrome', '.overview-detail-popover',
  '.asset-choices', '.swap-settings-panel', '#banner', '#side-nav', '#tab-bar',
  '.wallet-context-header', '[role="tablist"]', '.action-bar', '.toast', '#toast', '.ws-toast',
  '.wallet-picker-panel', '.utility-popover', '.rule-counter-control',
  '.seg', '.receive-tabs', '.swap-route-tabs', '.plans-billing-toggle',
  '.transaction-views', '.swap-composer', '.swap-privacy-explainer',
  '.sol-review', '.approval-verify', '.transaction-receipt',
  '.receive-surface', '.sol-receive-card',
].join(', ');

const GLISSE_FROSTED = [
  'dialog', '[role="dialog"]', '.drawer', '.surface-chrome', '.overview-detail-popover',
  '.asset-choices', '.swap-settings-panel', '#banner', '#side-nav', '#tab-bar',
  '.wallet-context-header', '.toast', '#toast', '.ws-toast',
  '.wallet-picker-panel', '.utility-popover',
  '.sol-review', '.approval-verify', '.transaction-receipt',
  '.receive-surface', '.sol-receive-card',
].join(', ');

function addMaterial(node, control) {
  if (!node.classList.contains("openglass-sheet")) node.classList.add("openglass-sheet");
  // Native top-layer dialogs (Swap) live under body, outside the React theme element.
  if (!node.closest(".zigs-openglass, .openglass-overlay")) node.classList.add("openglass-overlay");
  if (control && !node.classList.contains("openglass-control")) node.classList.add("openglass-control");
  // These surfaces hide every backdrop. Keep native styling and skip invisible portals.
  if (node.matches(".wallet-context-header, .utility-popover, .asset-note-body, .balance-privacy-trigger")
    || node.closest(".receive-unified, .send-inline")) return;
  const frosted = node.matches(GLISSE_FROSTED);
  const glisse = !control && node.matches(GLISSE_CHROME);
  const slot = mount("backdrop", { class: "openglass-sheet-material" }, [],
    { material: frosted ? "frosted" : "regular", glisse });
  slot.classList.add("openglass-backdrop-slot");
  slot.setAttribute("aria-hidden", "true");
  node.append(slot);
}

export function collectPortals() {
  // These controls are held by imperative wallet code (for example go.disabled or pass.value).
  // Their actual DOM nodes and native events remain stable across theme and material updates.
  // Rows within shared material already retain their native controls and do not need another portal.
  // A text link inside a sentence stays text: it takes no material of its own.
  const controls = ["button:not(.ds-choices > button,.wallet-picker-trigger,.wallet-picker-row,.wallet-picker-close,.utility-popover-close,.side-item[data-sidebar-nav],.side-dropdown-toggle,.wallet-context,.swap-public-link)",
    "summary.btn", ".swap-settings > summary", "a.btn", "a.swap-secondary"];
  const candidates = new Map([...document.querySelectorAll(surfaces)].map((node) => [node, false]));
  for (const node of document.querySelectorAll(controls.join(", "))) {
    if (!node.closest(".portfolio-chart-ranges") && !candidates.has(node)) candidates.set(node, true);
  }

  for (const [node, control] of candidates) {
    // The preboot dialog owns its own opaque controls and goes away on handoff.
    if (node.closest("#setup-intro")) continue;
    // Home wallet buttons already have their own leather material layer.
    if (node.matches("[data-ogui-glass], .ogui-card, .ogui-button, .wallet-vault-card") ||
        node.querySelector(":scope > .openglass-backdrop-slot")) continue;
    addMaterial(node, control);
  }

  return [...document.querySelectorAll("[data-openglass-slot]")]
    .map((slot) => entries.get(slot)).filter(Boolean)
    .map((entry) => ({
      id: entry.id + "." + (entry.version || 0),
      portal: createPortal(<StableIsland entry={entry} options={entry.options} />, entry.slot, entry.id),
    }));
}

export function syncOverlayThemes() {
  const overlays = document.querySelectorAll(".openglass-overlay");
  if (!overlays.length) return;
  const source = document.querySelector(".zigs-openglass");
  if (!source) return;
  const theme = window.getComputedStyle(source.querySelector(".shell") || source);
  const properties = [];
  for (const property of theme) if (property.startsWith("--ogui-"))
    properties.push([property, theme.getPropertyValue(property)]);
  for (const overlay of overlays) {
    overlay.dataset.oguiAppearance = source.dataset.oguiAppearance;
    for (const [property, value] of properties) overlay.style.setProperty(property, value);
  }
}
