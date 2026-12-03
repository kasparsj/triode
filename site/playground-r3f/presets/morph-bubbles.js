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
const skinAspect = 0.40;
const verticesPerSkin = rings * sides;
// Each profile places a different lobe and fold along normalized arc length.
const profiles = [
  { front: 0.23, back: 0.63, breadth: 0.74, fold: 0.43 },
  { front: 0.33, back: 0.72, breadth: 0.55, fold: 0.53 },
  { front: 0.19, back: 0.58, breadth: 0.94, fold: 0.34 },
];
const up = new THREE.Vector3(0, 1, 0);
const across = new THREE.Vector3(1, 0, 0);
const clamp = THREE.MathUtils.clamp;
const stage = 0xfaf9f4;
function growth(age) {
  return Math.min(1, age / 0.19) * Math.min(1, (1 - age) / 0.23);
}
function lobe(u, center, width) {
  const falloff = Math.max(0, 1 - ((u - center) / width) ** 2);
  return falloff * falloff;
}
function makeParticle(i, group, { origin, drift, radius, skinScale, stagger }) {
  return {
    origin,
    position: new THREE.Vector3(),
    velocity: new THREE.Vector3(),
    age: 0,
    lifetime: group.lifetime,
    seed: (i + 1) * 7243,
    phase: group.phase,
    drift,
    stagger,
    radius,
    skinScale,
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
function makeParticles() {
  const layout = { seed: 0x4d6f7270 };
  const groups = [];
  for (let remaining = count; remaining > 0;) {
    // Alternate singles with two kinds of knot and seed their membership.
    const kind = groups.length % 3;
    const size = Math.min(remaining, kind === 1 ? 1 : 3 + Math.floor(random(layout) * 2));
    groups.push({ size, lifetime: 3.15 + random(layout) * 1.4, phase: random(layout) * Math.PI * 2 });
    remaining -= size;
  }
  const columns = Math.ceil(Math.sqrt(groups.length));
  const rows = Math.ceil(groups.length / columns);
  const particles = [];
  groups.forEach((group, id) => {
    const row = Math.floor(id / columns);
    const rowSize = Math.min(columns, groups.length - row * columns);
    const center = new THREE.Vector3(
      (id % columns - (rowSize - 1) / 2) * 1.30 - 2.15 + (random(layout) - 0.5) * 0.46,
      -1.8 + (random(layout) - 0.5) * 0.40,
      (row - (rows - 1) / 2) * 1.17 + 0.26 + (random(layout) - 0.5) * 0.38,
    );
    const anchor = 0.22 + random(layout) * 0.10;
    const heading = random(layout) * Math.PI * 2;
    for (let member = 0; member < group.size; member++) {
      const satellite = member === group.size - 1 && member > 0 && (group.size === 4 || id % 2 === 0);
      const radius = member === 0 ? anchor : satellite ? 0.012 + random(layout) * 0.052
        : 0.095 + random(layout) * 0.12;
      const angle = heading + member * 2.39996;
      const direction = new THREE.Vector3(Math.cos(angle), (random(layout) - 0.5) * 0.85, Math.sin(angle));
      const spacing = member === 0 ? 0 : (anchor + radius) * (satellite ? 1.25 : 0.88);
      const origin = center.clone().addScaledVector(direction, spacing);
      const drift = direction.multiplyScalar(member === 0 ? 0.17 : 0.58 + random(layout) * 0.23);
      const stagger = (id + 0.28 + 0.44 * random(layout)) / groups.length;
      const skinScale = satellite ? radius * 2.5 : 0.76 + radius * 0.83;
      particles.push(makeParticle(particles.length, group, { origin, drift, radius, skinScale, stagger }));
    }
  });
  return particles;
}
function spawn(particle) {
  particle.position.copy(particle.origin);
  particle.velocity.set(0, 0.8, 0);
  particle.age = 0;
  random(particle);
  particle.profile = profiles[(particle.seed >>> 24) % profiles.length];
  particle.pigment = 0.48 + 0.52 * ((particle.seed >>> 12) & 255) / 255;
  particle.blueCrest = (particle.seed & 7) < 2;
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
  const { position: p, velocity: v, phase, drift } = particle;
  const age = particle.age / particle.lifetime;
  const sweep = Math.sin(Math.PI * age);
  // Each knot shares a current through the sweep. The smaller beads peel
  // away as that pull subsides, before all members return to their origins.
  const heading = (age - 0.5) * 2.4 + 0.55 * Math.cos(time * 0.64 + p.y * 0.65)
    + 0.28 * Math.sin(p.z * 0.8);
  const pull = 0.38 + 2.12 * sweep;
  turbulence.set(
    pull * Math.cos(heading) + 0.42 * Math.sin(phase + p.y * 1.4 + time * 0.65),
    0.96 + 0.52 * sweep + 0.25 * Math.sin(phase + p.x + time * 0.48),
    pull * Math.sin(heading) + 0.42 * Math.cos(phase + p.x * 1.25 - time * 0.65),
  );
  turbulence.addScaledVector(drift, THREE.MathUtils.smoothstep(age, 0.36, 0.86));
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
  const accents = new THREE.BufferAttribute(new Float32Array(count * verticesPerSkin * 2), 2);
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
  geometry.setAttribute("skinAccents", accents.setUsage(THREE.DynamicDrawUsage));
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));
  return geometry;
}
function makeSkinWriter(geometry) {
  const positions = geometry.getAttribute("position");
  const normals = geometry.getAttribute("normal");
  const accents = geometry.getAttribute("skinAccents");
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
  const bend = new THREE.Vector3();
  const transport = new THREE.Quaternion();
  function write(particle, id, skinWidth) {
    const history = (i) => i === 0 ? particle.position
      : particle.history[(particle.newest - i + 1 + historySize) % historySize];
    const { length } = resamplePolyline(particle.size + 1, history, points, distances);
    if (length < 0.001) {
      // Collapse this slot until the new life has a measurable trail.
      const { x, y, z } = particle.position;
      for (let i = id * verticesPerSkin; i < (id + 1) * verticesPerSkin; i++) {
        positions.setXYZ(i, x, y, z);
        normals.setXYZ(i, 0, 1, 0);
        accents.setXY(i, 0, 0);
      }
      return;
    }
    const life = growth(particle.age / particle.lifetime);
    const maturity = Math.min(1, length / 0.45) * particle.skinScale;
    const profile = particle.profile;
    for (let ring = 0; ring < rings; ring++) {
      const u = ring / (rings - 1);
      const shoulder = 0.12 * (1 - u) ** 1.5;
      const lobes = 0.70 * lobe(u, profile.front, 0.29)
        + profile.breadth * 0.53 * lobe(u, profile.back, 0.28);
      radii[ring] = Math.max(0.001, skinWidth * life * maturity * (shoulder + lobes));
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
      const u = ring / (rings - 1);
      // The second difference points toward the inside of the bend. The
      // seeded window confines its pigment to a short section near a waist.
      bend.copy(points[before]).add(points[after]).addScaledVector(center, -2);
      bend.addScaledVector(tangent, -bend.dot(tangent));
      const bendStrength = clamp(bend.length() * 3 / Math.max(span, 1e-6), 0, 1);
      bend.normalize();
      const fold = lobe(u, profile.fold, 0.16) * particle.pigment * life * maturity;
      const crest = particle.blueCrest ? lobe(u, profile.back, 0.21) : 0;
      for (let side = 0; side < sides; side++) {
        const [x, y] = circle[side];
        radial.copy(normal).multiplyScalar(x).addScaledVector(binormal, y * skinAspect);
        const vertex = id * verticesPerSkin + ring * sides + side;
        const r = radii[ring];
        positions.setXYZ(vertex, center.x + r * radial.x, center.y + r * radial.y, center.z + r * radial.z);
        const inner = clamp(radial.dot(bend) * 1.8, 0, 1);
        accents.setXY(vertex, fold * (0.63 + 0.37 * inner) * (0.82 + 0.18 * bendStrength), crest);
        // The gradient of an ellipse scales inversely with its semi-axes.
        radial.copy(normal).multiplyScalar(x).addScaledVector(binormal, y / skinAspect)
          .addScaledVector(tangent, -slope).normalize();
        normals.setXYZ(vertex, radial.x, radial.y, radial.z);
      }
    }
  }
  return (particles, skinWidth) => {
    particles.forEach((particle, id) => write(particle, id, skinWidth));
    positions.needsUpdate = true;
    normals.needsUpdate = true;
    accents.needsUpdate = true;
  };
}
function Bubbles() {
  const heads = React.useRef(null);
  const state = React.useMemo(() => {
    const geometry = createSkin();
    const particles = makeParticles();
    const turbulence = new THREE.Vector3();
    // Stagger the initial lives on the grid with deterministic pre-roll.
    particles.forEach((particle) => {
      spawn(particle);
      const steps = Math.floor(particle.lifetime * particle.stagger / step);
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
        instance.scale.setScalar(0.012 + particle.radius * growth(particle.age / particle.lifetime));
      });
    }
    const skinWidth = width();
    if (moving || skinWidth !== state.lastWidth) {
      state.writeSkins(state.particles, skinWidth);
      state.lastWidth = skinWidth;
    }
  });
  const grazing = TSL.float(1).sub(TSL.abs(TSL.dot(TSL.normalView, TSL.positionViewDirection)));
  const accents = TSL.attribute("skinAccents", "vec2");
  const rim = grazing.pow(5.5).mul(0.53);
  const emerald = TSL.smoothstep(0.20, 0.62, accents.x);
  const crest = TSL.mix(TSL.vec3(0.02, 0.65, 0.74), TSL.vec3(0.035, 0.26, 0.85), accents.y);
  const pigment = TSL.mix(crest, TSL.vec3(0.005, 0.47, 0.055), emerald);
  const opacity = TSL.max(rim, emerald.mul(0.90)).add(0.006);
  return <>
    <instancedMesh ref={heads} args={[undefined, undefined, count]}>
      <sphereGeometry args={[1, 20, 12]} />
      <meshStandardNodeMaterial color={0x090d0d} roughness={0.23} metalness={0.08} />
    </instancedMesh>
    <mesh frustumCulled={false}>
      <primitive attach="geometry" object={state.geometry} />
      <nodeMaterial side={THREE.DoubleSide} transparent depthWrite={false}
        fragmentNode={TSL.vec4(pigment, opacity)} />
    </mesh>
  </>;
}
// o0 holds the orbitable scene, o1 the edge and highlight masks, o2 the composite.
renderScene(<>
  <color attach="background" args={[stage]} />
  <ambientLight intensity={0.46} />
  <directionalLight position={[4, 6, 3]} color={0xeaffff} intensity={3.1} />
  <directionalLight position={[-5, 2, -3]} color={0x99f4d0} intensity={1.6} />
  <Bubbles />
</>, o0, { cameraPosition: [4.9, 3.2, 7.0], fov: 39, controls: true, clearAlpha: 1 });
setFunction({
  name: "morphBubbleMasks",
  type: "src",
  inputs: [{ name: "scene", type: "sampler2D" }],
  node: (uv, scene, { resolution }) => {
    const pixel = TSL.vec2(1).div(resolution);
    const dx = TSL.vec2(pixel.x, 0);
    const dy = TSL.vec2(0, pixel.y);
    const base = scene(uv).rgb;
    const left = scene(uv.sub(dx)).rgb;
    const right = scene(uv.add(dx)).rgb;
    const down = scene(uv.sub(dy)).rgb;
    const up = scene(uv.add(dy)).rgb;
    const edge = TSL.length(TSL.abs(right.sub(left)).add(TSL.abs(up.sub(down))));
    const luma = TSL.vec3(0.2126, 0.7152, 0.0722);
    const brightness = TSL.dot(base, luma);
    const chroma = TSL.max(base.g, base.b).sub(base.r);
    const offStage = TSL.smoothstep(0.08, 0.28, TSL.distance(base, TSL.color(stage)));
    const highlight = TSL.smoothstep(0.10, 0.42, chroma)
      .mul(TSL.smoothstep(0.10, 0.40, brightness), offStage);
    return TSL.vec4(TSL.smoothstep(0.08, 0.62, edge).mul(offStage), highlight, 0, 1);
  },
});
morphBubbleMasks(o0).out(o1);
setFunction({
  name: "morphBubbleComposite",
  type: "src",
  inputs: [
    { name: "scene", type: "sampler2D" },
    { name: "masks", type: "sampler2D" },
  ],
  node: (uv, scene, masks, { resolution }) => {
    const base = scene(uv).rgb;
    const mask = masks(uv);
    // Keep fine contours local and bloom the colored pools independently.
    const grade = base.mul(TSL.mix(TSL.vec3(1), TSL.vec3(0.75, 0.94, 0.96), mask.r));
    const pixel = TSL.vec2(2.5).div(resolution);
    let bloom = mask.g.mul(0.20);
    for (const [x, y] of [[-1, 0], [1, 0], [0, -1], [0, 1], [-1, -1], [-1, 1], [1, -1], [1, 1]]) {
      const weight = x && y ? 0.075 : 0.125;
      bloom = bloom.add(masks(uv.add(pixel.mul(TSL.vec2(x, y)))).g.mul(weight));
    }
    const color = grade.add(TSL.vec3(0.09, 0.47, 0.32).mul(bloom, 0.24));
    return TSL.vec4(TSL.clamp(color, 0, 1), 1);
  },
});
src(o0).blend(morphBubbleComposite(o0, o1), composite).out(o2);
render(o2);
`,
};
