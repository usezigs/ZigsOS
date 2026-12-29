# Zigs emblems (`web/openglass/assets-3d/`)

Two procedural brand pieces and a set of empty-state spot illustrations. Raw WebGL2, one SDF
fragment shader on one full-screen triangle per piece, no textures, no new dependencies.

## Art direction

- **Monolith** is the Zigs emblem: a chamfered graphite slab (5 : 8 : 1.2) whose front face
  carries the zebra-fingerprint field as 0.02-unit recessed grooves. Groove walls are brushed
  silver; one band is inlaid in `--ember`, the only colour in the piece.
- **Quorum** is the approval rule: 1 to 7 upright plates on an arc around a low plinth. Its only
  inputs are `{ devices, required, approved }`. Without `approved` it shows the rule alone.
  Approved plates sit 0.08 units forward with an ember top edge until `approved >= required`,
  then turn silver. Plates are counts, not named devices, and the piece says nothing about how
  approval works.
- **Spot art** (`ZigsEmptyStateArt`) is line-only, single colour, static.
- Matte and machined. One broad key light from the upper left, one cool rim, one contact
  shadow. The canvas uses premultiplied alpha over the opaque panel. In the static artwork,
  local gradients describe the silver and graphite finish. Forced colours use solid shapes.
  One device has a wider plate. In the setup example the taller plates show the count
  required to approve, with no pending transaction or real approvals implied.

## Modules

| File | Bundle | Purpose |
| --- | --- | --- |
| `index.js` | main | `emblem.mount(host, kind, opts)`: still first, then the upgrade decision |
| `fallback.js` | main | Inline SVG still for both kinds, and `posterMarkup()` for posters |
| `quorum-model.js` | both | `{ devices, required, approved }` to plate positions |
| `Emblem.jsx`, `ZigsMonolith3D.jsx`, `ZigsQuorumVisual.jsx`, `ZigsEmptyStateArt.jsx` | main | React wrappers |
| `emblem.css` | main | Reserved geometry, cross-fade, still and spot-art styles |
| `entry.js` | lazy | `mountEmblem(host, kind, opts)`, the chunk's only entry |
| `gl.js`, `loop.js`, `shaders/*` | lazy | Context and program, render scheduler, GLSL strings |
| `build.mjs` | build | Builds `openglass-dist/emblem-3d.js`, enforces its budget, writes posters |
| `emblem-3d-check.mjs`, `check/*` | test | Browser checks and their harness page |

## Use

```jsx
<ZigsMonolith3D place="welcome" />            // 240 px, 160 px at <= 480 px
<ZigsMonolith3D place="overview" />           // 96 px, hidden below 768 px
<ZigsQuorumVisual devices={3} required={2} /> // 160 px; add approved={k} for a payment in view
<ZigsEmptyStateArt kind="wallet" />           // "wallet", "activity" or "approvals"
```

Native controllers call `emblem.mount(host, kind, { data })` and keep the returned
`{ update(data), dispose() }`. The owner must call `dispose()` when it renders without the host.
Hosts are `aria-hidden`; adjacent text must carry the meaning. Placements are limited to the
welcome step, the overview balance panel, and the three approval-rule surfaces.

## Loading ladder

1. The SVG still is rendered synchronously at reserved, square geometry.
2. The chunk is requested only when the host intersects (200 px margin), an idle callback
   (1500 ms timeout) has fired, the page is visible, and `createInterfaceMotionScope(root,
   { material: true })` allows motion (reduced motion, forced colours, slow update and save-data
   all refuse). With reduced motion the chunk is never requested.
3. The context uses `CONTEXT_ATTRIBUTES` in `gl.js`, including
   `failIfMajorPerformanceCaveat: true`. A null context, a compile or link failure, or a lost
   context leaves the still, silently. One `webglcontextrestored` is honoured.
4. After the first frame the canvas fades in over the still in `--motion-content`. The still
   stays underneath. A live change to reduced motion disposes the canvas.

The chunk is loaded with a variable specifier (`/openglass-dist/emblem-3d.js`), so the main
bundle stays unsplit and `script-src 'self'` is unchanged. No inline styles are written: sizes
come from `data-emblem-place`, and shader colours are read from computed token values.

## Render policy

No perpetual loop. One 900 ms settle (yaw -14 to -6 degrees, one key-light sweep, `--ease`
evaluated in JS), then rAF is cancelled. A fine pointer tilts by at most 4 degrees with a
critically damped follow and renders only while the value moves. Quorum redraws the setup
rule immediately. Payment updates on the same arc take 240 ms. Rendering pauses when
hidden, off screen, or on `pagehide`.
`?emblem=still&t=<ms>` freezes the sample time for screenshots.

| Budget | Limit |
| --- | --- |
| `emblem-3d.js` | 12 KB gzip, enforced by `build.mjs` |
| Image bytes | 0 |
| Programs | 1 per piece |
| Backing store | CSS size x min(DPR, 1.5); 512 monolith, 320 quorum, 192 at <= 480 px |
| Shader | 48 march steps, 1 shadow tap, 3 fbm octaves, analytic edge smoothing |
| Live contexts | 1 per kind, 2 in total; a further mount disposes the oldest |

## Uniforms

| Uniform | Meaning |
| --- | --- |
| `uRes` | Backing-store size in pixels |
| `uCam` | Yaw, pitch (radians) and key-light sweep |
| `uPanel`, `uBody`, `uGraphite`, `uSilverHi`, `uSilverLo`, `uEmber`, `uShadow` | Linear colours read from the tokens on each theme change |
| `uCount`, `uPlate[7]`, `uInlay[7]` | Quorum only: plate count, `(sin a, cos a, radius, silver)`, ember amount |

## Disposal contract

`dispose()` is idempotent. It cancels rAF and the idle callback, disconnects the
IntersectionObserver and ResizeObserver, removes pointer, visibility, context and media
listeners, deletes the program, both shaders, the buffer and the vertex array, calls
`WEBGL_lose_context.loseContext()`, removes the canvas, and sets
`data-emblem-state="disposed"` on the host. `globalThis.__zigsEmblemLive` holds the number of
live contexts for the checks.

## Build and checks

```sh
node web/openglass/assets-3d/build.mjs            # chunk + posters/
node web/openglass/assets-3d/emblem-3d-check.mjs  # needs Playwright's Chromium
```

Headless Chromium has a software rasteriser, which the production context attributes refuse.
The check asserts the attributes that were requested, then lets the software context through.
It therefore proves behaviour, not frame cost: make performance statements only from a trace
recorded on real hardware.

## Integration left to the owners of files outside this directory

- `web/build.mjs`: add `await import("./openglass/assets-3d/build.mjs");` so
  `npm run build --prefix web` emits the chunk.
- Posters are generated into `posters/`. Anything fetched by URL must be served from
  `web/assets/brand/`; copy them there or change the output directory in `build.mjs`.
- Screens: render the components at the placements above.
