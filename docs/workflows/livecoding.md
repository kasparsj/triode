# Livecoding Workflow

triode supports both quick in-browser sketching and host-application embedding.

## Recommended loop

1. Start in a fast sketch context (global mode or playground).
2. Keep edits to one cue and retain JSX mesh keys across compatible changes.
3. Transition to non-global mode for host integration and multi-instance reliability.

## Runtime modes

- `liveMode: "continuous"`: persistent runtime; best for live editing.
- `liveMode: "restart"`: full reset each eval; best for strict reruns.
- Per-eval override: `triode.eval(code, { mode, reset, hush })`.

### Dynamic Water

In **Dynamic Water Geometry**, click the preview and use WASD or the arrow keys
to move. Drag to turn, and use Tab to leave the preview. Change `i / 5` to
`i / 9` in the first block and press **Alt+Enter** with the caret in that block
to change the wave spacing from the current viewpoint. To keep a slider live in
the wave rule, declare its reader in the same block, for example
`const amount = liveParam("speed", o0)`, and call `amount()` in the rule.

`deformHeight((i, t) => …).out(o0)` writes a height rule to the scene on `o0`.
A mesh in that scene registers its local vertex heights with
`useHeightSurface(meshRef, speed)`. The callback gets the vertex index and
elapsed wave time. Keep it synchronous and side-effect-free, and return a finite
height for every vertex. The cue validates the complete set of heights and
stages a frame before publishing. If a published rule later fails, the scene
tries the previous rule at the current phase. If it also fails, the scene keeps
the last complete heights until that rule can run again or a new rule is published.

The scene block owns the surface, texture and `WalkCamera` input. Running the
scene block alone starts a new surface with the original wave. Running the
display block alone changes the displayed output. The wave block needs a
registered surface on its destination, and a full buffer can set up both at
once.

## Global vs non-global

Hydra-style global sketching:

```js
const triode = await Triode.create({ makeGlobal: true, detectAudio: false });
osc(8, 0.1, 0.8).render();
```

Host-safe embedding:

```js
const triode = await Triode.create({ makeGlobal: false, detectAudio: false });
const H = triode.synth;
H.osc(8).out(H.o0);
H.render(H.o0);
```

## Playground usage

Use the interactive playground for fast recipe edits and sharable links:

- [Playground Guide](../playground.md)
- Published page: `https://kasparsj.github.io/triode/playground/index.html`

## Lifecycle hygiene

- Call `triode.dispose()` when replacing runtime instances.
- In host apps, keep one clear owner of runtime lifecycle.
- Route `onError` to application logging/telemetry.
- Use `triode.freeze()`, `triode.step()`, and `triode.resume()` for deterministic live patching.
- Use `triode.reset({ time, hooks, outputs, sources })` for granular panic/reset flows.
