# Drawing primitive verification

This record describes the historical engine and site layout before the repository split. Its local commands apply to [the pre-split checkout](https://github.com/kasparsj/triode/tree/f02f1db1cc5a7485f3870605541396fb1cbf1497).

The three reference cues produced identical RGBA pixels before and after the drawing primitive redesign on each tested backend. The baseline was captured from the current JSX Playground built at [`73359a8`](https://github.com/kasparsj/triode/commit/73359a886556a759ef3039bfe0f121804f314f1f) before renderer changes. The redesign was captured from the implementation worktree.

![Points Trail, Line Loop Thread, and Noise Lines before and after the redesign on WebGPU and WebGL 2](drawing-reference-comparison.png)

Chrome 158.0.8127.89 ran at a 1100 × 800 viewport with 321 × 240 canvas captures. Each reference used the shipped parameter defaults and 24 steps of 1000/60 ms after clearing history. WebGPU reported Apple's Metal 3 adapter with `isFallbackAdapter: false`. Forced WebGL 2 reported ANGLE Metal on Apple M3 Pro. A second baseline run matched all six hashes. These results cover the listed cues, timing, browser and adapters.

Each SHA-256 below matched between the baseline and redesign.

| Backend | Cue              | RGBA SHA-256                                                       |
| ------- | ---------------- | ------------------------------------------------------------------ |
| WebGPU  | Points Trail     | `81dbadf178d9ea5d6648e32fb5ad7cc9a44c2839e20046b691753ee9426d9c17` |
| WebGPU  | Line Loop Thread | `ad1f4355e08b2e2a8772b7a22e18b72e7f6f44a4e9646b82b4bef23f564c784b` |
| WebGPU  | Noise Lines      | `bc70f6b8c3fd16cb52db0cda58ad4141029ec49c8e9dbca0dd6696fc63183fbd` |
| WebGL 2 | Points Trail     | `eb8737c565726dab5790350aeb2127705e0cbc18de81d011dc35e55fe1545f7f` |
| WebGL 2 | Line Loop Thread | `3ba1dbbc45a0467d3ff0a753b202b83522d5928dc4f7ea12702400313b322e8e` |
| WebGL 2 | Noise Lines      | `40d3444862bf6c9f18ec660ec92e450631554c04f8340bf8a5561a86e4cbed49` |

## Shared Ring

Open **Shared Ring** in the JSX Playground and change `corners` from 3 to 5. Press Ctrl+Shift+Enter to run the edited buffer. The full sketch is in the [Playground guide](../../playground.md#drawing).

![Shared Ring triangle and pentagon on WebGPU and WebGL 2](shared-ring-comparison.png)

Both backends rendered three markers and three edges for the triangle and five markers and five edges for the pentagon. The browser check counted sprite instances and independent marker cores, sampled every analytical corner and edge midpoint, and checked that the red channel followed the ordered input coordinate. This also checked the closing edge with one marker at the seam.

A color callback rejected a replacement path during JSX material setup. Both committed scene objects and the marker image remained identical. Running the repaired path cue published an open path and kept the other output's marker commit, sprite, and pixels intact on each backend.

## Reproduce the captures

Build each revision with `npm ci`, `npm run build` and `npm run site:build`. Serve the baseline's `site-dist` on port 8772 and the redesign's on port 8773 with `python3 -m http.server PORT --bind 127.0.0.1 --directory site-dist`. Use the capture script from the redesign checkout for both runs. Chrome must be installed with a native WebGPU adapter as well as forced WebGL 2 available.

```bash
TRIODE_PLAYGROUND_URL=http://127.0.0.1:8772/playground/ \
TRIODE_PRIMITIVES_OUTPUT=.omx/evidence/composable-drawing/baseline \
node scripts/smoke/browser-playground-primitives.mjs

TRIODE_PLAYGROUND_URL=http://127.0.0.1:8773/playground/ \
TRIODE_PRIMITIVES_OUTPUT=.omx/evidence/composable-drawing/candidate \
TRIODE_PRIMITIVES_COMPARE=.omx/evidence/composable-drawing/baseline \
node scripts/smoke/browser-playground-primitives.mjs --ring
```

The script writes per-backend PNGs and a JSON manifest with the renderer metadata, pixel hashes and ring assertions. Compare captures from the same browser version and adapter configuration.
