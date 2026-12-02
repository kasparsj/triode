# Common Creative Recipes

In the [Playground](../playground.md), select a preset and change its sliders. Run the buffer to apply the new values.

| Preset | Starting point |
| --- | --- |
| [Textured Box](https://kasparsj.github.io/triode/playground/index.html?example=textured-box-jsx) | Sample an oscillator on a rotating mesh with `TriodeMaterial`. |
| [Points Trail](https://kasparsj.github.io/triode/playground/index.html?example=points-trail-jsx) | Draw `TriodeGrid` points into `o1` and layer them over fading feedback in `o2`. |
| [Scene Texture Bridge](https://kasparsj.github.io/triode/playground/index.html?example=scene-texture-bridge-jsx) | Render a point texture to `o1` and sample it from a sphere in `o2`. |
| [Terrain Displacement](https://kasparsj.github.io/triode/playground/index.html?example=terrain-displacement-jsx) | Route procedural height data to `o1` and read it from a displaced plane. |
| [Repeat Plane](https://kasparsj.github.io/triode/playground/index.html?example=repeat-plane-jsx) | Use a data texture and mix it with a Hydra oscillator. |

For an embedded signal-only patch, use the non-global runtime.

```js
const triode = await Triode.create({ makeGlobal: false, detectAudio: false });
const H = triode.synth;
H.osc(5).out(H.o0);
H.render(H.o0);
```
