import { playgroundExamples } from '../playground/examples.js';
import { columnFieldControls, terrainSurfaceControls } from './components/control-schemas.js';
import { componentParameterDefaults } from './cue-parameters.js';
import { audioBandHistory } from './audio-band-history.js';
import { bandLimitedFbm } from './band-limited-fbm.js';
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

function port(id, gallery, code, controls = {}, extraParams = []) {
  const original = playgroundExamples.find((example) => example.id === id);
  const params = original.params.map(param => ({ ...param, ...controls[param.name] }));
  return { ...original, id: id + '-jsx', gallery, code, params: [...params, ...extraParams] };
}

function motionPort(id, gallery, code) {
  return { ...port(id, gallery, code), retireOnPresetSwitch: true };
}

const lighting = `
    <ambientLight color={0x404040} intensity={0.1} />
    <hemisphereLight args={[0x0077ff, 0xffffff, 0.5]} position={[0, 50, 0]} />
    <directionalLight position={[1, 1, 0]} intensity={0.7} />
`;

export const mandelbrotSketchUrl = 'https://kasparsj.github.io/triode-extensions/mandelbrot/';
export const textureLayoutSketchUrl = 'https://kasparsj.github.io/triode-extensions/texture-layout/';
export const imagePaletteSketchUrl = 'https://kasparsj.github.io/triode-extensions/image-palette/';
export const waveformScopeSketchUrl = 'https://kasparsj.github.io/triode-extensions/waveform-scope/';
export const fluidBlueSketchUrl = 'https://kasparsj.github.io/triode-extensions/fluid-blue/';

const terrainInstances = ['Ridge', 'Basin'];
const columnRehearsal = [
  { output: 'o1', name: 'Ridge', defaults: { count: 400, width: 0.06, depth: 0.06 } },
  { output: 'o2', name: 'Towers', defaults: { count: 900, width: 0.04, depth: 0.04 } },
];

