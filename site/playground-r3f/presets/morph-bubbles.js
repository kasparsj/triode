export const morphBubbles = {
  id: "morph-bubbles-jsx",
  label: "Morph Bubbles",
  retireOnPresetSwitch: true,
  playgroundOnly: true,
  params: [
    { name: "count", label: "Particles (run to apply)", min: 4, max: 36, step: 1, value: 25 },
    { name: "speed", label: "Flow speed", min: 0, max: 2, step: 0.05, value: 1 },
    { name: "width", label: "Skin width", min: 0.4, max: 1.6, step: 0.05, value: 1 },
    { name: "composite", label: "Composite (0 = raw)", min: 0, max: 1, step: 0.05, value: 1 },
  ],
  code: `
// Motion reference: Okamirufu Vizualizer's Organic Morphing Bubbles tutorial.
// https://www.youtube.com/watch?v=5d9OLQNdP9U
const count = Math.floor(params.count);
const speed = liveParam("speed", o0);
const width = liveParam("width", o0);
const composite = liveParam("composite", o2);
const step = 1 / 60;
const historySize = 40;
const historyStride = 2;
const rings = 23;
const sides = 10;
const verticesPerSkin = rings * sides;
const up = new THREE.Vector3(0, 1, 0);
const across = new THREE.Vector3(1, 0, 0);
const clamp = THREE.MathUtils.clamp;
function growth(age) {
  return Math.min(1, age / 0.19) * Math.min(1, (1 - age) / 0.23);
}
function makeParticle(i) {
  const columns = Math.ceil(Math.sqrt(count));
  const rows = Math.ceil(count / columns);
  const position = new THREE.Vector3();
  return {
    origin: new THREE.Vector3((i % columns - (columns - 1) / 2) * 0.93, -1.65,
      (Math.floor(i / columns) - (rows - 1) / 2) * 0.93),
    position,
    velocity: new THREE.Vector3(),
    age: i / count,
    lifetime: 0,
    seed: (i + 1) * 7243,
    phase: 0,
    history: Array.from({ length: historySize }, () => new THREE.Vector3()),
    newest: 0,
    size: 0,
    stride: 0,
    headTangent: new THREE.Vector3(),
    headNormal: new THREE.Vector3(),
  };
}
function random(particle) {
  particle.seed = (Math.imul(particle.seed, 1664525) + 1013904223) >>> 0;
  return particle.seed / 4294967296;
}
function spawn(particle) {
  particle.position.copy(particle.origin);
  particle.velocity.set(0, 0.8, 0);
  particle.age = 0;
  particle.lifetime = 2.8 + random(particle) * 1.7;
  particle.phase = random(particle) * Math.PI * 2;
  particle.newest = 0;
  particle.size = 1;
  particle.stride = 0;
  particle.history[0].copy(particle.position);
  particle.headTangent.set(0, 0, 0);
}
function advance(particle, turbulence, time) {
  particle.age += step;
  if (particle.age >= particle.lifetime) {
    spawn(particle);
    return;
  }
  const { position: p, velocity: v, phase } = particle;
  // Two spatial scales of smooth, time-varying trigonometric noise.
  turbulence.set(
    1.3 * Math.sin(1.7 * p.z + 0.8 * p.y + phase + time * 0.8) + 0.38 * Math.sin(3.2 * p.y - time),
    1.05 + 0.4 * Math.sin(1.5 * p.x - p.z + phase + time * 0.6),
    1.3 * Math.cos(1.6 * p.x - 0.9 * p.y + phase - time * 0.7) + 0.38 * Math.cos(3.1 * p.y + time),
  );
  v.lerp(turbulence, 0.055);
  p.addScaledVector(v, step);
  if (++particle.stride === historyStride) {
    particle.stride = 0;
    particle.newest = (particle.newest + 1) % historySize;
    particle.history[particle.newest].copy(p);
    particle.size = Math.min(historySize, particle.size + 1);
  }
}
function createSkin() {
  const positions = new THREE.BufferAttribute(new Float32Array(count * verticesPerSkin * 3), 3);
  const normals = new THREE.BufferAttribute(new Float32Array(positions.array.length), 3);
  const indices = new Uint16Array(count * (rings - 1) * sides * 6);
  let index = 0;
  for (let id = 0; id < count; id++) {
    for (let ring = 0; ring < rings - 1; ring++) {
      for (let side = 0; side < sides; side++) {
        const base = id * verticesPerSkin + ring * sides;
        const a = base + side;
        const b = base + (side + 1) % sides;
        indices.set([a, b, a + sides, b, b + sides, a + sides], index);
        index += 6;
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", positions.setUsage(THREE.DynamicDrawUsage));
  geometry.setAttribute("normal", normals.setUsage(THREE.DynamicDrawUsage));
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));
  return geometry;
}
function makeSkinWriter(geometry) {
  const positions = geometry.getAttribute("position");
  const normals = geometry.getAttribute("normal");
  const points = Array.from({ length: rings }, () => new THREE.Vector3());
  const radii = new Float32Array(rings);
  const distances = new Float32Array(historySize + 1);
  const circle = Array.from({ length: sides }, (_, i) => {
    const angle = 2 * Math.PI * i / sides;
    return [Math.cos(angle), Math.sin(angle)];
  });
  const tangent = new THREE.Vector3();
  const previous = new THREE.Vector3();
  const normal = new THREE.Vector3();
  const binormal = new THREE.Vector3();
  const radial = new THREE.Vector3();
  const transport = new THREE.Quaternion();
  function write(particle, id, skinWidth) {
    const history = (i) => i === 0 ? particle.position
      : particle.history[(particle.newest - i + 1 + historySize) % historySize];
    distances[0] = 0;
    for (let i = 1; i <= particle.size; i++) {
      distances[i] = distances[i - 1] + history(i).distanceTo(history(i - 1));
    }
    const length = distances[particle.size];
    if (length < 0.001) {
      // Collapse this slot until the new life has a measurable trail.
      const { x, y, z } = particle.position;
      for (let i = id * verticesPerSkin; i < (id + 1) * verticesPerSkin; i++) {
        positions.setXYZ(i, x, y, z);
        normals.setXYZ(i, 0, 1, 0);
      }
      return;
    }
    let segment = 1;
    points[0].copy(particle.position);
    for (let ring = 1; ring < rings; ring++) {
      const travel = length * ring / (rings - 1);
      while (segment < particle.size && distances[segment] < travel) segment++;
      const span = distances[segment] - distances[segment - 1];
      const t = span > 0 ? clamp((travel - distances[segment - 1]) / span, 0, 1) : 0;
      points[ring].copy(history(segment - 1)).lerp(history(segment), t);
    }
    const life = growth(particle.age / particle.lifetime);
    const maturity = Math.min(1, length / 0.45);
    for (let ring = 0; ring < rings; ring++) {
      const u = ring / (rings - 1);
      const profile = (0.12 + 0.34 * Math.sin(Math.PI * u) ** 1.15) * (1 - u) ** 0.8;
      radii[ring] = Math.max(0.001, skinWidth * life * maturity * profile);
    }
    previous.copy(particle.headTangent);
    normal.copy(particle.headNormal);
    for (let ring = 0; ring < rings; ring++) {
      const before = Math.max(0, ring - 1);
      const after = Math.min(rings - 1, ring + 1);
      tangent.subVectors(points[after], points[before]);
      const span = tangent.length();
      if (span > 1e-6) tangent.multiplyScalar(1 / span);
      else if (previous.lengthSq()) tangent.copy(previous);
      else tangent.copy(up);
      // Transport the last frame in time at the head, then along this skin.
      if (previous.lengthSq()) normal.applyQuaternion(transport.setFromUnitVectors(previous, tangent));
      else normal.crossVectors(tangent, Math.abs(tangent.y) > 0.9 ? across : up);
      binormal.crossVectors(tangent, normal).normalize();
      normal.crossVectors(binormal, tangent).normalize();
      previous.copy(tangent);
      if (ring === 0) {
        particle.headTangent.copy(tangent);
        particle.headNormal.copy(normal);
      }
      const slope = span > 1e-6 ? (radii[after] - radii[before]) / span : 0;
      const center = points[ring];
      for (let side = 0; side < sides; side++) {
        const [x, y] = circle[side];
        radial.copy(normal).multiplyScalar(x).addScaledVector(binormal, y);
        const vertex = id * verticesPerSkin + ring * sides + side;
        const r = radii[ring];
        positions.setXYZ(vertex, center.x + r * radial.x, center.y + r * radial.y, center.z + r * radial.z);
        radial.addScaledVector(tangent, -slope).normalize();
        normals.setXYZ(vertex, radial.x, radial.y, radial.z);
      }
    }
  }
  return (particles, skinWidth) => {
    particles.forEach((particle, id) => write(particle, id, skinWidth));
    positions.needsUpdate = true;
    normals.needsUpdate = true;
  };
}
function Bubbles() {
  const heads = React.useRef(null);
  const state = React.useMemo(() => {
    const geometry = createSkin();
    const particles = Array.from({ length: count }, (_, i) => makeParticle(i));
    const turbulence = new THREE.Vector3();
    // Stagger the initial lives on the grid with deterministic pre-roll.
    particles.forEach((particle, id) => {
      spawn(particle);
      const steps = Math.floor(particle.lifetime * (id + 0.5) / count / step);
      for (let i = 0; i < steps; i++) advance(particle, turbulence, (i - steps) * step);
    });
    return { geometry, particles, turbulence, writeSkins: makeSkinWriter(geometry), time: 0, pending: 0, lastWidth: null };
  }, []);
  React.useLayoutEffect(() => () => state.geometry.dispose(), [state]);
  useFrame((_, delta) => {
    state.pending += clamp(delta, 0, 0.1) * speed();
    const moving = state.pending >= step;
    while (state.pending >= step) {
      state.pending -= step;
      state.time += step;
      for (const particle of state.particles) advance(particle, state.turbulence, state.time);
    }
    if (moving || state.lastWidth === null) {
      writeInstances(heads.current, count, (instance, i) => {
        const particle = state.particles[i];
        instance.position.copy(particle.position);
        instance.scale.setScalar(0.015 + 0.25 * growth(particle.age / particle.lifetime));
      });
    }
    const skinWidth = width();
    if (moving || skinWidth !== state.lastWidth) {
      state.writeSkins(state.particles, skinWidth);
      state.lastWidth = skinWidth;
    }
  });
  const grazing = TSL.float(1).sub(TSL.abs(TSL.dot(TSL.normalView, TSL.positionViewDirection))).pow(2);
  const pigment = TSL.mix(TSL.vec3(0.045, 0.32, 0.35), TSL.vec3(0.35, 0.96, 0.83), grazing);
  return <>
    <instancedMesh ref={heads} args={[undefined, undefined, count]}>
      <sphereGeometry args={[1, 20, 12]} />
      <meshStandardNodeMaterial color={0x263957} roughness={0.38} metalness={0.1} />
    </instancedMesh>
    <mesh frustumCulled={false}>
      <primitive attach="geometry" object={state.geometry} />
      <nodeMaterial side={THREE.DoubleSide} transparent depthWrite={false}
        fragmentNode={TSL.vec4(pigment, grazing.mul(0.48).add(0.20))} />
    </mesh>
  </>;
}
// o0 holds the orbitable raw scene, o1 its edges, and o2 the composite.
renderScene(<>
  <color attach="background" args={["#11192a"]} />
  <ambientLight intensity={0.85} />
  <directionalLight position={[4, 6, 3]} color={0xb3ffff} intensity={3} />
  <directionalLight position={[-5, 2, -3]} color={0x8c74ff} intensity={4} />
  <Bubbles />
</>, o0, { cameraPosition: [7.6, 5.4, 10.6], fov: 40, controls: true, clearAlpha: 1 });
setFunction({
  name: "morphBubbleEdges",
  type: "src",
  inputs: [{ name: "scene", type: "sampler2D" }],
  node: (uv, scene, { resolution }) => {
    const pixel = TSL.vec2(1.5).div(resolution);
    const dx = TSL.vec2(pixel.x, 0);
    const dy = TSL.vec2(0, pixel.y);
    const horizontal = scene(uv.add(dx)).rgb.sub(scene(uv.sub(dx)).rgb);
    const vertical = scene(uv.add(dy)).rgb.sub(scene(uv.sub(dy)).rgb);
    const edge = TSL.length(TSL.abs(horizontal).add(TSL.abs(vertical)));
    return TSL.vec4(TSL.vec3(TSL.smoothstep(0.05, 0.83, edge)), 1);
  },
});
morphBubbleEdges(o0).out(o1);
setFunction({
  name: "morphBubbleComposite",
  type: "src",
  inputs: [
    { name: "scene", type: "sampler2D" },
    { name: "edges", type: "sampler2D" },
  ],
  node: (uv, scene, edges, { resolution }) => {
    const base = scene(uv).rgb;
    const pixel = TSL.vec2(1.75).div(resolution);
    const edge = edges(uv).r;
    let blur = edge.mul(0.25);
    for (const [x, y] of [[-1, 0], [1, 0], [0, -1], [0, 1], [-1, -1], [-1, 1], [1, -1], [1, 1]]) {
      const weight = x && y ? 0.0625 : 0.125;
      blur = blur.add(edges(uv.add(pixel.mul(TSL.vec2(x, y)))).r.mul(weight));
    }
    const light = TSL.vec3(0.46, 0.47, 0.52).add(TSL.vec3(0.19, 0.4, 0.42).mul(edge));
    const dark = base.mul(light).mul(2);
    const bright = TSL.vec3(1).sub(TSL.vec3(1).sub(base).mul(TSL.vec3(1).sub(light)).mul(2));
    const hardLight = TSL.mix(dark, bright, TSL.step(0.5, light));
    const color = hardLight.add(TSL.vec3(0.13, 0.67, 0.63).mul(blur, 0.8));
    return TSL.vec4(TSL.clamp(color, 0, 1), 1);
  },
});
src(o0).blend(morphBubbleComposite(o0, o1), composite).out(o2);
render(o2);
`,
};
