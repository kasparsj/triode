## Examples

These original imperative sketches run through the pinned d8a4d2c archive in the generated site. The JSX Playground contains the maintained scene presets.

### General
- `box.js` - [Run](https://triode.live/examples/box.html)
- `box-tex.js` - [Run](https://triode.live/examples/box-tex.html)
- `box-instanced-grid.js` - [Run](https://triode.live/examples/box-instanced-grid.html)
- `tex-map.js` - [Run](https://triode.live/examples/tex-map.html)
- `cmp-noise.js` - [Run](https://triode.live/examples/cmp-noise.html)
- `cmp-stack.js` - [Run](https://triode.live/examples/cmp-stack.html)

### Line loop
- `lineloop/lineloop.js` - [Run](https://triode.live/examples/lineloop/lineloop.html)
- `lineloop/sphere.js` - [Run](https://triode.live/examples/lineloop/sphere.html)
- `lineloop/thread.js` - [Run](https://triode.live/examples/lineloop/thread.html)

### Lines
- `lines/lines.js` - [Run](https://triode.live/examples/lines/lines.html)
- `lines/noise.js` - [Run](https://triode.live/examples/lines/noise.html)

### Line strip
- `linestrip/thread.js` - [Run](https://triode.live/examples/linestrip/thread.html)

### Points
- `points/dots.js` - [Run](https://triode.live/examples/points/dots.html)
- `points/grid.js` - [Run](https://triode.live/examples/points/grid.html)
- `points/noise.js` - [Run](https://triode.live/examples/points/noise.html)
- `points/noise-flow.js` - [Run](https://triode.live/examples/points/noise-flow.html)
- `points/squares.js` - [Run](https://triode.live/examples/points/squares.html)

## Running examples locally

```bash
npm ci
npm run build
npm run site:build
python3 -m http.server 8000 --bind 127.0.0.1 --directory site-dist
```

Open `http://127.0.0.1:8000/` to browse maintained presets and archive-only sketches. The original sketches listed above also run locally from the pinned archive under `/legacy-playground/examples/`.
