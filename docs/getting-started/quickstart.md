# Quickstart

This is the shortest path to a visible 3D triode sketch.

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

To animate 3D objects and sample a Hydra signal on their surface, open the [Playground guide](../playground.md) and try Textured Box.

## Next

- [First Patch](./first-patch.md)
- [Core Concepts](../concepts/index.md)
- [Common Recipes](../recipes/common-recipes.md)
