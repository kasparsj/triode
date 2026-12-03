export const drawRange = {
  id: "draw-range-jsx",
  label: "BufferGeometry Draw Range",
  reference: "webgl_buffergeometry_drawrange.html",
  referenceCredit: "fernandojsg",
  params: [
    { name: "count", label: "Particles", min: 0, max: 1000, step: 1, value: 500 },
    { name: "distance", label: "Link distance", min: 0, max: 3, step: 0.1, value: 1.5 },
    { name: "limit", label: "Limit connections", min: 0, max: 1, step: 1, value: 0 },
    { name: "maxConnections", label: "Connections per particle", min: 0, max: 30, step: 1, value: 20 },
    { name: "dots", label: "Show dots", min: 0, max: 1, step: 1, value: 1 },
    { name: "lines", label: "Show links", min: 0, max: 1, step: 1, value: 1 },
  ],
  code: `
// Three.js r157 · webgl_buffergeometry_drawrange
const linkDistance = liveParam("distance", o0);
const limitLinks = liveParam("limit", o0);
const neighborLimit = liveParam("maxConnections", o0);
const showDots = liveParam("dots", o0);
const showLines = liveParam("lines", o0);
function ParticleLinks() {
  const capacity = 1000;
  const count = Math.floor(params.count);
  const half = 4;
  const points = React.useRef(null);
  const lines = React.useRef(null);
  const group = React.useRef(null);
  const { particles, velocities, neighbors, endpoints, colors, dotsMaterial, edges } = React.useMemo(() => {
    let seed = 7243;
    const random = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    const position = new Float32Array(capacity * 3);
    const velocities = new Float32Array(position.length);
    for (let i = 0; i < position.length; i++) {
      position[i] = (random() * 2 - 1) * half;
      velocities[i] = (random() * 2 - 1) * 0.6;
    }
    const particles = new THREE.InstancedBufferAttribute(position, 3).setUsage(THREE.DynamicDrawUsage);
    const dotsMaterial = new THREE.PointsNodeMaterial({
      color: 0xffffff, size: 3, sizeAttenuation: false, alphaToCoverage: false,
      blending: THREE.AdditiveBlending, transparent: true, depthWrite: false,
    });
    dotsMaterial.positionNode = TSL.instancedBufferAttribute(particles);
    const box = new THREE.BoxGeometry(2 * half, 2 * half, 2 * half);
    const edges = new THREE.EdgesGeometry(box);
    box.dispose();
    // Two vertices per possible pair, with three components per vertex.
    const components = capacity * (capacity - 1) * 3;
    return {
      particles, velocities, dotsMaterial, edges,
      neighbors: new Uint16Array(capacity),
      endpoints: new Float32Array(components),
      colors: new Float32Array(components),
    };
  }, []);
  React.useLayoutEffect(() => () => {
    dotsMaterial.dispose();
    edges.dispose();
  }, []);
  useFrame(({ clock }, dt) => {
    group.current.rotation.y = clock.elapsedTime * 0.1;
    const positions = particles.array;
    const step = Math.min(dt, 0.1);
    for (let i = 0; i < count * 3; i++) {
      const next = positions[i] + velocities[i] * step;
      positions[i] = THREE.MathUtils.clamp(next, -half, half);
      if (next < -half || next > half) velocities[i] *= -1;
    }
    particles.needsUpdate = true;
    points.current.visible = Boolean(showDots()) && count > 0;
    lines.current.visible = Boolean(showLines());
    const distance = linkDistance();
    const maxDistanceSquared = distance ** 2;
    const maxConnections = limitLinks() ? Math.floor(neighborLimit()) : capacity;
    neighbors.fill(0, 0, count);
    let used = 0;
    if (lines.current.visible && maxDistanceSquared && maxConnections) {
      for (let i = 0; i < count; i++) {
        const a = i * 3;
        for (let j = i + 1; j < count && neighbors[i] < maxConnections; j++) {
          if (neighbors[j] >= maxConnections) continue;
          const b = j * 3;
          const dx = positions[a] - positions[b];
          const dy = positions[a + 1] - positions[b + 1];
          const dz = positions[a + 2] - positions[b + 2];
          const distanceSquared = dx * dx + dy * dy + dz * dz;
          if (distanceSquared >= maxDistanceSquared) continue;
          const shade = 1 - Math.sqrt(distanceSquared) / distance;
          for (let axis = 0; axis < 3; axis++) {
            endpoints[used + axis] = positions[a + axis];
            endpoints[used + 3 + axis] = positions[b + axis];
            colors[used + axis] = shade;
            colors[used + 3 + axis] = shade;
          }
          used += 6;
          neighbors[i]++;
          neighbors[j]++;
        }
      }
    }
    const geometry = lines.current.geometry;
    geometry.setDrawRange(0, used / 3);
    if (!used) return;
    for (const attribute of [geometry.attributes.position, geometry.attributes.color]) {
      attribute.clearUpdateRanges();
      attribute.addUpdateRange(0, used);
      attribute.needsUpdate = true;
    }
  });
  return <group name="particle-links" ref={group}>
    <lineSegments>
      <primitive attach="geometry" object={edges} />
      <lineBasicMaterial color={new THREE.Color().setRGB(0.28, 0.28, 0.28)} />
    </lineSegments>
    <sprite ref={points} count={count} visible={Boolean(showDots()) && count > 0} frustumCulled={false}>
      <primitive attach="material" object={dotsMaterial} />
    </sprite>
    <lineSegments ref={lines} visible={Boolean(showLines())} frustumCulled={false}>
      <bufferGeometry>
        <bufferAttribute attach="attributes-position" args={[endpoints, 3]} usage={THREE.DynamicDrawUsage} />
        <bufferAttribute attach="attributes-color" args={[colors, 3]} usage={THREE.DynamicDrawUsage} />
      </bufferGeometry>
      <lineBasicMaterial vertexColors transparent depthWrite={false} blending={THREE.AdditiveBlending} />
    </lineSegments>
  </group>;
}
renderScene(<ParticleLinks />, o0, { cameraPosition: [0, 0, 17.5], fov: 45, far: 40, controls: true, clearAlpha: 1 });

render(o0);
`,
};
