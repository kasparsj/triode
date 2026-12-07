# Gallery visual fidelity

This record describes the historical engine and site layout before the repository split. Its local commands apply to [the pre-split checkout](https://github.com/kasparsj/triode/tree/f02f1db1cc5a7485f3870605541396fb1cbf1497).

## Trail slider direction

Increasing Trail now leaves longer trails in Line Loop Thread, Dots Storm, Points Trail and Noise Lines. The defaults preserve the previous appearance at 0.12 for the first three presets and 0.18 for Noise Lines. For older screenshots or saved numeric settings from this draft, subtract the displayed value from 0.20 to get the same fade in the current Playground.

[Shorter and longer settings for all four presets](trail-slider-direction.jpg)

## Points Trail follow-up

[Points Trail before and after at 351 × 263 embedded and 1200 × 900 native fullscreen](points-trail-tuning.jpg)

The preset starts with a smaller grid and dot sizes, moves the points faster, and increases the effective fade across the existing Trail range. The cyan-to-violet palette uses the grid coordinates and keeps Saturation adjustable. The dot layer now draws before feedback, and switching to the preset starts with clean history after the cue commits.

## Latest tuning after local testing

- [Previous and tuned presets in the embedded stage and native fullscreen](responsive-tuning.jpg)
- [Trail range at 0.03, 0.08, 0.12 and 0.20](trail-range.jpg)

The fullscreen sheet uses the actual stage control in Chrome and shows 351 × 263 embedded and 1200 × 900 fullscreen captures at frame 120. Both sizes were also exercised with WebGL 2.

These captures used a Trail default of 0.08 for Line Loop Thread and Dots Storm, equivalent to 0.12 now. Line Loop Thread moves farther between strokes. Dots Storm uses fewer, smaller sprites and computes its palette in normalized coordinates, so resizing keeps the same colors. Color Scale now runs up to 480, where the palette becomes a single blue cell. Terrain uses normalized dot placement, a fixed-resolution height map and shading that follows the displaced faces. Columns uses separate blue-green and violet-to-gold color ranges for the two height fields.

## First review captures

These sheets record the first implementation at `bd86922`, including the archival comparisons and GPU timings. The latest visual tuning is shown above.

The four sheets compare the frozen `d8a4d2c` archive, the pre-fix `5523f4b` Playground, and this PR. Capture size was 480 × 320 with seed 17 and a fixed 1/60 s step. Each trail started from cleared output history. The primary comparison uses Chrome on an Apple M3 Pro with Metal WebGPU and ANGLE Metal WebGL 2. The archive uses WebGL 2.

- [Line Loop Thread at frames 1, 12, 60 and 120 with Trail 0.03 and 0.12](line-loop-thread.jpg)
- [Dots Storm at the same frames and settings](dots-storm.jpg)
- [Dots Storm raw geometry, previous retained buffer and final canvas on Metal and SwiftShader](dots-storm-buffers.jpg)
- [Standalone Terrain and Columns comparisons with live control edits](standalone-pairs.jpg)

## Rendering differences

The archive’s two composer passes swap twice, leaving the published trail effectively unfaded in these examples. Both archived Trail values produced identical pixels during the capture. The fix reduces the per-frame fade by a factor of 60 to keep the near-solid silhouettes and retain a working Trail control. Dots Storm also draws its geometry before compositing, which fills frame 1. Switching to either trail preset starts its history from a clean frame after a successful cue. Live parameter edits keep the trail.

Dots Storm’s former sine hash amplifies adapter differences upstream of feedback. At frame 120, raw blue reached 0.742 on Metal and 1.055 on SwiftShader with either graphics API. The preset now anchors the first cell to the archived blue and uses an integer hash for other cells. The first cell’s raw blue reaches 0.742 on both adapters. The smaller Color Scale values produce a different randomized palette from the archived hash.

Terrain uses the standalone FBM and an independent blue-dot map. The scene caches the stationary texture and shadow work while the camera orbits. Displacement 0 flattens the surface, and Wireframe uses fewer segments so the lines stay visible. The lighting, exact dot coverage and shadow edges differ from the archive.

Instanced Columns restores 50,000 shaded boxes and the low-field/high-rise split. It uses complete integer rows and a brighter light level so the landscape stays readable. Count, both height controls, Noise Scale, Width and Depth still affect the scene. The former oscillator frequency control has been removed. The last 60 frames of the 480 × 320 capture, with a queue or GL finish at the end of the batch, averaged about 0.33 ms/frame on Metal WebGPU and 0.32 ms/frame on Metal WebGL 2. The 1,600-column baseline measured 0.23 and 0.17 ms/frame in the same capture harness. These are batch timings from one machine. Interactive frame pacing and lower-end hardware remain separate checks.

## Test locally

```sh
npm ci
npm run build
npm run site:build
python3 -m http.server 8773 --bind 127.0.0.1 --directory site-dist
```

Open `http://127.0.0.1:8773/examples/` and play the previews. Open their Playground presets and repeat with `backend=webgl2` in the query string. Compare Trail at 0.08, 0.12 and 0.17 in Line Loop Thread, Dots Storm, Points Trail and Noise Lines. Fullscreen is available from the stage controls. Move Terrain’s Displacement to 0 and toggle Wireframe, then run its scene cue. In Shaded landscape mode, try changing Columns to 10,000 instances, Low Field Min to -4, and Noise Scale to 0.6. Run the scene cue to apply those changes. Drag the orthographic views to inspect the relief and column faces.

`npm run test:smoke:browser:examples` checks preset visibility and the controls on Chromium. The [Playground parity harness](https://github.com/kasparsj/triode/blob/f02f1db1cc5a7485f3870605541396fb1cbf1497/scripts/smoke/browser-playground-parity.mjs) also checks the trail persistence, Dots Storm’s first frame and palette at two sizes, safe preset switching, and the column clipping planes at maximum Width and Depth. For that harness, build the site with the [local GLSL fixture](../../playground.md#locally-pinned-glsl-playground) and run it against the served Playground with and without `?backend=webgl2` in `TRIODE_PLAYGROUND_URL`.
