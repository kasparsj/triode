import { playgroundExamples } from '../playground/examples.js';

function port(id, code, controls = {}) {
  const original = playgroundExamples.find((example) => example.id === id);
  const params = original.params
    .filter(({ name }) => controls[name] !== false)
    .map(param => ({ ...param, ...controls[param.name] }));
  return { ...original, id: id + '-jsx', code, params };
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
function TurnBox() {
  useFrame((_, dt) => {
    if (!box.current) return;
    box.current.rotation.x += params.spinX * dt * 60;
    box.current.rotation.y += params.spinY * dt * 60;
  });
  return null;
}
renderScene(
  <>
    <mesh ref={box}>
      <boxGeometry />
      <TriodeMaterial signal={osc(params.frequency, params.sync, params.offset)
        .rotateDeg(noise(params.noiseScale).mult(45))} />
    </mesh>
    <TurnBox />
  </>,
  o0,
  { cameraPosition: [2, 2, 3], controls: true },
);
render(o0);
`),
  port('torus-pulse', `
const ring = React.createRef();
function Pulse() {
  useFrame(({ clock }, dt) => {
    if (!ring.current) return;
    ring.current.rotation.x += params.spin * 0.6 * dt * 60;
    ring.current.rotation.y += params.spin * dt * 60;
    ring.current.scale.setScalar(1 + params.pulse * Math.sin(clock.elapsedTime * 2));
  });
  return null;
}
renderScene(
  <>
    <mesh ref={ring}>
      <torusGeometry args={[params.ringRadius, params.tubeRadius, 32, 120]} />
      <TriodeMaterial signal={osc(params.freq, 0.1, 0.5)} />
    </mesh>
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
renderScene(
  <TriodeGrid style="loop" width={Math.floor(params.segments)}
    positionSignal={position} colorSignal={solid(params.r, params.g, params.b, 1)} />,
  o0,
  { orthographic: "viewport" },
);
const fade = 0.6 * Math.sqrt(0.2 - params.trail);
src(o2).blend(solid(0, 0, 0, 1), fade).layer(src(o0)).out(o2);
render(o2);
`, {
    segments: { value: 128 },
    trail: { value: 0.12 },
  }),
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
const fade = 2.2 * (0.2 - params.trail);
src(o2).blend(solid(0, 0, 0, 1), fade).layer(src(o1)).out(o2);
render(o2);
`, {
    grid: { value: 60 },
    sizeMin: { value: 1.5 },
    sizeMax: { value: 5.5 },
    colorSat: { value: 1.4 },
    trail: { value: 0.12 },
  }),
  port('terrain-displacement', `
// In the standalone texture the dots occupy the lower band.
const dots = solid(
  snoise(10).map(-1, 1, 0, 1),
  snoise(20).map(-1, 1, 0.04, 0.54),
);
renderScene(
  <>
    <color attach="background" args={[1, 1, 1]} />
    <TriodeGrid style="dots" width={56} height={44}
      positionSignal={dots} size={1} sizeScale={TSL.viewportSize.div(TSL.screenDPR).mul(0.006)}
      colorSignal={solid(0.06, 0.34, 1, 1)} />
  </>,
  o0,
  { cameraPosition: [0, 0, 1], orthographic: "texture", staticScene: true },
);
const heightMap = fbm(params.noiseScale, [0.5, -2, 0]).tex(o1, { width: 512, height: 512 });
const wireframe = Boolean(params.wireframe);
// Keep the mesh lines readable when the solid surface is highly tessellated.
const segments = wireframe ? Math.ceil(params.detail / 3) : params.detail;
renderScene(
  <>
    <color attach="background" args={[0.4, 0.46, 0.73]} />
    <ambientLight color={[0.26, 0.23, 0.16]} intensity={0.5} />
    <hemisphereLight args={[0x0077ff, 0xffffff, 1.25]} />
    <directionalLight position={[4, 4, 0]} intensity={1.4} castShadow
      shadow-mapSize={[512, 512]} shadow-bias={-0.0002}
      shadow-autoUpdate={false} shadow-needsUpdate={true}
      shadow-camera-left={-2} shadow-camera-right={2}
      shadow-camera-top={2} shadow-camera-bottom={-2} />
    <mesh position={[0, -0.005, 0]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
      <planeGeometry args={[20, 20]} />
      <meshLambertMaterial color={[1, 1, 1]} />
    </mesh>
    <mesh rotation={[-Math.PI / 2, 0, 0]} castShadow receiveShadow>
      <planeGeometry args={[2, 2, segments, segments]} />
      <DisplacedMaterial source={heightMap} colorSource={o0}
        amount={params.displacement} wireframe={wireframe} flatShading={!wireframe} />
    </mesh>
  </>,
  o2,
  { cameraPosition: [0, 3.8, 4.2], cameraZoom: 0.85, orthographic: true, controls: true, autoRotate: true, shadows: true },
);
render(o2);
`, {
    detail: { value: 250 },
    displacement: { value: 2.35 },
    noiseScale: { value: 0.7 },
  }),
  port('orbit-cluster', `
const group = React.createRef();
const count = Math.max(1, Math.floor(params.count));
const colors = Array.from({ length: count }, (_, i) =>
  new THREE.Color().setHSL((i * 0.61803398875 + 0.07) % 1, 0.7, 0.55));
function Spin() {
  useFrame(({ clock }, dt) => {
    if (!group.current) return;
    group.current.rotation.y += params.spin * dt * 60;
    group.current.rotation.x = Math.sin(clock.elapsedTime * params.wobble) * 0.25;
  });
  return null;
}
renderScene(
  <>
    ${lighting}
    <group ref={group} name="preset-motion">
      {Array.from({ length: count }, (_, i) => {
        const angle = i / count * 2 * Math.PI;
        return <mesh key={i} position={[Math.cos(angle) * params.orbitRadius, 0, Math.sin(angle) * params.orbitRadius]}>
          <sphereGeometry args={[params.radius, 32, 16]} />
          <meshPhongMaterial color={colors[i]} />
        </mesh>;
      })}
    </group>
    <Spin />
  </>,
  o0,
  { cameraPosition: [2.5, 2, 3], controls: true },
);
render(o0);
`),
  port('instanced-columns', `
const count = Math.max(1, Math.floor(params.count));
const grid = Math.ceil(Math.sqrt(count));
const rows = Math.ceil(count / grid);
const fieldWidth = grid * params.width;
const fieldDepth = rows * params.depth;
const cameraZoom = Math.min(1.15, 3.6 / Math.max(fieldWidth, fieldDepth));
// Leave room to orbit the field when its diagonal grows past the default view.
const fieldRadius = Math.hypot(fieldWidth, fieldDepth) / 2;
const eye = Math.max(3, (fieldRadius + 2) / Math.sqrt(3));

function Columns() {
  const mesh = React.useRef(null);
  React.useLayoutEffect(() => {
    const matrix = new THREE.Matrix4();
    const baseHeight = 0.02;
    const valley = new THREE.Color(0x398bd3);
    const hills = new THREE.Color(0x68ebc1);
    const cliffs = new THREE.Color(0xaa80e5);
    const peaks = new THREE.Color(0xffd791);
    const color = new THREE.Color();
    for (let i = 0; i < count; i++) {
      const x = i % grid;
      const z = Math.floor(i / grid);
      const low = noiseUtil.get2(x, z, params.heightMin, params.heightMax, params.noiseScale);
      // The yellow FBM field supplies towers only in the low regions.
      const rise = low < 0
        ? noiseUtil.get2(x, z, 0, params.heightMax * 4, params.noiseScale / 2, noiseUtil.YELLOW)
        : low;
      const height = rise * baseHeight;
      matrix.makeScale(1, height, 1);
      matrix.setPosition((x - (grid - 1) / 2) * params.width, height / 2,
        (z - (rows - 1) / 2) * params.depth);
      mesh.current.setMatrixAt(i, matrix);
      const blend = THREE.MathUtils.clamp(rise / Math.max(1, params.heightMax), 0, 1);
      if (low < 0) color.lerpColors(cliffs, peaks, blend * 0.7);
      else color.lerpColors(valley, hills, blend);
      mesh.current.setColorAt(i, color);
    }
    mesh.current.instanceMatrix.needsUpdate = true;
    mesh.current.instanceColor.needsUpdate = true;
    mesh.current.computeBoundingSphere();
  }, []);
  return <instancedMesh ref={mesh} args={[undefined, undefined, count]}>
    <boxGeometry args={[params.width, 1, params.depth]} />
    <meshLambertMaterial />
  </instancedMesh>;
}
renderScene(
  <>
    <color attach="background" args={[0.085, 0.095, 0.14]} />
    <hemisphereLight args={[0xf0f0ff, 0x9eaaca, 1.3]} />
    <directionalLight position={[1, 1, 0]} intensity={2} />
    <Columns />
  </>,
  o0,
  { cameraPosition: [eye, eye, eye], orthographic: true, cameraZoom, controls: true },
);
render(o0);
`, {
    count: { max: 50000, value: 50000 },
    heightMin: { label: 'Low Field Min', min: -5, max: 0, value: -2 },
    heightMax: { value: 5 },
    noiseScale: { value: 1 },
    width: { value: 0.02 },
    depth: { value: 0.02 },
    freq: false,
  }),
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
const fade = 0.2 - params.trail;
src(o0).blend(solid(0, 0, 0, 1), fade).layer(src(o1)).out(o0);
render(o0);
`, {
    trail: { value: 0.18 },
  }),
  port('kaleid-plane', `
renderScene(
  <>
    <mesh>
      <planeGeometry args={[2.2, 2.2, params.seg, params.seg]} />
      <TriodeMaterial signal={osc(params.freq, params.sync, 0.3)
        .kaleid(params.sides).modulate(noise(params.modNoise), params.modAmt)} />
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
function Spin() {
  useFrame((_, dt) => { if (group.current) group.current.rotation.y += params.spin * dt * 60; });
  return null;
}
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
    <Spin />
  </>,
  o0,
  { cameraPosition: [3, 3, 3], controls: true },
);
render(o0);
`),
  port('dots-storm', `
// Keep the archive’s blue first cell and hash the other cells with integers.
// The sine/fract hash in cnoise magnifies GPU-specific rounding.
const colors = (st) => {
  const cell = st.mul(480).div(params.colorScale).floor().toUVec2();
  const key = cell.x.add(cell.y.mul(65537));
  const color = TSL.vec3(TSL.hash(key), TSL.hash(key.add(17)), TSL.hash(key.add(31)));
  const blue = TSL.vec3(0, 0.0805664, 0.5922852);
  return TSL.vec4(key.equal(0).select(blue, color).add(params.brightness), 1);
};
const position = solid(
  noise(params.freq).map(-1, 1, 0, 1),
  noise(params.freq * 1.4).map(-1, 1, 0, 1),
);
renderScene(
  <TriodeGrid style="dots" width={params.grid} height={params.grid}
    positionSignal={position}
    size={noise(params.sizeFreq).map(-1, 1, 1, params.dotSize)}
    sizeScale={TSL.viewportSize.x.min(TSL.viewportSize.y).div(TSL.screenDPR).div(480).max(0.75)}
    colorSignal={colors} />,
  o1,
  { orthographic: "viewport" },
);
// Draw new dots before compositing so the first frame uses the current layer.
const fade = 0.6 * Math.sqrt(0.2 - params.trail);
src(o2).blend(solid(0, 0, 0, 1), fade).layer(src(o1)).out(o2);
render(o2);
`, {
    grid: { value: 40 },
    dotSize: { value: 5 },
    colorScale: { max: 480, step: 1, value: 480 },
    trail: { value: 0.12 },
  }),
  port('repeat-plane', `
function RepeatPlane() {
  const texture = React.useMemo(() => {
    const size = Math.max(1, Math.floor(params.texSize));
    // Keep the pattern stable when another parameter changes.
    const pixels = new Uint8Array(size * size);
    let seed = 134;
    for (let i = 0; i < pixels.length; i++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) | 0;
      pixels[i] = seed >>> 24;
    }
    const map = new THREE.DataTexture(pixels, size, size, THREE.RedFormat);
    map.wrapS = map.wrapT = THREE.RepeatWrapping;
    map.needsUpdate = true;
    return map;
  }, []);
  React.useLayoutEffect(() => () => texture.dispose(), [texture]);
  return <mesh>
    <planeGeometry args={[2.2, 2.2]} />
    <TriodeMaterial signal={src(texture).scale(1, 1 / params.repeatX, 1 / params.repeatY, 0, 0)
      .blend(osc(params.freq, 0.08, 0.2), params.mixAmt)} />
  </mesh>;
}
renderScene(<RepeatPlane />, o0, { cameraPosition: [0, 0, 4.1], controls: true });
render(o0);
`),
  playgroundExamples.find((example) => example.id === 'feedback-kaleid'),
];
