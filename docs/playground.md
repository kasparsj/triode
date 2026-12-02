# Playground Guide

The generated site serves the JSX Playground at `playground/index.html`. It uses WebGPU when available and falls back to WebGL 2. If initialization or the device fails, the draft and Copy Link stay available. Use Reload renderer to retry with the current draft. Run and Alt+Enter apply the selection or current block. Ctrl+Enter applies the selection or physical line, and Ctrl+Shift+Enter applies the entire buffer. A blank line separates top-level blocks. Use `// @cue` to mark a boundary near incomplete JSX and `// @cue writes=o2,display` to declare destinations that the editor cannot infer.

Typing and changing parameters update the draft and share link. Code and setup values such as `params.grid` take effect when the cue that reads them runs. The parameter status names values that are waiting for Run. To read a live value, declare `const spin = liveParam("spin", o2)` in the cue for `o2`. Call `spin()` from a frame callback or pass `spin` as a dynamic signal input. The reader follows its published cue. Changing the slider updates its live readers immediately. If another output uses the same value during setup, run that output’s cue to apply the change there. A link with inline code opens an unevaluated draft. Select a shipped example to run its complete cue. When switching away from an edited sketch, confirm the switch or keep editing. Use Back to return to the previous draft. Opening a sketch from Examples keeps the original editor tab available.

The editor colors JavaScript and JSX. Use Fullscreen to put source code over the live stage. The Examples viewer shows the preset source and the Playground keeps the editor and Run available. On narrow screens, use Code to edit and Preview to view the stage and parameters. Switching panels or entering and exiting fullscreen keeps the same draft and rendering session.

Use `.out(oN)` for shader chains, `renderScene(tree, oN, options)` for JSX, `src(oN)` to sample an output, and `render(oN)` to select the displayed output. `TriodeMaterial` accepts a Hydra chain through `signal` or samples a live output with mipmaps through `mipmappedSource={o1}`. Add `lighting="phong"` for lit surfaces. `TriodeGrid` accepts a signal or a TSL callback that returns RGBA from normalized grid coordinates as its `colorSignal`. Point grids accept a number or TSL node through `sizeScale` to scale the dots. `DisplacedMaterial` samples height through `source` and optional color through `colorSource`. Turn on `flatShading` to light the faces of the displaced surface.

Use `draw("loop", 5, { position, color }).out(o1)` for a closed path or `draw("dots", [50, 50], { position, size, color }).out(o1)` for a point field. Send the drawing through `trail(o1, { fade: 0.05 }).out(o2)` to retain fading marks between frames. See the [Polygon Rings rehearsal](workflows/livecoding.md#rehearse-polygon-rings).

Use `cameraPosition`, `orthographic` and `controls` to set up the view. Set `fov` for a perspective camera, `cameraZoom` for initial framing, and `near` and `far` for the clipping planes. An orthographic camera can use pixel units with `orthographic: "pixels"`, the window's aspect ratio with `orthographic: "viewport"`, or square texture coordinates with `orthographic: "texture"`. Use `autoRotate: true` with `controls: true` for an orbit, `shadows: true` for scenes with shadow-casting lights and meshes, or `staticScene: true` for a fixed-camera scene that serves as a texture. `useFrame` runs scene animation on the shared clock. Compatible edits to a direct, ref-bound intrinsic mesh preserve its pose. Changing the mesh's key, geometry constructor or scene structure can replace it.

Clear Scene clears the selected output. Reset Sketch immediately restores the selected example's source and parameters. Use Back to recover a draft from before the reset. Shutdown ends the rendering session, and reloading starts another. A failed cue preserves the last working managed graph. Fix the draft and run the affected cue again. Arbitrary JavaScript effects outside the managed bindings run when evaluated.

Run `npm run build` and `npm run site:build` to build the site locally. With the local archive configured, Open GLSL archive transfers the current source and parameters to the final GLSL JSX Playground. The Original sketches links open the earlier imperative archive.

Use `screencap()` to download a PNG. Run `vidRecorder.start()` and `vidRecorder.stop()` in separate cues to download a WebM recording. `s0.initScreen()` requests a display source through the browser picker.

All original 3D preset IDs and gallery URLs resolve to source and runnable demos from d8a4d2c. The JSX ports of those presets use the original ID with a `-jsx` suffix. Feedback Kaleid keeps its original ID.

The build verifies `site/archives/legacy-d8a4d2c-site.tar.gz` against SHA-256 `01be8d0bf3b2caa09a9e7f0a4db8588f646a7dead4427cee60537d020f59d164` and extracts it under `legacy-playground/`. To rehearse a rollback locally, extract the same archive into a fresh document root and serve its `playground/` route.

## Three.js r157 ports

Open the ports from the Examples gallery or choose them in the Playground. Each gallery entry links to its r157 reference. Live controls take effect while the preset runs. Run the containing cue for path, geometry or other pending setup changes. In Dynamic Water Geometry, click the preview, move with WASD or the arrow keys, and drag to turn. In Spline Extrusion, choose the closed Granny Knot or the open Pipe, set the tube segments and sides, and use Ride camera to follow the path. Run the tube cue to publish these selections. The ride loops on the knot and stops at the end of the pipe.

Dynamic Instancing and Dynamic Water Geometry load their geometry and texture from the pinned upstream revision. An internet connection is required to load those two examples. The adapted example code retains the Three.js r157 MIT notice.

## Locally pinned GLSL Playground

The GLSL archive uses revision `9c9603c79159d315a487dbcfda5f6b5a09d194e4` and the local tag `glsl-final-9c9603c`. Prepare it separately from your TSL checkout.

```bash
git worktree add --detach ../triode-glsl 9c9603c79159d315a487dbcfda5f6b5a09d194e4
(cd ../triode-glsl && npm ci && npm run build && npm run site:build)
TRIODE_GLSL_ARCHIVE_DIR="$(cd ../triode-glsl/site-dist && pwd)" npm run site:build
```

The site builder verifies the saved JSX page, its JavaScript and CSS, and the library bundle before copying them to `glsl-playground/`. Open the current Playground and follow **Open GLSL archive** with your draft and parameters. To rehearse rollback, serve the verified GLSL site directory directly and open its `playground/` route. See the [custom TSL transform guide](./workflows/tsl-transforms.md) for new sketches.
