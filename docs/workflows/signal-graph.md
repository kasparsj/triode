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

## Emit a shader function in Node

Import `emitSignalFunction` from `triode/tsl` to compile a `SignalGraph` to GLSL or WGSL without creating a renderer. Pass `language`, a `layout` with the function name, return type and ordered inputs, and a `bindings` callback. Use unique input names that are valid identifiers in the target language. Layout types use TSL names such as `float`, `vec2` and `vec4` in both languages.

```ts
import type { SignalGraph } from 'triode/graph';
import { emitSignalFunction } from 'triode/tsl';

export function emitOscillator(graph: SignalGraph) {
  return emitSignalFunction(graph, {
    language: 'wgsl',
    layout: {
      name: 'shade',
      type: 'vec4',
      inputs: [
        { name: 'uv', type: 'vec2' },
        { name: 'clock', type: 'float' },
        { name: 'size', type: 'vec2' },
      ],
    },
    bindings: ({ uv, clock, size }) => ({
      coordinates: uv,
      frame: { time: clock, resolution: size },
    }),
  });
}
```

The callback receives named TSL parameter nodes. Use `sampleReference` to bind a graph's texture references to functions that take coordinates and return RGBA TSL nodes. Set `previousOutput` to a non-null reference when `prev()` occurs in a nested graph. A top-level `prev()` passes `undefined` to the sampler if the reference is omitted. Use `resolveConstant` to bind a host-defined value, such as a named control, to a TSL node. Return `undefined` to keep ordinary literal handling. The optional `registry` replaces the built-in registry for hosts that supply custom TSL transforms or sampling behavior.

The return value contains the function, its helper code and any custom struct declarations. Use struct and member names that are valid identifiers in the target language. The emitter rejects struct names that Three maps to backend types, such as `color`. Members can use TSL scalar, vector and matrix types or other TSL structs declared by the function. Omitted matrix values default to zero. The emitter writes one declaration for identical TSL definitions of the same name and rejects conflicting definitions. It also rejects generated declarations with zero members or atomic fields.

A single unconditional top-level declaration in a native helper supplies that type's layout and stays in its original order. WGSL aliases can supply native type names. GLSL can use unconditional identifier macros as struct names. The emitter checks literal declarations and brace scopes before general preprocessor expansion, and rejects unresolved type names and unequal branch scopes. The host must keep its native layout consistent with the TSL definition and validate its native function bodies. In GLSL, the emitter checks declaration order for a registered native struct in module declarations and generated helpers, including conditional arms and unnamed prototype parameters. Literal and locally resolved `0` and `1` guards determine which arms to check. A function-like macro leaves bare type names intact, and emission rejects it where it would replace a generated struct constructor. Generated TSL declarations follow module directives and GLSL precision statements. Emission rejects early native uses of a generated type, later macro changes affecting a generated declaration, and generated members that depend on a type supplied by a later native helper.

The host supplies shader entry points, fragment outputs, resource declarations and bindings. Headless compilation rejects dynamic inputs, sequences, output structs, fragment-depth access, renderer inputs such as `pointUV`, and compute-only nodes such as `workgroupId` and `workgroupBarrier()`. Validate untrusted graph data before passing it to the emitter.