export const editorExamples = [
  {
    id: 'mandelbrot',
    label: 'Mandelbrot',
    gallery: {
      order: 1.5, technique: 'Textures', kind: 'Hydra', hosted: mandelbrotSketchUrl,
      description: 'Scroll over the Mandelbrot set to zoom, drag to pan, or jump to a landmark. Open in Playground to edit coordinates and iterations.',
    },
    params: [
      { name: 'iterations', label: 'Iterations', min: 0, max: 1000, step: 1, value: 100 },
      { name: 'zoom', label: 'Zoom', min: 1e-8, max: 5, step: 0.001, value: 2 },
      { name: 'centerX', label: 'Center X', min: -2.5, max: 1, step: 0.001, value: -1 },
      { name: 'centerY', label: 'Center Y', min: -1.5, max: 1.5, step: 0.001, value: 0 },
    ],
    code: `// Mandelbrot by Triode Extensions · CC BY-NC-SA 4.0
const iterations = liveParam("iterations", o0);
const zoom = liveParam("zoom", o0);
const centerX = liveParam("centerX", o0);
const centerY = liveParam("centerY", o0);
await s0.initExtension("${mandelbrotSketchUrl}", () => ({
  iterations: iterations(), zoom: zoom(), centerX: centerX(), centerY: centerY(), palette: "smooth",
}));
src(s0).out(o0);
render(o0);`,
  },
  {
    id: 'texture-layout',
    label: 'Texture Layout',
    gallery: {
      order: 1.75, technique: 'Textures', hosted: textureLayoutSketchUrl,
      description: 'Wrap an atlas of mirrored pixel tiles around a spinning box. Change the seed or grid density to rearrange the mosaic.',
    },
    params: [
      { name: 'seed', label: 'Seed', min: 0, max: 65535, step: 1, value: 42 },
      { name: 'density', label: 'Grid density', min: 4, max: 32, step: 1, value: 12 },
    ],
    code: `// Texture Layout by Triode Extensions · CC BY-NC-SA 4.0
const seed = liveParam("seed", o0);
const density = liveParam("density", o0);
await s0.initExtension("${textureLayoutSketchUrl}", () => ({
  seed: seed(), density: density(),
}));

renderScene(
  <>
    <color attach="background" args={[0.65, 0.42, 0.1]} />
    <ambientLight intensity={0.65} />
    <directionalLight position={[2, 3, 4]} intensity={1.2} />
    <mesh name="box">
      <boxGeometry />
      <TriodeMaterial signal={src(s0)} lighting="phong" />
    </mesh>
    <Spin target="box" x={0.45} y={0.65} />
  </>,
  o0,
  { cameraPosition: [2, 1.6, 2.6], controls: true },
);
render(o0);`,
  },
  {
    id: 'image-palette',
    label: 'Image Palette',
    gallery: {
      order: 2.25, technique: 'Textures', kind: 'Hydra', hosted: imagePaletteSketchUrl,
      description: 'Color a wave pattern with swatches from a sample image. Change the swatch count to reshape the bands.',
    },
    params: [
      { name: 'swatchCount', label: 'Swatch count', min: 2, max: 20, step: 1, value: 5 },
    ],
    normalizeSavedControls(params) {
      if (!params || !Object.hasOwn(params, 'swatchCount')) return params;
      const count = Number.parseFloat(params.swatchCount);
      return { ...params, swatchCount: Number.isFinite(count) ? Math.round(count) : 5 };
    },
    code: `// Image Palette by Triode Extensions · CC BY-NC-SA 4.0
const swatchCount = liveParam("swatchCount", o0);
await s0.initExtension("${imagePaletteSketchUrl}", () => ({ swatchCount: swatchCount() }));
// Shift the strip horizontally by a different amount on each row.
src(s0).modulateScrollX(osc(12, 0).rotate(90), 0.22).out(o0);
render(o0);`,
  },
  {
    id: 'waveform-scope',
    label: 'Waveform Scope',
    gallery: {
      order: 2.5, technique: 'Feedback', kind: 'Hydra', hosted: waveformScopeSketchUrl,
      description: 'Blend two sine waves into a texture and let previous traces fade into a moving trail.',
    },
    params: [
      { name: 'frequencyRatio', label: 'Frequency ratio', min: 0.5, max: 8, step: 0.01, value: 2 },
      { name: 'mix', label: 'Amplitude mix', min: 0, max: 1, step: 0.01, value: 0.5 },
      { name: 'phase', label: 'Phase (degrees)', min: 0, max: 360, step: 1, value: 0 },
    ],
    code: `// Waveform Scope by Triode Extensions · CC BY-NC-SA 4.0
const frequencyRatio = liveParam("frequencyRatio", o0);
const mix = liveParam("mix", o0);
const phase = liveParam("phase", o0);
await s0.initExtension("${waveformScopeSketchUrl}", () => ({
  frequencyRatio: frequencyRatio(), mix: mix(), phase: phase(),
}));

const trace = src(s0).scrollY(({ time }) => 0.08 * Math.sin(time * 1.4));
// Expand and fade the previous frame behind the moving trace.
src(o0).scale(1.025).rotate(1.25).mult(solid(0.77, 0.84, 0.9, 0))
  .add(trace).out(o0);
render(o0);`,
  },
  audioBandHistory,
  {
    id: 'fluid-blue',
    label: 'Fluid Blue',
    gallery: {
      order: 2.75, technique: 'Feedback', kind: 'Hydra', hosted: fluidBlueSketchUrl,
      description: 'Watch blue and cyan dye swirl through a fluid simulation. Change its speed or smooth the flow with viscosity.',
    },
    params: [
      { name: 'speed', label: 'Speed', min: 0, max: 2, step: 0.05, value: 1 },
      { name: 'viscosity', label: 'Viscosity', min: 0, max: 1, step: 0.01, value: 0.35 },
      { name: 'reset', label: 'Reset (toggle)', min: 0, max: 1, step: 1, value: 0,
        options: [{ value: 0, label: '0' }, { value: 1, label: '1' }] },
    ],
    code: `// Fluid Blue by Triode Extensions · CC BY-NC-SA 4.0
const speed = liveParam("speed", o0);
const viscosity = liveParam("viscosity", o0);
const reset = liveParam("reset", o0);
const started = performance.now();
await s0.initExtension("${fluidBlueSketchUrl}", () => ({
  speed: speed(), viscosity: viscosity(), reset: reset(),
  elapsed: Math.floor((performance.now() - started) * 0.03) / 30,
}));
src(s0).out(o0);
render(o0);`,
  },
  port('scene-texture-bridge', {
    order: 2, technique: 'Textures',
    description: 'Use one scene\'s output as the texture for another scene.',
  }, `
renderScene(
  <PointField shape="square" width={Math.floor(params.grid)} height={Math.floor(params.grid)}
    position={gradient()} size={params.tileSize} color={cnoise(100).saturate(params.sat)} />,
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
  port('textured-box', {
    order: 0, technique: 'Geometry',
    description: 'Wrap a Hydra signal around a spinning JSX mesh.',
    archive: 'box-tex.js',
  }, `
const spinX = liveParam("spinX", o0);
const spinY = liveParam("spinY", o0);
// Multiply the original slider units by 60 for radians per second.
renderScene(
  <>
    <mesh name="box">
      <boxGeometry />
      <TriodeMaterial signal={osc(liveParam("frequency", o0), params.sync, params.offset)
        .rotateDeg(noise(params.noiseScale).mult(45))} />
    </mesh>
    <Spin target="box" x={() => spinX() * 60} y={() => spinY() * 60} />
  </>,
  o0,
  { cameraPosition: [2, 2, 3], controls: true },
);

render(o0);
`),
  motionPort('torus-pulse', {
    order: 4, technique: 'Geometry',
    description: 'Animate a textured ring with spin and rhythmic scaling.',
  }, `
const spin = liveParam("spin", o1);
const pulse = liveParam("pulse", o1);
renderScene(
  <Motion spinX={() => spin() * 36} spinY={() => spin() * 60}
    scale={t => 1 + pulse() * Math.sin(t * 2)}>
    <mesh>
      <torusGeometry args={[params.ringRadius, params.tubeRadius, 32, 120]} />
      <TriodeMaterial signal={osc(params.freq, 0.1, 0.5)} />
    </mesh>
  </Motion>,
  o1, { cameraPosition: [2.6, 1.6, 2.8], controls: true },
);

src(o1).out(o0);

render(o0);
`),
  port('line-loop-thread', {
    order: 3, technique: 'Lines',
    description: 'Draw a thread through noise-driven positions and layer its trail.',
    archive: 'lineloop/thread.js',
  }, `
const position = solid(noise(params.xScale, 0.65).x, noise(params.yScale, 0.55).y, noise(params.zScale, 0.3).z)
  .map(-1, 1, 0, 1);
position.out(o1);
renderScene(
  <Path closed count={Math.floor(params.segments)}
    position={position} color={solid(params.r, params.g, params.b, 1)} />,
  o0,
  { orthographic: "viewport" },
);

const persistence = liveParam("trail", o2);
trail(o0, { fade: () => 0.6 * Math.sqrt(0.2 - persistence()) }).out(o2);

render(o2);
`, { segments: { value: 128 }, trail: { value: 0.12 } }),
  port('points-trail', {
    order: 5, technique: 'Points',
    description: 'Draw a field of moving cyan-to-violet points with feedback trails.',
  }, `
const grid = Math.floor(params.grid);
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
  <PointField width={grid} height={grid}
    position={position}
    size={noise(0.6).map(-1, 1, params.sizeMin, params.sizeMax)}
    sizeScale={TSL.viewportSize.x.min(TSL.viewportSize.y).div(TSL.screenDPR).div(480).max(0.75)}
    color={colors} />,
  o1,
  { orthographic: "viewport" },
);

const persistence = liveParam("trail", o2);
trail(o1, { fade: () => 2.2 * (0.2 - persistence()) }).out(o2);

render(o2);
`, { grid: { value: 60 }, sizeMin: { value: 1.5 }, sizeMax: { value: 5.5 }, colorSat: { value: 1.4 }, trail: { value: 0.12 } }),
  port('terrain-displacement', {
    order: 6, technique: 'Textures',
    description: 'Use dots to color a plane and noise to shape its relief.',
    archive: 'tex-map.js',
  }, `
const originalDots = params.terrainDots === 1;
const dots = originalDots ? solid(snoise(10), snoise(20)).map(-1, 1, 0, 1) : solid(
  snoise(10).map(-1, 1, 0, 1),
  snoise(20).map(-1, 1, 0.04, 0.54),
);
renderScene(<>
  <color attach="background" args={[1, 1, 1]} />
  <PointField width={originalDots ? 500 : 56} height={originalDots ? 500 : 44}
    position={dots} size={originalDots ? 2 : 1}
    sizeScale={originalDots ? 1 : TSL.viewportSize.div(TSL.screenDPR).mul(0.006)}
    color={originalDots ? solid(0, 0, 1) : solid(0.06, 0.34, 1, 1)} />
</>, o1, { cameraPosition: [0, 0, 1], orthographic: originalDots ? "viewport" : "texture", staticScene: true });

fbm(params.noiseScale, [0.5, -2, 0]).out(o2, { staticTexture: true });

const wireframe = Boolean(params.wireframe);
const segments = wireframe ? Math.ceil(params.detail / 3) : params.detail;
const sun = ref();
renderScene(
  <>
    <color attach="background" args={[0.4, 0.46, 0.73]} />
    <ambientLight color={[0.26, 0.23, 0.16]} intensity={0.5} />
    <hemisphereLight args={[0x0077ff, 0xffffff, 1.25]} />
    <directionalLight ref={sun} position={[4, 4, 0]} intensity={1.4} castShadow
      shadow-mapSize={[512, 512]} shadow-bias={-0.0002}
      shadow-camera-left={-2} shadow-camera-right={2}
      shadow-camera-top={2} shadow-camera-bottom={-2} />
    <HeightShadows source={o2} light={sun} />
    <mesh position={[0, -0.005, 0]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
      <planeGeometry args={[20, 20]} />
      <meshLambertMaterial color={[1, 1, 1]} />
    </mesh>
    <TerrainSurface name="Terrain" height={o2} paint={o1}
      amount={params.displacement} segments={segments} wireframe={wireframe} castShadow receiveShadow />
  </>,
  o0,
  { cameraPosition: [0, 3.8, 4.2], cameraZoom: 0.85, orthographic: true, controls: true, autoRotate: true, shadows: true },
);

render(o0);
`, { detail: { value: 250 }, displacement: { value: 2.35 }, noiseScale: { value: 0.7 } }, [
    { name: 'terrainDots', label: 'Terrain dots', min: 0, max: 1, step: 1, value: 0,
      options: [{ value: 0, label: 'Painted band' }, { value: 1, label: 'Original dots' }] },
  ]),
  {
    id: 'terrain-component-pilot-jsx',
    componentDefaults: terrainInstances.flatMap(name =>
      componentParameterDefaults({ label: 'o0' }, terrainSurfaceControls, name)),
    label: 'Terrain Component Pilot',
    gallery: {
      order: 7, technique: 'Textures',
      description: 'Wire two terrain surfaces to shared Hydra inputs and feed the scene back into Hydra.',
      source: 'site/playground-r3f/components/terrain-surface.jsx',
    },
    params: [],
    retireOnPresetSwitch: true,
    code: `// Paint · Hydra → o1
const paint = osc(36, 0.035).modulate(noise(3, 0.02), 0.17).thresh(0.58, 0.075);
solid(0.06, 0.34, 1).layer(solid(1, 1, 1).mask(paint)).out(o1);

// Height · Hydra → o2
const height = fbm(0.7, [0.5, -2, 0]);
height.out(o2, { staticTexture: true });

// Terrain · Two surfaces share the inputs and publish one Three.js scene
renderScene(<>
  <hemisphereLight args={[0x0077ff, 0xffffff, 1.25]} />
  <directionalLight position={[4, 4, 0]} intensity={1.4} />
  <TerrainSurface name="${terrainInstances[0]}" height={o2} paint={o1} position={[-1.17, 0, 0]} />
  <TerrainSurface name="${terrainInstances[1]}" height={o2} paint={o1} position={[1.17, 0, 0]} />
</>, o0, { cameraPosition: [0, 3.8, 4.2], cameraZoom: 0.43, orthographic: true, controls: true });

// Feedback · Three.js o0 → Hydra o3
src(o3).scale(1.02).blend(solid(0, 0, 0, 1), 0.09)
  .layer(src(o0)).out(o3);

render(o3);
`,
  },
  motionPort('orbit-cluster', {
    order: 8, technique: 'Geometry',
    description: 'Arrange lit spheres in a rotating cluster.',
  }, `
const count = Math.max(1, Math.floor(params.count));
const colors = Array.from({ length: count }, (_, i) =>
  new THREE.Color().setHSL((i * 0.61803398875 + 0.07) % 1, 0.7, 0.55));
const spin = liveParam("spin", o1);
const wobble = liveParam("wobble", o1);
renderScene(
  <>
    ${lighting}
    <Motion name="preset-motion" spinY={() => spin() * 60} rotationX={t => Math.sin(t * wobble()) * 0.25}>
      <Circle radius={params.orbitRadius}>
        {colors.map((color, i) => (
          <mesh key={i}>
            <sphereGeometry args={[params.radius, 32, 16]} />
            <meshPhongMaterial color={color} />
          </mesh>
        ))}
      </Circle>
    </Motion>
  </>,
  o1,
  { cameraPosition: [2.5, 2, 3], controls: true },
);

src(o1).out(o0);

render(o0);
`),
  {
    id: 'instanced-columns-jsx',
    componentDefaults: componentParameterDefaults({ label: 'o0' }, columnFieldControls, 'Columns'),
    label: 'Instanced Columns',
    gallery: {
      order: 9, technique: 'Geometry',
      description: 'Use two noise fields to create a landscape of shaded instanced columns.',
      archive: 'box-instanced-grid.js',
      componentGuide: {
        source: 'column-field.jsx',
        section: 'columnfield',
        step: 'Choose City as the Height rule in the Playground. Place the caret on renderScene and choose Run, or press Ctrl+Shift+Enter to run the full buffer.',
      },
    },
    params: [
      { name: 'freq', label: 'Texture Freq', min: 1, max: 20, step: 0.1, value: 8 },
      { name: 'heightRule', label: 'Height rule', min: 0, max: 2, step: 1, value: 2,
        options: [{ value: 0, label: 'Oscillator columns' }, { value: 1, label: 'City' },
          { value: 2, label: 'Shaded landscape' }] },
    ],
    code: `
const city = params.heightRule === 1;
const shaded = params.heightRule === 2;
const field = { name: "Columns", layout: shaded ? "centered" : city ? "fractional" : "spaced" };
const { fieldWidth, fieldDepth } = columnFieldLayout(field, o0);
const zoom = Math.min(1.15, 3.6 / Math.max(fieldWidth, fieldDepth));
const eye = Math.max(3, (Math.hypot(fieldWidth, fieldDepth) / 2 + 2) / Math.sqrt(3));
const valley = new THREE.Color(0x398bd3);
const hills = new THREE.Color(0x68ebc1);
const cliffs = new THREE.Color(0xaa80e5);
const peaks = new THREE.Color(0xffd791);
const color = new THREE.Color();
function sample(x, z, { heightMin, heightMax, noiseScale }) {
  if (city) {
    const low = noiseUtil.get2(x, z, -2, 5, 1);
    return low < 0 ? noiseUtil.get2(x, z, 0, 20, 0.5, noiseUtil.YELLOW) : low;
  }
  if (!shaded) return noiseUtil.get2(x, z, heightMin, heightMax, noiseScale, noiseUtil.YELLOW);
  const low = noiseUtil.get2(x, z, heightMin, heightMax, noiseScale);
  const rise = low < 0 ? noiseUtil.get2(x, z, 0, heightMax * 4, noiseScale / 2, noiseUtil.YELLOW) : low;
  const blend = THREE.MathUtils.clamp(rise / Math.max(1, heightMax), 0, 1);
  if (low < 0) color.lerpColors(cliffs, peaks, blend * 0.7);
  else color.lerpColors(valley, hills, blend);
  return { height: rise * 0.02, color };
}
renderScene(
  <>
    <color attach="background" args={shaded ? [0.085, 0.095, 0.14] : city ? [1, 1, 0] : [0.98, 0.96, 0.9]} />
    {shaded && <>
      <hemisphereLight args={[0xf0f0ff, 0x9eaaca, 1.3]} />
      <directionalLight position={[1, 1, 0]} intensity={2} />
    </>}
    {city && <>${lighting}</>}
    <ColumnField {...field} sample={sample}>
      {city ? <meshLambertMaterial color={[0.5, 0.5, 0.5]} />
        : shaded ? <meshLambertMaterial /> : <TriodeMaterial signal={osc(params.freq, 0.08, 0.5)} />}
    </ColumnField>
  </>,
  o0,
  shaded ? { cameraPosition: [eye, eye, eye], orthographic: true, cameraZoom: zoom, controls: true }
    : { cameraPosition: city ? [3, 3, 3] : [5, 5, 5], orthographic: city ? "viewport" : false, controls: true },
);

render(o0);
`,
  },
  {
    id: 'column-field-rehearsal-jsx',
    componentDefaults: columnRehearsal.flatMap(({ output, name, defaults }) =>
      componentParameterDefaults({ label: output }, columnFieldControls, name, defaults)),
    label: 'Column Field Rehearsal',
    gallery: {
      order: 10, technique: 'Geometry',
      description: 'Compose two independently editable column fields, including a Hydra oscillator material.',
      componentGuide: {
        source: 'column-field.jsx',
        section: 'columnfield',
        step: 'Change Ridge → Count in the Playground. Place the caret in the Ridge cue and choose Run or press Alt+Enter. Towers keeps playing.',
      },
    },
    params: [],
    retireOnPresetSwitch: true,
    code: `// Ridge · left field
renderScene(<>
  <hemisphereLight args={[0xf0f0ff, 0x9eaaca, 1.3]} />
  <directionalLight position={[1, 1, 0]} intensity={2} />
  <ColumnField name="${columnRehearsal[0].name}" position={[-0.9, 0, 0]}
    defaults={{ count: ${columnRehearsal[0].defaults.count}, width: ${columnRehearsal[0].defaults.width}, depth: ${columnRehearsal[0].defaults.depth} }}
    sample={(x, z, { heightMin, heightMax, noiseScale }) =>
      0.08 * Math.max(0.5, noiseUtil.get2(x, z, heightMin, heightMax, noiseScale))}>
    <meshLambertMaterial color={0x68ebc1} />
  </ColumnField>
</>, o1, { cameraPosition: [0, 3.8, 4.2], cameraZoom: 0.62, orthographic: true });

// Towers · right field with a Hydra surface
renderScene(
  <ColumnField name="${columnRehearsal[1].name}" position={[0.9, 0, 0]}
    defaults={{ count: ${columnRehearsal[1].defaults.count}, width: ${columnRehearsal[1].defaults.width}, depth: ${columnRehearsal[1].defaults.depth} }}
    sample={(x, z, { heightMin, heightMax, noiseScale }) =>
      0.1 * Math.max(0.5, noiseUtil.get2(x, z, heightMin, heightMax, noiseScale, noiseUtil.YELLOW))}>
    <TriodeMaterial signal={osc(8, 0.08, 0.5)} />
  </ColumnField>,
  o2, { cameraPosition: [0, 3.8, 4.2], cameraZoom: 0.62, orthographic: true },
);

// Compose · Hydra layers both scenes
solid(0.085, 0.095, 0.14).layer(src(o1)).layer(src(o2)).out(o0);
render(o0);
`,
  },
  {
    id: 'stack-circle-jsx',
    label: 'Stack and Circle',
    gallery: {
      order: 11, technique: 'Geometry',
      description: 'Stack unequal shapes by height or place them around a circle.',
      archive: 'cmp-stack.js',
    },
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
    gallery: {
      order: 12, technique: 'Geometry',
      description: 'Move 500 colored boxes through a bounded field of noise.',
      archive: 'cmp-noise.js',
    },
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
  port('noise-lines', {
    order: 13, technique: 'Lines',
    description: 'Animate colored lines through a noise field.',
    archive: 'lines/noise.js',
  }, `
const position = solid(
  noise(params.scaleX, 0.02).map(-1, 1, 0, 1),
  noise(params.scaleY, 0.03).map(-1, 1, 0, 1),
);
renderScene(
  <Segments rows={Math.floor(params.count)}
    position={position} color={cnoise(params.colorScale).saturate(params.saturation)} />,
  o1,
  { orthographic: "viewport" },
);

const persistence = liveParam("trail", o0);
trail(o1, { fade: () => 0.2 - persistence() }).out(o0);

render(o0);
`, { trail: { value: 0.18 } }),
  port('kaleid-plane', {
    order: 14, technique: 'Textures',
    description: 'Change a plane\'s kaleidoscope and modulation while the scene stays in view.',
  }, `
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
  port('world-fog-lattice', {
    order: 15, technique: 'Geometry',
    description: 'Use fog and lighting to give a rotating lattice depth.',
  }, `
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
    <Motion name="preset-motion" spinY={() => spin() * 60}>
      {Array.from({ length: grid * grid }, (_, index) => {
        const i = index % grid;
        const j = Math.floor(index / grid);
        return <mesh key={index} position={[(i - grid / 2) * params.spacing, params.boxSize / 2, (j - grid / 2) * params.spacing]}>
          <boxGeometry args={[params.boxSize, params.boxSize, params.boxSize]} />
          <meshPhongMaterial color={[i / grid, j / grid, 1 - i / grid]} />
        </mesh>;
      })}
    </Motion>
  </>,
  o0,
  { cameraPosition: [3, 3, 3], controls: true },
);

render(o0);
`),
  port('dots-storm', {
    order: 16, technique: 'Points',
    description: 'Animate a dense cloud of procedural dots.',
  }, `
const grid = Math.floor(params.grid);
const { node: gain, update: updateGain } = bindNumericUniform(liveParam("brightness", o1));
// Integer hashing keeps the palette consistent across renderers.
const colors = (st) => {
  const cell = st.mul(480).div(params.colorScale).floor().toUVec2();
  const key = cell.x.add(cell.y.mul(65537));
  const color = TSL.vec3(TSL.hash(key), TSL.hash(key.add(17)), TSL.hash(key.add(31)));
  const blue = TSL.vec3(0, 0.0805664, 0.5922852);
  return TSL.vec4(key.equal(0).select(blue, color).add(gain), 1);
};
function Brightness() {
  useFrame(updateGain);
  return null;
}
const position = solid(
  noise(params.freq).map(-1, 1, 0, 1),
  noise(params.freq * 1.4).map(-1, 1, 0, 1),
);
renderScene(
  <>
    <PointField width={grid} height={grid}
      position={position}
      size={noise(params.sizeFreq).map(-1, 1, 1, params.dotSize)}
      sizeScale={TSL.viewportSize.x.min(TSL.viewportSize.y).div(TSL.screenDPR).div(480).max(0.75)}
      color={colors} />
    <Brightness />
  </>,
  o1,
  { orthographic: "viewport" },
);

const persistence = liveParam("trail", o2);
trail(o1, { fade: () => 0.6 * Math.sqrt(0.2 - persistence()) }).out(o2);

render(o2);
`, { grid: { value: 40 }, dotSize: { value: 5 }, colorScale: { max: 480, step: 1, value: 480 }, trail: { value: 0.12 } }),
  port('repeat-plane', {
    order: 17, technique: 'Textures',
    description: 'Tile a byte texture and mix in an oscillator.',
  }, `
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
    gallery: {
      order: 18, technique: 'Points',
      description: 'Scroll 500 squares positioned by independent X and Y textures.',
      archive: 'points/squares.js',
    },
    params: [],
    code: `const x = Uint8Array.from({ length: 500 * 500 }, () => Math.floor(Math.random() * 256));
src(dataTexture(x, { width: 500, height: 500, filter: "nearest", wrap: "clamp", flipY: false })).out(o1);

const y = Uint8Array.from({ length: 500 * 500 }, () => Math.floor(Math.random() * 256));
src(dataTexture(y, { width: 500, height: 500, filter: "nearest", wrap: "clamp", flipY: false })).out(o2);

const position = solid(src(o1).x, src(o2).x);
renderScene(<PointField shape="square" width={500} height={1} position={position}
  size={noise().mult(10)} color={solid(1, 1, 1)} />, o3, { orthographic: "viewport" });

solid(0).layer(src(o3)).scrollY(0, -0.1).out(o0);

render(o0);`,
  },
  {
    id: 'dots-storm-scroll-jsx',
    label: 'Scrolling Dots Storm',
    gallery: {
      order: 19, technique: 'Points',
      description: 'Scroll a field of dots with noise on X and a random texture on Y.',
      archive: 'points/dots.js',
    },
    params: [],
    code: `const y = Uint8Array.from({ length: 50 * 50 }, () => Math.floor(Math.random() * 256));
src(dataTexture(y, { width: 50, height: 50, filter: "nearest", wrap: "clamp", flipY: false })).out(o1);

const position = solid(noise(100).map(-1, 1, 0, 1), src(o1).x);
draw("dots", [20, 20], { position, size: noise().mult(10), color: cnoise(1000, 0.1).brightness() }).out(o2);

solid(0).layer(src(o2)).scrollY(0, -0.1).out(o0);

render(o0);`,
  },
  playgroundExamples.find((example) => example.id === 'feedback-kaleid'),
  {
    id: 'dots-noise-jsx',
    label: 'Dots Noise',
    gallery: {
      order: 20, technique: 'Points',
      description: 'Draw two axes of noise and fade the dots over time.',
      archive: 'points/noise.js',
    },
    params: [],
    code: `const pos = solid(noise(1, 0.03).map(-1, 1, -0.1, 1.1), noise(0.6, 0.03).map(-1, 1, -0.1, 1.1))
const size = noise(0.4).map(-1, 1, 1, 10)
draw("dots", [50, 50], { position: pos, size, color: cnoise(1000) }).out(o1)

trail(o1, { fade: 0.05 }).out(o0)

render(o0)`,
  },
  {
    id: 'grid-jsx',
    label: 'Gradient Grid',
    gallery: {
      order: 21, technique: 'Points',
      description: 'Place square points on a gradient grid.',
      archive: 'points/grid.js',
    },
    params: [],
    code: `renderScene(<PointField shape="square" width={50} height={50} position={gradient()}
  size={5} color={gradient()} />, o1, { orthographic: "viewport", controls: true });

render(o1);`,
  },
  {
    id: 'noise-flow-jsx',
    label: 'Noise Flow',
    gallery: {
      order: 22, technique: 'Points',
      description: 'Orbit a translucent field of dots over green.',
      archive: 'points/noise-flow.js',
    },
    params: [],
    code: `const pos = gradient().add(noise().mult(0.1));
const size = wnoise().map(0, 1, 5, 10);
renderScene(<>
  <color attach="background" args={[0, 1, 0]} />
  <PointField width={300} height={300} position={pos}
    size={size} color={solid(0, 0, 0, 0.2)} depthTest={false} />
</>, o1, { orthographic: "viewport", controls: true });

render(o1);`,
  },
  {
    id: 'polygon-rings-jsx',
    label: 'Polygon Rings',
    gallery: {
      order: 23, technique: 'Lines',
      description: 'Change a polygon into a harmonic ring of lines or dots.',
      archive: 'lineloop/lineloop.js',
    },
    params: [],
    code: `const harmonic = 0;
const path = solid(
  sin(1, 0.45).add(sin(7, harmonic)).add(0.5),
  cos(1, 0.45).add(cos(7, harmonic)).add(0.5),
);
draw("loop", 3, { position: path, size: 3, color: cnoise(1000).rotateDeg(0, 1).saturate(8) }).out(o1);

render(o1);`,
  },
  {
    id: 'shared-ring-jsx',
    label: 'Shared Ring',
    gallery: {
      order: 24, technique: 'Lines',
      description: 'Build a closed path and mark its corners from the same ordered samples.',
    },
    params: [],
    code: `const corners = 3;
const position = solid(
  sin(1, 0.32).add(0.5),
  cos(1, 0.32).add(0.5),
);
const ring = samples(corners, {
  position,
  color: (st) => TSL.vec4(st.x, 0.9, 0.85, 1),
  endpoint: false,
});
renderScene(<>
  <Path source={ring} closed />
  <PointField source={ring} size={12} />
</>, o1, { orthographic: "texture" });

render(o1);`,
  },
  {
    id: 'sphere-rings-jsx',
    label: 'Sphere of Rings',
    gallery: {
      order: 25, technique: 'Lines',
      description: 'Arrange two families of rings around a sphere.',
      archive: 'lineloop/sphere.js',
    },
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
      <Path closed count={100} position={solid(sin(1, r).add(0.5), height + 0.5, z)} color={solid(1, 1, 1)} />
      <Path closed count={100} position={solid(height + 0.5, sin(1, r).add(0.5), z)} color={solid(1, 1, 1)} />
    </group>;
  })}
</>, o1, { cameraPosition: [0, 0.1, 1.5], controls: true });

render(o1);`,
  },
  {
    id: 'drawing-mix-jsx',
    label: 'Drawing Mix',
    gallery: {
      order: 26, technique: 'Lines',
      description: 'Add or layer a drawing over a triangle and noise.',
      archive: 'lines/lines.js',
    },
    params: [],
    code: `renderScene(<Segments columns={100} position={gradient()}
  color={solid(0.35, 0.55, 0.75)} />, o1, { orthographic: "viewport" });

noise(10).add(shape(3)).add(src(o1)).out(o0);

render(o0);`,
  },
  {
    id: 'dots-smear-jsx',
    label: 'Color Smear',
    gallery: {
      order: 27, technique: 'Points',
      description: 'Smear a field of color with a slow fade.',
      archive: 'points/dots.js',
    },
    params: [],
    code: `const pos = solid(pnoise(0.4, 0.1).map(-1, 1, -0.1, 1.1), noise(0.6, 0.03).map(-1, 1, -0.1, 1.1));
const size = noise(0.4).mult(20);
const paint = cnoise(100).saturate(({ time }) => time % 2);
draw("dots", [500, 500], { position: pos, size, color: paint }).out(o1);

trail(o1, { fade: 0.001 }).out(o0);

render(o0);`,
  },
  {
    id: 'dots-dense-jsx',
    label: 'Dense White Dots',
    gallery: {
      order: 28, technique: 'Points',
      description: 'Scroll one axis through a dense field of white dots.',
      archive: 'points/dots.js',
    },
    params: [],
    code: `const x = noise(1, 0.01).map(-1, 1, -0.2, 1.2).scrollX(0, 0.01);
const y = noise(2, 0.01).map(-1, 1, -0.2, 1.2);
draw("dots", [800, 800], { position: solid(x, y), size: noise(1).mult(3), color: solid(1, 1, 1) }).out(o1);

trail(o1, { fade: 0.05 }).out(o0);

render(o0);`,
  },
  {
    id: 'single-dot-jsx',
    label: 'Single Dot',
    gallery: {
      order: 29, technique: 'Points',
      description: 'Layer a single large dot over a white background.',
      archive: 'points/dots.js',
    },
    params: [],
    code: `draw("dots", 1, { position: solid(0.5, 0.5), size: 500, color: solid(1) }).out(o1);

solid(1, 1, 1, 1).layer(src(o1)).out(o0);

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
  bandLimitedFbm,
];
