# Quickstart

Draw a Hydra signal, then use it in a 3D scene.

## 1. Create a runtime

```js
const triode = await Triode.create({
  detectAudio: false,
  makeGlobal: true,
});
```

## 2. Draw a Hydra signal

```js
osc(8, 0.1, 0.8).rotateDeg(45).out(o0);
render(o0);
```

## Try a 3D sketch

Open Textured Box to see the shader on a rotating mesh and change its parameters.

[Open in Playground](https://triode.live/playground/index.html?example=textured-box-jsx)

Read the [Playground guide](https://triode.live/docs/playground.html) for cue shortcuts and how to share a sketch.

## Next

- [First Patch](./first-patch.md)
- [Core Concepts](../concepts/index.md)
- [Common Recipes](../recipes/common-recipes.md)
