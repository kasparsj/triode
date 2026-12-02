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

## Rehearse Polygon Rings

Open [Polygon Rings](https://kasparsj.github.io/triode/playground/index.html?example=polygon-rings-jsx). Use Alt+Enter to run the block under the cursor. A blank line separates each cue.

1. In the drawing block, change the count in `draw("loop", 3, …)` to `5` and run it. The same path now draws a pentagon.
2. Set the count to `100` and `harmonic` to `0.12`. Run again to see the seventh harmonic reshape the ring. Change `"loop"` to `"dots"` and run once more. Dots also accept a rectangular field such as `[50, 50]`.
3. Add the mix and display as separate blocks. Run each to see the dots over noise.

```js
noise(3).mult(0.25).add(src(o1)).out(o0);

render(o0);
```

4. Add and run the trail block below. Change the mix input from `src(o1)` to `src(o2)` and run the mix block.
5. Change the harmonic and run the drawing block. The old positions fade behind the new dots. Change the fade to `0.005`, run the trail block, and move the drawing again for a longer trace.

```js
trail(o1, { fade: 0.05 }).out(o2);
```

Use different outputs for the source drawing and trail history. A fade of `0` keeps previous marks and `1` clears them each frame. A callback such as `() => 0.02` can set fade live. Its first samples must be finite numbers from `0` to `1` for the cue to publish. If the callback later fails, the trail keeps using its last valid fade and reports the error.
