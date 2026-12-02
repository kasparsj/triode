# React Three Fiber roadmap for Triode main

Archived after the implementation merged in [Triode PR #1](https://github.com/kasparsj/triode/pull/1).

Status is proposed and awaiting a decision on the scene API boundary. The target is Triode `main` at `d8a4d2c`. The sibling Hydra editor's local `react` changes are the prototype reference.

## Recommendation

Keep the Triode signal and output language. An artist should still be able to use `osc()`, `noise()`, modulation, `src(o0)` feedback, and a 2D `.out()` patch. Use JSX as the sole 3D authoring syntax in the new Playground. Retire `stage()`, `scene()`, and imperative mesh/group construction from that surface when the replacement is ready. Confirm the cutoff for these exported JavaScript APIs as part of the same compatibility decision. [Public scene API](https://github.com/kasparsj/triode/blob/d8a4d2c/src/index.d.ts#L384) · [Rendering pipeline](https://github.com/kasparsj/triode/blob/d8a4d2c/docs/concepts/rendering-pipeline.md)

Existing sketches are user data. Preserve their source and share parameters. Provide a manual way to run old 3D projects against an immutable pre-R3F artifact and show representative before-and-after ports. The current versioned-site build copies the current output to every version directory, so a previous-version label cannot establish an archive. Verify the artifact's revision and run an old sketch against it before relying on it. The release and public hosting of that artifact need separate authorization. [Playground share format](https://github.com/kasparsj/triode/blob/d8a4d2c/site/playground/playground.js#L184) · [Versioned site build](https://github.com/kasparsj/triode/blob/d8a4d2c/scripts/site/build-versioned-site.mjs#L63)

If a named collection of active sketches or an embedding consumer needs compatibility, decide its exact scope and exit point before implementation. The proposed default has one supported 3D authoring path and no automatic fallback or long-lived mode selector.

## Baseline and boundaries

- The audited R3F prototype retains a React root and updates the returned tree. Chrome showed the same plain mesh surviving a color and rate edit. A sibling component containing `useFrame` could be replaced while the mesh kept its angle. Local component types were recreated on eval, and a slower old run could overwrite a newer scene. The probe needed an archived Hydra Three bundle to satisfy the prototype's broken asset path. [Hydra react branch](https://github.com/kasparsj/hydra/tree/react) · [React state and identity](https://react.dev/learn/preserving-and-resetting-state)
- Triode owns its renderer, loop and output composers today. Its GLSL generation is already factored into a tracked module, while shader construction and texture inputs still use Triode-specific context. The bridge should use one Three.js instance, one renderer and one frame scheduler. R3F owns the 3D scene and the shared host coordinates Triode passes and uniforms. Confirm render order and output ownership in the spike. [Runtime loop](https://github.com/kasparsj/triode/blob/d8a4d2c/src/triode-synth.js#L374) · [Renderer and uniforms](https://github.com/kasparsj/triode/blob/d8a4d2c/src/triode-synth.js#L838) · [Shader generation](https://github.com/kasparsj/triode/blob/d8a4d2c/src/glsl-source.js#L29) · [R3F frame-loop integration](https://r3f.docs.pmnd.rs/api/hooks#taking-over-the-render-loop)
- Treat preserving scene composition, signal/output behavior, and access to old sketch source as separate acceptance questions. R3F does not guarantee continuity when a type, parent, key or constructor argument changes. The plan preserves state for compatible edits and documents deliberate resets. [R3F constructor arguments](https://r3f.docs.pmnd.rs/api/objects#constructor-arguments) · [React state and identity](https://react.dev/learn/preserving-and-resetting-state)

## One workflow for 2D and 3D

Use one editor and Hydra's shared outputs, `o0` through `o3`. A plain JavaScript shader chain can write to an output with `.out(oN)`. A JSX scene can write to the same kind of output, and `src(oN)` samples its live texture. `render(oN)` selects what is presented. Changing that selection leaves the other outputs running. Writing a different producer to an output replaces what runs there, while compatible edits to a JSX producer reconcile its existing scene.

The sketch below is the proposed integration test. Run each section as a separate block. `renderScene`, `TriodeMaterial`, and the scene options illustrate the authoring contract for the new integration.

```jsx
// @illustrative — Proposed R3F integration
// A — 2D pattern
osc(12, 0.1).modulate(noise(3), 0.15).out(o1);

// B — Rotating cube with a transparent background
const cube = React.createRef();
function Spin() {
  useFrame((_, dt) => {
    if (cube.current) cube.current.rotation.y += 0.8 * dt;
  });
  return null;
}
renderScene(
  <>
    <mesh ref={cube}>
      <boxGeometry />
      <TriodeMaterial signal={src(o1)} />
    </mesh>
    <Spin />
  </>,
  o2,
  { clearAlpha: 0, controls: true },
);

// C — Composite the cube over the 2D pattern
src(o1).layer(src(o2)).out(o0);
render(o0);
```

### Rules for running edits

- **Take cues explicitly.** Keep Hydra's line, block, and full-buffer Run gestures. A block run from inside a JSX tag includes its enclosing scene statement and the local declarations in that block. A valid 2D selection can run while an unrelated JSX block is unfinished. Typing in the buffer prepares a cue. Run applies it. The current Playground schedules a whole-buffer run after typing. [Playground input behavior](https://github.com/kasparsj/triode/blob/d8a4d2c/site/playground/playground.js#L487) · [Hydra editor shortcuts](https://github.com/hydra-synth/hydra/blob/main/README.md#getting-started)
- **Resolve overlapping runs by destination.** A newer attempt targeting `o2` supersedes an older pending `o2` run even if the newer attempt fails. Independent work on `o1` can still commit. Define how supported async blocks establish their output and display destinations before they can suspend or fail. When one run writes several outputs or changes both output and display routing, validate the managed changes together and apply them as one cue. Report errors at the edited source. [Current pass replacement](https://github.com/kasparsj/triode/blob/d8a4d2c/src/output.js#L135)
- **Preserve feedback timing.** Triode currently ticks outputs in index order and samples their read textures at draw time. For this patch, `o2` can sample the current `o1`, while `o0` samples the prior `o2` and its own prior image when feedback is enabled. Record a one-frame color pulse on the current 2D baseline and verify the frame sequence through the mixed route. Use frame-by-frame values as evidence. [Output tick order](https://github.com/kasparsj/triode/blob/d8a4d2c/src/triode-synth.js#L1034) · [Texture sampling](https://github.com/kasparsj/triode/blob/d8a4d2c/src/three/TriodeUniform.js#L55)

### Mixed rehearsal before cutover

1. Run A, B, and C. Verify the 2D background outside the cube and the live pattern on the cube. Orbit the camera to a distinct pose and record the mesh identity and rotation.
2. Cut to the flat pattern with `render(o1)`. Edit and run A on cue, then return with `render(o0)`. Verify that the texture updated, the same mesh and camera pose survived, and rotation advanced while the cube was offscreen.
3. Add trails by rerunning C with `src(o1).layer(src(o2)).blend(src(o0), 0.15).out(o0)`. Verify that the composite changes while the cube keeps moving and its camera retains its pose.
4. Break B and run it, then take a valid edit to A. Verify that the editor reports the error, the last good cube keeps rotating, and the new 2D pattern reaches both the background and the cube. Race two B runs and verify that the older one cannot take over.

Use a live texture from `src(o1)` in this gate. A procedural shader attached directly to a mesh proves the first material integration milestone. The mixed rehearsal also proves that output textures can feed a 3D material and return to a 2D composite. [Rendering pipeline](https://github.com/kasparsj/triode/blob/d8a4d2c/docs/concepts/rendering-pipeline.md)

## 2D regression gate

Use a fresh build of Triode `d8a4d2c` as the 2D behavior baseline. Keep plain JavaScript sketches runnable in the same editor. At cutover, evaluate unchanged shader-only fixtures by line, block, and whole buffer, verify their results against the baseline, and exercise the supported generator and transform chains, output selection, multi-output feedback, timing, audio, camera and other media sources, custom functions, capture, and old share links. Verify that a line or block update leaves unrelated outputs, history, and clock running.

Record known upstream differences separately so the migration preserves the behavior of existing Triode sketches. For example, Triode's `rotate()` uses degrees and upstream Hydra's uses radians. Hydra's editing gestures are an explicit workflow target alongside the Triode rendering baseline. [Triode rotation](https://github.com/kasparsj/triode/blob/d8a4d2c/src/glsl/single-pass-transforms.js#L32) · [Hydra reference examples](https://github.com/hydra-synth/hydra/blob/main/README.md#basic-functions)

## Milestones and exit checks

| Milestone                                            | Scope                                                                                                                                                                                                                                                                                                                                                                                                                  | Exit evidence                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ---------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0. Agree the migration boundary                      | Inventory the Playground, checked-in examples, public API callers, saved or shared sketches, and expected capabilities. Capture the legacy baseline on a fresh build. Confirm the exported scene API cutoff, the state and effects required at launch, and the offline build requirements.                                                                                                                             | Each shipped example and known caller has a port, a retained signal contract, or an explicitly approved retirement. Old links with inline code and example-only links both have an identified source-recovery path. Baseline browser checks are runnable.                                                                                                                                                                                                 |
| 1. Prove the integration                             | Reproduce the paired cube on Triode from a clean checkout, using locked dependencies and one Three.js instance. Build one long-lived R3F root and connect a single-pass Triode material to its clock and resolution. Keep this milestone on an integration branch. [Playground eval](https://github.com/kasparsj/triode/blob/d8a4d2c/site/playground/playground.js#L390) · [Package dependencies](https://github.com/kasparsj/triode/blob/d8a4d2c/package.json#L92)                                        | In a real browser, one canvas renders the cube. Editing the signal visibly changes the material while the same mesh, camera and rotation phase persist. A fresh install builds without a sibling checkout or CDN globals.                                                                                                                                                                                                                                 |
| 2. Make live evaluation safe                         | Apply the explicit Run and destination-scoped commit rules above. Define the supported failure boundary for compile, eval, shader and render errors. Keep the clock and active scene running during candidate work. Establish resource ownership on success, failure, replacement and teardown. [Current eval lifecycle](https://github.com/kasparsj/triode/blob/d8a4d2c/src/triode-synth.js#L385)                                                               | The editor reports a syntax error and a thrown runtime error while the previous scene keeps moving. An invalid shader leaves the last good material active. A newer failed attempt rejects an older run for the same output while independent outputs still update. Recovery and repeated edits show no duplicate loops or growth in live resources beyond reuse and caching. Arbitrary JavaScript side effects remain outside the transaction guarantee. |
| 3. Port the capabilities needed for cutover          | Keep chain syntax and route 2D output, scene materials, feedback textures and post effects through the shared renderer. Port the agreed 3D examples with camera controls, motion, instancing, points and lines as applicable. Set acceptance for other surfaces from the inventory, including sources, capture and overlays. [Render outputs](https://github.com/kasparsj/triode/blob/d8a4d2c/src/output.js#L38) · [Examples](https://github.com/kasparsj/triode/blob/d8a4d2c/site/playground/examples.js) | Compare the agreed source examples against the new build at fixed time and inputs where meaningful. Exercise resizing, live feedback, camera interaction, reset, disposal and multi-instance use where supported. Pass the 2D regression gate and the shared-texture and frame-order checks for the mixed sketch through the editor.                                                                                                                      |
| 4. Switch the default and retire the superseded path | Ship the JSX authoring flow, port the starter examples and docs, and remove the agreed imperative 3D entry points and obsolete reconciliation code within scope. Keep share payloads reversible. Prepare release notes, an immutable old build and a rollback procedure. [Share URL writer](https://github.com/kasparsj/triode/blob/d8a4d2c/site/playground/playground.js#L238) · [Release procedure](https://github.com/kasparsj/triode/blob/d8a4d2c/docs/release.md)                                             | A preview built from the candidate opens directly into the new scene workflow. Old source round-trips without rewriting or deletion, and the old artifact runs its original examples. Pass the 2D regression gate and the mixed rehearsal before changing the default. Include the 90-second rehearsal with failed-edit recovery in the release evidence. local rehearsal notes in `livecoding-scene-ideas.md`                                     |

## Verification and review

Use fresh Chromium and Firefox runs from a clean build. For live edits, capture output behavior, object identity, camera pose and frame or clock progression. For feedback and resource ownership, exercise a warm scene across repeated edits, resize, reset and teardown. Use the existing tests, type checks, build and docs gates as supporting evidence. Preserve known baseline failures separately from regressions. The browser smoke scripts already cover lifecycle and multi-instance use, and the new workflow needs its own editor-path and shader-failure checks. [Package scripts](https://github.com/kasparsj/triode/blob/d8a4d2c/package.json#L29) · [3D browser smoke](https://github.com/kasparsj/triode/blob/d8a4d2c/scripts/smoke/browser-non-global-smoke.mjs#L1194)

After the scope decision, turn the milestone checks into independently reviewable acceptance assertions before implementation task planning. The initial milestone is one running cube with a Triode material, an observable edit, and a reproducible build. Named blocks, performance controls and crossfades can be considered after the default flow is proven.
