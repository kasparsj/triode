# Playground Guide

The generated site serves the JSX Playground at `playground/index.html`. Run and Alt+Enter apply the selection or current block. Ctrl+Enter applies the selection or physical line, and Ctrl+Shift+Enter applies the entire buffer. A blank line separates top-level blocks. Use `// @cue` to mark a boundary near incomplete JSX and `// @cue writes=o2,display` to declare destinations that the editor cannot infer.

Typing and changing parameters update the draft and share link. Run captures the current values. A link with inline code opens an unevaluated draft. Select a shipped example to run its complete cue.

Use `.out(oN)` for shader chains, `renderScene(tree, oN, options)` for JSX, `src(oN)` to sample an output, and `render(oN)` to select the displayed output. `TriodeMaterial` accepts a Hydra chain through `signal` or samples a live output with mipmaps through `mipmappedSource={o1}`. Add `lighting="phong"` for lit surfaces. Use `cameraPosition`, `orthographic` and `controls` to set up the view. An orthographic camera can use pixel units with `orthographic: "pixels"` or the window's aspect ratio with `orthographic: "viewport"`. `useFrame` runs scene animation on the shared clock. Compatible edits to a direct, ref-bound intrinsic mesh preserve its pose. Changing the mesh's key, geometry constructor or scene structure can replace it.

Clear Scene clears the selected output. Reset Sketch restores the selected example's source and parameters. Shutdown ends the rendering session, and reloading starts another. A failed cue preserves the last working managed graph. Arbitrary JavaScript effects outside the managed bindings run when evaluated.

Run `npm run build` and `npm run site:build` to build the site locally. The Original sketches links open the archived editor with the saved parameters.

Use `screencap()` to download a PNG. Run `vidRecorder.start()` and `vidRecorder.stop()` in separate cues to download a WebM recording. `s0.initScreen()` requests a display source through the browser picker.

All original 3D preset IDs and gallery URLs resolve to source and runnable demos from d8a4d2c. The JSX presets use the original ID with a `-jsx` suffix. Feedback Kaleid keeps its original ID.

The build verifies `site/archives/legacy-d8a4d2c-site.tar.gz` against SHA-256 `01be8d0bf3b2caa09a9e7f0a4db8588f646a7dead4427cee60537d020f59d164` and extracts it under `legacy-playground/`. To rehearse a rollback locally, extract the same archive into a fresh document root and serve its `playground/` route.
