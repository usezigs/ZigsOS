# Zigs interface icons

**Monolith mass, Stripe cut, Ribbon return.** Start from the reviewed Monolith, Stripe and
Ribbon studies in `web/dev/icon-systems/`. Draw the recognizable silhouette as one or two
filled, even-odd masses. Use one rising 45° stripe cut or notch, about 1.5 units wide. For
directional motion, an optional folded plane uses `--icon-plane` (.4); do not add detail
merely to fill space. The same opacity treatment separates overlapping documents or tabs.

- Draw on a 24×24 artboard, with 2 units of safe margin and integer or half-unit anchors.
  Keylines: 18×18 rounded square (radius 3), circle (radius 9), 20×14 landscape and
  14×20 portrait. Prefer outer radii 2–3 and inner radii .75–1.25; at most two decimal
  places in path data. Balance lock, shield and vault on x=12, and shift directional
  marks .5–1 unit toward the apex.
- Allow at most three paths. Tier A uses solid mass; hairlines are reserved for utility
  gestures such as check, chevrons, close and plus/minus. Use round caps and joins with
  `--icon-stroke` (1.75) or `--icon-stroke-dense` (1.5) at 16. No global IDs, masks,
  filters, gradients, images, style elements or hardcoded colors.
- Use `currentColor` for default ink, with semantic color owned by the host. A single
  accent path covering less than 20% of the ink may pick up ember on a `[data-attention]`
  host. Always pair the mark with explanatory text. Ember never means warning, success,
  focus, a CTA or hover. Forced colors use CanvasText and Highlight.
- Use 16, 20 or 24 px. Eight of the detailed drawings have an optical 16 px version
  with enlarged counters or simplified cuts. Asset marks stay official; sculpted
  Tier B artwork remains for empty states and setup heroes at 48 px and above.

## API

`<ZigsIcon name="shield" size={20} />` is the React entry point. Native code can use
`createIcon("lock", { size: 16, variant: "open" })`. Both render a decorative
`span.symbol.zi[data-icon][aria-hidden=true]` with the same inline SVG. Pair an icon
with visible text whenever possible, and name the control itself when icon-only.
`data-icon` preserves the requested name (including aliases) for existing selectors;
`data-zi-name` identifies the actual drawing. `resolveIconName(name)` returns
`undefined` for out-of-family names; `createIcon` rejects unknown names. Chat is
intentionally not drawn here.

### State hooks

These classes supply presentation only. No timer, network request, or financial
transition is started by an icon. Reduced motion always shows the final state.

| UI event | Presentation hook | Owner |
| --- | --- | --- |
| Clipboard succeeds | Place copy and check in a `.zi-copy` wrapper; toggle `.is-copied` | Controller clears feedback after 1600 ms; failures do not trigger |
| Verified approval observed live | Show `approve` with `.zi-approval-enter` to reveal its tick | Session view applies once; later opens show the static approved mark |
| Actual unlock | Render `lock-open` with `.zi-unlock` | Controller applies only on actual unlock, not when opening an already unlocked view |
| Swap direction switches | Toggle `.zi-flipped` on the icon or host | Swap view reflects the selected direction |
| Real refresh in flight | Toggle `.zi-refreshing` on the icon or host | Request owner clears it on success or failure |

## Exports and contact sheet

From the repository root with Node 26 and the web dependencies and Playwright Chromium
installed:

```sh
node web/openglass/icons/export.mjs
node web/openglass/icons/icon-system-check.mjs /path/to/review-output
```

The second command also works without an output directory argument (no screenshots).
It checks light palette parity, SVG export freshness and geometry limits, and exercises
both icon renderers with Chromium. For review, the command captures 16 px silhouettes on
`#0c0c0c` and `#ffffff` at 1× and 2×. Look for collapsed counters, clipped strokes,
optical imbalance and ambiguous silhouettes. The generated SVGs in `svg/` are design
exports, not runtime assets; use the registry rather than serving them.

## Integration (owned by other agents)

The design-system CSS and icon package are the only paths owned by this change.
The following work is not wired into the wallet:

1. In `web/interface-icons.js`, map the existing call-site names through
   `resolveIconName` and call `globalThis.zigsGlass?.icon?.(mapped)` for covered names;
   retain the original requested name in `data-icon` for selectors. Handle official asset
   marks next, with `[data-asset]`, then leave the legacy ribbon → vault → sidebar fallback
   for uncovered names (including chat). Keep the returned span and native node identity.
2. In `web/openglass/bridge.jsx`, expose `createIcon` as `icon` through `installBridge`.
   In `web/openglass/app.jsx`, migrate `ShellGlyph` and its names to `ZigsIcon`.
   In `web/openglass/theme.css`, import `./icons/icons.css`. Migrate any sidebar
   `data-vault-emblem` and other ≤24 px sculpted marks to Tier A and keep ≥48 px Tier B art.
3. Remove the old .5/.55/.7/1.05/1.45/1.8 stroke overrides from
   `web/interface-icons.css` and `web/icon-craft.css`; use the two stroke tokens.
   Migrate the pending/approval, backup and emblem marks to the ember contract (with text).
   Wire the state hooks above to real controller events without remounting controls or
   gating actions on animation.
4. Migrate other stylesheets to the design tokens: convert weights and typography roles
   (including the 11 px and mobile secondary-text floors), consolidate amount anatomy and
   responsive alignment, quantize spacing/radii, replace literal shadows and stack levels,
   apply focus/press/disabled/touch tokens and map timings and easings. Preserve the current
   look outside the deliberate changes. Preload `/fonts/geist-mono-latin.woff2` alongside
   the two existing font preloads in the `web/index.html` head only.
5. Extend the CSS step in `solspike/lint.sh` (not oxlint config): enforce light-block parity,
   radius literals, allowed font weights, font sizes ≥11 px, and tokenized timings/easing
   in `web/*.css`. Ratchet hex and literal shadow counts from the post-migration baseline.
6. Extend the standalone check into the real `web/openglass/run-checks.mjs` smoke list:
   verify every name through the integrated `icon()` resolver, check non-asset SVGs ≤24 px
   in `#openglass-root` for valid strokes/fill, and check real icon-only controls for accessible
   names. Before/after wallet screenshots must cover both themes at 1× and 2×: sidebar,
   Overview actions, Send/Receive/Swap headers, approvals, security dashboard and settings.
