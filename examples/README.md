## Examples

These original imperative sketches run through the pinned d8a4d2c archive in the generated site. The JSX Playground contains the maintained scene presets.

### General
- `box.js` - [Run](https://kasparsj.github.io/triode/examples/box.html)
- `box-tex.js` - [Run](https://kasparsj.github.io/triode/examples/box-tex.html)
- `box-instanced-grid.js` - [Run](https://kasparsj.github.io/triode/examples/box-instanced-grid.html)
- `tex-map.js` - [Run](https://kasparsj.github.io/triode/examples/tex-map.html)
- `cmp-noise.js` - [Run](https://kasparsj.github.io/triode/examples/cmp-noise.html)
- `cmp-stack.js` - [Run](https://kasparsj.github.io/triode/examples/cmp-stack.html)

### Line loop
- `lineloop/lineloop.js` - [Run](https://kasparsj.github.io/triode/examples/lineloop/lineloop.html)
- `lineloop/sphere.js` - [Run](https://kasparsj.github.io/triode/examples/lineloop/sphere.html)
- `lineloop/thread.js` - [Run](https://kasparsj.github.io/triode/examples/lineloop/thread.html)

### Lines
- `lines/lines.js` - [Run](https://kasparsj.github.io/triode/examples/lines/lines.html)
- `lines/noise.js` - [Run](https://kasparsj.github.io/triode/examples/lines/noise.html)

### Line strip
- `linestrip/thread.js` - [Run](https://kasparsj.github.io/triode/examples/linestrip/thread.html)

### Points
- `points/dots.js` - [Run](https://kasparsj.github.io/triode/examples/points/dots.html)
- `points/grid.js` - [Run](https://kasparsj.github.io/triode/examples/points/grid.html)
- `points/noise.js` - [Run](https://kasparsj.github.io/triode/examples/points/noise.html)
- `points/noise-flow.js` - [Run](https://kasparsj.github.io/triode/examples/points/noise-flow.html)
- `points/squares.js` - [Run](https://kasparsj.github.io/triode/examples/points/squares.html)

## Running examples locally

```bash
npm ci
npm run build
npm run site:build
python3 -m http.server 8000 --bind 127.0.0.1 --directory site-dist
```

Open `http://127.0.0.1:8000/examples/` and pick a sketch. The generated gallery opens the sketch in the pinned archive under `/legacy-playground/examples/`. For maintained JSX presets, open `http://127.0.0.1:8000/playground/`.
