import { playgroundExamples } from '../playground/examples.js';
import { afterimage } from './threejs/afterimage.js';
import { renderToTexture } from './threejs/render-to-texture.js';
import { geometryColors } from './threejs/geometry-colors.js';
import { morphTargets } from './threejs/morph-targets.js';
import { dashedLines } from './threejs/dashed-lines.js';
import { pointsWaves } from './threejs/points-waves.js';
import { dynamicInstancing } from './threejs/dynamic-instancing.js';
import { dynamicWaterGeometry } from './threejs/dynamic-water-geometry.js';
import { drawRange } from './threejs/draw-range.js';
import { splineExtrusion } from './threejs/spline-extrusion.js';

function port(id, code, extraParams = []) {
  const original = playgroundExamples.find((example) => example.id === id);
  return { ...original, id: id + '-jsx', code, params: [...original.params, ...extraParams] };
}

const lighting = `
    <ambientLight color={0x404040} intensity={0.1} />
    <hemisphereLight args={[0x0077ff, 0xffffff, 0.5]} position={[0, 50, 0]} />
    <directionalLight position={[1, 1, 0]} intensity={0.7} />
`;

export const editorExamples = [
  port('scene-texture-bridge', `
renderScene(
  <TriodeGrid style="squares" width={Math.floor(params.grid)} height={Math.floor(params.grid)}
    positionSignal={gradient()} size={params.tileSize} colorSignal={cnoise(100).saturate(params.sat)} />,
  o1,
  { cameraPosition: [2, 2, 3], clearAlpha: 1 },
);

renderScene(
  <mesh>
    <sphereGeometry args={[params.radius, 64, 32]} />
    <TriodeMaterial mipmappedSource={o1} />
  </mesh>,
  o2,
  { cameraPosition: [2, 2, 3], controls: true },
);

render(o2);
`),
  port('textured-box', `
const box = React.createRef();
const spinX = liveParam("spinX", o0);
const spinY = liveParam("spinY", o0);
// Multiply the original slider units by 60 for radians per second.
renderScene(
  <>
    <mesh ref={box}>
      <boxGeometry />
      <TriodeMaterial signal={osc(params.frequency, params.sync, params.offset)
        .rotateDeg(noise(params.noiseScale).mult(45))} />
    </mesh>
    <Spin target={box} x={() => spinX() * 60} y={() => spinY() * 60} />
  </>,
  o0,
  { cameraPosition: [2, 2, 3], controls: true },
);

render(o0);
`),
  port('torus-pulse', `
const ring = React.createRef();
const spin = liveParam("spin", o0);
const pulse = liveParam("pulse", o0);
function Pulse() {
  useFrame(({ clock }) => {
    if (ring.current) ring.current.scale.setScalar(1 + pulse() * Math.sin(clock.elapsedTime * 2));
  });
  return null;
}
renderScene(
  <>
    <mesh ref={ring}>
      <torusGeometry args={[params.ringRadius, params.tubeRadius, 32, 120]} />
      <TriodeMaterial signal={osc(params.freq, 0.1, 0.5)} />
    </mesh>
    <Spin target={ring} x={() => spin() * 0.6 * 60} y={() => spin() * 60} />
    <Pulse />
  </>,
  o0,
  { cameraPosition: [2.6, 1.6, 2.8], controls: true },
);

render(o0);
`),
  port('line-loop-thread', `
const position = solid(noise(params.xScale).x, noise(params.yScale).y, noise(params.zScale).z)
  .map(-1, 1, 0, 1);
position.out(o1);
renderScene(
  <TriodeGrid style="loop" width={Math.floor(params.segments)}
    positionSignal={position} colorSignal={solid(params.r, params.g, params.b, 1)} />,
  o0,
  { orthographic: "viewport" },
);

src(o2).blend(solid(0, 0, 0, 1), liveParam("trail", o2)).layer(src(o0)).out(o2);

render(o2);
`),
  port('points-trail', `
const position = solid(
  noise(1).map(-1, 1, -0.1, 1.1),
  noise(2).map(-1, 1, -0.1, 1.1),
);
renderScene(
  <TriodeGrid style="dots" width={params.grid} height={params.grid}
    positionSignal={position}
    size={noise(0.6).map(-1, 1, params.sizeMin, params.sizeMax)}
    colorSignal={cnoise(1000).saturate(params.colorSat)} />,
  o1,
  { orthographic: "viewport" },
);

src(o0).blend(solid(0, 0, 0, 1), liveParam("trail", o0)).layer(src(o1)).out(o0);

render(o0);
`),
  port('terrain-displacement', `
const dots = solid(snoise(10), snoise(20)).map(-1, 1, 0, 1);
renderScene(<>
  <color attach="background" args={[1, 1, 1]} />
  <TriodeGrid style="dots" width={500} height={500} positionSignal={dots}
    size={2} colorSignal={solid(0, 0, 1)} />
</>, o1, { orthographic: "viewport" });

fbm(params.noiseScale, [0.5, -2]).out(o2);

renderScene(
  <>
    ${lighting}
    <fog attach="fog" args={[0xffffff, 0.1, 100]} />
    <mesh rotation={[-Math.PI / 2, 0, 0]}>
      <planeGeometry args={[2, 2, params.detail, params.detail]} />
      <DisplacedMaterial source={o2} color={o1} amount={params.displacement} wireframe={Boolean(params.wireframe)} />
    </mesh>
  </>,
  o0,
  { cameraPosition: [0, 5, 3], orthographic: "viewport", controls: true },
);

render(o0);
`),
  port('orbit-cluster', `
const group = React.createRef();
const count = Math.max(1, Math.floor(params.count));
const colors = Array.from({ length: count }, (_, i) =>
  new THREE.Color().setHSL((i * 0.61803398875 + 0.07) % 1, 0.7, 0.55));
const spin = liveParam("spin", o0);
const wobble = liveParam("wobble", o0);
function Wobble() {
  useFrame(({ clock }) => {
    if (group.current) group.current.rotation.x = Math.sin(clock.elapsedTime * wobble()) * 0.25;
  });
  return null;
}
renderScene(
  <>
    ${lighting}
    <Circle ref={group} name="preset-motion" radius={params.orbitRadius}>
      {colors.map((color, i) => (
        <mesh key={i}>
          <sphereGeometry args={[params.radius, 32, 16]} />
          <meshPhongMaterial color={color} />
        </mesh>
      ))}
    </Circle>
    <Spin target={group} y={() => spin() * 60} />
    <Wobble />
  </>,
  o0,
  { cameraPosition: [2.5, 2, 3], controls: true },
);

render(o0);
`),
  port('instanced-columns', `
const city = params.heightRule === 1;
const count = Math.floor(params.count);
const capacity = 2 ** Math.ceil(Math.log2(count));
const grid = city ? Math.sqrt(count) : Math.ceil(Math.sqrt(count));
const unit = city ? 0.02 : 1;
const spacing = city ? unit : Math.max(params.width, params.depth) * 1.4;
function towerHeight(x, z) {
  if (!city) return noiseUtil.get2(x, z, params.heightMin, params.heightMax, params.noiseScale, noiseUtil.YELLOW);
  const simplex = noiseUtil.get2(x, z, -2, 5, 1);
  const yellow = noiseUtil.get2(x, z, 0, 20, 0.5, noiseUtil.YELLOW);
  return simplex < 0 ? yellow : simplex;
}
function Columns() {
  const mesh = React.useRef(null);
  React.useLayoutEffect(() => {
    writeInstances(mesh.current, count, (column, i) => {
      const x = i % grid;
      const z = Math.floor(i / grid);
      const height = towerHeight(x, z);
      column.position.set((x - grid / 2) * spacing, height * unit / 2, (z - grid / 2) * spacing);
      column.scale.set(1, height, 1);
    });
  }, []);
  return <instancedMesh ref={mesh} args={[undefined, undefined, capacity]}>
    <boxGeometry args={city ? [unit, unit, unit] : [params.width, 1, params.depth]} />
    {city ? <meshLambertMaterial color={[0.5, 0.5, 0.5]} /> : <TriodeMaterial signal={osc(params.freq, 0.08, 0.5)} />}
  </instancedMesh>;
}
renderScene(
  <>
    <color attach="background" args={city ? [1, 1, 0] : [0.98, 0.96, 0.9]} />
    {city && <>${lighting}</>}
    <Columns />
  </>,
  o0,
  { cameraPosition: city ? [3, 3, 3] : [5, 5, 5], orthographic: city ? "viewport" : false, controls: true },
);

render(o0);
`, [{ name: 'heightRule', label: 'Height rule', min: 0, max: 1, step: 1, value: 0,
    options: [{ value: 0, label: 'Stock columns' }, { value: 1, label: 'City' }] }]),
  {
    id: 'stack-circle-jsx',
    label: 'Stack and Circle',
    params: [],
    code: `solid(0.06, 0.07, 0.1).out(o1);

renderScene(<>
  <ambientLight intensity={0.9} />
  <directionalLight position={[3, 5, 2]} intensity={1.6} />
  <Stack gap={0.15}>
    <mesh key="box" name="layout-box">
      <boxGeometry args={[0.9, 1.3, 0.75]} />
      <meshPhongMaterial color={0x73c2be} />
    </mesh>
    <mesh key="sphere" name="layout-sphere">
      <sphereGeometry args={[0.45, 32, 16]} />
      <meshPhongMaterial color={0xef9d56} />
    </mesh>
  </Stack>
</>, o2, { cameraPosition: [4.5, 3.8, 4.5], controls: true });

src(o1).layer(src(o2)).out(o0);

render(o0);`,
  },
  {
    id: 'bounded-noise-jsx',
    label: 'Bounded Noise',
    params: [],
    code: `const min = [-2, -1, -2];
const max = [2, 1, 2];
const offsets = [0, 10000, 20000];
const motion = (i, time) => offsets.map((offset, axis) =>
  noiseUtil.get2(time + offset, i, min[axis], max[axis], 0.5));
renderScene(<>
  <color attach="background" args={[1, 1, 0]} />
  <ambientLight intensity={1} />
  <directionalLight position={[2, 4, 3]} intensity={1.6} />
  <Place bounds={[min, max]} position={motion}>
    {Array.from({ length: 500 }, (_, i) => {
      const size = [0.618, 0.414, 0.732].map(step => 0.01 + 0.04 * (i * step % 1));
      const color = new THREE.Color().setHSL((i * 0.61803398875) % 1, 0.7, 0.55);
      return <mesh key={i} name={"noise-box-" + i}>
        <boxGeometry args={size} />
        <meshPhongMaterial color={color} />
      </mesh>;
    })}
  </Place>
</>, o0, { cameraPosition: [4, 3, 5], controls: true });

render(o0);`,
  },
  port('noise-lines', `
const position = solid(
  noise(params.scaleX, 0.02).map(-1, 1, 0, 1),
  noise(params.scaleY, 0.03).map(-1, 1, 0, 1),
);
renderScene(
  <TriodeGrid style="lines" width={0} height={Math.floor(params.count)}
    positionSignal={position} colorSignal={cnoise(params.colorScale).saturate(params.saturation)} />,
  o1,
  { orthographic: "viewport" },
);

src(o0).blend(solid(0, 0, 0, 1), liveParam("trail", o0)).layer(src(o1)).out(o0);

render(o0);
`),
  port('kaleid-plane', `
const pattern = osc(liveParam("freq", o0), liveParam("sync", o0), 0.3)
  .kaleid(liveParam("sides", o0)).modulate(noise(liveParam("modNoise", o0)), liveParam("modAmt", o0));
renderScene(
  <>
    <mesh>
      <planeGeometry args={[2.2, 2.2, params.seg, params.seg]} />
      <TriodeMaterial signal={pattern} />
    </mesh>
  </>,
  o0,
  { cameraPosition: [0, 0, 4.1], controls: true },
);

render(o0);
`),
  port('world-fog-lattice', `
const group = React.createRef();
const grid = Math.max(1, Math.floor(params.grid));
const spin = liveParam("spin", o0);
renderScene(
  <>
    <color attach="background" args={[0.95, 0.97, 1]} />
    <fog attach="fog" args={[new THREE.Color(0.95, 0.97, 1), 0.1, params.far]} />
    <ambientLight color={0x404040} intensity={params.light * 0.1} />
    <hemisphereLight args={[0x0077ff, 0xffffff, params.light * 0.5]} position={[0, 50, 0]} />
    <directionalLight position={[1, 1, 0]} intensity={params.light * 0.7} />
    <mesh rotation={[-Math.PI / 2, 0, 0]}>
      <planeGeometry args={[20, 20]} />
      <meshLambertMaterial color={0xffffff} />
    </mesh>
    <group ref={group} name="preset-motion">
      {Array.from({ length: grid * grid }, (_, index) => {
        const i = index % grid;
        const j = Math.floor(index / grid);
        return <mesh key={index} position={[(i - grid / 2) * params.spacing, params.boxSize / 2, (j - grid / 2) * params.spacing]}>
          <boxGeometry args={[params.boxSize, params.boxSize, params.boxSize]} />
          <meshPhongMaterial color={[i / grid, j / grid, 1 - i / grid]} />
        </mesh>;
      })}
    </group>
    <Spin target={group} y={() => spin() * 60} />
  </>,
  o0,
  { cameraPosition: [3, 3, 3], controls: true },
);

render(o0);
`),
  port('dots-storm', `
const position = solid(
  noise(params.freq).map(-1, 1, 0, 1),
  noise(params.freq * 1.4).map(-1, 1, 0, 1),
);
renderScene(
  <TriodeGrid style="dots" width={params.grid} height={params.grid}
    positionSignal={position}
    size={noise(params.sizeFreq).map(-1, 1, 1, params.dotSize)}
    colorSignal={cnoise(params.colorScale).brightness(liveParam("brightness", o1))} />,
  o1,
  { orthographic: "viewport" },
);

src(o0).blend(solid(0, 0, 0, 1), liveParam("trail", o0)).layer(src(o1)).out(o0);

render(o0);
`),
  port('repeat-plane', `
const size = Math.floor(params.texSize);
let seed = 134;
const pixels = Uint8Array.from({ length: size * size }, () => {
  seed = (Math.imul(seed, 1664525) + 1013904223) | 0;
  return seed >>> 24;
});
const tile = dataTexture(pixels, { width: size, height: size, filter: "nearest", wrap: "repeat", flipY: false });
const repeatX = liveParam("repeatX", o1);
const repeatY = liveParam("repeatY", o1);
src(tile).scale(1, () => 1 / repeatX(), () => 1 / repeatY(), 0, 0).out(o1);

const overlay = osc(liveParam("freq", o0), 0.08, 0.2);
const mix = liveParam("mixAmt", o0);
renderScene(<mesh>
  <planeGeometry args={[2.2, 2.2]} />
  <TriodeMaterial signal={src(o1).blend(overlay, mix)} />
</mesh>, o0, { cameraPosition: [0, 0, 4.1], controls: true });

render(o0);
`),
  {
    id: 'squares-sky-jsx',
    label: 'Squares Sky',
    params: [],
    code: `const x = Uint8Array.from({ length: 500 * 500 }, () => Math.floor(Math.random() * 256));
src(dataTexture(x, { width: 500, height: 500, filter: "nearest", wrap: "clamp", flipY: false })).out(o1);

const y = Uint8Array.from({ length: 500 * 500 }, () => Math.floor(Math.random() * 256));
src(dataTexture(y, { width: 500, height: 500, filter: "nearest", wrap: "clamp", flipY: false })).out(o2);

const position = solid(src(o1).x, src(o2).x);
renderScene(<TriodeGrid style="squares" width={500} height={1} positionSignal={position}
  size={noise().mult(10)} colorSignal={solid(1, 1, 1)} />, o3, { orthographic: "viewport" });

solid(0).layer(src(o3)).scrollY(0, -0.1).out(o0);

render(o0);`,
  },
  {
    id: 'dots-storm-scroll-jsx',
    label: 'Scrolling Dots Storm',
    params: [],
    code: `const y = Uint8Array.from({ length: 50 * 50 }, () => Math.floor(Math.random() * 256));
src(dataTexture(y, { width: 50, height: 50, filter: "nearest", wrap: "clamp", flipY: false })).out(o1);

const position = solid(noise(100).map(-1, 1, 0, 1), src(o1).x);
renderScene(<TriodeGrid style="dots" width={20} height={20} positionSignal={position}
  size={noise().mult(10)} colorSignal={cnoise(1000, 0.1).brightness()} />,
  o2, { orthographic: "viewport" });

solid(0).layer(src(o2)).scrollY(0, -0.1).out(o0);

render(o0);`,
  },
  playgroundExamples.find((example) => example.id === 'feedback-kaleid'),
  {
    id: 'dots-noise-jsx',
    label: 'Dots Noise',
    params: [],
    code: `const pos = solid(noise(1, 0.03).map(-1, 1, -0.1, 1.1), noise(0.6, 0.03).map(-1, 1, -0.1, 1.1))
const size = noise(0.4).map(-1, 1, 1, 10)
renderScene(<TriodeGrid style="dots" width={50} height={50} positionSignal={pos} size={size} colorSignal={cnoise(1000)} />, o1, { orthographic: "viewport" })

src(o0).blend(solid(0, 0, 0, 1), 0.05).layer(src(o1)).out(o0)

render(o0)`,
  },
  {
    id: 'grid-jsx',
    label: 'Gradient Grid',
    params: [],
    code: `renderScene(<TriodeGrid style="squares" width={50} height={50} positionSignal={gradient()}
  size={5} colorSignal={gradient()} />, o1, { orthographic: "viewport", controls: true });

render(o1);`,
  },
  {
    id: 'noise-flow-jsx',
    label: 'Noise Flow',
    params: [],
    code: `const pos = gradient().add(noise().mult(0.1));
const size = wnoise().map(0, 1, 5, 10);
renderScene(<>
  <color attach="background" args={[0, 1, 0]} />
  <TriodeGrid style="dots" width={300} height={300} positionSignal={pos}
    size={size} colorSignal={solid(0, 0, 0, 0.2)} depthTest={false} />
</>, o1, { orthographic: "viewport", controls: true });

render(o1);`,
  },
  {
    id: 'polygon-rings-jsx',
    label: 'Polygon Rings',
    params: [],
    code: `const vertices = 3;
const style = "loop";
const harmonic = 0;
const pos = solid(
  sin(1, 0.45).add(sin(7, harmonic)).add(0.5),
  cos(1, 0.45).add(cos(7, harmonic)).add(0.5),
);
renderScene(<TriodeGrid style={style} width={vertices} positionSignal={pos}
  size={3} colorSignal={cnoise(1000).rotateDeg(0, 1).saturate(8)} />, o1, { orthographic: "viewport" });

render(o1);`,
  },
  {
    id: 'sphere-rings-jsx',
    label: 'Sphere of Rings',
    params: [],
    code: `const rings = 30;
const radius = 0.15;
renderScene(<>
  <color attach="background" args={[1, 0, 0]} />
  {Array.from({ length: rings }, (_, i) => {
    const height = (2 * i / rings - 1) * radius;
    const r = Math.sqrt(radius ** 2 - height ** 2);
    const z = cos(1, 2 * r);
    return <group key={i}>
      <TriodeGrid style="loop" width={100} positionSignal={solid(sin(1, r).add(0.5), height + 0.5, z)} colorSignal={solid(1, 1, 1)} />
      <TriodeGrid style="loop" width={100} positionSignal={solid(height + 0.5, sin(1, r).add(0.5), z)} colorSignal={solid(1, 1, 1)} />
    </group>;
  })}
</>, o1, { cameraPosition: [0, 0.1, 1.5], controls: true });

render(o1);`,
  },
  {
    id: 'drawing-mix-jsx',
    label: 'Drawing Mix',
    params: [],
    code: `renderScene(<TriodeGrid style="lines" width={100} height={0} positionSignal={gradient()}
  colorSignal={solid(0.35, 0.55, 0.75)} />, o1, { orthographic: "viewport" });

noise(10).add(shape(3)).add(src(o1)).out(o0);

render(o0);`,
  },
  {
    id: 'dots-smear-jsx',
    label: 'Color Smear',
    params: [],
    code: `const pos = solid(pnoise(0.4, 0.1).map(-1, 1, -0.1, 1.1), noise(0.6, 0.03).map(-1, 1, -0.1, 1.1));
const size = noise(0.4).mult(20);
const paint = cnoise(100).saturate(({ time }) => time % 2);
renderScene(<TriodeGrid style="dots" width={500} height={500} positionSignal={pos}
  size={size} colorSignal={paint} />, o1, { orthographic: "viewport" });

src(o0).blend(solid(0, 0, 0, 1), 0.001).layer(src(o1)).out(o0);

render(o0);`,
  },
  {
    id: 'dots-dense-jsx',
    label: 'Dense White Dots',
    params: [],
    code: `const x = noise(1, 0.01).map(-1, 1, -0.2, 1.2).scrollX(0, 0.01);
const y = noise(2, 0.01).map(-1, 1, -0.2, 1.2);
renderScene(<TriodeGrid style="dots" width={800} height={800} positionSignal={solid(x, y)}
  size={noise(1).mult(3)} colorSignal={solid(1, 1, 1)} />, o1, { orthographic: "viewport" });

src(o0).blend(solid(0, 0, 0, 1), 0.05).layer(src(o1)).out(o0);

render(o0);`,
  },
  {
    id: 'single-dot-jsx',
    label: 'Single Dot',
    params: [],
    code: `renderScene(<TriodeGrid style="dots" width={1} positionSignal={solid(0.5, 0.5)}
  size={500} colorSignal={solid(1)} />, o1, { orthographic: "viewport" });

solid(1, 1, 1, 1).layer(src(o1)).out(o0);

render(o0);`,
  },
  {
    id: 'yellow-box-jsx',
    label: 'Box over Yellow',
    params: [],
    code: `renderScene(<>
  <ambientLight intensity={0.65} />
  <directionalLight position={[2, 3, 4]} intensity={0.9} />
  <mesh>
    <boxGeometry />
    <TriodeMaterial signal={osc().rotateDeg(noise(1).mult(45))} lighting="phong" />
  </mesh>
</>, o1, { cameraPosition: [2, 2, 3], controls: true });

solid(1, 1, 0).mult(noise()).layer(src(o1)).out(o0);

render(o0);`,
  },
  afterimage,
  renderToTexture,
  geometryColors,
  morphTargets,
  dashedLines,
  pointsWaves,
  dynamicInstancing,
  dynamicWaterGeometry,
  drawRange,
  splineExtrusion,
];
