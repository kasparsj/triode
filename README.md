## triode

**This is work in progress!**

triode is a Three.js-powered runtime for Hydra-style live coding. The Playground adds JSX scenes that can exchange textures with Hydra chains.

### Project status

- Experimental, actively maintained.
- API goal: remain compatible with core Hydra patterns and add 3D-specific capabilities.

## Hydra Compatibility

- triode can be used as a drop-in runtime replacement for `hydra-synth` in Hydra editor/REPL-style setups.
- Replace the loaded runtime bundle with triode's `dist/triode.js`. `Triode` is the primary global entrypoint and `Hydra` remains available as a compatibility alias.
- This repository includes Hydra-compatible runtime pieces, but the Playground uses JSX for 3D live coding.
- Non-3D Hydra-language delta (core Hydra vs triode Hydra extensions): [`HYDRA_EXTENSIONS.md`](./HYDRA_EXTENSIONS.md).

## Upstream Attribution

- triode builds on work from the Hydra ecosystem, especially `hydra-synth`.
- Original Hydra / hydra-synth authors include `ojack` (Olivia Jack) and project contributors.
- Upstream projects:
  - Hydra: <https://github.com/hydra-synth/hydra>
  - hydra-synth: <https://github.com/hydra-synth/hydra-synth>
- Repository-level provenance details are tracked in [`NOTICE`](./NOTICE).

## Project Site

- [Project site](https://triode.live/)
- [Interactive playground](https://triode.live/playground/index.html)
- [Latest documentation](https://triode.live/docs/latest/). Versioned docs are published under `/docs/vX.Y.Z/`.
- Local site build output: `site-dist/`
- Local builds use the bundled d8a4d2c archive for original sketches and rollback. Its path and SHA-256 are in the [Playground guide](./docs/playground.md).

```bash
npm run build
npm run site:build
npm run site:build:versioned
```

## Quickstart

Open the [Playground](https://triode.live/playground/index.html), replace the editor contents with this sketch, and press Ctrl+Shift+Enter.

```jsx
renderScene(
  <mesh>
    <boxGeometry />
    <TriodeMaterial signal={osc(8, 0.1, 0.8).rotateDeg(45)} />
  </mesh>,
  o0,
  { cameraPosition: [2, 2, 3], controls: true },
);
render(o0);
```

`TriodeMaterial` maps the animated Hydra pattern onto the cube. Drag the canvas to orbit it.

For more on JSX scenes and live texture routing, see the [Playground guide](./docs/playground.md), [component reference](./docs/reference/playground-components.md), and [examples index](./docs/reference/examples-index.md).

### Browser embedding

Load the distribution in a browser and run a Hydra-style synth:

```html
<script src="./dist/triode.js"></script>
<script type="module">
  const triode = await Triode.create({ detectAudio: false, makeGlobal: true });
  osc(8, 0.1, 0.8).rotateDeg(45).out(o0);
  render(o0);
</script>
```

For browser bundlers, import `Triode` from `triode` and call the same functions on `triode.synth`. Use `makeGlobal: false` when embedding in a host application.

#### Vite note

If Vite reports `ReferenceError: global is not defined`, add:

```js
// @illustrative
define: {
  global: {},
}
```

Refs:

- <https://github.com/vitejs/vite/discussions/5912#discussioncomment-1724947>
- <https://github.com/vitejs/vite/discussions/5912#discussioncomment-2908994>

## Local development

```bash
npm ci
npm run dev
```

This starts a Vite live-reload dev server using `dev/index.html` and `dev/index.js`.

Useful checks:

```bash
npm run ci:check
npm run lint
npm run typecheck
npx playwright install chromium firefox
npm run test:smoke:browser
npm run site:build
```

## Tests

Run the unit and integration-lite test suite:

```bash
npm test
```

Watch mode for local development:

```bash
npm run test:watch
```

Run with coverage:

```bash
npm run test:coverage
```

CI-focused run (coverage + concise reporter):

```bash
npm run test:ci
```

Coverage reports:

- Terminal summary is printed on every coverage run.
- HTML report is generated at `coverage/index.html`.
- LCOV output is generated at `coverage/lcov.info`.

Test conventions:

- Place tests under `tests/` mirroring `src/` paths where practical.
- Prefer pure unit tests for deterministic logic and state transitions.
- Use jsdom only for browser/event wiring behavior.
- Avoid real GPU/WebGL in unit tests; test adapter interactions instead.
- Lock public API behavior explicitly (exports, method surface, chain semantics).
- Prefer injecting `clock` and `adapters` options in `Triode` tests for deterministic runtime coverage.

Coverage map and ramp plan: [`docs/testing-plan.md`](./docs/testing-plan.md).

GUI note:

- `gui.init()` now tries local vendored `dat.gui` first (`/vendor/dat.gui.min.js`, `vendor/dat.gui.min.js`), then CDN fallback.
- If all script loads fail, it falls back to a no-op GUI object so runtime code does not crash.

## License (AGPL-3.0)

- triode is licensed `AGPL-3.0-only` (see [`LICENSE`](./LICENSE)).
- triode includes portions derived from Hydra / hydra-synth; see [`NOTICE`](./NOTICE) and [`docs/compliance/agpl_audit.md`](./docs/compliance/agpl_audit.md).
- Third-party dependency license inventory: [`docs/compliance/third_party_licenses.md`](./docs/compliance/third_party_licenses.md).
