# Triode WebGPU migration inventory

The final GLSL source revision is `9c9603c79159d315a487dbcfda5f6b5a09d194e4` (`main`, Three.js 0.157.0). Build it in a detached worktree with `npm ci`, `npm run build` and `npm run site:build`. Serve `site-dist` on loopback and run the editor, parity, rehearsal, browser example and library smokes from that worktree. The source suite is `npm test` and `npm run ci:check`.

The target works from a single graph, renderer and frame scheduler. The GLSL archive preserves runnable original source and links.

| Baseline surface | Cutover disposition and checks |
| --- | --- |
| Mixed Hydra and JSX cube. | Port. Stage the same chain and scene, exercise spin, orbit, a cut between outputs and the seven-frame pulse. |
| Feedback Kaleid. | Port. Exercise history and verify fixed-clock frames with modulation, display routing and a reset. |
| Textured Box, Torus Pulse, Instanced Columns, Kaleid Plane. | Port. Run every preset with its parameters, animation, camera framing and Hydra node material. |
| Scene Texture Bridge, Repeat Plane. | Port. Exercise mipmap generation, raw data textures, UV orientation, wrapping and cross-output sampling. |
| Line Loop Thread, Points Trail, Noise Lines, Dots Storm. | Port. Exercise position, size and color signals on grids, loop closure, viewport camera and trails. |
| Terrain Displacement, Orbit Cluster, World and Fog Lattice. | Port. Exercise texture-driven vertex displacement, wireframe, lights, fog, and current Three geometry and materials. |
| Each original imperative gallery sketch and the source-only examples under `examples/`. | Keep archive access for their original code and share links. The existing archive also retains the earlier imperative runtime. Port the maintained quickstart to the new initialization contract. |
| `noise`, `snoise`, `pnoise`, `wnoise`, `cnoise`, `fbm`, `voronoi`, `osc`, `shape`, `gradient`, `src`, `solid`, `solid2`, `solid3`, `hex`, `prev`. | Port to TSL. Compare static source controls, time/resolution inputs and sampled outputs with the pinned suite. |
| `rotate`, `rotateDeg`, `rotateRad`, `scale`, `pixelate`, `repeat`, `repeatX`, `repeatY`, `kaleid`, `scroll`, `scrollX`, `scrollY` and coordinate overloads of `map`, `sin`, `cos`, `tan`, `atan`, `pow`. | Port. Verify chain coordinate order, explicit rotation units and defaults. |
| `add`, `sub`, `layer`, `blend`, `mult`, `diff`, `mask`, and the `modulate` family including Repeat, RepeatX/Y, Kaleid, ScrollX/Y, Scale, Pixelate, Rotate and Hue. | Port. Verify combine argument order, alpha, nested chains and output/non-output sample cases. |
| `posterize`, `shift`, `invert`, `contrast`, `brightness`, `luma`, `thresh`, `color`, `saturate`, `hue`, `colorama`, `sum`, `r/g/b/a` and color overloads of `map`, `sin`, `cos`, `tan`, `atan`, `pow`. | Port. Verify signal arguments, swizzles, numbers, live functions, arrays, vector and integer inputs and fallbacks. |
| Render routing, output feedback and grid, output resize and clear, framebuffer/data/image helpers, manual tick, freeze/resume, capture and Loom-style stream inputs. | Port. Exercise single output, positional/options routing, all-output grid, no stale sizes, external canvas, multiple instances, lifecycle and screenshot capture. |
| JSX scene cues, range execution, share links, params, hooks, media, overlap, clear and shutdown. | Port. Accept draws only after scratch validation. Recheck admissions and size before committing history and display. Exercise exceptions, racing jobs, disjoint slots, controls and late media against the pinned editor suite. |
| Raw `glsl()`, GLSL-only `setFunction`, shader precision/WebGL 1 options, shader module export and composer/pass internals. | Document the initialization and TSL extension API, remove superseded shader options and package export. Route old GLSL code to the pinned archived JSX editor. |
| Legacy GLSL material/geometry helpers and composer effects. | Port the maintained JSX scene materials, displacement, grids and sampling. The archive runs sketches authored with GLSL materials or composer passes. New effects use TSL materials and render targets. |
| ESM package, script-tag bundle, globals, types, generated documentation and landing/example routes. | Port. Run the shipped build through its actual entry points and check startup errors/device loss keep source recoverable. |
| VOSC. | Its compiler pin is independent of the archive. Ubuntu verifies its existing GLSL 330 and WGSL translation paths using the public graph after the contract is stable. Direct WGSL emission, general multipass and JSX export stay outside this migration. |

## Mixed pulse reproduction

On the GLSL build, run `TRIODE_PLAYGROUND_URL=http://127.0.0.1:8772/playground/ node scripts/smoke/browser-playground-editor.mjs`. On the spike revision, run `npm ci`, install Playwright Firefox, then run `TRIODE_EVIDENCE=/tmp/triode-spike.json node scripts/smoke/browser-tsl-spike.mjs`. Chrome uses its installed release channel by default. `TRIODE_SPIKE_MODE=native|forced|unavailable` selects one run. The unavailable case starts Firefox with its WebGPU preference disabled and checks `navigator.gpu` is absent. The native run requires a real adapter and verifies the backend after initialization.

The spike uses a fixed 128×96 target, one host frame loop and a 60 Hz logical clock. The baseline editor sizes its canvas to the visible stage. At the center, compare four half-float targets and the byte canvas for seven consecutive frames. `o1`, `o2` and `o3` see the pulse at offset zero, while `o0` first sees it at offset one and decays by halves. Tolerances are 0.002 for composite target red, one byte for composite canvas red, and exact zero/one for the three pulse targets. The rejection case draws an invalid node into scratch storage and then repeats the pulse over the retained live graph.
