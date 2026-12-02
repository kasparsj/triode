# Common Creative Recipes

In the [Playground](../playground.md), select a preset and change its sliders. Run the buffer to apply the new values.

| Preset                                                                                                           | Starting point                                                                                                   |
| ---------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| [Textured Box](https://kasparsj.github.io/triode/playground/index.html?example=textured-box-jsx)                 | Sample an oscillator on a rotating mesh with `TriodeMaterial`.                                                   |
| [Points Trail](https://kasparsj.github.io/triode/playground/index.html?example=points-trail-jsx)                 | Render `TriodeGrid` points in `o2` and blend them over decaying `o0` feedback.                                   |
| [Scene Texture Bridge](https://kasparsj.github.io/triode/playground/index.html?example=scene-texture-bridge-jsx) | Render a point texture to `o1` and sample it with a mipmapped material on a sphere in `o2`.                      |
| [Terrain Displacement](https://kasparsj.github.io/triode/playground/index.html?example=terrain-displacement-jsx) | Paint the plane in `o1` and sculpt its height in `o2`. Replace either cue while the scene in `o0` keeps playing. |
| [Repeat Plane](https://kasparsj.github.io/triode/playground/index.html?example=repeat-plane-jsx)                 | Edit the bytes, repeat count, and filter in `o1`, then mix the tile with an oscillator on the plane in `o0`.     |
| [Squares Sky](https://kasparsj.github.io/triode/playground/index.html?example=squares-sky-jsx)                   | Use separate X and Y textures to place 500 squares, then change how fast the field scrolls.                      |
| [Scrolling Dots Storm](https://kasparsj.github.io/triode/playground/index.html?example=dots-storm-scroll-jsx)    | Use a random Y texture and a noise signal on X, then scroll the dot field.                                       |

In Repeat Plane, `flipY: false` keeps the supplied byte order. The first row starts at texture `v = 0`. Switch `filter` from `"nearest"` to `"linear"` to blend neighboring texels. `wrap: "repeat"` tiles beyond the texture bounds.

Squares Sky and Scrolling Dots Storm clamp their coordinate textures at the edges and sample the nearest byte. Terrain Displacement samples both published buffers with linear filtering and clamped edges. It flips the mesh's V coordinate for both buffers so paint and relief line up.

For an embedded signal-only patch, use the non-global runtime.

```js
const triode = await Triode.create({ makeGlobal: false, detectAudio: false });
const H = triode.synth;
H.osc(5).out(H.o0);
H.render(H.o0);
```
