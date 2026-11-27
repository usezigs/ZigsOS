# OpenGlass motion

This module is an opt-in presentation owner. It never drives routing, clipboard writes,
approval state, loading promises, dialog focus or application teardown. Financial values,
addresses, warnings, fields and review documents stay still. Only utility surfaces,
independent chrome and decorative marks move. A focused or protected surface settles.

## Owners and timeline

| Owner | Target | Property and timing |
| --- | --- | --- |
| Press | `.btn`, `.icon-btn`, `.side-item`, `.tab-item`, `[data-press]` | Fixed hit target; tone and border at hover timing. Pointer-only transforms on `.btn > .btn-face`, standalone `[data-press="primary"]`, or safe `[data-press="row"]`: 80 ms press, 160 ms release. |
| Screen | `#app .page-view[data-nav]` or its `[data-motion-page-header]` | 160 ms opacity and 6 px vertical or 8 px directional movement. Tabs and fallback chrome only fade; keyboard skips. No exit. |
| Overlay | Registered dialog/popover or direct `[data-motion-overlay-surface]` | 220 ms utility entrance; desktop opacity-only 120 ms exit; phone translateY with the sheet spring, 200 ms exit. Grab handle alone owns drag. |
| Review chrome | Native `::backdrop`, `[data-motion-review-footer]` | Scrim 220 ms; independent footer opacity 160 ms only if safe. No movement, fade or gesture on the document. |
| Confirmation | `[data-motion-copy-*]`, `[data-motion-mark] [data-motion-tick]` | Real state sets icon, label and tone immediately. The shared `zigs-draw` animates a normalized SVG path at completion timing. Copy state holds for 1600 ms. |
| Indicator | Direct `[data-motion-marker]` of `[data-motion-selection]` | 160 ms translateX from the rendered position; width and semantics change immediately. |
| Loading | `[data-motion-skeleton]::after`, `[data-motion-busy-ring]` | Three one-second composite sweeps; busy ring spins at 800 ms only while the controller sets `aria-busy`. Keep the label. |
| Stagger | Decorative `[aria-hidden="true"][data-motion-stagger-item]` | Rare milestone only. Opacity, 160 ms; opt-in offsets for a handful of marks via `--zigs-stagger-index` (0–4). Never combine with an ancestor entrance. |

The SVG draw and control tone transitions are explicit exceptions to transform/opacity.
Skeletons translate a prepainted highlight instead of animating background position.
Disabled motion retains tone, outline, text and icons; it does not retain fades.

## Wiring for the owning agents

The source branch has not wired these files into the wallet bundle. No native view
markup or existing test has been changed. Integrate as follows:

1. At the top of `web/openglass/theme.css`, add `@import "./motion/motion.css";`.
   Make sure equivalent legacy selectors do not win the cascade. In
   `web/openglass/app.jsx` add `import { installMotion } from "./motion/index.js";`,
   install `const motion = installMotion(document.getElementById("openglass-root"), animate);`
   beside the other owners, assign `bridge.motion = motion` after `installBridge(schedule)`,
   and include it in the `pagehide` owner list. Call `motion.sync()` with the existing
   motion syncs after native nodes/focus and overlay themes settle (both refresh paths).
   Keep sidebar/setup/material motion; don't mark their existing targets for an
   additional property owner.
2. Native views: mark the inner incoming wrapper `.page-view` and any non-interactive
   header fallback `[data-motion-page-header]`. Call
   `zigsGlass.motion.navigate(view, direction, sourceEvent)` in the same render as the
   new wrapper, before the browser paints it. Use `"forward"` / `"back"` within flows,
   `"tab"` for tabs, and the default `"page"` for ordinary routes. Pass the originating
   event on an async keyboard path. CSS starting styles enter on newly rendered or
   newly shown nodes, not on arbitrary updates to an already visible wrapper.
