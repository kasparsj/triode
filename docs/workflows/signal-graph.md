# Triode 2D signal graph

Import `createSignalFactory` and `transformDefinitions` from `triode/graph` to build Triode chains in Node or a browser. This entry point uses JavaScript only. The rendering host owns textures, clock, frame order and shader emission.

```ts
import { createSignalFactory, transformDefinitions, type SignalGraph } from 'triode/graph';

let graph: SignalGraph<string | null> | undefined;
const o0 = {
  id: 'o0',
  setGraph(candidate: SignalGraph<string | null>) {
    graph = candidate;
  },
};
const { generators: { osc, src } } = createSignalFactory(transformDefinitions, {
  defaultOutput: o0,
  textureReference: slot => slot === o0 ? o0.id : null,
});
osc(8).blend(src(o0), 0.85).out(o0);
```

Each graph has `version: 1`, an ordered `operations` array and an optional final `swizzle`. Each operation has a transform `name`, an effective `type`, and ordered inputs with `name`, `type` and a tagged `value`. Combine and coordinate-combine transforms take the second signal as their first input. Overloaded transforms use the coordinate form at the start of a chain and the color form later in the chain.

| Input kind | Host responsibility |
| --- | --- |
| `constant` | Read `value`. Vector literals use arrays. |
| `signal` | Recursively compile its `graph`. |
| `texture` | Bind its `reference` at draw time. `textureReference` controls the reference type. |
| `dynamic` | Call `evaluate(frame)` at draw time and apply `fallback` when needed. |
| `sequence` | Resolve `values` at the current time and BPM using `settings` and `fallback`. |

`toGraph()` snapshots chain structure and literal arrays. It preserves live functions and texture references. Pass a `textureReference` adapter that returns stable identifiers to store graphs in JSON. A direct output operand such as `blend(o0)` and the texture inside `blend(src(o0))` both use that adapter. Hosts that call external shaders need to supply their own bindings for live functions and easing callbacks.

Apply coordinate operations to the input coordinates of the preceding chain. Apply color operations to the preceding color. Apply combine operations to both signals at the same coordinates. For feedback, resolve a reference to the active destination against its prior frame. The host decides when other outputs have drawn their next frame.
