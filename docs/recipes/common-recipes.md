# Common Creative Recipes

In the [Playground](../playground.md), select a preset and change its sliders. Run the buffer to apply the new values.

| Preset | Starting point |
| --- | --- |
| Textured Box | Sample an oscillator on a rotating mesh with `TriodeMaterial`. |
| Points Trail | Render `TriodeGrid` points in `o2` and blend them over decaying `o0` feedback. |
| Scene Texture Bridge | Render a point texture to `o1` and sample it from a sphere in `o2`. |
| Terrain Displacement | Route procedural height data to `o1` and read it from a displaced plane. |
| Repeat Plane | Use a data texture and mix it with a Hydra oscillator. |

For an embedded signal-only patch, use the non-global runtime.

```js
const triode = new Triode({ makeGlobal: false, detectAudio: false });
const H = triode.synth;
H.osc(5).out(H.o0);
H.render(H.o0);
```
