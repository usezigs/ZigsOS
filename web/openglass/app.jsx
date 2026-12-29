import { watchWalletHeader } from "./wallet-header.js";
import { observeRelief } from "./relief-owner.js";
import React, { memo, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { animate } from "motion/mini";
import { Button, Glass, GlassSystemProvider, GlassThemeProvider, IconButton } from "open-glass-ui";
import "open-glass-ui/styles.css";
import "glisse/styles.css";
import "./theme.css";
import { collectPortals, installBridge, syncOverlayThemes } from "./bridge.jsx";
import { installSidebarMotion } from "./sidebar-motion.js";
import { installSetupMotion } from "./setup-motion.js";
import { changesElements, installMotion } from "./motion/index.js";
import { ZigsIcon } from "./icons/Icon.jsx";
import { ribbonPaths } from "../ribbon-icons.js";
import { useButtonHover } from "./use-button-hover.js";

function ShellGlyph({ name }) {
  const paths = ribbonPaths(name);
  const close = name === "menu" ? ribbonPaths("close") : null;
  const draw = (items) => items.map((attrs, index) =>
    <path key={index} d={attrs.d} opacity={attrs.opacity} fillRule={attrs["fill-rule"]} />);
  return <span className="symbol sidebar-symbol ribbon-icon" data-icon={name} data-sidebar-icon="" aria-hidden="true">
    <svg viewBox="0 0 24 24" fill="currentColor" stroke="none" focusable="false">
      <g className="sidebar-glyph-ribbon">{draw(paths)}</g>
      {close && <g className="sidebar-glyph-open" fill="currentColor">{draw(close)}</g>}
    </svg>
  </span>;
}

const SYSTEM_THEME = { appearance: "system" };
const GLASS_THEME = { preset: "neutral", glass: { rim: .65, highlight: .75, lensing: .45, shadow: .7, brightness: 1.25 } };

const SIDEBAR_KEY = "zigs.sidebarCollapsed";

function openCollapsedNavGroups() {
  document.querySelectorAll("#side-nav details:not([open])").forEach(d => { d.open = true; });
}

function initSidebarCollapsed() {
  try {
    const on = window.localStorage.getItem(SIDEBAR_KEY) === "1";
    if (on) document.documentElement.dataset.sidebarCollapsed = "1";
    return on;
  } catch {
    return false;
  }
}

function SidebarCollapseButton() {
  const [collapsed, setCollapsed] = useState(initSidebarCollapsed);
  useEffect(() => {
    if (collapsed) openCollapsedNavGroups();
  }, [collapsed]);
  const toggle = () => {
    setCollapsed(prev => {
      const next = !prev;
      if (next) {
        document.documentElement.dataset.sidebarCollapsed = "1";
        openCollapsedNavGroups();
      } else {
        delete document.documentElement.dataset.sidebarCollapsed;
      }
      try { window.localStorage.setItem(SIDEBAR_KEY, next ? "1" : "0"); } catch { /* ignore */ }
      return next;
    });
  };
  return <button className="side-collapse-btn" type="button"
    aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
    aria-pressed={collapsed ? "true" : "false"}
    title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
    onClick={toggle}>
    <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor"
      strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="2" y="2.5" width="12" height="11" rx="2.2" />
      <path d="M6.2 2.5v11" />
    </svg>
  </button>;
}

const AppShell = memo(function AppShell() {
  useButtonHover();
  const torOn = document.documentElement.dataset.torWallet === "active"
    || new window.URLSearchParams(window.location.search).get("session") === "tor";
  return <>
    <a className="skip-link" href="#app">Skip to main content</a>
    <div className="shell">
      <Glass as="aside" material="frosted" className="side" aria-label="Wallets">
        <a className="logo" href="#" aria-label="Zigs home">
          <span className="nav-zebra" aria-hidden="true" />
          <span className="logo-word">Zigs</span>
        </a>
        <SidebarCollapseButton />
        <Button className="btn wallet-menu" id="wallet-menu" type="button" data-key="menu"
          aria-controls="side-nav" aria-expanded="false"><ShellGlyph name="menu" />Menu</Button>
        <div className="side-sheet">
        <nav id="side-nav" aria-label="Sections" />
        <div className="side-privacy" id="privacy-slot" />
        <div className="side-foot">
          <details className="browser-status" id="engine">
            <summary><span className="sidebar-status-mark"><ShellGlyph name="browser" />
              <span className="dot busy" id="engine-dot" /></span>
              <span>{document.documentElement.dataset.fileSetup ? (new window.URLSearchParams(window.location.search).get("session") === "tor" ? "Tor wallet · Mainnet" : "File setup · Mainnet") : document.documentElement.dataset.torWallet === "active"
                ? (document.documentElement.dataset.torNetwork === "mainnet" ? "Tor · Mainnet setup" : "Tor · Zcash testnet") : "Browser status"}</span><ShellGlyph name="chevronDown" /></summary>
            <p id="engine-text">Loading crypto engine…</p>
          </details>
          <div className="side-theme-slot" id="side-theme-slot" />
          <div className="side-note">
            <p className="side-proofs" id="side-tor-status" data-status={torOn ? "ok" : "off"}>
              <span>TOR Private Connection</span>
              <svg className="side-proofs-check side-tor-on" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M3.5 8.5 6.5 11.5 12.5 4.5" />
              </svg>
              <svg className="side-proofs-cross side-tor-off" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M4.2 4.2 11.8 11.8M11.8 4.2 4.2 11.8" />
              </svg>
            </p>
            <p className="side-proofs" id="side-proofs-status" data-status="busy">
              <span>Client-side proofs</span>
              <svg className="side-proofs-check" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M3.5 8.5 6.5 11.5 12.5 4.5" />
              </svg>
            </p>
            <p className="side-proofs" id="side-net-status" data-status="ok">
              <span>Network Connection</span>
              <svg className="side-proofs-check" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M3.5 8.5 6.5 11.5 12.5 4.5" />
              </svg>
            </p>
            <div className="side-links">
              <a href="https://zigs.app" target="_blank" rel="noopener">About Zigs</a>
              <a href="https://zigs.app/docs" target="_blank" rel="noopener">Docs</a>
            </div>
          </div>
        </div>
        </div>
      </Glass>
      <main className="main">
        <div id="offline" hidden className="state-connection">
          <p id="connection-status" role="status" />
          <button id="connection-retry" className="btn" type="button">Try again</button>
          <IconButton className="icon-btn" id="connection-close" type="button" aria-label="Dismiss connection notice">
            <ShellGlyph name="close" />
          </IconButton>
        </div>
        <div id="banner" hidden role="status">
          <div className="state-banner-body">
            <span id="banner-text" />
            <details id="banner-details" hidden><summary>Details</summary>
              <pre id="banner-detail" />
              <button id="banner-copy" type="button" className="btn">Copy details</button>
            </details>
            <p id="banner-recovery" hidden />
          </div>
          <IconButton className="icon-btn" id="banner-close" type="button" aria-label="Close">
            <ShellGlyph name="close" />
          </IconButton>
        </div>
        <div id="app" className="page" tabIndex={-1} />
        <div className="wallet-opening-status" role="status">
          <img src="/assets/brand/rail-zebra.png" width="48" height="48" alt="" />
          Loading wallet tools…
        </div>
      </main>
      <nav id="tab-bar" className="tab-bar" aria-label="Primary" data-motion-tab-bar=""
        data-motion-selection="" />
    </div>
  </>;
});

// Keep each sheet at its original cascade position. A late reply must not
// complete a later attempt or apply CSS out of order.
function sheetLoader(template) {
  const source = template.content.querySelector("link");
  let stalled = 0;
  return () => new Promise(resolve => {
    const link = source.cloneNode();
    // A browser can coalesce identical URLs with a still pending transfer.
    if (stalled) {
      const url = new URL(source.getAttribute("href"), document.baseURI);
      url.searchParams.set("retry", String(stalled));
      link.href = url.href;
    }
    const timeout = setTimeout(() => { stalled++; finish(false); }, 15000);
    function finish(ok) {
      clearTimeout(timeout);
      link.onload = link.onerror = null;
      if (!ok) link.replaceWith(template);
      resolve(ok);
    }
    link.onload = () => finish(true);
    link.onerror = () => finish(false);
    template.replaceWith(link);
  });
}

// Keep the choice in its existing owner. Escape, offline and eligibility
// changes can remove that modal, so move the remedy with it.
function retryStyles() {
  return new Promise(resolve => {
    const notice = document.createElement("section");
    notice.className = "notice bad";
    notice.setAttribute("role", "alert");
    const retry = document.createElement("button");
    retry.className = "btn";
    retry.type = "button";
    retry.textContent = "Retry loading";
    notice.dataset.styleRetry = "";
    notice.append("The wallet layout couldn’t load. Check your connection. ", retry);
    const modal = document.querySelector("#setup-intro[open] .intro-body");
    const observer = new window.MutationObserver(() => {
      if (modal?.isConnected) return;
      observer.disconnect();
      document.body.prepend(notice);
      retry.focus();
    });
    if (modal) {
      modal.append(notice);
      observer.observe(document.body, { childList: true });
    } else document.body.prepend(notice);
    retry.onclick = () => {
      observer.disconnect();
      retry.disabled = true;
      notice.remove();
      const restore = modal?.querySelector('[aria-pressed="true"]')
        || modal?.querySelector(':is([data-options], [data-cover]):not([hidden]) button');
      restore?.focus({ preventScroll: true });
      resolve();
    };
    retry.focus();
  });
}

async function prepareStyles() {
  let pending = Array.from(document.querySelectorAll("template[data-workspace-style]"), sheetLoader);
  let automatic = true;
  while (pending.length) {
    const ready = await Promise.all(pending.map(load => load()));
    pending = pending.filter((_, index) => !ready[index]);
    if (pending.length && !automatic) await retryStyles();
    automatic = false;
  }
}

// Allow the browser to fetch the existing selector while styles settle. Leave
// transport selection and all evaluation to the original import below.
const walletEntry = "/network-privacy-demo-entry.js";
// Modulepreload need not follow imports. Fetch the selector's existing
// static dependencies together with its styles, without evaluating them.
// Never include dynamic imports, a transport session or the engine here.
for (const href of [walletEntry, "/connection-picker.js", "/file-setup-store.js",
  "/tor-business-read.js", "/connection-journey.js", "/icon-objects.js",
  "/business-auth.js", "/wallet-plan-model.js", "/ribbon-icons.js",
  "/ribbon-extra-icons.js", "/tor-transport.js", "/recipients.js",
  "/chat.js", "/signed.js", "/tor-setup-policy.js", "/util.js"]) {
  const hint = document.createElement("link");
  hint.rel = "modulepreload";
  hint.href = href;
  document.head.append(hint);
}
await prepareStyles();

const fitHeader = watchWalletHeader(document.getElementById("openglass-root"));
const syncRelief = observeRelief(document.getElementById("openglass-root"));
const root = createRoot(document.getElementById("openglass-root"));
const syncSidebarMotion = installSidebarMotion(document.getElementById("openglass-root"), animate);
const syncSetupMotion = installSetupMotion(document.getElementById("openglass-root"), animate);
const motion = installMotion(document.getElementById("openglass-root"), animate);
// One explicit lifecycle for presentation owners; native wallet state remains independent.
window.addEventListener("pagehide", (event) => {
  for (const owner of [syncSidebarMotion, syncSetupMotion, motion])
    if (event.persisted) owner.settle?.();
    else owner.destroy?.();
});
let queued = false, drawing = false, last = "";
function refresh() {
  if (drawing) return;
  drawing = true;
  try {
    fitHeader();
    syncRelief();
    const portals = collectPortals();
    const appearance = document.documentElement.dataset.theme || "system";
    const signature = appearance + ":" + window.matchMedia("(prefers-color-scheme: dark)").matches
      + ":" + portals.map((entry) => entry.id).join(",");
    if (signature === last) { syncOverlayThemes(); syncSidebarMotion(); syncSetupMotion(); motion.sync(); return; }
    last = signature;
    flushSync(() => root.render(
      <GlassSystemProvider renderer="auto" theme={SYSTEM_THEME}>
        <GlassThemeProvider appearance={appearance} theme={GLASS_THEME} className="zigs-openglass">
          <AppShell />
          {portals.map((entry) => entry.portal)}
        </GlassThemeProvider>
      </GlassSystemProvider>,
    ));
    syncOverlayThemes();
    queueMicrotask(() => { syncSidebarMotion(); syncSetupMotion(); motion.sync(); });
  } finally { drawing = false; }
}
function schedule() {
  if (queued) return;
  queued = true;
  queueMicrotask(() => { if (!queued) return; queued = false; refresh(); });
}
// Glass paints only decoration inside a backdrop. Native outlets still need a
// second pass when React inserts real controls. Text cannot mount a portal.
const outsideDraw = new window.MutationObserver(records => {
  if (records.some(record => {
    if (!changesElements(record)) return false;
    if (record.target.closest?.(".openglass-backdrop-slot")) return false;
    return record.removedNodes.length || record.addedNodes.length !== 1
      || !record.addedNodes[0].classList?.contains("openglass-backdrop-slot");
  })) schedule();
});
const bridge = installBridge(schedule);
bridge.flush = () => {
  // The explicit scan sees all earlier mutations. Keep observing the commit
  // itself, which can mount fresh native controls or independent overlays.
  outsideDraw.takeRecords();
  queued = false;
  refresh();
};
// Motion is bundled locally. Native presenters retain ownership of their DOM and focus.
bridge.animate = animate;
bridge.motion = motion;
refresh();
// The provider resolves system appearance after hydration. Native top-layer dialogs must
// follow that resolved palette as well as the document's explicit appearance preference.
new window.MutationObserver(syncOverlayThemes).observe(document.querySelector(".zigs-openglass"), {
  attributes: true, attributeFilter: ["data-ogui-appearance", "style"],
});
// Also cover cached views and overlays mounted outside the usual wallet draw loop.
outsideDraw.observe(document.body, { childList: true, subtree: true });
new window.MutationObserver(schedule).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", schedule);

// Keep the existing module graph and crypto workers separate from the presentation bundle.
// A variable import is intentionally external to esbuild, preserving the CSP/worker URLs.
try {
  await import(walletEntry);
} catch {
  const notice = document.createElement("section");
  notice.className = "notice bad";
  notice.setAttribute("role", "alert");
  notice.textContent = "The wallet could not open. ";
  const reload = document.createElement("button");
  reload.className = "btn";
  reload.type = "button";
  reload.textContent = "Reload wallet";
  reload.onclick = () => location.reload();
  notice.append(reload);
  document.body.prepend(notice);
}
