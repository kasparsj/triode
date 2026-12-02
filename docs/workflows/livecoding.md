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

## Rehearse mesh motion

Open Torus Pulse. Its scene block wraps the torus in `<Motion>` and publishes it to `o1`. The next block sends `src(o1)` to `o0`, and the last selects the display. Use Alt+Enter to run the block under the cursor.

- Set Spin to zero to hold the current angle. Raise it to resume from that angle.
- In the scene block, change `Math.sin(t * 2)` to `Math.sin(t * 4)` and run the block. The pulse follows the new expression at the current time. Compatible edits keep accumulated spin and the camera pose.
- In the mix block, change `src(o1).out(o0)` to `src(o1).kaleid(3).out(o0)` and run it while the torus moves.
- In Orbit Cluster, change the amplitude in `rotationX` and run the scene block. The circle of spheres wobbles together while its Y spin continues.

`spinX` and `spinY` are angular rates in radians per second. `rotationX` adds an angle in radians to the accumulated X spin. `scale` is the absolute uniform scale. Each accepts a finite number or a function of elapsed seconds. Motion carries spin into an edited scene when a single top-level Motion wraps one child of the same type and key at the same position in the scene tree. A rejected scene edit leaves the previous cue playing.

## Lifecycle hygiene

- Call `triode.dispose()` when replacing runtime instances.
- In host apps, keep one clear owner of runtime lifecycle.
- Route `onError` to application logging/telemetry.
- Use `triode.freeze()`, `triode.step()`, and `triode.resume()` for deterministic live patching.
- Use `triode.reset({ time, hooks, outputs, sources })` for granular panic/reset flows.
