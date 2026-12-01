# Hydra User Translation Layer

Use this map when translating familiar Hydra workflows into triode.

## Common equivalences

| In Hydra                    | In triode                            | Notes                                                 |
| --------------------------- | ------------------------------------ | ----------------------------------------------------- |
| `osc(...).render()`         | `osc(...).render()`                  | Still valid for signal-only output.                   |
| `src(o0)` feedback flow     | `src(o0)` and `.tex()` | triode can sample an output in a JSX material.      |
| Final image chain           | Chain or scene pipeline              | Chain can become final output or a 3D material input. |
| Mostly UV-space composition | UV-space + scene graph space         | Scene APIs handle geometry, camera, lights, world.    |
| Global helper usage         | Global or non-global                 | `makeGlobal: false` recommended for apps.             |

## Typical migration examples

Hydra-style 2D chain:

```js
osc(10, 0.1, 0.7).modulate(noise(2), 0.2).render(o0);
```

For a JSX material bridge, see the [first patch](../getting-started/first-patch.md).

Hydra-style global workflow in triode:

```js
const triode = await Triode.create({ makeGlobal: true });
osc().render();
```

triode host-safe workflow:

```js
const triode = await Triode.create({ makeGlobal: false });
const H = triode.synth;
H.osc().render();
```

## Not the same

- triode runtime internals are Three.js-based, not regl-based.
- 3D API additions are first-class, not lightweight wrappers.
- Some defaults differ when `legacy` mode is off (`makeGlobal`, `liveMode`).
