# Live-Key Migration

This migration applied to imperative 3D scenes from d8a4d2c. Its historical guide is included in the pinned archive under `docs/reference/live-key-migration.html`.

In the JSX Playground, declare stable keys on siblings whose identities matter. Keep the mesh type, key, parent and geometry arguments stable for compatible direct mesh edits. See the [scene graph guide](../concepts/scene-graph.md).
