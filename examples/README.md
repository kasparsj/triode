# Engine examples

Install and serve these pages on loopback from the engine checkout.

```sh
npm ci
npm run build
npm run examples:serve
```

Open [Quickstart](quickstart.html) at `http://127.0.0.1:8000/examples/quickstart.html` for animated oscillator stripes. Open [Output feedback](output-feedback.html) at `http://127.0.0.1:8000/examples/output-feedback.html` and advance frames to see the effect of reading a previous frame and chaining two outputs.

To check rendered transform outputs against the built engine, leave the server
running and execute:

```sh
node scripts/smoke/browser-tsl-catalog.mjs
TRIODE_CATALOG_MODE=forced node scripts/smoke/browser-tsl-catalog.mjs
```

The first command requires Chrome with native WebGPU. The second forces
WebGL 2. Run `npx playwright install firefox` and set
`TRIODE_CATALOG_MODE=unavailable` to test Firefox with WebGPU disabled. Set
`TRIODE_ENGINE_URL` to your engine server origin if you use another port.

## Original imperative sketches

The site runs these historical examples through the pinned d8a4d2c archive. For maintained JSX scene presets, open the [Playground](https://triode.live/playground/index.html).

### General
- `box.js` - [Run](https://triode.live/examples/box.html)
- `box-tex.js` - [Run](https://triode.live/examples/box-tex.html)
- `box-instanced-grid.js` - [Run](https://triode.live/examples/box-instanced-grid.html)
- `tex-map.js` - [Run](https://triode.live/examples/tex-map.html)
- `cmp-noise.js` - [Run](https://triode.live/examples/cmp-noise.html)
- `cmp-stack.js` - [Run](https://triode.live/examples/cmp-stack.html)

### Line loop
- `lineloop/lineloop.js` - [Run](https://triode.live/examples/lineloop/lineloop.html)
- `lineloop/sphere.js` - [Run](https://triode.live/examples/lineloop/sphere.html)
- `lineloop/thread.js` - [Run](https://triode.live/examples/lineloop/thread.html)

### Lines
- `lines/lines.js` - [Run](https://triode.live/examples/lines/lines.html)
- `lines/noise.js` - [Run](https://triode.live/examples/lines/noise.html)

### Line strip
- `linestrip/thread.js` - [Run](https://triode.live/examples/linestrip/thread.html)

### Points
- `points/dots.js` - [Run](https://triode.live/examples/points/dots.html)
- `points/grid.js` - [Run](https://triode.live/examples/points/grid.html)
- `points/noise.js` - [Run](https://triode.live/examples/points/noise.html)
- `points/noise-flow.js` - [Run](https://triode.live/examples/points/noise-flow.html)
- `points/squares.js` - [Run](https://triode.live/examples/points/squares.html)
