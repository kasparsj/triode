# Triode WebGPU and TSL roadmap

Archived after the implementation merged in [Triode PR #5](https://github.com/kasparsj/triode/pull/5).

Triode will use one TSL rendering pipeline on `main`. Three.js `WebGPURenderer` will select WebGPU when available and its WebGL 2 backend otherwise. Both backends will run the same maintained sketches, including mixed Hydra chains and JSX scenes. Three.js handles shader generation for each backend. [Three.js renderer guide](https://github.com/mrdoob/three.js/blob/dev/manual/pages/webgpurenderer.html)

The migration baseline is `9c9603c79159d315a487dbcfda5f6b5a09d194e4` on `main`. See the [migration inventory](../workflows/webgpu-migration-inventory.md) for dispositions and reproduction commands. Use the Playground for the first proof and include the exported runtime, distribution bundles, examples, and docs at cutover. That scope keeps the Playground and library on the same renderer. [Package entry](../../src/package-entry.js) · [Playground scene host](../../site/playground-r3f/scene-host.jsx)

## 1. Record the GLSL baseline and decide what to port

- Inventory maintained presets and exported rendering features. Cover chain transforms, live uniform inputs, media, framebuffer helpers, output routing, JSX materials and geometry, effects, and capture. Mark each item for a TSL port, a documented API change, or archive access.
- Capture representative deterministic output and record the relevant source-suite results. Keep the exact baseline revision, preset source, browser, frame inputs, target sizes, and pixel tolerances so a difference can be reproduced.
- Preserve sketch source, share links and parameters. Plan a runnable, revision- and checksum-pinned copy of the final GLSL Playground, including its JSX support. The existing `d8a4d2c` archive predates this JSX Playground. The versioned-site builder copies the current build into version directories, so those labels alone cannot pin a legacy build. [Archive handling](../../scripts/site/build-site.mjs#L1239) · [Versioned builder](../../scripts/site/build-versioned-site.mjs#L63)
- Record VOSC's current Triode compiler pin separately from the Playground archive. VOSC stages exact source files and verifies the bundled compiler by hash. Use that artifact as the baseline for any later VOSC compiler migration. [VOSC compiler pin](https://github.com/kasparsj/vosc/blob/b1b3f64386432c786ee1e1c8aac878cbb4daa813/desktop/authoring/triode-compiler-pin.json) · [Compiler staging](https://github.com/kasparsj/vosc/blob/b1b3f64386432c786ee1e1c8aac878cbb4daa813/desktop/authoring/scripts/stage-triode.mjs)

**Exit gate.** Every maintained preset and affected public API has a disposition. The source revision and comparison cases are reproducible.

## 2. Prove one mixed sketch on both backends

- Pin a modern Three.js release in an isolated spike and try it with the existing R3F 9 host. Initialize the renderer before allocating outputs or starting the host loop. Keep one renderer, one R3F root, and one host frame loop. [Renderer initialization](../../src/tsl/renderer.js) · [R3F Canvas documentation](https://r3f.docs.pmnd.rs/api/canvas#webgpu)
- Implement only the TSL nodes and render passes needed for the seven-frame feedback pulse. A Hydra chain writes a live uniform to `o1`, the JSX scene samples it and writes to `o2`, and a Hydra chain composites that scene with self-feedback in `o0`. Use the existing pulse assertions for expected values and timing, including `o3` and the presented canvas. [Feedback pulse assertions](../../scripts/smoke/browser-playground-editor.mjs#L546)
- Keep the 2D transform graph independent of Three.js from the first spike. Represent transforms, parameter inputs, and texture references in the graph. Let the TSL compiler build node materials and let each host supply clocks, uniform updates, texture bindings, and frame history.
- Validate a failing candidate in scratch targets while the last good sketch keeps running. Compare the pulse on a confirmed native WebGPU adapter and on forced WebGL 2. Exercise automatic selection separately with WebGPU unavailable. Report the backend after initialization so a silent fallback cannot pass the native WebGPU check. [Renderer options](https://threejs.org/docs/pages/WebGPURenderer.html) · [WebGPU error scopes](https://gpuweb.github.io/gpuweb/#error-scopes)

**Exit gate.** The same sketch passes the feedback oracle on both backends, the no-WebGPU environment starts on WebGL 2, and an invalid shader leaves the last good frame visible. A focused test constructs the 2D graph without importing Three.js or starting a renderer. A fallback-specific blocker here informs the renderer version or design before the wider port starts.

## 3. Port the maintained runtime

- Build the independent 2D graph from the existing JavaScript transform chains and compile it to TSL for Triode. Preserve chain syntax, argument defaults, dynamic inputs, and `src(...).out(oN)` behavior for retained features. Introduce a documented TSL extension API for users who define custom transforms. Route existing raw GLSL sketches to the archived Playground. [Signal graph](../workflows/signal-graph.md) · [Public transform definitions](../../src/index.d.ts#L110)
- Replace the output composers and shader passes with TSL materials and render-target operations. Preserve read and write ordering, one presentation per frame, `render(oN)` and the output grid, target resize and clear behavior, and color and alpha handling. Port the texture sources, JSX materials, effects, and helpers selected in phase 1. [Output implementation](../../src/output.js) · [Candidate frame rendering](../../site/playground-r3f/output-frame.js)
- Keep the existing cue publication semantics as validation becomes asynchronous. Draw candidates into scratch targets, check destination ownership and size immediately before commit, and publish outputs and display selection together. Exercise newer overlapping runs, independent destinations, resize, clear, late media, and shutdown. Keep resource ownership explicit for pending work, render targets, and media. [Cue admission](../../site/playground-r3f/cue-admission.js) · [Scene host](../../site/playground-r3f/scene-host.jsx)
- Publish the initialization contract through the library entry points and types. Verify package import and browser bundle consumption, including external canvases, multiple instances, disposal, and manual ticks where retained. Surface startup or device-loss failures with a recovery action and keep sketch text available. [Public API types](../../src/index.d.ts) · [Build configuration](../../vite.config.js)

**Exit gate.** The maintained presets and agreed public API cases pass on both backends. Editor, parity, and rehearsal runs cover image output, feedback timing, failed cue rollback, media, and lifecycle. Record browser, backend, adapter, and build revision with the evidence. Exercise the automatic selection path on real browsers alongside the forced-backend tests.

## 4. Cut over to TSL on main

- Build and test the exact default-on candidate through the generated site and library entry points. Re-run the relevant source-suite checks with documented API changes accounted for. On a genuine no-WebGPU setup, verify the ordinary startup and Run flow reach WebGL 2 automatically. If neither backend initializes, the editor should keep the sketch recoverable and show the startup error.
- Prepare a tag for the final GLSL source revision and verify the archived JSX Playground from its pinned artifact. Open an old raw GLSL sketch and a shared sketch with parameters, check their rendering and source, and document the route from the current Playground. Use the same artifact as the rollback reference.
- Replace the hand-authored GLSL registry, raw GLSL APIs, WebGL 1 option, legacy composers, and shader build hooks within the migrated scope. Remove the superseded package exports, options, tests, and docs. Keep the release notes explicit about the initialization and custom shader changes. A forced WebGL 2 setting remains useful in tests of the shared TSL pipeline. [Current exports](../../package.json#L10) · [Three.js migration guide](https://github.com/mrdoob/three.js/wiki/Migration-Guide#162--163)

**Exit gate.** The release candidate runs through the TSL runtime on both supported backends, the archived GLSL artifact is runnable, and library, build, and browser evidence belongs to the candidate revision. Publishing the release and archive requires separate authorization.

## Follow-up in VOSC

VOSC already emits standalone desktop GLSL 330 from its pinned Triode compiler. A Dawn-enabled host with the optional glslang and Tint tools translates supported fragments to WGSL. This covers the single-output **Feedback Echo** patch. **Feedback Relay** uses the two-output OpenGL path. [VOSC GLSL and Hydra profile](https://github.com/kasparsj/vosc/blob/b1b3f64386432c786ee1e1c8aac878cbb4daa813/docs/WebGPU-M2b.md#translation-profile)

- Evaluate the shared 2D graph as input to VOSC's existing GLSL 330 emitter. Adapt the input in VOSC and use its existing translator for WGSL. Three.js generates browser GLSL ES and WGSL for its own pipelines. VOSC needs its own entry point, control and texture bindings, UV convention, and feedback timing. [VOSC GLSL emitter](https://github.com/kasparsj/vosc/blob/b1b3f64386432c786ee1e1c8aac878cbb4daa813/desktop/authoring/src/hydra-compiler.ts#L181) · [VOSC WGSL interface](https://github.com/kasparsj/vosc/blob/b1b3f64386432c786ee1e1c8aac878cbb4daa813/docs/WebGPU-M2a.md#shader-interface)
- Run the same **Feedback Echo** source through VOSC's OpenGL and Dawn hosts. At a fixed clock and resolution, compare frame-matched pixels and feedback steps against the current pinned compiler. Verify the trail control, history reset, and retention of the last good frame after a rejected edit. Record the graph, shader artifacts, compiler identities, and actual backends before updating the VOSC pin.
- Consider direct WGSL emission in VOSC if removing the translation toolchain is worthwhile. JSX scene export and general multipass support need their own work on scene data and pass scheduling.

The Triode cutover depends on keeping the graph reusable. Adopting it in VOSC is a separate follow-up.

## First implementation milestone

Start with phases 1 and 2. The first milestone is the existing mixed feedback pulse and one failed live edit on both backends. Use its results to settle the Three.js pin, fallback viability, and shader error handling before porting the transform catalog. Schedule WebGPU-specific features such as compute after the shared rendering pipeline is established.