3. Keep `showModal()`, Escape, scrim and Close handlers where they are. Immediately
   before the existing open path call `zigsGlass.motion.openOverlay(dialog, { kind, trigger, close })`;
   call `motion.sync()` immediately after native focus has settled.
   `kind` is `"dialog"`, `"popover"`, `"sheet"`, or `"review"`. `close` defaults to native
   `dialog.close()`; pass the existing controller close callback when applicable.
   For a utility overlay with native focus inside, mark a direct child utility panel
   `[data-motion-overlay-surface]` and keep the autofocus target outside that panel
   so it can move independently. Don't move focus to make an effect possible.
   A phone handle is `[data-motion-grab]`; never add it to review. A review's separate
   sticky footer can opt in via `[data-motion-review-footer]` when it has no protected
   content or focused field. Mark the tab bar `[data-motion-tab-bar]` for opaque
   reduced-transparency and high-contrast material. Keep dialog nodes mounted for
   native discrete exits; if the controller immediately removes one, do not retain a
   clone or delay removal for an exit.
4. Copy success: after the clipboard promise resolves, call
   `confirmCopy(button, liveRegion)` with the current controller live region. Use the
   application's copy/check icons in spans `[data-motion-copy-icon]` and
   `[data-motion-copy-check]`. Mark the check path with `pathLength="1"` and
   `[data-motion-tick]`; optionally mark a controller-owned label
   `[data-motion-copy-label]`. Leave clipboard rejection and manual copy untouched.
   Approvals: commit progress text and step state first, then call
   `confirmApproval(mark, { observed })` for a **verified** milestone. A previously
   approved record passes `observed: false`; an unavailable read does not call the
   method. Use a decorative mark wrapper and normalize the tick path in the same way.
   Vibration is not enabled.
5. Add `[data-motion-selection]` to a tab/segment/step group and an empty, direct
   `aria-hidden="true"` `[data-motion-marker]` child. Give it the group's existing
   color, block size and vertical placement. Set `aria-selected` or `aria-current`
   synchronously on the semantic item; the owner derives the geometry from it.
   On dense controls give only the inner face `.btn-face`; never opt a dense target
   into the full-control primary scale.
6. React-only adapters are exported from `primitives.jsx`. Wrap React-only children
   in `ZigsMotionProvider` (`MotionConfig reducedMotion="user"`). Give
   `ZigsSurface` the installed `motion`, a committed `navigationKey` and an optional
   `direction`. `ZigsSheetTransition` supplies markup for the controller's
   `openOverlay` call without managing mounting or focus. `ZigsCopyFeedback` supplies
   decorative icon slots. `ZigsStatusPulse` receives the installed `motion`, the
   authoritative `approved` flag and an `observed` flag, plus a decorative `mark`;
   render status text as its children. `ZigsStaggerList` opts decorative children in
   only with `milestone`; `ZigsNumberReveal` renders the final value in a protected
   span without interpolation. Don't wrap or remount native portal nodes.
7. Legacy cleanup belongs with the callers: retire the old
   `.motion-content-enter` / `.motion-dialog-enter` rules and producers,
   `swap-privacy-enter`, `send-review-settle`, `ws-toast` and
   `wallet-milestone-draw` only once the new owners are wired. Remove
   `premium-motion.js`, its `app.js` import, dead `premium-experience.css` hooks,
   references in `AGENTS.md` / `DESIGN.md`, and update test/lint entry points that
   import it without weakening remaining coverage. Tokenize the custom timings
   in `app-motion.js`, `intent-setup.css`, `settings-experience.css` and
   `workspace.css`. Scope hover changes to `(hover: hover) and (pointer: fine)`.
   Remove positional hover from approvals, site refinement, swap, How Zigs Works,
   and network privacy popup. Restrict `use-button-hover.js` and bridge `shinyButton`
   to the view's one `[data-primary-action]`. Cap network privacy and
   How Zigs Works artwork at two iterations per real open/state change, with a held
   end frame and no animated drop-shadow.
8. Extend existing `motion-system-check.mjs` and `interaction-check.mjs`, preserving
   existing assertions. Use wallet views to check token durations, no coarse-pointer
   hover, first-frame financial data and focus, Escape restoration, five native
   reopens, zero animation under reduced motion, and unanimated amount/address
   ancestors including newly introduced wrappers. Keep the manual copy check.
   Capture start/mid/end for sheet, screen, copy and approvals in the wired wallet.
   Drag feel remains untested until tested on a physical phone.

## Local verification

`node web/openglass/motion/motion-check.mjs` bundles the otherwise unwired entry and
runs it in Chromium against isolated markup without wallet or provider calls. Set
`ZIGS_BROWSER_OUTPUT` to a persistent output directory to capture frames. These
captures are not an integrated wallet visual check.
