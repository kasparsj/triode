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

function port(id, code, controls = {}, extraParams = []) {
  const original = playgroundExamples.find((example) => example.id === id);
  const params = original.params.map(param => ({ ...param, ...controls[param.name] }));
  return { ...original, id: id + '-jsx', code, params: [...params, ...extraParams] };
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
const position = solid(noise(params.xScale, 0.65).x, noise(params.yScale, 0.55).y, noise(params.zScale, 0.3).z)
  .map(-1, 1, 0, 1);
position.out(o1);
renderScene(
  <TriodeGrid style="loop" width={Math.floor(params.segments)}
    positionSignal={position} colorSignal={solid(params.r, params.g, params.b, 1)} />,
  o0,
  { orthographic: "viewport" },
);

const trail = liveParam("trail", o2);
const fade = () => 0.6 * Math.sqrt(0.2 - trail());
src(o2).blend(solid(0, 0, 0, 1), fade).layer(src(o0)).out(o2);

render(o2);
`, { segments: { value: 128 }, trail: { value: 0.12 } }),
  port('points-trail', `
const position = solid(
  noise(1, 0.24).map(-1, 1, -0.1, 1.1),
  noise(2, 0.28).map(-1, 1, -0.1, 1.1),
);
const colors = (st) => {
  const phase = st.x.mul(0.7).add(st.y.mul(0.3));
  const color = TSL.mix(TSL.vec3(0.15, 0.72, 0.96), TSL.vec3(0.76, 0.2, 0.94), phase);
  const gray = TSL.dot(color, TSL.vec3(0.2125, 0.7154, 0.0721));
  return TSL.vec4(TSL.mix(TSL.vec3(gray), color, params.colorSat).clamp(0, 1), 1);
};
renderScene(
  <TriodeGrid style="dots" width={params.grid} height={params.grid}
    positionSignal={position}
    size={noise(0.6).map(-1, 1, params.sizeMin, params.sizeMax)}
    sizeScale={TSL.viewportSize.x.min(TSL.viewportSize.y).div(TSL.screenDPR).div(480).max(0.75)}
    colorSignal={colors} />,
  o1,
  { orthographic: "viewport" },
);

const trail = liveParam("trail", o2);
const fade = () => 2.2 * (0.2 - trail());
src(o2).blend(solid(0, 0, 0, 1), fade).layer(src(o1)).out(o2);

render(o2);
`, { grid: { value: 60 }, sizeMin: { value: 1.5 }, sizeMax: { value: 5.5 }, colorSat: { value: 1.4 }, trail: { value: 0.12 } }),
  port('terrain-displacement', `
const originalDots = params.terrainDots === 1;
const dots = originalDots ? solid(snoise(10), snoise(20)).map(-1, 1, 0, 1) : solid(
  snoise(10).map(-1, 1, 0, 1),
  snoise(20).map(-1, 1, 0.04, 0.54),
);
renderScene(<>
  <color attach="background" args={[1, 1, 1]} />
  <TriodeGrid style="dots" width={originalDots ? 500 : 56} height={originalDots ? 500 : 44}
    positionSignal={dots} size={originalDots ? 2 : 1}
    sizeScale={originalDots ? 1 : TSL.viewportSize.div(TSL.screenDPR).mul(0.006)}
    colorSignal={originalDots ? solid(0, 0, 1) : solid(0.06, 0.34, 1, 1)} />
</>, o1, { cameraPosition: [0, 0, 1], orthographic: originalDots ? "viewport" : "texture", staticScene: true });

fbm(params.noiseScale, [0.5, -2, 0]).out(o2, { staticTexture: true });

const wireframe = Boolean(params.wireframe);
const segments = wireframe ? Math.ceil(params.detail / 3) : params.detail;
const sun = React.createRef();
function HeightShadows() {
  const previous = React.useRef();
  useFrame(() => {
    const shadow = sun.current?.shadow;
    const passes = o2.passes;
    if (!shadow || passes === previous.current) return;
    previous.current = passes;
    shadow.autoUpdate = !(passes.length === 1 && passes[0].staticTexture);
    if (!shadow.autoUpdate) shadow.needsUpdate = true;
  });
  return null;
}
renderScene(
  <>
    <color attach="background" args={[0.4, 0.46, 0.73]} />
    <ambientLight color={[0.26, 0.23, 0.16]} intensity={0.5} />
    <hemisphereLight args={[0x0077ff, 0xffffff, 1.25]} />
    <directionalLight ref={sun} position={[4, 4, 0]} intensity={1.4} castShadow
      shadow-mapSize={[512, 512]} shadow-bias={-0.0002}
      shadow-camera-left={-2} shadow-camera-right={2}
      shadow-camera-top={2} shadow-camera-bottom={-2} />
    <HeightShadows />
    <mesh position={[0, -0.005, 0]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
      <planeGeometry args={[20, 20]} />
      <meshLambertMaterial color={[1, 1, 1]} />
    </mesh>
    <mesh rotation={[-Math.PI / 2, 0, 0]} castShadow receiveShadow>
      <planeGeometry args={[2, 2, segments, segments]} />
      <DisplacedMaterial source={o2} colorSource={o1}
        amount={params.displacement} wireframe={wireframe} flatShading={!wireframe} />
    </mesh>
  </>,
  o0,
  { cameraPosition: [0, 3.8, 4.2], cameraZoom: 0.85, orthographic: true, controls: true, autoRotate: true, shadows: true },
);

render(o0);
`, { detail: { value: 250 }, displacement: { value: 2.35 }, noiseScale: { value: 0.7 } }, [
    { name: 'terrainDots', label: 'Terrain dots', min: 0, max: 1, step: 1, value: 0,
      options: [{ value: 0, label: 'Painted band' }, { value: 1, label: 'Original dots' }] },
  ]),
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
const shaded = params.heightRule === 2;
const count = Math.floor(params.count);
const capacity = 2 ** Math.ceil(Math.log2(count));
const grid = city ? Math.sqrt(count) : Math.ceil(Math.sqrt(count));
const rows = Math.ceil(count / grid);
const unit = city ? 0.02 : 1;
const spacing = city ? unit : Math.max(params.width, params.depth) * 1.4;
const fieldWidth = grid * params.width;
const fieldDepth = rows * params.depth;
const zoom = Math.min(1.15, 3.6 / Math.max(fieldWidth, fieldDepth));
const eye = Math.max(3, (Math.hypot(fieldWidth, fieldDepth) / 2 + 2) / Math.sqrt(3));
function cityHeight(x, z) {
  const simplex = noiseUtil.get2(x, z, -2, 5, 1);
  const yellow = noiseUtil.get2(x, z, 0, 20, 0.5, noiseUtil.YELLOW);
  return simplex < 0 ? yellow : simplex;
}
function Columns() {
  const mesh = React.useRef(null);
  React.useLayoutEffect(() => {
    const valley = new THREE.Color(0x398bd3);
    const hills = new THREE.Color(0x68ebc1);
    const cliffs = new THREE.Color(0xaa80e5);
    const peaks = new THREE.Color(0xffd791);
    const color = new THREE.Color();
    writeInstances(mesh.current, count, (column, i) => {
      const x = i % grid;
      const z = Math.floor(i / grid);
      if (shaded) {
        const low = noiseUtil.get2(x, z, params.heightMin, params.heightMax, params.noiseScale);
        const rise = low < 0
          ? noiseUtil.get2(x, z, 0, params.heightMax * 4, params.noiseScale / 2, noiseUtil.YELLOW)
          : low;
        const height = rise * 0.02;
        column.scale.set(1, height, 1);
        column.position.set((x - (grid - 1) / 2) * params.width, height / 2,
          (z - (rows - 1) / 2) * params.depth);
        const blend = THREE.MathUtils.clamp(rise / Math.max(1, params.heightMax), 0, 1);
        if (low < 0) color.lerpColors(cliffs, peaks, blend * 0.7);
        else color.lerpColors(valley, hills, blend);
        mesh.current.setColorAt(i, color);
        return;
      }
      const height = city ? cityHeight(x, z)
        : noiseUtil.get2(x, z, params.heightMin, params.heightMax, params.noiseScale, noiseUtil.YELLOW);
      column.position.set((x - grid / 2) * spacing, height * unit / 2, (z - grid / 2) * spacing);
      column.scale.set(1, height, 1);
    });
    if (shaded) mesh.current.instanceColor.needsUpdate = true;
  }, []);
  return <instancedMesh ref={mesh} args={[undefined, undefined, capacity]}>
    <boxGeometry args={city ? [unit, unit, unit] : [params.width, 1, params.depth]} />
    {city && <meshLambertMaterial color={[0.5, 0.5, 0.5]} />}
    {shaded && <meshLambertMaterial />}
    {!city && !shaded && <TriodeMaterial signal={osc(params.freq, 0.08, 0.5)} />}
  </instancedMesh>;
}
renderScene(
  <>
    <color attach="background" args={shaded ? [0.085, 0.095, 0.14] : city ? [1, 1, 0] : [0.98, 0.96, 0.9]} />
    {shaded && <>
      <hemisphereLight args={[0xf0f0ff, 0x9eaaca, 1.3]} />
      <directionalLight position={[1, 1, 0]} intensity={2} />
    </>}
    {city && <>${lighting}</>}
    <Columns />
  </>,
  o0,
  shaded ? { cameraPosition: [eye, eye, eye], orthographic: true, cameraZoom: zoom, controls: true }
    : { cameraPosition: city ? [3, 3, 3] : [5, 5, 5], orthographic: city ? "viewport" : false, controls: true },
);

render(o0);
`, {
    count: { max: 50000, value: 50000 },
    heightMin: { label: 'Low Field Min', min: -5, max: 0, value: -2 },
    heightMax: { value: 5 },
    noiseScale: { value: 1 },
    width: { value: 0.02 },
    depth: { value: 0.02 },
  }, [{ name: 'heightRule', label: 'Height rule', min: 0, max: 2, step: 1, value: 2,
    options: [{ value: 0, label: 'Oscillator columns' }, { value: 1, label: 'City' }, { value: 2, label: 'Shaded landscape' }] }]),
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

const trail = liveParam("trail", o0);
src(o0).blend(solid(0, 0, 0, 1), () => 0.2 - trail()).layer(src(o1)).out(o0);

render(o0);
`, { trail: { value: 0.18 } }),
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
const brightness = liveParam("brightness", o1);
const gain = TSL.uniform(brightness());
// Integer hashing keeps the palette consistent across renderers.
const colors = (st) => {
  const cell = st.mul(480).div(params.colorScale).floor().toUVec2();
  const key = cell.x.add(cell.y.mul(65537));
  const color = TSL.vec3(TSL.hash(key), TSL.hash(key.add(17)), TSL.hash(key.add(31)));
  const blue = TSL.vec3(0, 0.0805664, 0.5922852);
  return TSL.vec4(key.equal(0).select(blue, color).add(gain), 1);
};
function Brightness() {
  useFrame(() => { gain.value = brightness(); });
  return null;
}
const position = solid(
  noise(params.freq).map(-1, 1, 0, 1),
  noise(params.freq * 1.4).map(-1, 1, 0, 1),
);
renderScene(
  <>
    <TriodeGrid style="dots" width={params.grid} height={params.grid}
      positionSignal={position}
      size={noise(params.sizeFreq).map(-1, 1, 1, params.dotSize)}
      sizeScale={TSL.viewportSize.x.min(TSL.viewportSize.y).div(TSL.screenDPR).div(480).max(0.75)}
      colorSignal={colors} />
    <Brightness />
  </>,
  o1,
  { orthographic: "viewport" },
);

const trail = liveParam("trail", o2);
const fade = () => 0.6 * Math.sqrt(0.2 - trail());
src(o2).blend(solid(0, 0, 0, 1), fade).layer(src(o1)).out(o2);

render(o2);
`, { grid: { value: 40 }, dotSize: { value: 5 }, colorScale: { max: 480, step: 1, value: 480 }, trail: { value: 0.12 } }),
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
