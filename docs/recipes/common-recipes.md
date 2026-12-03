# Common Creative Recipes

In the [Playground](../playground.md), select a preset and change its sliders. Some controls take effect while the cue plays. The editor marks changes that need Run.

| Preset                                                                                                           | Starting point                                                                                                                         |
| ---------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| [Textured Box](https://kasparsj.github.io/triode/playground/index.html?example=textured-box-jsx)                 | Adjust Frequency, Spin X or Spin Y while the cube keeps rotating. Run the scene cue after editing the oscillator code.                 |
| [Points Trail](https://kasparsj.github.io/triode/playground/index.html?example=points-trail-jsx)                 | Run the point field after changing Grid. Raise Trail to keep longer traces while the field keeps playing. |
| [Points Waves](https://kasparsj.github.io/triode/playground/index.html?example=points-waves-jsx)                 | Set Wave speed to zero to pause. Edit a sine coefficient and run the scene cue from the same phase and view. Running after a Grid side change starts the new grid at zero phase. |
| [Torus Pulse](https://kasparsj.github.io/triode/playground/index.html?example=torus-pulse-jsx)                   | Change the spin and pulse as the torus moves. Run after changing its geometry.                                                         |
| [Scene Texture Bridge](https://kasparsj.github.io/triode/playground/index.html?example=scene-texture-bridge-jsx) | Render a point texture to `o1` and sample it with a mipmapped material on a sphere in `o2`.                                            |
| [Terrain Displacement](https://kasparsj.github.io/triode/playground/index.html?example=terrain-displacement-jsx) | Paint the plane in `o1` and sculpt its height in `o2`. Replace either cue while the scene in `o0` keeps playing.                       |
| [Repeat Plane](https://kasparsj.github.io/triode/playground/index.html?example=repeat-plane-jsx)                 | Edit the bytes, repeat count, and filter in `o1`, then mix the tile with an oscillator on the plane in `o0`.                           |
| [Squares Sky](https://kasparsj.github.io/triode/playground/index.html?example=squares-sky-jsx)                   | Use separate X and Y textures to place 500 squares, then change how fast the field scrolls.                                            |
| [Scrolling Dots Storm](https://kasparsj.github.io/triode/playground/index.html?example=dots-storm-scroll-jsx)    | Use a random Y texture and a noise signal on X, then scroll the dot field.                                                             |
| [Stack and Circle](https://kasparsj.github.io/triode/playground/index.html?example=stack-circle-jsx)             | Enlarge the stacked box, then change `Stack` to `Circle` and set a radius. Run the scene cue after each edit.                          |
| [Bounded Noise](https://kasparsj.github.io/triode/playground/index.html?example=bounded-noise-jsx)               | Change the bounds or time offsets to move 500 colored boxes through noise.                                                             |
| [Instanced Columns](https://kasparsj.github.io/triode/playground/index.html?example=instanced-columns-jsx)       | Set Height rule to City and run the scene cue. Edit the height rule to change which towers rise.                                       |
| [Dynamic Instancing](https://kasparsj.github.io/triode/playground/index.html?example=dynamic-instancing-jsx)     | Adjust Rotation Speed while the same Suzanne geometry plays. Run the scene cue after changing Visible instances.                       |
| [Afterimage](https://kasparsj.github.io/triode/playground/index.html?example=afterimage-jsx)                     | Change Damping while the trail plays. Edit the four channel thresholds in the decay cue.                                               |
| [Render to Texture](https://kasparsj.github.io/triode/playground/index.html?example=render-to-texture-jsx)       | Change the smaller torus's relative phase in `o1`. The backdrop and spheres in `o2` keep using the live source.                        |
| [Geometry Colors](https://kasparsj.github.io/triode/playground/index.html?example=geometry-colors-jsx)           | Edit one height-to-color ramp and run the scene cue.                                                                                   |
| [Morph Targets](https://kasparsj.github.io/triode/playground/index.html?example=morph-targets-jsx)               | Blend Spherify and Twist independently on the same mesh. Set both to zero to return to the box.                                        |
| [Dashed Lines](https://kasparsj.github.io/triode/playground/index.html?example=dashed-lines-jsx)                 | Change the second value in `curveDash` or `boxDash` to edit the gap, then run the scene cue.                                           |
| [Spline Extrusion](https://kasparsj.github.io/triode/playground/index.html?example=spline-extrusion-jsx)         | Choose the open pipe or closed knot and run after changing the path, tube sides, or camera mode. Toggle Look ahead as you ride.        |
| [Dynamic Water](https://kasparsj.github.io/triode/playground/index.html?example=dynamic-water-geometry-jsx)      | Click the preview, move with WASD or the arrows, and drag to turn. Edit `wave` and run the scene cue from the new view.                |
| [Draw Range](https://kasparsj.github.io/triode/playground/index.html?example=draw-range-jsx)                     | Change Link distance and the connection limit while the particles move. Set Link distance to zero to clear the links.                  |

In Repeat Plane, `flipY: false` keeps the supplied byte order. The first row starts at texture `v = 0`. Switch `filter` from `"nearest"` to `"linear"` to blend neighboring texels. `wrap: "repeat"` tiles beyond the texture bounds.

Squares Sky and Scrolling Dots Storm clamp their coordinate textures at the edges and sample the nearest byte. Terrain Displacement samples both published buffers with linear filtering and clamped edges. It flips the mesh's V coordinate for both buffers so paint and relief line up.

Terrain Displacement starts with the painted band. Select Original dots and run the color cue to use the 500 × 500 source pattern. The default height cue uses `staticTexture: true` so Terrain can cache its shadow. Publish a time-varying height cue with `.out(o2)` to update the shadow as it plays. Instanced Columns starts with Shaded landscape. Select City and run the scene cue to work on the original two-noise rule.

For an embedded signal-only patch, use the non-global runtime.

```js
const triode = await Triode.create({ makeGlobal: false, detectAudio: false });
const H = triode.synth;
H.osc(5).out(H.o0);
H.render(H.o0);
```

## Audition the Line Loop Thread position signal

1. Open [Line Loop Thread](https://kasparsj.github.io/triode/playground/index.html?example=line-loop-thread-jsx) and let the trail build up.
2. Change only the final line from `render(o2);` to `render(o1);`. With the caret on that line, press **Alt+Enter** to view the position signal.
3. Change the line back to `render(o2);` and press **Alt+Enter** again. The loop kept drawing in `o0` and the trail continued to accumulate and fade in `o2` while you viewed `o1`. Switch back promptly to see earlier strokes fade alongside new ones.

## Layer the Textured Box over yellow noise

Replace the Textured Box cue with this version and run the full buffer. Frequency and both spin controls target the transparent scene in `o1`. The Hydra cue layers that scene over yellow noise in `o0`.

```jsx
const box = React.createRef();
const spinX = liveParam("spinX", o1);
const spinY = liveParam("spinY", o1);
renderScene(
  <>
    <mesh ref={box}>
      <boxGeometry />
      <TriodeMaterial signal={osc(liveParam("frequency", o1), params.sync, params.offset)
        .rotateDeg(noise(params.noiseScale).mult(45))} />
    </mesh>
    <Spin target={box} x={() => spinX() * 60} y={() => spinY() * 60} />
  </>,
  o1,
  { cameraPosition: [2, 2, 3], clearAlpha: 0, controls: true },
);

solid(1, 1, 0).mult(noise()).layer(src(o1)).out(o0);
render(o0);
```
